import { and, eq, isNotNull, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  autoKey,
  eventStartAt,
  isPlatformProvider,
  isStatus,
  retriedFrom,
  RETRY_RULE,
  WA_HELD,
  heldRetryState,
  type HeldRetryState,
  type RetryOrg,
} from "@protocol/domain";
import type { DB } from "../context.ts";
import type { Env } from "../env.ts";
import { senderFor } from "../channels/index.ts";
import { autoOrgOf, autoRuleOf } from "./auto.ts";
import { platformFlag, laterWhatsApp, platformStops, templateUsable } from "./heldRetryFacts.ts";
import { keysOf, stopListFor } from "./stopList.ts";

export const heldRow = {
  id: s.message.id,
  guestId: s.message.guestId,
  channel: s.message.channel,
  kind: s.message.kind,
  state: s.message.state,
  errorCode: s.message.errorCode,
  failedAt: s.message.failedAt,
  provider: s.message.provider,
  template: sql<string | null>`case when ${platformFlag} = 1 or ${s.message.template} is null then ${s.message.template} else '{}' end`,
};
export type HeldRow = { [K in Exclude<keyof typeof heldRow, "template">]: (typeof s.message.$inferSelect)[K] } & {
  template: string | null;
};

export const heldForItsGuest = and(
  eq(s.message.direction, "out"),
  eq(s.message.channel, "whatsapp"),
  eq(s.message.state, "failed"),
  eq(s.message.errorCode, WA_HELD),
  sql`${s.message.autoRule} is not ${RETRY_RULE}`,
  isNotNull(s.message.guestId),
);

export async function heldRetryStates(
  db: DB,
  orgId: string,
  ev: { id: string; status: string; startsOn: string | null },
  held: readonly HeldRow[],
  now: number,
  env: Env,
): Promise<Map<string, HeldRetryState>> {
  const out = new Map<string, HeldRetryState>();
  if (!held.length) return out;
  const m = s.message;
  const heldIds = sql`(select value from json_each(${JSON.stringify(held.map((x) => x.id))}))`;
  const retryKeys = sql`(select ${autoKey.retry("")} || value from json_each(${JSON.stringify(held.map((x) => x.id))}))`;
  const guestIds = sql`(select value from json_each(${JSON.stringify([...new Set(held.map((x) => x.guestId!))])}))`;
  const [[retryRows, laterRows, guestRows, sessions, consent], rule, auto, wa] = await Promise.all([
    db.batch([
      db
        .select({ key: m.dedupeKey, state: m.state })
        .from(m)
        .where(and(eq(m.orgId, orgId), sql`${m.dedupeKey} in ${retryKeys}`)),
      db
        .select({
          id: m.id,
          later: sql<number>`${laterWhatsApp({ id: m.id, orgId: m.orgId, eventId: m.eventId, guestId: m.guestId, createdAt: m.createdAt })}`,
        })
        .from(m)
        .innerJoin(s.event, and(eq(s.event.id, m.eventId), eq(s.event.orgId, m.orgId)))
        .where(sql`+${m.orgId} = ${orgId} and ${m.id} in ${heldIds}`),
      db
        .select({ id: s.guest.id, status: s.guest.status, deletedAt: s.guest.deletedAt, phone: s.guest.phone, email: s.guest.email })
        .from(s.guest)
        .where(sql`+${s.guest.orgId} = ${orgId} and ${s.guest.id} in ${guestIds}`),
      db
        .select({ startsAt: s.eventSession.startsAt })
        .from(s.eventSession)
        .where(and(eq(s.eventSession.eventId, ev.id), eq(s.eventSession.orgId, orgId))),
      db
        .select({ id: s.consent.id })
        .from(s.consent)
        .where(and(eq(s.consent.orgId, orgId), eq(s.consent.eventId, ev.id)))
        .limit(1),
    ]),
    autoRuleOf(db, orgId, ev.id),
    autoOrgOf(db, orgId),
    senderFor(env, db, orgId),
  ]);
  const retries = new Map(retryRows.map((x) => [retriedFrom(x.key) ?? "", x.state]));
  const later = new Set(laterRows.filter((x) => Number(x.later)).map((x) => x.id));
  const guests = new Map(guestRows.map((g) => [g.id, { ...g, ...keysOf(g) }]));
  const onSharedNumber = held.filter((x) => isPlatformProvider(x.provider));
  const [onStopList, sharedStops] = await Promise.all([
    stopListFor(db, orgId, [...guests.values()]),
    platformStops(
      db,
      onSharedNumber.map((x) => guests.get(x.guestId!)?.phone).filter((x): x is string => Boolean(x)),
    ),
  ]);
  const startAt = eventStartAt(
    ev.startsOn,
    sessions.map((x) => x.startsAt),
  );
  const org: Pick<RetryOrg, "auto" | "sender"> = {
    auto,
    sender: wa.ok ? { ok: true, platform: wa.sender === "platform", room: Infinity } : { ok: false, code: wa.code },
  };
  for (const x of held) {
    const g = guests.get(x.guestId!);
    if (!g) continue;
    const platform = isPlatformProvider(x.provider);
    const stopped = onStopList(g) || Boolean(platform && g.phone && sharedStops.has(g.phone));
    const retry = retries.get(x.id);
    const state = heldRetryState(
      {
        id: x.id,
        orgId,
        eventId: ev.id,
        guestId: x.guestId!,
        channel: x.channel,
        kind: x.kind,
        state: x.state,
        errorCode: x.errorCode,
        failedAt: x.failedAt,
        isRetry: false,
        retried: false,
        superseded: later.has(x.id),
        hasTemplate: templateUsable(x.provider, x.template),
        platform,
        guest: { status: isStatus(g.status) ? g.status : "not_called", deleted: g.deletedAt !== null, stopped, hasPhone: Boolean(g.phone) },
        event: { status: ev.status, deleted: false, startAt, consent: consent.length > 0, paused: rule?.paused ?? false },
      },
      retry ? { state: retry } : null,
      now,
      org,
    );
    if (state) out.set(x.id, state);
  }
  return out;
}
