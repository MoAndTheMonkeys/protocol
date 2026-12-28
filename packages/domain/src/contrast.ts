export const INK = "#0E1930";
export const WHITE = "#FFFFFF";

const WCAG_AA_TEXT_RATIO = 4.5;
const WCAG_AA_LARGE_TEXT_RATIO = 3;

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

export function textOn(bg: string): string {
  return contrastRatio(bg, WHITE) >= contrastRatio(bg, INK) ? WHITE : INK;
}

export type BrandCheck = { ok: boolean; problems: ("primary_low_contrast" | "primary_on_page_low" | "secondary_low_contrast")[] };

export function checkBrand(primary: string, secondary: string): BrandCheck {
  const problems: BrandCheck["problems"] = [];
  if (contrastRatio(primary, textOn(primary)) < WCAG_AA_TEXT_RATIO) problems.push("primary_low_contrast");
  if (contrastRatio(primary, WHITE) < WCAG_AA_LARGE_TEXT_RATIO) problems.push("primary_on_page_low");
  if (contrastRatio(secondary, textOn(secondary)) < WCAG_AA_TEXT_RATIO) problems.push("secondary_low_contrast");
  return { ok: problems.length === 0, problems };
}
