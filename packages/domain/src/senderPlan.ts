import { addressName } from "./invitations.ts";
import { normalizePhone } from "./normalize.ts";
import type { Status } from "./status.ts";
import type { AnswerReading, DeliveryReading, SenderSheetRow } from "./senderSheet.ts";

export type PlanGuest = {
  id: string;
  name: string;
  honorific: string | null;
  nameKey: string;
  phone: string | null;
  status: Status;
  version: number;
  needsCall: boolean;
  statusChangedAt: number | null;
  statusChangedBy?: string | null;
  statusChangedVia?: string | null;
  exportedAt: number | null;
  firstExportedAt: number | null;
};

export type SenderGroup = "change" | "already" | "conflict" | "unclear" | "no_answer" | "not_found";
export const SENDER_GROUPS: readonly SenderGroup[] = ["change", "conflict", "unclear", "already", "no_answer", "not_found"];

export type SenderReason =
  | "no_match"
  | "ambiguous"
  | "no_phone_or_name"
  | "unclear_answer"
  | "delivery_failed"
  | "answers_differ"
  | "changed_after_export"
  | "decided_without_export"
  | "repeated";

export type PlanRow = {
  row: number;
  group: SenderGroup;
  reason: SenderReason | null;
  guestId: string | null;
  by: "phone" | "name" | null;
  sheetName: string;
  phoneTail: string;
  answerText: string;
  answer: AnswerReading;
  delivery: DeliveryReading;
  from: Status | null;
  to: Status | null;
  flag: boolean;
};

const tail = (p: string) => (p ? p.replace(/\D/g, "").slice(-4) : "");
const DECIDED: readonly Status[] = ["confirmed", "declined"];

type MatchGuest = Pick<PlanGuest, "id" | "phone" | "nameKey">;
type RowMatch = { guestId: string | null; by: "phone" | "name" | null; reason: SenderReason | null };

export function senderMatcher(guests: readonly MatchGuest[]): (r: Pick<SenderSheetRow, "phone" | "nameKey">) => RowMatch {
  const byPhone = new Map<string, MatchGuest[]>();
  const byName = new Map<string, MatchGuest[]>();
  const add = (map: Map<string, MatchGuest[]>, key: string, g: MatchGuest) => {
    const list = map.get(key);
    if (list) list.push(g);
    else map.set(key, [g]);
  };
  for (const g of guests) {
    const phone = g.phone;
    if (phone) add(byPhone, normalizePhone(phone), g);
    add(byName, g.nameKey, g);
  }
  return (r) => {
    if (!r.phone && !r.nameKey) return { guestId: null, by: null, reason: "no_phone_or_name" };
    if (r.phone) {
      const same = byPhone.get(r.phone) ?? [];
      if (same.length === 1) return { guestId: same[0]!.id, by: "phone", reason: null };
      if (same.length > 1) {
        const narrowed = r.nameKey ? same.filter((g) => g.nameKey === r.nameKey) : [];
        if (narrowed.length === 1) return { guestId: narrowed[0]!.id, by: "phone", reason: null };
        return { guestId: null, by: null, reason: "ambiguous" };
      }
    }
    if (r.nameKey) {
      const same = byName.get(r.nameKey) ?? [];
      if (same.length === 1) return { guestId: same[0]!.id, by: "name", reason: null };
      if (same.length > 1) return { guestId: null, by: null, reason: "ambiguous" };
    }
    return { guestId: null, by: null, reason: "no_match" };
  };
}

export function matchRow(r: Pick<SenderSheetRow, "phone" | "nameKey">, guests: readonly MatchGuest[]): RowMatch {
  return senderMatcher(guests)(r);
}

export const SET_BY_A_RETURNED_SHEET = "sender";
export const UNDO_OF_A_RETURNED_SHEET = "sender_undo";

export function standingStatusChange<Line extends { via: string | null }>(oldestFirst: readonly Line[]): Line | null {
  const standing: Line[] = [];
  for (const line of oldestFirst) {
    if (line.via === UNDO_OF_A_RETURNED_SHEET) standing.pop();
    else standing.push(line);
  }
  return standing.at(-1) ?? null;
}

export function isConflict(
  g: Pick<PlanGuest, "status" | "statusChangedAt" | "statusChangedVia" | "exportedAt" | "firstExportedAt">,
  to: Status,
): SenderReason | null {
  if (g.status === to) return null;
  if (g.exportedAt === null) return DECIDED.includes(g.status) ? "decided_without_export" : null;
  if (g.statusChangedAt === null) return null;
  const aPersonDecided = g.statusChangedVia !== SET_BY_A_RETURNED_SHEET;
  const earliestExportTheSheetCouldAnswer = aPersonDecided ? (g.firstExportedAt ?? g.exportedAt) : g.exportedAt;
  return g.statusChangedAt > earliestExportTheSheetCouldAnswer ? "changed_after_export" : null;
}

export function planSenderImport(rows: readonly SenderSheetRow[], guests: readonly PlanGuest[]): PlanRow[] {
  const byId = new Map(guests.map((g) => [g.id, g]));
  const match = senderMatcher(guests);
  const first: PlanRow[] = rows.map((r) => {
    const m = match(r);
    const base = {
      row: r.row,
      guestId: m.guestId,
      by: m.by,
      sheetName: r.name,
      phoneTail: tail(r.phone),
      answerText: r.answerText,
      answer: r.answer,
      delivery: r.delivery,
      from: null,
      to: null,
      flag: false,
    };
    if (!m.guestId) return { ...base, group: "not_found", reason: m.reason };
    const g = byId.get(m.guestId)!;
    const from = g.status;
    if (r.delivery === "failed") return { ...base, from, group: "unclear", reason: "delivery_failed", flag: true };
    if (r.answer === "unclear") return { ...base, from, group: "unclear", reason: "unclear_answer", flag: true };
    if (r.answer === "none") return { ...base, from, group: "no_answer", reason: null };
    const to: Status = r.answer;
    if (from === to) return { ...base, from, to, group: "already", reason: null };
    const conflict = isConflict(g, to);
    return { ...base, from, to, group: conflict ? "conflict" : "change", reason: conflict };
  });
  const rowsOf = new Map<string, PlanRow[]>();
  for (const p of first) if (p.guestId) rowsOf.set(p.guestId, [...(rowsOf.get(p.guestId) ?? []), p]);
  for (const list of rowsOf.values()) {
    if (list.length < 2) continue;
    const answered = list.filter((p) => p.group !== "no_answer");
    const meanings = new Set(answered.map((p) => (p.group === "unclear" ? `u:${p.reason}` : p.to)));
    if (meanings.size > 1) {
      for (const p of answered) Object.assign(p, { group: "unclear", reason: "answers_differ", to: null, flag: true });
      continue;
    }
    const standingRow = answered[0] ?? list[0]!;
    for (const p of list) if (p !== standingRow) Object.assign(p, { group: "already", reason: "repeated", flag: false });
  }
  return first;
}

export type SenderSummary = Record<SenderGroup, number> & { read: number; flags: number };

export function summarizeSender(plan: readonly PlanRow[]): SenderSummary {
  const s: SenderSummary = { read: plan.length, change: 0, already: 0, conflict: 0, unclear: 0, no_answer: 0, not_found: 0, flags: 0 };
  for (const p of plan) {
    s[p.group]++;
    if (p.flag) s.flags++;
  }
  return s;
}

export function commitPlan(
  plan: readonly PlanRow[],
  ticked: ReadonlySet<number>,
): {
  changes: { guestId: string; from: Status; to: Status; row: number }[];
  flags: { guestId: string; row: number }[];
  untickedConflicts: number;
} {
  const changes: { guestId: string; from: Status; to: Status; row: number }[] = [];
  const flags: { guestId: string; row: number }[] = [];
  const seen = new Set<string>();
  const flagged = new Set<string>();
  let untickedConflicts = 0;
  for (const p of plan) {
    if (!p.guestId) continue;
    if ((p.group === "change" || (p.group === "conflict" && ticked.has(p.row))) && p.from && p.to && !seen.has(p.guestId)) {
      seen.add(p.guestId);
      changes.push({ guestId: p.guestId, from: p.from, to: p.to, row: p.row });
    } else if (p.group === "conflict") untickedConflicts++;
    if (p.flag && !flagged.has(p.guestId)) {
      flagged.add(p.guestId);
      flags.push({ guestId: p.guestId, row: p.row });
    }
  }
  return { changes, flags, untickedConflicts };
}

export const planGuestName = (g: Pick<PlanGuest, "honorific" | "name">) => addressName(g.honorific, g.name);
