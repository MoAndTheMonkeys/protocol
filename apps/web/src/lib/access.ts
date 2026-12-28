import { createContext, useContext, useSyncExternalStore } from "react";
import { useQuery, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import {
  can,
  holdAfter,
  refusalOf,
  refusedAfter,
  sameAccess,
  stillHeld,
  type Access,
  type EventSummary,
  type Hold,
  type RefusedEvents,
  type Refusal,
} from "@protocol/domain";
import { api, ApiError, dropEarly, hearFailures, type EarlyReads } from "./api.ts";
import { eventWriteRefused, hearEventStatus } from "./eventReads.ts";
import type { Me } from "./data.ts";

type StatedRead = "overview" | "events";
type ReachRead = "people" | "person" | "library";
type AccessRead = StatedRead | ReachRead;
const ACCESS_READS: ReadonlySet<unknown> = new Set<AccessRead>(["overview", "events", "people", "person", "library"]);
const isAccessRead = (key: QueryKey): key is [AccessRead, Access, ...unknown[]] => ACCESS_READS.has(key[0]);
const ANYONE: ReadonlySet<unknown> = new Set(["me", "config"]);

export class AccessMoved extends Error {}

export const accessLost = (e: unknown): boolean =>
  e instanceof AccessMoved || (e instanceof ApiError && (e.status === 401 || e.status === 403));

type Standing = { refused: RefusedEvents; hold: Hold | null };
let standing: Standing = { refused: new Set(), hold: null };
const watchers = new Set<() => void>();
const watch = (w: () => void) => {
  watchers.add(w);
  return () => void watchers.delete(w);
};
const settle = (next: Standing) => {
  if (next === standing) return;
  standing = next;
  watchers.forEach((w) => w());
};
export const useStanding = (): Standing => useSyncExternalStore(watch, () => standing);

export const heldBack = (s: Standing, me: Me): Hold["level"] | null => stillHeld(s.hold, me.generation);

const readerOf = (me: Me): string => JSON.stringify([me.user?.id ?? null, me.org?.id ?? null, me.role, me.platform ?? null]);

export async function whoAmI({ signal, client }: { signal: AbortSignal; client: QueryClient }): Promise<Me> {
  const generation = standing.hold?.generation ?? 0;
  const now: Me = { ...(await api<Omit<Me, "generation">>("/api/me", { signal, early: "whoAmI" })), generation };
  const before = client.getQueryData<Me>(["me"]);
  if (before) dropEarly();
  if (before && readerOf(before) !== readerOf(now)) client.removeQueries({ predicate: (q) => !ANYONE.has(q.queryKey[0]) });
  else client.removeQueries({ predicate: (q) => isAccessRead(q.queryKey) && !(now.access && sameAccess(q.queryKey[1], now.access)) });
  return now;
}

export function earlyReadsFor(me: Me): EarlyReads | null {
  if (!me.user || !me.org || !me.role || me.secondFactorRequired) return null;
  return can(me.role, "dashboard.read") ? "dashboard" : "events";
}

const askWhoAmI = (qc: QueryClient) => void qc.refetchQueries({ queryKey: ["me"], type: "active" }, { cancelRefetch: false });

function holdUntilAnswered(qc: QueryClient, level: Hold["level"]) {
  settle({ ...standing, hold: holdAfter(standing.hold, level, qc.getQueryData<Me>(["me"])?.generation ?? 0) });
  askWhoAmI(qc);
}

export function onRefusal(qc: QueryClient, heard: Refusal | "reach"): void {
  dropEarly();
  if (heard === "signedOut") return holdUntilAnswered(qc, "all");
  if (typeof heard === "object") {
    settle({ ...standing, refused: refusedAfter(standing.refused, heard) });
    qc.removeQueries({ predicate: (q) => q.queryKey[1] === heard.event });
  }
  void qc.resetQueries({ predicate: (q) => isAccessRead(q.queryKey) && q.state.data !== undefined });
  if (heard === "access") holdUntilAnswered(qc, "page");
  else askWhoAmI(qc);
}

export function hearRefusals(qc: QueryClient): void {
  hearEventStatus(qc);
  hearFailures((call) => {
    const refusal = refusalOf(call);
    if (refusal) onRefusal(qc, refusal);
    else if (call.code === "event_closed") {
      const eventId = call.eventId ?? /^\/api\/events\/([^/?]+)/.exec(call.path)?.[1];
      if (eventId) eventWriteRefused(qc, eventId);
    }
  });
  qc.getQueryCache().subscribe((e) => {
    if (e.type !== "updated" || e.action.type !== "success") return;
    const [name, access] = e.query.queryKey;
    if (name === "me" && stillHeld(standing.hold, (e.query.state.data as Me).generation)) askWhoAmI(qc);
    const now = qc.getQueryData<Me>(["me"])?.access;
    if (name === "events" && now && sameAccess(access as Access, now)) {
      settle({ ...standing, refused: refusedAfter(standing.refused, { listed: (e.query.state.data as EventSummary[]).map((x) => x.id) }) });
    }
  });
}

const AccessContext = createContext<Access | null>(null);
export const AccessProvider = AccessContext.Provider;

function useAccess(name: AccessRead): Access {
  const access = useContext(AccessContext);
  if (!access) throw new Error(`${name} is read inside the signed-in screens only`);
  return access;
}

export async function statedRead<B, T>(qc: QueryClient, access: Access, path: string, pick: (body: B) => T): Promise<T> {
  const body = await api<B & { access: Access }>(path, { early: access });
  if (!sameAccess(body.access, access)) {
    onRefusal(qc, body.access.orgId === access.orgId && body.access.role === access.role ? "reach" : "access");
    throw new AccessMoved();
  }
  return pick(body);
}

export function useAccessRead<B, T>(name: StatedRead, path: string, pick: (body: B) => T, refetchInterval?: number) {
  const access = useAccess(name);
  const qc = useQueryClient();
  return useQuery({
    queryKey: [name, access],
    queryFn: () => statedRead(qc, access, path, pick),
    refetchInterval,
    refetchIntervalInBackground: false,
  });
}

export function useReachRead<T>(
  name: ReachRead,
  rest: readonly unknown[],
  path: string,
  opts: { enabled?: boolean; staleTime?: number; keep?: boolean; valid?: (data: T) => boolean } = {},
) {
  const access = useAccess(name);
  return useQuery({
    queryKey: [name, access, ...rest],
    queryFn: async () => {
      const data = await api<T>(path);
      if (opts.valid && !opts.valid(data)) throw new ApiError(502, "bad_response", {});
      return data;
    },
    enabled: opts.enabled,
    staleTime: opts.staleTime,
    placeholderData: opts.keep
      ? (prev, before) => (before && sameAccess(before.queryKey[1] as Access, access) ? prev : undefined)
      : undefined,
  });
}
