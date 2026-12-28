import type { Grid } from "@protocol/domain";
import { readSpreadsheet } from "./readSpreadsheet.ts";

export type Book = { name: string; grid: Grid };

export async function readWorkbook(file: File): Promise<Book[]> {
  const XLSX = await import("xlsx");
  const wb = await readSpreadsheet(file, XLSX.read);
  return wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name]!;
    if (!ws["!ref"]) return { name, grid: [] };
    const e = XLSX.utils.decode_range(ws["!ref"]).e;
    const rangeFromA1 = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e });
    return {
      name,
      grid: XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: "", blankrows: true, range: rangeFromA1 }),
    };
  });
}

export const isTable = (text: string) => /\t|\S[^\S\n]*\n\s*\S/.test(text);

export const pastedSheet = (text: string, name: string) => new File([`sep=\t\n${text}`], name, { type: "text/csv" });
