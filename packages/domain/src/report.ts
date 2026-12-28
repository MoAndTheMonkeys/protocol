import { rankOf, type RankClass } from "./honorifics.ts";
import { PENDING_STATUSES, type Status } from "./status.ts";
import type { DetailDef, DetailValue, DetailValues } from "./details.ts";

export type ReportGuest = {
  id: string;
  honorific: string | null;
  name: string;
  position: string | null;
  entity: string | null;
  typeId: string | null;
  status: Status;
  sessionId: string | null;
  seats: number;
  stars: number;
  details?: DetailValues;
};

export type ReportSession = { id: string; name: string };
export type ReportType = { id: string; name: string };

export type Report = {
  totalGuests: number;
  totalSeats: number;
  confirmed: number;
  confirmedSeats: number;
  declined: number;
  pending: number;
  confirmationRate: number;
  answeredRate: number;
  byStatus: Record<Status, number>;
  bySession: { id: string | null; name: string | null; confirmed: number; seats: number }[];
  byType: { id: string | null; name: string | null; total: number; confirmed: number; seats: number }[];
  byRank: { rank: RankClass; total: number; confirmed: number }[];
  largestDelegations: ReportGuest[];
  confirmedBySession: { id: string | null; name: string | null; guests: ReportGuest[] }[];
  declinedList: ReportGuest[];
  pendingList: ReportGuest[];
};

const percentOneDecimal = (n: number, d: number) => (d === 0 ? 0 : Math.round((n / d) * 1000) / 10);

const byImportance = (a: ReportGuest, b: ReportGuest) => b.stars - a.stars || b.seats - a.seats || a.name.localeCompare(b.name, "ar");

export function computeReport(guests: ReportGuest[], sessions: ReportSession[], types: ReportType[]): Report {
  const byStatus = { not_called: 0, no_answer: 0, confirmed: 0, declined: 0, tentative: 0 } as Record<Status, number>;
  for (const g of guests) byStatus[g.status]++;
  const confirmedGuests = guests.filter((g) => g.status === "confirmed");
  const pendingGuests = guests.filter((g) => PENDING_STATUSES.includes(g.status));

  const sessionName = new Map(sessions.map((s) => [s.id, s.name]));
  const typeName = new Map(types.map((t) => [t.id, t.name]));

  const sessionIds: (string | null)[] = [...sessions.map((s) => s.id)];
  if (confirmedGuests.some((g) => !g.sessionId || !sessionName.has(g.sessionId))) sessionIds.push(null);
  const bySession = sessionIds.map((id) => {
    const inIt = confirmedGuests.filter((g) => (id === null ? !g.sessionId || !sessionName.has(g.sessionId) : g.sessionId === id));
    return { id, name: id ? (sessionName.get(id) ?? null) : null, confirmed: inIt.length, seats: inIt.reduce((s, g) => s + g.seats, 0) };
  });

  const typeIds: (string | null)[] = [...types.map((t) => t.id)];
  if (guests.some((g) => !g.typeId || !typeName.has(g.typeId))) typeIds.push(null);
  const byType = typeIds.map((id) => {
    const inIt = guests.filter((g) => (id === null ? !g.typeId || !typeName.has(g.typeId) : g.typeId === id));
    const conf = inIt.filter((g) => g.status === "confirmed");
    return {
      id,
      name: id ? (typeName.get(id) ?? null) : null,
      total: inIt.length,
      confirmed: conf.length,
      seats: conf.reduce((s, g) => s + g.seats, 0),
    };
  });

  const rankMap = new Map<RankClass, { total: number; confirmed: number }>();
  for (const g of guests) {
    const r = rankOf(g.honorific, g.position);
    const e = rankMap.get(r) ?? { total: 0, confirmed: 0 };
    e.total++;
    if (g.status === "confirmed") e.confirmed++;
    rankMap.set(r, e);
  }
  const rankOrder: RankClass[] = ["royal", "minister", "council", "military", "religious", "professional", "none"];
  const byRank = rankOrder.filter((r) => rankMap.has(r)).map((r) => ({ rank: r, ...rankMap.get(r)! }));

  return {
    totalGuests: guests.length,
    totalSeats: guests.reduce((s, g) => s + g.seats, 0),
    confirmed: confirmedGuests.length,
    confirmedSeats: confirmedGuests.reduce((s, g) => s + g.seats, 0),
    declined: byStatus.declined,
    pending: pendingGuests.length,
    confirmationRate: percentOneDecimal(confirmedGuests.length, guests.length),
    answeredRate: percentOneDecimal(byStatus.confirmed + byStatus.declined, guests.length),
    byStatus,
    bySession,
    byType,
    byRank,
    largestDelegations: [...confirmedGuests]
      .filter((g) => g.seats > 1)
      .sort((a, b) => b.seats - a.seats || byImportance(a, b))
      .slice(0, 5),
    confirmedBySession: bySession.map((s) => ({
      id: s.id,
      name: s.name,
      guests: confirmedGuests
        .filter((g) => (s.id === null ? !g.sessionId || !sessionName.has(g.sessionId) : g.sessionId === s.id))
        .sort(byImportance),
    })),
    declinedList: guests.filter((g) => g.status === "declined").sort(byImportance),
    pendingList: pendingGuests.sort(byImportance),
  };
}

export type DetailBreakdownRow = { value: DetailValue | null; total: number; confirmed: number; seats: number };

export function detailBreakdown(guests: ReportGuest[], def: Pick<DetailDef, "id" | "kind" | "choices">): DetailBreakdownRow[] {
  if (def.kind !== "choice" && def.kind !== "yesno") return [];
  const values: (DetailValue | null)[] = def.kind === "choice" ? [...def.choices] : [true, false];
  const rows = values.map((value) => ({ value, total: 0, confirmed: 0, seats: 0 }));
  const none = { value: null as DetailValue | null, total: 0, confirmed: 0, seats: 0 };
  for (const g of guests) {
    const v = g.details?.[def.id];
    const row = (v === undefined ? undefined : rows.find((r) => r.value === v)) ?? none;
    row.total++;
    if (g.status === "confirmed") {
      row.confirmed++;
      row.seats += g.seats;
    }
  }
  return none.total ? [...rows, none] : rows;
}
