import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import {
  checkSeatChange,
  cleanOrder,
  cleanTableLabel,
  cleanZone,
  MAX_HALL_SEATS,
  MAX_ZONES_PER_HALL,
  tableNumbering,
  zoneNameKey,
} from "@protocol/domain";
import { allow, type AppEnv } from "../../context.ts";
import { newId } from "../../ids.ts";
import { writableEvent } from "../../eventWrites.ts";
import { jsonBody, omit, versionIn } from "../routeHelpers.ts";
import { zonesOf, zoneView, type ZoneRow, numberingOf } from "./venue.ts";
import {
  nameHolder,
  typeOk,
  nameRace,
  tablesOf,
  placedIn,
  oneZone,
  nameStillFree,
  seatsStillFit,
  settleHall,
  seatsRefused,
} from "./zoneWrites.ts";

export const zones = new Hono<AppEnv>();

zones.post("/events/:eventId/halls/:hallId/zones", allow("venue.manage"), writableEvent, async (c) => {
  const { db, orgId, user, eventId, land } = c.var;
  const [hall] = await db
    .select()
    .from(s.hall)
    .where(and(eq(s.hall.id, c.req.param("hallId")), eq(s.hall.orgId, orgId), eq(s.hall.eventId, eventId)));
  if (!hall) return c.json({ error: "not_found" }, 404);
  if (hall.tableWord !== null) return c.json({ error: "hall_has_tables" }, 400);
  const zones = (await zonesOf(db, orgId, eventId)).filter((z) => z.hallId === hall.id);
  if (zones.length >= MAX_ZONES_PER_HALL) return c.json({ error: "too_many_zones" }, 400);
  const body = await jsonBody(c);
  const res = cleanZone(
    body,
    zones.map((z) => z.name),
  );
  if (!res.ok)
    return c.json(
      res.error === "name_taken" ? { error: res.error, taken: nameHolder(zones, hall.id, String(body.name ?? "")) } : { error: res.error },
      400,
    );
  if (!(await typeOk(db, orgId, eventId, res.zone.typeId))) return c.json({ error: "type_invalid" }, 400);
  const t = Date.now();
  const { numbering, ...rest } = res.zone;
  const row = {
    id: newId(),
    orgId,
    eventId,
    hallId: hall.id,
    ...rest,
    seatPrefix: numbering?.prefix ?? null,
    seatFrom: numbering?.from ?? null,
    seatTo: numbering?.to ?? null,
    tableNo: null,
    label: null,
    nameKey: zoneNameKey(rest.name),
    sort: (zones.at(-1)?.sort ?? -1) + 1,
    version: 1,
    createdAt: t,
    updatedAt: t,
    updatedBy: user.name,
  };
  try {
    await land([db.insert(s.zone).values(row)]);
  } catch (e) {
    if (nameRace(e)) return c.json({ error: "name_taken", taken: nameHolder(await zonesOf(db, orgId, eventId), hall.id, rest.name) }, 400);
    throw e;
  }
  return c.json({ zone: zoneView(row as ZoneRow) }, 201);
});

zones.put("/events/:eventId/halls/:hallId/zones/order", allow("venue.manage"), writableEvent, async (c) => {
  const { db, orgId, eventId, land } = c.var;
  const hallId = c.req.param("hallId");
  const zones = (await zonesOf(db, orgId, eventId)).filter((z) => z.hallId === hallId);
  const ids = cleanOrder(
    (await jsonBody(c)).ids,
    zones.map((z) => z.id),
  );
  if (!ids) return c.json({ error: "order_invalid" }, 400);
  await land(
    ids.map((id, i) =>
      db
        .update(s.zone)
        .set({ sort: i })
        .where(and(eq(s.zone.id, id), eq(s.zone.orgId, orgId), eq(s.zone.hallId, hallId))),
    ),
  );
  return c.json({ ok: true, ids });
});

zones.patch("/events/:eventId/zones/:zoneId", allow("venue.manage"), writableEvent, async (c) => {
  const { db, orgId, user, eventId, land } = c.var;
  const body = await jsonBody(c);
  const version = versionIn(body.version);
  if (version === null) return c.json({ error: "version_required" }, 400);
  const zoneId = c.req.param("zoneId");
  const { confirm: rawConfirm, numbered, label: rawLabel, ...patch } = omit(body, "version");
  const confirm = rawConfirm === true;
  const check = async () => {
    const zones = await zonesOf(db, orgId, eventId);
    const cur = zones.find((z) => z.id === zoneId);
    if (!cur) return { status: 404 as const, answer: { error: "not_found" } };
    if (cur.version !== version) return { status: 409 as const, answer: { error: "stale", current: zoneView(cur) } };
    const isTable = cur.tableNo !== null;
    const merged = { nameEn: cur.nameEn, seats: cur.seats, numbering: numberingOf(cur), typeId: cur.typeId, ...patch };
    if (isTable)
      merged.numbering = tableNumbering(
        typeof merged.seats === "number" ? merged.seats : cur.seats,
        typeof numbered === "boolean" ? numbered : cur.seatFrom !== null,
      );
    const res = cleanZone(
      merged,
      zones.filter((z) => z.hallId === cur.hallId && z.id !== cur.id).map((z) => z.name),
      cur.name,
    );
    if (!res.ok)
      return {
        status: 400 as const,
        answer:
          res.error === "name_taken"
            ? { error: res.error, taken: nameHolder(zones, cur.hallId, String(patch.name ?? ""), cur.id) }
            : { error: res.error },
      };
    if (!(await typeOk(db, orgId, eventId, res.zone.typeId))) return { status: 400 as const, answer: { error: "type_invalid" } };
    const label = isTable && rawLabel !== undefined ? cleanTableLabel(rawLabel) : { ok: true as const, label: cur.label };
    if (!label.ok) return { status: 400 as const, answer: { error: "label_invalid" } };
    if (isTable && res.zone.seats > cur.seats) {
      const others = tablesOf(zones, cur.hallId)
        .filter((z) => z.id !== cur.id)
        .reduce((n, z) => n + z.seats, 0);
      if (others + res.zone.seats > MAX_HALL_SEATS) return { status: 400 as const, answer: { error: "hall_too_big" } };
    }
    const seat = checkSeatChange(cur, res.zone, await placedIn(db, orgId, oneZone(cur.id)), confirm);
    if (!seat.ok)
      return {
        status: 409 as const,
        answer:
          seat.error === "seats_below_held"
            ? { error: seat.error, held: seat.held, guests: seat.guests }
            : { error: seat.error, guests: seat.guests },
      };
    return { cur, zone: res.zone, label: label.label };
  };
  const first = await check();
  if ("answer" in first) return c.json(first.answer, first.status);
  const { cur, zone, label } = first;
  const { numbering, ...rest } = zone;
  const t = Date.now();
  const at = and(eq(s.zone.id, cur.id), eq(s.zone.orgId, orgId), eq(s.zone.version, version))!;
  const renamed = zone.name !== cur.name;
  const items: BatchItem<"sqlite">[] = [
    db
      .update(s.zone)
      .set({
        ...rest,
        label,
        ...(renamed ? { nameKey: zoneNameKey(zone.name) } : {}),
        seatPrefix: numbering?.prefix ?? null,
        seatFrom: numbering?.from ?? null,
        seatTo: numbering?.to ?? null,
        version: version + 1,
        updatedAt: t,
        updatedBy: user.name,
      })
      .where(
        and(
          at,
          renamed ? nameStillFree(orgId, cur.hallId, cur.id, zone.name) : undefined,
          seatsStillFit(orgId, cur.id, cur.seats, zone, confirm),
        ),
      )
      .returning(),
  ];
  if (cur.tableNo !== null) items.push(settleHall(db, orgId, cur.hallId, t));
  let written: ZoneRow | undefined;
  try {
    const landed = await land(items);
    [written] = landed[0] as ZoneRow[];
  } catch (e) {
    if (seatsRefused(e)) return c.json({ error: "hall_too_big" }, 400);
    if (!nameRace(e)) throw e;
  }
  if (written) return c.json({ zone: zoneView(written) });
  const again = await check();
  if ("answer" in again) return c.json(again.answer, again.status);
  const taken = renamed ? nameHolder(await zonesOf(db, orgId, eventId), cur.hallId, zone.name, cur.id) : null;
  return taken ? c.json({ error: "name_taken", taken }, 400) : c.json({ error: "stale", current: zoneView(again.cur) }, 409);
});
