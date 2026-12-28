import { afterEach, describe, expect, it, vi } from "vitest";
import { setup, type Hall, type Zone } from "./seatingApp.ts";
import type { Ran } from "./standInD1.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("table placement and move regressions", () => {
  it("places the maximum 200 guests in one bounded batch with a history line per guest", async () => {
    const ran: Ran[] = [];
    const x = setup(ran);
    const created = await x.call("POST", "/halls", { name: "Fixture hall", seats: 200 });
    expect(created.status).toBe(201);
    const zone = await x.call("POST", `/halls/${created.body.hall.id}/zones`, { name: "Fixture zone", seats: 200 });
    expect(zone.status).toBe(201);
    const items = Array.from({ length: 200 }, (_, i) => ({ guestId: `fixture${i}`, version: 0 }));
    for (const { guestId } of items) x.guest(guestId, 1);
    ran.length = 0;
    const before = x.hooks.batches;
    const placed = await x.call("POST", "/seating/place", { zoneId: zone.body.zone.id, items });
    expect(placed.status).toBe(200);
    expect(placed.body.placed).toHaveLength(200);
    expect(x.livePlaces()).toHaveLength(200);
    expect(x.raw.prepare("SELECT count(*) AS n FROM activity WHERE field = 'placement'").get()).toEqual({ n: 200 });
    expect(x.hooks.batches - before).toBe(2);
    expect(ran.filter(({ sql }) => sql.trimStart().toLowerCase().startsWith("insert ")).length).toBeLessThanOrEqual(30);
  });

  const remove = (x: ReturnType<typeof setup>, from: Zone, to: Zone, allowOver?: unknown) =>
    x.call("DELETE", `/zones/${from.id}`, { version: from.version, moveTo: to.id, allowOver });

  it("makes a shrinking party's released numbers available at once in every session", async () => {
    const x = setup();
    const {
      zones: [table],
    } = await x.tablesHall(1, 4);
    x.guest("party", 3);
    x.guest("incoming", 2);
    x.session("s1", 1);
    x.session("s2", 2);
    for (const sessionId of ["s1", "s2"]) {
      expect((await x.placeIn(sessionId, table!.id, "party")).status).toBe(200);
    }

    x.raw.prepare("UPDATE guest SET seats = 1 WHERE id = ?").run("party");

    for (const sessionId of ["s1", "s2"]) {
      const board = await x.call("GET", `/seating?sessionId=${sessionId}`);
      expect(board).toMatchObject({ status: 200, body: { totals: { free: 3 } } });
      expect(await x.placeIn(sessionId, table!.id, "incoming")).toMatchObject({
        status: 200,
        body: { placed: [{ seatNos: ["2", "3"] }] },
      });
      expect(board.body.places).toMatchObject([{ guestId: "party", seatNos: ["1"] }]);
    }
  });

  it("asks again when a confirmed destination is already further over capacity", async () => {
    const x = setup();
    const {
      zones: [from, to],
    } = await x.tablesHall(2, 2);
    await x.place(from!.id, "g1");
    await x.place(to!.id, "g2");
    await x.place(to!.id, "g3");
    const ask = await remove(x, from!, to!);
    expect(ask.status).toBe(409);
    const place = () => x.call("POST", "/seating/place", { zoneId: to!.id, items: [{ guestId: "g4", version: 0 }], allowOver: true });
    expect((await place()).status).toBe(200);
    const confirm = (sessions: unknown) => remove(x, from!, to!, { from: from!.id, to: to!.id, sessions });
    const again = await confirm(ask.body.sessions);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: "over_capacity", sessions: [{ sessionId: null, free: -1, need: 1 }] });
    expect(x.heldIn(to!.id, "")).toBe(3);
    expect((await confirm(again.body.sessions)).status).toBe(200);
    expect(x.heldIn(to!.id, "")).toBe(4);
  });

  it.each(["edit", "move"])("uses the source party size at commit when %s commits first", async (first) => {
    const x = setup();
    const {
      zones: [from, to],
    } = await x.tablesHall(2, 5);
    x.guest("party", 2);
    expect((await x.place(from!.id, "party")).status).toBe(200);
    const edit = () => x.raw.prepare("UPDATE guest SET seats = 3, version = version + 1 WHERE id = ?").run("party");
    if (first === "edit")
      x.hooks.beforeBatch = () => {
        edit();
      };
    else
      x.hooks.afterBatch = () => {
        edit();
      };
    const result = await remove(x, from!, to!);
    expect(result.status).toBe(first === "edit" ? 409 : 200);
    expect(x.placeOf("party")).toEqual({ zoneId: first === "edit" ? from!.id : to!.id, seatNos: '["1","2"]' });
    if (first === "edit") {
      expect((await remove(x, from!, to!)).status).toBe(200);
      expect(x.placeOf("party")).toEqual({ zoneId: to!.id, seatNos: '["1","2","3"]' });
    }
  });

  it.each([1, 2])("returns success only to the move to destination %i when it commits first", async (winner) => {
    const x = setup();
    const { zones } = await x.tablesHall(3, 5);
    const [from, to, other] = [zones[0]!, zones[winner]!, zones[3 - winner]!];
    expect((await x.place(from.id, "g1")).status).toBe(200);
    x.hooks.beforeBatch = async () => {
      const won = await remove(x, from, to);
      expect(won).toMatchObject({ status: 200, body: { moved: 1 } });
    };
    expect(await remove(x, from, other)).toMatchObject({ status: 409, body: { error: "source_gone" } });
    expect(x.placeOf("g1")).toEqual({ zoneId: to.id, seatNos: '["1"]' });
  });

  it("rolls back the whole group when a write after guest 50 fails", async () => {
    const x = setup();
    const {
      zones: [zone],
    } = await x.tablesHall(1, 60);
    const items = Array.from({ length: 60 }, (_, i) => ({ guestId: `party${i + 1}`, version: 0 }));
    items.forEach(({ guestId }) => x.guest(guestId, 1));
    x.raw.exec(`CREATE TRIGGER fail_late BEFORE INSERT ON placement
      WHEN NEW.guest_id = 'party60' BEGIN SELECT RAISE(ABORT, 'test late placement failure'); END`);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const place = () => x.call("POST", "/seating/place", { zoneId: zone!.id, items });
    expect((await place()).status).toBe(500);
    expect(x.livePlaces()).toHaveLength(0);
    expect(x.raw.prepare("SELECT id FROM activity WHERE field = 'placement'").all()).toHaveLength(0);
    x.raw.exec("DROP TRIGGER fail_late");
    expect((await place()).body.placed).toHaveLength(60);
    expect(x.raw.prepare("SELECT id FROM activity WHERE field = 'placement'").all()).toHaveLength(60);
  });

  it.each(["teammate", "group"])("never partly places a group when %s commits first", async (first) => {
    const x = setup();
    const {
      zones: [zone, other],
    } = await x.tablesHall(2, 5);
    const teammate = () => x.place(other!.id, "g2");
    const group = () =>
      x.call("POST", "/seating/place", { zoneId: zone!.id, items: ["g1", "g2"].map((guestId) => ({ guestId, version: 0 })) });
    x.hooks.beforeBatch = async () => {
      expect((await (first === "teammate" ? teammate() : group())).status).toBe(200);
    };
    expect((await (first === "teammate" ? group() : teammate())).status).toBe(409);
    expect(x.placeOf("g1")?.zoneId).toBe(first === "teammate" ? undefined : zone!.id);
    expect(x.placeOf("g2")?.zoneId).toBe(first === "teammate" ? other!.id : zone!.id);
    expect(x.raw.prepare("SELECT id FROM activity WHERE field = 'placement'").all()).toHaveLength(first === "teammate" ? 1 : 2);
  });

  it("lands the group and its history without a previous statement change count", async () => {
    const x = setup();
    const {
      zones: [zone],
    } = await x.tablesHall(1, 4);
    x.raw.function("changes", () => 0);
    const items = ["g1", "g2"].map((guestId) => ({ guestId, version: 0 }));
    expect((await x.call("POST", "/seating/place", { zoneId: zone!.id, items })).status).toBe(200);
    expect(x.livePlaces()).toHaveLength(2);
    expect(x.raw.prepare("SELECT id FROM activity WHERE field = 'placement'").all()).toHaveLength(2);
  });
});

describe("a guest seated at a numbered table, placed again with a new guest", () => {
  it("keeps their seat, and the new guest gets the next one", async () => {
    const x = setup();
    const h = await x.tablesHall(1, 10);
    const z = h.zones[0]!;
    expect((await x.place(z.id, "g1", ["1"])).status).toBe(200);
    const r = await x.call("POST", "/seating/place", {
      sessionId: null,
      zoneId: z.id,
      items: [
        { guestId: "g2", version: 0 },
        { guestId: "g1", version: 1 },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body.conflicts).toEqual([]);
    expect(JSON.parse(x.placeOf("g1")!.seatNos)).toEqual(["1"]);
    expect(JSON.parse(x.placeOf("g2")!.seatNos)).toEqual(["2"]);
  });

  it.each([
    { order: ["a", "b"], old: [2, 3], resized: [1, 4], numbers: [["1"], ["2", "3", "4", "5"]] },
    { order: ["b", "a"], old: [2, 3], resized: [1, 4], numbers: [["1"], ["2", "3", "4", "5"]] },
    { order: ["c", "b", "a"], old: [2, 2, 2], resized: [1, 1, 4], numbers: [["1"], ["3"], ["2", "4", "5", "6"]] },
  ])("reseats all resized parties in selection order $order without dropping any seats", async ({ order, old, resized, numbers }) => {
    const x = setup();
    const {
      zones: [table],
    } = await x.tablesHall(
      1,
      old.reduce((total, n) => total + n, 0),
    );
    const guests = ["a", "b", "c"].slice(0, old.length);
    for (const [i, id] of guests.entries()) {
      x.guest(id, old[i]!);
      expect((await x.place(table!.id, id)).status).toBe(200);
    }
    for (const [i, id] of guests.entries()) x.raw.prepare("UPDATE guest SET seats = ? WHERE id = ?").run(resized[i]!, id);
    const board = await x.call("GET", "/seating");
    const versions = new Map<string, number>(board.body.places.map((p: { guestId: string; version: number }) => [p.guestId, p.version]));
    const result = await x.call("POST", "/seating/place", {
      zoneId: table!.id,
      items: order.map((guestId) => ({ guestId, version: versions.get(guestId) })),
    });
    expect(result.status).toBe(200);
    expect(guests.map((id) => JSON.parse(x.placeOf(id)!.seatNos))).toEqual(numbers);
  });

  it("asks before reseating a grown party over capacity and keeps its numbered seats after confirmation", async () => {
    const x = setup();
    const {
      zones: [table],
    } = await x.tablesHall(1, 4);
    x.guest("a", 2);
    x.guest("b", 2);
    expect((await x.place(table!.id, "a")).status).toBe(200);
    expect((await x.place(table!.id, "b")).status).toBe(200);
    x.raw.prepare("UPDATE guest SET seats = 3 WHERE id = 'a'").run();
    const body = { zoneId: table!.id, items: [{ guestId: "a", version: 1 }] };
    expect(await x.call("POST", "/seating/place", body)).toMatchObject({
      status: 409,
      body: { error: "over_capacity", need: 3, over: 1 },
    });
    expect(JSON.parse(x.placeOf("a")!.seatNos)).toEqual(["1", "2"]);
    expect(await x.call("POST", "/seating/place", { ...body, allowOver: true })).toMatchObject({
      status: 200,
      body: { placed: [{ guestId: "a", seatNos: ["1", "2"] }] },
    });
    expect(JSON.parse(x.placeOf("b")!.seatNos)).toEqual(["3", "4"]);
  });

  it("gives a new over-capacity party the available seat numbers once confirmed", async () => {
    const x = setup();
    const {
      zones: [table],
    } = await x.tablesHall(1, 4);
    x.guest("a", 2);
    x.guest("b", 4);
    expect((await x.place(table!.id, "a", ["1", "3"])).status).toBe(200);
    const body = { zoneId: table!.id, items: [{ guestId: "b", version: 0 }] };
    expect(await x.call("POST", "/seating/place", body)).toMatchObject({
      status: 409,
      body: { error: "over_capacity", free: 2, need: 4, over: 2 },
    });
    expect(await x.call("POST", "/seating/place", { ...body, allowOver: true })).toMatchObject({
      status: 200,
      body: { placed: [{ guestId: "b", seatNos: ["2", "4"] }] },
    });
  });

  it("moves a numbered party to a full numbered table without seat numbers once confirmed", async () => {
    const x = setup();
    const {
      zones: [source, target],
    } = await x.tablesHall(2, 1);
    expect((await x.place(source!.id, "g1")).status).toBe(200);
    expect((await x.place(target!.id, "g2")).status).toBe(200);
    const body = { zoneId: target!.id, items: [{ guestId: "g1", version: 1 }] };
    expect(await x.call("POST", "/seating/place", body)).toMatchObject({ status: 409, body: { error: "over_capacity", over: 1 } });
    expect(x.placeOf("g1")).toEqual({ zoneId: source!.id, seatNos: '["1"]' });
    expect(await x.call("POST", "/seating/place", { ...body, allowOver: true })).toMatchObject({
      status: 200,
      body: { placed: [{ guestId: "g1", zoneId: target!.id, seatNos: [] }] },
    });
    expect(x.placeOf("g1")).toEqual({ zoneId: target!.id, seatNos: "[]" });
    expect(x.placeOf("g2")).toEqual({ zoneId: target!.id, seatNos: '["1"]' });
  });
});

describe("going over capacity when a table's guests move", () => {
  async function twoSessionsWithTooFewSeatsFreeAtTheTarget() {
    const x = setup();
    x.session("s1", 1);
    x.session("s2", 2);
    for (const [id, seats] of [
      ["a6", 6],
      ["b7", 7],
      ["c1", 1],
      ["d9", 9],
      ["e1", 1],
    ] as const)
      x.guest(id, seats);
    const h = await x.tablesHall(2, 10, { numbered: false });
    const [t1, t2] = h.zones as [Zone, Zone];
    for (const [s, z, g] of [
      ["s1", t1, "a6"],
      ["s1", t2, "b7"],
      ["s2", t1, "c1"],
      ["s2", t2, "d9"],
    ] as const)
      expect((await x.placeIn(s, z.id, g)).status).toBe(200);
    const move = (allowOver?: unknown) =>
      x.call("DELETE", `/zones/${t1.id}`, { version: 1, moveTo: t2.id, ...(allowOver === undefined ? {} : { allowOver }) });
    return { x, t1, t2, move };
  }
  const confirmOf = (from: string, to: string, sessions: unknown) => ({ from, to, sessions });

  it("asks again when another session no longer fits since the question", async () => {
    const { x, t1, t2, move } = await twoSessionsWithTooFewSeatsFreeAtTheTarget();
    const ask = await move();
    expect(ask.status).toBe(409);
    expect(ask.body).toMatchObject({ error: "over_capacity", sessions: [{ sessionId: "s1", free: 3, need: 6 }] });
    expect((await x.placeIn("s2", t2.id, "e1")).status).toBe(200);
    for (const old of [true, confirmOf(t1.id, t2.id, ask.body.sessions)]) {
      const r = await move(old);
      expect(r.status).toBe(409);
      expect(r.body).toMatchObject({
        error: "over_capacity",
        sessions: [
          { sessionId: "s1", free: 3, need: 6 },
          { sessionId: "s2", free: 0, need: 1 },
        ],
      });
    }
    expect(x.heldIn(t2.id, "s2")).toBe(10);
    const again = await move(
      confirmOf(t1.id, t2.id, [
        { sessionId: "s1", free: 3, need: 6 },
        { sessionId: "s2", free: 0, need: 1 },
      ]),
    );
    expect(again.status).toBe(200);
    expect(x.heldIn(t2.id, "s2")).toBe(11);
  });

  it("refuses a confirmation given for another table", async () => {
    const { x, t1, t2, move } = await twoSessionsWithTooFewSeatsFreeAtTheTarget();
    const ask = await move();
    const r = await move(confirmOf(t1.id, "another-table", ask.body.sessions));
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("over_capacity");
    expect(x.placeOf("a6", "s1")?.zoneId).toBe(t1.id);
    expect(t2.id).not.toBe("another-table");
  });

  it("holds the confirmation in the write: a guest seated at the target meanwhile stops the move, in either order", async () => {
    for (const first of ["seat", "move"] as const) {
      const { x, t1, t2, move } = await twoSessionsWithTooFewSeatsFreeAtTheTarget();
      const shown = (await move()).body.sessions;
      const seat = () => x.placeIn("s2", t2.id, "e1");
      const go = () => move(confirmOf(t1.id, t2.id, shown));
      x.hooks.beforeBatch = async () => {
        expect((await (first === "seat" ? seat() : go())).status).toBe(200);
      };
      const r = await (first === "seat" ? go() : seat());
      expect(r.status).toBe(409);
      expect(r.body.error).toBe(first === "seat" ? "over_capacity" : "stale");
      expect(x.heldIn(t2.id, "s2")).toBe(10);
    }
  });
});

describe("a run of tables against the tables the page showed", () => {
  it("names tables deleted since as left alone when none is left in the run", async () => {
    const x = setup();
    const h = await x.tablesHall(3, 5);
    expect((await x.call("DELETE", `/zones/${h.zones[2]!.id}`, { version: 1 })).status).toBe(200);
    const r = await x.call("PATCH", `/halls/${h.id}/tables`, { from: 3, to: 3, label: "إعلام", seen: x.seenOf([h.zones[2]!]) });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: "stale", stale: [3], updated: [] });
  });

  it("still answers range_empty when the page showed no table there either", async () => {
    const x = setup();
    const h = await x.tablesHall(2, 5);
    const r = await x.call("PATCH", `/halls/${h.id}/tables`, { from: 7, to: 9, label: "إعلام", seen: [] });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("range_empty");
  });

  it("leaves alone a table whose number differs from the one the page showed", async () => {
    const x = setup();
    const h = await x.tablesHall(2, 5);
    const t1 = h.zones[0]!;
    const r = await x.call("PATCH", `/halls/${h.id}/tables`, { from: 1, to: 1, label: "إعلام", seen: [{ id: t1.id, no: 2, version: 1 }] });
    expect(r.status).toBe(409);
    expect(r.body.stale).toEqual([1]);
    expect(x.tables(h.id).map((z) => z.label)).toEqual([null, null]);
  });
});

describe("a move and a teammate's writes in the same millisecond", () => {
  it("does not move guests into a table deleted meanwhile when the source was edited at the move's time, in either order", async () => {
    for (const first of ["teammate", "move"] as const) {
      const x = setup();
      const h = await x.tablesHall(2, 5);
      const [t1, t2] = h.zones as [Zone, Zone];
      expect((await x.place(t1.id, "g1")).status).toBe(200);
      vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
      const move = () => x.call("DELETE", `/zones/${t1.id}`, { version: 1, moveTo: t2.id });
      const teammate = async () => {
        const del = await x.call("DELETE", `/zones/${t2.id}`, { version: 1 });
        const edit = await x.call("PATCH", `/zones/${t1.id}`, { version: 1, label: "إعلام" });
        return { del, edit };
      };
      if (first === "teammate") {
        x.hooks.beforeBatch = async () => {
          const { del, edit } = await teammate();
          expect([del.status, edit.status]).toEqual([200, 200]);
        };
        const r = await move();
        expect(r.status).toBe(409);
        expect(x.placeOf("g1")?.zoneId).toBe(t1.id);
        expect(x.tables(h.id).map((z) => [z.id, z.label])).toEqual([[t1.id, "إعلام"]]);
      } else {
        expect((await move()).status).toBe(200);
        const { del, edit } = await teammate();
        expect([del.status, edit.status]).toEqual([409, 404]);
        expect(x.placeOf("g1")?.zoneId).toBe(t2.id);
      }
    }
  });
});

describe("moving a large table's guests within D1's limits", () => {
  async function bigMove(atTarget: number) {
    const ran: Ran[] = [];
    const x = setup(ran);
    const h = await x.tablesHall(2, 5000);
    const [t1, t2] = h.zones as [Zone, Zone];
    const now = Date.now();
    const n = (to: number) => `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${to})`;
    x.raw.exec(
      `${n(10)} INSERT INTO event_session (id, org_id, event_id, name, sort) SELECT printf('s%035d', i), 'o1', 'e1', 'جلسة ' || i, i FROM n`,
    );
    x.raw.exec(`${n(50_000)} INSERT INTO guest (id, org_id, event_id, name, name_key, seats, status, version, created_at, updated_at)
      SELECT printf('g%035d', i), 'o1', 'e1', 'ضيف ' || i, 'ضيف ' || i, 1, 'confirmed', 1, ${now}, ${now} FROM n`);
    x.raw
      .exec(`${n(50_000)} INSERT INTO placement (id, org_id, event_id, guest_id, session_key, hall_id, zone_id, seat_nos, version, created_at, updated_at)
      SELECT printf('p%035d', i), 'o1', 'e1', printf('g%035d', i), printf('s%035d', (i - 1) / 5000 + 1), '${h.id}',
        CASE WHEN (i - 1) % 5000 < ${atTarget} THEN '${t2.id}' ELSE '${t1.id}' END,
        CASE WHEN (i - 1) % 5000 < ${atTarget} THEN json_array(cast((i - 1) % 5000 + 1 AS text)) ELSE '[]' END, 1, ${now}, ${now} FROM n`);
    ran.length = 0;
    const started = performance.now();
    const r = await x.call("DELETE", `/zones/${t1.id}`, { version: 1, moveTo: t2.id });
    const ms = performance.now() - started;
    expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200);
    expect(r.body.moved).toBe(50_000 - 10 * atTarget);
    const perSession = x.raw
      .prepare(
        `SELECT p.session_key AS k, count(*) AS n, count(DISTINCT j.value) AS seats FROM placement p, json_each(p.seat_nos) j
      WHERE p.zone_id = ? AND p.removed_at IS NULL GROUP BY p.session_key`,
      )
      .all(t2.id);
    expect(perSession).toHaveLength(10);
    expect(perSession.every((s) => Number(s.n) === 5000 && Number(s.seats) === 5000)).toBe(true);
    const lines = Number(
      (
        x.raw.prepare("SELECT count(*) AS n FROM activity WHERE field = 'placement' AND new_value LIKE '%طاولة 2 (%'").get() as {
          n: number;
        }
      ).n,
    );
    expect(lines).toBe(50_000 - 10 * atTarget);
    const values = ran.flatMap((q) => q.params.map((p) => (typeof p === "string" ? Buffer.byteLength(p) : 0)));
    console.log(
      `move of ${r.body.moved} places onto ${10 * atTarget} seated: ${Math.round(ms)} ms, ${ran.length} statements, largest value ${Math.max(...values)} bytes, longest statement ${Math.max(...ran.map((q) => Buffer.byteLength(q.sql)))} bytes`,
    );
  }

  it("moves 50,000 places (5,000 in each of 10 sessions) to an empty numbered table", async () => {
    await bigMove(0);
  }, 120_000);
  it("moves 25,000 places to a numbered table where 25,000 already sit, checking every seat in the write", async () => {
    await bigMove(2500);
  }, 120_000);
});

describe("zones whose names compare equal from before 0015", () => {
  it("can still be edited, and a rename or a new zone is held to the name rule", async () => {
    const x = setup();
    const hall = (await x.call("POST", "/halls", { name: "قاعة مفتوحة", seats: 200 })).body.hall as Hall;
    const a = (await x.call("POST", `/halls/${hall.id}/zones`, { name: "منطقة الضيوف", seats: 20 })).body.zone as Zone;
    const now = Date.now();
    x.raw.exec(`UPDATE zone SET name_key = NULL WHERE id = '${a.id}'`);
    x.raw.exec(
      `INSERT INTO zone (id, org_id, event_id, hall_id, name, seats, sort, version, created_at, updated_at) VALUES ('legacy', 'o1', 'e1', '${hall.id}', 'منطقه الضيوف', 20, 1, 1, ${now}, ${now})`,
    );
    expect((await x.call("PATCH", `/zones/${a.id}`, { version: 1, seats: 30 })).status).toBe(200);
    expect((await x.call("PATCH", `/zones/legacy`, { version: 1, seats: 40 })).status).toBe(200);
    expect((await x.call("PATCH", `/zones/${a.id}`, { version: 2, name: "منطقة الإعلام" })).status).toBe(200);
    const clash = await x.call("PATCH", `/zones/legacy`, { version: 2, name: "منطقه الإعلام" });
    expect(clash.status).toBe(400);
    expect(clash.body.error).toBe("name_taken");
    const made = await x.call("POST", `/halls/${hall.id}/zones`, { name: "منطقة الاعلام", seats: 5 });
    expect(made.status).toBe(400);
    expect(made.body.error).toBe("name_taken");
  });

  it("a hall whose name compares equal to another's can still be edited", async () => {
    const x = setup();
    const hall = (await x.call("POST", "/halls", { name: "القاعة الكبرى", seats: 200 })).body.hall as Hall;
    const now = Date.now();
    x.raw.exec(
      `INSERT INTO hall (id, org_id, event_id, name, seats, sort, version, created_at, updated_at) VALUES ('legacy', 'o1', 'e1', 'القاعه الكبرى', 100, 1, 1, ${now}, ${now})`,
    );
    expect((await x.call("PATCH", `/halls/${hall.id}`, { version: 1, seats: 250 })).status).toBe(200);
    expect((await x.call("PATCH", "/halls/legacy", { version: 1, seats: 150 })).status).toBe(200);
    expect((await x.call("PATCH", "/halls/legacy", { version: 2, name: "القاعة الكبرى" })).body.error).toBe("name_taken");
  });

  it("a seats-only edit leaves a legacy zone name and key as stored", async () => {
    const x = setup();
    const hall = (await x.call("POST", "/halls", { name: "قاعة الفحص", seats: 100 })).body.hall as Hall;
    expect((await x.call("POST", `/halls/${hall.id}/zones`, { name: "منطقة الضيوف", seats: 20 })).status).toBe(201);
    const name = "منطقه  الضيوف";
    x.raw
      .prepare("INSERT INTO zone (id, org_id, event_id, hall_id, name, seats, sort, version) VALUES (?, 'o1', 'e1', ?, ?, 20, 1, 1)")
      .run("legacy", hall.id, name);
    expect(await x.call("PATCH", "/zones/legacy", { version: 1, seats: 25 })).toMatchObject({
      status: 200,
      body: { zone: { name, seats: 25 } },
    });
    expect(x.raw.prepare("SELECT name_key FROM zone WHERE id = 'legacy'").get()).toMatchObject({ name_key: null });
  });
});

describe("two adds at the same moment", () => {
  it("both land, numbered one after the other", async () => {
    const x = setup();
    const h = await x.tablesHall(2, 5);
    x.hooks.beforeBatch = async () => {
      expect((await x.call("POST", `/halls/${h.id}/tables`, { count: 2, seats: 5 })).status).toBe(201);
    };
    const r = await x.call("POST", `/halls/${h.id}/tables`, { count: 1, seats: 5 });
    expect(r.status).toBe(201);
    expect(r.body.zones.map((z: Zone) => z.tableNo)).toEqual([5]);
    expect(x.tables(h.id).map((z) => z.name)).toEqual(["طاولة 1", "طاولة 2", "طاولة 3", "طاولة 4", "طاولة 5"]);
    expect(x.hallRow(h.id)?.seats).toBe(25);
  });
});
