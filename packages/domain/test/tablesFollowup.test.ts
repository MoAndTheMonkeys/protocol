import { describe, expect, it } from "vitest";
import {
  guestsAccAr,
  planMove,
  planPlacement,
  seatAllocator,
  seatLabels,
  seatList,
  seatRuns,
  tableNumbering,
  type PlaceGuest,
  type PlaceZone,
} from "../src/index.ts";

const guest = (id: string, seats: number, extra: Partial<PlaceGuest> = {}): PlaceGuest => ({
  id,
  seats,
  status: "confirmed",
  deleted: false,
  current: null,
  ...extra,
});
const mapOf = (...gs: PlaceGuest[]) => new Map(gs.map((g) => [g.id, g]));

describe("placing guests who are already at a numbered table with new ones", () => {
  const table: PlaceZone = { id: "t1", seats: 10, numbering: tableNumbering(10, true) };
  const here = (id: string, seats: number, seatNos: string[]) => guest(id, seats, { current: { zoneId: "t1", version: 1, seatNos } });

  it("a guest already seated keeps their seat whatever the order of the request", () => {
    const r = planPlacement({
      zone: table,
      items: [
        { guestId: "g2", version: 0 },
        { guestId: "g1", version: 1 },
      ],
      guests: mapOf(guest("g2", 1), here("g1", 1, ["1"])),
      others: [],
      allowOver: false,
    });
    expect(r.ok && r.rows.map((x) => [x.guestId, x.seatNos])).toEqual([
      ["g1", ["1"]],
      ["g2", ["2"]],
    ]);
  });

  it("reseats grown parties together before giving any numbers to new guests", () => {
    const r = planPlacement({
      zone: table,
      items: [
        { guestId: "n1", version: 0 },
        { guestId: "g1", version: 1 },
        { guestId: "g2", version: 1 },
      ],
      guests: mapOf(guest("n1", 1), here("g1", 2, ["1"]), here("g2", 2, ["2"])),
      others: [],
      allowOver: false,
    });
    expect(r.ok && r.rows.map((x) => [x.guestId, x.seatNos])).toEqual([
      ["g1", ["1", "2"]],
      ["g2", ["3", "4"]],
      ["n1", ["5"]],
    ]);
  });

  it("reuses numbers that an earlier reseating freed", () => {
    const zone = { ...table, seats: 5, numbering: tableNumbering(5, true) };
    const guests = mapOf(here("g1", 1, ["1", "2", "3"]), here("g2", 4, ["4", "5"]));
    const r = planPlacement({
      zone,
      guests,
      items: [...guests.keys()].map((guestId) => ({ guestId, version: 1 })),
      others: [],
      allowOver: false,
    });
    expect(r.ok && r.rows.map((x) => x.seatNos)).toEqual([["1"], ["2", "3", "4", "5"]]);
  });

  it("keeps the first held seats when parties shrink and reseats a growing party in the available run", () => {
    let state = 33;
    const rand = (n: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return (state >>> 16) % n;
    };
    const labels = seatLabels(table.numbering, table.seats);
    for (let round = 0; round < 300; round++) {
      const oldSize = 2 + rand(7);
      const newSize = 1 + rand(oldSize - 1);
      const secondSize = 1 + rand(table.seats - newSize);
      const guests = mapOf(here("g1", newSize, labels.slice(0, oldSize)), here("g2", secondSize, labels.slice(oldSize)));
      const items = [...guests.keys()].map((guestId) => ({ guestId, version: 1 }));
      const secondStart = secondSize <= labels.length - oldSize ? oldSize : newSize;
      const expected = [labels.slice(0, newSize), labels.slice(secondStart, secondStart + secondSize)];
      const r = planPlacement({ zone: table, items, guests, others: [], allowOver: false });
      expect(r.ok && items.map(({ guestId }) => r.rows.find((row) => row.guestId === guestId)?.seatNos)).toEqual(expected);
    }
  });
});

describe("seat numbers in words", () => {
  it("lists each seat, and joins only seats that follow each other", () => {
    expect(seatRuns(["1", "3"])).toEqual(["1", "3"]);
    expect(seatRuns(["1", "2", "3"])).toEqual(["1-3"]);
    expect(seatRuns(["1", "2", "4", "5", "6", "9"])).toEqual(["1-2", "4-6", "9"]);
    expect(seatRuns(["A3", "A1", "A2", "B1"])).toEqual(["A1-A3", "B1"]);
    expect(seatRuns(["A9", "B1"])).toEqual(["A9", "B1"]);
    expect(seatRuns(["4"])).toEqual(["4"]);
    expect(seatRuns([])).toEqual([]);
  });

  it("each run reads left to right inside Arabic or English text, joined by the language's comma", () => {
    expect(seatList(["1", "3"], "، ")).toBe("⁦1⁩، ⁦3⁩");
    expect(seatList(["1", "2", "3", "7"], ", ")).toBe("⁦1-3⁩, ⁦7⁩");
    expect(seatList([], ", ")).toBe("");
  });
});

describe("a confirmation to go over capacity when guests move", () => {
  const at = (id: string, seats: number, sessionKey = "s1") => ({ id, sessionKey, seats });
  const there = (seats: number, sessionKey = "s1") => ({ sessionKey, seats, seatNos: [] });
  const target = { seats: 10, numbering: null };

  it("asks again when an already full target takes more guests before confirmation", () => {
    const moving = [at("p1", 1)];
    const ask = planMove({ target, moving, there: [there(10)], confirmed: null });
    if (ask.ok) throw new Error("expected an over-capacity prompt");
    const replay = planMove({ target, moving, there: [there(11)], confirmed: ask.sessions });
    expect(replay).toMatchObject({ ok: false, error: "over_capacity" });
  });

  it("holds for the sessions shown, with each session's most seats after the move", () => {
    const moving = [at("p1", 6), at("p2", 1, "s2")];
    const ask = planMove({ target, moving, there: [there(7), there(9, "s2")], confirmed: null });
    expect(ask).toEqual({ ok: false, error: "over_capacity", sessions: [{ sessionKey: "s1", free: 3, need: 6 }] });
    const go = planMove({ target, moving, there: [there(7), there(9, "s2")], confirmed: [{ sessionKey: "s1", free: 3, need: 6 }] });
    expect(go).toEqual({ ok: true, seatNos: { p1: [], p2: [] }, limits: { s1: 13, s2: 10 } });
  });

  it("asks again when the sessions over capacity are not the ones shown", () => {
    const moving = [at("p1", 6), at("p2", 1, "s2")];
    const shown = [{ sessionKey: "s1", free: 3, need: 6 }];
    const now = [
      { sessionKey: "s1", free: 3, need: 6 },
      { sessionKey: "s2", free: 0, need: 1 },
    ];
    expect(planMove({ target, moving, there: [there(7), there(10, "s2")], confirmed: shown })).toEqual({
      ok: false,
      error: "over_capacity",
      sessions: now,
    });
    expect(planMove({ target, moving, there: [there(8), there(9, "s2")], confirmed: shown })).toEqual({
      ok: false,
      error: "over_capacity",
      sessions: [{ sessionKey: "s1", free: 2, need: 6 }],
    });
    expect(planMove({ target, moving, there: [there(7), there(10, "s2")], confirmed: [...now].reverse() })).toMatchObject({
      ok: true,
      limits: { s1: 13, s2: 11 },
    });
  });

  it("needs no confirmation when everyone fits, and ignores one given", () => {
    const r = planMove({ target, moving: [at("p1", 2)], there: [there(3)], confirmed: [{ sessionKey: "s1", free: 3, need: 6 }] });
    expect(r).toEqual({ ok: true, seatNos: { p1: [] }, limits: { s1: 10 } });
  });
});

describe("guests as the object of a verb", () => {
  it("one and two have their own forms, then the count", () => {
    expect([1, 2, 3, 11, 100].map(guestsAccAr)).toEqual(["ضيفا واحدا", "ضيفين", "3 ضيوف", "11 ضيفا", "100 ضيف"]);
  });
});

describe("seating many parties in turn", () => {
  function allocateSeatsByRescanning(
    labels: readonly string[],
    taken: ReadonlySet<string>,
    need: number,
    rowOf: (l: string) => string,
  ): string[] {
    if (need <= 0) return [];
    const free = labels.filter((l) => !taken.has(l));
    if (free.length < need) return [];
    const runs = (sameRow: boolean) => {
      for (let i = 0; i + need <= labels.length; i++) {
        const run = labels.slice(i, i + need);
        if (run.some((l) => taken.has(l))) continue;
        if (sameRow && new Set(run.map(rowOf)).size > 1) continue;
        return run;
      }
      return null;
    };
    return runs(true) ?? runs(false) ?? free.slice(0, need);
  }

  it("gives each party the seats the one-party rule gives, over random halls", () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed >>> 16) % n;
    };
    for (let round = 0; round < 300; round++) {
      const numbering = { prefix: ["", "A", "A-C", "B-D"][rand(4)]!, from: 1, to: 1 + rand(12) };
      const labels = seatLabels(numbering, 40);
      const taken = new Set(labels.filter(() => rand(4) === 0));
      const parties = Array.from({ length: 1 + rand(10) }, () => 1 + rand(5));
      const seats = seatAllocator(labels, taken, numbering);
      const ref = new Set(taken);
      for (const need of parties) {
        const want = allocateSeatsByRescanning(labels, ref, need, (l) => l.replace(/\d+$/, ""));
        for (const l of want) ref.add(l);
        expect(seats.take(need)).toEqual(want);
      }
    }
  });
});
