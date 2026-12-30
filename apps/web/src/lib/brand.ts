import { DEFAULT_BRANDING, textOn, type Branding } from "@protocol/domain";

const BRAND_TOKENS = ["--color-primary", "--color-on-primary", "--color-secondary", "--color-on-secondary"];

const isHouseLook = (b: Branding) =>
  b.primary.toUpperCase() === DEFAULT_BRANDING.primary && b.secondary.toUpperCase() === DEFAULT_BRANDING.secondary;

export function applyBranding(b: Branding | null | undefined) {
  const brand = b ?? DEFAULT_BRANDING;
  const { style: root, dataset } = document.documentElement;
  const house = isHouseLook(brand);
  dataset.look = house ? "protocol" : "own";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", brand.primary);
  if (house) return BRAND_TOKENS.forEach((token) => root.removeProperty(token));
  root.setProperty("--color-primary", brand.primary);
  root.setProperty("--color-on-primary", textOn(brand.primary));
  root.setProperty("--color-secondary", brand.secondary);
  root.setProperty("--color-on-secondary", textOn(brand.secondary));
}

export const DEFAULT_LOGO = "/icon.svg";
