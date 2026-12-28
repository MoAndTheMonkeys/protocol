import {
  applyLayout,
  detailErrorKey,
  detailTarget,
  NAMED_DETAIL_PREFIX,
  proposeMapping,
  ruleHeaderRow,
  type ClassifiedRow,
  type DetailDef,
  type Grid,
  type ImportCandidate,
  type LaidSheet,
  type Layout,
  type MapTarget,
  type Mapping,
  type summarize,
} from "@protocol/domain";
import { t } from "../../strings.ts";
import { ar } from "../../strings-ar.ts";
import { detailLabel } from "../../details.tsx";
import { ApiError } from "../../lib/api.ts";
import type { Book } from "../../lib/guestImport.ts";
import { isEn } from "../../lib/i18n.ts";

export type LayoutState = Pick<Layout, "headerRow" | "columns" | "sectionRows" | "alsoHolds"> & { source: "rules" | "ai" };
export type Names = { type: Map<string, string>; session: Map<string, string> };
type DetailLabel = { labelAr: string; labelEn: string | null };
type Skipped = { index: number; error: string; detail?: DetailLabel };
export type ImportReport = {
  jobId: string;
  added: number;
  skipped: Skipped[];
  skippedWithoutReason: number;
  summary: ReturnType<typeof summarize>;
  namedLabels: DetailLabel[];
  undoneAt: number | null;
};

export const layoutOpts = () => ({ columnName: t.columnN, sectionHeader: t.smartSection });
export const errCode = (e: unknown) => (e instanceof ApiError ? e.code : "generic");
export const isDraft = (d: DetailDef) => d.id.startsWith(NAMED_DETAIL_PREFIX);
export const labelOf = (d: DetailLabel) => (isEn && d.labelEn ? d.labelEn : d.labelAr);

const cellText = (c: unknown) => String(c ?? "").trim();
export const filledRows = (grid: Grid) => grid.filter((r) => (r ?? []).some(cellText)).length;
export const hasCells = (books: Book[]) => books.some((b) => b.grid.reduce((n, r) => n + (r ?? []).filter(cellText).length, 0) > 1);

export function rulesLayout(grid: Grid, details: DetailDef[]): LayoutState {
  const headerRow = ruleHeaderRow(grid);
  const { headers } = applyLayout(grid, { headerRow, columns: {}, sectionRows: false }, layoutOpts());
  const proposed = proposeMapping(headers, details);
  return {
    source: "rules",
    headerRow,
    sectionRows: false,
    alsoHolds: {},
    columns: Object.fromEntries(headers.map((h, i) => [i, proposed[h] ?? "ignore"])),
  };
}

const countsUp = (cells: string[]) => cells.every((c, i) => /^\d+$/.test(c) && (i === 0 || Number(c) === Number(cells[i - 1]) + 1));

export const samplesOf = (laid: Pick<LaidSheet, "rows">, header: string) => laid.rows.map((r) => cellText(r.cells[header])).filter(Boolean);

export const columnsToAsk = (laid: Pick<LaidSheet, "headers" | "mapping" | "rows">) =>
  laid.headers.filter((h) => laid.mapping[h] === "ignore" && !countsUp(samplesOf(laid, h)));

const LOSSY = new Set(["phone_dropped", "type_unknown", "session_unknown", "status_unknown", "seats_defaulted", "detail_invalid"]);
const REVIEW_ORDER = { invalid: 0, duplicate: 1, new: 2 };
export const rowsToReview = (rows: ClassifiedRow[]) =>
  rows.filter((r) => r.kind !== "new" || r.changes.some((c) => LOSSY.has(c))).sort((a, b) => REVIEW_ORDER[a.kind] - REVIEW_ORDER[b.kind]);

export const toSubmit = (r: ClassifiedRow) => ({
  honorific: r.honorific || null,
  name: r.name,
  position: r.position || null,
  entity: r.entity || null,
  phone: r.phone || null,
  email: r.email || null,
  typeId: r.typeId,
  status: r.status,
  sessionId: r.sessionId,
  seats: r.seats,
  stars: r.stars,
  notes: r.notes || null,
  ...(Object.keys(r.details).length ? { details: r.details } : {}),
});

export function refusalLine(e: unknown, mapping: Mapping): string {
  const code = errCode(e);
  if (code === "event_closed") return t.closedAttempt;
  const body = e instanceof ApiError ? e.body : {};
  if (code === "details_collide") {
    const targets = new Set<MapTarget>((Array.isArray(body.refs) ? body.refs : []).map((ref) => detailTarget(String(ref))));
    const detail = body.detail as DetailLabel | null | undefined;
    return t.commitClash(
      detail ? labelOf(detail) : "",
      Object.keys(mapping).filter((h) => targets.has(mapping[h]!)),
    );
  }
  const reason = code === "named_details_invalid" ? String(body.reason ?? "") : "";
  return t.commitRefused[reason] ?? t.commitRefused[code] ?? t.errorGeneric;
}

export function skippedLines(skipped: Skipped[]): string[] {
  const groups = new Map<string, { n: number; line: (n: number) => string }>();
  for (const s of skipped) {
    const why = detailErrorKey(s.error);
    const label = s.detail ? labelOf(s.detail) : (why?.key ?? "");
    const key = s.error === "duplicate" || s.error === "name_too_long" ? s.error : why ? `${why.kind}:${label}` : "other";
    const line =
      s.error === "duplicate"
        ? t.skippedDuplicate
        : s.error === "name_too_long"
          ? t.skippedLongName
          : why?.kind === "invalid"
            ? (n: number) => t.skippedDetail(n, label)
            : why
              ? (n: number) => t.skippedRequired(n, label)
              : t.skippedOther;
    groups.set(key, { n: (groups.get(key)?.n ?? 0) + 1, line });
  }
  return [...groups.values()].map((g) => g.line(g.n));
}

async function saveSheet(rows: unknown[][], details: number, sheetName: string, rightToLeft: boolean, fileName: string) {
  const XLSX = await import("xlsx");
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [6, 14, 28, 22, 22, 14, 16, 12, 8, 14, 8, 24, ...Array<number>(details).fill(18)].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: rightToLeft }] };
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, fileName);
}

export function downloadTidied(rows: ImportCandidate[], details: DetailDef[], names: Names) {
  const cell = (v: unknown) => (typeof v === "boolean" ? (v ? ar.yes : ar.no) : (v ?? ""));
  return saveSheet(
    [
      [...ar.templateHeaders, ...details.map((d) => d.labelAr)],
      ...rows.map((r, i) => [
        i + 1,
        r.honorific,
        r.name,
        r.position,
        r.entity,
        r.phone,
        r.typeId ? (names.type.get(r.typeId) ?? "") : "",
        r.sessionId ? (names.session.get(r.sessionId) ?? "") : "",
        r.seats,
        ar.status[r.status],
        r.stars || "",
        r.notes,
        ...details.map((d) => cell(r.details[d.id])),
      ]),
    ],
    details.length,
    ar.exportSheet,
    true,
    t.smartFileName,
  );
}

export function downloadTemplate(details: DetailDef[]) {
  const sample = (d: DetailDef) => (d.kind === "choice" ? (d.choices[0] ?? "") : d.kind === "yesno" ? t.yes : "");
  return saveSheet(
    [
      [...t.templateHeaders, ...details.map(detailLabel)],
      [...t.templateRows[0]!, ...details.map(sample)],
      [...t.templateRows[1]!, ...details.map(() => "")],
    ],
    details.length,
    t.exportSheet,
    !isEn,
    "protocol-guests-template.xlsx",
  );
}
