import { useCallback, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  createOwnSteps,
  isEventStatus,
  mergeDetails,
  type Access,
  type Action,
  type Branding,
  type CategoryData,
  type DetailDef,
  type EventKindData,
  type EventStatus,
  type EventSummary,
  type Guest,
  type GuestPatch,
  type OrgSettings,
  type PlatformRole,
  type Role,
} from "@protocol/domain";
import { useAccessRead, useReachRead, whoAmI } from "./access.ts";
import { api, ApiError } from "./api.ts";
import { accessNow, syncEventStatus } from "./eventReads.ts";
import { answerAllotment, keepAllotment } from "./guestList.ts";
import { savesInFlight } from "./savesInFlight.ts";
import { keepUnsaved, mergePatch, type SaveState } from "./unsaved.ts";
export { useEvent, useEventStatus } from "./eventReads.ts";

export type Me = {
  user: { id: string; name: string; email: string; twoFactorEnabled: boolean } | null;
  platform?: PlatformRole | null;
  platformSecondFactorRequired?: boolean;
  org: { id: string; name: string } | null;
  role: Role | null;
  grants: Action[];
  branding: Branding & { assistantEnabled?: boolean; importAiEnabled?: boolean };
  secondFactorRequired?: boolean;
  settings?: OrgSettings;
  eventCount?: number;
  narrowed?: boolean;
  access?: Access;
  generation: number;
};

export type AssistantUsage = {
  enabled: boolean;
  configured: boolean;
  spentUsd: number;
  capUsd: number;
  requests: number;
  monthStart: number;
};
export const useAssistantUsage = (enabled: boolean) =>
  useQuery({ queryKey: ["assistantUsage"], queryFn: () => api<AssistantUsage>("/api/assistant/usage"), enabled, staleTime: 30_000 });

export const useMe = () =>
  useQuery({ queryKey: ["me"], queryFn: whoAmI, staleTime: 10_000, refetchInterval: 10_000, refetchIntervalInBackground: false });
export const useConfig = () =>
  useQuery({
    queryKey: ["config"],
    queryFn: () =>
      api<{
        googleEnabled: boolean;
        assistantConfigured: boolean;
        importAiConfigured?: boolean;
        sentryDsn?: string | null;
        environment?: string;
      }>("/api/config"),
    staleTime: 300_000,
  });
export const useEvents = () => useAccessRead("events", "/api/events", (r: { events: EventSummary[] }) => r.events);

export type Library = {
  categories: CategoryData[];
  details: DetailDef[];
  kinds: EventKindData[];
  usage: { events: number; categories: Record<string, number>; details: Record<string, number> };
};
const isLibrary = (d: Library): boolean =>
  Array.isArray(d?.categories) && Array.isArray(d.details) && Array.isArray(d.kinds) && typeof d.usage === "object" && d.usage !== null;
export const useLibrary = (enabled = true) =>
  useReachRead<Library>("library", [], "/api/library", { enabled, staleTime: 15_000, valid: isLibrary });

export type SessionRow = { id: string; name: string; startsAt: string | null; sort: number; guests: number };
export type EventConfig = {
  categories: { categoryId: string; typeId: string; enabled: boolean; sort: number; guests: number }[];
  details: { detailId: string; enabled: boolean; sort: number }[];
  sessions: SessionRow[];
  answerSessions: boolean;
};
export const useEventConfig = (eventId: string | null) =>
  useQuery({
    queryKey: ["eventConfig", eventId],
    queryFn: () => api<EventConfig>(`/api/events/${eventId}/config`),
    enabled: !!eventId,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });

type GuestCache = { byId: Record<string, Guest>; serverTime: number; syncedAt: number };
const queuedSaves = new Map<string, GuestPatch>();
const own = createOwnSteps();
const noteOwnStep = own.note;
export const rebase = own.rebase;
export const POLL_MS = 1500;
const SINCE_OVERLAP_MS = 3000;
const MAX_RETRY_WAIT_SECONDS = 3;

const isPassingFailure = (e: unknown) =>
  (e instanceof ApiError && (e.status === 503 || e.status === 502 || e.status === 504)) || e instanceof TypeError;

function holdsSave(cur: Guest, version: number, changes: GuestPatch, me: string | null): boolean {
  if (cur.version !== version + 1 || !me || cur.updatedByName !== me) return false;
  return Object.entries(changes).every(([k, v]) =>
    k === "details"
      ? Object.entries((v ?? {}) as Record<string, unknown>).every(([d, dv]) => (cur.details?.[d] ?? null) === dv)
      : (cur as Record<string, unknown>)[k] === v,
  );
}

async function patchGuest(base: Guest, changes: GuestPatch, me: string | null): Promise<{ guest: Guest }> {
  const { id, eventId, version } = base;
  const send = () => api<{ guest: Guest }>(`/api/guests/${id}`, { method: "PATCH", body: { version, changes }, eventId });
  try {
    return await send();
  } catch (e) {
    if (!isPassingFailure(e)) throw e;
    const waitMs = Math.min(MAX_RETRY_WAIT_SECONDS, (e instanceof ApiError && e.retryAfter) || 1) * 1000;
    await new Promise((r) => setTimeout(r, waitMs * (0.75 + Math.random() / 2)));
    try {
      return await send();
    } catch (again) {
      const cur = again instanceof ApiError && again.status === 409 ? (again.body.current as Guest | undefined) : undefined;
      if (cur && holdsSave(cur, version, changes, me)) return { guest: cur };
      throw again;
    }
  }
}

export const withPatch = (g: Guest, p: GuestPatch | undefined): Guest =>
  p
    ? {
        ...g,
        ...p,
        details: p.details ? mergeDetails(g.details, p.details) : g.details,
        ...(p.seats !== undefined && typeof g.allotment === "number" ? { allotment: p.seats } : {}),
      }
    : g;

function mergeInto(prev: GuestCache | undefined, incoming: Guest[], full: boolean, serverTime: number): GuestCache {
  const byId: Record<string, Guest> = full ? {} : { ...(prev?.byId ?? {}) };
  for (const g of incoming) {
    const local = byId[g.id];
    if (local && savesInFlight.has(g.id) && g.version <= local.version) continue;
    if (local && g.version < local.version) continue;
    if (g.deleted) delete byId[g.id];
    else byId[g.id] = queuedSaves.has(g.id) ? withPatch(g, queuedSaves.get(g.id)) : g;
  }
  return { byId, serverTime, syncedAt: Date.now() };
}

const guestsKey = (eventId: string | null) => ["guests", eventId];

export async function readGuests(qc: QueryClient, eventId: string | null): Promise<GuestCache> {
  const prev = qc.getQueryData<GuestCache>(guestsKey(eventId));
  const since = prev ? Math.max(0, prev.serverTime - SINCE_OVERLAP_MS) : 0;
  const r = await api<{ guests: Guest[]; serverTime: number; full: boolean; eventStatus?: EventStatus }>(
    `/api/events/${eventId}/guests${since ? `?since=${since}` : ""}`,
    { early: accessNow(qc) },
  );
  if (eventId && r.eventStatus && isEventStatus(r.eventStatus)) syncEventStatus(qc, eventId, r.eventStatus);
  return mergeInto(prev, r.guests, r.full, r.serverTime);
}

export const guestsQuery = (qc: QueryClient, eventId: string | null) => ({
  queryKey: guestsKey(eventId),
  enabled: !!eventId,
  refetchInterval: POLL_MS,
  refetchIntervalInBackground: false,
  queryFn: () => readGuests(qc, eventId),
});

export function useGuests(eventId: string | null) {
  const qc = useQueryClient();
  const key = useMemo(() => guestsKey(eventId), [eventId]);
  const query = useQuery(guestsQuery(qc, eventId));
  const [saves, setSaves] = useState<Record<string, SaveState>>({});
  const savesNow = useRef(saves);
  const setSave = useCallback((id: string, s: SaveState | null) => {
    const next = { ...savesNow.current };
    if (s) next[id] = s;
    else delete next[id];
    savesNow.current = next;
    setSaves(next);
  }, []);

  const put = useCallback(
    (g: Guest) =>
      qc.setQueryData<GuestCache>(key, (d) =>
        d
          ? {
              ...d,
              byId: g.deleted
                ? Object.fromEntries(Object.entries(d.byId).filter(([k]) => k !== g.id))
                : { ...d.byId, [g.id]: keepAllotment(g, d.byId[g.id]) },
            }
          : d,
      ),
    [qc, key],
  );

  const update = useCallback(
    async (base: Guest, changes: GuestPatch) => {
      const id = base.id;
      const cached = qc.getQueryData<GuestCache>(key);
      if (cached && !cached.byId[id]) return;
      let shown = cached?.byId[id] ?? base;
      put(withPatch(shown, changes));
      if (savesInFlight.has(id)) {
        queuedSaves.set(id, mergePatch(queuedSaves.get(id), changes));
        return;
      }
      const before = savesNow.current[id];
      let done = changes;
      const settle = (now: SaveState) => setSave(id, keepUnsaved(before, done, now));
      setSave(id, { state: "saving" });
      savesInFlight.begin(id);
      let current: Guest = { ...base, version: rebase(id, base.version) };
      let next: GuestPatch | null = changes;
      try {
        while (next) {
          const sending: GuestPatch = next;
          next = null;
          try {
            const r = await patchGuest(current, sending, qc.getQueryData<Me>(["me"])?.user?.name ?? null);
            noteOwnStep(id, current.version, r.guest.version);
            current = answerAllotment(r.guest, current, sending);
            shown = current;
            const more = queuedSaves.get(id);
            queuedSaves.delete(id);
            if (more) {
              next = more;
              done = mergePatch(done, more);
              put(withPatch(current, more));
            } else {
              put(current);
              settle({ state: "saved", at: Date.now() });
            }
          } catch (e) {
            const mine = mergePatch(sending, queuedSaves.get(id) ?? {});
            queuedSaves.delete(id);
            done = mergePatch(done, mine);
            if (e instanceof ApiError && e.code === "event_closed") {
              put(shown);
              settle({ state: "closed", changes: mine });
            } else if (e instanceof ApiError && e.status === 409 && e.body.current) {
              const theirs = answerAllotment(e.body.current as Guest, current);
              put(theirs);
              settle({ state: "conflict", current: theirs, mine, base: current });
            } else if (e instanceof ApiError && e.status === 404) {
              put({ ...current, deleted: true });
              setSave(id, null);
            } else {
              put(shown);
              settle({ state: "failed", changes: mine, base: current });
            }
          }
        }
      } finally {
        savesInFlight.end(id);
      }
    },
    [put, setSave, qc, key],
  );

  const add = useCallback(
    async (draft: GuestPatch) => {
      const r = await api<{ guest: Guest }>(`/api/events/${eventId}/guests`, { method: "POST", body: draft });
      put(r.guest);
      return r.guest;
    },
    [eventId, put],
  );

  const remove = useCallback(
    async (g: Guest) => {
      while (savesInFlight.has(g.id)) await new Promise((r) => setTimeout(r, 100));
      const version = rebase(g.id, g.version);
      try {
        const r = await api<{ guest: Guest }>(`/api/guests/${g.id}`, { method: "DELETE", body: { version }, eventId: g.eventId });
        noteOwnStep(g.id, version, r.guest.version);
        put(r.guest);
        return r.guest;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409 && e.body.current) put(e.body.current as Guest);
        throw e;
      }
    },
    [put],
  );

  const restore = useCallback(
    async (g: Guest) => {
      const version = rebase(g.id, g.version);
      const r = await api<{ guest: Guest }>(`/api/guests/${g.id}/restore`, { method: "POST", body: { version }, eventId: g.eventId });
      noteOwnStep(g.id, version, r.guest.version);
      put(r.guest);
    },
    [put],
  );

  const byId = query.data?.byId;
  const guests = useMemo(() => (byId ? Object.values(byId) : []), [byId]);
  return { query, guests, saves, setSave, update, add, remove, restore, refresh: () => query.refetch() };
}

export type ActivityItem = {
  id: string;
  at: number;
  action: string;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  userName: string | null;
  via?: string | null;
  guestId: string | null;
  guestName: string | null;
  guestHonorific: string | null;
};

export const useActivity = (eventId: string | null) =>
  useQuery({
    queryKey: ["activity", eventId],
    enabled: !!eventId,
    refetchInterval: 5000,
    queryFn: () => api<{ activity: ActivityItem[] }>(`/api/events/${eventId}/activity?limit=30`).then((r) => r.activity),
  });
