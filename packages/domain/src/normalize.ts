const HARAKAT_DAGGER_ALEF_TATWEEL = /[\u064B-\u0652\u0670\u0640]/g;
const JOINERS_AND_DIRECTION_MARKS = /[\u200C-\u200F\u202A-\u202E]/g;
const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export function latinDigits(s: string): string {
  return s.replace(/[٠-٩۰-۹]/g, (d) => {
    const a = ARABIC_INDIC.indexOf(d);
    return String(a >= 0 ? a : PERSIAN_DIGITS.indexOf(d));
  });
}

export const leftToRightIsolate = (text: string) => `\u2066${text}\u2069`;

export const collapseSpaces = (v: unknown) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim();

export const oneLine = (v: unknown, max: number) => collapseSpaces(v).slice(0, max);

export function normalizeArabic(input: string): string {
  return latinDigits(input)
    .normalize("NFKC")
    .replace(HARAKAT_DAGGER_ALEF_TATWEEL, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(JOINERS_AND_DIRECTION_MARKS, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const NAME_KEY_TITLE_WORDS = new Set([
  "صاحب",
  "صاحبه",
  "السمو",
  "الملكي",
  "سمو",
  "معالي",
  "سعاده",
  "سماحه",
  "فضيله",
  "الشيخ",
  "الشيخه",
  "الامير",
  "الاميره",
  "الدكتور",
  "الدكتوره",
  "د",
  "دكتور",
  "المهندس",
  "المهندسه",
  "م",
  "مهندس",
  "الاستاذ",
  "الاستاذه",
  "ا",
  "استاذ",
  "الفريق",
  "اول",
  "اللواء",
  "العميد",
  "العقيد",
  "المقدم",
  "النقيب",
  "السيد",
  "السيده",
  "dr",
  "eng",
  "mr",
  "mrs",
  "ms",
]);

export const GUEST_NAME_LIMIT = 200;
export const GUEST_SEATS_LIMIT = 500;
export const GUEST_STARS_LIMIT = 5;
export const GUEST_TEXT_LIMITS = { short: 200, notes: 2000, typedPhone: 40 } as const;
export const NAME_PUNCTUATION = /[.,،؛:;/\\()[\]"'«»\-_]+/g;
const SAUDI_COUNTRY_CODE = "966";

export function nameKey(name: string): string {
  const base = normalizeArabic(name)
    .replace(NAME_PUNCTUATION, " ")
    .replace(/(^|\s)ابن(?=\s|$)/g, "$1بن")
    .replace(/(^|\s)عبد\s+/g, "$1عبد")
    .replace(/(^|\s)ابو\s+/g, "$1ابو")
    .replace(/\s+/g, " ")
    .trim();
  return base
    .split(" ")
    .filter((w) => w && !NAME_KEY_TITLE_WORDS.has(w))
    .join(" ");
}

export function normalizePhone(input: string | null | undefined): string {
  if (!input) return "";
  const raw = latinDigits(String(input)).trim();
  const plus = raw.startsWith("+") || raw.startsWith("00");
  let d = raw.replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2);
  if (!d) return "";
  if (d.startsWith(SAUDI_COUNTRY_CODE)) {
    const local = d.slice(SAUDI_COUNTRY_CODE.length);
    d = local.startsWith("0") ? local : "0" + local;
  } else if (plus) return "+" + d;
  if (d.length === 9 && d.startsWith("5")) d = "0" + d;
  return d;
}

export function isValidPhone(canonical: string): boolean {
  if (!canonical) return false;
  if (canonical.startsWith("+")) return canonical.length >= 9 && canonical.length <= 16;
  return /^05\d{8}$/.test(canonical) || /^01\d{7,8}$/.test(canonical);
}

export function parseCount(input: unknown): number | null {
  if (input === null || input === undefined || input === "") return null;
  if (typeof input === "number") return Number.isFinite(input) ? Math.round(input) : null;
  const m = latinDigits(String(input)).match(/\d+/);
  if (m) return Number(m[0]);
  const words: Record<string, number> = {
    مقعدان: 2,
    مقعدين: 2,
    شخصان: 2,
    شخصين: 2,
    اثنان: 2,
    اثنين: 2,
    ثلاث: 3,
    اربع: 4,
    خمس: 5,
    ست: 6,
    سبع: 7,
    ثمان: 8,
    تسع: 9,
    عشر: 10,
    واحد: 1,
    مقعد: 1,
    شخص: 1,
  };
  const w = normalizeArabic(String(input)).replace(/ه$/, "");
  const longestFirst = Object.entries(words).sort((a, b) => b[0].length - a[0].length);
  for (const [k, v] of longestFirst) if (w.includes(normalizeArabic(k))) return v;
  return null;
}
