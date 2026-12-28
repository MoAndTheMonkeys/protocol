import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arrivalSummary, isGap, noSeatYet, NO_SESSION_KEY, staleItems, STATUSES, type PlaceGuest } from "../../src/index.ts";
import { RUNS } from "./gen.ts";

const version = fc.integer({ min: 1, max: 1000 });

const takenOffAt = (off: number | null): PlaceGuest => ({
  id: "g1",
  seats: 1,
  status: "confirmed",
  deleted: false,
  current: null,
  offVersion: off,
});
const one = (g: PlaceGuest) => new Map([[g.id, g]]);

describe("undo of a board change puts the guest back, using the version the change produced", () => {
  it("a guest taken off the board is placed back at the version the take off answered, or at 0", () => {
    fc.assert(
      fc.property(version, (off) => {
        expect(staleItems([{ guestId: "g1", version: off }], one(takenOffAt(off)))).toEqual([]);
        expect(staleItems([{ guestId: "g1", version: 0 }], one(takenOffAt(off)))).toEqual([]);
      }),
      RUNS,
    );
  });

  it("any other version is stale, and a guest placed again since is held to their live place", () => {
    fc.assert(
      fc.property(version, version, version, (off, seen, live) => {
        fc.pre(seen !== off);
        expect(staleItems([{ guestId: "g1", version: seen }], one(takenOffAt(off)))).toEqual(["g1"]);
        const placedAgain: PlaceGuest = { ...takenOffAt(null), current: { zoneId: "z2", version: live, seatNos: [] } };
        expect(staleItems([{ guestId: "g1", version: live }], one(placedAgain))).toEqual([]);
        if (seen !== live) expect(staleItems([{ guestId: "g1", version: seen }], one(placedAgain))).toEqual(["g1"]);
      }),
      RUNS,
    );
  });
});

const SESSION_IDS = ["s1", "s2", "s3"] as const;
const shownSessions = fc.subarray([...SESSION_IDS]).map((ids) => ids.map((id) => ({ id, name: `عرض ${id}` })));
const inventedGuests = fc.uniqueArray(
  fc.record({
    id: fc.integer({ min: 1, max: 12 }).map((n) => `g${n}`),
    name: fc.integer({ min: 1, max: 12 }).map((n) => `ضيف تجريبي ${n}`),
    seats: fc.integer({ min: 1, max: 4 }),
    status: fc.constantFrom(...STATUSES),
    deleted: fc.boolean(),
    sessionId: fc.constantFrom(null, ...SESSION_IDS),
  }),
  { selector: (g) => g.id, maxLength: 8 },
);
const guestAtADoor = fc.record({
  guest: fc.integer({ min: 1, max: 12 }).map((n) => `g${n}`),
  door: fc.constantFrom(NO_SESSION_KEY, ...SESSION_IDS),
});
const oncePerGuestAndDoor = { selector: (x: { guest: string; door: string }) => `${x.guest}@${x.door}`, maxLength: 20 };
const inventedPlaces = fc
  .uniqueArray(guestAtADoor, oncePerGuestAndDoor)
  .map((rows) => rows.map((x) => ({ guestId: x.guest, sessionKey: x.door })));
const inventedArrivals = fc
  .uniqueArray(fc.record({ at: guestAtADoor, seats: fc.integer({ min: 0, max: 4 }) }), {
    selector: (x) => oncePerGuestAndDoor.selector(x.at),
    maxLength: 20,
  })
  .map((rows) => rows.map((x) => ({ guestId: x.at.guest, sessionKey: x.at.door, seats: x.seats })));

describe("the dashboard counts a guest once, and each session expects the guests on its door list", () => {
  it("for any places and admissions, the event's arrived guests are the distinct guests admitted, never more than those confirmed or admitted", () => {
    fc.assert(
      fc.property(shownSessions, inventedGuests, inventedPlaces, inventedArrivals, (sessions, guests, places, arrivals) => {
        const doors = sessions.length ? sessions.map((x) => x.id) : [NO_SESSION_KEY];
        const live = guests.filter((g) => !g.deleted);
        const admitted = new Set(
          arrivals.filter((a) => a.seats > 0 && doors.includes(a.sessionKey) && live.some((g) => g.id === a.guestId)).map((a) => a.guestId),
        );
        const sum = arrivalSummary(sessions, guests, places, arrivals);
        expect(sum.arrived.guests).toBe(admitted.size);
        expect(sum.arrived.guests).toBeLessThanOrEqual(live.filter((g) => g.status === "confirmed" || admitted.has(g.id)).length);
        expect(sum.arrived.guests).toBeLessThanOrEqual(sum.expected.guests);
        expect(sum.arrived.seats).toBe(sum.sessions.reduce((n, x) => n + x.arrived.seats, 0));
        for (const x of sum.sessions) expect(x.arrived.guests).toBeLessThanOrEqual(x.expected.guests);
      }),
      RUNS,
    );
  });

  it("for any places and admissions, a session expects everyone on its door list and everyone already admitted there, and nobody else", () => {
    fc.assert(
      fc.property(shownSessions, inventedGuests, inventedPlaces, inventedArrivals, (sessions, guests, places, arrivals) => {
        const doors = sessions.length
          ? sessions.map((x) => ({ key: x.id, sessionId: x.id as string | null }))
          : [{ key: NO_SESSION_KEY, sessionId: null }];
        const sum = arrivalSummary(sessions, guests, places, arrivals);
        doors.forEach((door, i) => {
          const placed = new Set(places.filter((p) => p.sessionKey === door.key).map((p) => p.guestId));
          const listed = guests.filter((g) => placed.has(g.id) && !isGap(g));
          const waiting = noSeatYet(guests, door.sessionId, placed);
          const admittedOffTheList = guests.filter(
            (g) =>
              !g.deleted &&
              arrivals.some((a) => a.guestId === g.id && a.sessionKey === door.key && a.seats > 0) &&
              ![...listed, ...waiting].includes(g),
          );
          const expected = [...listed, ...waiting, ...admittedOffTheList];
          expect(sum.sessions[i]!.expected).toEqual({ guests: expected.length, seats: expected.reduce((n, g) => n + g.seats, 0) });
        });
      }),
      RUNS,
    );
  });
});
