import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DAY_MS, type AutoConfig } from "@protocol/domain";
import { INVITE_BY_EMAIL, MAIL_OF_THE_SECOND_GUEST, PHONE_KEY_OF_THE_GUEST, teamWithAutomaticSending } from "./sendQueueWorld.ts";
import { processSend } from "../src/invitations/deliver.ts";

type Team = Awaited<ReturnType<typeof teamWithAutomaticSending>>;

const INVITE_AND_REMIND_BY_EMAIL: AutoConfig = { ...INVITE_BY_EMAIL, remind: { on: true, steps: [{ kind: "hours_after", hours: 24 }] } };
const MAIL_THE_FAKE_SENDER_ASKS_TO_TRY_AGAIN = "guest0598@check.example";

const STOPS: {
  how: string;
  stop: (w: Team) => Promise<unknown>;
  lift: (w: Team) => Promise<unknown>;
  cardSays: (w: Team) => Promise<boolean>;
}[] = [
  {
    how: "the event paused",
    stop: (w) => w.pauseEvent(true),
    lift: (w) => w.pauseEvent(false),
    cardSays: async (w) => Boolean((await w.card()).preview?.held.some((h) => h.reason === "paused" && h.count === 1)),
  },
  {
    how: "the organisation paused",
    stop: (w) => w.pauseOrganisation(true),
    lift: (w) => w.pauseOrganisation(false),
    cardSays: async (w) => Boolean((await w.card()).preview?.held.some((h) => h.reason === "org_paused" && h.count === 1)),
  },
  {
    how: "every rule turned off",
    stop: (w) => w.turnRulesOff(),
    lift: (w) => w.saveRules(INVITE_BY_EMAIL),
    cardSays: async (w) => (await w.card()).preview?.blocked === "off",
  },
];

async function oneAutomaticInvitationOnTheQueue() {
  const w = await teamWithAutomaticSending();
  expect((await w.saveRules(INVITE_BY_EMAIL)).status).toBe(200);
  await w.cron();
  expect(w.jobs).toHaveLength(1);
  return w;
}

describe("an automatic message already on the queue does not go while automatic sending is stopped", () => {
  for (const { how, stop, lift, cardSays } of STOPS) {
    it(`${how} after the invitation was queued: nothing is handed to the provider, and the guest gets one invitation once it is lifted`, async () => {
      const w = await oneAutomaticInvitationOnTheQueue();
      expect(await stop(w)).toMatchObject({ status: 200 });
      await w.deliver();
      expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(0);
      expect(w.count("message WHERE direction = 'out'")).toBe(0);
      expect(w.count("answer_token")).toBe(0);
      expect(await cardSays(w)).toBe(true);
      expect((await w.card()).log.messages).toEqual([]);

      await lift(w);
      await w.cron();
      await w.deliver();
      await w.cron();
      await w.deliver();
      expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(1);
      expect(w.count("message WHERE direction = 'out' AND guest_id = 'g2' AND state = 'sent'")).toBe(1);
    });
  }

  it("an automatic invitation whose queue job was lost 20 minutes ago, the event then paused: the next run does not deliver it", async () => {
    const w = await oneAutomaticInvitationOnTheQueue();
    w.loseTheQueueJobsLongAgo();
    expect((await w.pauseEvent(true)).body.paused).toBe(true);
    await w.cron();
    await w.deliver();
    expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(0);
    await w.pauseEvent(false);
    await w.cron();
    await w.deliver();
    expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(1);
  });

  it("an automatic invitation the provider asked to try again later, the event then paused: the next try does not go", async () => {
    const w = await teamWithAutomaticSending();
    w.raw.exec(`UPDATE guest SET email = '${MAIL_THE_FAKE_SENDER_ASKS_TO_TRY_AGAIN}' WHERE id = 'g2'`);
    await w.saveRules(INVITE_BY_EMAIL);
    await w.cron();
    const [job] = w.jobs.splice(0);
    expect((await processSend(w.env, w.db, job!)).retryAfter).toBeGreaterThan(0);
    expect(w.handedTo(MAIL_THE_FAKE_SENDER_ASKS_TO_TRY_AGAIN)).toBe(1);
    await w.pauseEvent(true);
    expect(await processSend(w.env, w.db, job!)).toEqual({});
    expect(w.handedTo(MAIL_THE_FAKE_SENDER_ASKS_TO_TRY_AGAIN)).toBe(1);
    expect(w.count("message WHERE direction = 'out'")).toBe(0);
  });

  it("the event paused while the queue works on the invitation, just before its answer link: nothing is sent and no link is left working", async () => {
    const w = await oneAutomaticInvitationOnTheQueue();
    let paused = false;
    w.hooks.beforeBatch = async (statements) => {
      if (!statements.some((q) => /insert into "answer_token"/i.test(q))) return;
      paused = true;
      await w.pauseEvent(true);
    };
    await w.deliver();
    expect(paused).toBe(true);
    expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(0);
    expect(w.count("answer_token WHERE revoked_at IS NULL")).toBe(0);
    expect(w.count("message WHERE direction = 'out'")).toBe(0);
  });

  it("only the invitation rule turned off, reminders left on: the queued invitation does not go", async () => {
    const w = await teamWithAutomaticSending();
    await w.saveRules(INVITE_AND_REMIND_BY_EMAIL);
    await w.cron();
    expect(w.jobs).toHaveLength(1);
    await w.saveRules({ ...INVITE_AND_REMIND_BY_EMAIL, invite: { on: false, channel: "email" } });
    await w.deliver();
    expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(0);
  });
});

describe("an automatic reminder stopped by a pause goes once after it, if it is still due", () => {
  async function aReminderOnTheQueueThenPaused() {
    const w = await teamWithAutomaticSending();
    await w.saveRules(INVITE_AND_REMIND_BY_EMAIL);
    await w.cron();
    await w.deliver();
    const invitedADayAgo = Date.now() - DAY_MS - 60_000;
    w.raw.exec(`UPDATE message SET created_at = ${invitedADayAgo}, sent_at = ${invitedADayAgo} WHERE guest_id = 'g2'`);
    await w.cron();
    expect(w.jobs).toHaveLength(1);
    await w.pauseEvent(true);
    await w.deliver();
    expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(1);
    return w;
  }

  it("the guest still has not answered: one reminder after the pause is lifted", async () => {
    const w = await aReminderOnTheQueueThenPaused();
    await w.pauseEvent(false);
    await w.cron();
    await w.deliver();
    await w.cron();
    await w.deliver();
    expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(2);
    expect(w.count("message WHERE guest_id = 'g2' AND kind = 'reminder' AND state = 'sent'")).toBe(1);
  });

  it("the guest answered during the pause: no reminder after it", async () => {
    const w = await aReminderOnTheQueueThenPaused();
    w.raw.exec("UPDATE guest SET status = 'confirmed' WHERE id = 'g2'");
    await w.pauseEvent(false);
    await w.cron();
    await w.deliver();
    expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(1);
  });
});

describe("a pause of automatic sending does not stop what a person sends", () => {
  it("the event and the organisation paused: an invitation sent by hand and one scheduled by a person both go", async () => {
    const w = await teamWithAutomaticSending();
    await w.saveRules(INVITE_BY_EMAIL);
    await w.pauseEvent(true);
    await w.pauseOrganisation(true);
    const byHand = await w.sendByHand("invitation", "email", ["g2"]);
    expect(byHand).toMatchObject({ status: 202, body: { queued: 1 } });
    const later = await w.sendByHand("invitation", "whatsapp", ["g1"], Date.now() + 10 * 60_000);
    expect(later.status).toBe(202);
    expect(await w.dispatchScheduled(later.body.scheduled!.runAt + 1)).toBe(1);
    await w.deliver();
    expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(1);
    expect(w.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(1);
  });
});

describe("a person's send during a pause takes the place of an automatic message the pause stopped", () => {
  for (const { how, stop, lift } of STOPS) {
    it(`${how} with the automatic invitation still on the queue: an invitation by hand goes, and the automatic one never does`, async () => {
      const w = await oneAutomaticInvitationOnTheQueue();
      const [automatic] = w.jobs.splice(0);
      await stop(w);
      expect(await w.sendByHand("invitation", "email", ["g2"])).toMatchObject({ status: 202, body: { queued: 1, skipped: [] } });
      await w.deliver();
      expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(1);

      await lift(w);
      w.jobs.push(automatic!);
      await w.cron();
      await w.deliver();
      expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(1);
      expect(w.count("message WHERE direction = 'out' AND guest_id = 'g2'")).toBe(1);
    });
  }

  it("automatic sending running: the automatic invitation on the queue stays, and the one by hand is skipped as already sent", async () => {
    const w = await oneAutomaticInvitationOnTheQueue();
    expect((await w.sendByHand("invitation", "email", ["g2"])).body).toMatchObject({
      queued: 0,
      skipped: [{ guestId: "g2", reason: "already_sent" }],
    });
    await w.deliver();
    expect(w.handedTo(MAIL_OF_THE_SECOND_GUEST)).toBe(1);
    expect(w.count("message WHERE guest_id = 'g2' AND auto_rule = 'invite' AND state = 'sent'")).toBe(1);
  });
});

const STEPS = [
  "pause the event",
  "resume the event",
  "pause the organisation",
  "resume the organisation",
  "turn the rules off",
  "turn the rules on",
  "add a guest",
  "run the cron",
  "lose the queue's jobs for 20 minutes",
  "work the queue",
] as const;
type Step = (typeof STEPS)[number];
const HOW_OFTEN: Partial<Record<Step, number>> = { "run the cron": 4, "work the queue": 4, "pause the event": 2 };
const aStep = fc.oneof(...STEPS.map((step) => ({ weight: HOW_OFTEN[step] ?? 1, arbitrary: fc.constant(step) })));
const INTERLEAVINGS = { numRuns: 40 } as const;

describe("for any order of pause, resume, rule switch, cron and queue steps", () => {
  it("no automatic message reaches the provider while automatic sending is stopped, and each guest gets exactly one invitation in the end", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(aStep, { minLength: 3, maxLength: 14 }), async (steps) => {
        const w = await teamWithAutomaticSending();
        await w.saveRules(INVITE_BY_EMAIL);
        const stopped = { event: false, organisation: false, rules: false };
        const mails = [MAIL_OF_THE_SECOND_GUEST];
        const act: Record<Step, () => Promise<unknown>> = {
          "pause the event": async () => (stopped.rules ? null : ((stopped.event = true), await w.pauseEvent(true))),
          "resume the event": async () => (stopped.rules ? null : ((stopped.event = false), await w.pauseEvent(false))),
          "pause the organisation": async () => ((stopped.organisation = true), await w.pauseOrganisation(true)),
          "resume the organisation": async () => ((stopped.organisation = false), await w.pauseOrganisation(false)),
          "turn the rules off": async () => ((stopped.rules = true), await w.turnRulesOff()),
          "turn the rules on": async () => ((stopped.rules = false), await w.saveRules(INVITE_BY_EMAIL, { paused: stopped.event })),
          "add a guest": async () => {
            const mail = `added${mails.length}@check.example`;
            mails.push(mail);
            await w.addGuest(`ga${mails.length}`, { email: mail });
          },
          "run the cron": () => w.cron(),
          "lose the queue's jobs for 20 minutes": async () => w.loseTheQueueJobsLongAgo(),
          "work the queue": () => w.deliver(),
        };
        for (const step of steps) {
          const handedBefore = w.handed().length;
          await act[step]();
          if (stopped.event || stopped.organisation || stopped.rules) expect(w.handed().length, step).toBe(handedBefore);
          for (const mail of mails) expect(w.handedTo(mail), step).toBeLessThanOrEqual(1);
        }
        await w.pauseOrganisation(false);
        await w.saveRules(INVITE_BY_EMAIL, { paused: false });
        for (let run = 0; run < 2; run++) {
          await w.cron();
          await w.deliver();
        }
        for (const mail of mails) expect(w.handedTo(mail), `in the end, ${mail}`).toBe(1);
      }),
      INTERLEAVINGS,
    );
  });
});
