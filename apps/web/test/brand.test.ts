import { afterEach, describe, expect, it, vi } from "vitest";
import { contrastRatio, DEFAULT_BRANDING, textOn } from "@protocol/domain";
import { applyBranding } from "../src/lib/brand.ts";

function page() {
  const style = new Map<string, string>();
  const dataset: Record<string, string> = {};
  const root = {
    dataset,
    style: { setProperty: (k: string, v: string) => style.set(k, v), removeProperty: (k: string) => style.delete(k) },
  };
  vi.stubGlobal("document", { documentElement: root, querySelector: () => null });
  return { style, dataset };
}
afterEach(() => vi.unstubAllGlobals());

describe("whose colours a screen wears", () => {
  it("Protocol's own look until an organisation picks its colours, and again after it leaves them", () => {
    const { style, dataset } = page();
    applyBranding(null);
    expect(dataset.look).toBe("protocol");
    expect(style.size).toBe(0);
    applyBranding({ ...DEFAULT_BRANDING, primary: "#1E3055", secondary: "#C8963A" });
    expect(dataset.look).toBe("own");
    expect(style.get("--color-primary")).toBe("#1E3055");
    expect(style.get("--color-secondary")).toBe("#C8963A");
    applyBranding(DEFAULT_BRANDING);
    expect(dataset.look).toBe("protocol");
    expect(style.size).toBe(0);
  });
  it("one changed colour is already the organisation's own look", () => {
    const { dataset } = page();
    applyBranding({ ...DEFAULT_BRANDING, secondary: "#E0B04A" });
    expect(dataset.look).toBe("own");
  });
  it("words on Protocol's own colours stand out from them", () => {
    for (const c of [DEFAULT_BRANDING.primary, DEFAULT_BRANDING.secondary]) expect(contrastRatio(c, textOn(c))).toBeGreaterThanOrEqual(4.5);
  });
});
