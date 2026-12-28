import type { AutoOrgSettings } from "./autoConfig.ts";
import { DAY_MS, inQuietHours, quietEndsAt } from "./autoTimes.ts";
import { answersOpen } from "./sends.ts";
import { PENDING_STATUSES, type Status } from "./status.ts";

export const WA_HELD = "131049";
export const WA_MARKETING_OFF = "131050";
export const WA_EXPERIMENT = "130472";

export const RETRY_RULE = "retry";
export const RETRY_AFTER_MS = DAY_MS;
export const MAX_RETRIES_PER_RUN = 200;

export type HeldMessage = {
  id: string;
  orgId: string;
  eventId: string;
  guestId: string;
  channel: string;
  kind: string;
  state: string;
  errorCode: string | null;
  failedAt: number | null;
  isRetry: boolean;
  retried: boolean;
  superseded: boolean;
  hasTemplate: boolean;
  platform: boolean;
  guest: { status: Status; deleted: boolean; stopped: boolean; hasPhone: boolean };
  event: { status: string; deleted: boolean; startAt: number | null; consent: boolean; paused: boolean };
};

export type RetrySkip =
  | "not_held"
  | "is_retry"
  | "retried"
  | "too_soon"
  | "superseded"
  | "no_template"
  | "event_removed"
  | "event_closed"
  | "event_started"
  | "no_consent"
  | "guest_removed"
  | "answered"
  | "do_not_message"
  | "no_phone";

export function retrySkip(m: HeldMessage, now: number): RetrySkip | null {
  if (m.channel !== "whatsapp" || m.state !== "failed" || m.errorCode !== WA_HELD) return "not_held";
  if (m.isRetry) return "is_retry";
  if (m.retried) return "retried";
  if (m.failedAt === null || now < m.failedAt + RETRY_AFTER_MS) return "too_soon";
  if (m.superseded) return "superseded";
  if (!m.hasTemplate) return "no_template";
  if (m.event.deleted) return "event_removed";
  if (!answersOpen(m.event.status)) return "event_closed";
  if (m.event.startAt !== null && now >= m.event.startAt) return "event_started";
  if (!m.event.consent) return "no_consent";
  if (m.guest.deleted) return "guest_removed";
  if (!PENDING_STATUSES.includes(m.guest.status)) return "answered";
  if (m.guest.stopped) return "do_not_message";
  if (!m.guest.hasPhone) return "no_phone";
  return null;
}

export type RetryOrg = {
  auto: AutoOrgSettings;
  autoUsed: number;
  sender: { ok: true; platform: boolean; room: number } | { ok: false; code: string };
};
export type RetryEvent = { eventLimit: number | null; eventUsed: number };

export type RetryWait =
  "org_paused" | "paused" | "quiet_hours" | "no_sender" | "sender_changed" | "platform_limit" | "org_limit" | "event_limit" | "next_run";

export type RetryPlan = {
  retry: HeldMessage[];
  wait: { id: string; reason: RetryWait }[];
  skip: { id: string; reason: RetrySkip }[];
};

export function planHeldRetries(p: {
  now: number;
  messages: readonly HeldMessage[];
  orgs: ReadonlyMap<string, RetryOrg>;
  events: ReadonlyMap<string, RetryEvent>;
  max?: number;
}): RetryPlan {
  const out: RetryPlan = { retry: [], wait: [], skip: [] };
  const takenOrg = new Map<string, number>();
  const takenEvent = new Map<string, number>();
  const max = p.max ?? MAX_RETRIES_PER_RUN;
  const order = [...p.messages].sort((a, b) => (a.failedAt ?? 0) - (b.failedAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const m of order) {
    const skip = retrySkip(m, p.now);
    if (skip) {
      out.skip.push({ id: m.id, reason: skip });
      continue;
    }
    const orgTaken = takenOrg.get(m.orgId) ?? 0;
    const evTaken = takenEvent.get(m.eventId) ?? 0;
    const wait =
      retryWait(m, p.orgs.get(m.orgId), p.events.get(m.eventId), p.now, orgTaken, evTaken) ?? (out.retry.length >= max ? "next_run" : null);
    if (wait) {
      out.wait.push({ id: m.id, reason: wait });
      continue;
    }
    out.retry.push(m);
    takenOrg.set(m.orgId, orgTaken + 1);
    takenEvent.set(m.eventId, evTaken + 1);
  }
  return out;
}

function retryWait(
  m: HeldMessage,
  org: RetryOrg | undefined,
  ev: RetryEvent | undefined,
  now: number,
  orgTaken: number,
  evTaken: number,
): RetryWait | null {
  return waitOf(m.platform, m.event.paused, org, ev, now, orgTaken, evTaken);
}

function waitOf(
  platform: boolean | null,
  eventPaused: boolean,
  org: RetryOrg | undefined,
  ev: RetryEvent | undefined,
  now: number,
  orgTaken: number,
  evTaken: number,
): RetryWait | null {
  const e = ev ?? { eventLimit: null, eventUsed: 0 };
  return !org || !org.sender.ok
    ? "no_sender"
    : org.auto.paused
      ? "org_paused"
      : eventPaused
        ? "paused"
        : inQuietHours(now, org.auto)
          ? "quiet_hours"
          : platform !== null && org.sender.platform !== platform
            ? "sender_changed"
            : org.sender.room - orgTaken <= 0
              ? "platform_limit"
              : org.auto.dailyLimit - org.autoUsed - orgTaken <= 0
                ? "org_limit"
                : e.eventLimit !== null && e.eventLimit - e.eventUsed - evTaken <= 0
                  ? "event_limit"
                  : null;
}

export function retryGroupHold(p: {
  now: number;
  event: HeldMessage["event"];
  org: RetryOrg | undefined;
  limits: RetryEvent | undefined;
  orgTaken?: number;
  evTaken?: number;
}): { skip: RetrySkip } | { wait: RetryWait } | null {
  const e = p.event;
  const skip: RetrySkip | null = e.deleted
    ? "event_removed"
    : !answersOpen(e.status)
      ? "event_closed"
      : e.startAt !== null && p.now >= e.startAt
        ? "event_started"
        : !e.consent
          ? "no_consent"
          : null;
  if (skip) return { skip };
  const wait = waitOf(null, e.paused, p.org, p.limits, p.now, p.orgTaken ?? 0, p.evTaken ?? 0);
  return wait ? { wait } : null;
}

export function retryRecheck(p: {
  now: number;
  message: HeldMessage;
  org: RetryOrg;
  event: RetryEvent;
}): { skip: RetrySkip } | { wait: RetryWait } | null {
  const skip = retrySkip({ ...p.message, isRetry: false, retried: false }, p.now);
  if (skip) return { skip };
  const wait = retryWait(p.message, p.org, p.event, p.now, 0, 0);
  return wait ? { wait } : null;
}

export type HeldRetryState = "due" | "queued" | "tried";

export function heldRetryState(
  m: HeldMessage,
  retry: { state: string } | null,
  now: number,
  org?: Pick<RetryOrg, "auto" | "sender">,
): HeldRetryState | null {
  if (m.channel !== "whatsapp" || m.state !== "failed" || m.errorCode !== WA_HELD || m.isRetry) return null;
  if (retry) return retry.state === "queued" || retry.state === "sending" ? "queued" : "tried";
  const earliest = Math.max(now, (m.failedAt ?? now) + RETRY_AFTER_MS);
  const at = org ? quietEndsAt(earliest, org.auto) : earliest;
  if (retrySkip({ ...m, retried: false }, at) !== null) return null;
  if (m.event.paused) return null;
  if (org && (org.auto.paused || !org.sender.ok || org.sender.platform !== m.platform)) return null;
  return "due";
}
