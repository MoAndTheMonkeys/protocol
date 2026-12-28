import { useState } from "react";
import { hallUsage, isStatus, sessionTotals, zoneUsage, type Guest } from "@protocol/domain";
import { t } from "../../strings.ts";
import { ApiError } from "../../lib/api.ts";
import { placeGuests, unplaceGuests, type Board, type BoardZone, type Place, type SeatPlan, type useBoard } from "../../lib/seating.ts";
import { useToast } from "../../ui.tsx";

export type Seated = { guestId: string; version: number };
export type Pending = { items: Seated[]; zone: BoardZone; over: number; free: number; need: number; replace?: string };
type Seat = Pick<Place, "zoneId" | "seatNos">;
export const NOT_SEATED = 0;

function boardWithPlaces(board: Board, places: Board["places"]): Board {
  const rows = Object.values(places);
  const perZone = zoneUsage(
    board.halls.flatMap((h) => h.zones),
    rows.map(({ guest, ...p }) => ({
      guestId: p.guestId,
      zoneId: p.zoneId,
      seatNos: p.seatNos,
      seats: guest.seats,
      deleted: guest.deleted,
      status: isStatus(guest.status) ? guest.status : "not_called",
    })),
  );
  const arrivedByZone = new Map<string, number>();
  for (const p of rows) arrivedByZone.set(p.zoneId, (arrivedByZone.get(p.zoneId) ?? 0) + (p.arrival?.seats ?? 0));
  const halls = board.halls.map((h) => {
    const zones = h.zones.map((z) => ({ ...z, usage: { ...perZone.get(z.id)!, arrived: arrivedByZone.get(z.id) ?? 0 } }));
    return { ...h, zones, usage: { ...hallUsage(h, zones, perZone), arrived: zones.reduce((n, z) => n + z.usage.arrived, 0) } };
  });
  return {
    ...board,
    places,
    halls,
    totals: { ...sessionTotals(halls.map((h) => h.usage)), arrived: halls.reduce((n, h) => n + h.usage.arrived, 0) },
  };
}

const placedGuest = (g: Guest): Place["guest"] => ({
  honorific: g.honorific,
  name: g.name,
  position: g.position,
  typeId: g.typeId,
  status: g.status,
  seats: g.seats,
  sessionId: g.sessionId,
  stars: g.stars,
  deleted: false,
});

function writeError(error: unknown): string {
  const code = error instanceof ApiError ? error.code : "";
  if (code === "event_closed") return t.hallErr.event_closed;
  if (code === "seat_taken") return t.seatTaken;
  if (code === "stale" || code === "over_capacity") return t.seatStale;
  const offline = !(error instanceof ApiError) && (error instanceof TypeError || !navigator.onLine);
  return offline ? t.seatOffline : t.errorGeneric;
}

export function usePlacing({
  eventId,
  sessionId,
  board,
  places,
  guestById,
  canPlace,
  nameOf,
  onPlaced,
}: {
  eventId: string;
  sessionId: string | null;
  board: ReturnType<typeof useBoard>;
  places: Board["places"];
  guestById: ReadonlyMap<string, Guest>;
  canPlace: boolean;
  nameOf: (z: BoardZone) => string;
  onPlaced: () => void;
}) {
  const toast = useToast(canPlace);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const seatsOf = (id: string) => places[id]?.guest.seats ?? guestById.get(id)?.seats ?? 1;
  const seatsOfAll = (ids: readonly string[]) => ids.reduce((n, id) => n + seatsOf(id), 0);
  const reread = () => void board.query.refetch();

  async function place(zoneId: string, items: Seated[], allowOver: boolean) {
    const res = await placeGuests(eventId, { sessionId, zoneId, items, allowOver });
    board.patch((x) => {
      const next = { ...x.places };
      for (const r of res.placed) {
        const old = next[r.guestId];
        const known = guestById.get(r.guestId);
        const guest = old?.guest ?? (known && placedGuest(known));
        if (!guest || (old && old.version >= r.version)) continue;
        next[r.guestId] = { ...r, gap: false, guest, photoUrl: old?.photoUrl ?? null, arrival: old?.arrival ?? null };
      }
      return boardWithPlaces(x, next);
    });
    return res;
  }

  async function takeOff(id: string, version: number) {
    const { unplaced } = await unplaceGuests(eventId, { sessionId, items: [{ guestId: id, version }] });
    board.patch((x) => {
      const next = { ...x.places };
      for (const u of unplaced) if (next[u.guestId] && next[u.guestId]!.version < u.version) delete next[u.guestId];
      return boardWithPlaces(x, next);
    });
    return unplaced[0]?.version;
  }

  function askWhenOver(e: unknown, p: Pick<Pending, "items" | "zone" | "replace">): boolean {
    if (!(e instanceof ApiError) || e.code !== "over_capacity") return false;
    const { free = 0, need = 0, over = 0 } = e.body as { free?: number; need?: number; over?: number };
    setPending({ ...p, free, need, over });
    return true;
  }

  async function putBackIn(zone: BoardZone, items: Seated[], before: ReadonlyMap<string, Seat>) {
    const seatNos = items.length === 1 ? before.get(items[0]!.guestId)!.seatNos : [];
    try {
      await placeGuests(eventId, { sessionId, zoneId: zone.id, items, ...(seatNos.length ? { seatNos } : {}) });
    } catch (e) {
      if (!askWhenOver(e, { items, zone })) throw e;
    }
  }

  async function putBack(seated: Seated[], before: ReadonlyMap<string, Seat>) {
    if (!canPlace) return;
    try {
      const items = seated.map(({ guestId, version }) => ({ guestId, version }));
      const cameFromTheList = items.filter((x) => !before.has(x.guestId));
      if (cameFromTheList.length) await unplaceGuests(eventId, { sessionId, items: cameFromTheList });
      for (const zone of board.query.data?.halls.flatMap((h) => h.zones) ?? []) {
        const back = items.filter((x) => before.get(x.guestId)?.zoneId === zone.id);
        if (back.length) await putBackIn(zone, back, before);
      }
    } catch (e) {
      toast.show({ text: writeError(e) });
    }
    reread();
  }
  const undoOf = (seated: Seated[], ids: string[]) => {
    const before = new Map(ids.flatMap((id) => (places[id] ? [[id, places[id]] as const] : [])));
    return { label: t.undo, run: () => void putBack(seated, before) };
  };

  async function commit(p: Pending, allowOver: boolean) {
    if (!canPlace) return;
    setPending(null);
    const emptySeat = p.replace ? places[p.replace] : undefined;
    if (emptySeat && !emptySeat.gap) return toast.show({ text: t.seatStale });
    setBusy(true);
    try {
      if (emptySeat) await takeOff(emptySeat.guestId, emptySeat.version);
      const { placed, conflicts } = await place(p.zone.id, p.items, allowOver);
      onPlaced();
      toast.show({
        text: conflicts.length
          ? t.seatPlacedSome(placed.length, conflicts.length)
          : t.seatPlaced(placed.length, nameOf(p.zone), seatsOfAll(placed.map((r) => r.guestId))),
        action: undoOf(
          placed,
          p.items.map((x) => x.guestId),
        ),
      });
    } catch (e) {
      if (e instanceof ApiError && e.code === "stale") onPlaced();
      if (!askWhenOver(e, p)) toast.show({ text: writeError(e) });
    } finally {
      setBusy(false);
      reread();
    }
  }

  function tryPlace(items: Seated[], zone: BoardZone, replace?: string) {
    if (!canPlace || !items.length || busy) return;
    const ids = items.map((x) => x.guestId);
    const here = ids.flatMap((id) => (places[id]?.zoneId === zone.id ? [places[id]] : []));
    const need = seatsOfAll(ids);
    const free = zone.usage.free + here.reduce((n, p) => n + p.guest.seats, 0) + (replace ? seatsOf(replace) : 0);
    const held = here.reduce((n, p) => n + (zone.numbering ? Math.min(p.guest.seats, p.seatNos.length) : p.guest.seats), 0);
    if (need > free && need > held) return setPending({ items, zone, over: need - free, free: Math.max(0, free), need, replace });
    void commit({ items, zone, over: 0, free, need, replace }, false);
  }

  async function placeAll(plan: SeatPlan<BoardZone>) {
    if (!canPlace) return;
    const seated: Seated[] = [];
    let missed = 0;
    let failed: unknown = null;
    setBusy(true);
    try {
      for (const { zone, ids } of plan) {
        const items = ids.map((guestId) => ({ guestId, version: NOT_SEATED }));
        const res = await place(zone.id, items, false);
        seated.push(...res.placed);
        missed += res.conflicts.length;
      }
    } catch (e) {
      failed = e;
    }
    setBusy(false);
    reread();
    if (!seated.length) return toast.show({ text: failed ? writeError(failed) : t.seatStale });
    onPlaced();
    toast.show({
      text: failed
        ? `${t.seatSuggested(seated.length)}. ${writeError(failed)}`
        : missed
          ? t.seatPlacedSome(seated.length, missed)
          : t.seatSuggested(seated.length),
      action: undoOf(seated, []),
    });
  }

  async function unplace(p: Place) {
    if (!canPlace) return;
    try {
      const version = await takeOff(p.guestId, p.version);
      const undo = version && !p.gap ? undoOf([{ guestId: p.guestId, version }], [p.guestId]) : undefined;
      toast.show({ text: p.gap ? t.seatFreed : t.seatTakenOff, action: undo });
    } catch (e) {
      toast.show({ text: writeError(e) });
    }
    reread();
  }

  return { busy, pending, setPending, commit, tryPlace, placeAll, unplace, seatsOfAll, toast: toast.node };
}
