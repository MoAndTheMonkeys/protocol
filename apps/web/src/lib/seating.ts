import { useCallback, useMemo } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  isolateRtl,
  MAX_PLACE_GROUP,
  seatList,
  tableName,
  zoneNameEn,
  type ArrivalSummary,
  type CardDesign,
  type CardLayout,
  type EventStatus,
  type SeatNumbering,
} from "@protocol/domain";
import { api } from "./api.ts";
import { boardKey, hallsKey, syncEventStatus, type HallsEventStatus } from "./eventReads.ts";
import { isEn, listSep } from "./i18n.ts";

export type SessionLite = { id: string; name: string; startsAt: string | null };
type ZoneUsage = {
  capacity: number;
  used: number;
  gaps: number;
  held: number;
  free: number;
  over: number;
  guests: number;
  gapGuests: number;
  arrived: number;
};
type HallUsage = ZoneUsage & { zoneSeats: number; overZones: string[]; zonesOverHall: boolean };
export type Zone = {
  id: string;
  hallId: string;
  name: string;
  nameEn: string | null;
  seats: number;
  numbering: SeatNumbering | null;
  typeId: string | null;
  tableNo: number | null;
  label: string | null;
  sort: number;
  version: number;
};
export type Hall = {
  id: string;
  name: string;
  nameEn: string | null;
  seats: number;
  tableWord: string | null;
  tableWordEn: string | null;
  tableNumbered: boolean | null;
  sort: number;
  version: number;
};
export type HallWithZones = Hall & { zones: Zone[] };
export type BoardZone = Zone & { usage: ZoneUsage };
export type BoardHall = Hall & { usage: HallUsage; zones: BoardZone[] };
export type Arrival = { guestId: string; seats: number; at: number | null; version: number };
export type Place = {
  guestId: string;
  hallId: string;
  zoneId: string;
  seatNos: string[];
  version: number;
  gap: boolean;
  guest: {
    honorific: string | null;
    name: string;
    position: string | null;
    typeId: string | null;
    status: string;
    seats: number;
    sessionId: string | null;
    stars: number;
    deleted: boolean;
  };
  photoUrl: string | null;
  arrival: Arrival | null;
};
type Totals = {
  capacity: number;
  used: number;
  gaps: number;
  held: number;
  free: number;
  guests: number;
  gapGuests: number;
  overHalls: number;
  arrived: number;
};
type BoardAnswer = {
  event: { id: string; nameAr: string; nameEn: string | null; status: EventStatus };
  sessions: SessionLite[];
  sessionId: string | null;
  halls: BoardHall[];
  totals: Totals;
  serverTime: number;
  full: boolean;
  places?: Place[];
  removed?: { guestId: string; version: number }[];
};
export type Board = Omit<BoardAnswer, "places" | "removed"> & { places: Record<string, Place>; names: boolean; syncedAt: number };

const sessionKept = (eventId: string) => `protocol:seatSession:${eventId}`;
export const rememberedSession = (eventId: string) => sessionStorage.getItem(sessionKept(eventId));
export const rememberSession = (eventId: string, sessionId: string) => sessionStorage.setItem(sessionKept(eventId), sessionId);

const POLL_MS = 4000;
const SINCE_OVERLAP_MS = 3000;
const DOOR_FULL_READ_EVERY_MS = 60_000;
const sessionQuery = (sessionId: string | null) => (sessionId ? `sessionId=${encodeURIComponent(sessionId)}` : "");

export function useHalls(eventId: string, { enabled = true, edit = false } = {}) {
  return useQuery({
    queryKey: hallsKey(eventId, edit),
    queryFn: async ({ client, signal }) => {
      const r = await api<{ halls: HallWithZones[]; sessions: SessionLite[] } & HallsEventStatus>(
        `/api/events/${eventId}/halls${edit ? "?edit=1" : ""}`,
        { signal },
      );
      signal.throwIfAborted();
      if (edit)
        syncEventStatus(client, eventId, r.eventStatus, client.getQueryData<HallsEventStatus>(hallsKey(eventId, edit))?.eventStatus);
      return r;
    },
    enabled,
    staleTime: 5000,
    refetchInterval: edit ? POLL_MS : false,
    refetchIntervalInBackground: false,
  });
}

export function useBoard(eventId: string, sessionId: string | null, enabled = true) {
  const qc = useQueryClient();
  const key = useMemo(() => boardKey(eventId, sessionId), [eventId, sessionId]);
  const query = useQuery({
    queryKey: key,
    enabled,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    queryFn: async ({ signal }): Promise<Board> => {
      const prev = qc.getQueryData<Board>(key);
      const since = prev?.names ? Math.max(0, prev.serverTime - SINCE_OVERLAP_MS) : 0;
      const qs = [sessionQuery(sessionId), since ? `since=${since}` : ""].filter(Boolean).join("&");
      const r = await api<BoardAnswer>(`/api/events/${eventId}/seating${qs ? `?${qs}` : ""}`, { signal });
      signal.throwIfAborted();
      if (!Array.isArray(r?.halls)) throw new Error("Invalid seating board response");
      syncEventStatus(qc, eventId, r.event.status, prev?.event.status);
      const { places: changed, removed, ...rest } = r;
      const names = Array.isArray(changed);
      const places: Record<string, Place> = r.full || !prev ? {} : { ...prev.places };
      for (const p of changed ?? []) {
        const cur = places[p.guestId];
        if (!cur || p.version >= cur.version || r.full) places[p.guestId] = p;
      }
      for (const x of removed ?? []) {
        const cur = places[x.guestId];
        if (cur && x.version >= cur.version) delete places[x.guestId];
      }
      return { ...rest, places, names, syncedAt: Date.now() };
    },
  });
  const patch = useCallback((fn: (b: Board) => Board) => qc.setQueryData<Board>(key, (b) => (b ? fn(b) : b)), [qc, key]);
  return { query, patch };
}

type HallWords = { tableWord: string | null; tableWordEn: string | null } | null | undefined;

export const zoneTitleIn = (lang: "ar" | "en", zone: { name: string; nameEn: string | null; tableNo: number | null }, hall: HallWords) =>
  lang === "en" ? isolateRtl(zoneNameEn(zone, hall)) : zone.name;
export const zoneTitle = (zone: { name: string; nameEn: string | null; tableNo: number | null }, hall: HallWords) =>
  zoneTitleIn(isEn ? "en" : "ar", zone, hall);
export const typedText = (text: string) => (isEn ? isolateRtl(text) : text);
export const namedByNumber = (zone: { name: string; nameEn: string | null; tableNo: number | null }, hall: HallWords) =>
  zone.tableNo !== null && !zone.nameEn && Boolean(hall?.tableWord) && zone.name === tableName(hall!.tableWord!, zone.tableNo);

export const seatText = (nos: readonly string[]) => seatList(nos, listSep);

export type PlaceWords = { seat: string; seats: string; sep: string };
export function placeText(zone: { name: string; tableNo: number | null }, seatNos: readonly string[], w: PlaceWords): string {
  if (!seatNos.length) return zone.name;
  const nos = seatList(seatNos, w.sep);
  return zone.tableNo !== null ? `${zone.name}${w.sep}${seatNos.length > 1 ? w.seats : w.seat} ${nos}` : `${zone.name} · ${nos}`;
}

export function zoneGroups<Z extends { label: string | null }>(
  zones: readonly Z[],
  unlabelled: string,
): { heading: string | null; zones: Z[] }[] {
  const anyLabel = zones.some((z) => z.label);
  const out: { label: string | null; zones: Z[] }[] = [];
  for (const z of zones) {
    const last = out.at(-1);
    if (last && last.label === z.label) last.zones.push(z);
    else out.push({ label: z.label, zones: [z] });
  }
  return out.map((g) => ({ heading: g.label ?? (anyLabel ? unlabelled : null), zones: g.zones }));
}

export const useBoardsOnce = (eventId: string, sessionIds: readonly (string | null)[], enabled: boolean, openedAt: number) =>
  useQueries({
    queries: sessionIds.map((sid) => ({
      queryKey: ["boardOnce", eventId, sid, openedAt],
      enabled,
      staleTime: Infinity,
      gcTime: 0,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: 1,
      queryFn: () => api<BoardAnswer>(`/api/events/${eventId}/seating${sid ? `?${sessionQuery(sid)}` : ""}`),
    })),
  });

type Seatable = { id: string; typeId: string | null; seats: number; stars: number };
export type SeatPlan<Z> = { zone: Z; ids: string[]; seats: number }[];

export function seatByCategory<Z extends Pick<Zone, "id" | "typeId"> & { usage: Pick<ZoneUsage, "free"> }>(
  waiting: readonly Seatable[],
  zones: readonly Z[],
): SeatPlan<Z> {
  const plan = zones.map((zone) => ({ zone, ids: [] as string[], seats: 0 }));
  for (const g of [...waiting].sort((a, b) => b.stars - a.stars)) {
    const fits = plan.find(
      (x) => g.typeId !== null && x.zone.typeId === g.typeId && x.seats + g.seats <= x.zone.usage.free && x.ids.length < MAX_PLACE_GROUP,
    );
    if (!fits) continue;
    fits.ids.push(g.id);
    fits.seats += g.seats;
  }
  return plan.filter((x) => x.ids.length > 0);
}

type PlaceResult = {
  placed: { guestId: string; hallId: string; zoneId: string; seatNos: string[]; version: number }[];
  conflicts: { guestId: string }[];
};
export const placeGuests = (
  eventId: string,
  body: {
    sessionId: string | null;
    zoneId: string;
    items: { guestId: string; version: number }[];
    allowOver?: boolean;
    seatNos?: string[];
  },
) => api<PlaceResult>(`/api/events/${eventId}/seating/place`, { method: "POST", body });
export const unplaceGuests = (eventId: string, body: { sessionId: string | null; items: { guestId: string; version: number }[] }) =>
  api<{ unplaced: { guestId: string; version: number }[]; conflicts: { guestId: string }[] }>(`/api/events/${eventId}/seating/unplace`, {
    method: "POST",
    body,
  });

export type DoorEntry = {
  guestId: string;
  honorific: string | null;
  name: string;
  position: string | null;
  typeId: string | null;
  zoneId: string | null;
  zoneName: string | null;
  zoneNameEn: string | null;
  seatNos: string[];
  seats: number;
  last4: string | null;
  photoUrl: string | null;
  arrival: Arrival | null;
};
type DoorType = { id: string; name: string; nameEn: string | null; color: string };
type DoorAnswer = {
  event: { id: string; nameAr: string; nameEn: string | null; startsOn: string | null; venue: string | null; status: string };
  session: SessionLite | null;
  hall: Hall;
  zones: Zone[];
  types: DoorType[];
  entries: DoorEntry[];
  noSeat: DoorEntry[];
  serverTime: number;
  full: boolean;
};
export type DoorList = DoorAnswer & { syncedAt: number; readAt: number };
type DoorSince =
  { full: false; arrivals: Arrival[]; eventStatus?: DoorAnswer["event"]["status"]; serverTime: number } | (DoorAnswer & { full: true });

export function useDoor<T = DoorList>(eventId: string, hallId: string | null, sessionId: string | null, select?: (door: DoorList) => T) {
  const qc = useQueryClient();
  const key = useMemo(() => ["door", eventId, hallId, sessionId], [eventId, hallId, sessionId]);
  const query = useQuery({
    queryKey: key,
    enabled: Boolean(hallId),
    select,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    queryFn: async (): Promise<DoorList> => {
      const prev = qc.getQueryData<DoorList>(key);
      const since = prev && Date.now() - prev.syncedAt < DOOR_FULL_READ_EVERY_MS ? Math.max(0, prev.serverTime - SINCE_OVERLAP_MS) : 0;
      const qs = [sessionQuery(sessionId), `hallId=${encodeURIComponent(hallId!)}`, since ? `since=${since}` : ""]
        .filter(Boolean)
        .join("&");
      if (since && prev) {
        const r = await api<DoorSince>(`/api/events/${eventId}/door?${qs}`);
        if (r.full) return { ...r, syncedAt: Date.now(), readAt: Date.now() };
        const by = new Map(r.arrivals.map((a) => [a.guestId, a]));
        const upd = (e: DoorEntry) => {
          const a = by.get(e.guestId);
          return a && (!e.arrival || a.version >= e.arrival.version) ? { ...e, arrival: a } : e;
        };
        return {
          ...prev,
          event: { ...prev.event, status: r.eventStatus ?? prev.event.status },
          entries: prev.entries.map(upd),
          noSeat: prev.noSeat.map(upd),
          serverTime: r.serverTime,
          syncedAt: prev.syncedAt,
          readAt: Date.now(),
        };
      }
      const r = await api<DoorAnswer>(`/api/events/${eventId}/door?${qs}`);
      return { ...r, syncedAt: Date.now(), readAt: Date.now() };
    },
  });
  const setArrival = useCallback(
    (guestId: string, a: Arrival | null) =>
      qc.setQueryData<DoorList>(key, (d) => {
        if (!d) return d;
        const upd = (e: DoorEntry) => (e.guestId === guestId ? { ...e, arrival: a } : e);
        return { ...d, entries: d.entries.map(upd), noSeat: d.noSeat.map(upd) };
      }),
    [qc, key],
  );
  return { query, setArrival };
}

export const markArrival = (eventId: string, body: { guestId: string; sessionId: string | null; seats: number; version: number }) =>
  api<{ arrival: Arrival }>(`/api/events/${eventId}/arrivals`, { method: "POST", body });

export const useArrivalSummary = (eventId: string) =>
  useQuery({
    queryKey: ["arrivals", eventId],
    queryFn: () => api<ArrivalSummary>(`/api/events/${eventId}/arrivals/summary`),
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });

export type CardAnswer = CardDesign & { background: { url: string; type: string | null; size: number | null } | null; version: number };
export const useCard = (eventId: string) =>
  useQuery({
    queryKey: ["card", eventId],
    queryFn: () => api<{ card: CardAnswer }>(`/api/events/${eventId}/card`).then((r) => r.card),
    staleTime: 10_000,
  });
export const saveCard = (eventId: string, version: number, font: CardDesign["font"], layout: CardLayout) =>
  api<{ card: CardAnswer }>(`/api/events/${eventId}/card`, { method: "PUT", body: { version, font, layout } }).then((r) => r.card);
export const cardLinks = (eventId: string, guestIds: string[]) =>
  api<{ links: Record<string, string>; missing: string[] }>(`/api/events/${eventId}/card/links`, { method: "POST", body: { guestIds } });
