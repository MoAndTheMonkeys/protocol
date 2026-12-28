import { sameName } from "./eventTypes.ts";
import { latinDigits, leftToRightIsolate, nameKey, oneLine } from "./normalize.ts";
import type { Status } from "./status.ts";
import { HOUR_MS, riyadhDay } from "./autoTimes.ts";
import { NO_SESSION_KEY } from "./sessions.ts";

export const MAX_HALLS = 30;
export const MAX_ZONES_PER_HALL = 40;
export const MAX_HALL_SEATS = 20_000;
export const MAX_ZONE_SEATS = 5_000;
export const MAX_PLACE_GROUP = 200;
const MAX_NAME = 80;
const MAX_PREFIX = 6;
const MAX_SEAT_NO = 9_999;

const cleanName = (v: unknown) => oneLine(v, MAX_NAME);
const cleanEn = (v: unknown) => cleanName(v) || null;
const intIn = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null;

export type HallInput = { name: string; nameEn: string | null; seats: number };
export type HallMeta = Omit<HallInput, "seats">;
export type HallError = "name_required" | "name_taken" | "seats_invalid";

export function cleanHallMeta(
  input: unknown,
  others: readonly string[],
  own?: string,
): { ok: true; hall: HallMeta } | { ok: false; error: "name_required" | "name_taken" } {
  const r = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const name = cleanName(r.name);
  if (!name) return { ok: false, error: "name_required" };
  if (name !== own && others.some((o) => sameName(o, name))) return { ok: false, error: "name_taken" };
  return { ok: true, hall: { name, nameEn: cleanEn(r.nameEn) } };
}

export function cleanHall(
  input: unknown,
  others: readonly string[],
  own?: string,
): { ok: true; hall: HallInput } | { ok: false; error: HallError } {
  const meta = cleanHallMeta(input, others, own);
  if (!meta.ok) return meta;
  const seats = intIn((input as Record<string, unknown> | null)?.seats, 1, MAX_HALL_SEATS);
  if (seats === null) return { ok: false, error: "seats_invalid" };
  return { ok: true, hall: { ...meta.hall, seats } };
}

export type SeatNumbering = { prefix: string; from: number; to: number };

export type ZoneInput = { name: string; nameEn: string | null; seats: number; numbering: SeatNumbering | null; typeId: string | null };
export type ZoneError = "name_required" | "name_taken" | "seats_invalid" | "numbering_invalid" | "numbering_short";

export function seatRows(prefix: string): string[] {
  const m = /^([A-Z])-([A-Z])$/.exec(prefix);
  if (!m) return [prefix];
  const a = m[1]!.charCodeAt(0);
  const b = m[2]!.charCodeAt(0);
  if (b < a) return [];
  return Array.from({ length: b - a + 1 }, (_, i) => String.fromCharCode(a + i));
}

export function seatLabels(n: SeatNumbering | null | undefined, seats: number = MAX_ZONE_SEATS): string[] {
  if (!n) return [];
  const out: string[] = [];
  for (const row of seatRows(n.prefix)) {
    for (let i = n.from; i <= n.to; i++) {
      if (out.length >= seats) return out;
      out.push(`${row}${i}`);
    }
  }
  return out;
}

export const cleanSeatLabel = (v: unknown) =>
  latinDigits(String(v ?? ""))
    .replace(/\s+/g, "")
    .toUpperCase()
    .slice(0, MAX_PREFIX + 5);

export function cleanNumbering(
  value: unknown,
  seats: number,
): { ok: true; numbering: SeatNumbering | null } | { ok: false; error: "numbering_invalid" | "numbering_short" } {
  if (value === undefined || value === null) return { ok: true, numbering: null };
  if (typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "numbering_invalid" };
  const r = value as Record<string, unknown>;
  const prefix = latinDigits(String(r.prefix ?? ""))
    .replace(/\s+/g, "")
    .toUpperCase();
  if (prefix.length > MAX_PREFIX || /\d$/.test(prefix)) return { ok: false, error: "numbering_invalid" };
  const from = intIn(r.from, 1, MAX_SEAT_NO);
  const to = intIn(r.to, 1, MAX_SEAT_NO);
  if (from === null || to === null || to < from) return { ok: false, error: "numbering_invalid" };
  const rows = seatRows(prefix);
  if (!rows.length) return { ok: false, error: "numbering_invalid" };
  if (rows.length * (to - from + 1) < seats) return { ok: false, error: "numbering_short" };
  return { ok: true, numbering: { prefix, from, to } };
}

export function cleanZone(
  input: unknown,
  others: readonly string[],
  own?: string,
): { ok: true; zone: ZoneInput } | { ok: false; error: ZoneError } {
  const r = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const name = own !== undefined && (r.name === undefined || r.name === own) ? own : cleanName(r.name);
  if (!name) return { ok: false, error: "name_required" };
  if (name !== own && others.some((o) => sameName(o, name))) return { ok: false, error: "name_taken" };
  const seats = intIn(r.seats, 1, MAX_ZONE_SEATS);
  if (seats === null) return { ok: false, error: "seats_invalid" };
  const n = cleanNumbering(r.numbering, seats);
  if (!n.ok) return n;
  const typeId = typeof r.typeId === "string" && r.typeId.length <= 80 && r.typeId ? r.typeId : null;
  return { ok: true, zone: { name, nameEn: cleanEn(r.nameEn), seats, numbering: n.numbering, typeId } };
}

export function cleanOrder(value: unknown, current: readonly string[]): string[] | null {
  if (!Array.isArray(value) || value.length !== current.length) return null;
  if (!value.every((x) => typeof x === "string")) return null;
  const ids = value as string[];
  const set = new Set(ids);
  if (set.size !== ids.length || !current.every((id) => set.has(id))) return null;
  return ids;
}

export type PlacedGuest = {
  guestId: string;
  zoneId: string;
  seats: number;
  status: Status;
  deleted: boolean;
  seatNos: readonly string[];
};

export const isGap = (p: Pick<PlacedGuest, "status" | "deleted">) => p.deleted || p.status === "declined";

export type Usage = {
  capacity: number;
  used: number;
  gaps: number;
  held: number;
  free: number;
  over: number;
  guests: number;
  gapGuests: number;
};

function usageOf(capacity: number, placed: readonly PlacedGuest[]): Usage {
  let used = 0;
  let gaps = 0;
  let guests = 0;
  let gapGuests = 0;
  for (const p of placed) {
    if (isGap(p)) {
      gaps += p.seats;
      gapGuests++;
    } else {
      used += p.seats;
      guests++;
    }
  }
  const held = used + gaps;
  return { capacity, used, gaps, held, free: capacity - held, over: Math.max(0, held - capacity), guests, gapGuests };
}

export function zoneUsage(zones: readonly { id: string; seats: number }[], placed: readonly PlacedGuest[]): Map<string, Usage> {
  const by = new Map<string, PlacedGuest[]>();
  for (const p of placed) by.set(p.zoneId, [...(by.get(p.zoneId) ?? []), p]);
  return new Map(zones.map((z) => [z.id, usageOf(z.seats, by.get(z.id) ?? [])]));
}

export function hallUsage(hall: { seats: number }, zones: readonly { id: string; seats: number }[], perZone: ReadonlyMap<string, Usage>) {
  const sum = (k: keyof Usage) => zones.reduce((n, z) => n + (perZone.get(z.id)?.[k] ?? 0), 0);
  const held = sum("held");
  return {
    capacity: hall.seats,
    zoneSeats: zones.reduce((n, z) => n + z.seats, 0),
    used: sum("used"),
    gaps: sum("gaps"),
    held,
    free: hall.seats - held,
    over: Math.max(0, held - hall.seats),
    guests: sum("guests"),
    gapGuests: sum("gapGuests"),
    overZones: zones.filter((z) => (perZone.get(z.id)?.over ?? 0) > 0).map((z) => z.id),
    zonesOverHall: zones.reduce((n, z) => n + z.seats, 0) > hall.seats,
  };
}

export function sessionTotals(
  halls: readonly { capacity: number; used: number; gaps: number; held: number; over: number; guests: number; gapGuests: number }[],
) {
  const sum = (k: "capacity" | "used" | "gaps" | "held" | "guests" | "gapGuests") => halls.reduce((n, h) => n + h[k], 0);
  return {
    capacity: sum("capacity"),
    used: sum("used"),
    gaps: sum("gaps"),
    held: sum("held"),
    free: sum("capacity") - sum("held"),
    guests: sum("guests"),
    gapGuests: sum("gapGuests"),
    overHalls: halls.filter((h) => h.over > 0).length,
  };
}

export type PlaceItem = { guestId: string; version: number };

export type PlaceGuest = {
  id: string;
  seats: number;
  status: Status;
  deleted: boolean;
  current: { zoneId: string; version: number; seatNos: readonly string[] } | null;
  offVersion?: number | null;
};

export type PlaceZone = { id: string; seats: number; numbering: SeatNumbering | null };

export type PlaceRow = { guestId: string; seatNos: string[]; seats: number; current: PlaceGuest["current"] };

export type PlaceError =
  | "items_invalid"
  | "too_many"
  | "duplicate_guest"
  | "guest_not_found"
  | "guest_declined"
  | "stale"
  | "over_capacity"
  | "seat_numbers_invalid"
  | "seat_numbers_group"
  | "seat_numbers_too_many"
  | "seat_taken";

export type PlaceResult =
  | { ok: true; rows: PlaceRow[]; over: number }
  | { ok: false; error: PlaceError; guestIds?: string[]; free?: number; need?: number; over?: number };

export function cleanPlaceItems(
  value: unknown,
): { ok: true; items: PlaceItem[] } | { ok: false; error: "items_invalid" | "too_many" | "duplicate_guest" } {
  if (!Array.isArray(value) || !value.length) return { ok: false, error: "items_invalid" };
  if (value.length > MAX_PLACE_GROUP) return { ok: false, error: "too_many" };
  const items: PlaceItem[] = [];
  for (const x of value) {
    const r = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const version = intIn(r.version ?? 0, 0, Number.MAX_SAFE_INTEGER);
    if (typeof r.guestId !== "string" || !r.guestId || r.guestId.length > 80 || version === null)
      return { ok: false, error: "items_invalid" };
    items.push({ guestId: r.guestId, version });
  }
  if (new Set(items.map((i) => i.guestId)).size !== items.length) return { ok: false, error: "duplicate_guest" };
  return { ok: true, items };
}

export function staleItems(items: readonly PlaceItem[], guests: ReadonlyMap<string, PlaceGuest>): string[] {
  return items
    .filter((i) => {
      const g = guests.get(i.guestId);
      if (g?.current) return g.current.version !== i.version;
      return i.version !== 0 && i.version !== (g?.offVersion ?? null);
    })
    .map((i) => i.guestId);
}

export function allocateSeats(
  labels: readonly string[],
  taken: ReadonlySet<string>,
  need: number,
  numbering: SeatNumbering | null,
): string[] {
  return seatAllocator(labels, taken, numbering).take(need);
}

class FreeSeatRuns {
  private readonly leaves: number;
  private readonly head: Int32Array;
  private readonly tail: Int32Array;
  private readonly longest: Int32Array;
  private readonly canJoin: Uint8Array;

  constructor(free: readonly boolean[], rowOf?: readonly string[]) {
    this.leaves = 2 ** Math.ceil(Math.log2(Math.max(1, free.length)));
    this.head = new Int32Array(2 * this.leaves);
    this.tail = new Int32Array(2 * this.leaves);
    this.longest = new Int32Array(2 * this.leaves);
    this.canJoin = new Uint8Array(this.leaves);
    free.forEach((vacant, i) => {
      if (vacant) this.head[this.leaves + i] = this.tail[this.leaves + i] = this.longest[this.leaves + i] = 1;
    });
    for (let half = 1; half < this.leaves; half *= 2) {
      const first = this.leaves / (half * 2);
      for (let node = first; node < 2 * first; node++) {
        const middle = (node - first) * 2 * half + half;
        this.canJoin[node] = Number(!rowOf || rowOf[middle - 1] === rowOf[middle]);
        this.update(node, half);
      }
    }
  }

  private update(node: number, half: number) {
    const left = 2 * node;
    const right = left + 1;
    const headLeft = this.head[left]!;
    const headRight = this.head[right]!;
    const tailLeft = this.tail[left]!;
    const tailRight = this.tail[right]!;
    const join = this.canJoin[node];
    this.head[node] = join && headLeft === half ? headLeft + headRight : headLeft;
    this.tail[node] = join && tailRight === half ? tailRight + tailLeft : tailRight;
    this.longest[node] = Math.max(this.longest[left]!, this.longest[right]!, join ? tailLeft + headRight : 0);
  }

  first(need: number): number | null {
    if (this.longest[1]! < need) return null;
    let start = 0;
    let node = 1;
    for (let half = this.leaves / 2; half >= 1; half /= 2) {
      const left = node * 2;
      if (this.longest[left]! >= need) {
        node = left;
      } else {
        if (this.canJoin[node] && this.tail[left]! + this.head[left + 1]! >= need) return start + half - this.tail[left]!;
        start += half;
        node = left + 1;
      }
    }
    return start;
  }

  remove(i: number) {
    let node = this.leaves + i;
    this.head[node] = this.tail[node] = this.longest[node] = 0;
    for (let half = 1; node > 1; half *= 2) {
      node >>= 1;
      this.update(node, half);
    }
  }
}

export function seatAllocator(labels: readonly string[], taken: Iterable<string>, numbering: SeatNumbering | null) {
  const used = new Set(taken);
  const vacant = labels.map((label) => !used.has(label));
  let free = vacant.filter(Boolean).length;
  const acrossRows = new FreeSeatRuns(vacant);
  const rows = numbering ? seatRows(numbering.prefix) : [];
  const inOneRow =
    rows.length > 1
      ? new FreeSeatRuns(
          vacant,
          labels.map((label) => rows.find((r) => label.startsWith(r) && /^\d+$/.test(label.slice(r.length))) ?? ""),
        )
      : acrossRows;
  const takeAt = (i: number) => {
    acrossRows.remove(i);
    if (inOneRow !== acrossRows) inOneRow.remove(i);
    free--;
    return labels[i]!;
  };
  return {
    take(requested: number, allowPartial = false): string[] {
      const need = allowPartial ? Math.min(requested, free) : requested;
      if (need <= 0 || free < need) return [];
      const at = inOneRow.first(need) ?? acrossRows.first(need);
      return Array.from({ length: need }, (_, i) => takeAt(at === null ? acrossRows.first(1)! : at + i));
    },
  };
}

export function planPlacement(args: {
  zone: PlaceZone;
  items: readonly PlaceItem[];
  guests: ReadonlyMap<string, PlaceGuest>;
  others: readonly PlacedGuest[];
  allowOver: boolean;
  seatNos?: readonly string[] | null;
}): PlaceResult {
  const { zone, items, guests, others, allowOver } = args;
  const missing = items
    .filter((i) => {
      const g = guests.get(i.guestId);
      return !g || g.deleted;
    })
    .map((i) => i.guestId);
  if (missing.length) return { ok: false, error: "guest_not_found", guestIds: missing };
  const declined = items.filter((i) => guests.get(i.guestId)!.status === "declined").map((i) => i.guestId);
  if (declined.length) return { ok: false, error: "guest_declined", guestIds: declined };
  const stale = staleItems(items, guests);
  if (stale.length) return { ok: false, error: "stale", guestIds: stale };

  const othersHeld = others.reduce((n, p) => n + p.seats, 0);
  const need = items.reduce((n, i) => n + guests.get(i.guestId)!.seats, 0);
  const free = zone.seats - othersHeld;
  const over = Math.max(0, othersHeld + need - zone.seats);
  const all = items.map((i) => guests.get(i.guestId)!);
  const here = all.flatMap((g) => (g.current?.zoneId === zone.id ? [{ guest: g, held: g.current.seatNos }] : []));
  const alreadyHere = here.reduce((n, { guest, held }) => n + (zone.numbering ? Math.min(guest.seats, held.length) : guest.seats), 0);
  const nothingGrows = alreadyHere >= need;
  if (over > 0 && !allowOver && !nothingGrows) return { ok: false, error: "over_capacity", free: Math.max(0, free), need, over };

  const labels = seatLabels(zone.numbering, zone.seats);
  const taken = new Set(others.flatMap((p) => p.seatNos));
  const rows: PlaceRow[] = [];
  if (args.seatNos && args.seatNos.length) {
    if (items.length !== 1) return { ok: false, error: "seat_numbers_group" };
    const g = guests.get(items[0]!.guestId)!;
    const wanted = args.seatNos.map(cleanSeatLabel);
    const known = new Set(labels);
    if (!zone.numbering || new Set(wanted).size !== wanted.length || wanted.some((l) => !known.has(l)))
      return { ok: false, error: "seat_numbers_invalid" };
    if (wanted.length > g.seats) return { ok: false, error: "seat_numbers_too_many" };
    const clash = wanted.filter((l) => taken.has(l));
    if (clash.length) return { ok: false, error: "seat_taken" };
    return { ok: true, rows: [{ guestId: g.id, seatNos: wanted, seats: g.seats, current: g.current }], over };
  }
  const push = (g: PlaceGuest, seatNos: string[]) => {
    rows.push({ guestId: g.id, seatNos, seats: g.seats, current: g.current });
  };
  if (!zone.numbering) {
    for (const { guest } of here) push(guest, []);
    for (const guest of all) if (guest.current?.zoneId !== zone.id) push(guest, []);
    return { ok: true, rows, over };
  }
  const known = new Set(labels);
  const partial = over > 0;
  const reseated: { guest: PlaceGuest; kept: string[] }[] = [];
  for (const { guest, held } of here.sort((a, b) => labelOrder.compare(a.held[0] ?? "", b.held[0] ?? ""))) {
    const usable = held.filter((label) => known.has(label) && !taken.has(label));
    const kept = partial || usable.length >= guest.seats ? usable.slice(0, guest.seats) : [];
    kept.forEach((label) => taken.add(label));
    if (kept.length === guest.seats) push(guest, kept);
    else reseated.push({ guest, kept });
  }
  const numbers = seatAllocator(labels, taken, zone.numbering);
  const coming = all.filter((g) => g.current?.zoneId !== zone.id).map((guest) => ({ guest, kept: [] }));
  for (const { guest, kept } of [...reseated, ...coming]) {
    const assigned = [...kept, ...numbers.take(guest.seats - kept.length, partial)];
    const numberedHere = guest.current?.zoneId === zone.id && guest.current.seatNos.length > 0;
    if (!assigned.length && (numberedHere || !partial)) return { ok: false, error: "seat_taken" };
    push(guest, assigned);
  }
  return { ok: true, rows, over };
}

export function seatRuns(nos: readonly string[]): string[] {
  const parts = (l: string) => {
    const m = /^(.*?)(\d+)$/.exec(l);
    return m ? { row: m[1]!, n: Number(m[2]) } : { row: l, n: Number.NaN };
  };
  const sorted = [...nos].sort((a, b) => labelOrder.compare(a, b));
  const runs: { first: string; last: string }[] = [];
  for (const l of sorted) {
    const run = runs.at(-1);
    const p = parts(l);
    const q = run ? parts(run.last) : null;
    if (run && q && q.row === p.row && q.n + 1 === p.n) run.last = l;
    else runs.push({ first: l, last: l });
  }
  return runs.map((r) => (r.first === r.last ? r.first : `${r.first}-${r.last}`));
}
const labelOrder = new Intl.Collator("en", { numeric: true });

export const seatList = (nos: readonly string[], sep: string) => seatRuns(nos).map(leftToRightIsolate).join(sep);

export function planUnplace(
  items: readonly PlaceItem[],
  guests: ReadonlyMap<string, PlaceGuest>,
): { ok: true; guestIds: string[] } | { ok: false; error: "not_placed" | "stale"; guestIds: string[] } {
  const notPlaced = items.filter((i) => !guests.get(i.guestId)?.current).map((i) => i.guestId);
  if (notPlaced.length) return { ok: false, error: "not_placed", guestIds: notPlaced };
  const stale = staleItems(items, guests);
  if (stale.length) return { ok: false, error: "stale", guestIds: stale };
  return { ok: true, guestIds: items.map((i) => i.guestId) };
}

export function zoneRemoval(
  placedGuests: number,
  opts: { moveTo: string | null; confirm: boolean },
): { ok: true; action: "none" | "move" | "unplace" } | { ok: false; error: "zone_in_use"; guests: number } {
  if (!placedGuests) return { ok: true, action: "none" };
  if (opts.moveTo) return { ok: true, action: "move" };
  if (opts.confirm) return { ok: true, action: "unplace" };
  return { ok: false, error: "zone_in_use", guests: placedGuests };
}

const MIN_DIGITS_TO_SHOW_LAST_FOUR = 7;

export function lastFour(phone: string | null | undefined): string | null {
  const d = latinDigits(String(phone ?? "")).replace(/\D/g, "");
  return d.length >= MIN_DIGITS_TO_SHOW_LAST_FOUR ? d.slice(-4) : null;
}

const collator = new Intl.Collator(["ar", "en"], { sensitivity: "base", numeric: true });

export function compareNames(a: string, b: string): number {
  return collator.compare(nameKey(a), nameKey(b)) || collator.compare(a, b);
}

export type DoorSortable = { name: string; zoneSort: number | null; zoneName: string | null };

export function doorOrder<T extends DoorSortable>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.zoneSort === null && b.zoneSort !== null) return 1;
    if (b.zoneSort === null && a.zoneSort !== null) return -1;
    return (a.zoneSort ?? 0) - (b.zoneSort ?? 0) || collator.compare(a.zoneName ?? "", b.zoneName ?? "") || compareNames(a.name, b.name);
  });
}

type SessionGuest = { status: Status; deleted: boolean; sessionId: string | null };

export const onDoorList = (g: SessionGuest, sessionId: string | null, placedInThatSession: boolean): boolean =>
  placedInThatSession
    ? !isGap(g)
    : !g.deleted && g.status === "confirmed" && (sessionId === null || g.sessionId === sessionId || g.sessionId === null);

export function noSeatYet<T extends SessionGuest & { id: string; name: string }>(
  guests: readonly T[],
  sessionId: string | null,
  placedIds: ReadonlySet<string>,
): T[] {
  return guests.filter((g) => !placedIds.has(g.id) && onDoorList(g, sessionId, false)).sort((a, b) => compareNames(a.name, b.name));
}

type ArrivalTally = { guests: number; seats: number };
export type ArrivalSummary = {
  sessions: { sessionId: string | null; name: string | null; arrived: ArrivalTally; expected: ArrivalTally }[];
  arrived: ArrivalTally;
  expected: ArrivalTally;
};

export function arrivalSummary(
  sessions: readonly { id: string; name: string }[],
  guests: readonly (SessionGuest & { id: string; seats: number })[],
  places: readonly { guestId: string; sessionKey: string }[],
  arrivals: readonly { guestId: string; sessionKey: string; seats: number }[],
): ArrivalSummary {
  const live = guests.filter((g) => !g.deleted);
  const seatsOf = (ids: ReadonlySet<string>) => live.reduce((n, g) => n + (ids.has(g.id) ? g.seats : 0), 0);
  const doors = sessions.length
    ? sessions.map((x) => ({ key: x.id, sessionId: x.id as string | null, name: x.name as string | null }))
    : [{ key: NO_SESSION_KEY, sessionId: null, name: null }];
  const everArrived = new Set<string>();
  const everExpected = new Set<string>();
  const rows = doors.map((door) => {
    const placed = new Set(places.filter((p) => p.sessionKey === door.key).map((p) => p.guestId));
    const admitted = new Map(arrivals.filter((a) => a.sessionKey === door.key && a.seats > 0).map((a) => [a.guestId, a.seats]));
    const arrived = live.filter((g) => admitted.has(g.id));
    const expected = new Set(live.filter((g) => admitted.has(g.id) || onDoorList(g, door.sessionId, placed.has(g.id))).map((g) => g.id));
    for (const g of arrived) everArrived.add(g.id);
    for (const id of expected) everExpected.add(id);
    return {
      sessionId: door.sessionId,
      name: door.name,
      arrived: { guests: arrived.length, seats: arrived.reduce((n, g) => n + admitted.get(g.id)!, 0) },
      expected: { guests: expected.size, seats: seatsOf(expected) },
    };
  });
  return {
    sessions: rows,
    arrived: { guests: everArrived.size, seats: rows.reduce((n, r) => n + r.arrived.seats, 0) },
    expected: { guests: everExpected.size, seats: seatsOf(everExpected) },
  };
}

export function cleanArrival(value: unknown, partySeats: number): { ok: true; seats: number } | { ok: false; error: "seats_invalid" } {
  const seats = intIn(value, 0, Math.max(1, partySeats));
  return seats === null ? { ok: false, error: "seats_invalid" } : { ok: true, seats };
}

export const DOOR_GRACE_HOURS = 6;

export function onEventDay(startsOn: string | null | undefined, now: number): boolean {
  if (!startsOn) return false;
  return riyadhDay(now) === startsOn || riyadhDay(now - DOOR_GRACE_HOURS * HOUR_MS) === startsOn;
}

export const doorOpenFor = (role: string | null | undefined, startsOn: string | null | undefined, now: number): boolean =>
  role !== "door" || onEventDay(startsOn, now);

export function doorLanding(events: readonly { id: string; startsOn: string | null }[], now: number, last: string | null): string | null {
  const open = events.filter((e) => onEventDay(e.startsOn, now));
  if (open.length) return (open.find((e) => e.id === last) ?? open[0]!).id;
  const today = riyadhDay(now);
  const ahead = events.filter((e) => e.startsOn !== null && e.startsOn > today).sort((a, b) => a.startsOn!.localeCompare(b.startsOn!));
  return ahead[0]?.id ?? events.find((e) => e.id === last)?.id ?? null;
}
