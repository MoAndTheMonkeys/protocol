import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { RUNS } from "../../../packages/domain/test/properties/gen.ts";
import {
  Batch,
  Decline,
  GrowParty,
  Held,
  Init,
  NoSeatGivenTwice,
  Plan,
  SeatsWithinParty,
  ShrinkParty,
  Unplace,
  VersionsOnlyGrow,
  ZoneNotOverUnlessAgreed,
  sameSeats,
  type SeatsModel,
} from "../../../packages/domain/test/properties/seatsModel.ts";
import { adminOfOneEvent } from "./modelsApp.ts";
import type { Ran } from "./standInD1.ts";

const GUESTS = ["g1", "g2", "g3"];
const MAX_PARTY = 3;

type Step =
  | { kind: "Place"; g: string; allowOver: boolean; during: Step[] }
  | { kind: "Unplace" | "GrowParty" | "ShrinkParty" | "Decline"; g: string };

const guest = fc.constantFrom(...GUESTS);
const { step: stepArb } = fc.letrec<{ step: Step }>((tie) => ({
  step: fc.oneof(
    { depthSize: "small", maxDepth: 3 },
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant("Place" as const),
        g: guest,
        allowOver: fc.boolean(),
        during: fc.oneof(
          { depthSize: "small", maxDepth: 3 },
          { weight: 1, arbitrary: fc.constant<Step[]>([]) },
          { weight: 2, arbitrary: fc.array(tie("step"), { minLength: 1, maxLength: 2 }) },
        ),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constantFrom("Unplace" as const, "GrowParty" as const, "ShrinkParty" as const, "Decline" as const),
        g: guest,
      }),
    },
  ),
}));

const start = fc.record({
  cap: fc.integer({ min: 2, max: 4 }),
  numbered: fc.boolean(),
  party: fc.record(Object.fromEntries(GUESTS.map((g) => [g, fc.integer({ min: 1, max: 2 })])) as Record<string, fc.Arbitrary<number>>),
});

type PlacementRow = { version: number; removedAt: number | null; seatNos: string };

function plannedSeats(ran: Ran[], from: number): ReadonlySet<string> | null {
  for (const r of ran.slice(from).reverse()) {
    for (const p of r.params) {
      if (typeof p !== "string" || !p.includes('"priorVersion"')) continue;
      const rows = JSON.parse(p) as { seatNos: string[] }[];
      return new Set(rows[0]!.seatNos);
    }
  }
  return null;
}

describe("the Seats model (models/Seats.tla) and the seating routes agree", () => {
  it("on generated places, take-offs and party changes, with teammates' writes landing between a place's read and its batch, the database's places are the model's and keep its invariants", async () => {
    await fc.assert(
      fc.asyncProperty(start, fc.array(stepArb, { minLength: 1, maxLength: 8 }), async (first, steps) => {
        const ran: Ran[] = [];
        const world = adminOfOneEvent(ran);
        for (const g of GUESTS) world.guest(g, first.party[g]!);
        const hall = await world.call("POST", "/events/e1/halls", { name: "قاعة النموذج", seats: first.cap });
        expect(hall.status).toBe(201);
        const hallId = (hall.body.hall as { id: string }).id;
        const zone = await world.call("POST", `/events/e1/halls/${hallId}/zones`, {
          name: "منطقة النموذج",
          seats: first.cap,
          ...(first.numbered ? { numbering: { prefix: "", from: 1, to: first.cap } } : {}),
        });
        expect(zone.status).toBe(201);
        const zoneId = (zone.body.zone as { id: string }).id;
        let m: SeatsModel = Init({
          cap: first.cap,
          numbered: first.numbered,
          maxParty: MAX_PARTY,
          party: first.party,
          actors: Array.from({ length: 16 }, (_, d) => `a${d}`),
        });

        const placement = (g: string) =>
          world.raw
            .prepare("SELECT version, removed_at AS removedAt, seat_nos AS seatNos FROM placement WHERE guest_id = ? AND session_key = ''")
            .get(g) as PlacementRow | undefined;

        const expectSame = () => {
          for (const g of GUESTS) {
            const p = placement(g);
            const row = m.row[g]!;
            expect(Boolean(p)).toBe(row.exists);
            expect(p?.version ?? 0).toBe(row.ver);
            expect(p ? p.removedAt === null : false).toBe(row.live);
            if (row.live) expect(sameSeats(new Set(JSON.parse(p!.seatNos) as string[]), row.seats), `${g}'s seats`).toBe(true);
            const gr = world.guestRow(g);
            expect(gr.seats).toBe(m.party[g]);
            expect(gr.status === "declined").toBe(m.declined[g]);
          }
          const live = GUESTS.filter((g) => placement(g)?.removedAt === null);
          const labels = live.flatMap((g) => JSON.parse(placement(g)!.seatNos) as string[]);
          expect(new Set(labels).size, "a seat number held twice").toBe(labels.length);
          const held = live.reduce((n, g) => n + world.guestRow(g).seats, 0);
          expect(held <= first.cap || m.overAgreed, `zone holds ${held} of ${first.cap} with no over agreed`).toBe(true);
          expect(held).toBe(Held(m));
          expect(NoSeatGivenTwice(m) && SeatsWithinParty(m) && ZoneNotOverUnlessAgreed(m)).toBe(true);
        };

        const run = async (st: Step, depth: number): Promise<void> => {
          const before = m;
          if (st.kind === "Place") {
            const a = `a${depth}`;
            const planned = Plan(m, a, st.g, st.allowOver);
            const row = m.row[st.g]!;
            const ranFrom = ran.length;
            let duringRan = false;
            world.hooks.beforeBatch = async () => {
              duringRan = true;
              if (planned) m = planned;
              for (const inner of st.during) await run(inner, depth + 1);
            };
            const answer = await world.call("POST", "/events/e1/seating/place", {
              sessionId: null,
              zoneId,
              items: [{ guestId: st.g, version: row.live ? row.ver : 0 }],
              allowOver: st.allowOver,
            });
            world.hooks.beforeBatch = null;
            if (!planned) {
              expect(duringRan, `place of ${st.g} reached its batch: ${JSON.stringify(answer.body).slice(0, 160)}`).toBe(false);
              expect([400, 409]).toContain(answer.status);
              for (const inner of st.during) await run(inner, depth + 1);
              expectSame();
              return;
            }
            expect(duringRan, `place of ${st.g} refused before its batch: ${JSON.stringify(answer.body).slice(0, 160)}`).toBe(true);
            const seats = plannedSeats(ran, ranFrom);
            expect(seats).not.toBeNull();
            expect(
              planned.pending[a]!.choices.some((c) => sameSeats(c, seats!)),
              `${[...seats!].join(",")} is not a plan the model allows`,
            ).toBe(true);
            const done = Batch(m, a, seats!)!;
            m = done.model;
            expect(answer.status, JSON.stringify(answer.body).slice(0, 160)).toBe(done.landed ? 200 : 409);
          } else if (st.kind === "Unplace") {
            const next = Unplace(m, st.g);
            const row = m.row[st.g]!;
            const answer = await world.call("POST", "/events/e1/seating/unplace", {
              sessionId: null,
              items: [{ guestId: st.g, version: row.live ? row.ver : 0 }],
            });
            expect(answer.status).toBe(next ? 200 : 400);
            if (next) m = next;
          } else if (st.kind === "Decline") {
            const answer = await world.patchGuest(st.g, { status: m.declined[st.g] ? "confirmed" : "declined" });
            expect(answer.status).toBe(200);
            m = Decline(m, st.g);
          } else if (st.kind === "GrowParty") {
            if (m.party[st.g]! >= MAX_PARTY) return;
            const answer = await world.patchGuest(st.g, { seats: m.party[st.g]! + 1 });
            expect(answer.status).toBe(200);
            m = GrowParty(m, st.g)!;
          } else {
            if (m.party[st.g]! <= 1) return;
            const answer = await world.patchGuest(st.g, { seats: m.party[st.g]! - 1 });
            expect(answer.status).toBe(200);
            const p = placement(st.g);
            const trimmed = p && p.version !== m.row[st.g]!.ver ? new Set(JSON.parse(p.seatNos) as string[]) : null;
            const next = ShrinkParty(m, st.g, trimmed);
            expect(next, `${st.g}'s trim is not one the model allows`).not.toBeNull();
            m = next!;
          }
          expect(VersionsOnlyGrow(before, m)).toBe(true);
          expectSame();
        };

        for (const st of steps) await run(st, 0);
      }),
      { ...RUNS, numRuns: 120 },
    );
  });
});
