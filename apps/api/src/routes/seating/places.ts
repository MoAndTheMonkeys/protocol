import { Hono } from "hono";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import { cleanPlaceItems, planPlacement, planUnplace, zoneUsage } from "@protocol/domain";
import { allow, type AppEnv } from "../../context.ts";
import { groupsOnWritableEvent, writableEvent, requireWritable } from "../../eventWrites.ts";
import { batchOf, eventTakesWrites, exists, insertFrom, insertIf, jsonField, jsonRows, lineBy, sqlId } from "../../writes.ts";
import { errorSays } from "../../transient.ts";
import { jsonBody } from "../routeHelpers.ts";
import { guestsWithPlace, placesIn, asPlaced, placeText } from "./placeReads.ts";
import { sessionsOf, sessionFrom, venueOf, numberingOf, sessionStillShown } from "./venue.ts";

export const places = new Hono<AppEnv>();

places.post("/events/:eventId/seating/place", allow("seating.place"), writableEvent, async (c) => {
  const { db, orgId, user, eventId } = c.var;
  const body = await jsonBody(c);
  const sessions = await sessionsOf(db, orgId, eventId);
  const ses = sessionFrom(sessions, body.sessionId);
  if (!ses.ok) return c.json({ error: ses.error }, 400);
  const it = cleanPlaceItems(body.items);
  if (!it.ok) return c.json({ error: it.error }, 400);
  const { halls, zones } = await venueOf(db, orgId, eventId);
  const zone = zones.find((z) => z.id === body.zoneId);
  if (!zone) return c.json({ error: "zone_invalid" }, 400);
  const hall = halls.find((h) => h.id === zone.hallId);
  const ids = it.items.map((i) => i.guestId);
  const found = await guestsWithPlace(db, orgId, eventId, ses.key, ids);
  const guests = new Map([...found].map(([id, x]) => [id, x.g]));
  const others = (await placesIn(db, orgId, eventId, ses.key, eq(s.placement.zoneId, zone.id)))
    .filter((r) => !found.has(r.guestId))
    .map(asPlaced);
  const seatNos = Array.isArray(body.seatNos) ? body.seatNos.filter((x): x is string => typeof x === "string").slice(0, 600) : null;
  const plan = planPlacement({
    zone: { id: zone.id, seats: zone.seats, numbering: numberingOf(zone) },
    items: it.items,
    guests,
    others,
    allowOver: body.allowOver === true,
    seatNos,
  });
  if (!plan.ok) {
    const status = plan.error === "stale" || plan.error === "over_capacity" || plan.error === "seat_taken" ? 409 : 400;
    const current =
      plan.error === "stale" ? plan.guestIds!.map((id) => ({ guestId: id, place: found.get(id)?.g.current ?? null })) : undefined;
    return c.json({ error: plan.error, guestIds: plan.guestIds, free: plan.free, need: plan.need, over: plan.over, current }, status);
  }
  const t = Date.now();
  const zoneById = new Map(zones.map((z) => [z.id, z]));
  const hallById = new Map(halls.map((h) => [h.id, h]));
  const zoneLive = exists(
    s.zone,
    and(eq(s.zone.id, zone.id), eq(s.zone.orgId, orgId), eq(s.zone.eventId, eventId), eq(s.zone.version, zone.version)),
  );
  const groupIds = JSON.stringify(ids);
  const outside = sql`p.org_id = ${orgId} and p.event_id = ${eventId} and p.zone_id = ${zone.id} and p.session_key = ${ses.key}
    and p.removed_at is null and p.guest_id not in (select value from json_each(${groupIds}))`;
  const partySeats = plan.rows.reduce((total, r) => total + r.seats, 0);
  const fits = sql`(select coalesce(sum(g.seats), 0) from ${s.placement} p join ${s.guest} g on g.id = p.guest_id where ${outside})
    + ${partySeats} <= (select z.seats from ${s.zone} z where z.id = ${zone.id} and z.org_id = ${orgId})`;
  const seatsFree = sql`not exists (select 1 from ${s.placement} p, json_each(p.seat_nos) occupied
    where ${outside}
    and occupied.value in (select value from json_each(j.value, '$.seatNos')))`;
  const checkFit = body.allowOver !== true && plan.over === 0;
  const planned = plan.rows.map((r) => {
    const x = found.get(r.guestId)!;
    const prior = x.row;
    const oldZone = x.zoneId ? zoneById.get(x.zoneId) : undefined;
    return {
      guestId: r.guestId,
      seats: r.seats,
      seatNos: r.seatNos,
      priorId: prior?.id ?? null,
      priorVersion: prior?.version ?? 0,
      priorRemoved: prior?.removed ?? false,
      oldValue: x.zoneId
        ? placeText(ses.session, oldZone ? hallById.get(oldZone.hallId) : undefined, oldZone, r.current?.seatNos ?? [])
        : null,
      newValue: placeText(ses.session, hall, zone, r.seatNos),
    };
  });
  const guestId = jsonField("guestId");
  const priorId = jsonField("priorId");
  const version = sql`${jsonField("priorVersion")} + 1`;
  const partyAsRead = exists(
    s.guest,
    and(
      eq(s.guest.id, guestId),
      eq(s.guest.orgId, orgId),
      eq(s.guest.eventId, eventId),
      isNull(s.guest.deletedAt),
      ne(s.guest.status, "declined"),
      eq(s.guest.seats, jsonField("seats")),
    ),
  );
  const at = sql`case when ${priorId} is null
    then not exists (select 1 from placement p where p.guest_id = ${guestId} and p.session_key = ${ses.key})
    else exists (select 1 from placement p where p.id = ${priorId} and p.org_id = ${orgId}
      and p.version = ${jsonField("priorVersion")} and (p.removed_at is not null) = ${jsonField("priorRemoved")}) end`;
  const cond = sql`${at} and ${partyAsRead} and ${zoneLive} and ${eventTakesWrites(orgId, eventId)} and ${sessionStillShown(orgId, eventId, ses.key)}
    ${checkFit ? sql` and ${fits}` : sql``}
    and (json_array_length(j.value, '$.seatNos') = 0 or ${seatsFree})`;
  const sources = jsonRows(planned);
  const values = {
    hallId: zone.hallId,
    zoneId: zone.id,
    seatNos: jsonField("seatNos"),
    removedAt: null,
    version,
    updatedAt: t,
    updatedBy: user.name,
  };
  const items = [
    ...sources.map((from) =>
      insertFrom(
        db,
        s.activity,
        {
          id: sqlId,
          orgId,
          eventId,
          guestId,
          userId: user.id,
          userName: user.name,
          action: "update",
          field: "placement",
          oldValue: jsonField("oldValue"),
          newValue: jsonField("newValue"),
          at: sql`case when ${cond} then ${t} end`,
        },
        from,
      ),
    ),
    ...sources.flatMap((from) => [
      db.update(s.placement).set(values).from(from).where(eq(s.placement.id, priorId)),
      insertFrom(
        db,
        s.placement,
        { id: sqlId, orgId, eventId, guestId, sessionKey: ses.key, ...values, createdAt: t },
        sql`${from} where ${priorId} is null`,
      ),
    ]),
  ];
  const placed = planned.map((r) => ({
    guestId: r.guestId,
    hallId: zone.hallId,
    zoneId: zone.id,
    seatNos: r.seatNos,
    version: r.priorVersion + 1,
  }));
  const usageNow = async () =>
    zoneUsage([zone], (await placesIn(db, orgId, eventId, ses.key, eq(s.placement.zoneId, zone.id))).map(asPlaced)).get(zone.id)!;
  try {
    await batchOf(db, items);
  } catch (e) {
    if (!errorSays(e, /NOT NULL constraint failed: activity\.at\b/i)) throw e;
    await requireWritable(db, orgId, eventId);
    const after = await guestsWithPlace(db, orgId, eventId, ses.key, ids);
    const conflicts = ids.map((guestId) => ({ guestId, place: after.get(guestId)?.g.current ?? null }));
    return c.json({ error: "stale", conflicts, usage: await usageNow() }, 409);
  }
  return c.json({ placed, conflicts: [], usage: await usageNow() });
});

places.post("/events/:eventId/seating/unplace", allow("seating.place"), writableEvent, async (c) => {
  const { db, orgId, user, eventId } = c.var;
  const body = await jsonBody(c);
  const sessions = await sessionsOf(db, orgId, eventId);
  const ses = sessionFrom(sessions, body.sessionId);
  if (!ses.ok) return c.json({ error: ses.error }, 400);
  const it = cleanPlaceItems(body.items);
  if (!it.ok) return c.json({ error: it.error }, 400);
  const ids = it.items.map((i) => i.guestId);
  const found = await guestsWithPlace(db, orgId, eventId, ses.key, ids);
  const plan = planUnplace(it.items, new Map([...found].map(([id, x]) => [id, x.g])));
  if (!plan.ok)
    return c.json(
      {
        error: plan.error,
        guestIds: plan.guestIds,
        current: plan.guestIds.map((id) => ({ guestId: id, place: found.get(id)?.g.current ?? null })),
      },
      plan.error === "stale" ? 409 : 400,
    );
  const { halls, zones } = await venueOf(db, orgId, eventId);
  const t = Date.now();
  const perGuest: BatchItem<"sqlite">[][] = [];
  for (const id of plan.guestIds) {
    const x = found.get(id)!;
    const z = zones.find((zz) => zz.id === x.zoneId);
    const at = and(
      eq(s.placement.id, x.row!.id),
      eq(s.placement.orgId, orgId),
      eq(s.placement.sessionKey, ses.key),
      eq(s.placement.version, x.row!.version),
      isNull(s.placement.removedAt),
    )!;
    perGuest.push([
      insertIf(
        db,
        s.activity,
        lineBy(c.var, {
          eventId,
          guestId: id,
          action: "update",
          field: "placement",
          oldValue: placeText(
            ses.session,
            halls.find((h) => h.id === z?.hallId),
            z,
            x.g.current?.seatNos ?? [],
          ),
          newValue: null,
          at: t,
        }),
        exists(s.placement, at),
      ),
      db
        .update(s.placement)
        .set({ removedAt: t, version: x.row!.version + 1, updatedAt: t, updatedBy: user.name })
        .where(at),
    ]);
  }
  const landed = await groupsOnWritableEvent(db, orgId, eventId, perGuest);
  if (!landed.ok) return c.json({ error: landed.error }, landed.status);
  const after = await guestsWithPlace(db, orgId, eventId, ses.key, ids);
  const done = plan.guestIds.filter((id) => {
    const a = after.get(id);
    return a?.row?.removed && a.row.version === found.get(id)!.row!.version + 1;
  });
  const conflicts = plan.guestIds
    .filter((id) => !done.includes(id))
    .map((id) => ({ guestId: id, place: after.get(id)?.g.current ?? null }));
  if (!done.length) return c.json({ error: "stale", conflicts }, 409);
  return c.json({ unplaced: done.map((id) => ({ guestId: id, version: found.get(id)!.row!.version + 1 })), conflicts });
});
