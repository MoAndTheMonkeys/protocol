import { and, eq, gt, inArray, isNull, sql, type SQL } from "drizzle-orm";
import * as s from "@protocol/db";
import { isStatus, type PlaceGuest, type PlacedGuest, type Status } from "@protocol/domain";
import { type DB } from "../../context.ts";
import { readSeatNos, type Session } from "./venue.ts";

const IN_CHUNK = 90;

export const placeText = (
  session: Session | null,
  hall: { name: string } | undefined,
  zone: { name: string } | undefined,
  seatNos: readonly string[],
) => `${session ? `${session.name}: ` : ""}${hall?.name ?? ""} / ${zone?.name ?? ""}${seatNos.length ? ` (${seatNos.join(" ")})` : ""}`;

export function placesIn(db: DB, orgId: string, eventId: string, key: string, where?: SQL) {
  return db
    .select({
      id: s.placement.id,
      guestId: s.placement.guestId,
      hallId: s.placement.hallId,
      zoneId: s.placement.zoneId,
      seatNos: s.placement.seatNos,
      version: s.placement.version,
      updatedAt: s.placement.updatedAt,
      seats: s.guest.seats,
      status: s.guest.status,
      deletedAt: s.guest.deletedAt,
      honorific: s.guest.honorific,
      name: s.guest.name,
      position: s.guest.position,
      typeId: s.guest.typeId,
      sessionId: s.guest.sessionId,
      stars: s.guest.stars,
      personId: s.guest.personId,
      phone: s.guest.phone,
      guestUpdatedAt: sql<number>`${s.guest.updatedAt}`.as("guest_updated_at"),
      photoAt: s.personPhoto.uploadedAt,
    })
    .from(s.placement)
    .innerJoin(s.guest, and(eq(s.guest.id, s.placement.guestId), eq(s.guest.orgId, orgId)))
    .leftJoin(s.personPhoto, photoOf(orgId))
    .where(
      and(
        eq(s.placement.orgId, orgId),
        eq(s.placement.eventId, eventId),
        eq(s.placement.sessionKey, key),
        isNull(s.placement.removedAt),
        where,
      ),
    );
}
export type PlaceRowRead = Awaited<ReturnType<typeof placesIn>>[number];

export const asPlaced = (r: PlaceRowRead): PlacedGuest => ({
  guestId: r.guestId,
  zoneId: r.zoneId ?? "",
  seats: r.seats,
  status: (isStatus(r.status) ? r.status : "not_called") as Status,
  deleted: r.deletedAt !== null,
  seatNos: readSeatNos(r.seatNos),
});

export const photoOf = (orgId: string) => and(eq(s.personPhoto.personId, s.guest.personId), eq(s.personPhoto.orgId, orgId));
export const photoUrl = (g: { personId: string | null; photoAt: number | null }) =>
  g.personId && g.photoAt !== null ? `/api/people/${g.personId}/photo?v=${g.photoAt}` : null;

export const arrivalsRead = (db: DB, orgId: string, eventId: string, key: string, since = 0) =>
  db
    .select()
    .from(s.arrival)
    .where(
      and(
        eq(s.arrival.orgId, orgId),
        eq(s.arrival.eventId, eventId),
        eq(s.arrival.sessionKey, key),
        since ? gt(s.arrival.updatedAt, since) : undefined,
      ),
    );
export const byGuest = (rows: Awaited<ReturnType<typeof arrivalsRead>>) => new Map(rows.map((r) => [r.guestId, r]));
export const arrivalView = (a: typeof s.arrival.$inferSelect | undefined) =>
  a ? { guestId: a.guestId, seats: a.seats, at: a.arrivedAt, version: a.version } : null;

export async function guestsWithPlace(db: DB, orgId: string, eventId: string, key: string, ids: readonly string[]) {
  const out = new Map<string, { g: PlaceGuest; row: { id: string; version: number; removed: boolean } | null; zoneId: string | null }>();
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const rows = await db
      .select({
        id: s.guest.id,
        seats: s.guest.seats,
        status: s.guest.status,
        deletedAt: s.guest.deletedAt,
        pId: s.placement.id,
        pVersion: s.placement.version,
        pRemoved: s.placement.removedAt,
        pZone: s.placement.zoneId,
        pSeats: s.placement.seatNos,
      })
      .from(s.guest)
      .leftJoin(s.placement, and(eq(s.placement.guestId, s.guest.id), eq(s.placement.sessionKey, key), eq(s.placement.orgId, orgId)))
      .where(and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), inArray(s.guest.id, ids.slice(i, i + IN_CHUNK))));
    for (const r of rows) {
      const live = r.pId !== null && r.pRemoved === null;
      out.set(r.id, {
        g: {
          id: r.id,
          seats: r.seats,
          status: (isStatus(r.status) ? r.status : "not_called") as Status,
          deleted: r.deletedAt !== null,
          current: live ? { zoneId: r.pZone ?? "", version: r.pVersion!, seatNos: readSeatNos(r.pSeats) } : null,
          offVersion: r.pId !== null && !live ? r.pVersion : null,
        },
        row: r.pId !== null ? { id: r.pId, version: r.pVersion!, removed: r.pRemoved !== null } : null,
        zoneId: live ? r.pZone : null,
      });
    }
  }
  return out;
}
