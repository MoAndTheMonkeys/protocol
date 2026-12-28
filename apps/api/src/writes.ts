import { and, eq, getTableColumns, is, isNotNull, isNull, notInArray, SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import * as s from "@protocol/db";
import { READ_ONLY_EVENT_STATUSES } from "@protocol/domain";
import type { DB } from "./context.ts";
import { newId } from "./ids.ts";

type InsertColumn = Parameters<typeof sql.param>[1] & { default?: unknown; defaultFn?: () => unknown; shouldDisableInsert(): boolean };

const columnDefault = (col: InsertColumn): unknown => (col.default !== undefined && col.default !== null ? col.default : null);

function selectedValues(table: SQLiteTable, values: object, missing: (col: InsertColumn) => unknown): SQL {
  const given = values as Record<string, unknown>;
  const cols = Object.entries(getTableColumns(table) as unknown as Record<string, InsertColumn>).filter(
    ([, col]) => !col.shouldDisableInsert(),
  );
  return sql.join(
    cols.map(([key, col]) => {
      const value = given[key] !== undefined ? given[key] : missing(col);
      return is(value, SQL) ? value : sql`${sql.param(value, col)}`;
    }),
    sql`, `,
  );
}

export function insertIf<T extends SQLiteTable>(
  db: DB,
  table: T,
  values: { [K in keyof T["$inferInsert"]]: T["$inferInsert"][K] | SQL },
  when: SQL,
): BatchItem<"sqlite"> {
  const row = selectedValues(table, values, (col) => columnDefault(col) ?? (col.defaultFn ? col.defaultFn() : null));
  return db.insert(table).select(sql`select ${row} where ${when}`) as unknown as BatchItem<"sqlite">;
}

export function insertFrom<T extends SQLiteTable>(
  db: DB,
  table: T,
  values: { [K in keyof T["$inferInsert"]]?: T["$inferInsert"][K] | SQL },
  from: SQL,
): BatchItem<"sqlite"> {
  const row = selectedValues(table, values, columnDefault);
  return db.insert(table).select(sql`select ${row} from ${from}`) as unknown as BatchItem<"sqlite">;
}

export const sqlId = sql`lower(printf('%012x', cast((julianday('now') - 2440587.5) * 86400000 as integer)) || hex(randomblob(10)))`;

export const exists = (table: SQLiteTable, cond: SQL | undefined): SQL => sql`exists (select 1 from ${table} where ${cond})`;

type Line = Omit<
  { [K in keyof typeof s.activity.$inferInsert]: (typeof s.activity.$inferInsert)[K] | SQL },
  "id" | "orgId" | "userId" | "userName"
>;

export const lineBy = <L extends Line>(who: { orgId: string; user: { id: string; name: string } }, line: L) => ({
  id: newId(),
  orgId: who.orgId,
  userId: who.user.id,
  userName: who.user.name,
  ...line,
});

export const eventTakesWrites = (orgId: string, eventId: string | SQL): SQL =>
  exists(
    s.event,
    and(
      eq(s.event.id, eventId),
      eq(s.event.orgId, orgId),
      isNull(s.event.deletedAt),
      notInArray(s.event.status, [...READ_ONLY_EVENT_STATUSES]),
    ),
  );

export const DUPLICATE_GUEST = /NOT NULL constraint failed: guest\.name_key/;

type NewGuest = typeof s.guest.$inferInsert;

const liveGuestName = (orgId: string, eventId: string, key: string | SQL) =>
  and(eq(s.guest.eventId, eventId), eq(s.guest.nameKey, key), eq(s.guest.orgId, orgId), isNull(s.guest.deletedAt));

export function importNameConflict(orgId: string, eventId: string, nameKeys: readonly string[]) {
  return sql`exists (select 1 from json_each(${JSON.stringify(nameKeys)}) as candidate
    cross join ${s.guest} where ${liveGuestName(orgId, eventId, sql`candidate.value`)})`;
}

const MAX_JSON_ROWS = 1000;
const MAX_JSON_BYTES = 480_000;
const EMPTY_JSON_ARRAY_BYTES = "[]".length;

export function jsonRows(rows: readonly object[]): SQL[] {
  const encoder = new TextEncoder();
  const sources: SQL[] = [];
  let entries: string[] = [];
  let size = EMPTY_JSON_ARRAY_BYTES;
  const source = () => sql`json_each(${`[${entries.join(",")}]`}) as j`;
  for (const row of rows) {
    const entry = JSON.stringify(row);
    const growth = encoder.encode(entry).byteLength + 1;
    if (entries.length && (entries.length === MAX_JSON_ROWS || size + growth > MAX_JSON_BYTES)) {
      sources.push(source());
      entries = [];
      size = EMPTY_JSON_ARRAY_BYTES;
    }
    entries.push(entry);
    size += growth;
  }
  if (entries.length) sources.push(source());
  return sources;
}

export function jsonField(key: string): SQL {
  return sql`json_extract(j.value, ${`$.${key}`})`;
}

export function insertGuests(db: DB, rows: readonly NewGuest[], checkNames = false): BatchItem<"sqlite">[] {
  const batch = rows[0];
  if (!batch) return [];
  const { orgId, eventId, importJobId, createdAt, updatedAt, updatedBy } = batch;
  const data = rows.map(
    ({
      id,
      honorific,
      name,
      nameKey,
      position,
      entity,
      phone,
      email,
      typeId,
      status,
      sessionId,
      seats,
      stars,
      notes,
      details,
      personId,
    }) => ({
      id,
      honorific,
      name,
      nameKey,
      position,
      entity,
      phone,
      email,
      typeId,
      status,
      sessionId,
      seats,
      stars,
      notes,
      details,
      personId,
    }),
  );
  const key = jsonField("nameKey");
  const duplicate = exists(s.guest, liveGuestName(orgId, eventId, key));
  return jsonRows(data).map((from) =>
    insertFrom(
      db,
      s.guest,
      {
        id: jsonField("id"),
        orgId,
        eventId,
        importJobId,
        createdAt,
        updatedAt,
        updatedBy,
        honorific: jsonField("honorific"),
        name: jsonField("name"),
        nameKey: checkNames ? sql`case when ${key} = '' or not ${duplicate} then ${key} end` : key,
        position: jsonField("position"),
        entity: jsonField("entity"),
        phone: jsonField("phone"),
        email: jsonField("email"),
        typeId: jsonField("typeId"),
        status: jsonField("status"),
        sessionId: jsonField("sessionId"),
        seats: jsonField("seats"),
        stars: jsonField("stars"),
        notes: jsonField("notes"),
        details: jsonField("details"),
        personId: jsonField("personId"),
      },
      from,
    ),
  );
}

export function guestAt(orgId: string, id: string, version: number, deleted?: boolean): SQL {
  return and(
    eq(s.guest.id, id),
    eq(s.guest.orgId, orgId),
    eq(s.guest.version, version),
    deleted === undefined ? undefined : deleted ? isNotNull(s.guest.deletedAt) : isNull(s.guest.deletedAt),
  )!;
}

export function batchOf(db: DB, items: BatchItem<"sqlite">[]) {
  return db.batch(items as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
}
