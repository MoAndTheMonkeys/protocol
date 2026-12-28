import { describe, expect, it } from "vitest";
import {
  DEFAULT_AUTO_ORG,
  heldRetryState,
  retryGroupHold,
  retryRecheck,
  riyadhAt,
  WA_MARKETING_OFF,
  type HeldMessage,
  type RetryOrg,
} from "../src/index.ts";
import { EVENT_START, heldMessage, NOON_IN_RIYADH_OUTSIDE_QUIET_HOURS, type HeldChanges } from "./heldMessage.ts";

const T = NOON_IN_RIYADH_OUTSIDE_QUIET_HOURS;
const START = EVENT_START;

const first = (p: HeldChanges = {}) => heldMessage({ id: "m1", orgId: "o1", eventId: "e1", guestId: "g1" }, p);
const org = (p: Partial<RetryOrg> = {}): RetryOrg => ({
  auto: DEFAULT_AUTO_ORG,
  autoUsed: 0,
  sender: { ok: true, platform: true, room: Infinity },
  ...p,
});
const recheck = (m: HeldMessage, o: RetryOrg = org(), ev = { eventLimit: null as number | null, eventUsed: 0 }, now = T) =>
  retryRecheck({ now, message: m, org: o, event: ev });

describe("a queued retry, checked again right before it goes", () => {
  it("goes when nothing changed; its own existence does not count as a second retry", () => {
    expect(recheck(first({ retried: true }))).toBeNull();
  });

  it("for good: the event started or closed, consent withdrawn, the guest answered, another message since", () => {
    expect(recheck(first({ event: { startAt: T - 60_000 } }))).toEqual({ skip: "event_started" });
    expect(recheck(first({ event: { status: "closed" } }))).toEqual({ skip: "event_closed" });
    expect(recheck(first({ event: { consent: false } }))).toEqual({ skip: "no_consent" });
    expect(recheck(first({ guest: { status: "confirmed" } }))).toEqual({ skip: "answered" });
    expect(recheck(first({ superseded: true }))).toEqual({ skip: "superseded" });
    expect(recheck(first({ state: "queued" }))).toEqual({ skip: "not_held" });
  });

  it("for now: pause all, the event's pause, the quiet hours, the day's limits", () => {
    expect(recheck(first(), org({ auto: { ...DEFAULT_AUTO_ORG, paused: true } }))).toEqual({ wait: "org_paused" });
    expect(recheck(first({ event: { paused: true } }))).toEqual({ wait: "paused" });
    expect(recheck(first(), org(), undefined, riyadhAt("2026-12-10", "23:30")!)).toEqual({ wait: "quiet_hours" });
    const twoOtherAutomaticMessagesToday = org({ auto: { ...DEFAULT_AUTO_ORG, dailyLimit: 3 }, autoUsed: 2 });
    expect(recheck(first(), twoOtherAutomaticMessagesToday), "they leave the retry a place").toBeNull();
    expect(recheck(first(), org({ auto: { ...DEFAULT_AUTO_ORG, dailyLimit: 3 }, autoUsed: 3 }))).toEqual({ wait: "org_limit" });
    expect(recheck(first(), org(), { eventLimit: 1, eventUsed: 1 })).toEqual({ wait: "event_limit" });
  });
});

describe("what holds back every retry of one event in a run", () => {
  const ev = (p: Partial<HeldMessage["event"]> = {}): HeldMessage["event"] => ({
    status: "active",
    deleted: false,
    startAt: START,
    consent: true,
    paused: false,
    ...p,
  });
  const hold = (
    e = ev(),
    o: RetryOrg | undefined = org(),
    limits = { eventLimit: null as number | null, eventUsed: 0 },
    now = T,
    taken = 0,
  ) => retryGroupHold({ now, event: e, org: o, limits, orgTaken: taken, evTaken: taken });

  it("nothing when its organisation and itself may send", () => {
    expect(hold()).toBeNull();
    expect(hold(ev({ startAt: null }))).toBeNull();
  });

  it("for good: gone, closed, started, no consent", () => {
    expect(hold(ev({ deleted: true }))).toEqual({ skip: "event_removed" });
    expect(hold(ev({ status: "archived" }))).toEqual({ skip: "event_closed" });
    expect(hold(ev({ startAt: T }))).toEqual({ skip: "event_started" });
    expect(hold(ev({ consent: false }))).toEqual({ skip: "no_consent" });
  });

  it("for now: no sender, a pause, the quiet hours, a full limit (with what the run already took)", () => {
    expect(retryGroupHold({ now: T, event: ev(), org: undefined, limits: undefined })).toEqual({ wait: "no_sender" });
    expect(hold(ev(), org({ sender: { ok: false, code: "channel_not_connected" } }))).toEqual({ wait: "no_sender" });
    expect(hold(ev(), org({ auto: { ...DEFAULT_AUTO_ORG, paused: true } }))).toEqual({ wait: "org_paused" });
    expect(hold(ev({ paused: true }))).toEqual({ wait: "paused" });
    expect(hold(ev(), org(), undefined, riyadhAt("2026-12-10", "23:30")!)).toEqual({ wait: "quiet_hours" });
    expect(hold(ev(), org({ sender: { ok: true, platform: true, room: 1 } }), undefined, T, 1)).toEqual({ wait: "platform_limit" });
    expect(hold(ev(), org({ auto: { ...DEFAULT_AUTO_ORG, dailyLimit: 2 }, autoUsed: 1 }), undefined, T, 1)).toEqual({ wait: "org_limit" });
    expect(hold(ev(), org(), { eventLimit: 3, eventUsed: 3 })).toEqual({ wait: "event_limit" });
    expect(hold(ev(), org({ auto: { ...DEFAULT_AUTO_ORG, dailyLimit: 2 }, autoUsed: 1 }))).toBeNull();
  });
});

describe("the retry state the screens show for a 131049 failure", () => {
  it("due when the rule will retry it, a day after the failure", () => {
    expect(heldRetryState(first({ failedAt: T - 60_000 }), null, T)).toBe("due");
    expect(heldRetryState(first(), null, T)).toBe("due");
  });

  it("no promise when no retry will come: closed or started by then, answered, stopped, already stood in for", () => {
    expect(heldRetryState(first({ event: { status: "closed" } }), null, T)).toBeNull();
    const startsBeforeTheDayIsUp = { startAt: T + 3_600_000 };
    expect(heldRetryState(first({ failedAt: T, event: startsBeforeTheDayIsUp }), null, T)).toBeNull();
    expect(heldRetryState(first({ guest: { status: "declined" } }), null, T)).toBeNull();
    expect(heldRetryState(first({ guest: { stopped: true } }), null, T)).toBeNull();
    expect(heldRetryState(first({ superseded: true }), null, T)).toBeNull();
    expect(heldRetryState(first({ event: { consent: false } }), null, T)).toBeNull();
  });

  it("queued while the retry is on its way, tried once it went or failed", () => {
    expect(heldRetryState(first(), { state: "queued" }, T)).toBe("queued");
    expect(heldRetryState(first(), { state: "sending" }, T)).toBe("queued");
    for (const state of ["sent", "delivered", "read", "answered", "failed"]) expect(heldRetryState(first(), { state }, T)).toBe("tried");
  });

  it("no promise while a pause or the sender holds it; the quiet hours and the day's limits only delay it", () => {
    expect(heldRetryState(first(), null, T, org())).toBe("due");
    expect(heldRetryState(first({ event: { paused: true } }), null, T, org())).toBeNull();
    expect(heldRetryState(first(), null, T, org({ auto: { ...DEFAULT_AUTO_ORG, paused: true } }))).toBeNull();
    expect(heldRetryState(first(), null, T, org({ sender: { ok: false, code: "channel_not_connected" } }))).toBeNull();
    expect(heldRetryState(first(), null, T, org({ sender: { ok: true, platform: false, room: Infinity } }))).toBeNull();
    expect(heldRetryState(first(), null, riyadhAt("2026-12-10", "23:30")!, org())).toBe("due");
    expect(heldRetryState(first(), null, T, org({ auto: { ...DEFAULT_AUTO_ORG, dailyLimit: 1 }, autoUsed: 1 }))).toBe("due");
    expect(heldRetryState(first(), null, T, org({ sender: { ok: true, platform: true, room: 0 } }))).toBe("due");
    expect(heldRetryState(first({ event: { paused: true } }), { state: "queued" }, T, org())).toBe("queued");
  });

  it("nothing for other codes, other states, or the retry itself", () => {
    expect(heldRetryState(first({ errorCode: WA_MARKETING_OFF }), null, T)).toBeNull();
    expect(heldRetryState(first({ state: "sent" }), null, T)).toBeNull();
    expect(heldRetryState(first({ isRetry: true }), null, T)).toBeNull();
  });
});

describe("no promise when the quiet hours leave no time before the event", () => {
  it("held Wednesday 23:30 for a Friday 07:30 event, quiet 22:00 to 08:00: the first send would be Friday 08:00, after the start", () => {
    const held = riyadhAt("2026-12-09", "23:30")!;
    const e = { status: "active", deleted: false, startAt: riyadhAt("2026-12-11", "07:30")!, consent: true, paused: false };
    expect(heldRetryState(first({ failedAt: held, event: e }), null, held, org())).toBeNull();
    const noOrganisationSoNoQuietHours = undefined;
    expect(heldRetryState(first({ failedAt: held, event: e }), null, held, noOrganisationSoNoQuietHours)).toBe("due");
    const atNineThatFriday = { ...e, startAt: riyadhAt("2026-12-11", "09:00")! };
    expect(heldRetryState(first({ failedAt: held, event: atNineThatFriday }), null, held, org())).toBe("due");
  });
});
