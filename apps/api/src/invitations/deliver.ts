import { and, eq, gt, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as s from "@protocol/db";
import {
  answersOpen,
  buttonId,
  detailsText,
  guestStartTime,
  isAutoRule,
  isPlatformProvider,
  isStatus,
  PENDING_STATUSES,
  RETRY_RULE,
  templateComponents,
  type MessageKind,
  type TemplateInfo,
} from "@protocol/domain";
import type { DB } from "../context.ts";
import type { Env, SendJob } from "../env.ts";
import { brandOfOrg } from "../mail.ts";
import { connectionOf, emailOf, senderFor } from "../channels/index.ts";
import { platformComponents, platformStopped, reservePlatformSend, settlePlatformSend } from "./platform.ts";
import { retryHold } from "./heldRetryCheck.ts";
import { ruleHold } from "./auto.ts";
import { batchOf, exists } from "../writes.ts";
import { mintToken } from "./tokens.ts";
import { isTransientDbError } from "../transient.ts";
import type { SendResult } from "../channels/types.ts";
import { BUTTON_ATTEND, BUTTON_DECLINE, CLAIM_MS, retryPlan, WHATSAPP_FOOTER, WINDOW_MS, whatsappText, type EventFacts } from "./plan.ts";
import type { GuestRow } from "../serialize.ts";
import { detailsFactsOf, sessionsOf, detailsMail, guestLetter } from "./letters.ts";
import { type MessageRow, guestDisplay } from "./rows.ts";
import { keysOf, stopListFor } from "./stopList.ts";

const PERSIST_MAX_RETRIES = 4;
const PERSIST_FIRST_DELAY_MS = 250;
const REDELIVERY_DELAY_S = 30;
export const QUEUE_MAX_RETRIES = 10;

function stillWanted(m: MessageRow, g: GuestRow, ev: { status: string }): boolean {
  if (!answersOpen(ev.status)) return false;
  if (!m.autoRule) return true;
  const status = isStatus(g.status) ? g.status : "not_called";
  return m.kind === "details" && m.autoRule !== RETRY_RULE ? status === "confirmed" : PENDING_STATUSES.includes(status);
}

export async function processSend(env: Env, db: DB, job: SendJob, lastTry = false): Promise<{ retryAfter?: number }> {
  const t = Date.now();
  const [m] = await db
    .update(s.message)
    .set({ state: "sending", claimedAt: t, attempts: sql`${s.message.attempts} + 1` })
    .where(
      and(
        eq(s.message.id, job.messageId),
        eq(s.message.orgId, job.orgId),
        eq(s.message.direction, "out"),
        or(eq(s.message.state, "queued"), and(eq(s.message.state, "sending"), lt(s.message.claimedAt, t - CLAIM_MS))),
      ),
    )
    .returning();
  if (!m) return {};
  const fail = async (code: string) => {
    await db
      .update(s.message)
      .set({ state: "failed", errorCode: code, failedAt: Date.now() })
      .where(and(eq(s.message.id, m.id), eq(s.message.orgId, m.orgId)));
    return {};
  };
  let tokenId: string | null = null;
  let platformSendId: string | null = null;
  const withdraw = async (why: string) => {
    if (tokenId)
      await db
        .update(s.answerToken)
        .set({ revokedAt: Date.now() })
        .where(and(eq(s.answerToken.id, tokenId), eq(s.answerToken.orgId, m.orgId)));
    if (platformSendId) await settlePlatformSend(db, platformSendId, { ok: false, retry: false, code: why });
    const stillMine = and(eq(s.message.id, m.id), eq(s.message.orgId, m.orgId), eq(s.message.state, "sending"), eq(s.message.claimedAt, t));
    const takeOut = db.delete(s.message).where(stillMine);
    if (m.batchId)
      await batchOf(db, [
        db
          .update(s.sendBatch)
          .set({ withdrawn: sql`${s.sendBatch.withdrawn} + 1` })
          .where(and(eq(s.sendBatch.id, m.batchId), eq(s.sendBatch.orgId, m.orgId), exists(s.message, stillMine))),
        takeOut,
      ]);
    else await takeOut;
    if (m.autoRule === RETRY_RULE) console.log("held_retry", "withdrawn", why);
    return {};
  };
  const stop = (code: string) => (m.autoRule === RETRY_RULE ? withdraw(code) : fail(code));

  const [g] = m.guestId
    ? await db
        .select()
        .from(s.guest)
        .where(and(eq(s.guest.id, m.guestId), eq(s.guest.orgId, m.orgId)))
    : [];
  if (!g || g.deletedAt !== null) return stop("guest_removed");
  const [ev] = m.eventId
    ? await db
        .select()
        .from(s.event)
        .where(and(eq(s.event.id, m.eventId), eq(s.event.orgId, m.orgId), isNull(s.event.deletedAt)))
    : [];
  if (!ev) return stop("event_removed");
  if (!stillWanted(m, g, ev)) return withdraw("not_wanted");
  const k = keysOf(g);
  const toKey = m.channel === "whatsapp" ? k.phone : k.email;
  if (!toKey) return stop(m.channel === "whatsapp" ? "no_phone" : "no_email");
  if ((await stopListFor(db, m.orgId, [k]))(k)) return stop("do_not_message");
  let stillDue: SQL | null = null;
  if (m.autoRule === RETRY_RULE) {
    const check = await retryHold(db, m, g, ev, t);
    if (check.hold) return withdraw(check.hold);
    stillDue = check.when;
  } else if (isAutoRule(m.autoRule)) {
    const check = await ruleHold(db, m.orgId, ev.id, m.autoRule);
    if (check.hold) return withdraw(check.hold);
    stillDue = check.when;
  }
  const dueAtTheLastWrite = async () => {
    if (!stillDue) return true;
    const [mine] = await db
      .update(s.message)
      .set({ claimedAt: t })
      .where(
        and(eq(s.message.id, m.id), eq(s.message.orgId, m.orgId), eq(s.message.state, "sending"), eq(s.message.claimedAt, t), stillDue),
      )
      .returning({ id: s.message.id });
    return Boolean(mine);
  };

  const conn = await connectionOf(db, m.orgId, m.channel === "email" ? "email" : "whatsapp");
  const brand = await brandOfOrg(db, m.orgId);
  const facts: EventFacts = { nameAr: ev.nameAr, startsOn: ev.startsOn, venue: ev.venue };
  const kind: MessageKind = m.kind === "reminder" ? "reminder" : "invitation";
  const details = m.kind === "details" ? await detailsFactsOf(db, m.orgId, ev, g) : null;
  const name = guestDisplay(g);
  const base = env.BETTER_AUTH_URL.replace(/\/$/, "");

  let result: SendResult;
  if (m.channel === "whatsapp") {
    const wa = await senderFor(env, db, m.orgId, conn);
    if (!wa.ok) return stop(wa.code);
    const platform = wa.sender === "platform";
    if (platform !== isPlatformProvider(m.provider)) return stop("sender_changed");
    if (platform && (await platformStopped(db, toKey))) return stop("do_not_message");
    const [inbound] = await db
      .select({ id: s.message.id })
      .from(s.message)
      .where(
        and(
          eq(s.message.orgId, m.orgId),
          eq(s.message.direction, "in"),
          eq(s.message.toKey, toKey),
          gt(s.message.createdAt, t - WINDOW_MS),
        ),
      )
      .limit(1);
    const template = m.template ? (JSON.parse(m.template) as TemplateInfo) : null;
    if (!inbound && !template) return stop("template_required");
    if (platform && wa.platform) {
      const r = await reservePlatformSend(db, {
        orgId: m.orgId,
        messageId: m.id,
        toKey,
        provider: wa.channel.provider,
        category: inbound ? "service" : "marketing",
        kind: details ? "details" : kind,
        limits: wa.platform,
      });
      if (!r.ok) return stop(r.code);
      platformSendId = r.id;
    }
    const minted = await mintToken(db, { orgId: m.orgId, eventId: ev.id, guestId: g.id, messageId: m.id });
    if (!minted) return withdraw("event_closed");
    tokenId = minted.id;
    const link = `${base}/a/${minted.token}`;
    const components = inbound
      ? null
      : platform
        ? await platformComponents(db, m.orgId, template!, ev, minted.token, m.ref!)
        : templateComponents(template!, { guestName: name, eventName: ev.nameAr, answerUrl: link, token: minted.token }, m.ref!);
    if (!inbound && !components && m.autoRule === RETRY_RULE) return withdraw("template_not_platform");
    if (!(await dueAtTheLastWrite())) return withdraw("changed");
    result =
      inbound && details
        ? await wa.channel.send({ type: "text", to: toKey, body: detailsText(brand.name, name, details, link) })
        : inbound
          ? await wa.channel.send({
              type: "buttons",
              to: toKey,
              body: whatsappText(brand.name, name, facts, link, kind),
              footer: WHATSAPP_FOOTER,
              buttons: [
                { id: buttonId("attend", m.ref!), title: BUTTON_ATTEND },
                { id: buttonId("decline", m.ref!), title: BUTTON_DECLINE },
              ],
            })
          : components
            ? await wa.channel.send({ type: "template", to: toKey, name: template!.name, language: template!.language, components })
            : { ok: false, retry: false, code: "template_not_platform" };
    if (platformSendId && !result.ok) await settlePlatformSend(db, platformSendId, result);
  } else {
    const time = details ? details.time : guestStartTime(await sessionsOf(db, m.orgId, ev.id), g.sessionId);
    const minted = await mintToken(db, { orgId: m.orgId, eventId: ev.id, guestId: g.id, messageId: m.id });
    if (!minted) return withdraw("event_closed");
    tokenId = minted.id;
    const link = `${base}/a/${minted.token}`;
    if (!(await dueAtTheLastWrite())) return withdraw("changed");
    result = await emailOf(env, db, m.orgId, conn).send({
      to: toKey,
      brand,
      letter: details ? detailsMail(brand, name, details, link) : guestLetter(brand, name, { ...facts, time }, link, kind),
      headers: { "List-Unsubscribe": `<${base}/api/answer/${minted.token}/stop>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    });
  }

  if (result.ok) {
    const sent = result;
    try {
      await persist(async () => {
        if (platformSendId) await settlePlatformSend(db, platformSendId, sent);
        await db
          .update(s.message)
          .set({ state: "sent", sentAt: Date.now(), providerMessageId: sent.providerMessageId, errorCode: null, toKey })
          .where(and(eq(s.message.id, m.id), eq(s.message.orgId, m.orgId)));
      });
    } catch {
      throw new SentNotRecorded();
    }
    return {};
  }
  if (tokenId)
    await db
      .update(s.answerToken)
      .set({ revokedAt: Date.now() })
      .where(and(eq(s.answerToken.id, tokenId), eq(s.answerToken.orgId, m.orgId)));
  const plan = retryPlan(result.retry, m.attempts);
  if (plan.again && !lastTry) {
    await db
      .update(s.message)
      .set({ state: "queued", errorCode: result.code })
      .where(and(eq(s.message.id, m.id), eq(s.message.orgId, m.orgId)));
    return { retryAfter: plan.delaySeconds };
  }
  return fail(result.code);
}

class SentNotRecorded extends Error {
  override name = "SentNotRecorded";
}

async function persist<T>(write: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await write();
    } catch (e) {
      if (attempt >= PERSIST_MAX_RETRIES || !isTransientDbError(e)) throw e;
      await new Promise((r) => setTimeout(r, PERSIST_FIRST_DELAY_MS * 2 ** attempt));
    }
  }
}

export async function handleQueue(batchIn: MessageBatch<SendJob>, env: Env): Promise<void> {
  const db = drizzle(env.DB, { schema: s });
  for (const msg of batchIn.messages) {
    const lastTry = msg.attempts > QUEUE_MAX_RETRIES;
    try {
      const r = await processSend(env, db, msg.body, lastTry);
      if (r.retryAfter) msg.retry({ delaySeconds: r.retryAfter });
      else msg.ack();
    } catch (e) {
      console.error("send", "error", (e as Error)?.name ?? "Error");
      if (e instanceof SentNotRecorded) {
        msg.ack();
        continue;
      }
      await db
        .update(s.message)
        .set(lastTry ? { state: "failed", errorCode: "send_error", failedAt: Date.now() } : { state: "queued" })
        .where(
          and(
            eq(s.message.id, msg.body.messageId),
            eq(s.message.orgId, msg.body.orgId),
            lastTry ? inArray(s.message.state, ["queued", "sending"]) : eq(s.message.state, "sending"),
          ),
        )
        .catch(() => undefined);
      if (lastTry) msg.ack();
      else msg.retry({ delaySeconds: REDELIVERY_DELAY_S });
    }
  }
}
