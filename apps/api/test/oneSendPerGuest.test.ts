import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DAY_MS, HOUR_MS, type AutoConfig } from "@protocol/domain";
import { INVITE_BY_WHATSAPP, MAIL_OF_THE_SECOND_GUEST, PHONE_KEY_OF_THE_GUEST, teamWithAutomaticSending } from "./sendQueueWorld.ts";

type Team = Awaited<ReturnType<typeof teamWithAutomaticSending>>;

const ALREADY_SENT = [{ guestId: "g1", reason: "already_sent" }];
const IN_TEN_MINUTES = 10 * 60_000;
const NUMBER_THE_FAKE_SENDER_FAILS_FOR_GOOD = "0520990599";

const liveInvitations = (w: Team, guestId: string, channel: string) =>
  w.count(
    `message WHERE direction = 'out' AND kind = 'invitation' AND guest_id = '${guestId}' AND channel = '${channel}' AND state != 'failed'`,
  );

async function automaticInvitationsOn() {
  const w = await teamWithAutomaticSending();
  expect((await w.saveRules(INVITE_BY_WHATSAPP)).status).toBe(200);
  return w;
}

describe("one live invitation per guest and channel, whoever queued it", () => {
  it("a WhatsApp invitation scheduled by a person, the automatic rules invite the guest before its time: the scheduled send skips the guest", async () => {
    const w = await automaticInvitationsOn();
    const later = await w.sendByHand("invitation", "whatsapp", ["g1"], Date.now() + IN_TEN_MINUTES);
    expect(later.status).toBe(202);
    await w.cron();
    await w.deliver();
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(1);

    expect(await w.dispatchScheduled(later.body.scheduled!.runAt + 1)).toBe(1);
    await w.deliver();
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(1);
    expect(liveInvitations(w, "g1", "whatsapp")).toBe(1);
    expect(await w.sends()).toMatchObject([{ state: "done", queued: 0, skipped: 1, result: "empty" }]);
  });

  it("an invitation sent by hand after the automatic one went: skipped as already sent", async () => {
    const w = await automaticInvitationsOn();
    await w.cron();
    await w.deliver();
    const byHand = await w.sendByHand("invitation", "whatsapp", ["g1"]);
    expect(byHand).toMatchObject({ status: 202, body: { queued: 0, skipped: ALREADY_SENT } });
    await w.deliver();
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(1);
  });

  it("an invitation sent by hand while the automatic one is still on the queue: skipped as already sent", async () => {
    const w = await automaticInvitationsOn();
    await w.cron();
    expect((await w.sendByHand("invitation", "whatsapp", ["g1"])).body).toMatchObject({ queued: 0, skipped: ALREADY_SENT });
    await w.deliver();
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(1);
  });

  it("the automatic rules invite the guest between a send by hand's read and its write: the send by hand skips the guest", async () => {
    const w = await automaticInvitationsOn();
    w.hooks.beforeBatch = async () => void (await w.cron());
    expect((await w.sendByHand("invitation", "whatsapp", ["g1"])).body).toMatchObject({ queued: 0, skipped: ALREADY_SENT });
    await w.deliver();
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(1);
    expect(liveInvitations(w, "g1", "whatsapp")).toBe(1);
  });

  it("the automatic invitation failed: an invitation by hand goes, as it does after a failed one by hand", async () => {
    const w = await automaticInvitationsOn();
    w.raw.exec(`UPDATE guest SET phone = '${NUMBER_THE_FAKE_SENDER_FAILS_FOR_GOOD}' WHERE id = 'g1'`);
    await w.cron();
    await w.deliver();
    expect(w.count("message WHERE guest_id = 'g1' AND auto_rule = 'invite' AND state = 'failed'")).toBe(1);
    expect((await w.sendByHand("invitation", "whatsapp", ["g1"])).body).toMatchObject({ queued: 1, skipped: [] });
  });

  it("an automatic invitation by email does not hold back one by hand on WhatsApp", async () => {
    const w = await automaticInvitationsOn();
    w.raw.exec(`UPDATE guest SET phone = '0520997002' WHERE id = 'g2'`);
    await w.saveRules({ ...INVITE_BY_WHATSAPP, invite: { on: true, channel: "email" } });
    await w.cron();
    await w.deliver();
    expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(1);
    expect((await w.sendByHand("invitation", "whatsapp", ["g2"])).body).toMatchObject({ queued: 1 });
  });
});

describe("the automatic rules after a person's invitation add no second one", () => {
  it("an invitation by hand went: the next automatic run does not invite the guest again", async () => {
    const w = await automaticInvitationsOn();
    expect((await w.sendByHand("invitation", "whatsapp", ["g1"])).body.queued).toBe(1);
    await w.deliver();
    await w.cron();
    await w.deliver();
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(1);
    expect(liveInvitations(w, "g1", "whatsapp")).toBe(1);
  });

  it("an invitation by hand lands between the automatic run's read and its write: the run adds no second one", async () => {
    const w = await automaticInvitationsOn();
    let byHand: Awaited<ReturnType<Team["sendByHand"]>> | undefined;
    w.hooks.beforeBatch = async () => {
      byHand = await w.sendByHand("invitation", "whatsapp", ["g1"]);
    };
    await w.cron();
    expect(byHand?.body.queued).toBe(1);
    await w.deliver();
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(1);
    expect(liveInvitations(w, "g1", "whatsapp")).toBe(1);
  });
});

const remindAfter = (hours: number): AutoConfig => ({
  ...INVITE_BY_WHATSAPP,
  remind: { on: true, steps: [{ kind: "hours_after", hours }] },
});
const START_OF_TODAY_UTC = new Date().setUTCHours(0, 0, 0, 0);
const TODAY_AT = (hourUtc: number, minutes = 0) => START_OF_TODAY_UTC + hourUtc * HOUR_MS + minutes * 60_000;

describe("one reminder per guest, channel and day, whoever queued it", () => {
  afterEach(() => vi.useRealTimers());
  const clockAt = (t: number) => vi.useFakeTimers({ toFake: ["Date"], now: t });

  async function invitedByWhatsApp(remindAfterHours: number, invitedAt: number) {
    const w = await teamWithAutomaticSending();
    await w.saveRules(remindAfter(remindAfterHours));
    await w.cron();
    await w.deliver();
    w.raw.exec(`UPDATE message SET created_at = ${invitedAt}, sent_at = ${invitedAt} WHERE guest_id = 'g1'`);
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(1);
    return w;
  }

  it("an automatic reminder went today: a reminder by hand on the same channel the same day is skipped as already sent", async () => {
    clockAt(TODAY_AT(13, 30));
    const w = await invitedByWhatsApp(24, TODAY_AT(13) - DAY_MS);
    await w.cron();
    await w.deliver();
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(2);
    expect((await w.sendByHand("reminder", "whatsapp", ["g1"])).body).toMatchObject({ queued: 0, skipped: ALREADY_SENT });
    await w.deliver();
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(2);
  });

  it("a reminder by hand went this morning: the automatic reminder due that afternoon does not go on that channel the same day", async () => {
    clockAt(TODAY_AT(0, 30));
    const w = await invitedByWhatsApp(24, TODAY_AT(13) - DAY_MS);
    expect((await w.sendByHand("reminder", "whatsapp", ["g1"])).body.queued).toBe(1);
    await w.deliver();
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(2);
    clockAt(TODAY_AT(13, 30));
    await w.cron();
    await w.deliver();
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(2);
    expect(w.count("message WHERE guest_id = 'g1' AND kind = 'reminder'")).toBe(1);
  });

  it("a reminder by hand went yesterday: today's automatic reminder still goes", async () => {
    clockAt(TODAY_AT(10) - DAY_MS);
    const w = await invitedByWhatsApp(48, TODAY_AT(13) - 2 * DAY_MS);
    expect((await w.sendByHand("reminder", "whatsapp", ["g1"])).body.queued).toBe(1);
    await w.deliver();
    clockAt(TODAY_AT(13) + HOUR_MS / 2);
    await w.cron();
    await w.deliver();
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(3);
  });
});

const GUESTS = ["g1", "g2", "gb"] as const;
const CHANNELS = ["whatsapp", "email"] as const;
const aSendByAPerson = fc.record({
  by: fc.constantFrom("a person now", "a person's schedule"),
  guest: fc.constantFrom(...GUESTS),
  channel: fc.constantFrom(...CHANNELS),
});
const aStep = fc.oneof(
  { weight: 4, arbitrary: aSendByAPerson },
  { weight: 2, arbitrary: fc.constant({ by: "the automatic rules" } as const) },
  { weight: 2, arbitrary: fc.constant({ by: "the scheduled sends falling due" } as const) },
  { weight: 2, arbitrary: fc.constant({ by: "the queue" } as const) },
);
const INTERLEAVINGS = { numRuns: 30 } as const;

describe("for any order of sends by hand, scheduled sends, automatic runs and queue steps", () => {
  it("no guest has two live invitations on one channel, and none is handed to the provider twice", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(aStep, { minLength: 2, maxLength: 12 }), async (steps) => {
        const w = await automaticInvitationsOn();
        await w.addGuest("gb", { phone: "0520997003", email: "gb@check.example" });
        let scheduledUntil = Date.now();
        for (const step of steps) {
          if (step.by === "a person now") await w.sendByHand("invitation", step.channel, [step.guest]);
          else if (step.by === "a person's schedule") {
            const r = await w.sendByHand("invitation", step.channel, [step.guest], Date.now() + IN_TEN_MINUTES);
            scheduledUntil = Math.max(scheduledUntil, r.body.scheduled?.runAt ?? 0);
          } else if (step.by === "the automatic rules") await w.cron();
          else if (step.by === "the scheduled sends falling due") await w.dispatchScheduled(scheduledUntil + 1);
          else await w.deliver();
          for (const guest of GUESTS)
            for (const channel of CHANNELS) expect(liveInvitations(w, guest, channel), step.by).toBeLessThanOrEqual(1);
        }
        await w.dispatchScheduled(scheduledUntil + 1);
        await w.cron();
        await w.deliver();
        const handedOnce = new Map<string, number>();
        for (const x of w.handed()) handedOnce.set(`${x.channel}:${x.to}`, (handedOnce.get(`${x.channel}:${x.to}`) ?? 0) + 1);
        expect(
          [...handedOnce.values()].every((n) => n === 1),
          JSON.stringify([...handedOnce.values()]),
        ).toBe(true);
        for (const guest of GUESTS)
          expect(w.count(`message WHERE direction = 'out' AND guest_id = '${guest}' AND state = 'sent'`)).toBeGreaterThan(0);
      }),
      INTERLEAVINGS,
    );
  });
});
