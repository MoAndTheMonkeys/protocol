import { and, desc, eq, inArray, isNull, ne, notInArray, sql, type SQL } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  emailKey,
  nextState,
  parseButtonId,
  parseReply,
  READ_ONLY_EVENT_STATUSES,
  SENT_STATES,
  waNumber,
  type HookEvent,
  type MessageState,
  type ReplyMeaning,
} from "@protocol/domain";
import { newCallMark } from "../callMark.ts";
import type { DB } from "../context.ts";
import { newId } from "../ids.ts";
import { eventTakesWrites, exists } from "../writes.ts";
import { applyAnswer, messageStillSpeaks } from "./answers.ts";
import type { MessageRow } from "./rows.ts";
import { stopAll } from "./stopList.ts";

const STAMP: Partial<Record<MessageState, "sentAt" | "deliveredAt" | "readAt" | "failedAt">> = {
  sent: "sentAt",
  delivered: "deliveredAt",
  read: "readAt",
  failed: "failedAt",
};

async function outboundBy(db: DB, orgId: string, where: { ref?: string; providerId?: string | null }): Promise<MessageRow | null> {
  if (where.ref) {
    const [m] = await db
      .select()
      .from(s.message)
      .where(and(eq(s.message.orgId, orgId), eq(s.message.ref, where.ref), eq(s.message.direction, "out")));
    if (m) return m;
  }
  if (where.providerId) {
    const [m] = await db
      .select()
      .from(s.message)
      .where(and(eq(s.message.orgId, orgId), eq(s.message.direction, "out"), eq(s.message.providerMessageId, where.providerId)));
    if (m) return m;
  }
  return null;
}

async function whoseNumber(db: DB, orgId: string, toKey: string): Promise<{ message: MessageRow; certain: boolean } | null> {
  const toThisNumber = and(
    eq(s.message.orgId, orgId),
    eq(s.message.direction, "out"),
    eq(s.message.channel, "whatsapp"),
    eq(s.message.toKey, toKey),
  );
  const reallySent = inArray(s.message.state, [...SENT_STATES]);
  const [latest] = await db
    .select({ message: s.message, nameKey: s.guest.nameKey })
    .from(s.message)
    .leftJoin(s.guest, and(eq(s.guest.id, s.message.guestId), eq(s.guest.orgId, orgId)))
    .where(toThisNumber)
    .orderBy(desc(reallySent), desc(sql`coalesce(${s.message.sentAt}, ${s.message.createdAt})`), desc(s.message.createdAt))
    .limit(1);
  if (!latest) return null;
  if (!SENT_STATES.includes(latest.message.state as MessageState)) return { message: latest.message, certain: false };
  const [someoneElse] = await db
    .select({ id: s.guest.id })
    .from(s.message)
    .innerJoin(s.guest, and(eq(s.guest.id, s.message.guestId), eq(s.guest.orgId, orgId), isNull(s.guest.deletedAt)))
    .innerJoin(s.event, and(eq(s.event.id, s.guest.eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt)))
    .where(
      and(
        toThisNumber,
        reallySent,
        isNull(s.message.linkStoppedAt),
        notInArray(s.event.status, [...READ_ONLY_EVENT_STATUSES]),
        ne(s.guest.nameKey, latest.nameKey ?? ""),
      ),
    )
    .limit(1);
  return { message: latest.message, certain: !someoneElse };
}

const STATUS_WRITE_ATTEMPTS = 5;

async function recordStatus(db: DB, orgId: string, ev: Extract<HookEvent, { kind: "status" }>): Promise<boolean> {
  for (let attempt = 0; attempt < STATUS_WRITE_ATTEMPTS; attempt++) {
    const m = await outboundBy(db, orgId, { providerId: ev.providerId });
    if (!m) return false;
    const state = nextState(m.state as MessageState, ev.state);
    const stamp = STAMP[ev.state];
    const set: Partial<MessageRow> = { state };
    if (stamp && !m[stamp]) set[stamp] = ev.at;
    if (ev.state === "read" && !m.deliveredAt) set.deliveredAt = ev.at;
    if (ev.state === "failed" && state === "failed") set.errorCode = ev.errorCode ?? "failed";
    const [written] = await db
      .update(s.message)
      .set(set)
      .where(and(eq(s.message.id, m.id), eq(s.message.orgId, orgId), eq(s.message.state, m.state)))
      .returning({ id: s.message.id });
    if (written) return true;
  }
  throw new Error("message_status_busy");
}

export async function processHook(db: DB, orgId: string, events: HookEvent[]): Promise<{ statuses: number; replies: number }> {
  let statuses = 0;
  let replies = 0;
  for (const ev of events) {
    if (ev.kind === "status") {
      if (await recordStatus(db, orgId, ev)) statuses++;
      continue;
    }

    const from = waNumber(ev.from);
    const isButton = ev.kind === "button";
    let replyTo: MessageRow | null;
    let certain = true;
    let meaning: ReplyMeaning;
    if (ev.kind === "button") {
      const parsed = parseButtonId(ev.payload);
      replyTo = await outboundBy(db, orgId, { ref: parsed?.ref, providerId: ev.contextId });
      meaning = parsed?.meaning ?? parseReply(ev.text);
    } else {
      replyTo = await outboundBy(db, orgId, { providerId: ev.contextId });
      if (!replyTo && from) {
        const owner = await whoseNumber(db, orgId, from);
        replyTo = owner?.message ?? null;
        certain = owner?.certain ?? false;
      }
      meaning = ev.kind === "text" ? parseReply(ev.text) : "unclear";
    }
    const target = replyTo?.linkStoppedAt === null && certain ? replyTo : null;
    const stillSpeaks: SQL | undefined = target ? messageStillSpeaks(orgId, target.id) : undefined;
    const sameSender = Boolean(target && from && target.toKey === from);

    if (ev.providerId) {
      const [seen] = await db
        .select({ id: s.message.id })
        .from(s.message)
        .where(and(eq(s.message.orgId, orgId), eq(s.message.direction, "in"), eq(s.message.providerMessageId, ev.providerId)));
      if (seen) continue;
    }

    const [g] = target?.guestId
      ? await db
          .select()
          .from(s.guest)
          .where(and(eq(s.guest.id, target.guestId), eq(s.guest.orgId, orgId)))
      : [];
    const guest = g && g.deletedAt === null ? g : null;
    let toCall: typeof guest = null;
    if (meaning === "stop" && (isButton || ev.kind === "text")) {
      const source = isButton ? "whatsapp_button" : "whatsapp_text";
      await stopAll(db, orgId, { phone: from, email: null }, source, null, "whatsapp");
      if (guest && sameSender)
        await stopAll(db, orgId, { phone: null, email: emailKey(guest.email) }, source, guest, "whatsapp", stillSpeaks);
    } else {
      const answered =
        isButton && sameSender && guest && (meaning === "attend" || meaning === "decline")
          ? (await applyAnswer(db, { orgId, guestId: guest.id, answer: meaning, via: "whatsapp", messageId: target!.id, from: from! })).ok
          : false;
      if (!answered) toCall = guest;
    }
    const id = newId();
    const reply = db
      .insert(s.message)
      .values({
        id,
        orgId,
        eventId: replyTo?.eventId ?? null,
        guestId: target?.guestId ? sql`(select ${target.guestId} where ${stillSpeaks})` : null,
        direction: "in",
        channel: "whatsapp",
        kind: "reply",
        providerMessageId: ev.providerId,
        toKey: from,
        state: "received",
        body: ev.kind === "text" || ev.kind === "button" ? ev.text.slice(0, 1000) : null,
        meaning,
        createdAt: ev.at,
      })
      .onConflictDoNothing()
      .returning({ id: s.message.id });
    const now = Date.now();
    const call =
      toCall &&
      db
        .update(s.guest)
        .set({ needsCallAt: newCallMark(now), updatedAt: now })
        .where(
          and(
            eq(s.guest.id, toCall.id),
            eq(s.guest.orgId, orgId),
            eventTakesWrites(orgId, sql`${s.guest.eventId}`),
            exists(s.message, and(eq(s.message.id, id), eq(s.message.orgId, orgId), eq(s.message.guestId, toCall.id))),
          ),
        );
    const [fresh] = await db.batch(call ? [reply, call] : [reply]);
    if (fresh.length) replies++;
  }
  return { statuses, replies };
}
