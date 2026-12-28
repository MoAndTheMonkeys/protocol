type Row = { exists: boolean; ver: number; live: boolean; seats: ReadonlySet<string> };
type Request = {
  g: string;
  existed: boolean;
  ver: number;
  live: boolean;
  party: number;
  allowOver: boolean;
  checkFit: boolean;
  over: number;
  choices: readonly ReadonlySet<string>[];
};
export type SeatsModel = {
  cap: number;
  numbered: boolean;
  labels: readonly string[];
  maxParty: number;
  party: Readonly<Record<string, number>>;
  declined: Readonly<Record<string, boolean>>;
  row: Readonly<Record<string, Row>>;
  pending: Readonly<Record<string, Request | null>>;
  overAgreed: boolean;
};

const NO_ROW: Row = { exists: false, ver: 0, live: false, seats: new Set() };

export function Init(args: {
  cap: number;
  numbered?: boolean;
  maxParty: number;
  party: Record<string, number>;
  actors: readonly string[];
}): SeatsModel {
  const guests = Object.keys(args.party);
  const numbered = args.numbered ?? true;
  return {
    cap: args.cap,
    numbered,
    labels: numbered ? Array.from({ length: args.cap }, (_, i) => String(i + 1)) : [],
    maxParty: args.maxParty,
    party: { ...args.party },
    declined: Object.fromEntries(guests.map((g) => [g, false])),
    row: Object.fromEntries(guests.map((g) => [g, NO_ROW])),
    pending: Object.fromEntries(args.actors.map((a) => [a, null])),
    overAgreed: false,
  };
}

export const Guests = (m: SeatsModel) => Object.keys(m.party);
export const Placed = (m: SeatsModel) => Guests(m).filter((g) => m.row[g]!.live);
const Others = (m: SeatsModel, g: string) => Placed(m).filter((h) => h !== g);
const HeldBy = (m: SeatsModel, guests: readonly string[]) => guests.reduce((n, g) => n + m.party[g]!, 0);
export const Held = (m: SeatsModel) => HeldBy(m, Placed(m));
const LabelsOf = (m: SeatsModel, guests: readonly string[]) => new Set(guests.flatMap((g) => [...m.row[g]!.seats]));

const subsetsOfSize = (xs: readonly string[], n: number): string[][] =>
  n === 0 ? [[]] : xs.flatMap((x, i) => subsetsOfSize(xs.slice(i + 1), n - 1).map((rest) => [x, ...rest]));

function PlanSeats(m: SeatsModel, g: string, partial: boolean): ReadonlySet<string>[] {
  if (!m.numbered) return [new Set()];
  const taken = LabelsOf(m, Others(m, g));
  const free = m.labels.filter((l) => !taken.has(l));
  const want = partial ? Math.min(m.party[g]!, free.length) : m.party[g]!;
  return subsetsOfSize(free, want).map((s) => new Set(s));
}

const keepOverAgreed = (m: SeatsModel, agreed: boolean): SeatsModel => ({ ...m, overAgreed: Held(m) > m.cap && agreed });

export function Plan(m: SeatsModel, a: string, g: string, allowOver: boolean): SeatsModel | null {
  const row = m.row[g]!;
  if ((m.pending[a] ?? null) !== null || m.declined[g]) return null;
  const need = m.party[g]!;
  const over = Math.max(0, HeldBy(m, Others(m, g)) + need - m.cap);
  const alreadyHere = !row.live ? 0 : m.numbered ? Math.min(need, row.seats.size) : need;
  if (!(over === 0 || allowOver || alreadyHere >= need)) return null;
  const choices = PlanSeats(m, g, over > 0).filter((s) => !m.numbered || s.size > 0 || (over > 0 && !(row.live && row.seats.size > 0)));
  if (!choices.length) return null;
  const request: Request = {
    g,
    existed: row.exists,
    ver: row.ver,
    live: row.live,
    party: need,
    allowOver,
    checkFit: !allowOver && over === 0,
    over,
    choices,
  };
  return { ...m, pending: { ...m.pending, [a]: request } };
}

type BatchCheck = "at" | "partyAsRead" | "fits" | "seatsFree";

function batchChecks(m: SeatsModel, p: Request, seats: ReadonlySet<string>): Record<BatchCheck, boolean> {
  const row = m.row[p.g]!;
  const othersHold = LabelsOf(m, Others(m, p.g));
  return {
    at: p.existed ? row.exists && row.ver === p.ver && row.live === p.live : !row.exists,
    partyAsRead: m.party[p.g] === p.party && !m.declined[p.g],
    fits: !p.checkFit || HeldBy(m, Others(m, p.g)) + p.party <= m.cap,
    seatsFree: seats.size === 0 || [...seats].every((l) => !othersHold.has(l)),
  };
}

export function Batch(m: SeatsModel, a: string, seats: ReadonlySet<string>): { model: SeatsModel; landed: boolean } | null {
  const p = m.pending[a];
  if (!p) return null;
  const done = { ...m, pending: { ...m.pending, [a]: null } };
  if (!Object.values(batchChecks(m, p, seats)).every(Boolean)) return { model: done, landed: false };
  const placed = { ...done, row: { ...m.row, [p.g]: { exists: true, ver: p.ver + 1, live: true, seats } } };
  return { model: keepOverAgreed(placed, m.overAgreed || p.allowOver), landed: true };
}

export function Unplace(m: SeatsModel, g: string): SeatsModel | null {
  const row = m.row[g]!;
  if (!row.live) return null;
  return keepOverAgreed({ ...m, row: { ...m.row, [g]: { ...row, live: false, ver: row.ver + 1 } } }, m.overAgreed);
}

export function GrowParty(m: SeatsModel, g: string): SeatsModel | null {
  if (m.party[g]! >= m.maxParty) return null;
  return keepOverAgreed({ ...m, party: { ...m.party, [g]: m.party[g]! + 1 } }, m.overAgreed || m.row[g]!.live);
}

export function ShrinkParty(m: SeatsModel, g: string, kept: ReadonlySet<string> | null): SeatsModel | null {
  const party = m.party[g]!;
  if (party <= 1) return null;
  const row = m.row[g]!;
  const trims = row.live && row.seats.size > party - 1;
  if (trims !== (kept !== null)) return null;
  if (kept && (kept.size !== party - 1 || ![...kept].every((l) => row.seats.has(l)))) return null;
  const shrunk = { ...m, party: { ...m.party, [g]: party - 1 } };
  const trimmed = kept ? { ...shrunk, row: { ...m.row, [g]: { ...row, seats: kept, ver: row.ver + 1 } } } : shrunk;
  return keepOverAgreed(trimmed, m.overAgreed);
}

export function Decline(m: SeatsModel, g: string): SeatsModel {
  return { ...m, declined: { ...m.declined, [g]: !m.declined[g] } };
}

export function GiveUp(m: SeatsModel, a: string): SeatsModel | null {
  return m.pending[a] ? { ...m, pending: { ...m.pending, [a]: null } } : null;
}

export const NoSeatGivenTwice = (m: SeatsModel) =>
  Placed(m).every((g) => Placed(m).every((h) => g === h || [...m.row[g]!.seats].every((l) => !m.row[h]!.seats.has(l))));
export const SeatsWithinParty = (m: SeatsModel) => Placed(m).every((g) => m.row[g]!.seats.size <= m.party[g]!);
export const ZoneNotOverUnlessAgreed = (m: SeatsModel) => Held(m) <= m.cap || m.overAgreed;
export const VersionsOnlyGrow = (before: SeatsModel, after: SeatsModel) =>
  Guests(before).every((g) => after.row[g]!.ver >= before.row[g]!.ver);

export const sameSeats = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((x) => b.has(x));
