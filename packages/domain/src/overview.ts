import { isReadOnlyEvent } from "./eventStatus.ts";
import type { EventSummary } from "./guest.ts";
import { MESSAGE_STATES, type MessageState } from "./invitations.ts";
import { can, type Action, type Role } from "./permissions.ts";
import { DELIVERED_STATES, inviteStage, SENT_STATES } from "./sends.ts";
import { isStatus, PENDING_STATUSES, STATUSES, type Status } from "./status.ts";

export type StatRow = { eventId: string; status: string; state: string | null; guests: number; seats: number };

export type Tally = { guests: number; seats: number };

export type InviteProgress = { messaged: number; sent: number; delivered: number; answered: number; failed: number };

export type EventStats = EventSummary & {
  byStatus: Record<Status, Tally>;
  invites: InviteProgress | null;
};

const isMessageState = (v: unknown): v is MessageState => typeof v === "string" && (MESSAGE_STATES as readonly string[]).includes(v);
const noTallies = () => Object.fromEntries(STATUSES.map((s) => [s, { guests: 0, seats: 0 }])) as Record<Status, Tally>;
const noInvites = (): InviteProgress => ({ messaged: 0, sent: 0, delivered: 0, answered: 0, failed: 0 });

export function eventStats(
  events: readonly Omit<EventSummary, "guestCount" | "confirmedCount">[],
  rows: readonly StatRow[],
  withMessages: boolean,
): EventStats[] {
  const acc = new Map(events.map((e) => [e.id, { byStatus: noTallies(), invites: noInvites() }]));
  for (const r of rows) {
    const a = acc.get(r.eventId);
    if (!a || !isStatus(r.status)) continue;
    a.byStatus[r.status].guests += r.guests;
    a.byStatus[r.status].seats += r.seats;
    if (!isMessageState(r.state)) continue;
    const stage = inviteStage({ state: r.state }, r.status);
    if (stage === "none") continue;
    a.invites.messaged += r.guests;
    if (SENT_STATES.includes(r.state)) a.invites.sent += r.guests;
    if (DELIVERED_STATES.includes(r.state)) a.invites.delivered += r.guests;
    if (stage === "answered") a.invites.answered += r.guests;
    if (stage === "failed") a.invites.failed += r.guests;
  }
  return events.map((e) => {
    const { byStatus, invites } = acc.get(e.id)!;
    return {
      ...e,
      guestCount: STATUSES.reduce((n, s) => n + byStatus[s].guests, 0),
      confirmedCount: byStatus.confirmed.guests,
      byStatus,
      invites: withMessages ? invites : null,
    };
  });
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export function daysUntil(startsOn: string | null | undefined, today: string): number | null {
  if (!startsOn || !ISO_DATE.test(startsOn) || !ISO_DATE.test(today)) return null;
  return Math.round((Date.parse(`${startsOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
}

export function isUpcoming(e: Pick<EventSummary, "status" | "startsOn">, today: string): boolean {
  return !isReadOnlyEvent(e.status) && (daysUntil(e.startsOn, today) ?? 0) >= 0;
}

export type HomeTotals = {
  events: number;
  guests: number;
  confirmed: number;
  pending: number;
  declined: number;
  confirmedSeats: number;
  byStatus: Record<Status, Tally>;
  fromSample: boolean;
  sampleLeftOut: boolean;
};

export type HomeOverview = { upcoming: EventStats[]; earlier: EventStats[]; counted: EventStats[]; totals: HomeTotals };

export function aheadAndEarlier<E extends Pick<EventSummary, "status" | "startsOn">>(events: readonly E[], today: string) {
  const byDate = (dir: 1 | -1) => (a: E, b: E) => {
    if (!a.startsOn || !b.startsOn) return (a.startsOn ? 0 : 1) - (b.startsOn ? 0 : 1);
    return dir * a.startsOn.localeCompare(b.startsOn);
  };
  return {
    upcoming: events.filter((e) => isUpcoming(e, today)).sort(byDate(1)),
    earlier: events.filter((e) => !isUpcoming(e, today)).sort(byDate(-1)),
  };
}

export function homeOverview(stats: readonly EventStats[], today: string, readsMessages: boolean): HomeOverview {
  const shown = readsMessages ? stats : stats.map((e) => ({ ...e, invites: null }));
  const { upcoming, earlier } = aheadAndEarlier(shown, today);
  const real = upcoming.filter((e) => !e.isSample);
  const counted = real.length ? real : upcoming;
  const byStatus = noTallies();
  for (const e of counted) {
    for (const s of STATUSES) {
      byStatus[s].guests += e.byStatus[s].guests;
      byStatus[s].seats += e.byStatus[s].seats;
    }
  }
  const sum = (list: readonly Status[]) => list.reduce((n, s) => n + byStatus[s].guests, 0);
  return {
    upcoming,
    earlier,
    counted,
    totals: {
      events: counted.length,
      guests: sum(STATUSES),
      confirmed: byStatus.confirmed.guests,
      pending: sum(PENDING_STATUSES),
      declined: byStatus.declined.guests,
      confirmedSeats: byStatus.confirmed.seats,
      byStatus,
      fromSample: counted.length > 0 && real.length === 0,
      sampleLeftOut: real.length > 0 && real.length < upcoming.length,
    },
  };
}

export type NextStepKind = "door" | "no_date" | "no_guests" | "undelivered" | "to_call" | "waiting";
export type NextStep = { event: EventStats; kind: NextStepKind; count: number };

const ANSWERS_DUE_DAYS = 7;
const NEEDED_FOR: Record<NextStepKind, Action> = {
  door: "door.read",
  no_date: "event.edit",
  no_guests: "guest.import",
  undelivered: "message.read",
  to_call: "guest.update",
  waiting: "guest.update",
};

export function nextSteps(events: readonly EventStats[], today: string, role: Role): NextStep[] {
  return events.flatMap((event) => {
    const days = daysUntil(event.startsOn, today);
    const { not_called, no_answer, tentative } = event.byStatus;
    const due: [NextStepKind, number][] = [
      ["door", days === 0 ? event.guestCount : 0],
      ["no_date", days === null ? 1 : 0],
      ["no_guests", event.guestCount === 0 ? 1 : 0],
      ["undelivered", event.invites?.failed ?? 0],
      ["to_call", not_called.guests],
      ["waiting", days !== null && days <= ANSWERS_DUE_DAYS ? no_answer.guests + tentative.guests : 0],
    ];
    return due.filter(([kind, count]) => count > 0 && can(role, NEEDED_FOR[kind])).map(([kind, count]) => ({ event, kind, count }));
  });
}
