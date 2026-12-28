import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { focusManager, QueryObserver, type QueryClient } from "@tanstack/react-query";

const net = vi.hoisted(() => {
  (globalThis as { window?: unknown }).window ??= globalThis;
  return { reads: 0 };
});
vi.mock("../src/lib/api.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/api.ts")>()),
  api: async (path: string) => {
    if (path.startsWith("/api/events/e1/guests")) net.reads++;
    return { guests: [], serverTime: Date.now(), full: true };
  },
}));
const { guestsQuery, POLL_MS } = await import("../src/lib/data.ts");
const { appQueryClient } = await import("../src/lib/queryClient.ts");

const clients: QueryClient[] = [];
function mounted() {
  const qc = appQueryClient();
  qc.mount();
  clients.push(qc);
  return qc;
}

const settle = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
};

beforeEach(() => {
  vi.useFakeTimers();
  net.reads = 0;
  focusManager.setFocused(true);
});
afterEach(() => {
  for (const qc of clients.splice(0)) qc.unmount();
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

describe("the guest list's teammate poll", () => {
  it("reads every 1.5 s while the screen is open and the tab is visible", async () => {
    const qc = mounted();
    const screen = new QueryObserver(qc, guestsQuery(qc, "e1")).subscribe(() => {});
    await settle(0);
    expect(net.reads).toBe(1);
    await settle(POLL_MS * 4);
    expect(net.reads).toBe(5);
    screen();
  });

  it("stops while the tab is hidden and reads again once it is back", async () => {
    const qc = mounted();
    const screen = new QueryObserver(qc, guestsQuery(qc, "e1")).subscribe(() => {});
    await settle(POLL_MS);
    const before = net.reads;
    focusManager.setFocused(false);
    await settle(POLL_MS * 20);
    expect(net.reads).toBe(before);
    focusManager.setFocused(true);
    await settle(0);
    expect(net.reads, "one read the moment the tab is back").toBe(before + 1);
    const resumed = net.reads;
    await settle(POLL_MS * 2);
    expect(net.reads).toBe(resumed + 2);
    screen();
  });

  it("stops when the screen is closed", async () => {
    const qc = mounted();
    const screen = new QueryObserver(qc, guestsQuery(qc, "e1")).subscribe(() => {});
    await settle(POLL_MS * 2);
    screen();
    const atClose = net.reads;
    await settle(POLL_MS * 20);
    expect(net.reads).toBe(atClose);
  });
});
