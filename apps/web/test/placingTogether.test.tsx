import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const sent = vi.hoisted(() => {
  (globalThis as { window?: unknown }).window ??= globalThis;
  return { place: [] as unknown[], unplace: [] as unknown[], undo: null as null | (() => void) };
});
vi.mock("../src/lib/seating.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/seating.ts")>()),
  placeGuests: async (_event: string, body: { zoneId: string; items: { guestId: string; version: number }[] }) => {
    sent.place.push(body);
    return { placed: body.items.map((x) => ({ ...x, version: x.version + 1, zoneId: body.zoneId, seatNos: [] })), conflicts: [] };
  },
  unplaceGuests: async (_event: string, body: { items: { guestId: string; version: number }[] }) => {
    sent.unplace.push(body);
    return { unplaced: body.items.map((x) => ({ ...x, version: x.version + 1 })), conflicts: [] };
  },
}));
vi.mock("../src/ui.tsx", async (original) => ({
  ...(await original<typeof import("../src/ui.tsx")>()),
  useToast: () => ({ show: (toast: { action?: { run: () => void } }) => (sent.undo = toast.action?.run ?? null), node: null }),
}));
const { loadWords } = await import("../src/strings.ts");
const { ALL_WORDS_UNITS } = await import("./words.ts");
await loadWords(ALL_WORDS_UNITS);
const { usePlacing } = await import("../src/pages/seating/usePlacing.ts");
type Args = Parameters<typeof usePlacing>[0];

const zone = (id: string) =>
  ({ id, numbering: null, usage: { free: 10 } }) as unknown as Parameters<ReturnType<typeof usePlacing>["tryPlace"]>[1];
const seat = (guestId: string, zoneId: string, version: number, gap = false, seatNos: string[] = []) => ({
  guestId,
  zoneId,
  version,
  gap,
  seatNos,
  guest: { seats: 1 },
});

function board(places: Record<string, unknown>) {
  let seats!: ReturnType<typeof usePlacing>;
  const Probe = () => {
    seats = usePlacing({
      eventId: "e1",
      sessionId: null,
      board: { patch: () => undefined, query: { refetch: async () => undefined, data: { halls: [{ zones: [zone("a"), zone("b")] }] } } },
      places,
      guestById: new Map(),
      canPlace: true,
      nameOf: () => "",
      onPlaced: () => undefined,
    } as unknown as Args);
    return null;
  };
  renderToStaticMarkup(<Probe />);
  return seats;
}

beforeEach(() => {
  sent.place.length = 0;
  sent.unplace.length = 0;
  sent.undo = null;
});

describe("two people seat guests at the same time", () => {
  it("a suggestion never moves a guest a teammate seated after it was made", async () => {
    await board({ g1: seat("g1", "b", 4) }).placeAll([{ zone: zone("a"), ids: ["g1"] }] as never);
    expect(sent.place).toEqual([expect.objectContaining({ zoneId: "a", items: [{ guestId: "g1", version: 0 }], allowOver: false })]);
  });

  it("filling an empty seat leaves it alone when its guest is coming again", async () => {
    const seats = board({ back: seat("back", "a", 2, false) });
    await seats.commit({ items: [{ guestId: "g1", version: 0 }], zone: zone("a"), over: 0, free: 1, need: 1, replace: "back" }, false);
    expect([...sent.place, ...sent.unplace]).toEqual([]);
  });

  it("undoing a move asks for the old seat numbers and never forces a full table", async () => {
    const seats = board({ g1: seat("g1", "b", 4, false, ["B3"]) });
    await seats.commit({ items: [{ guestId: "g1", version: 4 }], zone: zone("a"), over: 0, free: 1, need: 1 }, false);
    sent.undo!();
    await vi.waitFor(() => expect(sent.place).toHaveLength(2));
    expect(sent.place[1]).toMatchObject({ zoneId: "b", items: [{ guestId: "g1", version: 5 }], seatNos: ["B3"] });
    expect(sent.place[1]).not.toHaveProperty("allowOver", true);
  });
});
