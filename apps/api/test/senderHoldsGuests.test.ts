import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_AUTO_CONFIG, HOUR_MS, type AutoConfig } from "@protocol/domain";
import { dispatchDue } from "../src/invitations/sends.ts";
import { MINUTE, senderWorld, START } from "./senderWorld.ts";

afterEach(() => vi.useRealTimers());

const EMAIL_WHEN_WHATSAPP_FAILS: AutoConfig = { ...DEFAULT_AUTO_CONFIG, fallback: { on: true, hours: 6 } };
const IN_A_SHEET = "in_prepared_sheet";
const GUEST_IDS = ["g1", "g2", "g3"] as const;
type GuestId = (typeof GUEST_IDS)[number];
const aGuest = fc.constantFrom(...GUEST_IDS);

describe("a guest in a sheet not handed over is invited no other way until that sheet is cancelled", () => {
  const byHand = (f: ReturnType<typeof senderWorld>, guestIds: string[], more: object = {}) =>
    f.call("POST", "/events/e1/invitations", { channel: "email", guestIds, ...more });
  const whatsAppInvitationFailed = (f: ReturnType<typeof senderWorld>, guestId: string, at: number) =>
    f.raw.exec(
      `INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, state, error_code, attempts, created_at, failed_at) VALUES ('m_wa_${guestId}', 'o1', 'e1', '${guestId}', 'out', 'whatsapp', 'invitation', 'whatsapp', 'failed', 'provider_rejected', 1, ${at}, ${at})`,
    );

  it("an invitation by hand skips the sheet's guests with a reason of its own and queues the others", async () => {
    const f = senderWorld();
    expect((await f.exportSheet(["g1", "g2"])).status).toBe(201);
    const sent = await byHand(f, ["g1", "g2", "g3"]);
    expect(sent).toMatchObject({ status: 202, data: { queued: 1 } });
    expect(sent.data.skipped).toEqual([
      { guestId: "g1", reason: IN_A_SHEET },
      { guestId: "g2", reason: IN_A_SHEET },
    ]);
    expect(f.count("message WHERE guest_id IN ('g1', 'g2') AND channel != 'outside'")).toBe(0);
    expect(f.count("message WHERE guest_id = 'g3' AND channel = 'email' AND state = 'queued'")).toBe(1);
    expect(f.count("send_batch WHERE channel = 'email' AND queued = 1 AND skipped = 2")).toBe(1);
  });

  it("a send for the sheet's guests alone queues nothing and leaves the sheet as it was", async () => {
    const f = senderWorld();
    expect((await f.exportSheet(["g1", "g2"])).status).toBe(201);
    expect(await byHand(f, ["g1", "g2"])).toMatchObject({ status: 202, data: { queued: 0 } });
    expect(f.jobs).toEqual([]);
    expect(f.count("message WHERE channel != 'outside'")).toBe(0);
    expect(f.count("message WHERE channel = 'outside' AND state = 'prepared'")).toBe(2);
  });

  it("once the sheet is cancelled its guests are invited by hand", async () => {
    const f = senderWorld();
    const made = await f.exportSheet(["g1", "g2"]);
    expect((await f.cancelExport(made.data.exportId)).status).toBe(200);
    expect(await byHand(f, ["g1", "g2"])).toMatchObject({ status: 202, data: { queued: 2, skipped: [] } });
  });

  it("a sheet that was handed over holds nobody back from another channel, as before", async () => {
    const f = senderWorld();
    const made = await f.exportSheet(["g1", "g2"]);
    expect((await f.handOff(made.data.exportId)).status).toBe(200);
    expect(await byHand(f, ["g1", "g2"])).toMatchObject({ status: 202, data: { queued: 2, skipped: [] } });
  });

  it("a guest handed over in one sheet and prepared in a newer one is held back by the newer one", async () => {
    const f = senderWorld();
    const first = await f.exportSheet(["g1"]);
    expect((await f.handOff(first.data.exportId)).status).toBe(200);
    f.at(START + MINUTE);
    expect((await f.exportSheet(["g1"])).status).toBe(201);
    expect((await byHand(f, ["g1"])).data).toMatchObject({ queued: 0, skipped: [{ guestId: "g1", reason: IN_A_SHEET }] });
  });

  it("a sheet made between the send's read and its write: the send queues nothing for the sheet's guests and says why", async () => {
    const f = senderWorld();
    let made: Awaited<ReturnType<typeof f.exportSheet>> | undefined;
    f.hooks.beforeBatch = async () => {
      made = await f.exportSheet(["g1"]);
    };
    const sent = await byHand(f, ["g1", "g2"]);
    expect(made?.status).toBe(201);
    expect(sent).toMatchObject({ status: 202, data: { queued: 1, skipped: [{ guestId: "g1", reason: IN_A_SHEET }] } });
    expect(f.count("message WHERE guest_id = 'g1' AND channel != 'outside'")).toBe(0);
    expect(f.jobs).toHaveLength(1);
  });

  it("an invitation that failed is not sent again by hand while a sheet holds the guest, also when the sheet lands on the way", async () => {
    const f = senderWorld();
    f.raw.exec(
      `INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, dedupe_key, state, error_code, attempts, created_at, failed_at) VALUES
        ('m_failed_g1', 'o1', 'e1', 'g1', 'out', 'email', 'invitation', 'resend', 'invitation:email:g1', 'failed', 'provider_rejected', 1, ${START}, ${START}),
        ('m_failed_g2', 'o1', 'e1', 'g2', 'out', 'email', 'invitation', 'resend', 'invitation:email:g2', 'failed', 'provider_rejected', 1, ${START}, ${START})`,
    );
    f.at(START + MINUTE);
    expect((await f.exportSheet(["g1"])).status).toBe(201);
    f.hooks.beforeBatch = async () => {
      await f.exportSheet(["g2"]);
    };
    const sent = await byHand(f, ["g1", "g2", "g3"]);
    expect(sent.data).toMatchObject({ queued: 1 });
    expect(sent.data.skipped).toEqual([
      { guestId: "g1", reason: IN_A_SHEET },
      { guestId: "g2", reason: IN_A_SHEET },
    ]);
    expect(f.count("message WHERE id IN ('m_failed_g1', 'm_failed_g2') AND state = 'failed'")).toBe(2);
  });

  it("a scheduled invitation skips a guest a sheet holds when it is dispatched", async () => {
    const f = senderWorld();
    const runAt = START + HOUR_MS;
    expect((await byHand(f, ["g1", "g2"], { runAt })).status).toBe(202);
    f.at(START + MINUTE);
    expect((await f.exportSheet(["g1"])).status).toBe(201);
    f.at(runAt);
    expect(await dispatchDue(f.env, f.db, runAt)).toBe(1);
    expect(f.count("message WHERE guest_id = 'g1' AND channel != 'outside'")).toBe(0);
    expect(f.count("message WHERE guest_id = 'g2' AND channel = 'email' AND state = 'queued'")).toBe(1);
    expect(f.count("send_batch WHERE channel = 'email' AND state = 'done' AND queued = 1 AND skipped = 1")).toBe(1);
  });

  it("a sheet made between the automatic run's read and its write: the run adds no fallback email for the sheet's guests", async () => {
    const f = senderWorld();
    f.automaticRules(EMAIL_WHEN_WHATSAPP_FAILS);
    whatsAppInvitationFailed(f, "g1", START);
    whatsAppInvitationFailed(f, "g2", START);
    let made: Awaited<ReturnType<typeof f.exportSheet>> | undefined;
    f.hooks.beforeBatch = async () => {
      made = await f.exportSheet(["g1"]);
    };
    expect(await f.cron(START + HOUR_MS)).toMatchObject({ queued: 1 });
    expect(made?.status).toBe(201);
    expect(f.count("message WHERE guest_id = 'g1' AND auto_rule = 'fallback'")).toBe(0);
    expect(f.count("message WHERE guest_id = 'g2' AND auto_rule = 'fallback' AND channel = 'email'")).toBe(1);
    expect(f.count("message WHERE guest_id = 'g1' AND channel = 'outside' AND state = 'prepared'")).toBe(1);
  });

  it("a WhatsApp invitation that was sent late: a sheet made between the run's read and its write stops its fallback email too", async () => {
    const f = senderWorld();
    f.automaticRules(EMAIL_WHEN_WHATSAPP_FAILS);
    f.raw.exec(
      `INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, state, attempts, created_at, sent_at) VALUES ('m_wa_sent', 'o1', 'e1', 'g1', 'out', 'whatsapp', 'invitation', 'whatsapp', 'sent', 1, ${START}, ${START})`,
    );
    f.hooks.beforeBatch = async () => {
      vi.setSystemTime(START + MINUTE);
      await f.exportSheet(["g1"]);
    };
    expect(await f.cron(START + 7 * HOUR_MS)).toMatchObject({ queued: 0 });
    expect(f.count("message WHERE guest_id = 'g1' AND auto_rule = 'fallback'")).toBe(0);
  });

  it("a WhatsApp invitation that failed after an older sheet was handed over still gets its fallback email, as the planner says", async () => {
    const f = senderWorld();
    f.automaticRules(EMAIL_WHEN_WHATSAPP_FAILS);
    const made = await f.exportSheet(["g1"]);
    expect((await f.handOff(made.data.exportId)).status).toBe(200);
    whatsAppInvitationFailed(f, "g1", START + MINUTE);
    expect(await f.cron(START + HOUR_MS)).toMatchObject({ queued: 1 });
    expect(f.count("message WHERE guest_id = 'g1' AND auto_rule = 'fallback' AND channel = 'email' AND kind = 'invitation'")).toBe(1);
  });

  it("a guest in a sheet not handed over gets no fallback invitation, whichever came first, and gets it once the sheet is cancelled", async () => {
    const f = senderWorld();
    f.automaticRules(EMAIL_WHEN_WHATSAPP_FAILS);
    const made = await f.exportSheet(["g1"]);
    whatsAppInvitationFailed(f, "g1", START + MINUTE);
    expect(await f.cron(START + HOUR_MS)).toMatchObject({ queued: 0 });
    expect((await f.cancelExport(made.data.exportId)).status).toBe(200);
    expect(await f.cron(START + 2 * HOUR_MS)).toMatchObject({ queued: 1 });
    expect(f.count("message WHERE guest_id = 'g1' AND auto_rule = 'fallback' AND channel = 'email'")).toBe(1);
  });
});

type BeforeTheRun =
  | { kind: "export"; guests: GuestId[] }
  | { kind: "handoff" | "cancel"; nth: number }
  | { kind: "whatsApp"; guest: GuestId; what: "invitation failed" | "invitation sent" | "reminder failed" }
  | { kind: "wait"; minutes: number };

const aStepBeforeTheRun: fc.Arbitrary<BeforeTheRun> = fc.oneof(
  fc.record({ kind: fc.constant("export" as const), guests: fc.uniqueArray(aGuest, { minLength: 1, maxLength: 3 }) }),
  fc.record({ kind: fc.constantFrom("handoff" as const, "cancel" as const), nth: fc.nat({ max: 2 }) }),
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("whatsApp" as const),
      guest: aGuest,
      what: fc.constantFrom("invitation failed" as const, "invitation sent" as const, "reminder failed" as const),
    }),
  },
  fc.record({ kind: fc.constant("wait" as const), minutes: fc.integer({ min: 1, max: 90 }) }),
);

const INVITE_AND_FALL_BACK_BY_EMAIL: AutoConfig = {
  ...DEFAULT_AUTO_CONFIG,
  invite: { on: true, channel: "email" },
  fallback: { on: true, hours: 6 },
};

describe("for any exports, handoffs, cancels and WhatsApp sends before an automatic run", () => {
  async function worldAfter(steps: readonly BeforeTheRun[]) {
    const f = senderWorld();
    f.automaticRules(INVITE_AND_FALL_BACK_BY_EMAIL);
    const exportsMade: string[] = [];
    let now = START;
    const whatsApp = (id: string, guest: GuestId, kind: string, state: string, at: number) =>
      f.raw.exec(
        `INSERT OR IGNORE INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, state, error_code, attempts, created_at, sent_at) VALUES ('${id}', 'o1', 'e1', '${guest}', 'out', 'whatsapp', '${kind}', 'whatsapp', '${state}', ${state === "failed" ? "'provider_rejected'" : "NULL"}, 1, ${at}, ${state === "failed" ? "NULL" : at})`,
      );
    for (const step of steps) {
      f.at(now);
      if (step.kind === "wait") now += step.minutes * MINUTE;
      else if (step.kind === "export") exportsMade.push((await f.exportSheet(step.guests)).data.exportId);
      else if (step.kind === "whatsApp") {
        if (step.what === "reminder failed") {
          whatsApp(`wa_inv_${step.guest}`, step.guest, "invitation", "read", now);
          now += MINUTE;
          whatsApp(`wa_rem_${step.guest}`, step.guest, "reminder", "failed", now);
        } else whatsApp(`wa_inv_${step.guest}`, step.guest, "invitation", step.what === "invitation failed" ? "failed" : "sent", now);
      } else if (exportsMade[step.nth]) await (step.kind === "cancel" ? f.cancelExport : f.handOff)(exportsMade[step.nth]!);
    }
    const automaticMessages = () =>
      f.raw
        .prepare(
          "SELECT guest_id AS guestId, auto_rule AS rule, channel, kind FROM message WHERE auto_rule IS NOT NULL ORDER BY guest_id, auto_rule",
        )
        .all();
    return { f, runAt: now + 7 * HOUR_MS, automaticMessages };
  }

  it("a sheet made, or made and handed over, between the run's read and its write leaves exactly the automatic messages the planner would have planned had it read that sheet, whatever the sheet's clock says", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(aStepBeforeTheRun, { minLength: 1, maxLength: 7 }),
        fc.record({
          guests: fc.uniqueArray(aGuest, { minLength: 1, maxLength: 3 }),
          handedOverAtOnce: fc.boolean(),
          itsClockReadsBeforeEverySend: fc.boolean(),
        }),
        async (steps, onTheWay) => {
          const theSheetLands = async (w: Awaited<ReturnType<typeof worldAfter>>) => {
            w.f.at(onTheWay.itsClockReadsBeforeEverySend ? START - HOUR_MS : w.runAt);
            const made = await w.f.exportSheet(onTheWay.guests);
            expect(made.status).toBe(201);
            if (onTheWay.handedOverAtOnce) expect((await w.f.handOff(made.data.exportId)).status).toBe(200);
            w.f.at(w.runAt);
          };
          const seen = await worldAfter(steps);
          await theSheetLands(seen);
          await seen.f.cron(seen.runAt);
          const asThePlannerSaysOnceItReadTheSheet = seen.automaticMessages();
          vi.useRealTimers();

          const raced = await worldAfter(steps);
          raced.f.hooks.beforeBatch = () => theSheetLands(raced);
          await raced.f.cron(raced.runAt);
          expect(raced.automaticMessages(), JSON.stringify({ steps, onTheWay })).toEqual(asThePlannerSaysOnceItReadTheSheet);
          vi.useRealTimers();
        },
      ),
      { numRuns: 80 },
    );
  });
});
