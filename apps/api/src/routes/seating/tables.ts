import { Hono } from "hono";
import { and, eq, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  checkSeatChange,
  cleanTableRange,
  MAX_HALL_SEATS,
  MAX_TABLES_PER_HALL,
  nextTableNo,
  planTables,
  tableNumbering,
} from "@protocol/domain";
import { allow, type AppEnv, type DB } from "../../context.ts";
import { writableEvent } from "../../eventWrites.ts";
import { jsonBody, versionIn } from "../routeHelpers.ts";
import { venueOf, type ZoneRow, zoneView, zonesOf } from "./venue.ts";
import {
  tablesOf,
  tableLite,
  tableInserts,
  settleHall,
  lostRace,
  seatsRefused,
  typeOk,
  placedIn,
  hallZones,
  seatsStillFit,
} from "./zoneWrites.ts";

export const tables = new Hono<AppEnv>();

async function tablesHall(db: DB, orgId: string, eventId: string, hallId: string) {
  const { halls, zones } = await venueOf(db, orgId, eventId);
  const hall = halls.find((h) => h.id === hallId);
  if (!hall) return { error: "not_found" as const, status: 404 as const };
  if (hall.tableWord === null) return { error: "hall_not_tables" as const, status: 400 as const };
  return { hall, word: hall.tableWord, tables: tablesOf(zones, hall.id) };
}

tables.post("/events/:eventId/halls/:hallId/tables", allow("venue.manage"), writableEvent, async (c) => {
  const { db, orgId, user, eventId, land } = c.var;
  const hallId = c.req.param("hallId");
  const body = await jsonBody(c);
  const add = async () => {
    const th = await tablesHall(db, orgId, eventId, hallId);
    if ("error" in th) return c.json({ error: th.error }, th.status);
    const lastTable = th.tables.reduce<ZoneRow | null>((a, z) => (!a || (z.tableNo ?? 0) > (a.tableNo ?? 0) ? z : a), null);
    const numbered =
      typeof body.numbered === "boolean" ? body.numbered : lastTable ? lastTable.seatFrom !== null : th.hall.tableNumbered === true;
    const firstNo = nextTableNo(th.tables.map(tableLite), th.hall.tableNoLast);
    const plan = planTables({ word: th.word, count: body.count, seats: body.seats, firstNo, numbered }, th.tables.map(tableLite));
    if (!plan.ok) return c.json({ error: plan.error }, 400);
    const t = Date.now();
    const made = tableInserts(db, { orgId, eventId, hallId: th.hall.id, userName: user.name, t }, plan.tables);
    const last = th.hall.tableNoLast;
    try {
      await land([
        ...made.items,
        settleHall(db, orgId, th.hall.id, t, {
          holds: sql`table_no_last is ${last} and table_word = ${th.word}`,
          set: { tableNoLast: plan.tables.at(-1)!.no, tableNumbered: numbered },
        }),
      ]);
    } catch (e) {
      if (lostRace(e)) return "raced" as const;
      if (!seatsRefused(e)) throw e;
      const again = await tablesHall(db, orgId, eventId, th.hall.id);
      const held = "error" in again ? 0 : again.tables.reduce((n, z) => n + z.seats, 0);
      return "error" in again ||
        again.hall.tableNoLast !== last ||
        again.word !== th.word ||
        held + plan.tables.reduce((n, z) => n + z.seats, 0) <= MAX_HALL_SEATS
        ? ("raced" as const)
        : c.json({ error: "hall_too_big" }, 400);
    }
    return c.json({ zones: made.rows.map((z) => zoneView(z as ZoneRow)) }, 201);
  };
  const first = await add();
  if (first !== "raced") return first;
  const second = await add();
  return second !== "raced" ? second : c.json({ error: "stale" }, 409);
});

function seenTables(v: unknown): Map<string, { no: number; version: number }> | null {
  if (!Array.isArray(v) || v.length > MAX_TABLES_PER_HALL) return null;
  const out = new Map<string, { no: number; version: number }>();
  for (const x of v) {
    const r = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const version = versionIn(r.version);
    if (typeof r.id !== "string" || !r.id || typeof r.no !== "number" || !Number.isInteger(r.no) || version === null) return null;
    out.set(r.id, { no: r.no, version });
  }
  return out;
}

tables.patch("/events/:eventId/halls/:hallId/tables", allow("venue.manage"), writableEvent, async (c) => {
  const { db, orgId, user, eventId, land } = c.var;
  const th = await tablesHall(db, orgId, eventId, c.req.param("hallId"));
  if ("error" in th) return c.json({ error: th.error }, th.status);
  const body = await jsonBody(c);
  const seen = seenTables(body.seen);
  if (!seen) return c.json({ error: "version_required" }, 400);
  const range = cleanTableRange(body, th.tables.map(tableLite));
  const from = body.from as number;
  const to = body.to as number;
  const shown = [...seen].filter(([, x]) => x.no >= from && x.no <= to);
  if (!range.ok) {
    return range.error === "range_empty" && shown.length
      ? c.json({ error: "stale", updated: [], stale: [...new Set(shown.map(([, x]) => x.no))].sort((a, b) => a - b), current: [] }, 409)
      : c.json({ error: range.error }, 400);
  }
  const { change } = range;
  if (change.typeId && !(await typeOk(db, orgId, eventId, change.typeId))) return c.json({ error: "type_invalid" }, 400);
  const chosen = th.tables.filter((z) => range.ids.includes(z.id));
  const asSeen = chosen.filter((z) => seen.get(z.id)?.version === z.version && seen.get(z.id)?.no === z.tableNo);
  const selection = new Map<string, number>(shown.map(([id, x]) => [id, x.no]));
  for (const z of chosen) selection.set(z.id, z.tableNo ?? 0);
  const staleNos = (done: readonly { id: string }[]) =>
    [...new Set([...selection].filter(([id]) => !done.some((x) => x.id === id)).map(([, no]) => no))].sort((a, b) => a - b);
  if (!asSeen.length) return c.json({ error: "stale", updated: [], stale: staleNos([]), current: chosen.map(zoneView) }, 409);
  const seats = change.seats;
  const confirm = body.confirm === true;
  if (seats !== undefined) {
    const others = th.tables.filter((z) => !asSeen.includes(z)).reduce((n, z) => n + z.seats, 0);
    if (others + seats * asSeen.length > MAX_HALL_SEATS) return c.json({ error: "hall_too_big" }, 400);
    const placed = await placedIn(db, orgId, hallZones(orgId, th.hall.id));
    const checks = asSeen.map((z) => ({
      z,
      r: checkSeatChange(
        z,
        { seats, numbering: tableNumbering(seats, z.seatFrom !== null) },
        placed.filter((p) => p.zoneId === z.id),
        confirm,
      ),
    }));
    const blocked = checks.filter((x) => !x.r.ok && x.r.error === "numbering_in_use").map((x) => x.z.tableNo);
    if (blocked.length) return c.json({ error: "numbering_in_use", tables: blocked }, 409);
    const over = checks.flatMap((x) => (!x.r.ok && x.r.error === "seats_below_held" ? [{ no: x.z.tableNo, held: x.r.held }] : []));
    if (over.length) return c.json({ error: "seats_below_held", tables: over }, 409);
  }
  const t = Date.now();
  const updates = asSeen.map((z) => {
    const n = seats !== undefined ? tableNumbering(seats, z.seatFrom !== null) : undefined;
    return db
      .update(s.zone)
      .set({
        ...(change.label !== undefined ? { label: change.label } : {}),
        ...(change.typeId !== undefined ? { typeId: change.typeId } : {}),
        ...(seats !== undefined ? { seats, seatPrefix: n?.prefix ?? null, seatFrom: n?.from ?? null, seatTo: n?.to ?? null } : {}),
        version: z.version + 1,
        updatedAt: t,
        updatedBy: user.name,
      })
      .where(
        and(
          eq(s.zone.id, z.id),
          eq(s.zone.orgId, orgId),
          eq(s.zone.version, z.version),
          seats !== undefined ? seatsStillFit(orgId, z.id, z.seats, { seats, numbering: n ?? null }, confirm) : undefined,
        ),
      )
      .returning();
  });
  let res: unknown[];
  try {
    const landed = await land([...updates, ...(seats !== undefined ? [settleHall(db, orgId, th.hall.id, t)] : [])]);
    res = landed;
  } catch (e) {
    if (seatsRefused(e)) return c.json({ error: "hall_too_big" }, 400);
    throw e;
  }
  const updated = res
    .slice(0, updates.length)
    .flatMap((rows) => rows as ZoneRow[])
    .sort((a, b) => (a.tableNo ?? 0) - (b.tableNo ?? 0));
  if (updated.length) return c.json({ updated: updated.map(zoneView), stale: staleNos(updated) });
  const now = tablesOf(await zonesOf(db, orgId, eventId), th.hall.id).filter((z) => range.ids.includes(z.id));
  return c.json({ error: "stale", updated: [], stale: staleNos([]), current: now.map(zoneView) }, 409);
});
