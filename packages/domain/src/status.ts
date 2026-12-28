import { normalizeArabic } from "./normalize.ts";

export const STATUSES = ["not_called", "no_answer", "confirmed", "declined", "tentative"] as const;
export type Status = (typeof STATUSES)[number];

export const PENDING_STATUSES: readonly Status[] = ["not_called", "no_answer", "tentative"];

const longEnoughToFindInside = (word: string) => word.length > 3;

export function isStatus(value: unknown): value is Status {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value);
}

const SHEET_STATUS_WORDS: [Status, string[]][] = [
  ["confirmed", ["مؤكد", "مؤكدة", "تم التأكيد", "تاكيد", "سيحضر", "حاضر", "نعم", "confirmed", "yes", "attending"]],
  ["declined", ["يعتذر", "اعتذر", "معتذر", "اعتذار", "لن يحضر", "لا", "declined", "no", "regrets"]],
  ["no_answer", ["لم يتم الرد", "لم يرد", "لا يرد", "مغلق", "no answer", "no reply"]],
  ["tentative", ["مبدئي", "مبدئيا", "ربما", "tentative", "maybe"]],
  ["not_called", ["لم يتم الاتصال", "لم يتصل", "لم يتم التواصل", "لم يتواصل", "جديد", "not called", "new"]],
];

export const STANDARD_STATUS_WORDS = Object.fromEntries(SHEET_STATUS_WORDS.map(([s, w]) => [s, w[0]!])) as Record<Status, string>;

export const STANDARD_STATUS_WORDS_EN: Record<Status, string> = {
  not_called: "Not called",
  no_answer: "No answer",
  confirmed: "Confirmed",
  declined: "Declined",
  tentative: "Tentative",
};

export function parseStatus(input: unknown, own: Partial<Record<Status, string>> = {}): Status | null {
  if (input === null || input === undefined) return null;
  const s = normalizeArabic(String(input));
  if (!s) return null;
  for (const status of STATUSES) {
    const w = own[status];
    if (w && normalizeArabic(w) === s) return status;
  }
  for (const [status, words] of SHEET_STATUS_WORDS) {
    if (words.some((w) => normalizeArabic(w) === s)) return status;
  }
  for (const [status, words] of SHEET_STATUS_WORDS) {
    if (words.some((w) => longEnoughToFindInside(w) && s.includes(normalizeArabic(w)))) return status;
  }
  return null;
}
