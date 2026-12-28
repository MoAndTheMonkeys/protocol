import { DEFAULT_BRANDING, textOn, type Branding } from "@protocol/domain";

export function applyBranding(b: Branding | null | undefined) {
  const brand = b ?? DEFAULT_BRANDING;
  const root = document.documentElement.style;
  root.setProperty("--color-primary", brand.primary);
  root.setProperty("--color-on-primary", textOn(brand.primary));
  root.setProperty("--color-secondary", brand.secondary);
  root.setProperty("--color-on-secondary", textOn(brand.secondary));
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", brand.primary);
}

export const DEFAULT_LOGO = "/icon.svg";
