import { latinDigits, normalizeArabic, oneLine } from "./normalize.ts";

export const DETAIL_KINDS = ["text", "choice", "number", "yesno", "date"] as const;
export type DetailKind = (typeof DETAIL_KINDS)[number];

export type DetailShow = { list: boolean; filter: boolean; import: boolean; report: boolean };

export type DetailDef = {
  id: string;
  key: string;
  labelAr: string;
  labelEn: string | null;
  kind: DetailKind;
  choices: string[];
  required: boolean;
  show: DetailShow;
  sort: number;
  archived: boolean;
};

export type DetailValue = string | number | boolean;
export type DetailValues = Record<string, DetailValue>;
export type DetailPatch = Record<string, DetailValue | null>;

export type DetailTemplate = Omit<DetailDef, "id" | "sort" | "archived">;

export const MAX_DETAILS_PER_ORG = 60;
const MAX_TEXT = 500;
export const MAX_DETAIL_LABEL = 80;
const MAX_CHOICES = 50;
const MAX_ABS_NUMBER = 1e12;
const EXCEL_DAY_ZERO_MS = Date.UTC(1899, 11, 30);
const EXCEL_PLAUSIBLE_DAYS = { min: 20000, max: 80000 };
const DAY_MS = 86_400_000;

export function isDetailKind(v: unknown): v is DetailKind {
  return typeof v === "string" && (DETAIL_KINDS as readonly string[]).includes(v);
}

export const DEFAULT_SHOW: DetailShow = { list: false, filter: false, import: true, report: false };

const tpl = (
  key: string,
  labelAr: string,
  labelEn: string,
  kind: DetailKind,
  choices: string[],
  show: Partial<DetailShow> = {},
): DetailTemplate => ({
  key,
  labelAr,
  labelEn,
  kind,
  choices,
  required: false,
  show: { ...DEFAULT_SHOW, ...show },
});

export const DETAIL_CATALOGUE: DetailTemplate[] = [
  tpl("side", "الطرف", "Side", "choice", ["أهل العريس", "أهل العروس"], { list: true, filter: true }),
  tpl("seating_zone", "منطقة الجلوس", "Seating zone", "choice", ["المنصة", "الصف الأول", "القاعة الرئيسية", "الشرفة"], {
    list: true,
    filter: true,
  }),
  tpl("companions", "أسماء المرافقين", "Companions' names", "text", []),
  tpl("car_plate", "رقم لوحة السيارة", "Car plate", "text", []),
  tpl("media_outlet", "الوسيلة الإعلامية", "Media outlet", "text", [], { list: true }),
  tpl("nominee_category", "فئة الترشيح", "Nominee category", "choice", ["أفضل فيلم", "أفضل ممثل", "أفضل مخرج"], {
    list: true,
    filter: true,
  }),
  tpl("team", "الفريق", "Team", "text", [], { list: true }),
  tpl("reserved_parking", "موقف خاص", "Reserved parking", "yesno", [], { list: true }),
  tpl("arrival_date", "تاريخ الوصول", "Arrival date", "date", []),
];

export const catalogueDetail = (key: string) => DETAIL_CATALOGUE.find((d) => d.key === key) ?? null;

export function slugKey(label: string): string {
  return latinDigits(label)
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}

export function uniqueKey(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const b = base || "detail";
  if (!used.has(b)) return b;
  for (let i = 2; ; i++) if (!used.has(`${b}_${i}`)) return `${b}_${i}`;
}

export function cleanChoices(input: unknown): string[] {
  const list = Array.isArray(input) ? input : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const c = oneLine(raw, MAX_DETAIL_LABEL);
    const n = normalizeArabic(c);
    if (!c || seen.has(n)) continue;
    seen.add(n);
    out.push(c);
    if (out.length >= MAX_CHOICES) break;
  }
  return out;
}

export type DetailInput = Omit<DetailDef, "id" | "sort" | "archived">;

export function cleanDetailDef(
  input: unknown,
  opts: { takenKeys?: Iterable<string>; key?: string | null } = {},
): { ok: true; def: DetailInput } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "detail_not_object" };
  const d = input as Record<string, unknown>;
  const labelAr = oneLine(d.labelAr, MAX_DETAIL_LABEL);
  if (!labelAr) return { ok: false, error: "label_required" };
  const labelEn = oneLine(d.labelEn, MAX_DETAIL_LABEL) || null;
  if (!isDetailKind(d.kind)) return { ok: false, error: "kind_invalid" };
  const kind = d.kind;
  const choices = kind === "choice" ? cleanChoices(d.choices) : [];
  if (kind === "choice" && choices.length === 0) return { ok: false, error: "choices_required" };
  const s = (d.show && typeof d.show === "object" ? d.show : {}) as Record<string, unknown>;
  const flag = (k: keyof DetailShow) => (k in s ? Boolean(s[k]) : DEFAULT_SHOW[k]);
  const show: DetailShow = { list: flag("list"), filter: flag("filter"), import: flag("import"), report: flag("report") };
  let key = opts.key ?? null;
  if (!key) {
    const asked = typeof d.key === "string" ? slugKey(d.key) : "";
    key = uniqueKey(asked || slugKey(labelEn ?? "") || "detail", opts.takenKeys ?? []);
  }
  return { ok: true, def: { key, labelAr, labelEn, kind, choices, required: Boolean(d.required), show } };
}

const YES = ["نعم", "اي", "ايوه", "ايه", "اجل", "صح", "موجود", "yes", "y", "true", "1", "✓", "✔", "x"].map(normalizeArabic);
const NO = ["لا", "كلا", "خطا", "غير موجود", "no", "n", "false", "0", "✗", "✘"].map(normalizeArabic);

function isRealDate(y: number, m: number, d: number): boolean {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return false;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= days;
}
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export function parseDate(raw: unknown, sheet = false): string | null {
  if (typeof raw === "number") {
    if (!sheet || !Number.isFinite(raw) || raw < EXCEL_PLAUSIBLE_DAYS.min || raw > EXCEL_PLAUSIBLE_DAYS.max) return null;
    const t = EXCEL_DAY_ZERO_MS + Math.round(raw) * DAY_MS;
    const d = new Date(t);
    return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = latinDigits(String(raw)).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return isRealDate(y, mo, d) ? iso(y, mo, d) : null;
  }
  if (!sheet) return null;
  m = s.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return isRealDate(y, mo, d) ? iso(y, mo, d) : null;
  }
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) {
    const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return isRealDate(y, mo, d) ? iso(y, mo, d) : null;
  }
  if (/^\d{5}$/.test(s)) return parseDate(Number(s), true);
  return null;
}

export type DetailError = "choice_unknown" | "number_invalid" | "yesno_invalid" | "date_invalid";

export function parseDetailValue(
  def: Pick<DetailDef, "kind" | "choices">,
  raw: unknown,
  sheet = false,
): { ok: true; value: DetailValue | null } | { ok: false; error: DetailError } {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw === "string" && !raw.trim()) return { ok: true, value: null };
  switch (def.kind) {
    case "text": {
      if (typeof raw === "object") return { ok: true, value: null };
      const v = oneLine(raw, MAX_TEXT);
      return { ok: true, value: v || null };
    }
    case "choice": {
      const n = normalizeArabic(String(raw));
      const hit = def.choices.find((c) => normalizeArabic(c) === n);
      return hit ? { ok: true, value: hit } : { ok: false, error: "choice_unknown" };
    }
    case "number": {
      if (typeof raw === "number")
        return Number.isFinite(raw) && Math.abs(raw) < MAX_ABS_NUMBER ? { ok: true, value: raw } : { ok: false, error: "number_invalid" };
      if (typeof raw !== "string") return { ok: false, error: "number_invalid" };
      const s = latinDigits(raw)
        .trim()
        .replace(/[,٬\s]/g, "")
        .replace(/٫/g, ".");
      if (!/^-?\d+(\.\d+)?$/.test(s)) return { ok: false, error: "number_invalid" };
      const n = Number(s);
      return Math.abs(n) < MAX_ABS_NUMBER ? { ok: true, value: n } : { ok: false, error: "number_invalid" };
    }
    case "yesno": {
      if (typeof raw === "boolean") return { ok: true, value: raw };
      if (!sheet) return { ok: false, error: "yesno_invalid" };
      const n = normalizeArabic(String(raw));
      if (YES.includes(n)) return { ok: true, value: true };
      if (NO.includes(n)) return { ok: true, value: false };
      return { ok: false, error: "yesno_invalid" };
    }
    case "date": {
      const d = parseDate(raw, sheet);
      return d ? { ok: true, value: d } : { ok: false, error: "date_invalid" };
    }
  }
}

export function cleanDetailPatch(
  input: unknown,
  defs: DetailDef[],
  opts: { isNew?: boolean } = {},
): { ok: true; patch: DetailPatch } | { ok: false; error: string } {
  if (input === undefined || input === null) input = {};
  if (typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "details_not_object" };
  const byId = new Map(defs.filter((d) => !d.archived).map((d) => [d.id, d]));
  const patch: DetailPatch = {};
  for (const [id, raw] of Object.entries(input as Record<string, unknown>)) {
    const def = byId.get(id);
    if (!def) return { ok: false, error: `detail_unknown:${id}` };
    const res = parseDetailValue(def, raw);
    if (!res.ok) return { ok: false, error: `detail_invalid:${def.key}` };
    if (res.value === null && def.required) return { ok: false, error: `detail_required:${def.key}` };
    patch[id] = res.value;
  }
  if (opts.isNew) {
    for (const def of byId.values()) {
      if (def.required && (patch[def.id] === null || patch[def.id] === undefined))
        return { ok: false, error: `detail_required:${def.key}` };
    }
  }
  return { ok: true, patch };
}

export function mergeDetails(current: DetailValues | null | undefined, patch: DetailPatch): DetailValues {
  const out: DetailValues = { ...(current ?? {}) };
  for (const [id, v] of Object.entries(patch)) {
    if (v === null) delete out[id];
    else out[id] = v;
  }
  return out;
}

export function readDetails(text: string | null | undefined): DetailValues {
  if (!text) return {};
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: DetailValues = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (typeof x === "string" || typeof x === "number" || typeof x === "boolean") out[k] = x;
    }
    return out;
  } catch {
    return {};
  }
}

export function fitsKind(def: Pick<DetailDef, "kind" | "choices">, v: DetailValue): boolean {
  switch (def.kind) {
    case "text":
      return typeof v === "string";
    case "choice":
      return typeof v === "string" && def.choices.includes(v);
    case "number":
      return typeof v === "number";
    case "yesno":
      return typeof v === "boolean";
    case "date":
      return typeof v === "string" && parseDate(v) === v;
  }
}

export function missingRequired(defs: readonly DetailDef[], values: DetailValues | DetailPatch | null | undefined): DetailDef[] {
  return defs.filter(
    (d) => d.required && !d.archived && (values?.[d.id] === null || values?.[d.id] === undefined || values?.[d.id] === ""),
  );
}

export function detailErrorKey(code: string | null | undefined): { kind: "required" | "invalid"; key: string } | null {
  const m = /^detail_(required|invalid):(.+)$/.exec(code ?? "");
  return m ? { kind: m[1] as "required" | "invalid", key: m[2]! } : null;
}

export function detailByLabel<T extends Pick<DetailDef, "labelAr" | "labelEn" | "archived">>(label: string, defs: readonly T[]): T | null {
  const n = normalizeArabic(oneLine(label, MAX_DETAIL_LABEL));
  if (!n) return null;
  return defs.find((d) => !d.archived && [d.labelAr, d.labelEn].some((l) => l && normalizeArabic(l) === n)) ?? null;
}
