import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { letGoOfTappedSummary } from "../src/lib/tappedSummary.ts";

class FakeElement {
  blur = vi.fn();
  summary: FakeElement | null = null;
  closest() {
    return this.summary;
  }
}
const word = () => {
  const el = new FakeElement();
  el.summary = new FakeElement();
  return el;
};
const click = (el: FakeElement, detail: number) => letGoOfTappedSummary({ detail, target: el as unknown as Element });

beforeEach(() => vi.stubGlobal("Element", FakeElement));
afterEach(() => vi.unstubAllGlobals());

test("a tapped fold-out heading lets go of the focus, so leaving the screen never removes a focused one", () => {
  const el = word();
  click(el, 1);
  expect(el.summary!.blur).toHaveBeenCalledOnce();
});

test("a heading opened from the keyboard keeps the focus", () => {
  const el = word();
  click(el, 0);
  expect(el.summary!.blur).not.toHaveBeenCalled();
});

test("a tap anywhere else changes nothing", () => {
  expect(() => click(new FakeElement(), 1)).not.toThrow();
});
