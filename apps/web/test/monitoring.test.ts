import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";

const page = new EventTarget();
vi.stubGlobal("window", page);
vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0));
const { afterFirstScreen, holdLoadErrors, startMonitoring } = await import("../src/lib/monitoring.ts");

const fail = (type: string, what: Record<string, unknown>) => page.dispatchEvent(Object.assign(new Event(type), what));

function fakeSentry() {
  const reported: unknown[] = [];
  const sentry = { init: vi.fn(), captureException: (e: unknown) => void reported.push(e) };
  return { reported, sentry, load: () => Promise.resolve(sentry as unknown as typeof import("../src/lib/reporter.ts")) };
}

describe("error reports while the first screen loads", () => {
  it("loads the reporter only after the first screen, and sends it the errors that came before", async () => {
    holdLoadErrors();
    const thrown = new Error("thrown while loading");
    const refused = new Error("rejected while loading");
    fail("error", { error: thrown, message: thrown.message });
    fail("unhandledrejection", { reason: refused });
    let drawn!: () => void;
    const firstScreen = new Promise<void>((r) => (drawn = r));
    const { reported, sentry, load } = fakeSentry();
    const loading = vi.fn(load);
    const started = startMonitoring("https://key@example.invalid/1", "staging", () => firstScreen, loading);
    await new Promise((r) => setTimeout(r, 5));
    expect(loading).not.toHaveBeenCalled();
    drawn();
    await started;
    expect(sentry.init).toHaveBeenCalledOnce();
    expect(reported).toEqual([thrown, refused]);
    fail("error", { error: new Error("after the reporter started"), message: "" });
    expect(reported).toHaveLength(2);
  });
});

describe("a reporter that failed to load", () => {
  it("is asked for again, and still gets the errors held before it", async () => {
    vi.resetModules();
    const fresh = await import("../src/lib/monitoring.ts");
    fresh.holdLoadErrors();
    const thrown = new Error("thrown before a flaky load");
    fail("error", { error: thrown, message: thrown.message });
    const { reported, sentry, load } = fakeSentry();
    let tries = 0;
    const flaky = () => (++tries === 1 ? Promise.reject(new TypeError("Failed to fetch dynamically imported module")) : load());
    await fresh.startMonitoring("https://key@example.invalid/1", "staging", () => Promise.resolve(), flaky, 1);
    expect(tries).toBe(2);
    expect(sentry.init).toHaveBeenCalledOnce();
    expect(reported).toEqual([thrown]);
  });
});

describe("the first screen", () => {
  it("stops waiting after its longest wait even when the page is not painted, as in a hidden tab", async () => {
    vi.stubGlobal("requestAnimationFrame", () => 0);
    try {
      await expect(afterFirstScreen(new QueryClient(), 10)).resolves.toBeUndefined();
    } finally {
      vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0));
    }
  });

  it("counts as drawn once no read is under way", async () => {
    const qc = new QueryClient();
    let answer!: (v: number) => void;
    void qc.fetchQuery({ queryKey: ["slow"], queryFn: () => new Promise<number>((r) => (answer = r)) });
    let done = false;
    const drawn = afterFirstScreen(qc).then(() => (done = true));
    await new Promise((r) => setTimeout(r, 5));
    expect(done).toBe(false);
    answer(1);
    await drawn;
    expect(done).toBe(true);
  });

  it("stops waiting after its longest wait, so a read that never ends cannot keep reports off", async () => {
    const qc = new QueryClient();
    void qc.fetchQuery({ queryKey: ["never"], queryFn: () => new Promise<number>(() => undefined) });
    await expect(afterFirstScreen(qc, 10)).resolves.toBeUndefined();
  });
});
