import type { Action } from "./permissions.ts";

export const EVENT_STATUSES = ["draft", "active", "closed", "archived"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export const EVENT_STATUS_ACTIONS = ["close", "archive", "reopen"] as const;
export type EventStatusAction = (typeof EVENT_STATUS_ACTIONS)[number];

export function isEventStatus(value: unknown): value is EventStatus {
  return typeof value === "string" && (EVENT_STATUSES as readonly string[]).includes(value);
}

export function isEventStatusAction(value: unknown): value is EventStatusAction {
  return typeof value === "string" && (EVENT_STATUS_ACTIONS as readonly string[]).includes(value);
}

export const READ_ONLY_EVENT_STATUSES = ["closed", "archived"] as const satisfies readonly EventStatus[];
export function isReadOnlyEvent(status: string | null | undefined): boolean {
  return (READ_ONLY_EVENT_STATUSES as readonly (string | null | undefined)[]).includes(status);
}

export function nextEventStatus(current: string, action: EventStatusAction): EventStatus | null {
  if (action === "close") return current === "active" || current === "draft" ? "closed" : null;
  if (action === "archive") return current === "active" || current === "draft" || current === "closed" ? "archived" : null;
  return current === "closed" || current === "archived" ? "active" : null;
}

export function eventActionNeeds(action: EventStatusAction): Action {
  return action === "reopen" ? "event.reopen" : "event.close";
}

export const DELETED_EVENT_RETENTION_DAYS = 30;
const DAY_MS = 86_400_000;

export function purgeAt(deletedAt: number): number {
  return deletedAt + DELETED_EVENT_RETENTION_DAYS * DAY_MS;
}

export function isRestorable(deletedAt: number | null | undefined, now: number): boolean {
  return typeof deletedAt === "number" && now < purgeAt(deletedAt);
}

export function purgeCutoff(now: number): number {
  return now - DELETED_EVENT_RETENTION_DAYS * DAY_MS;
}

export function daysLeft(deletedAt: number, now: number): number {
  return Math.max(0, Math.floor((purgeAt(deletedAt) - now) / DAY_MS));
}
