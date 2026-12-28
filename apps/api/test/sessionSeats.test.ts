import { describe, expect, it } from "vitest";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { adminApp, jsonOrTextCaller } from "./adminApp.ts";
import { migratedDb } from "./standInD1.ts";

type Board = {
  error?: string;
  places?: { guestId: string; arrival: { seats: number } | null }[];
  halls?: { zones: { id: string; usage: { held: number } }[] }[];
  sessions?: { id: string }[];
};

function fixture(sessions: readonly string[] = []) {
  const { raw, db, hooks } = migratedDb();
  const now = Date.now();
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'منظمة', 'o1', ${now})`);
  raw.exec(`INSERT INTO event (id, org_id, name_ar, status, created_at, updated_at) VALUES ('e1', 'o1', 'حفل', 'active', ${now}, ${now})`);
  for (let i = 1; i <= 3; i++)
    raw.exec(
      `INSERT INTO guest (id, org_id, event_id, name, name_key, seats, status, version, created_at, updated_at) VALUES ('g${i}', 'o1', 'e1', 'ضيف ${i}', 'ضيف ${i}', 1, 'confirmed', 1, ${now}, ${now})`,
    );
  sessions.forEach((id, i) =>
    raw.exec(`INSERT INTO event_session (id, org_id, event_id, name, sort) VALUES ('${id}', 'o1', 'e1', 'جلسة ${i + 1}', ${i})`),
  );
  const call = jsonOrTextCaller(mountMemberRoutes(adminApp(db)));
  const at = (path: string) => `/events/e1${path}`;
  const hall = async () => {
    const r = await call("POST", at("/halls"), { name: "القاعة الكبرى", tables: { count: 1, seats: 4, numbered: false } });
    expect(r.status).toBe(201);
    return r.body.hall!.zones[0]!.id;
  };
  const place = (zoneId: string, guestId: string, sessionId?: string) =>
    call("POST", at("/seating/place"), { zoneId, items: [{ guestId, version: 0 }], ...(sessionId ? { sessionId } : {}) });
  const arrive = (guestId: string, sessionId?: string) =>
    call("POST", at("/arrivals"), { guestId, seats: 1, version: 0, ...(sessionId ? { sessionId } : {}) });
  const board = async (sessionId?: string) =>
    (await call("GET", at(`/seating${sessionId ? `?sessionId=${sessionId}` : ""}`))).body as Board;
  const seatsOnNoBoard = () =>
    raw
      .prepare(
        `SELECT p.guest_id AS guestId FROM placement p WHERE p.event_id = 'e1' AND p.removed_at IS NULL
          AND p.session_key NOT IN (SELECT id FROM event_session WHERE event_id = 'e1')
          AND NOT (p.session_key = '' AND NOT EXISTS (SELECT 1 FROM event_session WHERE event_id = 'e1'))`,
      )
      .all() as { guestId: string }[];
  const arrivalsOnNoBoard = () =>
    raw
      .prepare(
        `SELECT a.guest_id AS guestId FROM arrival a WHERE a.event_id = 'e1'
          AND a.session_key NOT IN (SELECT id FROM event_session WHERE event_id = 'e1')
          AND NOT (a.session_key = '' AND NOT EXISTS (SELECT 1 FROM event_session WHERE event_id = 'e1'))`,
      )
      .all() as { guestId: string }[];
  return { raw, call, at, hooks, hall, place, arrive, board, seatsOnNoBoard, arrivalsOnNoBoard };
}

describe("a seat or an arrival stays on a board when sessions are added or deleted", () => {
  it("adding the event's first session moves the places and arrivals made before it into that session", async () => {
    const f = fixture();
    const zoneId = await f.hall();
    expect((await f.place(zoneId, "g1")).status).toBe(200);
    expect((await f.place(zoneId, "g2")).status).toBe(200);
    expect((await f.arrive("g1")).status).toBe(200);

    const added = await f.call("POST", f.at("/sessions"), { name: "الاستقبال" });
    expect(added.status).toBe(201);
    const first = (added.body.sessions as { id: string }[])[0]!.id;

    const shown = await f.board(first);
    expect(shown.places?.map((p) => p.guestId).sort()).toEqual(["g1", "g2"]);
    expect(shown.halls?.[0]?.zones[0]?.usage.held).toBe(2);
    expect(shown.places?.find((p) => p.guestId === "g1")?.arrival?.seats).toBe(1);
    expect(f.seatsOnNoBoard()).toEqual([]);
    expect(f.arrivalsOnNoBoard()).toEqual([]);
  });

  it("adding a second session leaves the first session's places where they are", async () => {
    const f = fixture(["s1"]);
    const zoneId = await f.hall();
    expect((await f.place(zoneId, "g1", "s1")).status).toBe(200);
    expect((await f.call("POST", f.at("/sessions"), { name: "العشاء" })).status).toBe(201);
    expect((await f.board("s1")).places?.map((p) => p.guestId)).toEqual(["g1"]);
    expect(f.seatsOnNoBoard()).toEqual([]);
  });

  it("a place made on the event as read with no session, landing after the first session was added, is refused", async () => {
    const f = fixture();
    const zoneId = await f.hall();
    f.hooks.beforeBatch = async () => {
      expect((await f.call("POST", f.at("/sessions"), { name: "الاستقبال" })).status).toBe(201);
    };
    const late = await f.place(zoneId, "g1");
    expect(late.status).toBe(409);
    expect(f.seatsOnNoBoard()).toEqual([]);
  });

  it("an arrival made on the event as read with no session, landing after the first session was added, is refused", async () => {
    const f = fixture();
    f.hooks.beforeBatch = async () => {
      expect((await f.call("POST", f.at("/sessions"), { name: "الاستقبال" })).status).toBe(201);
    };
    const late = await f.arrive("g1");
    expect(late.status).toBe(409);
    expect(f.arrivalsOnNoBoard()).toEqual([]);
  });

  it("a session that still holds a place cannot be deleted, and says how many", async () => {
    const f = fixture(["s1", "s2"]);
    const zoneId = await f.hall();
    expect((await f.place(zoneId, "g1", "s2")).status).toBe(200);
    const refused = await f.call("DELETE", f.at("/sessions/s2"));
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: "session_seated", places: 1, arrivals: 0 });
    expect((await f.board("s2")).places?.map((p) => p.guestId)).toEqual(["g1"]);
    expect(f.seatsOnNoBoard()).toEqual([]);
  });

  it("a session that still holds an arrival cannot be deleted", async () => {
    const f = fixture(["s1", "s2"]);
    expect((await f.arrive("g2", "s2")).status).toBe(200);
    const refused = await f.call("DELETE", f.at("/sessions/s2"));
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: "session_seated", places: 0, arrivals: 1 });
    expect(f.arrivalsOnNoBoard()).toEqual([]);
  });

  it("a place landing between the delete's read and its write keeps the session", async () => {
    const f = fixture(["s1", "s2"]);
    const zoneId = await f.hall();
    f.hooks.beforeBatch = async () => {
      expect((await f.place(zoneId, "g1", "s2")).status).toBe(200);
    };
    const refused = await f.call("DELETE", f.at("/sessions/s2"));
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe("session_seated");
    expect(f.seatsOnNoBoard()).toEqual([]);
  });

  it("a session is deleted once its guests are taken off the board, and a later place there is refused", async () => {
    const f = fixture(["s1", "s2"]);
    const zoneId = await f.hall();
    const placed = await f.place(zoneId, "g1", "s2");
    const version = (placed.body.placed as { version: number }[])[0]!.version;
    expect((await f.call("POST", f.at("/seating/unplace"), { sessionId: "s2", items: [{ guestId: "g1", version }] })).status).toBe(200);
    f.hooks.beforeBatch = async () => {
      expect((await f.call("DELETE", f.at("/sessions/s2"))).status).toBe(200);
    };
    expect((await f.place(zoneId, "g2", "s2")).status).toBe(409);
    expect(f.seatsOnNoBoard()).toEqual([]);
  });

  it("a deleted guest's arrival does not keep their session from being deleted", async () => {
    const f = fixture(["s1", "s2"]);
    expect((await f.arrive("g1", "s2")).status).toBe(200);
    expect((await f.call("DELETE", "/guests/g1", { version: 1 })).status).toBe(200);
    expect((await f.call("DELETE", f.at("/sessions/s2"))).status).toBe(200);
  });

  it("a place under no session landing while a second session is added beside a deleted first one still ends on a board", async () => {
    const f = fixture(["s1"]);
    const zoneId = await f.hall();
    f.hooks.beforeBatch = async () => {
      expect((await f.call("DELETE", f.at("/sessions/s1"))).status).toBe(200);
      expect((await f.place(zoneId, "g1")).status).toBe(200);
    };
    expect((await f.call("POST", f.at("/sessions"), { name: "العشاء" })).status).toBe(201);
    expect(f.seatsOnNoBoard()).toEqual([]);
  });

  const lines = (f: ReturnType<typeof fixture>) => (f.raw.prepare("SELECT count(*) AS n FROM activity").get() as { n: number }).n;

  it("an arrival changed on the event as read with no session, landing after the first session was added, changes nothing", async () => {
    const f = fixture();
    expect((await f.arrive("g1")).status).toBe(200);
    const before = lines(f);
    f.hooks.beforeBatch = async () => {
      expect((await f.call("POST", f.at("/sessions"), { name: "الاستقبال" })).status).toBe(201);
    };
    const late = await f.call("POST", f.at("/arrivals"), { guestId: "g1", seats: 0, version: 1 });
    expect(late.status).toBe(409);
    expect(f.raw.prepare("SELECT seats, version FROM arrival WHERE guest_id = 'g1'").get()).toEqual({ seats: 1, version: 1 });
    expect(lines(f)).toBe(before);
  });

  it("a place taken off on the event as read with no session, landing after the first session was added, changes nothing", async () => {
    const f = fixture();
    const zoneId = await f.hall();
    const placed = await f.place(zoneId, "g1");
    const version = (placed.body.placed as { version: number }[])[0]!.version;
    const before = lines(f);
    f.hooks.beforeBatch = async () => {
      expect((await f.call("POST", f.at("/sessions"), { name: "الاستقبال" })).status).toBe(201);
    };
    const late = await f.call("POST", f.at("/seating/unplace"), { items: [{ guestId: "g1", version }] });
    expect(late.status).toBe(409);
    expect(f.raw.prepare("SELECT removed_at AS removed, version FROM placement WHERE guest_id = 'g1'").get()).toEqual({
      removed: null,
      version,
    });
    expect(lines(f)).toBe(before);
  });

  it("no seat hidden from every board holds a zone at a resize", async () => {
    const f = fixture();
    const zoneId = await f.hall();
    expect((await f.place(zoneId, "g1")).status).toBe(200);
    expect((await f.place(zoneId, "g2")).status).toBe(200);
    const added = await f.call("POST", f.at("/sessions"), { name: "الاستقبال" });
    const first = (added.body.sessions as { id: string }[])[0]!.id;
    const shown = await f.board(first);
    const held = shown.halls?.[0]?.zones[0]?.usage.held ?? 0;
    const zone = (await f.call("GET", f.at("/halls"))).body as { halls: { zones: { id: string; version: number }[] }[] };
    const version = zone.halls[0]!.zones.find((z) => z.id === zoneId)!.version;
    const shrink = await f.call("PATCH", f.at(`/zones/${zoneId}`), { version, seats: 1 });
    expect(shrink.status === 409 && shrink.body.error === "seats_below_held").toBe(held > 1);
    expect(held).toBe(2);
  });
});
