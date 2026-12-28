import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { planPlacement, seatLabels, zoneUsage, type PlaceGuest, type PlacedGuest, type PlaceZone } from "../../src/index.ts";
import { RUNS } from "./gen.ts";
import {
  Batch,
  Decline,
  GiveUp,
  GrowParty,
  Guests,
  Held,
  Init,
  NoSeatGivenTwice,
  Placed,
  Plan,
  SeatsWithinParty,
  ShrinkParty,
  Unplace,
  VersionsOnlyGrow,
  ZoneNotOverUnlessAgreed,
  sameSeats,
  type SeatsModel,
} from "./seatsModel.ts";

const ACTORS = ["a1", "a2"];
const GUESTS = ["g1", "g2", "g3"];
const ZONE_ID = "z1";

const zoneOf = (m: SeatsModel): PlaceZone => ({
  id: ZONE_ID,
  seats: m.cap,
  numbering: m.numbered ? { prefix: "", from: 1, to: m.cap } : null,
});

const placeGuestOf = (m: SeatsModel, g: string): PlaceGuest => {
  const row = m.row[g]!;
  return {
    id: g,
    seats: m.party[g]!,
    status: m.declined[g] ? "declined" : "confirmed",
    deleted: false,
    current: row.live ? { zoneId: ZONE_ID, version: row.ver, seatNos: [...row.seats] } : null,
    offVersion: row.exists && !row.live ? row.ver : null,
  };
};

const placedOf = (m: SeatsModel, g: string): PlacedGuest => ({
  guestId: g,
  zoneId: ZONE_ID,
  seats: m.party[g]!,
  status: m.declined[g] ? "declined" : "confirmed",
  deleted: false,
  seatNos: [...m.row[g]!.seats],
});

function codePlan(m: SeatsModel, g: string, allowOver: boolean) {
  const row = m.row[g]!;
  return planPlacement({
    zone: zoneOf(m),
    items: [{ guestId: g, version: row.live ? row.ver : 0 }],
    guests: new Map([[g, placeGuestOf(m, g)]]),
    others: Placed(m)
      .filter((h) => h !== g)
      .map((h) => placedOf(m, h)),
    allowOver,
  });
}

type Step =
  | { kind: "Plan"; a: string; g: string; allowOver: boolean }
  | { kind: "Batch"; a: string }
  | { kind: "GiveUp"; a: string }
  | { kind: "Unplace"; g: string }
  | { kind: "GrowParty"; g: string }
  | { kind: "ShrinkParty"; g: string }
  | { kind: "Decline"; g: string };

function candidates(m: SeatsModel): Step[][] {
  const free = ACTORS.filter((a) => m.pending[a] === null);
  const busy = ACTORS.filter((a) => m.pending[a] !== null);
  const kinds: Step[][] = [
    free.flatMap((a) => GUESTS.flatMap((g) => [false, true].map((allowOver) => ({ kind: "Plan" as const, a, g, allowOver })))),
    busy.map((a) => ({ kind: "Batch" as const, a })),
    busy.map((a) => ({ kind: "GiveUp" as const, a })),
    GUESTS.filter((g) => m.row[g]!.live).map((g) => ({ kind: "Unplace" as const, g })),
    GUESTS.filter((g) => m.party[g]! < m.maxParty).map((g) => ({ kind: "GrowParty" as const, g })),
    GUESTS.filter((g) => m.party[g]! > 1).map((g) => ({ kind: "ShrinkParty" as const, g })),
    GUESTS.map((g) => ({ kind: "Decline" as const, g })),
  ];
  return kinds.filter((k) => k.length);
}

const WEIGHTED_KINDS = [0, 0, 0, 1, 1, 1, 2, 3, 4, 5, 6];
const choice = fc.record({ kind: fc.noBias(fc.nat({ max: 10_000 })), pick: fc.noBias(fc.nat({ max: 10_000 })) });
const stepFor = (m: SeatsModel, c: { kind: number; pick: number }): Step => {
  const kinds = candidates(m);
  const wanted = WEIGHTED_KINDS[c.kind % WEIGHTED_KINDS.length]!;
  const byKind = kinds.find((k) => kindIndex(k[0]!) === wanted) ?? kinds[c.kind % kinds.length]!;
  return byKind[c.pick % byKind.length]!;
};
const KIND_ORDER = ["Plan", "Batch", "GiveUp", "Unplace", "GrowParty", "ShrinkParty", "Decline"];
const kindIndex = (st: Step) => KIND_ORDER.indexOf(st.kind);

const setup = fc.record({
  cap: fc.integer({ min: 2, max: 4 }),
  numbered: fc.boolean(),
  party: fc.record(Object.fromEntries(GUESTS.map((g) => [g, fc.integer({ min: 1, max: 2 })])) as Record<string, fc.Arbitrary<number>>),
});

function expectCodeSeesTheModel(m: SeatsModel) {
  const usage = zoneUsage(
    [{ id: ZONE_ID, seats: m.cap }],
    Placed(m).map((g) => placedOf(m, g)),
  ).get(ZONE_ID)!;
  expect(usage.held).toBe(Held(m));
  expect(usage.over).toBe(Math.max(0, Held(m) - m.cap));
  expect(usage.free).toBe(m.cap - Held(m));
}

describe("the Seats model (models/Seats.tla) and the code agree", () => {
  it("the zone's labels are the model's", () => {
    const m = Init({ cap: 3, maxParty: 2, party: { g1: 1 }, actors: ACTORS });
    expect(seatLabels(zoneOf(m).numbering, m.cap)).toEqual(m.labels);
  });

  it("on every generated sequence, the code's plan is one the model allows, refuses where the model refuses, and the board's counts are the model's", () => {
    fc.assert(
      fc.property(setup, fc.array(choice, { minLength: 1, maxLength: 60 }), (start, choices) => {
        let m = Init({ cap: start.cap, numbered: start.numbered, maxParty: 2, party: start.party, actors: ACTORS });
        const chosen = new Map<string, ReadonlySet<string>>();
        for (const c of choices) {
          const st = stepFor(m, c);
          const before = m;
          let next: SeatsModel | null;
          if (st.kind === "Plan") {
            next = Plan(m, st.a, st.g, st.allowOver);
            if (m.pending[st.a] !== null) continue;
            const code = codePlan(m, st.g, st.allowOver);
            expect(code.ok, `plan of ${st.g}${st.allowOver ? " with over agreed" : ""}: ${JSON.stringify(code)}`).toBe(next !== null);
            if (!code.ok || !next) continue;
            const seats = new Set(code.rows[0]!.seatNos);
            const request = next.pending[st.a]!;
            expect(code.over).toBe(request.over);
            expect(code.rows.map((r) => r.guestId)).toEqual([st.g]);
            expect(
              request.choices.some((c) => sameSeats(c, seats)),
              `${[...seats].join(",")} not among the model's choices`,
            ).toBe(true);
            chosen.set(st.a, seats);
          } else if (st.kind === "Batch") {
            const seats = chosen.get(st.a);
            next = seats ? (Batch(m, st.a, seats)?.model ?? null) : null;
          } else if (st.kind === "GiveUp") next = GiveUp(m, st.a);
          else if (st.kind === "Unplace") next = Unplace(m, st.g);
          else if (st.kind === "GrowParty") next = GrowParty(m, st.g);
          else if (st.kind === "Decline") next = Decline(m, st.g);
          else {
            const row = m.row[st.g]!;
            const keep = m.party[st.g]! - 1;
            const trims = row.live && row.seats.size > keep;
            next = ShrinkParty(m, st.g, trims ? new Set([...row.seats].slice(0, keep)) : null);
          }
          if (!next) continue;
          m = next;
          expect(VersionsOnlyGrow(before, m)).toBe(true);
          expect(NoSeatGivenTwice(m)).toBe(true);
          expect(SeatsWithinParty(m)).toBe(true);
          expect(ZoneNotOverUnlessAgreed(m)).toBe(true);
          expectCodeSeesTheModel(m);
        }
        expect(Guests(m)).toEqual(GUESTS);
      }),
      { ...RUNS, numRuns: 2000 },
    );
  });
});
