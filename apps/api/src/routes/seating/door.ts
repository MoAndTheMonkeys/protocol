import { Hono } from "hono";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import { doorOrder, lastFour, noSeatYet, onDoorList, type Status } from "@protocol/domain";
import { allow, type AppEnv, type DB } from "../../context.ts";
import { arrivalsRead, arrivalView, asPlaced, byGuest, photoOf, photoUrl, placesIn } from "./placeReads.ts";
import {
  askedSessionKey,
  eventRead,
  hallsOf,
  hallView,
  notDoorDay,
  readSeatNos,
  sessionFrom,
  sessionsOf,
  zonesOf,
  zoneView,
  type ZoneRow,
} from "./venue.ts";

export const door = new Hono<AppEnv>();

door.get("/events/:eventId/door", allow("door.read"), async (c) => {
  const { db, orgId } = c.var;
  const eventId = c.req.param("eventId");
  const serverTime = Date.now();
  const since = Number(c.req.query("since") ?? 0) || 0;
  const key = askedSessionKey(c.req.query("sessionId"));
  const [[ev], sessions, arrivedSince, ...changes] = await db.batch([
    eventRead(db, orgId, eventId),
    sessionsOf(db, orgId, eventId),
    arrivalsRead(db, orgId, eventId, key, since),
    ...listChanges(db, orgId, eventId, key, since),
  ]);
  if (!ev) return c.json({ error: "not_found" }, 404);
  const closed = notDoorDay(c.var.role, ev);
  if (closed) return c.json(closed, 403);
  const ses = sessionFrom(sessions, c.req.query("sessionId"));
  if (!ses.ok) return c.json({ error: ses.error, sessions }, 400);
  if (since && changes.every((rows) => !rows.length))
    return c.json({ arrivals: arrivedSince.map(arrivalView), eventStatus: ev.status, serverTime, full: false });
  const [halls, zones, all, arrivalRows, types, guests] = await db.batch([
    hallsOf(db, orgId, eventId),
    zonesOf(db, orgId, eventId),
    placesIn(db, orgId, eventId, key),
    arrivalsRead(db, orgId, eventId, key),
    db
      .select({ id: s.guestType.id, name: s.guestType.name, nameEn: s.guestType.nameEn, color: s.guestType.color })
      .from(s.guestType)
      .where(and(eq(s.guestType.eventId, eventId), eq(s.guestType.orgId, orgId))),
    confirmedGuests(db, orgId, eventId),
  ]);
  const hall = halls.find((h) => h.id === c.req.query("hallId"));
  if (!hall) return c.json({ error: "hall_invalid", halls: halls.map(hallView) }, 400);
  const hz = zones.filter((z) => z.hallId === hall.id);
  const arrivals = byGuest(arrivalRows);
  const here = all.filter(
    (r) => hz.some((z) => z.id === r.zoneId) && onDoorList({ ...asPlaced(r), sessionId: r.sessionId }, ses.session?.id ?? null, true),
  );
  const placedIds = new Set(all.map((r) => r.guestId));
  const waiting = noSeatYet(
    guests.map((g) => ({ ...g, status: "confirmed" as Status, deleted: false })),
    ses.session?.id ?? null,
    placedIds,
  );
  const zoneOf = new Map(hz.map((z) => [z.id, z]));
  const entry = (
    g: {
      guestId: string;
      honorific: string | null;
      name: string;
      position: string | null;
      seats: number;
      phone: string | null;
      personId: string | null;
      photoAt: number | null;
      typeId: string | null;
    },
    z: ZoneRow | null,
    seatNos: string[],
  ) => ({
    guestId: g.guestId,
    honorific: g.honorific,
    name: g.name,
    position: g.position,
    typeId: g.typeId,
    zoneId: z?.id ?? null,
    zoneName: z?.name ?? null,
    zoneNameEn: z?.nameEn ?? null,
    seatNos,
    seats: g.seats,
    last4: lastFour(g.phone),
    photoUrl: photoUrl(g),
    arrival: arrivalView(arrivals.get(g.guestId)),
  });
  const list = doorOrder(
    here.map((r) => ({ ...r, zoneSort: zoneOf.get(r.zoneId!)?.sort ?? null, zoneName: zoneOf.get(r.zoneId!)?.name ?? null })),
  ).map((r) => entry(r, zoneOf.get(r.zoneId!) ?? null, readSeatNos(r.seatNos)));
  const noSeat = waiting.map((g) => entry({ ...g, guestId: g.id }, null, []));
  const count = (rows: { seats: number; arrival: { seats: number } | null }[]) => ({
    guests: rows.length,
    seats: rows.reduce((n, r) => n + r.seats, 0),
    arrivedGuests: rows.filter((r) => (r.arrival?.seats ?? 0) > 0).length,
    arrivedSeats: rows.reduce((n, r) => n + (r.arrival?.seats ?? 0), 0),
  });
  return c.json({
    event: { id: ev.id, nameAr: ev.nameAr, nameEn: ev.nameEn, startsOn: ev.startsOn, venue: ev.venue, status: ev.status },
    session: ses.session,
    hall: hallView(hall),
    zones: hz.map(zoneView),
    types,
    entries: list,
    noSeat,
    totals: { listed: count(list), noSeat: count(noSeat) },
    serverTime,
    full: true,
    ...(since ? { arrivals: [...arrivals.values()].filter((a) => a.updatedAt > since).map(arrivalView), eventStatus: ev.status } : {}),
  });
});

function listChanges(db: DB, orgId: string, eventId: string, key: string, since: number) {
  const one = { one: sql<number>`1` };
  return [
    db
      .select(one)
      .from(s.placement)
      .where(
        and(
          eq(s.placement.eventId, eventId),
          eq(s.placement.orgId, orgId),
          eq(s.placement.sessionKey, key),
          gt(s.placement.updatedAt, since),
        ),
      )
      .limit(1),
    db
      .select(one)
      .from(s.guest)
      .where(and(eq(s.guest.eventId, eventId), eq(s.guest.orgId, orgId), gt(s.guest.updatedAt, since)))
      .limit(1),
    db
      .select(one)
      .from(s.zone)
      .where(and(eq(s.zone.eventId, eventId), eq(s.zone.orgId, orgId), gt(s.zone.updatedAt, since)))
      .limit(1),
    db
      .select(one)
      .from(s.hall)
      .where(and(eq(s.hall.eventId, eventId), eq(s.hall.orgId, orgId), gt(s.hall.updatedAt, since)))
      .limit(1),
  ] as const;
}

const confirmedGuests = (db: DB, orgId: string, eventId: string) =>
  db
    .select({
      id: s.guest.id,
      honorific: s.guest.honorific,
      name: s.guest.name,
      position: s.guest.position,
      seats: s.guest.seats,
      status: s.guest.status,
      deletedAt: s.guest.deletedAt,
      sessionId: s.guest.sessionId,
      phone: s.guest.phone,
      personId: s.guest.personId,
      typeId: s.guest.typeId,
      photoAt: s.personPhoto.uploadedAt,
    })
    .from(s.guest)
    .leftJoin(s.personPhoto, photoOf(orgId))
    .where(and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), isNull(s.guest.deletedAt), eq(s.guest.status, "confirmed")));
