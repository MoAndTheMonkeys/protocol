import {
  GUEST_NAME_LIMIT,
  GUEST_STARS_LIMIT,
  GUEST_TEXT_LIMITS,
  latinDigits,
  NAME_PUNCTUATION,
  nameKey,
  normalizeArabic,
  normalizePhone,
  isValidPhone,
  oneLine,
} from "./normalize.ts";
import { RIYADH_OFFSET_MS } from "./riyadhTime.ts";
import { RANK_CLASSES, rankOf, type RankClass } from "./honorifics.ts";
import { isReadOnlyEvent } from "./eventStatus.ts";
import { samePerson } from "./importMap.ts";
import type { Status } from "./status.ts";

export function entityKey(entity: string | null | undefined): string {
  if (!entity) return "";
  return normalizeArabic(entity).replace(NAME_PUNCTUATION, " ").replace(/\s+/g, " ").trim();
}

export type PersonKeys = { id: string; nameKey: string; phone: string | null; phone2?: string | null; entity: string | null };
export type MatchInput = { nameKey: string; phone: string | null; entity: string | null };

export type PersonMatch =
  { personId: string; by: "phone" | "name" } | { personId: null; by: null; reason: "none" | "ambiguous" | "on_event" };

const hasPhone = (p: PersonKeys, phone: string) => p.phone === phone || (p.phone2 ?? null) === phone;

export function matchPerson(input: MatchInput, persons: readonly PersonKeys[], onEvent: ReadonlySet<string> = new Set()): PersonMatch {
  const decide = (found: PersonKeys[], by: "phone" | "name"): PersonMatch | null => {
    if (found.length === 0) return null;
    if (found.length > 1) return { personId: null, by: null, reason: "ambiguous" };
    if (onEvent.has(found[0]!.id)) return { personId: null, by: null, reason: "on_event" };
    return { personId: found[0]!.id, by };
  };
  const phone = input.phone || null;
  if (phone) {
    const r = decide(
      persons.filter((p) => hasPhone(p, phone) && p.nameKey === input.nameKey),
      "phone",
    );
    if (r) return r;
  }
  const ek = entityKey(input.entity);
  if (input.nameKey && ek) {
    const r = decide(
      persons.filter((p) => p.nameKey === input.nameKey && entityKey(p.entity) === ek && (!phone || !p.phone || hasPhone(p, phone))),
      "name",
    );
    if (r) return r;
  }
  return { personId: null, by: null, reason: "none" };
}

export class PeopleByNameKey {
  private readonly byKey = new Map<string, PersonKeys[]>();
  constructor(persons: readonly PersonKeys[] = []) {
    for (const p of persons) this.add(p);
  }
  add(p: PersonKeys): void {
    const same = this.byKey.get(p.nameKey);
    if (same) same.push(p);
    else this.byKey.set(p.nameKey, [p]);
  }
  match(input: MatchInput, onEvent?: ReadonlySet<string>): PersonMatch {
    return matchPerson(input, this.byKey.get(input.nameKey) ?? [], onEvent);
  }
}

export type BackfillGuest = {
  id: string;
  orgId: string;
  eventId: string;
  nameKey: string;
  phone: string | null;
  entity: string | null;
};

export function groupForBackfill(guests: readonly BackfillGuest[]): Map<string, string> {
  const rows = guests.map((g) => {
    const phone = g.phone?.trim() || null;
    const ek = entityKey(g.entity);
    const grp = phone ? `p|${g.orgId}|${phone}|${g.nameKey}` : g.nameKey && ek ? `n|${g.orgId}|${g.nameKey}|${ek}` : `g|${g.id}`;
    return { ...g, ek, grp };
  });
  const splitCollisions = () => {
    const events = new Map<string, string[]>();
    for (const r of rows) events.set(r.grp, [...(events.get(r.grp) ?? []), r.eventId]);
    for (const r of rows) {
      const evs = events.get(r.grp)!;
      if (new Set(evs).size < evs.length) r.grp = `g|${r.id}`;
    }
  };
  splitCollisions();
  const merge = new Map<string, string>();
  const nameGroups = new Set(rows.filter((r) => r.grp.startsWith("n|")).map((r) => r.grp));
  for (const ng of nameGroups) {
    const n = rows.find((r) => r.grp === ng)!;
    const targets = new Set(
      rows.filter((r) => r.grp.startsWith("p|") && r.orgId === n.orgId && r.nameKey === n.nameKey && r.ek === n.ek).map((r) => r.grp),
    );
    if (targets.size !== 1) continue;
    const target = [...targets][0]!;
    const nEvents = new Set(rows.filter((r) => r.grp === ng).map((r) => r.eventId));
    if (rows.some((r) => r.grp === target && nEvents.has(r.eventId))) continue;
    merge.set(ng, target);
  }
  for (const r of rows) r.grp = merge.get(r.grp) ?? r.grp;
  splitCollisions();
  return new Map(rows.map((r) => [r.id, r.grp]));
}

export type PersonFields = {
  honorific: string | null;
  name: string;
  position: string | null;
  entity: string | null;
  phone: string | null;
  phone2: string | null;
  email: string | null;
  stars: number;
  notes: string | null;
};

export type Person = PersonFields & {
  id: string;
  version: number;
  doNotMessage: boolean;
  updatedAt: number;
};

export type PersonPatch = Partial<PersonFields>;
export const PERSON_FIELDS = [
  "honorific",
  "name",
  "position",
  "entity",
  "phone",
  "phone2",
  "email",
  "stars",
  "notes",
] as const satisfies readonly (keyof PersonFields)[];

export function cleanPersonPatch(input: unknown): { ok: true; patch: PersonPatch } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "patch_not_object" };
  const src = input as Record<string, unknown>;
  for (const k of Object.keys(src))
    if (!(PERSON_FIELDS as readonly string[]).includes(k)) return { ok: false, error: `unknown_field:${k}` };
  const str = (v: unknown, max: number) => oneLine(v, max) || null;
  const out: PersonPatch = {};
  if ("name" in src) {
    const n = str(src.name, GUEST_NAME_LIMIT);
    if (!n) return { ok: false, error: "name_required" };
    out.name = n;
  }
  for (const k of ["honorific", "position", "entity"] as const) if (k in src) out[k] = str(src[k], GUEST_TEXT_LIMITS.short);
  if ("notes" in src) out.notes = str(src.notes, GUEST_TEXT_LIMITS.notes);
  if ("email" in src) out.email = str(src.email, GUEST_TEXT_LIMITS.short)?.toLowerCase() ?? null;
  for (const k of ["phone", "phone2"] as const) {
    if (!(k in src)) continue;
    const raw = str(src[k], GUEST_TEXT_LIMITS.typedPhone);
    const p = normalizePhone(raw);
    if (raw && !isValidPhone(p)) return { ok: false, error: "phone_invalid" };
    out[k] = p || null;
  }
  if ("stars" in src) {
    const n = Number(src.stars);
    if (!Number.isInteger(n) || n < 0 || n > GUEST_STARS_LIMIT) return { ok: false, error: "stars_out_of_range" };
    out.stars = n;
  }
  return { ok: true, patch: out };
}

export function personFromGuest(g: {
  honorific?: string | null;
  name: string;
  position?: string | null;
  entity?: string | null;
  phone?: string | null;
  email?: string | null;
  stars?: number;
}): PersonFields {
  return {
    honorific: g.honorific ?? null,
    name: g.name,
    position: g.position ?? null,
    entity: g.entity ?? null,
    phone: g.phone ?? null,
    phone2: null,
    email: g.email ?? null,
    stars: g.stars ?? 0,
    notes: null,
  };
}

export function fillBlanks(
  person: Pick<PersonFields, "honorific" | "position" | "entity" | "phone" | "email">,
  g: { honorific?: string | null; position?: string | null; entity?: string | null; phone?: string | null; email?: string | null },
): PersonPatch {
  const out: PersonPatch = {};
  for (const k of ["honorific", "position", "entity", "email"] as const) if (!person[k] && g[k]) out[k] = g[k]!;
  if (!person.phone && g.phone) out.phone = g.phone;
  return out;
}

export function riyadhToday(now = Date.now()): string {
  return new Date(now + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

export function openForPersonEdit(ev: { status: string; startsOn: string | null; deleted?: boolean }, today: string): boolean {
  if (ev.deleted || isReadOnlyEvent(ev.status)) return false;
  return !ev.startsOn || ev.startsOn >= today;
}

export const PERSON_TO_GUEST = ["honorific", "name", "position", "entity", "phone", "email"] as const;
export type GuestDirectoryFields = {
  honorific: string | null;
  name: string;
  position: string | null;
  entity: string | null;
  phone: string | null;
  email: string | null;
  stars: number;
};

export function guestChangesFromPersonEdit(
  before: PersonFields,
  after: PersonFields,
  guest: GuestDirectoryFields,
): Partial<GuestDirectoryFields> {
  const out: Partial<GuestDirectoryFields> = {};
  for (const k of PERSON_TO_GUEST) {
    if (before[k] === after[k]) continue;
    if (k === "name") {
      if (guest.name !== after.name) out.name = after.name;
    } else if (guest[k] !== after[k]) out[k] = after[k];
  }
  if (before.stars !== after.stars && guest.stars === before.stars && guest.stars !== after.stars) out.stars = after.stars;
  return out;
}

export type HistoryRow = { eventId: string; status: Status; attended?: boolean | null };

export function historyCounts(rows: readonly HistoryRow[]): {
  invited: number;
  confirmed: number;
  declined: number;
  attended: number | null;
} {
  const marked = rows.filter((r) => r.attended !== undefined && r.attended !== null);
  return {
    invited: rows.length,
    confirmed: rows.filter((r) => r.status === "confirmed").length,
    declined: rows.filter((r) => r.status === "declined").length,
    attended: marked.length ? marked.filter((r) => r.attended).length : null,
  };
}

export const COPY_WHO = ["confirmed", "all"] as const;
export type CopyWho = (typeof COPY_WHO)[number];
export type CopyCarry = { category: boolean; seats: boolean; stars: boolean };
export const COPY_DEFAULTS: { who: CopyWho; carry: CopyCarry } = { who: "confirmed", carry: { category: true, seats: true, stars: true } };

export type CopySourceRow = {
  id: string;
  personId: string | null;
  name: string;
  phone: string | null;
  status: Status;
  typeId: string | null;
  seats: number;
  stars: number;
};
export type CopyTargetRow = { personId: string | null; name: string; phone: string | null };

export function planCopy<T extends CopySourceRow>(
  source: readonly T[],
  target: readonly CopyTargetRow[],
  opts: { who: CopyWho; categories?: readonly string[] | null },
): { add: T[]; duplicates: T[] } {
  const picked = source.filter(
    (g) =>
      (opts.who === "all" || g.status === "confirmed") &&
      (!opts.categories?.length || (g.typeId !== null && opts.categories.includes(g.typeId))),
  );
  const onTarget = new Set(target.map((g) => g.personId).filter(Boolean) as string[]);
  const targetKeys = target.map((g) => ({ nameKey: nameKey(g.name), phone: g.phone }));
  const add: T[] = [];
  const duplicates: T[] = [];
  const taken = new Set<string>();
  const takenNames = new Set<string>();
  for (const g of picked) {
    const k = { nameKey: nameKey(g.name), phone: g.phone };
    const dup =
      (g.personId !== null && (onTarget.has(g.personId) || taken.has(g.personId))) ||
      takenNames.has(k.nameKey) ||
      targetKeys.some((t) => samePerson(k, t));
    if (dup) duplicates.push(g);
    else {
      add.push(g);
      if (g.personId) taken.add(g.personId);
      if (k.nameKey) takenNames.add(k.nameKey);
    }
  }
  return { add, duplicates };
}

export function copiedFields(
  g: CopySourceRow,
  carry: CopyCarry,
  typeMap: ReadonlyMap<string, string>,
): { typeId: string | null; seats: number; stars: number; status: Status; sessionId: null } {
  return {
    typeId: carry.category && g.typeId ? (typeMap.get(g.typeId) ?? null) : null,
    seats: carry.seats ? g.seats : 1,
    stars: carry.stars ? g.stars : 0,
    status: "not_called",
    sessionId: null,
  };
}

export type DirectoryEntry = {
  id: string;
  honorific: string | null;
  name: string;
  position: string | null;
  entity: string | null;
  phone: string | null;
  stars: number;
  history: { eventId: string; status: Status }[];
};

export type DirectoryFilter = {
  q?: string;
  rank?: RankClass | null;
  minStars?: number | null;
  entity?: string | null;
  eventId?: string | null;
  answered?: "confirmed" | "declined" | null;
};

export const isRankClass = (v: unknown): v is RankClass => typeof v === "string" && (RANK_CLASSES as readonly string[]).includes(v);

const MIN_PHONE_SEARCH_DIGITS = 4;

export function matchesDirectory(p: DirectoryEntry, f: DirectoryFilter): boolean {
  const q = (f.q ?? "").trim();
  if (q) {
    const text = normalizeArabic([p.honorific, p.name, p.position, p.entity].filter(Boolean).join(" "));
    const digits = latinDigits(q).replace(/\D/g, "");
    const byText = text.includes(normalizeArabic(q));
    const byPhone = digits.length >= MIN_PHONE_SEARCH_DIGITS && !!p.phone && p.phone.replace(/\D/g, "").includes(digits);
    if (!byText && !byPhone) return false;
  }
  if (f.rank && rankOf(p.honorific, p.position) !== f.rank) return false;
  if (f.minStars && p.stars < f.minStars) return false;
  if (f.entity && entityKey(p.entity) !== entityKey(f.entity)) return false;
  if (f.eventId && !p.history.some((h) => h.eventId === f.eventId)) return false;
  if (f.answered && !p.history.some((h) => h.status === f.answered)) return false;
  return true;
}

export function directoryOrder(a: DirectoryEntry, b: DirectoryEntry): number {
  return b.stars - a.stars || a.name.localeCompare(b.name, "ar");
}
