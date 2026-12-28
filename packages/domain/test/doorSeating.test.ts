import { describe, expect, it } from "vitest";
import { planPlacement, planUnplace, staleItems, type PlaceGuest } from "../src/index.ts";

const guest = (id: string, extra: Partial<PlaceGuest> = {}): PlaceGuest => ({
  id,
  seats: 1,
  status: "confirmed",
  deleted: false,
  current: null,
  ...extra,
});
const mapOf = (...gs: PlaceGuest[]) => new Map(gs.map((g) => [g.id, g]));

describe("a guest taken off the board, placed back", () => {
  it("the version the take off answered is the version the person saw", () => {
    const off = guest("g1", { offVersion: 2 });
    expect(staleItems([{ guestId: "g1", version: 2 }], mapOf(off))).toEqual([]);
    const plan = planPlacement({
      zone: { id: "z1", seats: 6, numbering: null },
      items: [{ guestId: "g1", version: 2 }],
      guests: mapOf(off),
      others: [],
      allowOver: true,
    });
    expect(plan.ok).toBe(true);
  });

  it("0 still means not placed; any other version is stale", () => {
    const off = guest("g1", { offVersion: 2 });
    expect(staleItems([{ guestId: "g1", version: 0 }], mapOf(off))).toEqual([]);
    expect(staleItems([{ guestId: "g1", version: 1 }], mapOf(off))).toEqual(["g1"]);
    expect(staleItems([{ guestId: "g1", version: 3 }], mapOf(guest("g1")))).toEqual(["g1"]);
  });

  it("a guest placed again since is held to their live place's version", () => {
    const moved = guest("g1", { current: { zoneId: "z2", version: 3, seatNos: [] }, offVersion: null });
    expect(staleItems([{ guestId: "g1", version: 2 }], mapOf(moved))).toEqual(["g1"]);
    expect(planUnplace([{ guestId: "g1", version: 3 }], mapOf(moved))).toEqual({ ok: true, guestIds: ["g1"] });
  });
});
