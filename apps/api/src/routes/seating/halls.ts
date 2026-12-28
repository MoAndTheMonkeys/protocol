import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import {
  cleanHall,
  cleanHallMeta,
  cleanHallSetup,
  cleanOrder,
  cleanTableWord,
  cleanTableWordEn,
  englishWordFor,
  MAX_HALLS,
  renameForWord,
  zoneNameKey,
  zoneRemoval,
} from "@protocol/domain";
import { allow, allowAny, type AppEnv } from "../../context.ts";
import { newId } from "../../ids.ts";
import { writableEvent } from "../../eventWrites.ts";
import { exists } from "../../writes.ts";
import { jsonBody, omit, versionIn } from "../routeHelpers.ts";
import { eventRead, hallsOf, hallView, notDoorDay, sessionsOf, zonesOf, zoneView, type HallRow, type ZoneRow } from "./venue.ts";
import { tableInserts, tablesOf, tableLite, tablesAsRead, nameRace, hallZones, liveCount, liveIn, unplaceZoneItems } from "./zoneWrites.ts";

export const halls = new Hono<AppEnv>();

const hallsReaders = allowAny("seating.totals", "door.read", "venue.manage");
const hallsEditors = allow("venue.manage");
halls.get(
  "/events/:eventId/halls",
  createMiddleware<AppEnv>((c, next) => (c.req.query("edit") === undefined ? hallsReaders : hallsEditors)(c, next)),
  async (c) => {
    const { db, orgId } = c.var;
    const eventId = c.req.param("eventId");
    const [[ev], halls, zones, sessions] = await db.batch([
      eventRead(db, orgId, eventId),
      hallsOf(db, orgId, eventId),
      zonesOf(db, orgId, eventId),
      sessionsOf(db, orgId, eventId),
    ]);
    if (!ev) return c.json({ error: "not_found" }, 404);
    const closed = notDoorDay(c.var.role, ev);
    if (closed) return c.json(closed, 403);
    return c.json({
      halls: halls.map((h) => ({ ...hallView(h), zones: zones.filter((z) => z.hallId === h.id).map(zoneView) })),
      sessions,
      eventStatus: ev.status,
    });
  },
);

halls.post("/events/:eventId/halls", allow("venue.manage"), writableEvent, async (c) => {
  const { db, orgId, user, eventId, land } = c.var;
  const halls = await hallsOf(db, orgId, eventId);
  if (halls.length >= MAX_HALLS) return c.json({ error: "too_many_halls" }, 400);
  const res = cleanHallSetup(
    await jsonBody(c),
    halls.map((h) => h.name),
  );
  if (!res.ok) return c.json({ error: res.error }, 400);
  const t = Date.now();
  const row = {
    id: newId(),
    orgId,
    eventId,
    ...res.setup.hall,
    tableWord: res.setup.tableWord,
    tableWordEn: res.setup.tableWordEn,
    tableNoLast: res.setup.tables.at(-1)?.no ?? null,
    tableNumbered: res.setup.tableWord !== null ? res.setup.tables[0]!.numbering !== null : null,
    sort: (halls.at(-1)?.sort ?? -1) + 1,
    version: 1,
    createdAt: t,
    updatedAt: t,
    updatedBy: user.name,
  };
  const tables = tableInserts(db, { orgId, eventId, hallId: row.id, userName: user.name, t }, res.setup.tables);
  await land([db.insert(s.hall).values(row), ...tables.items]);
  return c.json({ hall: { ...hallView(row as HallRow), zones: tables.rows.map((z) => zoneView(z as ZoneRow)) } }, 201);
});

halls.put("/events/:eventId/halls/order", allow("venue.manage"), writableEvent, async (c) => {
  const { db, orgId, eventId, land } = c.var;
  const halls = await hallsOf(db, orgId, eventId);
  const ids = cleanOrder(
    (await jsonBody(c)).ids,
    halls.map((h) => h.id),
  );
  if (!ids) return c.json({ error: "order_invalid" }, 400);
  await land(
    ids.map((id, i) =>
      db
        .update(s.hall)
        .set({ sort: i })
        .where(and(eq(s.hall.id, id), eq(s.hall.orgId, orgId), eq(s.hall.eventId, eventId))),
    ),
  );
  return c.json({ ok: true, ids });
});

halls.patch("/events/:eventId/halls/:hallId", allow("venue.manage"), writableEvent, async (c) => {
  const { db, orgId, user, eventId, land } = c.var;
  const body = await jsonBody(c);
  const version = versionIn(body.version);
  if (version === null) return c.json({ error: "version_required" }, 400);
  const halls = await hallsOf(db, orgId, eventId);
  const cur = halls.find((h) => h.id === c.req.param("hallId"));
  if (!cur) return c.json({ error: "not_found" }, 404);
  if (cur.version !== version) return c.json({ error: "stale", current: hallView(cur) }, 409);
  const { tableWord: rawWord, tableWordEn: rawWordEn, seats: rawSeats, ...rest } = omit(body, "version");
  const others = halls.filter((h) => h.id !== cur.id).map((h) => h.name);
  const merged = { name: cur.name, nameEn: cur.nameEn, ...rest };
  const t = Date.now();
  const at = and(eq(s.hall.id, cur.id), eq(s.hall.orgId, orgId))!;
  const items: BatchItem<"sqlite">[] = [];
  if (cur.tableWord === null) {
    if (rawWord !== undefined || rawWordEn !== undefined) return c.json({ error: "hall_not_tables" }, 400);
    const res = cleanHall({ ...merged, seats: "seats" in body ? rawSeats : cur.seats }, others, cur.name);
    if (!res.ok) return c.json({ error: res.error }, 400);
    items.push(
      db
        .update(s.hall)
        .set({ ...res.hall, version: version + 1, updatedAt: t, updatedBy: user.name })
        .where(and(at, eq(s.hall.version, version)))
        .returning(),
    );
  } else {
    if ("seats" in body && rawSeats !== cur.seats) return c.json({ error: "seats_from_tables" }, 400);
    const res = cleanHallMeta(merged, others, cur.name);
    if (!res.ok) return c.json({ error: res.error }, 400);
    const word = rawWord === undefined ? cur.tableWord : cleanTableWord(rawWord);
    if (!word) return c.json({ error: "word_required" }, 400);
    const wordEn =
      rawWordEn !== undefined
        ? cleanTableWordEn(rawWordEn)
        : { ok: true as const, word: word !== cur.tableWord ? englishWordFor(word) : cur.tableWordEn };
    if (!wordEn.ok) return c.json({ error: "word_en_invalid" }, 400);
    const tables = word !== cur.tableWord ? tablesOf(await zonesOf(db, orgId, eventId), cur.id) : [];
    if (word !== cur.tableWord) {
      const renamed = renameForWord(tables.map(tableLite), cur.tableWord, word);
      if (!renamed.ok) return c.json({ error: renamed.error, taken: renamed.taken }, 400);
    }
    const guard =
      word !== cur.tableWord ? and(eq(s.hall.version, version), tablesAsRead(orgId, cur.id, tables)) : eq(s.hall.version, version);
    items.push(
      db
        .update(s.hall)
        .set({ ...res.hall, tableWord: word, tableWordEn: wordEn.word, version: version + 1, updatedAt: t, updatedBy: user.name })
        .where(and(at, guard))
        .returning(),
    );
    if (word !== cur.tableWord) {
      items.push(
        db
          .update(s.zone)
          .set({
            name: sql`${word} || ' ' || ${s.zone.tableNo}`,
            nameKey: sql`${zoneNameKey(word)} || ' ' || ${s.zone.tableNo}`,
            version: sql`${s.zone.version} + 1`,
            updatedAt: t,
            updatedBy: user.name,
          })
          .where(
            and(
              eq(s.zone.hallId, cur.id),
              eq(s.zone.orgId, orgId),
              isNotNull(s.zone.tableNo),
              sql`${s.zone.name} = ${cur.tableWord} || ' ' || ${s.zone.tableNo}`,
              exists(s.hall, and(at, eq(s.hall.version, version + 1), eq(s.hall.updatedAt, t), eq(s.hall.tableWord, word))),
            ),
          ),
      );
    }
  }
  let written: HallRow | undefined;
  try {
    const landed = await land(items);
    [written] = landed[0] as HallRow[];
  } catch (e) {
    if (!nameRace(e)) throw e;
  }
  if (written) return c.json({ hall: hallView(written) });
  const [row] = await db.select().from(s.hall).where(at);
  return row ? c.json({ error: "stale", current: hallView(row) }, 409) : c.json({ error: "not_found" }, 404);
});

halls.delete("/events/:eventId/halls/:hallId", allow("venue.manage"), writableEvent, async (c) => {
  const { db, orgId, user, eventId, land } = c.var;
  const body = await jsonBody(c);
  const version = versionIn(body.version);
  if (version === null) return c.json({ error: "version_required" }, 400);
  const [cur] = await db
    .select()
    .from(s.hall)
    .where(and(eq(s.hall.id, c.req.param("hallId")), eq(s.hall.orgId, orgId), eq(s.hall.eventId, eventId)));
  if (!cur) return c.json({ error: "not_found" }, 404);
  if (cur.version !== version) return c.json({ error: "stale", current: hallView(cur) }, 409);
  const zones = hallZones(orgId, cur.id);
  const confirm = body.confirm === true;
  const plan = zoneRemoval(await liveCount(db, orgId, eventId, zones), { moveTo: null, confirm });
  if (!plan.ok) return c.json({ error: "hall_in_use", guests: plan.guests }, 409);
  const t = Date.now();
  const at = and(eq(s.hall.id, cur.id), eq(s.hall.orgId, orgId), eq(s.hall.version, version))!;
  const guard = confirm
    ? exists(s.hall, at)
    : sql`${exists(s.hall, at)} and not exists (select 1 from ${s.placement} where ${liveIn(orgId, eventId, zones)})`;
  const items = [
    ...(confirm ? unplaceZoneItems(db, { orgId, eventId, userId: user.id, userName: user.name, t }, zones, guard) : []),
    db.delete(s.zone).where(and(eq(s.zone.hallId, cur.id), eq(s.zone.orgId, orgId), guard)),
    db.delete(s.hall).where(and(at, guard)),
  ];
  const res = await land(items);
  const [still] = await db.select({ id: s.hall.id }).from(s.hall).where(eq(s.hall.id, cur.id));
  if (still) {
    const guests = confirm ? 0 : await liveCount(db, orgId, eventId, zones);
    return guests ? c.json({ error: "hall_in_use", guests }, 409) : c.json({ error: "stale" }, 409);
  }
  return c.json({ ok: true, unplaced: confirm ? (res[1] as unknown[]).length : 0 });
});
