import { describe, expect, it } from "vitest";
import {
  addDays,
  autoKey,
  chooseChannel,
  cleanAutoConfig,
  cleanAutoOrg,
  DEFAULT_AUTO_CONFIG,
  DEFAULT_AUTO_ORG,
  detailsLetter,
  detailsText,
  eventStartAt,
  HOUR_MS,
  DAY_MS,
  inQuietHours,
  planAuto,
  planSummary,
  quietEndsAt,
  readAutoConfig,
  readAutoOrg,
  riyadhAt,
  riyadhDay,
  riyadhDayStart,
  riyadhMinutes,
  stepDueAt,
  stepId,
  type AutoConfig,
  type AutoGuest,
  type AutoInput,
  type AutoMessage,
} from "../src/index.ts";

const T = riyadhAt("2026-12-10", "10:00")!;
const TPL = {
  name: "auto_test",
  language: "ar",
  status: "APPROVED",
  category: "MARKETING",
  body: "{{1}} {{2}} {{3}}",
  buttons: [],
  namedParams: false,
};

function guest(p: Partial<AutoGuest> & { id: string }): AutoGuest {
  return {
    status: "not_called",
    createdAt: T - HOUR_MS,
    phone: "966520998001",
    email: null,
    stopped: false,
    inWindow: false,
    answerVia: null,
    ...p,
  };
}
let n = 0;
function msg(p: Partial<AutoMessage> & { guestId: string }): AutoMessage {
  return {
    id: `m${n++}`,
    channel: "whatsapp",
    kind: "invitation",
    state: "sent",
    errorCode: null,
    createdAt: T - 2 * DAY_MS,
    dedupeKey: null,
    ...p,
  };
}
function config(p: Partial<AutoConfig>): AutoConfig {
  return { ...DEFAULT_AUTO_CONFIG, template: TPL, ...p };
}
function input(p: Partial<AutoInput>): AutoInput {
  return {
    now: T,
    config: config({}),
    org: DEFAULT_AUTO_ORG,
    event: { status: "active", startsOn: "2026-12-20", startAt: riyadhAt("2026-12-20", "19:00") },
    eventPaused: false,
    consent: true,
    inviteSince: T - DAY_MS,
    whatsappOn: true,
    orgUsed: 0,
    eventUsed: 0,
    guests: [],
    messages: [],
    marks: new Set(),
    ...p,
  };
}

describe("a held shared WhatsApp number", () => {
  it("sends by email where it can and holds the rest, with no call flag", () => {
    const opts = { prefer: "whatsapp" as const, whatsappOn: false, whatsappHeld: true, hasTemplate: true };
    expect(chooseChannel({ phone: "966520990001", email: "a@check.example", inWindow: false }, opts)).toEqual({
      channel: "email",
      template: false,
    });
    expect(chooseChannel({ phone: "966520990001", email: null, inWindow: false }, opts)).toEqual({ none: "whatsapp_held" });
    expect(chooseChannel({ phone: null, email: null, inWindow: false }, opts)).toEqual({ none: "no_channel" });
  });
});

describe("time in Riyadh", () => {
  it("days, minutes and instants at UTC+3, with no daylight saving", () => {
    expect(riyadhDay(Date.UTC(2026, 11, 10, 20, 59))).toBe("2026-12-10");
    expect(riyadhDay(Date.UTC(2026, 11, 10, 21, 0))).toBe("2026-12-11");
    expect(riyadhMinutes(T)).toBe(600);
    expect(riyadhAt("2026-12-20", "19:00")).toBe(Date.UTC(2026, 11, 20, 16, 0));
    expect(riyadhAt("2026-07-01", "19:00")).toBe(Date.UTC(2026, 6, 1, 16, 0));
    expect(riyadhAt("2026-13-01")).toBeNull();
    expect(riyadhAt("2026-12-01", "25:00")).toBeNull();
    expect(riyadhAt("2026-04-31")).toBeNull();
    expect(riyadhDayStart(T)).toBe(Date.UTC(2026, 11, 9, 21, 0));
    expect(addDays("2026-12-01", -2)).toBe("2026-11-29");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
  });
  it("the event starts at its earliest session time, or at the start of its day", () => {
    expect(eventStartAt("2026-12-20", ["21:00", null, "19:30", "bad"])).toBe(riyadhAt("2026-12-20", "19:30"));
    expect(eventStartAt("2026-12-20", [])).toBe(riyadhAt("2026-12-20", "00:00"));
    expect(eventStartAt(null, ["19:00"])).toBeNull();
  });
});

describe("quiet hours", () => {
  const q = DEFAULT_AUTO_ORG;
  const at = (hm: string, day = "2026-12-10") => riyadhAt(day, hm)!;
  it("22:00 to 08:00 Riyadh time is quiet, wrapping past midnight", () => {
    expect(inQuietHours(at("21:59"), q)).toBe(false);
    expect(inQuietHours(at("22:00"), q)).toBe(true);
    expect(inQuietHours(at("03:00"), q)).toBe(true);
    expect(inQuietHours(at("07:59"), q)).toBe(true);
    expect(inQuietHours(at("08:00"), q)).toBe(false);
  });
  it("held sends wait until the end of the quiet hours, the same night or the next morning", () => {
    expect(quietEndsAt(at("23:00"), q)).toBe(at("08:00", "2026-12-11"));
    expect(quietEndsAt(at("03:00"), q)).toBe(at("08:00"));
    expect(quietEndsAt(at("12:00"), q)).toBe(at("12:00"));
  });
  it("hours that do not wrap, and none at all when start and end are equal", () => {
    const day = { quietStart: "13:00", quietEnd: "15:00" };
    expect(inQuietHours(at("14:00"), day)).toBe(true);
    expect(inQuietHours(at("15:00"), day)).toBe(false);
    expect(inQuietHours(at("23:00"), { quietStart: "00:00", quietEnd: "00:00" })).toBe(false);
  });
});

describe("settings", () => {
  it("an event's rules are checked; missing parts keep their defaults", () => {
    const r = cleanAutoConfig({
      invite: { on: true },
      remind: {
        on: true,
        steps: [
          { kind: "days_before", days: 3 },
          { kind: "hours_after", hours: 48 },
          { kind: "days_before", days: 3 },
        ],
      },
    });
    expect(r.ok && r.config.invite).toEqual({ on: true, channel: "whatsapp" });
    expect(r.ok && r.config.remind.steps.map(stepId)).toEqual(["d3", "h48"]);
    expect(r.ok && r.config.fallback.hours).toBe(6);
    expect(r.ok && r.config.details.hours).toBe(24);
    expect(cleanAutoConfig({ remind: { steps: [1, 2, 3, 4] } })).toEqual({ ok: false, error: "steps_too_many" });
    expect(cleanAutoConfig({ remind: { steps: [{ kind: "days_before", days: 0 }] } })).toEqual({ ok: false, error: "steps_invalid" });
    expect(cleanAutoConfig({ remind: { steps: [{ kind: "weeks", days: 1 }] } })).toEqual({ ok: false, error: "steps_invalid" });
    expect(cleanAutoConfig({ fallback: { hours: 0 } })).toEqual({ ok: false, error: "hours_invalid" });
    expect(cleanAutoConfig({ details: { mapUrl: "http://maps.example/x" } })).toEqual({ ok: false, error: "map_url_invalid" });
    expect(cleanAutoConfig({ details: { mapUrl: "javascript:alert(1)" } })).toEqual({ ok: false, error: "map_url_invalid" });
    expect(cleanAutoConfig({ details: { mapUrl: "https://maps.example/x" } }).ok).toBe(true);
    expect(cleanAutoConfig({ invite: { channel: "sms" } })).toEqual({ ok: false, error: "channel_invalid" });
    expect(cleanAutoConfig({ eventLimit: 0 })).toEqual({ ok: false, error: "limit_invalid" });
    expect(cleanAutoConfig({ template: { name: 1 } })).toEqual({ ok: false, error: "template_invalid" });
  });
  it("reminders with no step stay off", () => {
    const r = cleanAutoConfig({ remind: { on: true, steps: [] } });
    expect(r.ok && r.config.remind.on).toBe(false);
  });
  it("a stored config or organisation setting that does not read gives the defaults", () => {
    expect(readAutoConfig("{bad")).toEqual(DEFAULT_AUTO_CONFIG);
    expect(readAutoConfig(null)).toEqual(DEFAULT_AUTO_CONFIG);
    expect(readAutoOrg('{"quietStart":"9"}')).toEqual(DEFAULT_AUTO_ORG);
    expect(cleanAutoOrg({ quietStart: "23:30", quietEnd: "7:00", dailyLimit: 500, paused: true })).toEqual({
      ok: true,
      settings: { quietStart: "23:30", quietEnd: "07:00", dailyLimit: 500, paused: true },
    });
    expect(cleanAutoOrg({ dailyLimit: -1 })).toEqual({ ok: false, error: "limit_invalid" });
    expect(cleanAutoOrg({ quietEnd: "24:00" })).toEqual({ ok: false, error: "quiet_invalid" });
  });
});

describe("reminder steps", () => {
  it("days before the event at 10:00 Riyadh time; hours after the invitation", () => {
    expect(stepDueAt({ kind: "days_before", days: 2 }, { startsOn: "2026-12-20", invitedAt: T })).toBe(riyadhAt("2026-12-18", "10:00"));
    expect(stepDueAt({ kind: "hours_after", hours: 48 }, { startsOn: null, invitedAt: T })).toBe(T + 48 * HOUR_MS);
    expect(stepDueAt({ kind: "days_before", days: 2 }, { startsOn: null, invitedAt: T })).toBeNull();
  });
});

describe("choosing a channel", () => {
  const opts = { prefer: "whatsapp" as const, whatsappOn: true, hasTemplate: true };
  it("WhatsApp in the open window goes free-form; outside it only with a template", () => {
    expect(chooseChannel({ phone: "9665", email: null, inWindow: true }, opts)).toEqual({ channel: "whatsapp", template: false });
    expect(chooseChannel({ phone: "9665", email: null, inWindow: false }, opts)).toEqual({ channel: "whatsapp", template: true });
  });
  it("with no template outside the window, email; with no address either, held for a template", () => {
    const noTpl = { ...opts, hasTemplate: false };
    expect(chooseChannel({ phone: "9665", email: "a@check.example", inWindow: false }, noTpl)).toEqual({
      channel: "email",
      template: false,
    });
    expect(chooseChannel({ phone: "9665", email: null, inWindow: false }, noTpl)).toEqual({ none: "no_template" });
  });
  it("email first when asked; no number and no address is no channel; WhatsApp not connected counts as no number", () => {
    expect(chooseChannel({ phone: "9665", email: "a@check.example", inWindow: false }, { ...opts, prefer: "email" })).toEqual({
      channel: "email",
      template: false,
    });
    expect(chooseChannel({ phone: null, email: null, inWindow: false }, opts)).toEqual({ none: "no_channel" });
    expect(chooseChannel({ phone: "9665", email: null, inWindow: true }, { ...opts, whatsappOn: false })).toEqual({ none: "no_channel" });
  });
});

describe("rule 1: invite new guests", () => {
  const on = config({ invite: { on: true, channel: "whatsapp" } });
  it("guests added after the rule went on are invited, once", () => {
    const g1 = guest({ id: "g1" });
    const old = guest({ id: "g0", createdAt: T - 3 * DAY_MS });
    const p = planAuto(input({ config: on, guests: [g1, old] }));
    expect(p.sends).toEqual([
      {
        key: autoKey.invite("g1"),
        guestId: "g1",
        rule: "invite",
        step: "",
        channel: "whatsapp",
        kind: "invitation",
        template: true,
        dueAt: T,
      },
    ]);
    const again = planAuto(
      input({
        config: on,
        guests: [g1],
        messages: [msg({ guestId: "g1", dedupeKey: autoKey.invite("g1"), state: "queued", createdAt: T })],
      }),
    );
    expect(again.sends).toEqual([]);
  });
  it("invite everyone not yet invited when the rule went on with that choice", () => {
    const old = guest({ id: "g0", createdAt: T - 30 * DAY_MS });
    expect(planAuto(input({ config: on, guests: [old], inviteSince: 0 })).sends).toHaveLength(1);
  });
  it("skips guests already invited by hand, answered guests, and lists stopped guests as held", () => {
    const p = planAuto(
      input({
        config: on,
        guests: [guest({ id: "a" }), guest({ id: "b", status: "confirmed" }), guest({ id: "c", stopped: true })],
        messages: [msg({ guestId: "a", channel: "email", state: "failed" })],
      }),
    );
    expect(p.sends).toEqual([]);
    expect(p.held).toEqual([{ guestId: "c", rule: "invite", step: "", reason: "do_not_message" }]);
  });
  it("no number and no address: a call flag, once", () => {
    const g = guest({ id: "g", phone: null });
    const p = planAuto(input({ config: on, guests: [g] }));
    expect(p.calls).toEqual([{ key: autoKey.call("invite", "g"), guestId: "g", rule: "invite", reason: "no_channel" }]);
    expect(planAuto(input({ config: on, guests: [g], marks: new Set([autoKey.call("invite", "g")]) })).calls).toEqual([]);
  });
  it("no template outside the window: email when there is an address, held otherwise", () => {
    const noTpl = config({ invite: { on: true, channel: "whatsapp" }, template: null });
    const p = planAuto(
      input({
        config: noTpl,
        guests: [guest({ id: "m", email: "m@check.example" }), guest({ id: "w" }), guest({ id: "x", inWindow: true })],
      }),
    );
    expect(p.sends.map((s) => [s.guestId, s.channel, s.template])).toEqual([
      ["m", "email", false],
      ["x", "whatsapp", false],
    ]);
    expect(p.held).toEqual([{ guestId: "w", rule: "invite", step: "", reason: "no_template" }]);
  });
});

describe("rule 2: reminders", () => {
  const steps = [
    { kind: "days_before" as const, days: 2 },
    { kind: "hours_after" as const, hours: 48 },
  ];
  const on = config({ remind: { on: true, steps } });
  const invited = (id: string, at = T - 3 * DAY_MS, p: Partial<Omit<AutoMessage, "guestId">> = {}) =>
    msg({ guestId: id, createdAt: at, state: "delivered", ...p });

  it("an invited guest with no answer gets the step that is due, once", () => {
    const g = guest({ id: "g" });
    const p = planAuto(input({ config: on, guests: [g], messages: [invited("g")] }));
    expect(p.sends.map((s) => [s.rule, s.step, s.kind, s.channel])).toEqual([["remind", "h48", "reminder", "whatsapp"]]);
    expect(p.upcoming).toEqual([{ rule: "remind", step: "d2", at: riyadhAt("2026-12-18", "10:00"), count: 1 }]);
    const sent = msg({ guestId: "g", kind: "reminder", createdAt: T, dedupeKey: autoKey.remind("h48", "g") });
    expect(planAuto(input({ config: on, guests: [g], messages: [invited("g"), sent] })).sends).toEqual([]);
  });
  it("two steps due at once send only the later one", () => {
    const late = riyadhAt("2026-12-19", "12:00")!;
    const p = planAuto(input({ now: late, config: on, guests: [guest({ id: "g" })], messages: [invited("g", T - 3 * DAY_MS)] }));
    expect(p.sends.map((s) => s.step)).toEqual(["d2"]);
  });
  it("stops at an answer, an opt-out, a closed event and the event's start", () => {
    const msgs = [invited("a"), invited("b"), invited("c")];
    const guests = [guest({ id: "a", status: "confirmed" }), guest({ id: "b", status: "declined" }), guest({ id: "c", stopped: true })];
    expect(planAuto(input({ config: on, guests, messages: msgs })).sends).toEqual([]);
    const g = [guest({ id: "d" })];
    const m = [invited("d")];
    expect(
      planAuto(input({ config: on, guests: g, messages: m, event: { status: "closed", startsOn: "2026-12-20", startAt: null } })).blocked,
    ).toBe("event_closed");
    expect(
      planAuto(input({ config: on, guests: g, messages: m, event: { status: "archived", startsOn: "2026-12-20", startAt: null } })).sends,
    ).toEqual([]);
    const after = riyadhAt("2026-12-20", "19:00")! + 1;
    expect(planAuto(input({ now: after, config: on, guests: g, messages: m })).sends).toEqual([]);
  });
  it("a step that came due before the invitation (or within 12 hours of it) never goes", () => {
    const g = guest({ id: "g" });
    const lateInvite = riyadhAt("2026-12-18", "09:00")!;
    const p = planAuto(
      input({
        now: riyadhAt("2026-12-18", "12:00")!,
        config: config({ remind: { on: true, steps: [{ kind: "days_before", days: 2 }] } }),
        guests: [g],
        messages: [invited("g", lateInvite)],
      }),
    );
    expect(p.sends).toEqual([]);
  });
  it("a reminder sent by hand near the step's time covers it", () => {
    const g = guest({ id: "g" });
    const byHand = msg({ guestId: "g", kind: "reminder", createdAt: T - HOUR_MS, dedupeKey: "reminder:whatsapp:g:2026-12-10" });
    expect(planAuto(input({ config: on, guests: [g], messages: [invited("g"), byHand] })).sends).toEqual([]);
  });
  it("goes by the channel of the invitation; email invitations get email reminders", () => {
    const g = guest({ id: "g", email: "g@check.example" });
    const p = planAuto(input({ config: on, guests: [g], messages: [invited("g", T - 3 * DAY_MS, { channel: "email" })] }));
    expect(p.sends[0]?.channel).toBe("email");
  });
  it("only invitations that reached the guest count (a failed one is the fallback's)", () => {
    const g = guest({ id: "g" });
    expect(planAuto(input({ config: on, guests: [g], messages: [invited("g", T - 3 * DAY_MS, { state: "failed" })] })).sends).toEqual([]);
  });
});

describe("rule 3: fallback", () => {
  const on = config({ fallback: { on: true, hours: 6 } });
  it("a failed WhatsApp message goes again by email when the guest has an address", () => {
    const g = guest({ id: "g", email: "g@check.example" });
    const failed = msg({ guestId: "g", state: "failed", errorCode: "131026", createdAt: T - HOUR_MS });
    const p = planAuto(input({ config: on, guests: [g], messages: [failed] }));
    expect(p.sends).toEqual([
      {
        key: autoKey.fallback(failed.id),
        guestId: "g",
        rule: "fallback",
        step: "",
        channel: "email",
        kind: "invitation",
        template: false,
        dueAt: T - HOUR_MS,
        answersSendOf: T - HOUR_MS,
      },
    ]);
  });
  it("a fallback names the time of the send it answers, also when that send was only late", () => {
    const g = guest({ id: "g", email: "g@check.example" });
    const sent = msg({ guestId: "g", state: "sent", createdAt: T - 7 * HOUR_MS });
    expect(planAuto(input({ config: on, guests: [g], messages: [sent] })).sends).toMatchObject([
      { rule: "fallback", dueAt: T - HOUR_MS, answersSendOf: T - 7 * HOUR_MS },
    ]);
  });
  it("a guest in a sheet not handed over gets no fallback invitation, whichever was made first; the call flag and a reminder's fallback stay", () => {
    const g = guest({ id: "g", email: "g@check.example" });
    const failed = msg({ guestId: "g", state: "failed", errorCode: "131026", createdAt: T - HOUR_MS });
    const sheet = (p: Omit<Partial<AutoMessage>, "guestId">) =>
      msg({ guestId: "g", channel: "outside", state: "prepared", createdAt: T - 2 * HOUR_MS, ...p });
    const plan = (messages: AutoMessage[], who = g) => planAuto(input({ config: on, guests: [who], messages }));
    expect(plan([sheet({}), failed]).sends).toEqual([]);
    expect(plan([failed, sheet({ createdAt: T - 30 * 60_000 })]).sends).toEqual([]);
    expect(plan([sheet({ state: "sent", sentAt: T - 90 * 60_000 }), failed]).sends).toMatchObject([
      { rule: "fallback", kind: "invitation" },
    ]);
    expect(plan([sheet({}), failed], { ...g, email: null }).calls).toMatchObject([{ rule: "fallback", reason: "not_delivered" }]);
    const reminder = msg({ guestId: "g", kind: "reminder", state: "failed", errorCode: "131026", createdAt: T - HOUR_MS });
    const invited = msg({ guestId: "g", state: "read", createdAt: T - 3 * HOUR_MS });
    expect(plan([invited, sheet({}), reminder]).sends).toMatchObject([{ rule: "fallback", kind: "reminder" }]);
  });
  it("a sheet made at the same moment as the failed send counts as the later of the two, in whatever order they are read", () => {
    const g = guest({ id: "g", email: "g@check.example" });
    const failed = msg({ guestId: "g", state: "failed", errorCode: "131026", createdAt: T - HOUR_MS });
    const handedSheet = msg({ guestId: "g", channel: "outside", state: "sent", createdAt: T - HOUR_MS, sentAt: T - HOUR_MS });
    expect(planAuto(input({ config: on, guests: [g], messages: [failed, handedSheet] })).sends).toEqual([]);
    expect(planAuto(input({ config: on, guests: [g], messages: [handedSheet, failed] })).sends).toEqual([]);
  });
  it("not delivered within the hours set: email; before that, it is ahead", () => {
    const g = guest({ id: "g", email: "g@check.example" });
    const sent = msg({ guestId: "g", state: "sent", createdAt: T - 5 * HOUR_MS });
    const early = planAuto(input({ config: on, guests: [g], messages: [sent] }));
    expect(early.sends).toEqual([]);
    expect(early.upcoming).toEqual([{ rule: "fallback", step: "", at: T + HOUR_MS, count: 1 }]);
    expect(planAuto(input({ now: T + 2 * HOUR_MS, config: on, guests: [g], messages: [sent] })).sends).toHaveLength(1);
    const evening = msg({ guestId: "g", state: "sent", createdAt: riyadhAt("2026-12-10", "19:00")! });
    expect(planAuto(input({ now: riyadhAt("2026-12-10", "20:00")!, config: on, guests: [g], messages: [evening] })).upcoming).toEqual([
      { rule: "fallback", step: "", at: riyadhAt("2026-12-11", "08:00"), count: 1 },
    ]);
    const delivered = { ...sent, state: "delivered" };
    expect(planAuto(input({ now: T + 2 * HOUR_MS, config: on, guests: [g], messages: [delivered] })).sends).toEqual([]);
  });
  it("with no address: a call flag; a reminder that failed falls back as a reminder", () => {
    const g = guest({ id: "g" });
    const failed = msg({ guestId: "g", state: "failed", errorCode: "131026" });
    expect(planAuto(input({ config: on, guests: [g], messages: [failed] })).calls).toEqual([
      { key: autoKey.call("fallback", failed.id), guestId: "g", rule: "fallback", reason: "not_delivered" },
    ]);
    const h = guest({ id: "h", email: "h@check.example" });
    const rem = msg({ guestId: "h", kind: "reminder", state: "failed", errorCode: "template_required" });
    expect(planAuto(input({ config: on, guests: [h], messages: [msg({ guestId: "h", state: "read" }), rem] })).sends[0]?.kind).toBe(
      "reminder",
    );
  });
  it("never for a stop, an answered guest, or twice", () => {
    const g = guest({ id: "g", email: "g@check.example" });
    expect(
      planAuto(input({ config: on, guests: [g], messages: [msg({ guestId: "g", state: "failed", errorCode: "do_not_message" })] })).sends,
    ).toEqual([]);
    const failed = msg({ guestId: "g", state: "failed", errorCode: "131026" });
    expect(planAuto(input({ config: on, guests: [{ ...g, status: "declined" }], messages: [failed] })).sends).toEqual([]);
    const fb = msg({ guestId: "g", channel: "email", state: "sent", dedupeKey: autoKey.fallback(failed.id), createdAt: T });
    expect(planAuto(input({ config: on, guests: [g], messages: [failed, fb] })).sends).toEqual([]);
  });
  it("a failed email with no WhatsApp to try is a call flag", () => {
    const g = guest({ id: "g", phone: null, email: "g@check.example" });
    const p = planAuto(
      input({ config: on, guests: [g], messages: [msg({ guestId: "g", channel: "email", state: "failed", errorCode: "bounced" })] }),
    );
    expect(p.calls).toHaveLength(1);
    expect(p.sends).toEqual([]);
  });
});

describe("rule 4: before the event", () => {
  const on = config({ details: { on: true, hours: 24, mapUrl: "https://maps.example/x" }, detailsTemplate: TPL });
  const start = riyadhAt("2026-12-20", "19:00")!;
  it("confirmed guests get the details 24 hours before, once, by the channel they answered on", () => {
    const g = guest({ id: "g", status: "confirmed", email: "g@check.example" });
    const answered = msg({ guestId: "g", channel: "email", state: "answered" });
    const before = planAuto(input({ config: on, guests: [g], messages: [answered] }));
    expect(before.sends).toEqual([]);
    expect(before.upcoming).toEqual([{ rule: "details", step: "", at: start - 24 * HOUR_MS, count: 1 }]);
    const night = planAuto(input({ now: start - 20 * HOUR_MS, config: on, guests: [g], messages: [answered] }));
    expect(night.held.map((h) => h.reason)).toEqual(["quiet_hours"]);
    const p = planAuto(input({ now: start - 10 * HOUR_MS, config: on, guests: [g], messages: [answered] }));
    expect(p.sends.map((s) => [s.rule, s.kind, s.channel])).toEqual([["details", "details", "email"]]);
    expect(planAuto(input({ now: start + 1, config: on, guests: [g], messages: [answered] })).sends).toEqual([]);
  });
  it("only confirmed guests; WhatsApp answers get WhatsApp, with the details template outside the window", () => {
    const g = guest({ id: "g", status: "confirmed", answerVia: "whatsapp" });
    const n2 = guest({ id: "n", status: "not_called" });
    const p = planAuto(input({ now: start - HOUR_MS, config: on, guests: [g, n2] }));
    expect(p.sends.map((s) => [s.guestId, s.channel, s.template])).toEqual([["g", "whatsapp", true]]);
  });
});

describe("guards", () => {
  const on = config({ invite: { on: true, channel: "whatsapp" } });
  const many = Array.from({ length: 5 }, (_, i) => guest({ id: `g${i}` }));
  it("quiet hours hold every message until 08:00; call flags still go", () => {
    const night = riyadhAt("2026-12-10", "23:00")!;
    const p = planAuto(input({ now: night, config: on, guests: [...many, guest({ id: "x", phone: null })], inviteSince: 0 }));
    expect(p.sends).toEqual([]);
    expect(p.held.filter((h) => h.reason === "quiet_hours")).toHaveLength(5);
    expect(p.resumeAt).toBe(riyadhAt("2026-12-11", "08:00"));
    expect(p.calls).toHaveLength(1);
  });
  it("the organisation's and the event's daily limits", () => {
    const org = planAuto(input({ config: on, guests: many, inviteSince: 0, org: { ...DEFAULT_AUTO_ORG, dailyLimit: 10 }, orgUsed: 7 }));
    expect(org.sends).toHaveLength(3);
    expect(org.held.map((h) => h.reason)).toEqual(["org_limit", "org_limit"]);
    const ev = planAuto(input({ config: { ...on, eventLimit: 4 }, guests: many, inviteSince: 0, eventUsed: 2 }));
    expect(ev.sends).toHaveLength(2);
    expect(new Set(ev.held.map((h) => h.reason))).toEqual(new Set(["event_limit"]));
    const run = planAuto(input({ config: on, guests: many, inviteSince: 0, maxPerRun: 4 }));
    expect(run.held.map((h) => h.reason)).toEqual(["next_run"]);
  });
  it("pause all, the event's pause and missing consent hold everything, calls too", () => {
    const g = [...many, guest({ id: "x", phone: null })];
    for (const [p, reason] of [
      [{ org: { ...DEFAULT_AUTO_ORG, paused: true } }, "org_paused"],
      [{ eventPaused: true }, "paused"],
      [{ consent: false }, "no_consent"],
    ] as const) {
      const plan = planAuto(input({ config: on, guests: g, inviteSince: 0, ...p }));
      expect(plan.sends).toEqual([]);
      expect(plan.calls).toEqual([]);
      expect(plan.held).toHaveLength(6);
      expect(new Set(plan.held.map((h) => h.reason))).toEqual(new Set([reason]));
    }
  });
  it("with a limit, the details and fallbacks go before reminders and invitations", () => {
    const cfg = config({ invite: { on: true, channel: "whatsapp" }, fallback: { on: true, hours: 6 } });
    const a = guest({ id: "a" });
    const b = guest({ id: "b", email: "b@check.example", createdAt: T - 9 * DAY_MS });
    const failed = msg({ guestId: "b", state: "failed", errorCode: "131026" });
    const p = planAuto(input({ config: cfg, guests: [a, b], messages: [failed], org: { ...DEFAULT_AUTO_ORG, dailyLimit: 1 } }));
    expect(p.sends.map((s) => s.rule)).toEqual(["fallback"]);
    expect(planSummary(p)).toEqual({
      next: [{ rule: "fallback", step: "", count: 1 }],
      calls: 0,
      held: [{ reason: "org_limit", count: 1 }],
    });
  });
  it("once the event has started, no rule sends anything", () => {
    const cfg = config({ invite: { on: true, channel: "whatsapp" }, fallback: { on: true, hours: 6 } });
    const g = guest({ id: "g", email: "g@check.example" });
    const p = planAuto(
      input({
        now: riyadhAt("2026-12-20", "19:00")!,
        config: cfg,
        guests: [g],
        messages: [msg({ guestId: "g", state: "failed", errorCode: "131026" })],
      }),
    );
    expect(p).toMatchObject({ blocked: "event_started", sends: [], calls: [] });
  });
  it("no rule on: nothing", () => {
    expect(planAuto(input({ config: DEFAULT_AUTO_CONFIG, guests: many })).blocked).toBe("off");
  });
});

describe("the words of the details", () => {
  const f = {
    nameAr: "حفل الفحص",
    startsOn: "2026-12-20",
    time: "19:00",
    venue: "قاعة الفحص",
    mapUrl: "https://maps.example/x",
    seats: 2,
    session: "الاستقبال",
  };
  it("time, session, place, map link and seats, and the personal link", () => {
    const text = detailsText("جهة الفحص", "الأستاذ فحص", f, "https://app.example/a/tok");
    expect(text).toContain("الموعد: 2026-12-20 الساعة 19:00");
    expect(text).toContain("المكان: قاعة الفحص");
    expect(text).toContain("https://maps.example/x");
    expect(text).toContain("المقاعد: مقعدان");
    expect(text).toContain("https://app.example/a/tok");
    const l = detailsLetter("جهة الفحص", "الأستاذ فحص", { ...f, mapUrl: null, time: null, session: null, seats: 1 });
    expect(l.lines).toContain("جهة الفحص يسعدها حضوركم في حفل الفحص. هذه تفاصيل الحضور:");
    expect(l.lines).toContain("الموعد: الأحد، 20 ديسمبر 2026");
    expect(l.lines).toContain("المقاعد: مقعد واحد");
    expect(l.lines.join(" ")).not.toContain("الخريطة");
    expect(`${l.subject} ${l.lines.join(" ")}`).not.toMatch(/[–—]/);
  });
});
