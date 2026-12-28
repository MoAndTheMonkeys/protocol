import { seatLabels, type SeatNumbering } from "@protocol/domain";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { migratedDb, type RawDb, type StandInHooks } from "./standInD1.ts";
import { adminApp, jsonOrTextCaller } from "./adminApp.ts";

const T = 1_800_000_000_000;

export const deeper = (runs: number) => runs * Math.max(1, Number(process.env.INVARIANTS_DEEP ?? 1) || 1);

export function invariantsWorld(guestSeats: readonly number[]) {
  const { raw, db, hooks } = migratedDb();
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'جهة تجريبية', 'o1', ${T})`);
  raw.exec(
    `INSERT INTO event (id, org_id, name_ar, status, starts_on, created_at, updated_at) VALUES ('e1', 'o1', 'حفل تجريبي', 'active', '2027-01-10', ${T}, ${T})`,
  );
  guestSeats.forEach((seats, i) =>
    raw.exec(
      `INSERT INTO guest (id, org_id, event_id, name, name_key, phone, seats, status, version, created_at, updated_at) VALUES ('g${i}', 'o1', 'e1', 'ضيف ${i}', 'ضيف ${i}', '05209900${String(i).padStart(2, "0")}', ${seats}, 'confirmed', 1, ${T}, ${T})`,
    ),
  );
  const call = jsonOrTextCaller(mountMemberRoutes(adminApp(db)));
  return { raw, hooks, call, guestIds: guestSeats.map((_, i) => `g${i}`) };
}

export type World = ReturnType<typeof invariantsWorld>;

type ZoneRow = { id: string; seats: number; prefix: string | null; seatFrom: number | null; seatTo: number | null };
type PlaceRow = { guestId: string; zoneId: string; sessionKey: string; seatNos: string; seats: number };

function zonesNow(raw: RawDb): ZoneRow[] {
  return raw
    .prepare("SELECT id, seats, seat_prefix AS prefix, seat_from AS seatFrom, seat_to AS seatTo FROM zone ORDER BY id")
    .all() as ZoneRow[];
}

function livePlacesNow(raw: RawDb): PlaceRow[] {
  return raw
    .prepare(
      "SELECT p.guest_id AS guestId, p.zone_id AS zoneId, p.session_key AS sessionKey, p.seat_nos AS seatNos, g.seats AS seats FROM placement p JOIN guest g ON g.id = p.guest_id WHERE p.removed_at IS NULL",
    )
    .all() as PlaceRow[];
}

const numberingOf = (z: ZoneRow): SeatNumbering | null =>
  z.seatFrom !== null && z.seatTo !== null ? { prefix: z.prefix ?? "", from: z.seatFrom, to: z.seatTo } : null;

export function seatsGivenTwice(raw: RawDb): string[] {
  const holders = new Map<string, string[]>();
  for (const p of livePlacesNow(raw))
    for (const label of JSON.parse(p.seatNos) as string[]) {
      const key = `${p.zoneId}|${p.sessionKey}|${label}`;
      holders.set(key, [...(holders.get(key) ?? []), p.guestId]);
    }
  return [...holders].filter(([, guests]) => guests.length > 1).map(([key, guests]) => `${key} held by ${guests.join(",")}`);
}

export function seatsOutsideTheirZone(raw: RawDb): string[] {
  const zones = new Map(zonesNow(raw).map((z) => [z.id, z]));
  const out: string[] = [];
  for (const p of livePlacesNow(raw)) {
    const z = zones.get(p.zoneId);
    if (!z) {
      out.push(`${p.guestId} placed in a zone that is gone (${p.zoneId})`);
      continue;
    }
    const labels = new Set(seatLabels(numberingOf(z), z.seats));
    const held = JSON.parse(p.seatNos) as string[];
    for (const label of held) if (!labels.has(label)) out.push(`${p.guestId} holds ${label}, not a seat of ${z.id}`);
    if (held.length > p.seats) out.push(`${p.guestId} holds ${held.length} numbers for a party of ${p.seats}`);
  }
  return out;
}

export function overByZone(raw: RawDb): Map<string, number> {
  const held = new Map<string, number>();
  for (const p of livePlacesNow(raw)) {
    const key = `${p.zoneId}|${p.sessionKey}`;
    held.set(key, (held.get(key) ?? 0) + p.seats);
  }
  const seats = new Map(zonesNow(raw).map((z) => [z.id, z.seats]));
  return new Map([...held].map(([key, n]) => [key, Math.max(0, n - (seats.get(key.split("|")[0]!) ?? 0))]));
}

export type Versions = Map<string, number>;

export function versionsNow(raw: RawDb): Versions {
  const out: Versions = new Map();
  for (const table of ["guest", "placement", "arrival", "hall", "zone", "event", "person"]) {
    const rows = raw.prepare(`SELECT id, version FROM ${table}`).all() as { id: string; version: number }[];
    for (const r of rows) out.set(`${table}:${r.id}`, r.version);
  }
  return out;
}

export function versionsThatFell(before: Versions, after: Versions): string[] {
  return [...before].filter(([key, v]) => after.has(key) && after.get(key)! < v).map(([key, v]) => `${key} ${v} to ${after.get(key)}`);
}

export type Line = {
  id: string;
  guestId: string | null;
  field: string | null;
  action: string;
  oldValue: string | null;
  newValue: string | null;
};

export function linesNow(raw: RawDb): Line[] {
  return raw
    .prepare("SELECT id, guest_id AS guestId, field, action, old_value AS oldValue, new_value AS newValue FROM activity")
    .all() as Line[];
}

export function placementOwners(raw: RawDb): Map<string, string> {
  const rows = raw.prepare("SELECT id, guest_id AS guestId FROM placement").all() as { id: string; guestId: string }[];
  return new Map(rows.map((r) => [r.id, r.guestId]));
}

export function grownBy(before: Versions, after: Versions, table: string, owner: (id: string) => string | undefined) {
  const out = new Map<string, number>();
  for (const [key, v] of after) {
    if (!key.startsWith(`${table}:`)) continue;
    const id = key.slice(table.length + 1);
    const by = owner(id);
    if (by === undefined) continue;
    out.set(by, (out.get(by) ?? 0) + v - (before.get(key) ?? 0));
  }
  return out;
}

export async function racing<A, B>(
  hooks: StandInHooks,
  first: () => Promise<A>,
  second: (() => Promise<B>) | null,
): Promise<readonly [A, B | null]> {
  if (!second) return [await first(), null] as const;
  let secondAnswer: { value: B } | null = null;
  hooks.beforeBatch = async () => {
    secondAnswer = { value: await second() };
  };
  const firstAnswer = await first();
  hooks.beforeBatch = null;
  const landed = secondAnswer as { value: B } | null;
  return [firstAnswer, landed ? landed.value : await second()] as const;
}
