import { and, asc, eq, isNull, sql, type SQL } from "drizzle-orm";
import * as s from "@protocol/db";
import { doorOpenFor, NO_SESSION_KEY, type SeatNumbering } from "@protocol/domain";
import { type DB } from "../../context.ts";
import { exists } from "../../writes.ts";

export type Session = { id: string; name: string; startsAt: string | null };

export type HallRow = typeof s.hall.$inferSelect;
export type ZoneRow = typeof s.zone.$inferSelect;

export const eventRead = (db: DB, orgId: string, eventId: string) =>
  db
    .select({
      id: s.event.id,
      nameAr: s.event.nameAr,
      nameEn: s.event.nameEn,
      startsOn: s.event.startsOn,
      venue: s.event.venue,
      status: s.event.status,
    })
    .from(s.event)
    .where(and(eq(s.event.id, eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt)));
export async function eventOf(db: DB, orgId: string, eventId: string) {
  const [ev] = await eventRead(db, orgId, eventId);
  return ev ?? null;
}

export const notDoorDay = (role: string, ev: { startsOn: string | null }) =>
  doorOpenFor(role, ev.startsOn, Date.now()) ? null : { error: "not_event_day" as const, startsOn: ev.startsOn };

export const sessionsOf = (db: DB, orgId: string, eventId: string) =>
  db
    .select({ id: s.eventSession.id, name: s.eventSession.name, startsAt: s.eventSession.startsAt })
    .from(s.eventSession)
    .where(and(eq(s.eventSession.eventId, eventId), eq(s.eventSession.orgId, orgId)))
    .orderBy(asc(s.eventSession.sort), asc(s.eventSession.name));

export const askedSessionKey = (raw: string | undefined) => raw || NO_SESSION_KEY;

export function sessionFrom(
  sessions: Session[],
  raw: unknown,
): { ok: true; key: string; session: Session | null } | { ok: false; error: "session_required" | "session_invalid" } {
  const id = raw === undefined || raw === null || raw === "" ? null : raw;
  if (!sessions.length) return id === null ? { ok: true, key: NO_SESSION_KEY, session: null } : { ok: false, error: "session_invalid" };
  if (id === null) return { ok: false, error: "session_required" };
  const found = sessions.find((x) => x.id === id);
  return found ? { ok: true, key: found.id, session: found } : { ok: false, error: "session_invalid" };
}

export function sessionStillShown(orgId: string, eventId: string, key: string): SQL {
  const ofEvent = and(eq(s.eventSession.orgId, orgId), eq(s.eventSession.eventId, eventId));
  return key === NO_SESSION_KEY
    ? sql`not ${exists(s.eventSession, ofEvent)}`
    : exists(s.eventSession, and(ofEvent, eq(s.eventSession.id, key)));
}

export const hallsOf = (db: DB, orgId: string, eventId: string) =>
  db
    .select()
    .from(s.hall)
    .where(and(eq(s.hall.eventId, eventId), eq(s.hall.orgId, orgId)))
    .orderBy(asc(s.hall.sort), asc(s.hall.createdAt));
export const zonesOf = (db: DB, orgId: string, eventId: string) =>
  db
    .select()
    .from(s.zone)
    .where(and(eq(s.zone.eventId, eventId), eq(s.zone.orgId, orgId)))
    .orderBy(asc(s.zone.sort), asc(s.zone.createdAt));
export async function venueOf(db: DB, orgId: string, eventId: string) {
  const [halls, zones] = await db.batch([hallsOf(db, orgId, eventId), zonesOf(db, orgId, eventId)]);
  return { halls, zones };
}

export const numberingOf = (z: ZoneRow): SeatNumbering | null =>
  z.seatFrom !== null && z.seatTo !== null ? { prefix: z.seatPrefix ?? "", from: z.seatFrom, to: z.seatTo } : null;

export const readSeatNos = (text: string | null | undefined): string[] => {
  try {
    const v = JSON.parse(text ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export const zoneView = (z: ZoneRow) => ({
  id: z.id,
  hallId: z.hallId,
  name: z.name,
  nameEn: z.nameEn,
  seats: z.seats,
  numbering: numberingOf(z),
  typeId: z.typeId,
  tableNo: z.tableNo,
  label: z.label,
  sort: z.sort,
  version: z.version,
});
export const hallView = (h: HallRow) => ({
  id: h.id,
  name: h.name,
  nameEn: h.nameEn,
  seats: h.seats,
  tableWord: h.tableWord,
  tableWordEn: h.tableWordEn,
  tableNumbered: h.tableNumbered,
  sort: h.sort,
  version: h.version,
});
