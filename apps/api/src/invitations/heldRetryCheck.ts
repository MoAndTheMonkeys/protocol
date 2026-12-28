import { and, eq, sql, type SQL } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  emailKey,
  eventStartAt,
  isPlatformProvider,
  isStatus,
  PENDING_STATUSES,
  readAutoConfig,
  retriedFrom,
  retryRecheck,
  riyadhDayStart,
  waNumber,
  type HeldMessage,
  type RetrySkip,
  type RetryWait,
} from "@protocol/domain";
import type { DB } from "../context.ts";
import { autoOrgOf, autoRuleOf, orgPausedSql } from "./auto.ts";
import type { GuestRow } from "../serialize.ts";
import { laterWhatsApp, autoOnDay, consentSql, eventPausedSql } from "./heldRetryFacts.ts";
import type { MessageRow } from "./rows.ts";

export type RetryCheck = { hold: RetrySkip | RetryWait } | { hold: null; when: SQL };

export async function retryHold(
  db: DB,
  m: MessageRow,
  g: GuestRow,
  ev: { id: string; status: string; startsOn: string | null },
  now: number,
): Promise<RetryCheck> {
  const origin = retriedFrom(m.dedupeKey);
  if (!origin) return { hold: "not_held" };
  const [o] = await db
    .select()
    .from(s.message)
    .where(and(eq(s.message.id, origin), eq(s.message.orgId, m.orgId), eq(s.message.direction, "out")));
  if (!o) return { hold: "not_held" };
  const day = riyadhDayStart(m.createdAt);
  const [sessions, consent, rule, auto, facts] = await Promise.all([
    db
      .select({ id: s.eventSession.id, startsAt: s.eventSession.startsAt })
      .from(s.eventSession)
      .where(and(eq(s.eventSession.eventId, ev.id), eq(s.eventSession.orgId, m.orgId))),
    db
      .select({ id: s.consent.id })
      .from(s.consent)
      .where(and(eq(s.consent.orgId, m.orgId), eq(s.consent.eventId, ev.id)))
      .limit(1),
    autoRuleOf(db, m.orgId, ev.id),
    autoOrgOf(db, m.orgId),
    db.get<{
      later: number;
      org: number;
      ev: number;
    }>(sql`select ${laterWhatsApp({ id: o.id, orgId: o.orgId, eventId: o.eventId, guestId: o.guestId, createdAt: o.createdAt }, m.id)} as later,
      ${autoOnDay(m.orgId, day, null, m.id)} as org, ${autoOnDay(m.orgId, day, ev.id, m.id)} as ev`),
  ]);
  const platform = isPlatformProvider(m.provider);
  const message: HeldMessage = {
    id: o.id,
    orgId: o.orgId,
    eventId: ev.id,
    guestId: g.id,
    channel: o.channel,
    kind: o.kind,
    state: o.state,
    errorCode: o.errorCode,
    failedAt: o.failedAt,
    isRetry: false,
    retried: false,
    superseded: Boolean(Number(facts?.later ?? 0)),
    hasTemplate: Boolean(m.template),
    platform,
    guest: { status: isStatus(g.status) ? g.status : "not_called", deleted: g.deletedAt !== null, stopped: false, hasPhone: true },
    event: {
      status: ev.status,
      deleted: false,
      startAt: eventStartAt(
        ev.startsOn,
        sessions.map((x) => x.startsAt),
      ),
      consent: consent.length > 0,
      paused: rule?.paused ?? false,
    },
  };
  const r = retryRecheck({
    now: Math.max(now, m.createdAt),
    message,
    org: { auto, autoUsed: Number(facts?.org ?? 0), sender: { ok: true, platform, room: Infinity } },
    event: { eventLimit: readAutoConfig(rule?.config).eventLimit, eventUsed: Number(facts?.ev ?? 0) },
  });
  if (r) return { hold: "skip" in r ? r.skip : r.wait };
  return { hold: null, when: stillDue(m, g, ev, o, sessions) };
}

function stillDue(
  m: MessageRow,
  g: GuestRow,
  ev: { id: string; startsOn: string | null },
  o: MessageRow,
  sessions: { id: string; startsAt: string | null }[],
): SQL {
  const phone = waNumber(g.phone);
  const email = emailKey(g.email);
  const read = JSON.stringify(sessions.map((x) => [x.id, x.startsAt]));
  return and(
    sql`exists (select 1 from guest g where g.id = ${g.id} and g.org_id = ${m.orgId} and g.deleted_at is null and g.phone is ${g.phone}
      and g.status in (select value from json_each(${JSON.stringify(PENDING_STATUSES)})))`,
    sql`exists (select 1 from event e where e.id = ${ev.id} and e.org_id = ${m.orgId} and e.deleted_at is null
      and e.status not in ('closed', 'archived') and e.starts_on is ${ev.startsOn})`,
    sql`(select count(*) from event_session es where es.event_id = ${ev.id} and es.org_id = ${m.orgId}) = ${sessions.length}`,
    sql`(select count(*) from event_session es join json_each(${read}) j on json_extract(j.value, '$[0]') = es.id and json_extract(j.value, '$[1]') is es.starts_at
      where es.event_id = ${ev.id} and es.org_id = ${m.orgId}) = ${sessions.length}`,
    consentSql(m.orgId, ev.id),
    sql`not ${orgPausedSql(m.orgId)}`,
    sql`not ${eventPausedSql(m.orgId, ev.id)}`,
    sql`not exists (select 1 from do_not_message d where d.org_id = ${m.orgId}
      and ((d.key_kind = 'phone' and d.key = ${phone}) or (d.key_kind = 'email' and d.key = ${email})))`,
    isPlatformProvider(m.provider) ? sql`not exists (select 1 from platform_stop p where p.key = ${phone})` : undefined,
    sql`not ${laterWhatsApp({ id: o.id, orgId: o.orgId, eventId: o.eventId, guestId: o.guestId, createdAt: o.createdAt }, m.id)}`,
  )!;
}
