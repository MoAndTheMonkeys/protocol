import { isEn } from "./i18n.ts";

const greg = isEn ? "en-GB-u-ca-gregory" : "ar-SA-u-nu-latn-ca-gregory";
const hijri = isEn ? "en-u-ca-islamic-umalqura" : "ar-SA-u-nu-latn-ca-islamic-umalqura";
export const HOUR = isEn ? "2-digit" : "numeric";
const timeFmt = new Intl.DateTimeFormat(greg, { hour: HOUR, minute: "2-digit" });
const dateFmt = new Intl.DateTimeFormat(greg, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const hijriFmt = new Intl.DateTimeFormat(hijri, { day: "numeric", month: "long", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat(greg, { day: "numeric", month: "long", year: "numeric", hour: HOUR, minute: "2-digit" });
export const dayFmt = new Intl.DateTimeFormat(greg, { weekday: "long", day: "numeric", month: "long" });
const shortDateFmt = new Intl.DateTimeFormat(greg, { day: "numeric", month: "long", year: "numeric" });

export const fmtTime = (ms: number) => timeFmt.format(new Date(ms));
export const fmtDateTime = (ms: number) => dateTimeFmt.format(new Date(ms));

export function fmtEventDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso + "T12:00:00");
  if (Number.isNaN(d.getTime())) return iso;
  return `${dateFmt.format(d)} (${hijriFmt.format(d)})`;
}

export function fmtEventDay(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : dayFmt.format(d);
}

export function fmtEventShort(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : shortDateFmt.format(d);
}

export function minutesAgo(ms: number): number {
  return Math.max(0, Math.round((Date.now() - ms) / 60000));
}
