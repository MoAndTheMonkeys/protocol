import { categoryName } from "@protocol/domain";

export type Lang = "ar" | "en";
const LANG_KEY = "protocol:lang";

function readLang(): Lang {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(LANG_KEY) === "en" ? "en" : "ar";
  } catch {
    return "ar";
  }
}

export const lang: Lang = readLang();
export const isEn = lang === "en";
export const dir: "rtl" | "ltr" = isEn ? "ltr" : "rtl";

export const locale = isEn ? "en-GB" : "ar-SA-u-nu-latn";

export function pick(ar: string, en?: string | null): string {
  return isEn && en && en.trim() ? en : ar;
}

export const listSep = isEn ? ", " : "، ";

export function applyLang(): void {
  const root = document.documentElement;
  root.lang = lang;
  root.dir = dir;
}

export function setLang(next: Lang): void {
  try {
    localStorage.setItem(LANG_KEY, next);
  } catch {}
  window.location.reload();
}

export const evName = (e: { nameAr: string; nameEn?: string | null } | null | undefined): string => (e ? pick(e.nameAr, e.nameEn) : "");

export const typeName = (c: { name: string; nameEn?: string | null }): string => categoryName(c, isEn);
