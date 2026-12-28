import { and, eq, inArray, isNull, sql, type InferSelectModel, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import {
  fillBlanks,
  nameKey,
  PeopleByNameKey,
  personFromGuest,
  type EventScope,
  type PersonKeys,
  type PersonPatch,
} from "@protocol/domain";
import { type DB } from "./context.ts";
import { newId } from "./ids.ts";
import { eventTakesWrites, insertFrom, jsonField, jsonRows } from "./writes.ts";
import { batchOnWritableEvent } from "./eventWrites.ts";

export type PersonRow = InferSelectModel<typeof s.person>;
export type FilledBlanks = { id: string; versionAfter: number; fields: PersonPatch };

export type GuestForPerson = {
  honorific?: string | null;
  name: string;
  position?: string | null;
  entity?: string | null;
  phone?: string | null;
  email?: string | null;
  stars?: number;
};

const keysOf = (p: PersonRow): PersonKeys => ({ id: p.id, nameKey: p.nameKey, phone: p.phone, phone2: p.phone2, entity: p.entity });

async function peopleOnEvent(db: DB, orgId: string, eventId: string): Promise<Set<string>> {
  const rows = await db
    .select({ personId: s.guest.personId })
    .from(s.guest)
    .where(and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), isNull(s.guest.deletedAt)));
  return new Set(rows.map((r) => r.personId).filter(Boolean) as string[]);
}

const hasLiveGuestRow = (reach: EventScope) => {
  const within = reach.all ? sql`` : sql` and lg.event_id in (select value from json_each(${JSON.stringify([...reach.events])}))`;
  return sql`exists (select 1 from guest lg join event le on le.id = lg.event_id where lg.person_id = ${s.person.id} and lg.org_id = ${s.person.orgId} and lg.deleted_at is null and le.deleted_at is null${within})`;
};

const NAME_KEYS_PER_READ = 500;

async function candidatesFor(db: DB, orgId: string, reach: EventScope, guests: readonly GuestForPerson[]): Promise<PersonRow[]> {
  const keys = [...new Set(guests.map((g) => nameKey(g.name)))];
  const reads = [];
  for (let i = 0; i < keys.length; i += NAME_KEYS_PER_READ)
    reads.push(
      db
        .select()
        .from(s.person)
        .where(
          and(
            eq(s.person.orgId, orgId),
            sql`${s.person.nameKey} in (select value from json_each(${JSON.stringify(keys.slice(i, i + NAME_KEYS_PER_READ))}))`,
            hasLiveGuestRow(reach),
          ),
        ),
    );
  return (await Promise.all(reads)).flat();
}

export async function linkPeople(
  db: DB,
  orgId: string,
  reach: EventScope,
  eventId: string,
  guests: readonly GuestForPerson[],
  userName: string,
  now = Date.now(),
): Promise<{ personIds: string[]; matched: ("phone" | "name" | null)[]; items: BatchItem<"sqlite">[]; filled: FilledBlanks[] }> {
  if (!guests.length) return { personIds: [], matched: [], items: [], filled: [] };
  const [pool, onEvent] = await Promise.all([candidatesFor(db, orgId, reach, guests), peopleOnEvent(db, orgId, eventId)]);
  const byId = new Map(pool.map((p) => [p.id, p]));
  const directory = new PeopleByNameKey(pool.map(keysOf));
  const fresh: (typeof s.person.$inferInsert)[] = [];
  const fills = new Map<string, PersonPatch>();
  const personIds: string[] = [];
  const matched: ("phone" | "name" | null)[] = [];
  for (const g of guests) {
    const key = nameKey(g.name);
    const m = directory.match({ nameKey: key, phone: g.phone ?? null, entity: g.entity ?? null }, onEvent);
    if (m.personId) {
      const p = byId.get(m.personId)!;
      const fill = fillBlanks({ ...p, ...(fills.get(p.id) ?? {}) } as PersonRow, g);
      if (Object.keys(fill).length) fills.set(p.id, { ...(fills.get(p.id) ?? {}), ...fill });
      personIds.push(p.id);
      matched.push(m.by);
      onEvent.add(p.id);
      continue;
    }
    const id = newId();
    const row = { id, orgId, ...personFromGuest(g), nameKey: key, version: 1, createdAt: now, updatedAt: now, updatedBy: userName };
    fresh.push(row);
    directory.add({ id, nameKey: key, phone: row.phone, phone2: null, entity: row.entity });
    byId.set(id, row as PersonRow);
    onEvent.add(id);
    personIds.push(id);
    matched.push(null);
  }
  const items: BatchItem<"sqlite">[] = jsonRows(fresh).map((from) =>
    insertFrom(
      db,
      s.person,
      {
        id: jsonField("id"),
        orgId,
        honorific: jsonField("honorific"),
        name: jsonField("name"),
        nameKey: jsonField("nameKey"),
        position: jsonField("position"),
        entity: jsonField("entity"),
        phone: jsonField("phone"),
        email: jsonField("email"),
        stars: jsonField("stars"),
        version: 1,
        createdAt: now,
        updatedAt: now,
        updatedBy: userName,
      },
      from,
    ),
  );
  const fillValue = (key: "phone" | "email" | "honorific" | "position" | "entity") => {
    const value = jsonField(key);
    return sql`case when ${value} is null then ${s.person[key]} else coalesce(nullif(${s.person[key]}, ''), ${value}) end`;
  };
  for (const from of jsonRows([...fills].map(([id, fill]) => ({ id, ...fill })))) {
    items.push(
      db
        .update(s.person)
        .set({
          phone: fillValue("phone"),
          email: fillValue("email"),
          honorific: fillValue("honorific"),
          position: fillValue("position"),
          entity: fillValue("entity"),
          version: sql`${s.person.version} + 1`,
          updatedAt: now,
        })
        .from(from)
        .where(and(eq(s.person.id, jsonField("id")), sql`+${s.person.orgId} = ${orgId}`)),
    );
  }
  const filled = [...fills].map(([id, fields]) => ({ id, versionAfter: byId.get(id)!.version + 1, fields }));
  return { personIds, matched, items, filled };
}

const FILLABLE = ["phone", "email", "honorific", "position", "entity"] as const;

export function readFilledBlanks(summary: string | null | undefined): FilledBlanks[] {
  try {
    const filled = (JSON.parse(summary ?? "{}") as { filled?: unknown }).filled;
    if (!Array.isArray(filled)) return [];
    return filled.filter(
      (f): f is FilledBlanks =>
        !!f && typeof f.id === "string" && Number.isInteger(f.versionAfter) && !!f.fields && typeof f.fields === "object",
    );
  } catch {
    return [];
  }
}

export function unfillBlanksItems(db: DB, orgId: string, filled: readonly FilledBlanks[], when: SQL, now: number): BatchItem<"sqlite">[] {
  const entries = filled.map((f) => ({
    id: f.id,
    versionAfter: f.versionAfter,
    ...Object.fromEntries(FILLABLE.filter((k) => typeof f.fields[k] === "string").map((k) => [k, f.fields[k]])),
  }));
  const clearedWhenStillFilled = (key: (typeof FILLABLE)[number]) =>
    sql`case when ${s.person[key]} = ${jsonField(key)} then null else ${s.person[key]} end`;
  return jsonRows(entries).map((from) =>
    db
      .update(s.person)
      .set({
        phone: clearedWhenStillFilled("phone"),
        email: clearedWhenStillFilled("email"),
        honorific: clearedWhenStillFilled("honorific"),
        position: clearedWhenStillFilled("position"),
        entity: clearedWhenStillFilled("entity"),
        version: sql`${s.person.version} + 1`,
        updatedAt: now,
      })
      .from(from)
      .where(
        and(
          eq(s.person.id, jsonField("id")),
          sql`+${s.person.orgId} = ${orgId}`,
          sql`${s.person.version} = ${jsonField("versionAfter")}`,
          when,
        ),
      ),
  );
}

export async function linkUnlinked(db: DB, orgId: string, userName: string, reach: EventScope, limit = 2000): Promise<number> {
  if (!reach.all && !reach.events.size) return 0;
  const rows = await db
    .select({
      id: s.guest.id,
      eventId: s.guest.eventId,
      honorific: s.guest.honorific,
      name: s.guest.name,
      position: s.guest.position,
      entity: s.guest.entity,
      phone: s.guest.phone,
      email: s.guest.email,
      stars: s.guest.stars,
    })
    .from(s.guest)
    .where(
      and(
        eq(s.guest.orgId, orgId),
        isNull(s.guest.personId),
        isNull(s.guest.deletedAt),
        reach.all ? undefined : inArray(s.guest.eventId, [...reach.events]),
        eventTakesWrites(orgId, sql`${s.guest.eventId}`),
      ),
    )
    .limit(limit);
  if (!rows.length) return 0;
  const byEvent = new Map<string, typeof rows>();
  for (const r of rows) {
    const list = byEvent.get(r.eventId);
    if (list) list.push(r);
    else byEvent.set(r.eventId, [r]);
  }
  for (const [eventId, list] of byEvent) {
    const link = await linkPeople(db, orgId, reach, eventId, list, userName);
    const links = list.map((g, i) => ({ id: g.id, personId: link.personIds[i]! }));
    await batchOnWritableEvent(db, orgId, eventId, [
      ...link.items,
      ...jsonRows(links).map((from) =>
        db
          .update(s.guest)
          .set({ personId: jsonField("personId") })
          .from(from)
          .where(and(eq(s.guest.id, jsonField("id")), sql`+${s.guest.orgId} = ${orgId} and +${s.guest.personId} is null`)),
      ),
    ]);
  }
  return rows.length;
}
