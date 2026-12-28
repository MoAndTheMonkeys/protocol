import { Hono } from "hono";
import { and, eq, gt, isNotNull } from "drizzle-orm";
import * as s from "@protocol/db";
import { canWithin, hallUsage, isGap, sessionTotals, zoneUsage } from "@protocol/domain";
import { allowAny, type AppEnv, type DB } from "../../context.ts";
import { arrivalsRead, arrivalView, asPlaced, byGuest, photoUrl, placesIn } from "./placeReads.ts";
import { askedSessionKey, eventRead, hallsOf, hallView, readSeatNos, sessionFrom, sessionsOf, zonesOf, zoneView } from "./venue.ts";

export const board = new Hono<AppEnv>();

board.get("/events/:eventId/seating", allowAny("seating.read", "seating.totals"), async (c) => {
  const { db, orgId, role, scope } = c.var;
  const eventId = c.req.param("eventId");
  const since = Number(c.req.query("since") ?? 0) || 0;
  const serverTime = Date.now();
  const key = askedSessionKey(c.req.query("sessionId"));
  const [[ev], sessions, halls, zones, rows, arrivalRows, takenOff] = await db.batch([
    eventRead(db, orgId, eventId),
    sessionsOf(db, orgId, eventId),
    hallsOf(db, orgId, eventId),
    zonesOf(db, orgId, eventId),
    placesIn(db, orgId, eventId, key),
    arrivalsRead(db, orgId, eventId, key),
    takenOffSince(db, orgId, eventId, key, since),
  ]);
  if (!ev) return c.json({ error: "not_found" }, 404);
  const ses = sessionFrom(sessions, c.req.query("sessionId"));
  if (!ses.ok) return c.json({ error: ses.error, sessions }, 400);
  const names = canWithin(role, scope, "seating.read");
  const arrivals = byGuest(arrivalRows);
  const per = zoneUsage(zones, rows.map(asPlaced));
  const arrivedAt = new Map<string | null, number>();
  for (const r of rows) arrivedAt.set(r.zoneId, (arrivedAt.get(r.zoneId) ?? 0) + (arrivals.get(r.guestId)?.seats ?? 0));
  const arrivedIn = (zoneId: string) => arrivedAt.get(zoneId) ?? 0;
  const hallsOut = halls.map((h) => {
    const hz = zones.filter((z) => z.hallId === h.id);
    const usage = hallUsage(h, hz, per);
    return {
      ...hallView(h),
      usage: { ...usage, arrived: hz.reduce((n, z) => n + arrivedIn(z.id), 0) },
      zones: hz.map((z) => ({ ...zoneView(z), usage: { ...per.get(z.id)!, arrived: arrivedIn(z.id) } })),
    };
  });
  const totals = { ...sessionTotals(hallsOut.map((h) => h.usage)), arrived: hallsOut.reduce((n, h) => n + h.usage.arrived, 0) };
  const base = {
    event: { id: ev.id, nameAr: ev.nameAr, nameEn: ev.nameEn, status: ev.status },
    sessions,
    sessionId: ses.session?.id ?? null,
    halls: hallsOut,
    totals,
    serverTime,
    full: !since,
  };
  if (!names) return c.json(base);
  const arrivedSince = (guestId: string) => (arrivals.get(guestId)?.updatedAt ?? 0) > since;
  const changed = since ? rows.filter((r) => r.updatedAt > since || r.guestUpdatedAt > since || arrivedSince(r.guestId)) : rows;
  return c.json({
    ...base,
    places: changed.map((r) => ({
      guestId: r.guestId,
      hallId: r.hallId,
      zoneId: r.zoneId,
      seatNos: readSeatNos(r.seatNos),
      version: r.version,
      gap: isGap(asPlaced(r)),
      guest: {
        honorific: r.honorific,
        name: r.name,
        position: r.position,
        typeId: r.typeId,
        status: r.status,
        seats: r.seats,
        sessionId: r.sessionId,
        stars: r.stars,
        deleted: r.deletedAt !== null,
      },
      photoUrl: photoUrl(r),
      arrival: arrivalView(arrivals.get(r.guestId)),
    })),
    removed: since ? takenOff : [],
  });
});

const takenOffSince = (db: DB, orgId: string, eventId: string, key: string, since: number) =>
  db
    .select({ guestId: s.placement.guestId, version: s.placement.version })
    .from(s.placement)
    .where(
      and(
        eq(s.placement.orgId, orgId),
        eq(s.placement.eventId, eventId),
        eq(s.placement.sessionKey, key),
        isNotNull(s.placement.removedAt),
        gt(s.placement.updatedAt, since),
      ),
    );
