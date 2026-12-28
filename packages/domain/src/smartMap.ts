import { detailTarget, fixedFieldOf, IMPORT_FIELDS, isHeaderWord, type ImportField, type Mapping, type MapTarget } from "./importMap.ts";
import { collapseSpaces as cellText, latinDigits } from "./normalize.ts";
import { maskedCtx, type SmartCtx, masked } from "./smartModel.ts";

export const MAP_SAMPLE_ROWS = 5;
const MAX_COLUMNS = 40;
const MIN_HEADER_CELLS = 3;
const HEADER_WORDS_IN_A_HEADER = 2;
const MAX_SECTION_TITLES_IN_SAMPLE = 3;
const MOST_ROWS_WITH_REPEATED_HEADERS = 10;

const FIELD_HELP: Record<ImportField, string> = {
  name: "the guest's name (may include titles)",
  honorific: "title before the name, such as معالي, سعادة, الدكتور, Dr.",
  position: "job title or position",
  entity: "organisation, ministry, company or body",
  phone: "mobile or phone number",
  email: "email address",
  type: "guest category or group",
  status: "invitation answer such as confirmed or declined",
  session: "session, showtime or slot",
  seats: "number of seats or people",
  notes: "notes or remarks",
  stars: "importance or priority",
};

export function mapTargets(ctx: SmartCtx): MapTarget[] {
  return ["ignore", ...IMPORT_FIELDS, ...ctx.details.map((d) => detailTarget(d.id))];
}

export type Grid = unknown[][];
export type SampleRow = { r: number; cells: string[] };

const filled = (row: unknown[] | undefined) => (row ?? []).filter((c) => cellText(c)).length;

const namesColumns = (row: unknown[] | undefined) =>
  (row ?? []).filter((c) => isHeaderWord(cellText(c))).length >= HEADER_WORDS_IN_A_HEADER;

const holdsOnlyColumnNames = (cells: readonly unknown[]) => cells.map(cellText).every((c) => !c || isHeaderWord(c));

export function withFiveRowsAtMost<R extends { cells: readonly unknown[] }>(rows: readonly R[]): R[] {
  let room = MAP_SAMPLE_ROWS;
  return rows.filter((r) => holdsOnlyColumnNames(r.cells) || room-- > 0).slice(0, MOST_ROWS_WITH_REPEATED_HEADERS);
}

export function mapSample(grid: Grid): { rows: SampleRow[]; width: number } {
  const width = Math.min(MAX_COLUMNS, Math.max(0, ...grid.map((r) => (r ?? []).length)));
  const idx = grid.map((_, i) => i).filter((i) => filled(grid[i]) > 0);
  const firstWide = idx.find((i) => filled(grid[i]) >= Math.min(MIN_HEADER_CELLS, width)) ?? idx[0];
  if (firstWide === undefined) return { rows: [], width };
  const next = idx.find((i) => i > firstWide);
  const header = idx.find((i) => i <= (next ?? firstWide) && namesColumns(grid[i]));
  let titles = 0;
  const picked = idx
    .filter((i) => i >= Math.min(firstWide, header ?? firstWide))
    .filter((i) => header === undefined || filled(grid[i]) >= 2 || titles++ < MAX_SECTION_TITLES_IN_SAMPLE);
  const rows = picked.map((i) => ({ r: i + 1, cells: Array.from({ length: width }, (_, c) => grid[i]?.[c]) }));
  return { width, rows: withFiveRowsAtMost(rows).map(({ r, cells }) => ({ r, cells: cells.map(masked) })) };
}

export const MAP_SYSTEM = `You read the top of a guest list spreadsheet for an event app used by protocol teams in Saudi Arabia, and say how its columns map onto the app's fields.
The sheet may be messy: title rows, merged or two-row headers, rows that only name a guest category for the rows below (section rows such as «كبار الشخصيات» or «الوفود»), and cells that hold several things (a title, name and position together, or two people).
You get the first rows of the sheet: r is the sheet's row number, cells are left to right, col counts from 0. Phone numbers and emails are hidden as [phone] and [email].
Return:
- headerRow: the r of the row that names the columns. If the header spans two rows, the row that names each single column. 0 if there is no header row.
- columns: one entry for every column that has a header or any data. target is the app field the column holds. alsoHolds lists other fields mixed into the same cells (for example a name column whose cells also carry the honorific and the position; "second_person" when some cells name two people; "notes" when a phone column also carries notes).
- sectionRows: true if some rows below the header hold only a group title that gives the category of the rows under it.
- confidence: how sure you are of the mapping.
Rules: use each target except "ignore" at most once. A running number column is "ignore". Prefer a guest detail target when the column matches the detail's label or choices. Decide from the header and the values together.`;

export type MapAnswer = {
  headerRow: number;
  columns: { col: number; target: string; alsoHolds: string[] }[];
  sectionRows: boolean;
  confidence: "high" | "medium" | "low";
};

const ALSO_HOLDS = ["honorific", "position", "entity", "type", "notes", "seats", "second_person"] as const;

export function mapSchema(ctx: SmartCtx) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["headerRow", "columns", "sectionRows", "confidence"],
    properties: {
      headerRow: { type: "integer" },
      columns: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["col", "target", "alsoHolds"],
          properties: {
            col: { type: "integer" },
            target: { type: "string", enum: mapTargets(ctx) },
            alsoHolds: { type: "array", items: { type: "string", enum: [...ALSO_HOLDS] } },
          },
        },
      },
      sectionRows: { type: "boolean" },
      confidence: { type: "string", enum: ["high", "medium", "low"] },
    },
  } as const;
}

export function mapUserContent(sample: { rows: SampleRow[] }, event: SmartCtx): string {
  const ctx = maskedCtx(event);
  return JSON.stringify({
    targets: [
      { target: "ignore", meaning: "not needed (running numbers, empty columns)" },
      ...IMPORT_FIELDS.map((f) => ({ target: f, meaning: FIELD_HELP[f] })),
      ...ctx.details.map((d) => ({
        target: detailTarget(d.id),
        meaning: `guest detail «${d.labelAr}»${d.labelEn ? ` (${d.labelEn})` : ""}, ${d.kind}`,
        ...(d.choices.length ? { choices: d.choices } : {}),
      })),
    ],
    eventCategories: ctx.categories,
    eventSessions: ctx.sessions,
    rows: sample.rows,
  });
}

export type Layout = {
  headerRow: number;
  columns: Record<number, MapTarget>;
  alsoHolds: Record<number, string[]>;
  sectionRows: boolean;
  confidence: "high" | "medium" | "low";
};

export function checkMapAnswer(answer: unknown, sample: { rows: SampleRow[]; width: number }, ctx: SmartCtx): Layout | null {
  if (!answer || typeof answer !== "object") return null;
  const a = answer as Partial<MapAnswer>;
  if (!Array.isArray(a.columns)) return null;
  const targets = new Set<string>(mapTargets(ctx));
  const rowsSent = new Set(sample.rows.map((r) => r.r));
  const headerRow = Number.isInteger(a.headerRow) && (a.headerRow === 0 || rowsSent.has(a.headerRow!)) ? a.headerRow! : -1;
  if (headerRow < 0) return null;
  const columns: Record<number, MapTarget> = {};
  const alsoHolds: Record<number, string[]> = {};
  const used = new Set<string>();
  for (const c of a.columns) {
    if (!c || !Number.isInteger(c.col) || c.col < 0 || c.col >= sample.width || columns[c.col] !== undefined) continue;
    const target = String(c.target);
    if (!targets.has(target)) continue;
    if (target !== "ignore" && used.has(target)) continue;
    used.add(target);
    columns[c.col] = target as MapTarget;
    const extra = (Array.isArray(c.alsoHolds) ? c.alsoHolds : []).map(String).filter((x) => (ALSO_HOLDS as readonly string[]).includes(x));
    if (extra.length) alsoHolds[c.col] = [...new Set(extra)];
  }
  if (!Object.values(columns).includes("name")) return null;
  const confidence = a.confidence === "high" || a.confidence === "medium" || a.confidence === "low" ? a.confidence : "low";
  return { headerRow, columns, alsoHolds, sectionRows: a.sectionRows === true, confidence };
}

export type LaidRow = { row: number; cells: Record<string, unknown>; section: string };
export type LaidSheet = { headers: string[]; rows: LaidRow[]; mapping: Mapping; sectionHeader: string | null };

export function ruleHeaderRow(grid: Grid): number {
  const multi = grid.findIndex((r) => filled(r) >= 2);
  if (multi >= 0) return multi + 1;
  const first = grid.findIndex((r) => filled(r) > 0);
  const header = grid[first]?.map(cellText).find(Boolean);
  return header && fixedFieldOf(header) === "name" ? first + 1 : 0;
}

function headerNames(row: unknown[], width: number, columnName: (i: number) => string): string[] {
  const seen = new Map<string, number>();
  return Array.from({ length: width }, (_, i) => {
    let k = cellText(row[i]) || columnName(i + 1);
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    if (n) k = `${k} (${n + 1})`;
    return k;
  });
}

export function isSectionRow(row: unknown[]): boolean {
  const vals = [...new Set((row ?? []).map(cellText).filter(Boolean))];
  return vals.length === 1 && !/\d/.test(latinDigits(vals[0]!)) && vals[0]!.length <= 60;
}

export function applyLayout(
  grid: Grid,
  layout: Pick<Layout, "headerRow" | "columns" | "sectionRows">,
  opts: { columnName: (i: number) => string; sectionHeader: string },
): LaidSheet {
  const width = Math.min(MAX_COLUMNS, Math.max(0, ...grid.map((r) => (r ?? []).length)));
  const hi = layout.headerRow > 0 ? layout.headerRow - 1 : -1;
  const headers = hi >= 0 ? headerNames(grid[hi] ?? [], width, opts.columnName) : headerNames([], width, opts.columnName);
  const mapping: Mapping = {};
  headers.forEach((h, i) => {
    mapping[h] = layout.columns[i] ?? "ignore";
  });
  const headerKey = hi >= 0 ? (grid[hi] ?? []).map(cellText).join("|") : null;
  const typeMapped = Object.values(mapping).includes("type");
  const sectionHeader = layout.sectionRows && !typeMapped ? opts.sectionHeader : null;
  if (sectionHeader) mapping[sectionHeader] = "type";
  const rows: LaidRow[] = [];
  let section = "";
  for (let i = hi + 1; i < grid.length; i++) {
    const row = grid[i] ?? [];
    if (!filled(row)) continue;
    if (headerKey !== null && row.map(cellText).join("|") === headerKey) continue;
    if (layout.sectionRows && isSectionRow(row) && !row.some((c, ci) => cellText(c) && layout.columns[ci] === "name" && filled(row) > 1)) {
      section = [...new Set(row.map(cellText).filter(Boolean))][0]!;
      continue;
    }
    const cells: Record<string, unknown> = Object.fromEntries(headers.map((h, ci) => [h, row[ci] ?? ""]));
    if (sectionHeader) cells[sectionHeader] = section;
    rows.push({ row: i + 1, cells, section });
  }
  return { headers: sectionHeader ? [...headers, sectionHeader] : headers, rows, mapping, sectionHeader };
}

const COMBINED = /\s[-–—|/]\s|،|\s+و\s*(?:معالي|سعاده|سعادة|الدكتور|الاستاذ|الأستاذ|المهندس|الشيخ|د\.)|\s&\s|\sand\s/i;

export function rulesUnsure(
  sheet: { rows: { cells: Record<string, unknown> }[]; mapping: Mapping; headers: string[] },
  opts: { requiredDetailIds?: string[]; looseName?: boolean } = {},
): string[] {
  const why: string[] = [];
  const nameCol = Object.keys(sheet.mapping).find((h) => sheet.mapping[h] === "name");
  if (!nameCol) why.push("no_name_column");
  for (const id of opts.requiredDetailIds ?? []) if (!Object.values(sheet.mapping).includes(detailTarget(id))) why.push("required_detail");
  if (opts.looseName) why.push("loose_header");
  if (nameCol && sheet.rows.length) {
    const names = sheet.rows.map((r) => cellText(r.cells[nameCol])).filter(Boolean);
    const combined = names.filter((n) => COMBINED.test(n)).length;
    if (combined >= Math.max(1, Math.ceil(names.length * 0.1))) why.push("combined_cells");
  }
  return [...new Set(why)];
}
