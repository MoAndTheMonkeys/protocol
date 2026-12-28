import { exportFileName, type ExportColumn, type ExportDetailColumn, type ExportRow, type Status } from "@protocol/domain";
import { t } from "../strings.ts";
import { isEn, lang, pick } from "./i18n.ts";
import { statusLabel } from "./words.ts";
import { api } from "./api.ts";

export async function downloadExport(eventId: string, eventName: string, withPhones: boolean): Promise<number> {
  const r = await api<{ columns: ExportColumn[]; detailColumns?: ExportDetailColumn[]; rows: ExportRow[] }>(
    `/api/events/${eventId}/export`,
    { method: "POST", body: { phones: withPhones, lang } },
  );
  const XLSX = await import("xlsx");
  const details = r.detailColumns ?? [];
  const header = [t.rowNumber, ...r.columns.map((c) => t.field[c] ?? c), ...details.map((d) => pick(d.labelAr, d.labelEn))];
  const detailCell = (v: string | number | boolean | undefined) => (typeof v === "boolean" ? (v ? t.yes : t.no) : (v ?? ""));
  const cell = (row: ExportRow, col: ExportColumn) => {
    if (col === "status" && row.status) return statusLabel(row.status as Status) ?? row.status;
    if (col === "type") return row.type || t.noType;
    return row[col] ?? "";
  };
  const body = r.rows.map((row, i) => [
    i + 1,
    ...r.columns.map((c) => cell(row, c)),
    ...details.map((_, j) => detailCell(row.details?.[j])),
  ]);
  const ws = XLSX.utils.aoa_to_sheet([header, ...body]);
  const widths: Record<string, number> = {
    honorific: 14,
    name: 28,
    position: 22,
    entity: 22,
    phone: 14,
    email: 24,
    type: 16,
    status: 14,
    session: 12,
    seats: 8,
    stars: 8,
    notes: 24,
  };
  ws["!cols"] = [
    { wch: 6 },
    ...r.columns.map((c) => ({ wch: widths[c] ?? 14 })),
    ...details.map((d) => ({ wch: d.kind === "text" ? 22 : 14 })),
  ];
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: !isEn }] };
  XLSX.utils.book_append_sheet(wb, ws, t.exportSheet);
  XLSX.writeFile(wb, exportFileName(eventName, new Date().toISOString().slice(0, 10)));
  return r.rows.length;
}
