import { riyadhDayStart } from "./platformWhatsApp.ts";
import { RIYADH_OFFSET_MS } from "./riyadhTime.ts";
import { cleanTime } from "./sessions.ts";
import { type ReminderStep, REMINDER_HOUR } from "./autoConfig.ts";

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

export const riyadhDay = (t: number): string => new Date(t + RIYADH_OFFSET_MS).toISOString().slice(0, 10);

export const riyadhMinutes = (t: number): number => Math.floor(((((t + RIYADH_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS) / 60000);

export function riyadhAt(date: string, time = "00:00"): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = cleanTime(time);
  if (!d || !t) return null;
  const [h, m] = t.split(":").map(Number) as [number, number];
  const ms = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), h, m);
  if (!Number.isFinite(ms)) return null;
  const rolledOverToAnotherDay = new Date(ms).toISOString().slice(0, 10) !== date;
  if (rolledOverToAnotherDay) return null;
  return ms - RIYADH_OFFSET_MS;
}

const minutesOf = (hm: string) => {
  const [h, m] = hm.split(":").map(Number) as [number, number];
  return h * 60 + m;
};

export function inQuietHours(t: number, q: { quietStart: string; quietEnd: string }): boolean {
  const s = minutesOf(q.quietStart);
  const e = minutesOf(q.quietEnd);
  if (s === e) return false;
  const m = riyadhMinutes(t);
  return s < e ? m >= s && m < e : m >= s || m < e;
}

export function quietEndsAt(t: number, q: { quietStart: string; quietEnd: string }): number {
  if (!inQuietHours(t, q)) return t;
  let end = riyadhDayStart(t) + minutesOf(q.quietEnd) * 60000;
  if (end <= t) end += DAY_MS;
  return end;
}

export function eventStartAt(
  startsOn: string | null | undefined,
  sessionTimes: readonly (string | null | undefined)[] = [],
): number | null {
  if (!startsOn) return null;
  const times = sessionTimes
    .map((x) => cleanTime(x))
    .filter((x): x is string => Boolean(x))
    .sort();
  return riyadhAt(startsOn, times[0] ?? "00:00");
}

export function addDays(date: string, days: number): string {
  const at = riyadhAt(date, "12:00");
  return at === null ? date : riyadhDay(at + days * DAY_MS);
}

export const MIN_GAP_MS = 12 * HOUR_MS;

export function stepDueAt(step: ReminderStep, ctx: { startsOn: string | null; invitedAt: number }): number | null {
  if (step.kind === "hours_after") return ctx.invitedAt + step.hours * HOUR_MS;
  if (!ctx.startsOn) return null;
  return riyadhAt(addDays(ctx.startsOn, -step.days), REMINDER_HOUR);
}
