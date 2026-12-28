import { describe, expect, it } from "vitest";
import {
  autoKey,
  DAY_MS,
  DEFAULT_AUTO_CONFIG,
  DEFAULT_AUTO_ORG,
  HOUR_MS,
  MAX_RETRIES_PER_RUN,
  planAuto,
  planHeldRetries,
  retriedFrom,
  RETRY_AFTER_MS,
  RETRY_RULE,
  retrySkip,
  riyadhAt,
  WA_EXPERIMENT,
  WA_HELD,
  WA_MARKETING_OFF,
  type AutoGuest,
  type AutoInput,
  type AutoMessage,
  type HeldMessage,
  type RetryEvent,
  type RetryOrg,
} from "../src/index.ts";
import { EVENT_START, heldMessage, NOON_IN_RIYADH_OUTSIDE_QUIET_HOURS, type HeldChanges } from "./heldMessage.ts";

const T = NOON_IN_RIYADH_OUTSIDE_QUIET_HOURS;
const START = EVENT_START;

let n = 0;
function held(p: HeldChanges = {}): HeldMessage {
  const id = `m${String(n++).padStart(3, "0")}`;
  return heldMessage({ id, orgId: "orgA", eventId: "evA", guestId: `g${n}` }, p);
}
function org(p: Partial<RetryOrg> = {}): RetryOrg {
  return { auto: DEFAULT_AUTO_ORG, autoUsed: 0, sender: { ok: true, platform: true, room: 500 }, ...p };
}
const orgs = (o: RetryOrg = org()) => new Map([["orgA", o]]);
const events = (e: RetryEvent = { eventLimit: null, eventUsed: 0 }) => new Map([["evA", e]]);
const plan = (messages: HeldMessage[], p: { now?: number; org?: RetryOrg; event?: RetryEvent; max?: number } = {}) =>
  planHeldRetries({ now: p.now ?? T, messages, orgs: orgs(p.org), events: events(p.event), max: p.max });

describe("which held message is retried", () => {
  it("one held back exactly a day ago is retried; a minute short of a day is not yet", () => {
    expect(RETRY_AFTER_MS).toBe(24 * HOUR_MS);
    expect(retrySkip(held({ failedAt: T - DAY_MS }), T)).toBeNull();
    expect(retrySkip(held({ failedAt: T - DAY_MS + 60_000 }), T)).toBe("too_soon");
    expect(retrySkip(held({ failedAt: T - 3 * DAY_MS }), T)).toBeNull();
    expect(retrySkip(held({ failedAt: null }), T)).toBe("too_soon");
  });

  it("only 131049 on WhatsApp: 131050, 130472, other codes and email are never retried", () => {
    for (const code of [WA_MARKETING_OFF, WA_EXPERIMENT, "131026", "131047", "do_not_message", null]) {
      expect(retrySkip(held({ errorCode: code }), T), String(code)).toBe("not_held");
    }
    expect(retrySkip(held({ channel: "email" }), T)).toBe("not_held");
    expect(retrySkip(held({ state: "sent" }), T)).toBe("not_held");
  });

  it("once only: never a retry of a retry, never a second retry of one message", () => {
    expect(retrySkip(held({ isRetry: true, failedAt: T - 5 * DAY_MS }), T)).toBe("is_retry");
    expect(retrySkip(held({ retried: true, failedAt: T - 5 * DAY_MS }), T)).toBe("retried");
  });

  it("a later WhatsApp message to the guest stands in for it", () => {
    expect(retrySkip(held({ superseded: true }), T)).toBe("superseded");
  });

  it("a closed, archived, deleted or started event gets none; an event with no date does", () => {
    expect(retrySkip(held({ event: { status: "closed" } }), T)).toBe("event_closed");
    expect(retrySkip(held({ event: { status: "archived" } }), T)).toBe("event_closed");
    expect(retrySkip(held({ event: { deleted: true } }), T)).toBe("event_removed");
    expect(retrySkip(held({ event: { startAt: T } }), T)).toBe("event_started");
    expect(retrySkip(held({ event: { startAt: T - DAY_MS } }), T)).toBe("event_started");
    expect(retrySkip(held({ event: { startAt: T + 60_000 } }), T)).toBeNull();
    expect(retrySkip(held({ event: { startAt: null } }), T)).toBeNull();
  });

  it("the same checks as a send: consent, the guest still on the list, not stopped, a number, a template", () => {
    expect(retrySkip(held({ event: { consent: false } }), T)).toBe("no_consent");
    expect(retrySkip(held({ guest: { deleted: true } }), T)).toBe("guest_removed");
    expect(retrySkip(held({ guest: { stopped: true } }), T)).toBe("do_not_message");
    expect(retrySkip(held({ guest: { hasPhone: false } }), T)).toBe("no_phone");
    expect(retrySkip(held({ hasTemplate: false }), T)).toBe("no_template");
  });

  it("a guest who answered gets no retry of any kind, the details before the event included", () => {
    expect(retrySkip(held({ guest: { status: "confirmed" } }), T)).toBe("answered");
    expect(retrySkip(held({ guest: { status: "declined" } }), T)).toBe("answered");
    expect(retrySkip(held({ kind: "reminder", guest: { status: "no_answer" } }), T)).toBeNull();
    const detailsGoToConfirmedGuestsOnly = "the details go to confirmed guests only";
    expect(retrySkip(held({ kind: "details", guest: { status: "confirmed" } }), T), detailsGoToConfirmedGuestsOnly).toBe("answered");
    expect(retrySkip(held({ kind: "details", guest: { status: "declined" } }), T)).toBe("answered");
    expect(plan([held({ kind: "details", guest: { status: "confirmed" } })]).retry).toEqual([]);
  });
});

describe("the run's plan", () => {
  it("retries the oldest failure first and reports why the rest wait or are skipped", () => {
    const a = held({ failedAt: T - 2 * DAY_MS });
    const b = held({ failedAt: T - 3 * DAY_MS });
    const c = held({ errorCode: WA_MARKETING_OFF });
    const p = plan([a, b, c]);
    expect(p.retry.map((x) => x.id)).toEqual([b.id, a.id]);
    expect(p.skip).toEqual([{ id: c.id, reason: "not_held" }]);
    expect(p.wait).toEqual([]);
  });

  it("the shared number's daily and monthly room: what does not fit waits for a later run", () => {
    const list = [held(), held(), held()];
    const p = plan(list, { org: org({ sender: { ok: true, platform: true, room: 2 } }) });
    expect(p.retry).toHaveLength(2);
    expect(p.wait).toEqual([{ id: list[2]!.id, reason: "platform_limit" }]);
    expect(plan(list, { org: org({ sender: { ok: true, platform: true, room: 0 } }) }).wait.map((w) => w.reason)).toEqual([
      "platform_limit",
      "platform_limit",
      "platform_limit",
    ]);
  });

  it("the organisation's own number has no shared limit, but the automatic limits hold", () => {
    const list = [held({ platform: false }), held({ platform: false }), held({ platform: false })];
    const own = org({ sender: { ok: true, platform: false, room: Infinity }, auto: { ...DEFAULT_AUTO_ORG, dailyLimit: 10 }, autoUsed: 9 });
    const p = plan(list, { org: own });
    expect(p.retry).toHaveLength(1);
    expect(p.wait.map((w) => w.reason)).toEqual(["org_limit", "org_limit"]);
    const ev = plan(list, { org: org({ sender: { ok: true, platform: false, room: Infinity } }), event: { eventLimit: 5, eventUsed: 3 } });
    expect(ev.retry).toHaveLength(2);
    expect(ev.wait.map((w) => w.reason)).toEqual(["event_limit"]);
  });

  it("waits through pause all, the event's pause, the quiet hours, a held or missing sender, and a changed sender", () => {
    const one = [held()];
    expect(plan(one, { org: org({ auto: { ...DEFAULT_AUTO_ORG, paused: true } }) }).wait[0]?.reason).toBe("org_paused");
    expect(plan([held({ event: { paused: true } })]).wait[0]?.reason).toBe("paused");
    expect(plan(one, { now: riyadhAt("2026-12-10", "23:30")! }).wait[0]?.reason).toBe("quiet_hours");
    expect(plan(one, { org: org({ sender: { ok: false, code: "platform_held" } }) }).wait[0]?.reason).toBe("no_sender");
    expect(plan(one, { org: org({ sender: { ok: true, platform: false, room: Infinity } }) }).wait[0]?.reason).toBe("sender_changed");
    expect(planHeldRetries({ now: T, messages: one, orgs: new Map(), events: new Map() }).wait[0]?.reason).toBe("no_sender");
  });

  it("at most so many per run; the rest go on the next", () => {
    expect(MAX_RETRIES_PER_RUN).toBeGreaterThan(0);
    const p = plan([held(), held(), held()], { max: 2 });
    expect(p.retry).toHaveLength(2);
    expect(p.wait.map((w) => w.reason)).toEqual(["next_run"]);
  });

  it("the retry's dedupe key names its first message, so the message table holds it to one", () => {
    expect(autoKey.retry("m42")).toBe("auto:retry:m42");
    expect(retriedFrom(autoKey.retry("m42"))).toBe("m42");
    expect(retriedFrom("auto:fallback:m42")).toBeNull();
    expect(retriedFrom(null)).toBeNull();
    expect(retriedFrom("auto:retry:")).toBeNull();
    expect(RETRY_RULE).toBe("retry");
  });
});

describe("email after WhatsApp, for 131049 and 131050", () => {
  const TPL = {
    name: "auto_test",
    language: "ar",
    status: "APPROVED",
    category: "MARKETING",
    body: "{{1}} {{2}} {{3}}",
    buttons: [],
    namedParams: false,
  };
  const guest = (p: Partial<AutoGuest> & { id: string }): AutoGuest => ({
    status: "not_called",
    createdAt: T - 3 * DAY_MS,
    phone: "966520998001",
    email: "guest@check.example",
    stopped: false,
    inWindow: false,
    answerVia: null,
    ...p,
  });
  const msg = (p: Partial<AutoMessage> & { id: string; guestId: string }): AutoMessage => ({
    channel: "whatsapp",
    kind: "invitation",
    state: "failed",
    errorCode: WA_HELD,
    createdAt: T - 2 * DAY_MS,
    dedupeKey: `invitation:whatsapp:${p.guestId}`,
    ...p,
  });
  const input = (p: Partial<AutoInput>): AutoInput => ({
    now: T,
    config: { ...DEFAULT_AUTO_CONFIG, template: TPL, fallback: { on: true, hours: 6 } },
    org: DEFAULT_AUTO_ORG,
    event: { status: "active", startsOn: "2026-12-20", startAt: START },
    eventPaused: false,
    consent: true,
    inviteSince: null,
    whatsappOn: true,
    orgUsed: 0,
    eventUsed: 0,
    guests: [],
    messages: [],
    marks: new Set(),
    ...p,
  });

  for (const code of [WA_HELD, WA_MARKETING_OFF]) {
    it(`${code}: the guest gets the invitation by email at once; with no email, a call flag`, () => {
      const p = planAuto(input({ guests: [guest({ id: "g1" })], messages: [msg({ id: "w1", guestId: "g1", errorCode: code })] }));
      expect(p.sends).toEqual([
        expect.objectContaining({ key: autoKey.fallback("w1"), guestId: "g1", rule: "fallback", channel: "email", kind: "invitation" }),
      ]);
      const q = planAuto(
        input({ guests: [guest({ id: "g1", email: null })], messages: [msg({ id: "w1", guestId: "g1", errorCode: code })] }),
      );
      expect(q.sends).toEqual([]);
      expect(q.calls).toEqual([{ key: autoKey.call("fallback", "w1"), guestId: "g1", rule: "fallback", reason: "not_delivered" }]);
    });
  }

  it("the retry shares its first message's email: no second email when the retry is held back too, or is late", () => {
    const g = guest({ id: "g1" });
    const first = msg({ id: "w1", guestId: "g1" });
    const mail = msg({
      id: "e1",
      guestId: "g1",
      channel: "email",
      state: "sent",
      errorCode: null,
      createdAt: T - 2 * DAY_MS + 60_000,
      dedupeKey: autoKey.fallback("w1"),
    });
    const again = msg({ id: "w2", guestId: "g1", createdAt: T - 2 * HOUR_MS, dedupeKey: autoKey.retry("w1") });
    expect(planAuto(input({ guests: [g], messages: [first, mail, again] })).sends).toEqual([]);
    const late = { ...again, state: "sent", errorCode: null, createdAt: T - 7 * HOUR_MS };
    const p = planAuto(input({ guests: [g], messages: [first, mail, late] }));
    expect(p.sends).toEqual([]);
    expect(p.upcoming).toEqual([]);
    const sentNotLateYet = { ...again, state: "sent", errorCode: null, createdAt: T - HOUR_MS };
    expect(planAuto(input({ guests: [g], messages: [first, mail, sentNotLateYet] })).upcoming, "the one email went").toEqual([]);
    const noRetry = msg({
      id: "w9",
      guestId: "g1",
      state: "sent",
      errorCode: null,
      createdAt: T - HOUR_MS,
      dedupeKey: "invitation:whatsapp:g1",
    });
    expect(planAuto(input({ guests: [g], messages: [noRetry] })).upcoming).toEqual([
      { rule: "fallback", step: "", at: T + 5 * HOUR_MS, count: 1 },
    ]);
  });

  it("a retry held back when no email went for its first message sends the one email then", () => {
    const g = guest({ id: "g1" });
    const p = planAuto(
      input({
        guests: [g],
        messages: [
          msg({ id: "w1", guestId: "g1" }),
          msg({ id: "w2", guestId: "g1", createdAt: T - HOUR_MS, dedupeKey: autoKey.retry("w1") }),
        ],
        marks: new Set(),
      }),
    );
    expect(
      p.sends.map((s) => s.key),
      "the key stays the first message's, retry or not",
    ).toEqual([autoKey.fallback("w1")]);
    const none = guest({ id: "g2", email: null });
    const q = planAuto(
      input({
        guests: [none],
        messages: [
          msg({ id: "w3", guestId: "g2" }),
          msg({ id: "w4", guestId: "g2", createdAt: T - HOUR_MS, dedupeKey: autoKey.retry("w3") }),
        ],
        marks: new Set([autoKey.call("fallback", "w3")]),
      }),
    );
    expect(q.calls).toEqual([]);
  });

  it("an email the team sent by hand after the first WhatsApp attempt is the fallback: no second email when the retry is held back again", () => {
    const g = guest({ id: "g1" });
    const first = msg({ id: "w1", guestId: "g1" });
    const byHand = msg({
      id: "e1",
      guestId: "g1",
      channel: "email",
      state: "sent",
      errorCode: null,
      createdAt: T - 2 * DAY_MS + 60_000,
      dedupeKey: "invitation:email:g1",
    });
    const again = msg({ id: "w2", guestId: "g1", createdAt: T - HOUR_MS, dedupeKey: autoKey.retry("w1") });
    const p = planAuto(input({ guests: [g], messages: [first, byHand, again] }));
    expect(p.sends).toEqual([]);
    expect(p.calls).toEqual([]);
    const byHandOnItsWay = { ...byHand, state: "queued" };
    expect(planAuto(input({ guests: [g], messages: [first, byHandOnItsWay, again] })).sends).toEqual([]);
    const lateRetry = { ...again, state: "sent", errorCode: null, createdAt: T - 7 * HOUR_MS };
    expect(planAuto(input({ guests: [g], messages: [first, byHand, lateRetry] })).sends).toEqual([]);
    const fresh = { ...again, state: "sent", errorCode: null, createdAt: T - HOUR_MS };
    expect(planAuto(input({ guests: [g], messages: [first, byHand, fresh] })).upcoming).toEqual([]);
  });

  it("an older failed email sent again by hand after the WhatsApp attempt is the fallback, queued or sent", () => {
    const g = guest({ id: "g1" });
    const first = msg({ id: "w1", guestId: "g1" });
    const older = msg({
      id: "e1",
      guestId: "g1",
      channel: "email",
      errorCode: null,
      createdAt: T - 2 * DAY_MS - 3 * HOUR_MS,
      dedupeKey: "invitation:email:g1",
    });
    const again = msg({ id: "w2", guestId: "g1", createdAt: T - HOUR_MS, dedupeKey: autoKey.retry("w1") });
    for (const resent of [
      { ...older, state: "queued" },
      { ...older, state: "sending" },
      { ...older, state: "sent", sentAt: T - 2 * DAY_MS + HOUR_MS },
    ]) {
      for (const messages of [[older, first].map((m) => (m.id === "e1" ? resent : m)), [resent, first, again]]) {
        const p = planAuto(input({ guests: [g], messages }));
        expect(p.sends, JSON.stringify(resent)).toEqual([]);
        expect(p.calls).toEqual([]);
      }
    }
    for (const sentBeforeTheWhatsAppAttemptOrFailedAgain of [
      { ...older, state: "sent", sentAt: T - 2 * DAY_MS - HOUR_MS },
      { ...older, state: "failed", errorCode: "bounced", sentAt: null },
    ]) {
      expect(
        planAuto(input({ guests: [g], messages: [sentBeforeTheWhatsAppAttemptOrFailedAgain, first] })).sends.map((s) => s.key),
        JSON.stringify(sentBeforeTheWhatsAppAttemptOrFailedAgain),
      ).toEqual([autoKey.fallback("w1")]);
    }
  });

  it("an email that failed, came before the WhatsApp attempt, or is of another kind does not count", () => {
    const g = guest({ id: "g1" });
    const first = msg({ id: "w1", guestId: "g1" });
    const again = msg({ id: "w2", guestId: "g1", createdAt: T - HOUR_MS, dedupeKey: autoKey.retry("w1") });
    const mail = (p: Partial<AutoMessage>): AutoMessage => ({
      ...msg({
        id: "e1",
        guestId: "g1",
        channel: "email",
        state: "sent",
        errorCode: null,
        createdAt: T - 2 * DAY_MS + 60_000,
        dedupeKey: "x",
      }),
      ...p,
    });
    for (const other of [
      mail({ state: "failed", errorCode: "bounced" }),
      mail({ createdAt: T - 3 * DAY_MS }),
      mail({ kind: "reminder" }),
    ]) {
      expect(
        planAuto(input({ guests: [g], messages: [other, first, again].sort((a, b) => a.createdAt - b.createdAt) })).sends.map((s) => s.key),
        JSON.stringify(other),
      ).toEqual([autoKey.fallback("w1")]);
    }
  });
});
