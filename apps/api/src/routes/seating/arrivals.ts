import { Hono } from "hono";
import { and, eq, gt, isNull, sql, type SQL } from "drizzle-orm";
import * as s from "@protocol/db";
import { arrivalSummary, cleanArrival, isStatus, type Status } from "@protocol/domain";
import { allow, type AppEnv } from "../../context.ts";
import { newId } from "../../ids.ts";
import { writableEvent } from "../../eventWrites.ts";
import { exists, insertIf } from "../../writes.ts";
import { jsonBody, versionIn } from "../routeHelpers.ts";
import { arrivalView } from "./placeReads.ts";
import { eventOf, eventRead, notDoorDay, sessionsOf, sessionFrom, sessionStillShown } from "./venue.ts";

export const arrivals = new Hono<AppEnv>();

arrivals.post("/events/:eventId/arrivals", allow("arrival.mark"), writableEvent, async (c) => {
  const { db, orgId, user, eventId, land } = c.var;
  const ev = await eventOf(db, orgId, eventId);
  if (!ev) return c.json({ error: "not_found" }, 404);
  const closed = notDoorDay(c.var.role, ev);
  if (closed) return c.json(closed, 403);
  const body = await jsonBody(c);
  const sessions = await sessionsOf(db, orgId, eventId);
  const ses = sessionFrom(sessions, body.sessionId);
  if (!ses.ok) return c.json({ error: ses.error }, 400);
  const version = versionIn(body.version, 0);
  if (version === null) return c.json({ error: "version_required" }, 400);
  const guestId = typeof body.guestId === "string" ? body.guestId : "";
  const [g] = await db
    .select({ id: s.guest.id, seats: s.guest.seats })
    .from(s.guest)
    .where(and(eq(s.guest.id, guestId), eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), isNull(s.guest.deletedAt)));
  if (!g) return c.json({ error: "not_found" }, 404);
  const seats = cleanArrival(body.seats, g.seats);
  if (!seats.ok) return c.json({ error: seats.error }, 400);
  const [cur] = await db
    .select()
    .from(s.arrival)
    .where(and(eq(s.arrival.guestId, g.id), eq(s.arrival.sessionKey, ses.key), eq(s.arrival.orgId, orgId)));
  if ((cur?.version ?? 0) !== version) return c.json({ error: "stale", current: arrivalView(cur) }, 409);
  const t = Date.now();
  const live = exists(s.guest, and(eq(s.guest.id, g.id), eq(s.guest.orgId, orgId), isNull(s.guest.deletedAt)));
  const lineId = newId();
  const line = (when: SQL) =>
    insertIf(
      db,
      s.activity,
      {
        id: lineId,
        orgId,
        eventId,
        guestId: g.id,
        userId: user.id,
        userName: user.name,
        action: "update",
        field: "arrival",
        oldValue: cur ? String(cur.seats) : null,
        newValue: String(seats.seats),
        at: t,
      },
      when,
    );
  const arrivedAt = seats.seats > 0 ? (cur?.seats ? (cur.arrivedAt ?? t) : t) : null;
  const none = sql`not exists (select 1 from ${s.arrival} a where a.guest_id = ${g.id} and a.session_key = ${ses.key}) and ${sessionStillShown(orgId, eventId, ses.key)}`;
  const at = cur
    ? and(eq(s.arrival.id, cur.id), eq(s.arrival.orgId, orgId), eq(s.arrival.sessionKey, ses.key), eq(s.arrival.version, version))!
    : null;
  const landed = await land([
    at ? line(sql`${exists(s.arrival, at)} and ${live}`) : line(sql`${none} and ${live}`),
    at
      ? db
          .update(s.arrival)
          .set({ seats: seats.seats, arrivedAt, version: version + 1, updatedAt: t, updatedBy: user.name })
          .where(and(at, live))
      : insertIf(
          db,
          s.arrival,
          {
            id: newId(),
            orgId,
            eventId,
            guestId: g.id,
            sessionKey: ses.key,
            seats: seats.seats,
            arrivedAt,
            version: 1,
            updatedAt: t,
            updatedBy: user.name,
          },
          sql`${none} and ${live}`,
        ),
    db
      .select()
      .from(s.arrival)
      .where(and(eq(s.arrival.guestId, g.id), eq(s.arrival.sessionKey, ses.key), eq(s.arrival.orgId, orgId))),
    db
      .select({ id: s.activity.id })
      .from(s.activity)
      .where(and(eq(s.activity.id, lineId), eq(s.activity.orgId, orgId))),
  ]);
  const [, , afterRows, mineRows] = landed;
  const after = (afterRows as (typeof s.arrival.$inferSelect)[])[0];
  const mine = (mineRows as { id: string }[])[0];
  if (mine && after) return c.json({ arrival: arrivalView(after) });
  return c.json({ error: "stale", current: arrivalView(after) }, 409);
});

arrivals.get("/events/:eventId/arrivals/summary", allow("dashboard.read"), async (c) => {
  const { db, orgId } = c.var;
  const eventId = c.req.param("eventId");
  const [[ev], sessions, guests, places, arrivals] = await db.batch([
    eventRead(db, orgId, eventId),
    sessionsOf(db, orgId, eventId),
    db
      .select({ id: s.guest.id, seats: s.guest.seats, status: s.guest.status, sessionId: s.guest.sessionId })
      .from(s.guest)
      .where(and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), isNull(s.guest.deletedAt))),
    db
      .select({ guestId: s.placement.guestId, sessionKey: s.placement.sessionKey })
      .from(s.placement)
      .where(and(eq(s.placement.orgId, orgId), eq(s.placement.eventId, eventId), isNull(s.placement.removedAt))),
    db
      .select({ guestId: s.arrival.guestId, sessionKey: s.arrival.sessionKey, seats: s.arrival.seats })
      .from(s.arrival)
      .where(and(eq(s.arrival.orgId, orgId), eq(s.arrival.eventId, eventId), gt(s.arrival.seats, 0))),
  ]);
  if (!ev) return c.json({ error: "not_found" }, 404);
  const summary = arrivalSummary(
    sessions,
    guests.map((g) => ({ ...g, status: (isStatus(g.status) ? g.status : "not_called") as Status, deleted: false })),
    places,
    arrivals,
  );
  return c.json({ ...summary, serverTime: Date.now() });
});
