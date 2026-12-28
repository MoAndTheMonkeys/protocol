import { exportFileName, SENDER_COLUMNS, type ExportHandoff, type SenderLang, type SenderRow } from "@protocol/domain";
import { api } from "./api.ts";
import { readSpreadsheet } from "./readSpreadsheet.ts";

export type SheetData = { name: string; headers: string[]; rows: Record<string, unknown>[] };

export async function readSheets(file: File, columnN: (i: number) => string): Promise<SheetData[]> {
  const XLSX = await import("xlsx");
  const wb = await readSpreadsheet(file, XLSX.read, { rawCsv: true });
  return wb.SheetNames.map((name) => {
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name]!, { header: 1, raw: false, defval: "", blankrows: false });
    const hi = aoa.findIndex((r) => r.filter((c) => String(c ?? "").trim()).length >= 2);
    if (hi < 0) return { name, headers: [], rows: [] };
    const seen = new Map<string, number>();
    const headers = aoa[hi]!.map((h, i) => {
      let k = String(h ?? "").trim() || columnN(i + 1);
      const n = seen.get(k) ?? 0;
      seen.set(k, n + 1);
      if (n) k = `${k} (${n + 1})`;
      return k;
    });
    const rows = aoa
      .slice(hi + 1)
      .filter((r) => r.some((c) => String(c ?? "").trim()))
      .map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ""])));
    return { name, headers, rows };
  });
}

export type ExportResult = {
  exportId: string;
  links: boolean;
  lang: SenderLang;
  rows: Omit<SenderRow, "guestId">[];
  skipped: { noPhone: number; stopped: number; notFound: number };
};

export type ExportStep = "handoff" | "cancel";

export const takeExportStep = (eventId: string, exportId: string, step: ExportStep) =>
  api<{ handoff: ExportHandoff; removed?: number; kept?: number }>(`/api/events/${eventId}/sender-exports/${exportId}/${step}`, {
    method: "POST",
    body: {},
  });

export async function downloadSenderSheet(
  eventId: string,
  eventName: string,
  guestIds: string[],
  links: boolean,
  lang: SenderLang,
): Promise<ExportResult> {
  const r = await api<ExportResult>(`/api/events/${eventId}/sender-export`, { method: "POST", body: { guestIds, links, lang } });
  const XLSX = await import("xlsx");
  const words = lang === "en" ? (await import("../strings-sender-en.ts")).senderEn : (await import("../strings-sender.ts")).senderAr;
  const cols = SENDER_COLUMNS.filter((c) => c !== "link" || r.links);
  const ws = XLSX.utils.aoa_to_sheet([cols.map((c) => words.sndHeaders[c]), ...r.rows.map((row) => cols.map((c) => row[c]))]);
  const widths: Record<string, number> = { phone: 15, honorific: 14, name: 28, category: 16, session: 14, seats: 8, message: 60, link: 40 };
  ws["!cols"] = cols.map((c) => ({ wch: widths[c] ?? 14 }));
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: lang === "ar" }] };
  XLSX.utils.book_append_sheet(wb, ws, words.sndSheetName);
  XLSX.writeFile(wb, `sender-${exportFileName(eventName, new Date().toISOString().slice(0, 10))}`);
  return r;
}
