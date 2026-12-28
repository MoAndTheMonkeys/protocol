import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Guest, GuestPatch } from "@protocol/domain";

const net = vi.hoisted(() => {
  (globalThis as { window?: unknown }).window ??= globalThis;
  type Call = { path: string; body: unknown; resolve: (v: unknown) => void; reject: (e: unknown) => void };
  return { calls: [] as Call[] };
});
vi.mock("../src/lib/api.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/api.ts")>()),
  api: (path: string, opts?: { body?: unknown }) =>
    new Promise(function onlyGuestSavesAreAnsweredOtherReadsWaitForever(resolve, reject) {
      if (path.startsWith("/api/guests/")) net.calls.push({ path, body: opts?.body, resolve, reject });
    }),
}));
const { ApiError } = await import("../src/lib/api.ts");
const { useGuests } = await import("../src/lib/data.ts");
const { aboveAllotment } = await import("../src/lib/guestList.ts");

const guest = (o: Partial<Guest>): Guest => ({
  id: "g1",
  eventId: "e1",
  honorific: null,
  name: "ضيف تجريبي",
  position: null,
  entity: null,
  phone: null,
  email: null,
  typeId: null,
  status: "confirmed",
  sessionId: null,
  seats: 5,
  stars: 0,
  notes: null,
  answerVia: "link",
  details: {},
  version: 3,
  deleted: false,
  updatedAt: 1,
  updatedByName: null,
  needsCall: false,
  ...o,
});
const settle = async (n: number) => {
  for (let i = 0; i < 50 && net.calls.length < n; i++) await new Promise((r) => setTimeout(r, 0));
  expect(net.calls).toHaveLength(n);
};

function harness(base: Guest) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["guests", "e1"], { byId: { [base.id]: base }, serverTime: 1, syncedAt: 1 });
  let sync!: ReturnType<typeof useGuests>;
  const Probe = () => {
    sync = useGuests("e1");
    return null;
  };
  renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <Probe />
    </QueryClientProvider>,
  );
  const row = () => (qc.getQueryData(["guests", "e1"]) as { byId: Record<string, Guest> }).byId[base.id]!;
  return { update: (b: Guest, c: GuestPatch) => sync.update(b, c), row };
}
afterEach(() => {
  net.calls.length = 0;
  vi.restoreAllMocks();
});
vi.spyOn(console, "error").mockImplementation(() => undefined);

describe("a save's answer sets the allotment, never the screen's optimistic one", () => {
  const noAllotment = guest({});
  delete noAllotment.allotment;

  it("a 409 keeps a real warning: confirmed 5 of 3 allotted, a tap to 6 meets a teammate's note", async () => {
    const base = guest({ seats: 5, allotment: 3 });
    const h = harness(base);
    const done = h.update(base, { seats: 6 });
    expect(h.row()).toMatchObject({ seats: 6, allotment: 6 });
    await settle(1);
    net.calls[0]!.reject(new ApiError(409, "stale", { current: { ...noAllotment, seats: 5, version: 4, notes: "ملاحظة" } }));
    await done;
    expect(h.row()).toMatchObject({ seats: 5, allotment: 3 });
    expect(aboveAllotment(h.row())).toBe(3);
  });

  it("a 409 takes the server's allotment when it sends one: a teammate set 6, the links hold 6", async () => {
    const base = guest({ seats: 2, allotment: 3 });
    const h = harness(base);
    const done = h.update(base, { seats: 4 });
    await settle(1);
    net.calls[0]!.reject(new ApiError(409, "stale", { current: guest({ seats: 6, version: 4, allotment: 6 }) }));
    await done;
    expect(h.row()).toMatchObject({ seats: 6, allotment: 6 });
    expect(aboveAllotment(h.row())).toBeNull();
  });

  for (const [what, answer] of [
    ["with no allotment in the answer", { ...noAllotment, seats: 6, version: 4 }],
    ["with the server's allotment", guest({ seats: 6, version: 4, allotment: 6 })],
  ] as const) {
    it(`a failed queued tap shows no false warning (${what}): + to 6 lands, then - to 2 fails`, async () => {
      const base = guest({ seats: 5, allotment: 3 });
      const h = harness(base);
      const done = h.update(base, { seats: 6 });
      await settle(1);
      void h.update(h.row(), { seats: 2 });
      expect(h.row()).toMatchObject({ seats: 2, allotment: 2 });
      net.calls[0]!.resolve({ guest: answer });
      await settle(2);
      expect(net.calls[1]!.body).toMatchObject({ version: 4, changes: { seats: 2 } });
      net.calls[1]!.reject(new ApiError(409, "event_closed", {}));
      await done;
      expect(h.row(), "the first save moved the seats and the links to 6").toMatchObject({ seats: 6, allotment: 6 });
      expect(aboveAllotment(h.row())).toBeNull();
    });
  }
});

describe("a retry that fails leaves what already saved on the screen", () => {
  it("the unsaved status starts from an older reading, and the note saved since stays", async () => {
    const older = guest({ notes: null });
    const h = harness(older);
    const noteSaved = h.update(older, { notes: "كرسي متحرك" });
    await settle(1);
    net.calls[0]!.resolve({ guest: guest({ notes: "كرسي متحرك", version: 4 }) });
    await noteSaved;
    const retry = h.update(older, { status: "declined" });
    await settle(2);
    expect(net.calls[1]!.body).toMatchObject({ version: 4 });
    net.calls[1]!.reject(new ApiError(409, "event_closed", {}));
    await retry;
    expect(h.row()).toMatchObject({ notes: "كرسي متحرك", status: "confirmed", version: 4 });
  });
});
