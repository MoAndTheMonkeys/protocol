import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import {
  answersOpen,
  anyRuleOn,
  AUTO_RULES,
  DAY_MS,
  emailKey,
  eventStartAt,
  isStatus,
  planAuto,
  readAutoConfig,
  readAutoOrg,
  RETRY_RULE,
  riyadhDayStart,
  waNumber,
  type AutoConfig,
  type AutoOrgSettings,
  type AutoPlan,
  type AutoGuest,
  type AutoInput,
  type AutoMessage,
  type AutoRule,
} from "@protocol/domain";
import { newCallMark } from "../callMark.ts";
import type { DB } from "../context.ts";
import { runsOnLoopback, type Env } from "../env.ts";
import { newId } from "../ids.ts";
import { randomToken } from "../secrets.ts";
import { connectionOf, senderFor } from "../channels/index.ts";
import { exists, insertIf } from "../writes.ts";
import { batchOnWritableEvent } from "../eventWrites.ts";
import { chunks, enqueueSends, inAnySheet, inASheetThatStopsAFallback, liveSendBy, utcDayStart, WINDOW_MS } from "./plan.ts";

function autoClockAllowed(env: Pick<Env, "AUTO_CLOCK_TEST" | "BETTER_AUTH_URL">): boolean {
  return env.AUTO_CLOCK_TEST === "1" && runsOnLoopback(env);
}
export function autoNow(env: Pick<Env, "AUTO_CLOCK_TEST" | "BETTER_AUTH_URL">, given?: number | string | null): number {
  const n = typeof given === "string" ? Number(given) : given;
  return autoClockAllowed(env) && typeof n === "number" && Number.isFinite(n) && n > 0 ? n : Date.now();
}

export type AutoRuleRow = typeof s.autoRule.$inferSelect;
type EventRow = Pick<typeof s.event.$inferSelect, "id" | "orgId" | "status" | "startsOn" | "deletedAt">;

export async function autoOrgOf(db: DB, orgId: string): Promise<AutoOrgSettings> {
  const [row] = await db.select({ auto: s.orgSettings.auto }).from(s.orgSettings).where(eq(s.orgSettings.orgId, orgId));
  return readAutoOrg(row?.auto);
}

export async function autoRuleOf(db: DB, orgId: string, eventId: string): Promise<AutoRuleRow | null> {
  const [row] = await db
    .select()
    .from(s.autoRule)
    .where(and(eq(s.autoRule.orgId, orgId), eq(s.autoRule.eventId, eventId)));
  return row ?? null;
}

type Ref = SQL | AnyColumn | string;

export const orgPausedSql = (orgId: Ref) =>
  sql`exists (select 1 from org_settings o where o.org_id = ${orgId} and json_valid(o.auto) and json_extract(o.auto, '$.paused') = 1)`;

type RuleStop = "org_paused" | "paused" | "rule_off";
export type RuleCheck = { hold: RuleStop } | { hold: null; when: SQL };

async function sendingAsSaved(db: DB, orgId: string, eventId: string) {
  const [org, saved] = await Promise.all([autoOrgOf(db, orgId), autoRuleOf(db, orgId, eventId)]);
  const config = readAutoConfig(saved?.config);
  const stop = (rule: AutoRule): RuleStop | null =>
    org.paused ? "org_paused" : !saved || saved.paused ? "paused" : config[rule].on ? null : "rule_off";
  return { saved, stop, retriesStopped: org.paused || Boolean(saved?.paused) };
}

export async function ruleHold(db: DB, orgId: string, eventId: string, rule: AutoRule): Promise<RuleCheck> {
  const { saved, stop } = await sendingAsSaved(db, orgId, eventId);
  const hold = stop(rule);
  if (hold || !saved) return { hold: hold ?? "paused" };
  const ruleAsRead = sql`exists (select 1 from auto_rule a where a.id = ${saved.id} and a.org_id = ${orgId} and a.paused = 0 and a.updated_at = ${saved.updatedAt})`;
  return { hold: null, when: and(sql`not ${orgPausedSql(orgId)}`, ruleAsRead)! };
}

export type QueuedBy = AutoRule | typeof RETRY_RULE;

export async function stoppedRules(db: DB, orgId: string, eventId: string): Promise<QueuedBy[]> {
  const { stop, retriesStopped } = await sendingAsSaved(db, orgId, eventId);
  const stopped: QueuedBy[] = AUTO_RULES.filter((rule) => stop(rule) !== null);
  return retriesStopped ? [...stopped, RETRY_RULE] : stopped;
}

export async function autoUsedToday(db: DB, orgId: string, now: number, eventId?: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(s.message)
    .where(
      and(
        eq(s.message.orgId, orgId),
        isNotNull(s.message.autoRule),
        gte(s.message.createdAt, riyadhDayStart(now)),
        lt(s.message.createdAt, riyadhDayStart(now) + DAY_MS),
        eventId ? eq(s.message.eventId, eventId) : undefined,
      ),
    );
  return Number(row?.n ?? 0);
}

export type GuestLite = Pick<
  typeof s.guest.$inferSelect,
  "id" | "honorific" | "name" | "status" | "createdAt" | "phone" | "email" | "answerVia" | "seats" | "sessionId"
>;

export async function loadPlan(
  env: Env,
  db: DB,
  rule: AutoRuleRow,
  ev: EventRow,
  org: AutoOrgSettings,
  now: number,
): Promise<{ input: AutoInput; guests: Map<string, GuestLite>; config: AutoConfig; whatsappProvider: string | null }> {
  const orgId = rule.orgId;
  const config = readAutoConfig(rule.config);
  const [guests, messages, marks, blocked, inbound, sessions, wa, orgUsed, eventUsed] = await Promise.all([
    db
      .select({
        id: s.guest.id,
        honorific: s.guest.honorific,
        name: s.guest.name,
        status: s.guest.status,
        createdAt: s.guest.createdAt,
        phone: s.guest.phone,
        email: s.guest.email,
        answerVia: s.guest.answerVia,
        seats: s.guest.seats,
        sessionId: s.guest.sessionId,
      })
      .from(s.guest)
      .where(and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, ev.id), isNull(s.guest.deletedAt))),
    db
      .select({
        id: s.message.id,
        guestId: s.message.guestId,
        channel: s.message.channel,
        kind: s.message.kind,
        state: s.message.state,
        errorCode: s.message.errorCode,
        createdAt: s.message.createdAt,
        dedupeKey: s.message.dedupeKey,
        sentAt: s.message.sentAt,
      })
      .from(s.message)
      .where(and(eq(s.message.orgId, orgId), eq(s.message.eventId, ev.id), eq(s.message.direction, "out"))),
    db
      .select({ key: s.autoMark.key })
      .from(s.autoMark)
      .where(and(eq(s.autoMark.orgId, orgId), eq(s.autoMark.eventId, ev.id))),
    db.select({ kind: s.doNotMessage.keyKind, key: s.doNotMessage.key }).from(s.doNotMessage).where(eq(s.doNotMessage.orgId, orgId)),
    db
      .selectDistinct({ key: s.message.toKey })
      .from(s.message)
      .where(
        and(
          eq(s.message.orgId, orgId),
          eq(s.message.direction, "in"),
          eq(s.message.channel, "whatsapp"),
          gt(s.message.createdAt, now - WINDOW_MS),
        ),
      ),
    db
      .select({ startsAt: s.eventSession.startsAt })
      .from(s.eventSession)
      .where(and(eq(s.eventSession.eventId, ev.id), eq(s.eventSession.orgId, orgId))),
    senderFor(env, db, orgId),
    autoUsedToday(db, orgId, now),
    autoUsedToday(db, orgId, now, ev.id),
  ]);
  const stop = new Set(blocked.map((b) => `${b.kind}:${b.key}`));
  const window = new Set(inbound.map((r) => r.key).filter((x): x is string => Boolean(x)));
  const planGuests: AutoGuest[] = guests.map((g) => {
    const phone = waNumber(g.phone);
    const email = emailKey(g.email);
    return {
      id: g.id,
      status: isStatus(g.status) ? g.status : "not_called",
      createdAt: g.createdAt,
      phone,
      email,
      stopped: Boolean((phone && stop.has(`phone:${phone}`)) || (email && stop.has(`email:${email}`))),
      inWindow: Boolean(phone && window.has(phone)),
      answerVia: g.answerVia,
    };
  });
  const input: AutoInput = {
    now,
    config,
    org,
    event: {
      status: ev.status,
      startsOn: ev.startsOn,
      startAt: eventStartAt(
        ev.startsOn,
        sessions.map((x) => x.startsAt),
      ),
    },
    eventPaused: rule.paused,
    consent: rule.consentAt !== null,
    inviteSince: rule.inviteSince,
    whatsappOn: wa.ok,
    whatsappHeld: !wa.ok && wa.code === "platform_held",
    orgUsed,
    eventUsed,
    guests: planGuests,
    messages: messages as AutoMessage[],
    marks: new Set(marks.map((m) => m.key)),
  };
  return { input, guests: new Map(guests.map((g) => [g.id, g])), config, whatsappProvider: wa.ok ? wa.channel.provider : null };
}

async function executePlan(
  env: Env,
  db: DB,
  ctx: {
    orgId: string;
    eventId: string;
    config: AutoConfig;
    guests: Map<string, GuestLite>;
    whatsappProvider: string | null;
    emailProvider: string;
  },
  plan: AutoPlan,
  now: number,
): Promise<{ queued: number; calls: number }> {
  const { orgId, eventId } = ctx;
  const ids: string[] = [];
  const inserts: BatchItem<"sqlite">[] = [];
  for (const p of plan.sends) {
    const g = ctx.guests.get(p.guestId);
    if (!g) continue;
    const toKey = p.channel === "whatsapp" ? waNumber(g.phone) : emailKey(g.email);
    if (!toKey) continue;
    const tpl = p.channel === "whatsapp" && p.template ? (p.kind === "details" ? ctx.config.detailsTemplate : ctx.config.template) : null;
    const id = newId();
    ids.push(id);
    const keyIsFree = sql`not exists (select 1 from message d where d.org_id = ${orgId} and d.dedupe_key = ${p.key})`;
    const noneByAPerson =
      p.kind === "details"
        ? undefined
        : sql`not ${liveSendBy("a person", { orgId, eventId, guestId: g.id, channel: p.channel, kind: p.kind, since: p.kind === "reminder" ? utcDayStart(now) : null })}`;
    const guestOfEvent = { orgId, eventId, guestId: g.id };
    const noSheetHoldsTheGuest =
      p.rule === "invite"
        ? sql`not ${inAnySheet(guestOfEvent)}`
        : p.rule === "fallback"
          ? sql`not ${inASheetThatStopsAFallback(guestOfEvent, { kind: p.kind, answersSendOf: p.answersSendOf })}`
          : undefined;
    inserts.push(
      insertIf(
        db,
        s.message,
        {
          id,
          orgId,
          eventId,
          guestId: g.id,
          direction: "out",
          channel: p.channel,
          kind: p.kind,
          provider: p.channel === "whatsapp" ? (ctx.whatsappProvider ?? "whatsapp") : ctx.emailProvider,
          ref: randomToken(18),
          dedupeKey: p.key,
          toKey,
          template: tpl ? JSON.stringify(tpl) : null,
          state: "queued",
          createdBy: null,
          autoRule: p.rule,
          autoStep: p.step || null,
          createdAt: now,
        },
        and(keyIsFree, noneByAPerson, noSheetHoldsTheGuest)!,
      ),
    );
  }
  let eventStillOpen = true;
  for (const part of chunks(inserts, 50)) {
    if (!part.length) continue;
    eventStillOpen = (await batchOnWritableEvent(db, orgId, eventId, part)).ok;
    if (!eventStillOpen) break;
  }
  const queued: string[] = [];
  for (const part of chunks(ids)) {
    const rows = await db
      .select({ id: s.message.id })
      .from(s.message)
      .where(and(eq(s.message.orgId, orgId), inArray(s.message.id, part), eq(s.message.state, "queued")));
    queued.push(...rows.map((r) => r.id));
  }
  await enqueueSends(
    env.SEND_QUEUE!,
    queued.map((messageId) => ({ orgId, messageId })),
  );

  let calls = 0;
  const t = Date.now();
  for (const part of eventStillOpen ? chunks(plan.calls, 25) : []) {
    const items: BatchItem<"sqlite">[] = [];
    const markIds: string[] = [];
    for (const c of part) {
      const g = ctx.guests.get(c.guestId);
      if (!g) continue;
      const markId = newId();
      markIds.push(markId);
      const mine = exists(s.autoMark, and(eq(s.autoMark.id, markId), eq(s.autoMark.orgId, orgId)));
      items.push(
        insertIf(
          db,
          s.autoMark,
          { id: markId, orgId, eventId, guestId: g.id, rule: c.rule, key: c.key, reason: c.reason, at: now },
          and(
            sql`not ${exists(s.autoMark, and(eq(s.autoMark.orgId, orgId), eq(s.autoMark.key, c.key)))}`,
            exists(s.guest, and(eq(s.guest.id, g.id), eq(s.guest.orgId, orgId), eq(s.guest.status, g.status), isNull(s.guest.deletedAt))),
          )!,
        ),
        insertIf(
          db,
          s.activity,
          {
            id: newId(),
            orgId,
            eventId,
            guestId: g.id,
            userId: null,
            userName: [g.honorific, g.name].filter(Boolean).join(" "),
            action: "needs_call",
            field: c.reason,
            via: "auto",
            at: t,
          },
          mine,
        ),
        db
          .update(s.guest)
          .set({ needsCallAt: newCallMark(t), updatedAt: t })
          .where(and(eq(s.guest.id, g.id), eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), isNull(s.guest.deletedAt), mine)),
      );
    }
    if (items.length && !(await batchOnWritableEvent(db, orgId, eventId, items)).ok) break;
    const rows = await db
      .select({ id: s.autoMark.id })
      .from(s.autoMark)
      .where(and(eq(s.autoMark.orgId, orgId), inArray(s.autoMark.id, markIds)));
    calls += rows.length;
  }
  return { queued: queued.length, calls };
}

async function requeueStale(env: Env, db: DB, realNow: number): Promise<number> {
  const rows = await db
    .select({ id: s.message.id, orgId: s.message.orgId })
    .from(s.message)
    .where(
      and(
        eq(s.message.state, "queued"),
        isNull(s.message.claimedAt),
        eq(s.message.attempts, 0),
        lt(s.message.createdAt, realNow - 15 * 60 * 1000),
      ),
    )
    .limit(500);
  await enqueueSends(
    env.SEND_QUEUE!,
    rows.map((r) => ({ orgId: r.orgId, messageId: r.id })),
  );
  return rows.length;
}

const LEASE_MS = 4 * 60 * 1000;

export async function runAuto(env: Env, db: DB, now: number): Promise<{ events: number; queued: number; calls: number }> {
  const total = { events: 0, queued: 0, calls: 0 };
  if (!env.SEND_QUEUE) return total;
  const realNow = Date.now();
  await requeueStale(env, db, realNow);
  const rows = await db
    .select({
      rule: s.autoRule,
      ev: { id: s.event.id, orgId: s.event.orgId, status: s.event.status, startsOn: s.event.startsOn, deletedAt: s.event.deletedAt },
    })
    .from(s.autoRule)
    .innerJoin(s.event, and(eq(s.event.id, s.autoRule.eventId), eq(s.event.orgId, s.autoRule.orgId)))
    .where(
      and(
        isNull(s.event.deletedAt),
        eq(s.autoRule.paused, false),
        isNotNull(s.autoRule.consentAt),
        sql`${s.event.status} not in ('closed', 'archived')`,
      ),
    );
  const orgs = new Map<string, AutoOrgSettings>();
  for (const { rule, ev } of rows) {
    if (!answersOpen(ev.status) || !anyRuleOn(readAutoConfig(rule.config))) continue;
    let org = orgs.get(rule.orgId);
    if (!org) {
      org = await autoOrgOf(db, rule.orgId);
      orgs.set(rule.orgId, org);
    }
    if (org.paused) continue;
    const [claimed] = await db
      .update(s.autoRule)
      .set({ leaseUntil: realNow + LEASE_MS })
      .where(
        and(
          eq(s.autoRule.id, rule.id),
          eq(s.autoRule.orgId, rule.orgId),
          or(isNull(s.autoRule.leaseUntil), lt(s.autoRule.leaseUntil, realNow)),
        ),
      )
      .returning({ id: s.autoRule.id });
    if (!claimed) continue;
    try {
      const loaded = await loadPlan(env, db, rule, ev, org, now);
      const plan = planAuto(loaded.input);
      const mail = await connectionOf(db, rule.orgId, "email");
      const r = await executePlan(
        env,
        db,
        {
          orgId: rule.orgId,
          eventId: ev.id,
          config: loaded.config,
          guests: loaded.guests,
          whatsappProvider: loaded.whatsappProvider,
          emailProvider: mail?.provider ?? "resend",
        },
        plan,
        now,
      );
      total.events++;
      total.queued += r.queued;
      total.calls += r.calls;
    } catch (e) {
      console.error("auto", "error", (e as Error)?.name ?? "Error");
    } finally {
      await db
        .update(s.autoRule)
        .set({ leaseUntil: null, lastRunAt: now })
        .where(and(eq(s.autoRule.id, rule.id), eq(s.autoRule.orgId, rule.orgId)));
    }
  }
  if (total.queued || total.calls) console.log("auto", "run", total.events, total.queued, total.calls);
  return total;
}

export async function autoLog(db: DB, orgId: string, eventId: string) {
  const [msgs, marks] = await Promise.all([
    db
      .select({
        id: s.message.id,
        guestId: s.message.guestId,
        rule: s.message.autoRule,
        step: s.message.autoStep,
        channel: s.message.channel,
        kind: s.message.kind,
        state: s.message.state,
        errorCode: s.message.errorCode,
        createdAt: s.message.createdAt,
        honorific: s.guest.honorific,
        name: s.guest.name,
      })
      .from(s.message)
      .leftJoin(s.guest, and(eq(s.guest.id, s.message.guestId), eq(s.guest.orgId, s.message.orgId)))
      .where(and(eq(s.message.orgId, orgId), eq(s.message.eventId, eventId), isNotNull(s.message.autoRule)))
      .orderBy(desc(s.message.createdAt))
      .limit(40),
    db
      .select({
        id: s.autoMark.id,
        guestId: s.autoMark.guestId,
        rule: s.autoMark.rule,
        reason: s.autoMark.reason,
        at: s.autoMark.at,
        honorific: s.guest.honorific,
        name: s.guest.name,
      })
      .from(s.autoMark)
      .leftJoin(s.guest, and(eq(s.guest.id, s.autoMark.guestId), eq(s.guest.orgId, s.autoMark.orgId)))
      .where(and(eq(s.autoMark.orgId, orgId), eq(s.autoMark.eventId, eventId)))
      .orderBy(desc(s.autoMark.at))
      .limit(20),
  ]);
  return { messages: msgs, calls: marks };
}

export async function autoTodayByRule(db: DB, orgId: string, eventId: string, now: number): Promise<Record<string, number>> {
  const rows = await db
    .select({ rule: s.message.autoRule, n: sql<number>`count(*)` })
    .from(s.message)
    .where(
      and(
        eq(s.message.orgId, orgId),
        eq(s.message.eventId, eventId),
        isNotNull(s.message.autoRule),
        gte(s.message.createdAt, riyadhDayStart(now)),
        lt(s.message.createdAt, riyadhDayStart(now) + DAY_MS),
      ),
    )
    .groupBy(s.message.autoRule);
  return Object.fromEntries(rows.map((r) => [r.rule ?? "", Number(r.n)]));
}
