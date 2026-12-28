import { can, grantsOf, isRole, type Action, type Role } from "./permissions.ts";

export const NARROWABLE_ROLES = ["manager", "coordinator", "door", "client"] as const satisfies readonly Role[];

export function canBeNarrowed(role: Role | null | undefined): boolean {
  return Boolean(role) && (NARROWABLE_ROLES as readonly string[]).includes(role as string);
}

export type EventScope = { readonly all: true } | { readonly all: false; readonly events: ReadonlySet<string> };

export const ALL_EVENTS: EventScope = Object.freeze({ all: true as const });

export type StoredLimit = { narrowed: boolean; eventIds: readonly string[] };

export function eventScopeOf(role: Role | null | undefined, stored: StoredLimit | null | undefined): EventScope {
  if (!isRole(role) || !canBeNarrowed(role) || !stored?.narrowed) return ALL_EVENTS;
  return { all: false, events: new Set(stored.eventIds) };
}

export function reaches(scope: EventScope, eventId: string | null | undefined): boolean {
  if (scope.all) return true;
  return typeof eventId === "string" && scope.events.has(eventId);
}

export function withinReach<T extends { id: string }>(scope: EventScope, events: readonly T[]): T[] {
  return scope.all ? [...events] : events.filter((e) => scope.events.has(e.id));
}

export type Access = { orgId: string; role: Role; reach: string };

export const sameAccess = (a: Access, b: Access): boolean => a.orgId === b.orgId && a.role === b.role && a.reach === b.reach;

export type Refusal = "signedOut" | "access" | { event: string };

const ACCESS_REFUSALS: ReadonlySet<string> = new Set(["forbidden", "forbidden_fields", "no_organisation", "two_factor_required"]);
const EVENT_READ = /^\/api\/events\/([^/?]+)(?:\/([^?]*))?(?:\?.*)?$/;

export const EVENT_ITEM_READS: readonly string[] = ["card/background"];

export function refusalOf(call: { path: string; method: string; status: number; code: string }): Refusal | null {
  if (call.status === 401) return "signedOut";
  const read = call.method === "GET" ? EVENT_READ.exec(call.path) : null;
  const event = read && !EVENT_ITEM_READS.includes(read[2] ?? "") ? read[1] : undefined;
  if (event && (call.status === 404 || (call.status === 403 && call.code === "no_organisation")))
    return { event: decodeURIComponent(event) };
  return call.status === 403 && ACCESS_REFUSALS.has(call.code) ? "access" : null;
}

export type RefusedEvents = ReadonlySet<string>;

export function refusedAfter(refused: RefusedEvents, heard: Refusal | { listed: readonly string[] }): RefusedEvents {
  if (typeof heard === "string") return refused;
  if ("event" in heard) return refused.has(heard.event) ? refused : new Set(refused).add(heard.event);
  if (!heard.listed.some((id) => refused.has(id))) return refused;
  const out = new Set(refused);
  for (const id of heard.listed) out.delete(id);
  return out;
}

export const eventOpen = (eventId: string, refused: RefusedEvents, listed: readonly string[] | undefined): boolean =>
  !refused.has(eventId) && (!listed || listed.includes(eventId));

export type Hold = { level: "page" | "all"; generation: number };

export function holdAfter(hold: Hold | null, level: Hold["level"], answered: number): Hold {
  const stillAll = hold !== null && answered < hold.generation && hold.level === "all";
  return { level: stillAll ? "all" : level, generation: (hold?.generation ?? 0) + 1 };
}

export const stillHeld = (hold: Hold | null, answered: number): Hold["level"] | null =>
  hold && answered < hold.generation ? hold.level : null;

export function reachOf(orgId: string, role: Role, scope: EventScope, liveEventIds: readonly string[]): string {
  return JSON.stringify([orgId, role, idsWithinReach(scope, liveEventIds).sort()]);
}

export function idsWithinReach(scope: EventScope, ids: readonly string[]): string[] {
  return scope.all ? [...ids] : ids.filter((id) => scope.events.has(id));
}

export function assignsCreator(scope: EventScope): boolean {
  return !scope.all;
}

export function personInReach(scope: EventScope, personEventIds: readonly string[]): boolean {
  return scope.all || personEventIds.some((id) => scope.events.has(id));
}

export const ORG_WIDE_ACTIONS: readonly Action[] = ["people.edit"];

export function canWithin(role: Role | null | undefined, scope: EventScope, action: Action): boolean {
  if (!can(role, action)) return false;
  return scope.all || !ORG_WIDE_ACTIONS.includes(action);
}

export function grantsWithin(role: Role, scope: EventScope): Action[] {
  return grantsOf(role).filter((a) => canWithin(role, scope, a));
}

const NO_EVENT: EventScope = Object.freeze({ all: false as const, events: new Set<string>() });

export function canAsMember(role: Role | null | undefined, narrowed: boolean | null | undefined, action: Action): boolean {
  return canWithin(role, narrowed ? NO_EVENT : ALL_EVENTS, action);
}

export const MAX_ASSIGNED_EVENTS = 200;

export type EventLimit = { all: true } | { all: false; eventIds: string[] };

export type EventLimitError = "events_invalid" | "role_not_narrowable" | "too_many_events";

export function cleanEventLimit(value: unknown, role: Role): { ok: true; limit: EventLimit } | { ok: false; error: EventLimitError } {
  if (value === undefined || value === null || value === "all") return { ok: true, limit: { all: true } };
  if (!Array.isArray(value)) return { ok: false, error: "events_invalid" };
  if (!value.every((x) => typeof x === "string" && x.length >= 1 && x.length <= 80)) return { ok: false, error: "events_invalid" };
  if (!canBeNarrowed(role)) return { ok: false, error: "role_not_narrowable" };
  const eventIds = [...new Set(value as string[])];
  if (eventIds.length > MAX_ASSIGNED_EVENTS) return { ok: false, error: "too_many_events" };
  return { ok: true, limit: { all: false, eventIds } };
}

export function assignmentsToSave(ticked: readonly string[], liveEventIds: ReadonlySet<string>, keptDeleted: readonly string[]): string[] {
  return [...new Set([...ticked.filter((id) => liveEventIds.has(id)), ...keptDeleted])];
}
