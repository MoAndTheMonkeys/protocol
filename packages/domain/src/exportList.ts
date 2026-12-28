import { normalizeArabic } from "./normalize.ts";
import type { Status } from "./status.ts";
import type { DetailDef, DetailKind, DetailValues } from "./details.ts";

export const EXPORT_COLUMNS = [
  "honorific",
  "name",
  "position",
  "entity",
  "phone",
  "email",
  "type",
  "status",
  "session",
  "seats",
  "stars",
  "notes",
] as const;
export type ExportColumn = (typeof EXPORT_COLUMNS)[number];

export type ExportGuest = {
  honorific: string | null;
  name: string;
  position: string | null;
  entity: string | null;
  phone: string | null;
  email: string | null;
  typeId: string | null;
  status: string;
  sessionId: string | null;
  seats: number;
  stars: number;
  notes: string | null;
};

const CONTACT_COLUMNS: readonly ExportColumn[] = ["phone", "email"];
const MIN_PHONE_DIGITS = 9;
const MAX_FILE_BASE_CHARS = 60;

export function exportColumns(withPhones: boolean): ExportColumn[] {
  return EXPORT_COLUMNS.filter((c) => withPhones || !CONTACT_COLUMNS.includes(c));
}

export function hideContacts(text: string): string {
  return text
    .replace(/[^\s@"'()]+@[^\s@"'()]+\.[^\s@"'()]+/g, "[email]")
    .replace(/(?:\+|00)?[\d٠-٩۰-۹][\d٠-٩۰-۹\s\-().]{6,}[\d٠-٩۰-۹]/g, (m) =>
      m.replace(/[^\d٠-٩۰-۹]/g, "").length >= MIN_PHONE_DIGITS ? "[phone]" : m,
    );
}

export type ExportRow = Partial<Record<ExportColumn, string | number>> & {
  details?: (string | number | boolean)[];
};

export type ExportDetailColumn = { id: string; labelAr: string; labelEn: string | null; kind: DetailKind };

export function exportRows(
  guests: readonly (ExportGuest & { details?: DetailValues | null })[],
  opts: {
    withPhones: boolean;
    typeName: (id: string) => string | undefined;
    sessionName: (id: string) => string | undefined;
    statusName: (s: string) => string;
    details?: readonly Pick<DetailDef, "id" | "labelAr" | "labelEn" | "kind">[];
  },
): { columns: ExportColumn[]; detailColumns: ExportDetailColumn[]; rows: ExportRow[] } {
  const columns = exportColumns(opts.withPhones);
  const detailColumns: ExportDetailColumn[] = (opts.details ?? []).map((d) => ({
    id: d.id,
    labelAr: d.labelAr,
    labelEn: d.labelEn,
    kind: d.kind,
  }));
  const text = (v: string | null) => {
    const s = v ?? "";
    return opts.withPhones ? s : hideContacts(s);
  };
  const rows = guests.map((g) => {
    const full: Record<ExportColumn, string | number> = {
      honorific: text(g.honorific),
      name: text(g.name),
      position: text(g.position),
      entity: text(g.entity),
      phone: g.phone ?? "",
      email: g.email ?? "",
      type: g.typeId ? (opts.typeName(g.typeId) ?? "") : "",
      status: opts.statusName(g.status),
      session: g.sessionId ? (opts.sessionName(g.sessionId) ?? "") : "",
      seats: g.seats,
      stars: g.stars,
      notes: text(g.notes),
    };
    const row = Object.fromEntries(columns.map((c) => [c, full[c]])) as ExportRow;
    if (detailColumns.length) {
      row.details = detailColumns.map((d) => {
        const v = g.details?.[d.id];
        if (v === undefined || v === null) return "";
        return typeof v === "string" ? text(v) : v;
      });
    }
    return row;
  });
  return { columns, detailColumns, rows };
}

export type SummaryGuest = {
  honorific: string | null;
  name: string;
  position: string | null;
  entity: string | null;
  seats: number;
  status: Status;
};

export type SummaryLabels = {
  names: (n: number) => string;
  seats: (n: number) => string;
  status: (s: Status) => string;
};

export function whatsappSummary(input: {
  title: string;
  subtitle?: string | null;
  filters: readonly string[];
  guests: readonly SummaryGuest[];
  labels: SummaryLabels;
  showStatus?: boolean;
}): string {
  const { labels } = input;
  const seats = input.guests.reduce((n, g) => n + (g.seats || 0), 0);
  const lines: string[] = [`*${hideContacts(input.title.trim())}*`];
  if (input.subtitle?.trim()) lines.push(hideContacts(input.subtitle.trim()));
  if (input.filters.length) lines.push(input.filters.map((f) => hideContacts(f)).join(" · "));
  lines.push(`${labels.names(input.guests.length)} · ${labels.seats(seats)}`);
  lines.push("");
  input.guests.forEach((g, i) => {
    const who = [g.honorific, g.name].filter(Boolean).join(" ");
    const role = [g.position, g.entity].filter(Boolean).join("، ");
    const extra = [g.seats > 1 ? labels.seats(g.seats) : null, input.showStatus ? labels.status(g.status) : null]
      .filter(Boolean)
      .join("، ");
    lines.push(hideContacts(`${i + 1}. ${who}${role ? `، ${role}` : ""}${extra ? ` (${extra})` : ""}`));
  });
  return lines.join("\n").trim();
}

export function exportFileName(eventName: string, isoDate: string): string {
  const base =
    normalizeArabic(eventName)
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, MAX_FILE_BASE_CHARS) || "list";
  return `${base}-${isoDate}.xlsx`;
}
