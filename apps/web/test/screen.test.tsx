import { Suspense } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { screen, ScreenWait } from "../src/screen.tsx";

const Hello = ({ name }: { name: string }) => <b>{name}</b>;
type Module = { Hello: typeof Hello };
function screenLoadedOnCue() {
  let loads = 0;
  let give: (m: Module) => void = () => undefined;
  let fail: (e: Error) => void = () => undefined;
  const Screen = screen(() => {
    loads++;
    return new Promise<Module>((yes, no) => {
      give = yes;
      fail = no;
    });
  }, "Hello");
  const page = (
    <ScreenWait.Provider value={<i>waiting</i>}>
      <Screen name="مرحبا" />
    </ScreenWait.Provider>
  );
  const draw = (under = false) => renderToStaticMarkup(under ? <Suspense fallback={<i>suspended</i>}>{page}</Suspense> : page);
  return { draw, preload: () => Screen.load(), give: (m: Module) => give(m), fail: (e: Error) => fail(e), loads: () => loads };
}
const arrivedWithoutATimer = async () => {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
};

describe("a screen that loads when it is first drawn", () => {
  it("draws the wait of the place it is in, without suspending, and asks for its code once", () => {
    const s = screenLoadedOnCue();
    expect(s.draw()).toBe("<i>waiting</i>");
    expect(s.draw(true)).toBe("<i>waiting</i>");
    expect(s.loads()).toBe(1);
  });

  it("draws the component with its props once the code has arrived", async () => {
    const s = screenLoadedOnCue();
    s.draw();
    s.give({ Hello });
    await arrivedWithoutATimer();
    expect(s.draw()).toBe("<b>مرحبا</b>");
    expect(s.loads()).toBe(1);
  });

  it("forgets a background load that failed before the screen was opened, and asks again when it is", async () => {
    const s = screenLoadedOnCue();
    s.preload();
    s.fail(new TypeError("Failed to fetch dynamically imported module"));
    await arrivedWithoutATimer();
    expect(s.draw()).toBe("<i>waiting</i>");
    expect(s.loads()).toBe(2);
    s.give({ Hello });
    await arrivedWithoutATimer();
    expect(s.draw()).toBe("<b>مرحبا</b>");
  });

  it("throws where it is drawn when its code could not be loaded", async () => {
    const s = screenLoadedOnCue();
    s.draw();
    s.fail(new Error("chunk gone"));
    await arrivedWithoutATimer();
    expect(() => s.draw()).toThrow("chunk gone");
  });
});

describe("a screen whose code is still arriving when the page is left", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.resetModules();
  });
  async function inPage() {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
    const page = new EventTarget();
    vi.stubGlobal("window", page);
    const fresh = await import("../src/screen.tsx");
    let fail: (e: Error) => void = () => undefined;
    let loads = 0;
    const Screen = fresh.screen(() => {
      loads++;
      return new Promise<Module>((_, no) => (fail = no));
    }, "Hello");
    const draw = () =>
      renderToStaticMarkup(
        <fresh.ScreenWait.Provider value={<i>waiting</i>}>
          <Screen name="مرحبا" />
        </fresh.ScreenWait.Provider>,
      );
    return { draw, fail: (e: Error) => fail(e), leave: () => page.dispatchEvent(new Event("beforeunload")), loads: () => loads };
  }

  it("throws nothing for a load the leaving stopped, and keeps its wait", async () => {
    const s = await inPage();
    s.draw();
    s.leave();
    vi.advanceTimersByTime(4);
    s.fail(new Error("Unable to preload CSS"));
    await arrivedWithoutATimer();
    expect(s.draw()).toBe("<i>waiting</i>");
  });

  it("asks for the code again when the page stayed after all, and that load's failure is thrown", async () => {
    const s = await inPage();
    s.draw();
    s.leave();
    vi.advanceTimersByTime(500);
    s.fail(new TypeError("Failed to fetch dynamically imported module"));
    await arrivedWithoutATimer();
    expect(s.draw()).toBe("<i>waiting</i>");
    expect(s.loads()).toBe(1);

    vi.advanceTimersByTime(1000);
    expect(s.draw()).toBe("<i>waiting</i>");
    expect(s.loads()).toBe(2);
    s.fail(new Error("chunk gone"));
    await arrivedWithoutATimer();
    expect(() => s.draw()).toThrow("chunk gone");
  });

  it("still throws for a load that fails on a page nobody is leaving", async () => {
    const s = await inPage();
    s.draw();
    s.fail(new Error("chunk gone"));
    await arrivedWithoutATimer();
    expect(() => s.draw()).toThrow("chunk gone");
  });

  it("still throws for a load that fails long after a leaving that was called off", async () => {
    const s = await inPage();
    s.draw();
    s.leave();
    vi.advanceTimersByTime(5000);
    s.fail(new Error("chunk gone"));
    await arrivedWithoutATimer();
    expect(() => s.draw()).toThrow("chunk gone");
  });
});
