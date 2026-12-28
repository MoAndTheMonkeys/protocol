import { splitHonorific, splitTitleOnly } from "./honorifics.ts";
import {
  GUEST_NAME_LIMIT,
  GUEST_SEATS_LIMIT,
  GUEST_STARS_LIMIT,
  isValidPhone,
  nameKey,
  normalizeArabic,
  normalizePhone,
  parseCount,
} from "./normalize.ts";
import { parseStatus, type Status } from "./status.ts";
import { parseDetailValue, type DetailDef, type DetailValues } from "./details.ts";

export const IMPORT_FIELDS = [
  "name",
  "honorific",
  "position",
  "entity",
  "phone",
  "email",
  "type",
  "status",
  "session",
  "seats",
  "notes",
  "stars",
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export type DetailTarget = `detail:${string}`;
export type MapTarget = ImportField | "ignore" | DetailTarget;
export type Mapping = Record<string, MapTarget>;
const DETAIL_TARGET_PREFIX = "detail:";
export const detailTarget = (id: string): DetailTarget => `${DETAIL_TARGET_PREFIX}${id}`;
export const detailIdOf = (target: string) => (target.startsWith(DETAIL_TARGET_PREFIX) ? target.slice(DETAIL_TARGET_PREFIX.length) : null);

export function heldBy(mapping: Mapping, target: MapTarget, header: string): string | undefined {
  if (target === "ignore") return undefined;
  return Object.keys(mapping).find((h) => h !== header && mapping[h] === target);
}

const HEADER_WORDS: Record<ImportField, string[]> = {
  name: ["الاسم", "اسم الضيف", "الاسم الكامل", "اسم المدعو", "المدعو", "اسم", "name", "full name", "guest name", "guest"],
  honorific: ["اللقب", "الصفة", "اللقب الرسمي", "title", "honorific", "prefix", "salutation"],
  position: ["المنصب", "الوظيفة", "المسمى", "المسمى الوظيفي", "position", "job title", "job"],
  entity: ["الجهة", "جهة العمل", "المؤسسة", "الشركة", "الجهة الحكومية", "organization", "organisation", "entity", "company"],
  phone: ["الجوال", "رقم الجوال", "الهاتف", "رقم الهاتف", "جوال", "موبايل", "التواصل", "phone", "mobile", "tel", "telephone"],
  email: ["البريد", "الايميل", "البريد الالكتروني", "email", "e-mail", "mail"],
  type: ["الفئة", "التصنيف", "النوع", "نوع الضيف", "فئة الضيف", "category", "type", "group"],
  status: ["الحالة", "حالة الدعوة", "التأكيد", "الرد", "status", "rsvp", "response"],
  session: ["الجلسة", "الفترة", "الموعد", "الحفل", "session", "slot"],
  seats: ["المقاعد", "عدد المقاعد", "العدد", "عدد الحضور", "عدد الأشخاص", "seats", "count", "pax", "guests"],
  notes: ["ملاحظات", "ملاحظة", "notes", "remarks", "comments"],
  stars: ["الأهمية", "التقييم", "النجوم", "الأولوية", "importance", "stars", "priority", "rating"],
};

const IGNORE_HEADERS = ["م", "#", "رقم", "الرقم", "تسلسل", "no", "no.", "sn", "serial"];
const FIELD_WORDS = IMPORT_FIELDS.map((f) => [f, HEADER_WORDS[f].map(normalizeArabic)] as const);

export function fixedFieldOf(header: string): ImportField | null {
  const n = normalizeArabic(header);
  return FIELD_WORDS.find(([, words]) => words.includes(n))?.[0] ?? null;
}

export const isHeaderWord = (cell: string) => fixedFieldOf(cell) !== null || IGNORE_HEADERS.includes(normalizeArabic(cell));

export function proposeMapping(headers: string[], details: Pick<DetailDef, "id" | "labelAr" | "labelEn">[] = []): Mapping {
  const mapping: Mapping = {};
  const used = new Set<ImportField>();
  const usedDetails = new Set<string>();
  const norm = headers.map((h) => normalizeArabic(String(h ?? "")));
  const field = (h: string, hit: (words: readonly string[]) => boolean) => {
    const f = FIELD_WORDS.find(([x, words]) => !used.has(x) && hit(words))?.[0];
    if (f) {
      mapping[h] = f;
      used.add(f);
    }
  };
  headers.forEach((h, i) => field(h, (words) => words.includes(norm[i]!)));
  headers.forEach((h, i) => {
    if (mapping[h] || !norm[i]) return;
    const d = details.find((x) => !usedDetails.has(x.id) && [x.labelAr, x.labelEn].some((l) => l && normalizeArabic(l) === norm[i]));
    if (d) {
      mapping[h] = detailTarget(d.id);
      usedDetails.add(d.id);
    }
  });
  headers.forEach((h, i) => {
    if (mapping[h]) return;
    const n = norm[i]!;
    if (n && !IGNORE_HEADERS.includes(n)) field(h, (words) => words.some((w) => w.length > 2 && n.includes(w)));
    mapping[h] ??= "ignore";
  });
  return mapping;
}

export type Named = { id: string; name: string };

export type ImportCandidate = {
  row: number;
  honorific: string;
  name: string;
  nameKey: string;
  position: string;
  entity: string;
  phone: string;
  email: string;
  typeId: string | null;
  status: Status;
  sessionId: string | null;
  seats: number;
  notes: string;
  stars: number;
  details: DetailValues;
  detailMisfits: Record<string, string>;
  problems: ImportProblem[];
  changes: ImportChange[];
};

export type ImportProblem = "missing_name" | "name_too_long" | "seats_out_of_range" | "detail_required";
const IMPORT_CHANGES = [
  "title_split",
  "phone_cleaned",
  "phone_dropped",
  "type_unknown",
  "session_unknown",
  "status_unknown",
  "seats_defaulted",
  "spaces_cleaned",
  "detail_invalid",
] as const;
export type ImportChange = (typeof IMPORT_CHANGES)[number];

const text = (v: unknown) => (v === null || v === undefined ? "" : String(v)).replace(/\s+/g, " ").trim();

export const hasTwoLetters = (name: string) => /\p{L}.*\p{L}/u.test(name);

function matchNamed(value: string, list: Named[]): string | null {
  const v = normalizeArabic(value);
  if (!v) return null;
  const exact = list.find((x) => normalizeArabic(x.name) === v);
  if (exact) return exact.id;
  const part = list.find((x) => {
    const n = normalizeArabic(x.name);
    return n.length > 2 && (v.includes(n) || n.includes(v));
  });
  return part?.id ?? null;
}

function parseStars(v: unknown): number {
  const s = text(v);
  if (!s) return 0;
  const glyphs = (s.match(/[★⭐*]/g) ?? []).length;
  if (glyphs) return Math.min(GUEST_STARS_LIMIT, glyphs);
  const n = parseCount(s);
  return n === null ? 0 : Math.max(0, Math.min(GUEST_STARS_LIMIT, n));
}

export function mapRow(
  cells: Record<string, unknown>,
  mapping: Mapping,
  row: number,
  ctx: { types: Named[]; sessions: Named[]; details?: DetailDef[]; statusWords?: Partial<Record<Status, string>> },
): ImportCandidate {
  const get = (field: ImportField): unknown => {
    const col = Object.keys(mapping).find((h) => mapping[h] === field);
    return col === undefined ? undefined : cells[col];
  };
  const changes: ImportChange[] = [];
  const problems: ImportProblem[] = [];

  const rawName = text(get("name"));
  if (rawName !== String(get("name") ?? "").trim()) changes.push("spaces_cleaned");
  const split = splitHonorific(rawName);
  let honorific = text(get("honorific"));
  if (honorific) {
    const h = splitTitleOnly(honorific).honorific;
    if (h) honorific = h;
  }
  if (split.honorific) {
    changes.push("title_split");
    honorific = honorific && !split.honorific.includes(honorific) ? `${honorific} ${split.honorific}` : split.honorific;
  }
  const name = split.name;
  if (!hasTwoLetters(name)) problems.push("missing_name");

  const rawPhone = text(get("phone"));
  let phone = normalizePhone(rawPhone);
  if (rawPhone && phone !== rawPhone) changes.push("phone_cleaned");
  if (rawPhone && !isValidPhone(phone)) {
    changes.push("phone_dropped");
    phone = "";
  }

  const typeText = text(get("type"));
  const typeId = matchNamed(typeText, ctx.types);
  if (typeText && !typeId) changes.push("type_unknown");

  const sessionText = text(get("session"));
  const sessionId = matchNamed(sessionText, ctx.sessions);
  if (sessionText && !sessionId) changes.push("session_unknown");

  const statusText = text(get("status"));
  const parsed = parseStatus(statusText, ctx.statusWords);
  if (statusText && !parsed) changes.push("status_unknown");

  let seats = parseCount(get("seats"));
  if (seats === null || seats === 0) {
    if (text(get("seats"))) changes.push("seats_defaulted");
    seats = 1;
  }
  if (seats < 1 || seats > GUEST_SEATS_LIMIT) problems.push("seats_out_of_range");

  const details: DetailValues = {};
  const detailMisfits: Record<string, string> = {};
  for (const def of ctx.details ?? []) {
    if (def.archived) continue;
    const col = Object.keys(mapping).find((h) => mapping[h] === detailTarget(def.id));
    const raw = col === undefined ? undefined : cells[col];
    const res = parseDetailValue(def, typeof raw === "string" ? raw.trim() : raw, true);
    if (res.ok && res.value !== null) details[def.id] = res.value;
    else if (!res.ok) {
      detailMisfits[def.id] = text(raw);
      if (!changes.includes("detail_invalid")) changes.push("detail_invalid");
    }
    if (def.required && details[def.id] === undefined && !problems.includes("detail_required")) problems.push("detail_required");
  }

  return {
    row,
    honorific,
    name,
    nameKey: nameKey(name),
    position: text(get("position")),
    entity: text(get("entity")),
    phone,
    email: text(get("email")).toLowerCase(),
    typeId,
    status: parsed ?? "not_called",
    sessionId,
    seats,
    notes: text(get("notes")),
    stars: parseStars(get("stars")),
    details,
    detailMisfits,
    problems,
    changes,
  };
}

export type ExistingGuest = { id: string; nameKey: string; phone: string | null };
export const ROW_KINDS = ["new", "duplicate", "invalid"] as const;
export type RowKind = (typeof ROW_KINDS)[number];
export type DupField = "name" | "phone";
const DUP_FIELDS: readonly DupField[] = ["name", "phone"];
export type DupMatch = { by: DupField[]; guestId: string } | { by: DupField[]; row: number };
export type ClassifiedRow = ImportCandidate & {
  kind: RowKind;
  dupes: DupMatch[];
  duplicateBy: DupField[];
};

type Who = { nameKey: string; phone: string | null };
const valueOf = (w: Who, f: DupField) => (f === "name" ? w.nameKey : w.phone) || "";

export function sharedFields(a: Who, b: Who): DupField[] {
  return DUP_FIELDS.filter((f) => valueOf(a, f) && valueOf(a, f) === valueOf(b, f));
}

export function samePerson(a: Who, b: Who): boolean {
  return sharedFields(a, b).length > 0;
}

class People<T extends Who> {
  private by = new Map<string, T>();
  add(p: T) {
    const name = valueOf(p, "name");
    const phone = valueOf(p, "phone");
    for (const k of [name && `n:${name}`, phone && `p:${phone}`, name && phone && `b:${name}|${phone}`])
      if (k && !this.by.has(k)) this.by.set(k, p);
  }
  matches(c: Who): { hit: T; by: DupField[] }[] {
    const name = valueOf(c, "name");
    const phone = valueOf(c, "phone");
    const both = name && phone ? this.by.get(`b:${name}|${phone}`) : undefined;
    if (both) return [{ hit: both, by: ["name", "phone"] }];
    const out: { hit: T; by: DupField[] }[] = [];
    for (const [f, k] of [
      ["name", name && `n:${name}`],
      ["phone", phone && `p:${phone}`],
    ] as const) {
      const hit = k ? this.by.get(k) : undefined;
      if (!hit) continue;
      const same = out.find((o) => o.hit === hit);
      if (same) same.by.push(f);
      else out.push({ hit, by: [f] });
    }
    return out;
  }
}

export function classifyRows(candidates: ImportCandidate[], existing: ExistingGuest[]): ClassifiedRow[] {
  const inList = new People<ExistingGuest>();
  for (const g of existing) inList.add(g);
  const earlier = new People<ImportCandidate>();
  return candidates.map((c) => {
    const problems: ImportProblem[] = c.name.length > GUEST_NAME_LIMIT ? [...c.problems, "name_too_long"] : c.problems;
    if (problems.length) return { ...c, problems, kind: "invalid", dupes: [], duplicateBy: [] };
    const listed = inList.matches(c);
    const taken = new Set(listed.flatMap((m) => m.by));
    const inFile = earlier
      .matches(c)
      .map((m) => ({ by: m.by.filter((f) => !taken.has(f)), row: m.hit.row }))
      .filter((m) => m.by.length);
    const repeatsListedGuest = listed.length > 0;
    if (!repeatsListedGuest) earlier.add(c);
    const dupes: DupMatch[] = [...listed.map((m) => ({ by: m.by, guestId: m.hit.id })), ...inFile];
    const duplicateBy = DUP_FIELDS.filter((f) => dupes.some((d) => d.by.includes(f)));
    return { ...c, kind: dupes.length ? "duplicate" : "new", dupes, duplicateBy };
  });
}

export function summarize(rows: ClassifiedRow[]) {
  const changes: Partial<Record<ImportChange, number>> = {};
  for (const r of rows) for (const ch of r.changes) changes[ch] = (changes[ch] ?? 0) + 1;
  return {
    read: rows.length,
    new: rows.filter((r) => r.kind === "new").length,
    duplicate: rows.filter((r) => r.kind === "duplicate").length,
    invalid: rows.filter((r) => r.kind === "invalid").length,
    changes,
  };
}

const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1_000_000 ? v : 0);

export function cleanImportSummary(input: unknown) {
  const src = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const changes: Partial<Record<ImportChange, number>> = {};
  const given = (src.changes && typeof src.changes === "object" ? src.changes : {}) as Record<string, unknown>;
  for (const k of IMPORT_CHANGES) if (count(given[k])) changes[k] = count(given[k]);
  const ai = src.ai && typeof src.ai === "object" ? (src.ai as Record<string, unknown>) : null;
  return {
    read: count(src.read),
    new: count(src.new),
    duplicate: count(src.duplicate),
    invalid: count(src.invalid),
    changes,
    ...(ai
      ? {
          ai: {
            layout: ai.layout === "ai" ? "ai" : "rules",
            tidied: count(ai.tidied),
            suggested: count(ai.suggested),
            accepted: count(ai.accepted),
            costUsd:
              typeof ai.costUsd === "number" && Number.isFinite(ai.costUsd) && ai.costUsd >= 0 ? Math.round(ai.costUsd * 10000) / 10000 : 0,
          },
        }
      : {}),
  };
}

export type DetailRecord = { on: string[]; used: string[] };

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function readDetailRecord(summary: string | null | undefined): DetailRecord {
  try {
    const details = (JSON.parse(summary ?? "{}") as { details?: { on?: unknown; used?: unknown } }).details;
    return { on: ids(details?.on), used: ids(details?.used) };
  } catch {
    return { on: [], used: [] };
  }
}
