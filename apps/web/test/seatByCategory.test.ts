import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { RUNS } from "../../../packages/domain/test/properties/gen.ts";

vi.hoisted(function libSeatingReadsWindowOnLoad() {
  (globalThis as { window?: unknown }).window ??= globalThis;
});
const { seatByCategory } = await import("../src/lib/seating.ts");

const category = fc.constantFrom("a", "b", "c", null);
const guests = fc
  .array(fc.record({ typeId: category, stars: fc.integer({ min: 0, max: 5 }), seats: fc.integer({ min: 1, max: 9 }) }), { maxLength: 60 })
  .map((list) => list.map((g, i) => ({ ...g, id: `g${i}` })));
const zones = fc
  .array(fc.record({ typeId: category, free: fc.integer({ min: -4, max: 30 }) }), { maxLength: 8 })
  .map((list) => list.map((z, i) => ({ id: `z${i}`, typeId: z.typeId, usage: { free: z.free } })));

describe("the seat by category suggestion", () => {
  it("never fills a zone past its free seats, never mixes categories and never places a guest twice", () => {
    fc.assert(
      fc.property(guests, zones, (waiting, board) => {
        const plan = seatByCategory(waiting, board);
        const placed = plan.flatMap((x) => x.ids);
        expect(new Set(placed).size).toBe(placed.length);
        for (const { zone, ids, seats } of plan) {
          const members = ids.map((id) => waiting.find((g) => g.id === id)!);
          expect(members.every((g) => g.typeId !== null && g.typeId === zone.typeId)).toBe(true);
          expect(seats).toBe(members.reduce((n, g) => n + g.seats, 0));
          expect(seats).toBeLessThanOrEqual(zone.usage.free);
        }
      }),
      RUNS,
    );
  });

  it("seats the guest with more stars first when only one place is left", () => {
    const board = [{ id: "z", typeId: "a", usage: { free: 1 } }];
    const waiting = [
      { id: "low", typeId: "a", stars: 2, seats: 1 },
      { id: "high", typeId: "a", stars: 5, seats: 1 },
    ];
    expect(seatByCategory(waiting, board)[0]!.ids).toEqual(["high"]);
  });

  it("sends no more guests in one group than the server takes at once", () => {
    const waiting = Array.from({ length: 450 }, (_, i) => ({ id: `g${i}`, typeId: "a", stars: 3, seats: 1 }));
    const board = [{ id: "z", typeId: "a", usage: { free: 500 } }];
    expect(seatByCategory(waiting, board)[0]!.ids).toHaveLength(200);
  });
});
