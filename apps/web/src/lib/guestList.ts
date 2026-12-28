import {
  editableFields,
  latinDigits,
  normalizeArabic,
  normalizePhone,
  rankOf,
  RANK_CLASSES,
  type Guest,
  type GuestPatch,
  type Role,
  type Status,
} from "@protocol/domain";
import type { SaveState } from "./unsaved.ts";

export function phoneSearch(q: string): string | null {
  const raw = latinDigits(q).trim();
  if (!/^\+?[\d\s\-().]+$/.test(raw) || raw.replace(/\D/g, "").length < 4) return null;
  return normalizePhone(raw).replace(/^\+/, "") || null;
}

const searchTexts = new WeakMap<Guest, { raw: string; text: string }>();
function searchText(g: Guest, more: readonly string[]): string {
  const raw = [g.honorific, g.name, g.position, g.entity, g.phone, ...more].filter(Boolean).join(" ");
  const known = searchTexts.get(g);
  if (known?.raw === raw) return known.text;
  const text = normalizeArabic(raw);
  searchTexts.set(g, { raw, text });
  return text;
}

export function guestSearch(q: string): (g: Guest, more?: readonly string[]) => boolean {
  const qn = normalizeArabic(q);
  const phone = phoneSearch(q);
  return (g, more = []) =>
    !qn || searchText(g, more).includes(qn) || Boolean(phone && g.phone && normalizePhone(g.phone).replace(/^\+/, "").includes(phone));
}

export const SORTS = ["importance", "name", "recent"] as const;
export type SortKey = (typeof SORTS)[number];

const AR_ORDER = new Intl.Collator("ar");

export function sortGuests(guests: readonly Guest[], by: SortKey = "importance"): Guest[] {
  const keyed = guests.map((g) => ({ g, rank: RANK_CLASSES.indexOf(rankOf(g.honorific, g.position)) }));
  const byName = (a: (typeof keyed)[number], b: (typeof keyed)[number]) => AR_ORDER.compare(a.g.name, b.g.name);
  keyed.sort(
    by === "name"
      ? byName
      : by === "recent"
        ? (a, b) => b.g.updatedAt - a.g.updatedAt || byName(a, b)
        : (a, b) => b.g.stars - a.g.stars || a.rank - b.rank || byName(a, b),
  );
  return keyed.map((k) => k.g);
}

const GUEST_CHANNELS: readonly string[] = ["link", "whatsapp", "email", "sender"];

export function answerSource(via: string | null | undefined): "guest" | "team" | null {
  if (!via) return null;
  return GUEST_CHANNELS.includes(via) ? "guest" : "team";
}

export function lineBy(a: { via?: string | null; userName: string | null }): { by: "guest" } | { by: "team"; member: string | null } {
  return a.via && GUEST_CHANNELS.includes(a.via) ? { by: "guest" } : { by: "team", member: a.userName || null };
}

export function answerLine(
  s: { answeredBy: (via: string) => string; answeredByTeam: (name: string | null) => string; viaName: Record<string, string> },
  via: string,
  member: string | null,
): string {
  return answerSource(via) === "guest" ? s.answeredBy(s.viaName[via] ?? via) : s.answeredByTeam(member);
}

type StatusOf = Pick<Guest, "answerVia" | "status"> & Partial<Guest>;
export function changedBy(current: StatusOf, base?: StatusOf | null): "guest" | "team" {
  if (!guestGave(current)) return "team";
  if (!base) return "guest";
  return base.status !== current.status || base.answerVia !== current.answerVia ? "guest" : "team";
}

export const guestGave = (g: Pick<Guest, "answerVia">): boolean => g.answerVia === "link" || g.answerVia === "whatsapp";

export function conflictFields(mine: GuestPatch, by: "guest" | "team", hasSessions: boolean): (keyof GuestPatch)[] {
  const own = (Object.keys(mine) as (keyof GuestPatch)[]).filter((k) => k !== "details");
  if (by === "team") return own;
  const answer: (keyof GuestPatch)[] = hasSessions ? ["status", "seats", "sessionId"] : ["status", "seats"];
  return [...answer, ...own.filter((k) => !answer.includes(k))];
}

export function statusNotSaved(save: SaveState | undefined): { kind: "failed" | "conflict"; mine: Status } | null {
  if (save?.state === "failed" && save.changes.status) return { kind: "failed", mine: save.changes.status };
  if (save?.state === "conflict" && save.mine.status) return { kind: "conflict", mine: save.mine.status };
  return null;
}

export function aboveAllotment(g: Pick<Guest, "status" | "seats" | "allotment">): number | null {
  return g.status === "confirmed" && typeof g.allotment === "number" && g.seats > g.allotment ? g.allotment : null;
}

export function keepAllotment(next: Guest, shown: Guest | undefined): Guest {
  return next.allotment === undefined && shown?.allotment !== undefined ? { ...next, allotment: shown.allotment } : next;
}

export function answerAllotment(answer: Guest, before: Guest, accepted?: GuestPatch): Guest {
  if (answer.allotment !== undefined) return answer;
  const moved = accepted?.seats !== undefined && typeof before.allotment === "number";
  return { ...answer, allotment: moved ? answer.seats : before.allotment };
}

export function rowView(role: Role, readOnly: boolean, g: Pick<Guest, "notes">, categories: number) {
  const fields = readOnly ? [] : editableFields(role);
  return {
    may: (f: string) => fields.includes(f),
    category: fields.includes("typeId") && categories > 0,
    notes: fields.includes("notes") ? ("edit" as const) : g.notes ? ("read" as const) : null,
  };
}

export const allSample = (events: readonly { isSample: boolean }[] | null | undefined): boolean =>
  Boolean(events && events.length > 0 && events.every((e) => e.isSample));
