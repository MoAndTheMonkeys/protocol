import { isHexColor } from "./contrast.ts";
import {
  GUEST_NAME_LIMIT,
  GUEST_SEATS_LIMIT,
  GUEST_STARS_LIMIT,
  GUEST_TEXT_LIMITS,
  nameKey,
  normalizePhone,
  isValidPhone,
  oneLine,
} from "./normalize.ts";
import { isStatus, type Status } from "./status.ts";
import { samePerson } from "./importMap.ts";
import { cleanDetailPatch, type DetailDef, type DetailPatch, type DetailValues } from "./details.ts";
import { checkLogo } from "./photos.ts";

export type Guest = {
  id: string;
  eventId: string;
  honorific: string | null;
  name: string;
  position: string | null;
  entity: string | null;
  phone: string | null;
  email: string | null;
  typeId: string | null;
  status: Status;
  sessionId: string | null;
  seats: number;
  stars: number;
  notes: string | null;
  answerVia: string | null;
  details: DetailValues;
  version: number;
  deleted: boolean;
  updatedAt: number;
  updatedByName: string | null;
  needsCall?: boolean;
  allotment?: number | null;
};

export type EventSession = { id: string; name: string; startsAt: string | null; sort: number };
export type GuestType = { id: string; name: string; nameEn?: string | null; color: string; sort: number };

export type EventSummary = {
  id: string;
  nameAr: string;
  nameEn: string | null;
  startsOn: string | null;
  venue: string | null;
  status: "draft" | "active" | "closed" | "archived";
  guestCount: number;
  confirmedCount: number;
  isSample: boolean;
};

export type EventDetail = EventSummary & {
  version: number;
  kindId: string | null;
  sessions: EventSession[];
  types: GuestType[];
  details: DetailDef[];
  answerSessions?: boolean;
};

export type EventInfo = Pick<EventDetail, "nameAr" | "nameEn" | "startsOn" | "venue" | "version">;

export type Branding = {
  nameAr: string;
  nameEn: string | null;
  logo: string | null;
  primary: string;
  secondary: string;
};

export const DEFAULT_BRANDING: Branding = {
  nameAr: "بروتوكول",
  nameEn: "Protocol",
  logo: null,
  primary: "#11131B",
  secondary: "#B299FF",
};

export const PATCH_FIELDS = [
  "honorific",
  "name",
  "position",
  "entity",
  "phone",
  "email",
  "typeId",
  "status",
  "sessionId",
  "seats",
  "stars",
  "notes",
  "details",
] as const;

export type GuestPatch = Partial<Omit<Pick<Guest, (typeof PATCH_FIELDS)[number]>, "details"> & { details: DetailPatch }>;

const MAX_ORG_NAME_CHARS = 120;

export function cleanPatch(
  input: unknown,
  opts: { requireName?: boolean; rejectLongName?: boolean; details?: DetailDef[] } = {},
): { ok: true; patch: GuestPatch } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "patch_not_object" };
  const src = input as Record<string, unknown>;
  const out: GuestPatch = {};
  const str = (v: unknown, max: number) => oneLine(v, max) || null;
  for (const k of Object.keys(src)) {
    if (!(PATCH_FIELDS as readonly string[]).includes(k)) return { ok: false, error: `unknown_field:${k}` };
  }
  if ("name" in src) {
    const n = str(src.name, opts.rejectLongName ? GUEST_NAME_LIMIT + 1 : GUEST_NAME_LIMIT);
    if (!n) return { ok: false, error: "name_required" };
    if (n.length > GUEST_NAME_LIMIT) return { ok: false, error: "name_too_long" };
    out.name = n;
  } else if (opts.requireName) return { ok: false, error: "name_required" };
  for (const k of ["honorific", "position", "entity", "typeId", "sessionId"] as const)
    if (k in src) out[k] = str(src[k], GUEST_TEXT_LIMITS.short);
  if ("notes" in src) out.notes = str(src.notes, GUEST_TEXT_LIMITS.notes);
  if ("email" in src) out.email = str(src.email, GUEST_TEXT_LIMITS.short)?.toLowerCase() ?? null;
  if ("phone" in src) {
    const raw = str(src.phone, GUEST_TEXT_LIMITS.typedPhone);
    const p = normalizePhone(raw);
    if (raw && !isValidPhone(p)) return { ok: false, error: "phone_invalid" };
    out.phone = p || null;
  }
  if ("status" in src) {
    if (!isStatus(src.status)) return { ok: false, error: "status_invalid" };
    out.status = src.status;
  }
  if ("seats" in src) {
    const n = Number(src.seats);
    if (!Number.isInteger(n) || n < 1 || n > GUEST_SEATS_LIMIT) return { ok: false, error: "seats_out_of_range" };
    out.seats = n;
  }
  if ("stars" in src) {
    const n = Number(src.stars);
    if (!Number.isInteger(n) || n < 0 || n > GUEST_STARS_LIMIT) return { ok: false, error: "stars_out_of_range" };
    out.stars = n;
  }
  if ("details" in src || (opts.requireName && opts.details?.some((d) => d.required && !d.archived))) {
    const res = cleanDetailPatch(src.details, opts.details ?? [], { isNew: opts.requireName });
    if (!res.ok) return res;
    if (Object.keys(res.patch).length) out.details = res.patch;
  }
  return { ok: true, patch: out };
}

export function findDuplicates<T extends { id: string; name: string; phone: string | null; deleted?: boolean }>(
  draft: { name: string; phone?: string | null },
  guests: T[],
): T[] {
  const key = nameKey(draft.name);
  const phone = normalizePhone(draft.phone ?? "");
  if (!key && !phone) return [];
  return guests.filter(
    (g) => !g.deleted && samePerson({ nameKey: key, phone: phone || null }, { nameKey: nameKey(g.name), phone: g.phone }),
  );
}

export function cleanBranding(
  input: unknown,
  opts: { storedLogo?: string | null } = {},
): { ok: true; branding: Branding; logoKept: boolean } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "branding_not_object" };
  const b = input as Record<string, unknown>;
  const nameAr = String(b.nameAr ?? "")
    .trim()
    .slice(0, MAX_ORG_NAME_CHARS);
  if (!nameAr) return { ok: false, error: "name_required" };
  if (!isHexColor(b.primary) || !isHexColor(b.secondary)) return { ok: false, error: "color_invalid" };
  const logo = b.logo === null || b.logo === undefined || b.logo === "" ? null : String(b.logo);
  const logoKept = logo !== null && logo === (opts.storedLogo ?? null);
  const logoCheck = logo && !logoKept ? checkLogo(logo) : null;
  if (logoCheck && !logoCheck.ok) return { ok: false, error: logoCheck.error };
  const nameEn =
    String(b.nameEn ?? "")
      .trim()
      .slice(0, MAX_ORG_NAME_CHARS) || null;
  return { ok: true, logoKept, branding: { nameAr, nameEn, logo, primary: b.primary.toUpperCase(), secondary: b.secondary.toUpperCase() } };
}
