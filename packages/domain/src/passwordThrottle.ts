export const FREE_FAILURES = 5;
export const FIRST_WAIT_MS = 30_000;
export const LONGEST_WAIT_MS = 60 * 60_000;
export const STOP_AFTER_FAILURES = 100;
export const KNOWN_DEVICE_DAYS = 30;
const MAX_DOUBLINGS = 20;

export function waitAfter(failures: number): number {
  if (failures < FREE_FAILURES) return 0;
  const doublings = Math.min(failures - FREE_FAILURES, MAX_DOUBLINGS);
  return Math.min(FIRST_WAIT_MS * 2 ** doublings, LONGEST_WAIT_MS);
}

export interface FailureRecord {
  failures: number;
  lastAt: number;
}

export type PasswordGate =
  { allow: true } | { allow: false; reason: "slowed"; retryAfterMs: number } | { allow: false; reason: "reset_needed" };

export function passwordGate(record: FailureRecord | null | undefined, now: number, knownDevice: boolean): PasswordGate {
  if (!record || record.failures <= 0) return { allow: true };
  const stopped = record.failures >= STOP_AFTER_FAILURES;
  if (stopped && !knownDevice) return { allow: false, reason: "reset_needed" };
  if (knownDevice && !stopped) return { allow: true };
  const until = record.lastAt + (stopped ? FIRST_WAIT_MS : waitAfter(record.failures));
  return now < until ? { allow: false, reason: "slowed", retryAfterMs: until - now } : { allow: true };
}

export function waitMinutes(retryAfterMs: number): number {
  return Math.max(1, Math.ceil(retryAfterMs / 60_000));
}
