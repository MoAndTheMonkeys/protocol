import { describe, expect, it } from "vitest";
import { setup } from "./seatingApp.ts";

const DOOR_SCREEN_READ_OVERLAP_MS = 3000;

describe("undo after taking a guest off the board", () => {
  it("places the guest back with the version the take off answered", async () => {
    const x = setup();
    const hall = await x.tablesHall(2, 6);
    const table = hall.zones[0]!;
    expect((await x.place(table.id, "g1")).status).toBe(200);
    const off = await x.call("POST", "/seating/unplace", { sessionId: null, items: [{ guestId: "g1", version: 1 }] });
    expect(off.status).toBe(200);
    const v = off.body.unplaced[0].version;
    expect(v).toBe(2);
    const back = await x.call("POST", "/seating/place", {
      sessionId: null,
      zoneId: table.id,
      items: [{ guestId: "g1", version: v }],
      allowOver: true,
    });
    expect(back.status).toBe(200);
    expect(x.placeOf("g1")?.zoneId).toBe(table.id);
  });

  it("still refuses the undo when a teammate placed the guest elsewhere since", async () => {
    const x = setup();
    const hall = await x.tablesHall(2, 6);
    const [a, b] = hall.zones;
    await x.place(a!.id, "g1");
    const off = await x.call("POST", "/seating/unplace", { sessionId: null, items: [{ guestId: "g1", version: 1 }] });
    const v = off.body.unplaced[0].version;
    expect(
      (await x.call("POST", "/seating/place", { sessionId: null, zoneId: b!.id, items: [{ guestId: "g1", version: 0 }] })).status,
    ).toBe(200);
    const back = await x.call("POST", "/seating/place", {
      sessionId: null,
      zoneId: a!.id,
      items: [{ guestId: "g1", version: v }],
      allowOver: true,
    });
    expect(back.status).toBe(409);
    expect(back.body.error).toBe("stale");
    expect(x.placeOf("g1")?.zoneId).toBe(b!.id);
  });

  it("a guest off the board is still placed at version 0, as the board sends it", async () => {
    const x = setup();
    const hall = await x.tablesHall(1, 6);
    await x.place(hall.zones[0]!.id, "g1");
    await x.call("POST", "/seating/unplace", { sessionId: null, items: [{ guestId: "g1", version: 1 }] });
    expect((await x.place(hall.zones[0]!.id, "g1")).status).toBe(200);
  });
});

describe("an open door list picks up a seat a teammate just gave", () => {
  it("a read since the last one returns the whole list once a guest was placed in the meantime", async () => {
    const x = setup();
    const hall = await x.tablesHall(2, 6);
    const first = await x.call("GET", `/door?hallId=${hall.id}`);
    expect(first.status).toBe(200);
    expect(first.body.entries).toHaveLength(0);
    expect(first.body.noSeat.map((e: { guestId: string }) => e.guestId)).toContain("g2");
    const sinceWithTheDoorScreensOverlap = (first.body.serverTime as number) - DOOR_SCREEN_READ_OVERLAP_MS;
    expect((await x.place(hall.zones[1]!.id, "g2")).status).toBe(200);
    expect((await x.call("POST", "/arrivals", { guestId: "g2", sessionId: null, seats: 1, version: 0 })).status).toBe(200);
    const next = await x.call("GET", `/door?hallId=${hall.id}&since=${sinceWithTheDoorScreensOverlap}`);
    expect(next.status).toBe(200);
    expect(next.body.full).toBe(true);
    expect(next.body.entries.map((e: { guestId: string }) => e.guestId)).toEqual(["g2"]);
    expect(next.body.noSeat.map((e: { guestId: string }) => e.guestId)).not.toContain("g2");
    const arrivals = next.body.arrivals.map((a: { guestId: string; seats: number }) => [a.guestId, a.seats]);
    expect(arrivals, "the full answer still carries the arrivals, as the small one does").toEqual([["g2", 1]]);
    expect(next.body.eventStatus).toBeTypeOf("string");
  });

  it("with nothing but arrivals changed, the read since stays small", async () => {
    const x = setup();
    const hall = await x.tablesHall(1, 6);
    await x.place(hall.zones[0]!.id, "g1");
    const since = Date.now() + 1;
    await new Promise((r) => setTimeout(r, 5));
    expect((await x.call("POST", "/arrivals", { guestId: "g1", sessionId: null, seats: 1, version: 0 })).status).toBe(200);
    const next = await x.call("GET", `/door?hallId=${hall.id}&since=${since}`);
    expect(next.body.full).toBe(false);
    expect(next.body.entries).toBeUndefined();
    expect(next.body.arrivals.map((a: { guestId: string; seats: number }) => [a.guestId, a.seats])).toEqual([["g1", 1]]);
  });
});

describe("an open seating board learns who came in", () => {
  it("a read since the last one carries the seat of a guest admitted in the meantime", async () => {
    const x = setup();
    const hall = await x.tablesHall(1, 6);
    await x.place(hall.zones[0]!.id, "g1");
    const since = Date.now() + 1;
    await new Promise((r) => setTimeout(r, 5));
    expect((await x.call("GET", `/seating?since=${since}`)).body.places).toEqual([]);
    await x.call("POST", "/arrivals", { guestId: "g1", sessionId: null, seats: 1, version: 0 });
    const next = await x.call("GET", `/seating?since=${since}`);
    expect(next.body.places).toEqual([expect.objectContaining({ guestId: "g1", arrival: expect.objectContaining({ seats: 1 }) })]);
  });
});

describe("the server keeps a party's arrival as a total", () => {
  it("3 of 4, then the last one: 4 of 4; a stale or too large tick is refused with the current one", async () => {
    const x = setup();
    x.guest("p4", 4);
    const three = await x.call("POST", "/arrivals", { guestId: "p4", sessionId: null, seats: 3, version: 0 });
    expect(three.body.arrival).toMatchObject({ seats: 3, version: 1 });
    const four = await x.call("POST", "/arrivals", { guestId: "p4", sessionId: null, seats: 4, version: 1 });
    expect(four.body.arrival).toMatchObject({ seats: 4, version: 2 });
    const secondPhoneThatSaw3Of4AddsOne = await x.call("POST", "/arrivals", { guestId: "p4", sessionId: null, seats: 4, version: 1 });
    expect(secondPhoneThatSaw3Of4AddsOne.status).toBe(409);
    expect(secondPhoneThatSaw3Of4AddsOne.body.current).toMatchObject({ seats: 4, version: 2 });
    expect((await x.call("POST", "/arrivals", { guestId: "p4", sessionId: null, seats: 5, version: 2 })).status).toBe(400);
  });
});

describe("the same person is never counted twice", () => {
  const twoOfFour = async () => {
    const x = setup();
    x.guest("p4", 4);
    const two = await x.call("POST", "/arrivals", { guestId: "p4", sessionId: null, seats: 2, version: 0 });
    expect(two.body.arrival).toMatchObject({ seats: 2, version: 1 });
    return x;
  };

  it("two writes from the same arrival, one after the other: the second is refused with the first's", async () => {
    const x = await twoOfFour();
    const bothSheetsOpenedAt2Of4 = 1;
    const sameOneMorePerson = { guestId: "p4", sessionId: null, seats: 3, version: bothSheetsOpenedAt2Of4 };
    expect((await x.call("POST", "/arrivals", sameOneMorePerson)).status).toBe(200);
    const second = await x.call("POST", "/arrivals", sameOneMorePerson);
    expect(second.status).toBe(409);
    expect(second.body.current).toMatchObject({ seats: 3, version: 2 });
  });

  it("two writes from the same arrival at the same moment: only the first lands, the second gets 409", async () => {
    const x = await twoOfFour();
    let first: { status: number; body: { arrival?: unknown } } | null = null;
    x.hooks.beforeBatch = async function theFirstPhonesWriteLandsBetweenTheSecondsCheckAndWrite() {
      first = await x.call("POST", "/arrivals", { guestId: "p4", sessionId: null, seats: 3, version: 1 });
    };
    const second = await x.call("POST", "/arrivals", { guestId: "p4", sessionId: null, seats: 4, version: 1 });
    expect(first!.status).toBe(200);
    expect(second.status).toBe(409);
    expect(second.body.error).toBe("stale");
    expect(second.body.current).toMatchObject({ seats: 3, version: 2 });
    const askedAgainWithTheNewFigure = await x.call("POST", "/arrivals", { guestId: "p4", sessionId: null, seats: 4, version: 2 });
    expect(askedAgainWithTheNewFigure.body.arrival).toMatchObject({ seats: 4, version: 3 });
  });

  it("the first arrival of a party, written by two at the same moment: only one lands", async () => {
    const x = setup();
    x.guest("p3", 3);
    let first: { status: number } | null = null;
    x.hooks.beforeBatch = async () => {
      first = await x.call("POST", "/arrivals", { guestId: "p3", sessionId: null, seats: 1, version: 0 });
    };
    const second = await x.call("POST", "/arrivals", { guestId: "p3", sessionId: null, seats: 2, version: 0 });
    expect(first!.status).toBe(200);
    expect(second.status).toBe(409);
    expect(second.body.current).toMatchObject({ seats: 1, version: 1 });
  });
});

describe("a write that landed is never answered as refused", () => {
  it("a teammate's tick right after this write lands (before its answer): this one still answers 200 with its own", async () => {
    const x = setup();
    x.guest("p6", 6);
    let b: { status: number; body: { arrival?: unknown } } | null = null;
    x.hooks.afterBatch = async function staffBWhoseListPolled2Of6LetsOneMoreIn() {
      b = await x.call("POST", "/arrivals", { guestId: "p6", sessionId: null, seats: 3, version: 1 });
    };
    const a = await x.call("POST", "/arrivals", { guestId: "p6", sessionId: null, seats: 2, version: 0 });
    expect(b!.status).toBe(200);
    expect(a.status, "a 409 would ask A again, and A would let 2 in twice").toBe(200);
    expect(a.body.arrival).toMatchObject({ seats: 2, version: 1 });
    expect(b!.body.arrival).toMatchObject({ seats: 3, version: 2 });
  });

  it("the same with an arrival already there: 2 of 6, A makes 4, B's 5 lands right after", async () => {
    const x = setup();
    x.guest("p6", 6);
    await x.call("POST", "/arrivals", { guestId: "p6", sessionId: null, seats: 2, version: 0 });
    let b: { status: number } | null = null;
    x.hooks.afterBatch = async () => {
      b = await x.call("POST", "/arrivals", { guestId: "p6", sessionId: null, seats: 5, version: 2 });
    };
    const a = await x.call("POST", "/arrivals", { guestId: "p6", sessionId: null, seats: 4, version: 1 });
    expect(b!.status).toBe(200);
    expect(a.status).toBe(200);
    expect(a.body.arrival).toMatchObject({ seats: 4, version: 2 });
  });
});
