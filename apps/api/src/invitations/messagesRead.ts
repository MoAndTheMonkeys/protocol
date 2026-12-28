import { and, desc, eq, isNull, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import { retriedFrom, type HeldRetryState } from "@protocol/domain";
import type { DB } from "../context.ts";
import type { Env } from "../env.ts";
import { sha256Hex } from "../secrets.ts";
import { heldForItsGuest, heldRetryStates, heldRow } from "./heldRetryState.ts";
import { guestsWithAnOldLink } from "./oldLinks.ts";
import { decidingMessageFirst } from "./plan.ts";
import { keysOf, stopListFor } from "./stopList.ts";

const MESSAGES_SHOWN = 5000;
const MESSAGES_PER_STAMP_ROW = 4000;

const ofEventByEventIndex = (orgId: string, eventId: string, direction?: "out" | "in") =>
  and(
    eq(s.message.eventId, eventId),
    sql`+${s.message.orgId} = ${orgId}`,
    direction ? sql`+${s.message.direction} = ${direction}` : undefined,
  );

const stampReads = (db: DB, orgId: string, eventId: string) => {
  const m = s.message;
  const block = sql`"message"."rowid" / ${sql.raw(String(MESSAGES_PER_STAMP_ROW))}`;
  return [
    db
      .select({ id: s.event.id, status: s.event.status, startsOn: s.event.startsOn })
      .from(s.event)
      .where(and(eq(s.event.id, eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt))),
    db
      .select({
        text: sql<string>`group_concat(json_array("message"."rowid", ${m.createdAt}, ${m.state}, ${m.attempts}, ${m.errorCode}, ${m.batchId},
          ${m.sentAt}, ${m.deliveredAt}, ${m.readAt}, ${m.answeredAt}, ${m.failedAt}, ${m.linkStoppedAt}))`,
      })
      .from(m)
      .where(ofEventByEventIndex(orgId, eventId))
      .groupBy(block)
      .orderBy(block),
    db
      .select({
        text: sql<string>`json_array(count(*), sum(${s.guest.version}), sum(${s.guest.updatedAt}), max(${s.guest.updatedAt}), sum(${s.guest.needsCallAt}))`,
      })
      .from(s.guest)
      .where(and(eq(s.guest.eventId, eventId), eq(s.guest.orgId, orgId), isNull(s.guest.deletedAt))),
    db
      .select({ text: sql<string>`json_array(count(*), sum(${s.doNotMessage.createdAt}), max(${s.doNotMessage.createdAt}))` })
      .from(s.doNotMessage)
      .where(eq(s.doNotMessage.orgId, orgId)),
    db
      .select(heldRow)
      .from(m)
      .where(and(ofEventByEventIndex(orgId, eventId), heldForItsGuest)),
  ] as const;
};

const rowReads = (db: DB, orgId: string, eventId: string) => {
  const m = s.message;
  const shown = {
    id: m.id,
    guestId: m.guestId,
    channel: m.channel,
    kind: m.kind,
    state: m.state,
    errorCode: m.errorCode,
    attempts: m.attempts,
    batchId: m.batchId,
    auto: m.autoRule,
    autoStep: m.autoStep,
    dedupeKey: m.dedupeKey,
    createdAt: m.createdAt,
    sentAt: m.sentAt,
    deliveredAt: m.deliveredAt,
    readAt: m.readAt,
    answeredAt: m.answeredAt,
    failedAt: m.failedAt,
    linkStoppedAt: m.linkStoppedAt,
  };
  return [
    db
      .select(shown)
      .from(m)
      .where(ofEventByEventIndex(orgId, eventId, "out"))
      .orderBy(desc(m.createdAt))
      .limit(MESSAGES_SHOWN),
    db
      .select(shown)
      .from(m)
      .where(
        sql`(select count(*) from message c where c.event_id = ${eventId} and +c.org_id = ${orgId} and +c.direction = 'out') > ${MESSAGES_SHOWN}
          and ${m.id} in (
            select (select m.id from message m where m.event_id = g.event_id and m.guest_id = g.id and m.org_id = g.org_id and m.direction = 'out' order by ${decidingMessageFirst} limit 1)
            from guest g where g.event_id = ${eventId} and +g.org_id = ${orgId} and g.deleted_at is null
          )`,
      ),
    db
      .select({
        id: m.id,
        guestId: m.guestId,
        channel: m.channel,
        meaning: m.meaning,
        body: m.body,
        at: m.createdAt,
        lastDigits: sql<string | null>`case when ${m.guestId} is null then substr(${m.toKey}, -4) end`,
      })
      .from(m)
      .where(ofEventByEventIndex(orgId, eventId, "in"))
      .orderBy(desc(m.createdAt))
      .limit(MESSAGES_SHOWN),
    db
      .select({ id: s.guest.id, phone: s.guest.phone, email: s.guest.email, needsCallAt: s.guest.needsCallAt })
      .from(s.guest)
      .where(and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), isNull(s.guest.deletedAt))),
  ] as const;
};

type Texts = readonly { text: string }[];
const digestOf = async (value: unknown) => (await sha256Hex(JSON.stringify(value))).slice(0, 32);
const rowsDigest = (...parts: Texts[]) => digestOf(parts.map((rows) => rows.map((r) => r.text)));
const heldDigest = (held: Map<string, HeldRetryState>) => digestOf([...held].sort(([a], [b]) => (a < b ? -1 : 1)));

export async function messagesOf(env: Env, db: DB, orgId: string, eventId: string, known: string | undefined) {
  if (known) {
    const [[ev], messages, guests, stops, held] = await db.batch([...stampReads(db, orgId, eventId)]);
    if (!ev) return null;
    const rows = await rowsDigest(messages, guests, stops);
    if (known.startsWith(`${rows}.`)) {
      const version = `${rows}.${await heldDigest(await heldRetryStates(db, orgId, ev, held, Date.now(), env))}`;
      if (version === known) return { version, unchanged: true as const };
    }
  }
  const [[ev], messages, guestStamp, stops, heldRows, recent, latest, replies, guests] = await db.batch([
    ...stampReads(db, orgId, eventId),
    ...rowReads(db, orgId, eventId),
  ]);
  if (!ev) return null;
  const contacts = guests.map((g) => ({ id: g.id, ...keysOf(g) }));
  const [rows, held, onStopList, oldLinks] = await Promise.all([
    rowsDigest(messages, guestStamp, stops),
    heldRetryStates(db, orgId, ev, heldRows, Date.now(), env),
    stopListFor(db, orgId, contacts),
    guestsWithAnOldLink(db, orgId, guests),
  ]);
  const outbound = latest.length ? [...new Map([...recent, ...latest].map((m) => [m.id, m])).values()] : recent;
  return {
    version: `${rows}.${await heldDigest(held)}`,
    messages: outbound.map(({ dedupeKey, linkStoppedAt, ...m }) => ({
      ...m,
      retryOf: retriedFrom(dedupeKey),
      heldRetry: held.get(m.id) ?? null,
      linkStopped: linkStoppedAt !== null,
    })),
    replies,
    needsCall: Object.fromEntries(guests.flatMap((g) => (g.needsCallAt === null ? [] : [[g.id, g.needsCallAt]]))),
    oldLinks: [...oldLinks],
    doNotMessage: contacts.filter(onStopList).map((k) => k.id),
  };
}
