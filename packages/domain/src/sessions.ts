export const MAX_SESSIONS = 12;
const MAX_SESSION_NAME_CHARS = 80;

export type SessionInput = { name: string; startsAt: string | null };

export function guestStartTime(sessions: readonly { id: string; startsAt: string | null }[], sessionId: string | null): string | null {
  const own = sessions.find((session) => session.id === sessionId);
  if (own) return own.startsAt;
  return sessions.flatMap(({ startsAt }) => (startsAt ? [startsAt] : [])).sort()[0] ?? null;
}

export function cleanTime(raw: unknown): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? `${String(h).padStart(2, "0")}:${m[2]}` : null;
}

export function cleanSession(
  input: unknown,
  others: readonly string[],
  same: (a: string, b: string) => boolean,
): { ok: true; session: SessionInput } | { ok: false; error: "name_required" | "name_taken" | "time_invalid" } {
  const r = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const name = String(r.name ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SESSION_NAME_CHARS);
  if (!name) return { ok: false, error: "name_required" };
  if (others.some((o) => same(o, name))) return { ok: false, error: "name_taken" };
  const rawTime = r.startsAt;
  const empty = rawTime === null || rawTime === undefined || String(rawTime).trim() === "";
  const startsAt = empty ? null : cleanTime(rawTime);
  if (!empty && !startsAt) return { ok: false, error: "time_invalid" };
  return { ok: true, session: { name, startsAt } };
}

export const NO_SESSION_KEY = "";

export type SessionHolds = { guests: number; places: number; arrivals: number };

export function sessionRemoval(
  holds: SessionHolds,
):
  | { ok: true }
  | { ok: false; error: "session_in_use"; guests: number }
  | { ok: false; error: "session_seated"; places: number; arrivals: number } {
  if (holds.guests > 0) return { ok: false, error: "session_in_use", guests: holds.guests };
  if (holds.places > 0 || holds.arrivals > 0) return { ok: false, error: "session_seated", places: holds.places, arrivals: holds.arrivals };
  return { ok: true };
}
