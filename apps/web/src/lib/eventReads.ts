import { queryOptions, useQuery, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { can, isEventStatus, type Access, type EventDetail, type EventStatus, type EventSummary } from "@protocol/domain";
import { useStanding } from "./access.ts";
import { api } from "./api.ts";
import type { Me } from "./data.ts";

const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("protocol:event-status");
const eventKey = (id: string | null) => ["event", id];
export const accessNow = (client: QueryClient): Access | undefined => client.getQueryData<Me>(["me"])?.access;
const eventsKey = (client: QueryClient) => ["events", accessNow(client)];
export const hallsKey = (id: string, edit: boolean) => ["halls", id, edit];
export const boardKey = (id: string, session: string | null) => ["board", id, session];

export type HallsEventStatus = { eventStatus: EventStatus };
type BoardEventStatus = { event: Pick<EventDetail, "status"> };

function updateListedStatus(client: QueryClient, id: string, status: EventStatus): boolean {
  const key = eventsKey(client);
  const list = client.getQueryData<EventSummary[]>(key);
  const entry = list?.find((event) => event.id === id);
  if (!list || !entry || entry.status === status) return false;
  client.setQueryData(
    key,
    list.map((event) => (event.id === id ? { ...event, status } : event)),
  );
  return true;
}

function publishEventStatus(client: QueryClient, id: string, status: EventStatus, before?: EventStatus): void {
  const listedChanged = updateListedStatus(client, id, status);
  if (listedChanged || (before && before !== status)) channel?.postMessage({ id, status });
}

export function syncEventStatus(client: QueryClient, id: string, status: EventStatus, before?: EventStatus): void {
  const key = eventKey(id);
  const detail = client.getQueryData<EventDetail>(key);
  if (detail && detail.status !== status) client.setQueryData(key, { ...detail, status });
  publishEventStatus(client, id, status, before ?? detail?.status);
}

export const eventRead = (id: string | null) =>
  queryOptions({
    queryKey: eventKey(id),
    enabled: Boolean(id),
    staleTime: 30_000,
    queryFn: async ({ client, signal }) => {
      const { event } = await api<{ event: EventDetail }>(`/api/events/${id}`, { signal, early: accessNow(client) });
      signal.throwIfAborted();
      publishEventStatus(client, event.id, event.status, client.getQueryData<EventDetail>(eventKey(id))?.status);
      return event;
    },
  });

const useReadable = (id: string | null): string | null => {
  const { refused } = useStanding();
  return id && !refused.has(id) ? id : null;
};

export const useEvent = (id: string | null) => useQuery(eventRead(useReadable(id)));

export const useEventStatus = (id: string | null) =>
  useQuery({ ...eventRead(useReadable(id)), refetchInterval: 15_000, refetchOnWindowFocus: "always" });

const refreshing = new Map<string, Promise<void>>();

function isActive(client: QueryClient, queryKey: QueryKey): boolean {
  return client.getQueryCache().find({ queryKey, exact: true })?.isActive() ?? false;
}

function activeSeatingRead(client: QueryClient, id: string): QueryKey | undefined {
  const halls = hallsKey(id, true);
  if (isActive(client, halls)) return halls;
  return client.getQueryCache().find({ queryKey: ["board", id], exact: false, type: "active" })?.queryKey;
}

export function refreshEventStatus(client: QueryClient, id: string): Promise<void> {
  const running = refreshing.get(id);
  if (running) return running;
  const seating = activeSeatingRead(client, id);
  const read = eventRead(id);
  const queryKey = seating ?? read.queryKey;
  const refresh = client
    .cancelQueries({ queryKey, exact: true })
    .then(async () => {
      if (seating) await client.refetchQueries({ queryKey, exact: true, type: "active" });
      else await client.fetchQuery({ ...read, staleTime: 0 });
    })
    .catch(() => undefined)
    .finally(() => refreshing.delete(id));
  refreshing.set(id, refresh);
  return refresh;
}

export function eventWriteRefused(client: QueryClient, id: string): void {
  channel?.postMessage({ id });
  const role = client.getQueryData<Me>(["me"])?.role;
  if (role && can(role, "dashboard.read")) void refreshEventStatus(client, id);
  else void client.invalidateQueries({ queryKey: eventsKey(client), exact: true });
}

export function hearEventStatus(client: QueryClient): void {
  channel?.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
    if (!data || typeof data !== "object" || !("id" in data) || typeof data.id !== "string" || !data.id) return;
    const detail = eventKey(data.id);
    const seating = activeSeatingRead(client, data.id);
    const visible = seating && client.getQueryData<HallsEventStatus | BoardEventStatus>(seating);
    const current = seating
      ? visible && ("eventStatus" in visible ? visible.eventStatus : visible.event.status)
      : client.getQueryData<EventDetail>(detail)?.status;
    const status = "status" in data && isEventStatus(data.status) ? data.status : undefined;
    if ((!status || current !== status) && (seating || isActive(client, detail))) void refreshEventStatus(client, data.id);
    else if (status) updateListedStatus(client, data.id, status);
  });
}
