import { and, asc, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import { MAX_HALL_SEATS, seatLabels, zoneNameKey, type SeatNumbering, type TableLite, type TableSeed } from "@protocol/domain";
import { type DB } from "../../context.ts";
import { newId } from "../../ids.ts";
import { chunks } from "../../invitations/plan.ts";
import { insertFrom, sqlId } from "../../writes.ts";
import { errorSays } from "../../transient.ts";
import { type ZoneRow, readSeatNos } from "./venue.ts";

const TABLE_ROWS_PER_INSERT = 5;

export const tableLite = (z: ZoneRow): TableLite => ({ id: z.id, no: z.tableNo ?? 0, name: z.name, seats: z.seats });
export const tablesOf = (zones: readonly ZoneRow[], hallId: string) => zones.filter((z) => z.hallId === hallId && z.tableNo !== null);

export function nameHolder(zones: readonly ZoneRow[], hallId: string, name: string, except?: string) {
  const key = zoneNameKey(name);
  const z = zones.find((x) => x.hallId === hallId && x.id !== except && zoneNameKey(x.name) === key);
  return z ? { no: z.tableNo, name: z.name } : null;
}

const tablesSum = (orgId: string, hallId: string) =>
  sql`(select coalesce(sum(z.seats), 0) from ${s.zone} z where z.hall_id = ${hallId} and z.org_id = ${orgId})`;

export function settleHall(
  db: DB,
  orgId: string,
  hallId: string,
  t: number,
  extra: { holds?: SQL; set?: { tableNoLast?: number; tableNumbered?: boolean } } = {},
) {
  const sum = tablesSum(orgId, hallId);
  const ok = extra.holds ? sql`${sum} <= ${MAX_HALL_SEATS} and (${extra.holds})` : sql`${sum} <= ${MAX_HALL_SEATS}`;
  return db
    .update(s.hall)
    .set({ ...extra.set, seats: sql`case when ${ok} then ${sum} else null end`, updatedAt: t })
    .where(and(eq(s.hall.id, hallId), eq(s.hall.orgId, orgId), isNotNull(s.hall.tableWord)));
}
export const seatsRefused = (e: unknown) => errorSays(e, /NOT NULL constraint failed: hall\.seats/i);

export function tableInserts(
  db: DB,
  a: { orgId: string; eventId: string; hallId: string; userName: string; t: number },
  seeds: readonly TableSeed[],
) {
  const rows = seeds.map((x) => ({
    id: newId(),
    orgId: a.orgId,
    eventId: a.eventId,
    hallId: a.hallId,
    name: x.name,
    nameEn: null,
    seats: x.seats,
    seatPrefix: x.numbering?.prefix ?? null,
    seatFrom: x.numbering?.from ?? null,
    seatTo: x.numbering?.to ?? null,
    typeId: null,
    tableNo: x.no,
    label: null,
    nameKey: zoneNameKey(x.name),
    sort: x.no,
    version: 1,
    createdAt: a.t,
    updatedAt: a.t,
    updatedBy: a.userName,
  }));
  return { rows, items: chunks(rows, TABLE_ROWS_PER_INSERT).map((ch) => db.insert(s.zone).values(ch)) };
}

export const lostRace = (e: unknown) =>
  errorSays(e, /UNIQUE constraint failed: zone\.hall_id, zone\.(table_no|name_key)|FOREIGN KEY constraint failed/i);
export const nameRace = (e: unknown) => errorSays(e, /UNIQUE constraint failed: zone\.hall_id, zone\.name_key/i);

export const hallZones = (orgId: string, hallId: string) =>
  sql`(select z.id from ${s.zone} z where z.hall_id = ${hallId} and z.org_id = ${orgId})`;
export const oneZone = (zoneId: string) => sql`(${zoneId})`;

export async function placedIn(db: DB, orgId: string, zones: SQL) {
  const rows = await db
    .select({
      id: s.placement.id,
      version: s.placement.version,
      zoneId: s.placement.zoneId,
      sessionKey: s.placement.sessionKey,
      seats: s.guest.seats,
      seatNos: s.placement.seatNos,
    })
    .from(s.placement)
    .innerJoin(s.guest, and(eq(s.guest.id, s.placement.guestId), eq(s.guest.orgId, orgId)))
    .where(and(eq(s.placement.orgId, orgId), sql`${s.placement.zoneId} in ${zones}`, isNull(s.placement.removedAt)))
    .orderBy(asc(s.placement.createdAt), asc(s.placement.id));
  return rows.map((r) => ({
    id: r.id,
    version: r.version,
    zoneId: r.zoneId ?? "",
    sessionKey: r.sessionKey,
    seats: r.seats,
    seatNos: readSeatNos(r.seatNos),
  }));
}

export function seatsStillFit(
  orgId: string,
  zoneId: string,
  before: number,
  next: { seats: number; numbering: SeatNumbering | null },
  confirm: boolean,
): SQL {
  const live = sql`p.org_id = ${orgId} and p.zone_id = ${zoneId} and p.removed_at is null`;
  const labels = JSON.stringify(seatLabels(next.numbering, next.seats));
  const kept = sql`not exists (select 1 from ${s.placement} p, json_each(p.seat_nos) j where ${live} and j.value not in (select value from json_each(${labels})))`;
  if (confirm || next.seats >= before) return kept;
  const fullest = sql`(select coalesce(max(x.held), 0) from (select sum(g.seats) as held from ${s.placement} p join ${s.guest} g on g.id = p.guest_id and g.org_id = ${orgId} where ${live} group by p.session_key) x)`;
  return sql`${kept} and ${next.seats} >= ${fullest}`;
}

export const nameStillFree = (orgId: string, hallId: string, zoneId: string, name: string) =>
  sql`not exists (select 1 from ${s.zone} z where z.hall_id = ${hallId} and z.org_id = ${orgId} and z.id <> ${zoneId}
    and (z.name_key = ${zoneNameKey(name)} or (z.name_key is null and z.name = ${name})))`;

export const tablesAsRead = (orgId: string, hallId: string, tables: readonly ZoneRow[]) => {
  const mine = sql`z.hall_id = ${hallId} and z.org_id = ${orgId} and z.table_no is not null`;
  const seen = JSON.stringify(tables.map((z) => `${z.id}:${z.version}`));
  return sql`(select count(*) from ${s.zone} z where ${mine}) = ${tables.length}
    and not exists (select 1 from ${s.zone} z where ${mine} and z.id || ':' || z.version not in (select value from json_each(${seen})))`;
};

export const liveIn = (orgId: string, eventId: string, zones: SQL) =>
  and(
    eq(s.placement.orgId, orgId),
    eq(s.placement.eventId, eventId),
    sql`${s.placement.zoneId} in ${zones}`,
    isNull(s.placement.removedAt),
  )!;

export function unplaceZoneItems(
  db: DB,
  a: { orgId: string; eventId: string; userId: string; userName: string; t: number },
  zones: SQL,
  guard: SQL,
): BatchItem<"sqlite">[] {
  const live = liveIn(a.orgId, a.eventId, zones);
  return [
    insertFrom(
      db,
      s.activity,
      {
        id: sqlId,
        orgId: a.orgId,
        eventId: a.eventId,
        guestId: sql`${s.placement.guestId}`,
        userId: a.userId,
        userName: a.userName,
        action: "update",
        field: "placement",
        oldValue: zoneLabel(a.orgId)(sql`${s.placement.zoneId}`),
        newValue: null,
        at: a.t,
      },
      sql`${s.placement} where ${live} and ${guard}`,
    ),
    db
      .update(s.placement)
      .set({ removedAt: a.t, version: sql`${s.placement.version} + 1`, updatedAt: a.t, updatedBy: a.userName })
      .where(and(live, guard))
      .returning({ id: s.placement.id }),
  ];
}

export const zoneLabel = (orgId: string) => (zoneCol: SQL) =>
  sql`(select h.name || ' / ' || z.name from ${s.zone} z join ${s.hall} h on h.id = z.hall_id where z.id = ${zoneCol} and z.org_id = ${orgId})`;

export const liveCount = async (db: DB, orgId: string, eventId: string, zones: SQL) =>
  Number(
    (
      await db
        .select({ n: sql<number>`count(*)` })
        .from(s.placement)
        .where(liveIn(orgId, eventId, zones))
    )[0]?.n ?? 0,
  );

export async function typeOk(db: DB, orgId: string, eventId: string, typeId: string | null): Promise<boolean> {
  if (!typeId) return true;
  const [x] = await db
    .select({ id: s.guestType.id })
    .from(s.guestType)
    .where(and(eq(s.guestType.id, typeId), eq(s.guestType.eventId, eventId), eq(s.guestType.orgId, orgId)));
  return Boolean(x);
}
