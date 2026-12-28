import { expect } from "vitest";
import { Hono } from "hono";
import { eventScopeOf } from "@protocol/domain";
import type { AppEnv, DB } from "../src/context.ts";
import { seating } from "../src/routes/seating.ts";
import { migratedDb, type Ran } from "./standInD1.ts";

export type Zone = { id: string; tableNo: number; name: string; seats: number; version: number; label: string | null };
export type Hall = { id: string; version: number; seats: number; tableWord: string | null; tableWordEn?: string | null; zones: Zone[] };
type SeatingReplyFieldsTheseTestsRead = {
  error?: string;
  eventStatus?: string;
  text?: string;
  serverTime?: number;
  hall: Hall;
  halls?: Hall[];
  zone: Zone;
  zones: [Zone & { numbering?: unknown }, ...Zone[]];
  placed?: unknown[];
  places: { guestId: string; version: number }[];
  sessions?: unknown;
  conflicts?: unknown;
  stale?: number[];
  moved?: number;
  updated?: unknown;
  current?: unknown;
  unplaced: [{ version: number }, ...{ version: number }[]];
  full?: boolean;
  entries: { guestId: string }[];
  noSeat: { guestId: string }[];
  arrivals: { guestId: string; seats: number }[];
  arrival?: unknown;
};
type Res = { status: number; body: SeatingReplyFieldsTheseTestsRead };

export function setup(ran?: Ran[]) {
  const { raw, db, hooks } = migratedDb(ran);
  const now = Date.now();
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'منظمة', 'o1', ${now})`);
  raw.exec(`INSERT INTO event (id, org_id, name_ar, status, created_at, updated_at) VALUES ('e1', 'o1', 'حفل', 'active', ${now}, ${now})`);
  for (let i = 1; i <= 6; i++) {
    raw.exec(
      `INSERT INTO guest (id, org_id, event_id, name, name_key, seats, status, version, created_at, updated_at) VALUES ('g${i}', 'o1', 'e1', 'ضيف ${i}', 'ضيف ${i}', 1, 'confirmed', 1, ${now}, ${now})`,
    );
  }
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("db", db as DB);
    c.set("user", { id: "u1", name: "منسق", email: "coordinator@example.com" });
    c.set("orgId", "o1");
    c.set("role", "admin");
    c.set("scope", eventScopeOf("admin", null));
    await next();
  });
  app.route("/", seating);
  const call = async (method: string, path: string, body?: unknown): Promise<Res> => {
    const r = await app.request(`/events/e1${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    try {
      return { status: r.status, body: JSON.parse(text) as SeatingReplyFieldsTheseTestsRead };
    } catch {
      return { status: r.status, body: { text } as SeatingReplyFieldsTheseTestsRead };
    }
  };
  const tablesHall = async (count: number, seats: number, extra: Record<string, unknown> = {}): Promise<Hall> => {
    const r = await call("POST", "/halls", {
      name: `قاعة ${Math.random().toString(36).slice(2, 7)}`,
      tables: { count, seats, numbered: true, ...extra },
    });
    expect(r.status).toBe(201);
    return r.body.hall as Hall;
  };
  const hallRow = (id: string) =>
    raw.prepare("SELECT seats, version, table_word AS word, name FROM hall WHERE id = ?").get(id) as
      { seats: number; version: number; word: string; name: string } | undefined;
  const tables = (hallId: string) =>
    raw.prepare("SELECT id, table_no AS no, name, seats, label, version FROM zone WHERE hall_id = ? ORDER BY table_no").all(hallId) as {
      id: string;
      no: number;
      name: string;
      seats: number;
      label: string | null;
      version: number;
    }[];
  const sum = (hallId: string) => tables(hallId).reduce((n, z) => n + z.seats, 0);
  const livePlaces = () =>
    raw
      .prepare(
        "SELECT guest_id AS guestId, zone_id AS zoneId, seat_nos AS seatNos FROM placement WHERE removed_at IS NULL ORDER BY guest_id",
      )
      .all() as { guestId: string; zoneId: string; seatNos: string }[];
  const place = (zoneId: string, guestId: string, seatNos?: string[]) =>
    call("POST", "/seating/place", { sessionId: null, zoneId, items: [{ guestId, version: 0 }], ...(seatNos ? { seatNos } : {}) });
  const placeIn = (sessionId: string, zoneId: string, guestId: string) =>
    call("POST", "/seating/place", { sessionId, zoneId, items: [{ guestId, version: 0 }] });
  const seenOf = (zones: readonly { id: string; version: number; tableNo?: number; no?: number }[]) =>
    zones.map((z) => ({ id: z.id, no: z.tableNo ?? z.no, version: z.version }));
  const guest = (id: string, seats: number) =>
    raw.exec(
      `INSERT INTO guest (id, org_id, event_id, name, name_key, seats, status, version, created_at, updated_at) VALUES ('${id}', 'o1', 'e1', 'ضيف ${id}', 'ضيف ${id}', ${seats}, 'confirmed', 1, ${now}, ${now})`,
    );
  const session = (id: string, sort: number) =>
    raw.exec(`INSERT INTO event_session (id, org_id, event_id, name, sort) VALUES ('${id}', 'o1', 'e1', 'جلسة ${sort}', ${sort})`);
  const placeOf = (guestId: string, sessionKey = "") =>
    raw
      .prepare("SELECT zone_id AS zoneId, seat_nos AS seatNos FROM placement WHERE guest_id = ? AND session_key = ? AND removed_at IS NULL")
      .get(guestId, sessionKey) as { zoneId: string; seatNos: string } | undefined;
  const heldIn = (zoneId: string, sessionKey: string) =>
    Number(
      (
        raw
          .prepare(
            "SELECT coalesce(sum(g.seats), 0) AS n FROM placement p JOIN guest g ON g.id = p.guest_id WHERE p.zone_id = ? AND p.session_key = ? AND p.removed_at IS NULL",
          )
          .get(zoneId, sessionKey) as { n: number }
      ).n,
    );
  return { raw, hooks, call, tablesHall, hallRow, tables, sum, livePlaces, place, placeIn, seenOf, guest, session, placeOf, heldIn };
}
