import { normalizeArabic, oneLine } from "./normalize.ts";
import {
  cleanHall,
  cleanHallMeta,
  MAX_HALL_SEATS,
  MAX_ZONE_SEATS,
  seatAllocator,
  seatLabels,
  type HallError,
  type HallInput,
  type SeatNumbering,
} from "./seating.ts";

export const MAX_TABLES_PER_HALL = 200;
export const DEFAULT_TABLE_WORD = "طاولة";
const WORDS_EN: ReadonlyMap<string, string> = new Map([
  ["طاولة", "Table"],
  ["مجموعة", "Group"],
]);
const MAX_WORD = 30;
const MAX_LABEL = 60;
const MAX_TABLE_NO = 9_999;

const intIn = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null;

export const tableName = (word: string, no: number) => `${word} ${no}`;

export const zoneNameKey = (name: string) => normalizeArabic(name);
const sameName = (a: string, b: string) => zoneNameKey(a) === zoneNameKey(b);

export const tableNumbering = (seats: number, numbered: boolean): SeatNumbering | null =>
  numbered ? { prefix: "", from: 1, to: seats } : null;

export type TableLite = { id: string; no: number; name: string; seats: number };

export type TableSeed = { no: number; name: string; seats: number; numbering: SeatNumbering | null };

export type TablesError =
  | "word_required"
  | "word_en_invalid"
  | "count_invalid"
  | "seats_invalid"
  | "first_invalid"
  | "too_many_tables"
  | "hall_too_big"
  | "name_taken";

export function cleanTableWord(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const w = oneLine(v, MAX_WORD);
  return w && zoneNameKey(w) ? w : null;
}

export const englishWordFor = (word: string): string | null => WORDS_EN.get(word) ?? null;

export function cleanTableWordEn(v: unknown): { ok: true; word: string | null } | { ok: false } {
  if (v === null) return { ok: true, word: null };
  if (typeof v !== "string") return { ok: false };
  const w = oneLine(v, MAX_WORD);
  return { ok: true, word: w || null };
}

export function zoneNameEn(
  zone: { name: string; nameEn: string | null; tableNo: number | null },
  hall: { tableWord: string | null; tableWordEn: string | null } | null | undefined,
): string {
  if (zone.nameEn) return zone.nameEn;
  if (zone.tableNo !== null && hall?.tableWord && hall.tableWordEn && zone.name === tableName(hall.tableWord, zone.tableNo))
    return tableName(hall.tableWordEn, zone.tableNo);
  return zone.name;
}

const HEBREW_ARABIC_SYRIAC_THAANA_NKO_AND_PRESENTATION_FORMS = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
export const firstStrongIsolate = (text: string) => `\u2068${text}\u2069`;

export const isolateRtl = (text: string): string =>
  HEBREW_ARABIC_SYRIAC_THAANA_NKO_AND_PRESENTATION_FORMS.test(text) ? firstStrongIsolate(text) : text;

export function cleanTableLabel(v: unknown): { ok: true; label: string | null } | { ok: false } {
  if (v === null || v === undefined) return { ok: true, label: null };
  if (typeof v !== "string") return { ok: false };
  const l = oneLine(v, MAX_LABEL);
  return { ok: true, label: l || null };
}

export function planTables(
  setup: { word: string; count: unknown; seats: unknown; firstNo: unknown; numbered: unknown },
  existing: readonly TableLite[],
): { ok: true; tables: TableSeed[] } | { ok: false; error: TablesError } {
  const count = intIn(setup.count, 1, MAX_TABLES_PER_HALL);
  if (count === null) return { ok: false, error: "count_invalid" };
  if (existing.length + count > MAX_TABLES_PER_HALL) return { ok: false, error: "too_many_tables" };
  const seats = intIn(setup.seats, 1, MAX_ZONE_SEATS);
  if (seats === null) return { ok: false, error: "seats_invalid" };
  const firstNo = intIn(setup.firstNo, 1, MAX_TABLE_NO);
  if (firstNo === null || firstNo + count - 1 > MAX_TABLE_NO) return { ok: false, error: "first_invalid" };
  const held = existing.reduce((n, t) => n + t.seats, 0);
  if (held + count * seats > MAX_HALL_SEATS) return { ok: false, error: "hall_too_big" };
  const numbered = setup.numbered === true;
  const takenNos = new Set(existing.map((t) => t.no));
  const takenNames = new Set(existing.map((t) => zoneNameKey(t.name)));
  const tables: TableSeed[] = [];
  for (let no = firstNo; tables.length < count; no++) {
    if (no > MAX_TABLE_NO) return { ok: false, error: "first_invalid" };
    if (takenNos.has(no)) return { ok: false, error: "first_invalid" };
    const name = tableName(setup.word, no);
    if (!takenNames.has(zoneNameKey(name))) tables.push({ no, name, seats, numbering: tableNumbering(seats, numbered) });
  }
  return { ok: true, tables };
}

export const nextTableNo = (existing: readonly { no: number }[], last: number | null = null) =>
  Math.max(last ?? 0, ...existing.map((t) => t.no)) + 1;

export type HallSetup = { hall: HallInput; tableWord: string | null; tableWordEn: string | null; tables: TableSeed[] };

export function cleanHallSetup(
  input: unknown,
  others: readonly string[],
): { ok: true; setup: HallSetup } | { ok: false; error: HallError | TablesError } {
  const r = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (r.tables === undefined || r.tables === null) {
    const h = cleanHall(r, others);
    return h.ok ? { ok: true, setup: { hall: h.hall, tableWord: null, tableWordEn: null, tables: [] } } : h;
  }
  const tr = (typeof r.tables === "object" && !Array.isArray(r.tables) ? r.tables : {}) as Record<string, unknown>;
  const word = cleanTableWord(tr.word === undefined ? DEFAULT_TABLE_WORD : tr.word);
  if (!word) return { ok: false, error: "word_required" };
  const wordEn = tr.wordEn === undefined ? { ok: true as const, word: englishWordFor(word) } : cleanTableWordEn(tr.wordEn);
  if (!wordEn.ok) return { ok: false, error: "word_en_invalid" };
  const plan = planTables({ word, count: tr.count, seats: tr.seats, firstNo: tr.firstNo ?? 1, numbered: tr.numbered }, []);
  if (!plan.ok) return plan;
  const h = cleanHallMeta(r, others);
  if (!h.ok) return h;
  return {
    ok: true,
    setup: {
      hall: { ...h.hall, seats: plan.tables.reduce((n, t) => n + t.seats, 0) },
      tableWord: word,
      tableWordEn: wordEn.word,
      tables: plan.tables,
    },
  };
}

export type TableRangeChange = { label?: string | null; typeId?: string | null; seats?: number };
export type TableRangeError = "range_invalid" | "range_empty" | "change_required" | "label_invalid" | "seats_invalid" | "type_invalid";

export function cleanTableRange(
  input: unknown,
  tables: readonly TableLite[],
): { ok: true; ids: string[]; change: TableRangeChange } | { ok: false; error: TableRangeError } {
  const r = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const from = intIn(r.from, 1, MAX_TABLE_NO);
  const to = intIn(r.to, 1, MAX_TABLE_NO);
  if (from === null || to === null || to < from) return { ok: false, error: "range_invalid" };
  const ids = tables
    .filter((t) => t.no >= from && t.no <= to)
    .sort((a, b) => a.no - b.no)
    .map((t) => t.id);
  if (!ids.length) return { ok: false, error: "range_empty" };
  const change: TableRangeChange = {};
  if ("label" in r) {
    const l = cleanTableLabel(r.label);
    if (!l.ok) return { ok: false, error: "label_invalid" };
    change.label = l.label;
  }
  if ("typeId" in r) {
    if (r.typeId !== null && (typeof r.typeId !== "string" || !r.typeId || r.typeId.length > 80))
      return { ok: false, error: "type_invalid" };
    change.typeId = r.typeId as string | null;
  }
  if ("seats" in r) {
    const seats = intIn(r.seats, 1, MAX_ZONE_SEATS);
    if (seats === null) return { ok: false, error: "seats_invalid" };
    change.seats = seats;
  }
  if (!Object.keys(change).length) return { ok: false, error: "change_required" };
  return { ok: true, ids, change };
}

export function renameForWord(
  tables: readonly TableLite[],
  oldWord: string,
  newWord: string,
): { ok: true; renames: { id: string; name: string }[] } | { ok: false; error: "name_taken"; taken: { no: number; name: string } } {
  const renames = tables.filter((t) => t.name === tableName(oldWord, t.no)).map((t) => ({ id: t.id, name: tableName(newWord, t.no) }));
  const kept = tables.filter((t) => !renames.some((x) => x.id === t.id));
  for (const r of renames) {
    const holder = kept.find((t) => sameName(t.name, r.name));
    if (holder) return { ok: false, error: "name_taken", taken: { no: holder.no, name: holder.name } };
  }
  return { ok: true, renames };
}

export function checkSeatChange(
  before: { seats: number },
  next: { seats: number; numbering: SeatNumbering | null },
  placed: readonly { sessionKey: string; seats: number; seatNos: readonly string[] }[],
  confirm: boolean,
):
  | { ok: true }
  | { ok: false; error: "numbering_in_use"; guests: number }
  | { ok: false; error: "seats_below_held"; held: number; guests: number } {
  const labels = new Set(seatLabels(next.numbering, next.seats));
  const orphaned = placed.filter((p) => p.seatNos.some((l) => !labels.has(l))).length;
  if (orphaned) return { ok: false, error: "numbering_in_use", guests: orphaned };
  const bySession = new Map<string, { held: number; guests: number }>();
  for (const p of placed) {
    const x = bySession.get(p.sessionKey) ?? { held: 0, guests: 0 };
    bySession.set(p.sessionKey, { held: x.held + p.seats, guests: x.guests + 1 });
  }
  const fullest = [...bySession.values()].reduce((a, b) => (b.held > a.held ? b : a), { held: 0, guests: 0 });
  if (next.seats < fullest.held && next.seats < before.seats && !confirm) return { ok: false, error: "seats_below_held", ...fullest };
  return { ok: true };
}

export type MoveHeld = { sessionKey: string; seats: number; seatNos: readonly string[] };

export type MoveOver = { sessionKey: string; free: number; need: number };

const sameOver = (a: readonly MoveOver[], b: readonly MoveOver[]) =>
  a.length === b.length && a.every((x) => b.some((y) => y.sessionKey === x.sessionKey && y.free === x.free && y.need === x.need));

export function planMove(args: {
  target: { seats: number; numbering: SeatNumbering | null };
  moving: readonly { id: string; sessionKey: string; seats: number }[];
  there: readonly MoveHeld[];
  confirmed: readonly MoveOver[] | null;
}):
  | { ok: true; seatNos: Record<string, string[]>; limits: Record<string, number> }
  | { ok: false; error: "over_capacity"; sessions: MoveOver[] } {
  const { target, moving, there } = args;
  const bySession = new Map<string, { moving: (typeof moving)[number][]; there: MoveHeld[] }>();
  for (const m of moving) {
    const s = bySession.get(m.sessionKey) ?? { moving: [], there: [] };
    s.moving.push(m);
    bySession.set(m.sessionKey, s);
  }
  for (const x of there) bySession.get(x.sessionKey)?.there.push(x);
  const limits: Record<string, number> = {};
  const over: MoveOver[] = [];
  for (const [key, s] of bySession) {
    const held = s.there.reduce((n, x) => n + x.seats, 0);
    const need = s.moving.reduce((n, m) => n + m.seats, 0);
    limits[key] = Math.max(target.seats, held + need);
    if (held + need > target.seats) over.push({ sessionKey: key, free: target.seats - held, need });
  }
  if (over.length && !(args.confirmed && sameOver(over, args.confirmed))) return { ok: false, error: "over_capacity", sessions: over };
  const labels = seatLabels(target.numbering, target.seats);
  const seatNos: Record<string, string[]> = {};
  for (const s of bySession.values()) {
    const seats = seatAllocator(
      labels,
      s.there.flatMap((x) => x.seatNos),
      target.numbering,
    );
    for (const m of s.moving) seatNos[m.id] = target.numbering ? seats.take(m.seats) : [];
  }
  return { ok: true, seatNos, limits };
}
