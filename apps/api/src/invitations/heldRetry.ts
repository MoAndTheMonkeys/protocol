import { and, asc, eq, gt, gte, inArray, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import {
  autoKey,
  eventStartAt,
  isPlatformProvider,
  isStatus,
  MAX_RETRIES_PER_RUN,
  PENDING_STATUSES,
  planHeldRetries,
  readAutoConfig,
  retryGroupHold,
  RETRY_AFTER_MS,
  RETRY_RULE,
  riyadhDay,
  riyadhDayStart,
  WA_HELD,
  waNumber,
  type HeldMessage,
  type RetryEvent,
  type RetryOrg,
} from "@protocol/domain";
import type { DB } from "../context.ts";
import type { Env } from "../env.ts";
import { newId } from "../ids.ts";
import { randomToken } from "../secrets.ts";
import { senderFor, type WhatsAppChannel } from "../channels/index.ts";
import { batchOf, eventTakesWrites, insertIf } from "../writes.ts";
import { autoOrgOf, autoRuleOf, autoUsedToday, orgPausedSql } from "./auto.ts";
import { platformUsed } from "./platform.ts";
import { chunks, enqueueSends } from "./plan.ts";
import { laterWhatsApp, platformFlag, consentSql, eventPausedSql, platformStops, templateUsable, autoOnDay } from "./heldRetryFacts.ts";
import { stopListFor, keysOf } from "./stopList.ts";

const PAGE = 500;
const MAX_PAGES = 10;
const RETRY_KEY_PREFIX = autoKey.retry("");

type Cursor = { failedAt: number; id: string };

const groupKey = (orgId: string, eventId: string, platform: boolean) => `${orgId}|${eventId}|${platform ? 1 : 0}`;

function dueWhere(now: number): SQL {
  const m = s.message;
  const retried = sql`exists (select 1 from message r where r.org_id = ${m.orgId} and r.dedupe_key = ${RETRY_KEY_PREFIX} || ${m.id})`;
  const superseded = laterWhatsApp({ id: m.id, orgId: m.orgId, eventId: m.eventId, guestId: m.guestId, createdAt: m.createdAt });
  const stopped = sql`exists (select 1 from do_not_message d where d.org_id = ${m.orgId}
    and ((d.key_kind = 'phone' and d.key = ${m.toKey}) or (d.key_kind = 'email' and d.key = lower(trim(${s.guest.email})))))`;
  const sharedStop = sql`(${platformFlag} = 1 and exists (select 1 from platform_stop p where p.key = ${m.toKey}))`;
  return and(
    isNull(s.event.deletedAt),
    sql`${s.event.status} not in ('closed', 'archived')`,
    or(isNull(s.event.startsOn), gte(s.event.startsOn, riyadhDay(now))),
    eq(m.direction, "out"),
    eq(m.channel, "whatsapp"),
    eq(m.state, "failed"),
    eq(m.errorCode, WA_HELD),
    lte(m.failedAt, now - RETRY_AFTER_MS),
    or(isNull(m.autoRule), ne(m.autoRule, RETRY_RULE)),
    sql`${m.template} is not null`,
    isNull(s.guest.deletedAt),
    inArray(s.guest.status, [...PENDING_STATUSES]),
    sql`not ${retried}`,
    sql`not ${superseded}`,
    sql`not ${stopped}`,
    sql`not ${sharedStop}`,
    consentSql(m.orgId, m.eventId),
    sql`not ${eventPausedSql(m.orgId, m.eventId)}`,
    sql`not ${orgPausedSql(m.orgId)}`,
  )!;
}

async function dueGroups(db: DB, now: number) {
  const m = s.message;
  return db
    .select({
      orgId: m.orgId,
      eventId: s.event.id,
      platform: platformFlag,
      status: s.event.status,
      startsOn: s.event.startsOn,
      n: sql<number>`count(*)`,
    })
    .from(s.event)
    .innerJoin(m, and(eq(m.eventId, s.event.id), eq(m.orgId, s.event.orgId)))
    .innerJoin(s.guest, and(eq(s.guest.id, m.guestId), eq(s.guest.orgId, m.orgId)))
    .where(dueWhere(now))
    .groupBy(m.orgId, s.event.id, platformFlag);
}

async function candidates(db: DB, now: number, after: Cursor | null, ready: readonly string[]) {
  const m = s.message;
  return db
    .select({
      id: m.id,
      orgId: m.orgId,
      eventId: m.eventId,
      guestId: m.guestId,
      channel: m.channel,
      kind: m.kind,
      state: m.state,
      errorCode: m.errorCode,
      createdAt: m.createdAt,
      failedAt: m.failedAt,
      autoRule: m.autoRule,
      template: m.template,
      provider: m.provider,
      guestStatus: s.guest.status,
      phone: s.guest.phone,
      email: s.guest.email,
      eventStatus: s.event.status,
      startsOn: s.event.startsOn,
    })
    .from(s.event)
    .innerJoin(m, and(eq(m.eventId, s.event.id), eq(m.orgId, s.event.orgId)))
    .innerJoin(s.guest, and(eq(s.guest.id, m.guestId), eq(s.guest.orgId, m.orgId)))
    .where(
      and(
        dueWhere(now),
        sql`(${m.orgId} || '|' || ${s.event.id} || '|' || ${platformFlag}) in (select value from json_each(${JSON.stringify(ready)}))`,
        after ? or(gt(m.failedAt, after.failedAt), and(eq(m.failedAt, after.failedAt), gt(m.id, after.id))) : undefined,
      ),
    )
    .orderBy(asc(m.failedAt), asc(m.id))
    .limit(PAGE);
}
type Row = Awaited<ReturnType<typeof candidates>>[number];

export async function retryHeld(env: Env, db: DB, now: number): Promise<{ queued: number; waiting: number }> {
  if (!env.SEND_QUEUE) return { queued: 0, waiting: 0 };

  const groups = await dueGroups(db, now);
  if (!groups.length) return { queued: 0, waiting: 0 };
  const orgs = new Map<string, RetryOrg>();
  const channels = new Map<string, WhatsAppChannel>();
  const events = new Map<string, RetryEvent>();
  const eventFacts = new Map<string, { startAt: number | null; consent: boolean; paused: boolean }>();
  for (const orgId of new Set(groups.map((g) => g.orgId))) {
    const [auto, autoUsed, wa] = await Promise.all([autoOrgOf(db, orgId), autoUsedToday(db, orgId, now), senderFor(env, db, orgId)]);
    let sender: RetryOrg["sender"];
    if (!wa.ok) sender = { ok: false, code: wa.code };
    else if (wa.sender === "platform" && wa.platform) {
      const used = await platformUsed(db, orgId);
      sender = {
        ok: true,
        platform: true,
        room: Math.max(0, Math.min(wa.platform.dailyLimit - used.today, wa.platform.monthlyLimit - used.month)),
      };
    } else sender = { ok: true, platform: false, room: Infinity };
    if (wa.ok) channels.set(orgId, wa.channel);
    orgs.set(orgId, { auto, autoUsed, sender });
  }
  for (const g of groups) {
    if (eventFacts.has(g.eventId)) continue;
    const [rule, eventUsed, consent, sessions] = await Promise.all([
      autoRuleOf(db, g.orgId, g.eventId),
      autoUsedToday(db, g.orgId, now, g.eventId),
      db
        .select({ id: s.consent.id })
        .from(s.consent)
        .where(and(eq(s.consent.orgId, g.orgId), eq(s.consent.eventId, g.eventId)))
        .limit(1),
      db
        .select({ startsAt: s.eventSession.startsAt })
        .from(s.eventSession)
        .where(and(eq(s.eventSession.eventId, g.eventId), eq(s.eventSession.orgId, g.orgId))),
    ]);
    events.set(g.eventId, { eventLimit: readAutoConfig(rule?.config).eventLimit, eventUsed });
    eventFacts.set(g.eventId, {
      startAt: eventStartAt(
        g.startsOn,
        sessions.map((x) => x.startsAt),
      ),
      consent: consent.length > 0,
      paused: rule?.paused ?? false,
    });
  }
  const holdOf = (g: (typeof groups)[number]) => {
    const org = orgs.get(g.orgId);
    const hold = retryGroupHold({
      now,
      event: { status: g.status, deleted: false, ...eventFacts.get(g.eventId)! },
      org,
      limits: events.get(g.eventId),
    });
    if (hold) return hold;
    return org?.sender.ok && org.sender.platform !== (Number(g.platform) === 1) ? { wait: "sender_changed" as const } : null;
  };
  let waiting = 0;
  const ready = new Map<string, (typeof groups)[number]>();
  for (const g of groups) {
    const hold = holdOf(g);
    if (!hold) {
      ready.set(groupKey(g.orgId, g.eventId, Number(g.platform) === 1), g);
      waiting += Number(g.n);
    } else if ("wait" in hold) waiting += Number(g.n);
  }

  const chosen: Row[] = [];
  let after: Cursor | null = null;
  for (let page = 0; page < MAX_PAGES && chosen.length < MAX_RETRIES_PER_RUN && ready.size; page++) {
    const rows = await candidates(db, now, after, [...ready.keys()]);
    if (!rows.length) break;

    const stopped = new Set<string>();
    for (const orgId of new Set(rows.map((r) => r.orgId))) {
      const mine = rows.filter((r) => r.orgId === orgId);
      const onStopList = await stopListFor(db, orgId, mine.map(keysOf));
      for (const r of mine) if (onStopList(keysOf(r))) stopped.add(r.id);
    }
    const shared = rows.filter((r) => isPlatformProvider(r.provider));
    const sharedStops = await platformStops(
      db,
      shared.map((r) => waNumber(r.phone)).filter((x): x is string => Boolean(x)),
    );
    for (const r of shared) if (sharedStops.has(waNumber(r.phone) ?? "")) stopped.add(r.id);

    const held: HeldMessage[] = rows.map((r) => ({
      id: r.id,
      orgId: r.orgId,
      eventId: r.eventId ?? "",
      guestId: r.guestId ?? "",
      channel: r.channel,
      kind: r.kind,
      state: r.state,
      errorCode: r.errorCode,
      failedAt: r.failedAt,
      isRetry: r.autoRule === RETRY_RULE,
      retried: false,
      superseded: false,
      hasTemplate: templateUsable(r.provider, r.template),
      platform: isPlatformProvider(r.provider),
      guest: {
        status: isStatus(r.guestStatus) ? r.guestStatus : "not_called",
        deleted: false,
        stopped: stopped.has(r.id),
        hasPhone: Boolean(waNumber(r.phone)),
      },
      event: {
        status: r.eventStatus,
        deleted: false,
        ...(eventFacts.get(r.eventId ?? "") ?? { startAt: null, consent: false, paused: false }),
      },
    }));
    const plan = planHeldRetries({ now, messages: held, orgs, events, max: MAX_RETRIES_PER_RUN - chosen.length });
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const h of plan.retry) {
      chosen.push(byId.get(h.id)!);
      const o = orgs.get(h.orgId)!;
      orgs.set(h.orgId, { ...o, autoUsed: o.autoUsed + 1, sender: o.sender.ok ? { ...o.sender, room: o.sender.room - 1 } : o.sender });
      const e = events.get(h.eventId);
      if (e) events.set(h.eventId, { ...e, eventUsed: e.eventUsed + 1 });
    }
    waiting -= plan.skip.length;
    for (const [key, g] of ready) if (holdOf(g)) ready.delete(key);
    if (rows.length < PAGE) break;
    const last = rows[rows.length - 1]!;
    after = { failedAt: last.failedAt ?? 0, id: last.id };
  }
  if (!chosen.length) {
    waiting = Math.max(0, waiting);
    if (waiting) console.log("held_retry", "run", 0, waiting);
    return { queued: 0, waiting };
  }

  const day = riyadhDayStart(now);
  const ids = new Map<string, string[]>();
  const inserts: BatchItem<"sqlite">[] = [];
  for (const r of chosen) {
    const channel = channels.get(r.orgId);
    const toKey = waNumber(r.phone);
    const org = orgs.get(r.orgId);
    if (!channel || !toKey || !org || !r.eventId || !r.guestId) continue;
    const eventLimit = events.get(r.eventId)?.eventLimit ?? null;
    const key = autoKey.retry(r.id);
    const when = and(
      sql`exists (select 1 from message o where o.id = ${r.id} and o.org_id = ${r.orgId} and o.state = 'failed' and o.error_code = ${WA_HELD} and o.failed_at <= ${now - RETRY_AFTER_MS})`,
      sql`not ${laterWhatsApp({ id: r.id, orgId: r.orgId, eventId: r.eventId, guestId: r.guestId, createdAt: r.createdAt })}`,
      sql`not exists (select 1 from message d where d.org_id = ${r.orgId} and d.dedupe_key = ${key})`,
      eventTakesWrites(r.orgId, r.eventId),
      sql`${autoOnDay(r.orgId, day)} < ${org.auto.dailyLimit}`,
      eventLimit !== null ? sql`${autoOnDay(r.orgId, day, r.eventId)} < ${eventLimit}` : undefined,
    )!;
    const id = newId();
    ids.set(r.orgId, [...(ids.get(r.orgId) ?? []), id]);
    inserts.push(
      insertIf(
        db,
        s.message,
        {
          id,
          orgId: r.orgId,
          eventId: r.eventId,
          guestId: r.guestId,
          direction: "out",
          channel: "whatsapp",
          kind: r.kind,
          provider: channel.provider,
          ref: randomToken(18),
          dedupeKey: key,
          toKey,
          template: r.template,
          state: "queued",
          createdBy: null,
          autoRule: RETRY_RULE,
          createdAt: now,
        },
        when,
      ),
    );
  }
  for (const part of chunks(inserts, 50)) if (part.length) await batchOf(db, part);
  const queued: { id: string; orgId: string }[] = [];
  for (const [orgId, mine] of ids) {
    for (const part of chunks(mine)) {
      if (!part.length) continue;
      queued.push(
        ...(await db
          .select({ id: s.message.id, orgId: s.message.orgId })
          .from(s.message)
          .where(and(eq(s.message.orgId, orgId), inArray(s.message.id, part), eq(s.message.state, "queued")))),
      );
    }
  }
  await enqueueSends(
    env.SEND_QUEUE,
    queued.map((x) => ({ orgId: x.orgId, messageId: x.id })),
  );
  waiting = Math.max(0, waiting - queued.length);
  if (queued.length || waiting) console.log("held_retry", "run", queued.length, waiting);
  return { queued: queued.length, waiting };
}
