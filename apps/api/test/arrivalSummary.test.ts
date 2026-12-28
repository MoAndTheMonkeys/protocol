import { describe, expect, it } from "vitest";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { adminApp, jsonOrTextCaller } from "./adminApp.ts";
import { migratedDb } from "./standInD1.ts";

type Tally = { guests: number; seats: number };
type Summary = {
  sessions: { sessionId: string | null; name: string | null; arrived: Tally; expected: Tally }[];
  arrived: Tally;
  expected: Tally;
};
type DoorList = {
  entries: { guestId: string; seats: number }[];
  noSeat: { guestId: string; seats: number }[];
};
type InventedGuest = { id: string; seats: number; status?: string; sessionId?: string | null };

function fixture(sessions: readonly string[], guests: readonly InventedGuest[]) {
  const { raw, db } = migratedDb();
  const now = Date.now();
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'منظمة', 'o1', ${now})`);
  raw.exec(`INSERT INTO event (id, org_id, name_ar, status, created_at, updated_at) VALUES ('e1', 'o1', 'حفل', 'active', ${now}, ${now})`);
  sessions.forEach((id, i) =>
    raw.exec(`INSERT INTO event_session (id, org_id, event_id, name, sort) VALUES ('${id}', 'o1', 'e1', 'عرض ${i + 1}', ${i})`),
  );
  for (const g of guests)
    raw
      .prepare(
        `INSERT INTO guest (id, org_id, event_id, name, name_key, seats, status, session_id, version, created_at, updated_at)
         VALUES (?, 'o1', 'e1', ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(g.id, `ضيف ${g.id}`, `ضيف ${g.id}`, g.seats, g.status ?? "confirmed", g.sessionId ?? null, now, now);
  const call = jsonOrTextCaller(mountMemberRoutes(adminApp(db)));
  const at = (path: string) => `/events/e1${path}`;
  const hall = async () => {
    const r = await call("POST", at("/halls"), { name: "القاعة الكبرى", tables: { count: 1, seats: 40, numbered: false } });
    expect(r.status).toBe(201);
    return { hallId: r.body.hall!.id, zoneId: r.body.hall!.zones[0]!.id };
  };
  const place = async (zoneId: string, guestId: string, sessionId?: string) =>
    expect((await call("POST", at("/seating/place"), { zoneId, items: [{ guestId, version: 0 }], sessionId })).status).toBe(200);
  const admit = async (guestId: string, seats: number, sessionId?: string) =>
    expect((await call("POST", at("/arrivals"), { guestId, seats, version: 0, sessionId })).status).toBe(200);
  const summary = async () => (await call("GET", at("/arrivals/summary"))).body as unknown as Summary;
  const doorList = async (hallId: string, sessionId?: string): Promise<Tally> => {
    const r = await call("GET", at(`/door?hallId=${hallId}${sessionId ? `&sessionId=${sessionId}` : ""}`));
    expect(r.status).toBe(200);
    const list = r.body as unknown as DoorList;
    const everyone = [...list.entries, ...list.noSeat];
    return { guests: everyone.length, seats: everyone.reduce((n, g) => n + g.seats, 0) };
  };
  const setStatus = (guestId: string, status: string) => raw.prepare("UPDATE guest SET status = ? WHERE id = ?").run(status, guestId);
  return { hall, place, admit, summary, doorList, setStatus };
}

describe("the dashboard's arrival count: one guest is one guest, however many sessions they came to", () => {
  it("a two-seat guest admitted in two sessions is one arrived guest and four seat admissions, two in each session", async () => {
    const f = fixture(["s1", "s2"], [{ id: "g1", seats: 2 }]);
    const { zoneId } = await f.hall();
    await f.place(zoneId, "g1", "s1");
    await f.place(zoneId, "g1", "s2");
    await f.admit("g1", 2, "s1");
    await f.admit("g1", 2, "s2");

    const sum = await f.summary();
    expect(sum.arrived).toEqual({ guests: 1, seats: 4 });
    expect(sum.sessions.map((x) => x.arrived)).toEqual([
      { guests: 1, seats: 2 },
      { guests: 1, seats: 2 },
    ]);
  });

  it("a session never shows seats admitted against nobody expected: a guest placed there is expected there", async () => {
    const f = fixture(["s1", "s2"], [{ id: "g1", seats: 2, sessionId: "s1" }]);
    const { zoneId } = await f.hall();
    await f.place(zoneId, "g1", "s2");
    await f.admit("g1", 2, "s2");

    const second = (await f.summary()).sessions[1]!;
    expect(second.arrived).toEqual({ guests: 1, seats: 2 });
    expect(second.expected).toEqual({ guests: 1, seats: 2 });
  });

  it("a confirmed guest with no session is expected in every session, as on each session's door list", async () => {
    const f = fixture(["s1", "s2"], [{ id: "g1", seats: 3 }]);
    await f.hall();
    await f.admit("g1", 3, "s2");

    const sum = await f.summary();
    expect(sum.sessions.map((x) => x.expected)).toEqual([
      { guests: 1, seats: 3 },
      { guests: 1, seats: 3 },
    ]);
    expect(sum.expected).toEqual({ guests: 1, seats: 3 });
    expect(sum.arrived).toEqual({ guests: 1, seats: 3 });
  });

  it("each session expects exactly the guests its door list shows", async () => {
    const f = fixture(
      ["s1", "s2"],
      [
        { id: "inFirst", seats: 2, sessionId: "s1" },
        { id: "inSecond", seats: 1, sessionId: "s2" },
        { id: "noSession", seats: 3 },
        { id: "placedElsewhere", seats: 4, sessionId: "s1" },
        { id: "placedNotAnswered", seats: 2, status: "no_answer", sessionId: "s2" },
        { id: "declined", seats: 5, status: "declined", sessionId: "s1" },
        { id: "notAnswered", seats: 6, status: "no_answer", sessionId: "s1" },
      ],
    );
    const { hallId, zoneId } = await f.hall();
    await f.place(zoneId, "placedElsewhere", "s2");
    await f.place(zoneId, "placedNotAnswered", "s2");

    const sum = await f.summary();
    expect(sum.sessions[0]!.expected).toEqual(await f.doorList(hallId, "s1"));
    expect(sum.sessions[1]!.expected).toEqual(await f.doorList(hallId, "s2"));
    expect(sum.sessions[0]!.expected).toEqual({ guests: 3, seats: 9 });
    expect(sum.sessions[1]!.expected).toEqual({ guests: 4, seats: 10 });
    expect(sum.expected).toEqual({ guests: 5, seats: 12 });
  });

  it("a guest who declined after coming in still counts as arrived, and as expected where they came in", async () => {
    const f = fixture(["s1", "s2"], [{ id: "g1", seats: 2, sessionId: "s1" }]);
    await f.hall();
    await f.admit("g1", 2, "s1");
    f.setStatus("g1", "declined");

    const sum = await f.summary();
    expect(sum.arrived).toEqual({ guests: 1, seats: 2 });
    expect(sum.sessions[0]!.expected).toEqual({ guests: 1, seats: 2 });
    expect(sum.sessions[1]!.expected).toEqual({ guests: 0, seats: 0 });
  });

  it("an event with no sessions counts its one door list", async () => {
    const f = fixture(
      [],
      [
        { id: "g1", seats: 2 },
        { id: "g2", seats: 1 },
      ],
    );
    const { hallId, zoneId } = await f.hall();
    await f.place(zoneId, "g1");
    await f.admit("g1", 1);

    const sum = await f.summary();
    expect(sum.sessions).toEqual([{ sessionId: null, name: null, arrived: { guests: 1, seats: 1 }, expected: { guests: 2, seats: 3 } }]);
    expect(sum.sessions[0]!.expected).toEqual(await f.doorList(hallId));
    expect(sum.arrived).toEqual({ guests: 1, seats: 1 });
    expect(sum.expected).toEqual({ guests: 2, seats: 3 });
  });
});
