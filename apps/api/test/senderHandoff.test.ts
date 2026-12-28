import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DAY_MS, DEFAULT_AUTO_CONFIG, HOUR_MS, type AutoConfig } from "@protocol/domain";
import { applyMigration, migratedDb } from "./standInD1.ts";
import { GUESTS, MINUTE, senderWorld, START } from "./senderWorld.ts";

afterEach(() => vi.useRealTimers());

const REMIND_A_DAY_AFTER_THE_INVITATION: AutoConfig = {
  ...DEFAULT_AUTO_CONFIG,
  remind: { on: true, steps: [{ kind: "hours_after", hours: 24 }] },
};
const INVITE_BY_EMAIL: AutoConfig = { ...DEFAULT_AUTO_CONFIG, invite: { on: true, channel: "email" } };
const IN_A_SHEET = "in_prepared_sheet";
const NAME_OF = Object.fromEntries(GUESTS.map(([id, name]) => [id, name]));
const PREPARED = { state: "prepared", at: null, by: null, prepared: 2, proven: 0 };
const HANDOFF_MIGRATION = "0024_send_batch_handoff.sql";

describe("making the sender's sheet is not sending it", () => {
  it("an export is prepared: its invitations are not sent, and the send list says so", async () => {
    const f = senderWorld();
    const made = await f.exportSheet(["g1", "g2"]);
    expect(made.status).toBe(201);
    expect(f.outsideOf("g1")).toEqual([{ state: "prepared", sentAt: null, batchId: made.data.exportId }]);
    expect(await f.exportsListed()).toMatchObject([{ id: made.data.exportId, queued: 2, handoff: PREPARED }]);
    const shown = (await f.call("GET", "/events/e1/messages")).data.messages.filter((m) => m.channel === "outside");
    expect(shown.map((m) => [m.guestId, m.state, m.sentAt]).sort()).toEqual([
      ["g1", "prepared", null],
      ["g2", "prepared", null],
    ]);
  });

  it("reminders on and the sheet never handed over: the cron reminds nobody, days later", async () => {
    const f = senderWorld();
    f.automaticRules(REMIND_A_DAY_AFTER_THE_INVITATION);
    expect((await f.exportSheet(["g1", "g2"])).status).toBe(201);
    expect(await f.cron(START + 3 * DAY_MS)).toMatchObject({ queued: 0 });
    expect(f.count("message WHERE kind = 'reminder'")).toBe(0);
  });

  it("a reminder by hand does not take a guest of a prepared export as invited; after the handoff it does", async () => {
    const f = senderWorld();
    const made = await f.exportSheet(["g1", "g2"]);
    f.at(START + HOUR_MS);
    expect(await f.call("POST", "/events/e1/reminders", { channel: "email" })).toMatchObject({ status: 202, data: { queued: 0 } });
    expect((await f.handOff(made.data.exportId)).status).toBe(200);
    expect(await f.call("POST", "/events/e1/reminders", { channel: "email" })).toMatchObject({ status: 202, data: { queued: 2 } });
  });

  it("the handoff records who and when, and the reminder clock starts there, not at the export", async () => {
    const f = senderWorld();
    f.automaticRules(REMIND_A_DAY_AFTER_THE_INVITATION);
    const made = await f.exportSheet(["g1", "g2"]);
    const handedAt = START + 2 * DAY_MS;
    f.at(handedAt);
    f.as("manager", "مدير التسليم");
    const handed = await f.handOff(made.data.exportId);
    expect(handed).toMatchObject({
      status: 200,
      data: { handoff: { state: "handed_off", at: handedAt, by: "مدير التسليم", prepared: 0, proven: 2 } },
    });
    expect(f.outsideOf("g1")).toMatchObject([{ state: "sent", sentAt: handedAt }]);
    expect(await f.exportsListed()).toMatchObject([{ handoff: { state: "handed_off", at: handedAt, by: "مدير التسليم" } }]);
    expect(f.count("activity WHERE action = 'sender_handoff' AND new_value = '2' AND user_name = 'مدير التسليم'")).toBe(1);

    expect(await f.cron(handedAt + 23 * HOUR_MS)).toMatchObject({ queued: 0 });
    expect(await f.cron(handedAt + 25 * HOUR_MS)).toMatchObject({ queued: 2 });

    f.as("admin", "مديرة أخرى");
    expect((await f.handOff(made.data.exportId)).data.handoff).toMatchObject({ state: "handed_off", at: handedAt, by: "مدير التسليم" });
    expect(f.count("activity WHERE action = 'sender_handoff'")).toBe(1);
  });

  it("automatic invitations on: a guest of a prepared export is not invited again, and is once the export is cancelled", async () => {
    const f = senderWorld();
    f.automaticRules(INVITE_BY_EMAIL);
    const made = await f.exportSheet(["g1"]);
    expect(await f.cron(START + HOUR_MS)).toMatchObject({ queued: 2 });
    expect(f.count("message WHERE guest_id = 'g1' AND auto_rule = 'invite'")).toBe(0);
    expect((await f.cancelExport(made.data.exportId)).status).toBe(200);
    expect(await f.cron(START + 2 * HOUR_MS)).toMatchObject({ queued: 1 });
    expect(f.count("message WHERE guest_id = 'g1' AND auto_rule = 'invite'")).toBe(1);
  });

  it("a sheet made between the automatic run's read and its write: the run adds no automatic invitation for the sheet's guests", async () => {
    const f = senderWorld();
    f.automaticRules(INVITE_BY_EMAIL);
    let made: Awaited<ReturnType<typeof f.exportSheet>> | undefined;
    f.hooks.beforeBatch = async () => {
      made = await f.exportSheet(["g1"]);
    };
    expect(await f.cron(START + HOUR_MS)).toMatchObject({ queued: 2 });
    expect(made?.status).toBe(201);
    expect(f.count("message WHERE guest_id = 'g1' AND auto_rule = 'invite'")).toBe(0);
    expect(f.count("message WHERE guest_id = 'g1' AND channel = 'outside' AND state = 'prepared'")).toBe(1);
  });

  it("making a sheet takes back an automatic invitation still on the queue for its guests; a cancel lets the planner invite them again", async () => {
    const f = senderWorld();
    f.automaticRules(INVITE_BY_EMAIL);
    expect(await f.cron(START + HOUR_MS)).toMatchObject({ queued: 3 });
    const made = await f.exportSheet(["g1", "g2"]);
    expect(made.status).toBe(201);
    expect(f.count("message WHERE auto_rule = 'invite' AND guest_id IN ('g1', 'g2')")).toBe(0);
    expect(f.count("message WHERE auto_rule = 'invite' AND guest_id = 'g3' AND state = 'queued'")).toBe(1);
    f.jobs.splice(0, f.jobs.length, ...f.jobs.filter((job) => f.count(`message WHERE id = '${job.messageId}'`) === 0));
    expect(f.jobs).toHaveLength(2);
    await f.workTheQueue();
    expect(f.count("message WHERE guest_id IN ('g1', 'g2') AND channel != 'outside'")).toBe(0);
    expect(f.count("answer_token WHERE guest_id IN ('g1', 'g2')")).toBe(2);

    expect(await f.cron(START + 2 * HOUR_MS)).toMatchObject({ queued: 0 });
    expect((await f.cancelExport(made.data.exportId)).status).toBe(200);
    expect(await f.cron(START + 3 * HOUR_MS)).toMatchObject({ queued: 2 });
    expect(f.count("message WHERE auto_rule = 'invite' AND state = 'queued' AND guest_id IN ('g1', 'g2')")).toBe(2);
  });

  it("an automatic invitation the queue is already handing to the provider stays when the sheet is made", async () => {
    const f = senderWorld();
    f.automaticRules(INVITE_BY_EMAIL);
    expect(await f.cron(START + HOUR_MS)).toMatchObject({ queued: 3 });
    f.raw.exec(`UPDATE message SET state = 'sending', claimed_at = ${START + HOUR_MS} WHERE guest_id = 'g1' AND auto_rule = 'invite'`);
    expect((await f.exportSheet(["g1", "g2"])).status).toBe(201);
    expect(f.count("message WHERE auto_rule = 'invite' AND guest_id = 'g1' AND state = 'sending'")).toBe(1);
    expect(f.count("message WHERE auto_rule = 'invite' AND guest_id = 'g2'")).toBe(0);
  });

  it("a sheet refused because the event closed on the way takes back no automatic invitation", async () => {
    const f = senderWorld();
    f.automaticRules(INVITE_BY_EMAIL);
    expect(await f.cron(START + HOUR_MS)).toMatchObject({ queued: 3 });
    f.hooks.beforeBatch = () => f.close("closed");
    expect(await f.exportSheet(["g1", "g2"])).toMatchObject({ status: 409, data: { error: "event_closed" } });
    expect(f.count("message WHERE auto_rule = 'invite' AND state = 'queued'")).toBe(3);
    expect(f.count("message WHERE channel = 'outside'")).toBe(0);
  });

  it("cancel: the invitations count for nothing, the links stop working, the export reads cancelled", async () => {
    const f = senderWorld();
    const made = await f.exportSheet(["g1", "g2"]);
    const link = f.answerLinkOf(made, NAME_OF.g1!);
    expect((await f.call("GET", `/answer/${link}`)).status).toBe(200);
    f.at(START + 5 * MINUTE);
    const cancelled = await f.cancelExport(made.data.exportId);
    expect(cancelled).toMatchObject({
      status: 200,
      data: { handoff: { state: "cancelled", prepared: 0, proven: 0 }, removed: 2, kept: 0 },
    });
    expect(f.count("message WHERE channel = 'outside'")).toBe(0);
    expect([f.count("answer_token"), f.count("answer_token WHERE revoked_at IS NULL")]).toEqual([2, 0]);
    expect((await f.call("GET", `/answer/${link}`)).status).toBe(404);
    expect(await f.exportsListed()).toMatchObject([
      { id: made.data.exportId, state: "cancelled", queued: 2, handoff: { state: "cancelled" } },
    ]);
    expect(f.count("activity WHERE action = 'sender_cancel' AND new_value = '2'")).toBe(1);

    expect((await f.cancelExport(made.data.exportId)).status).toBe(200);
    expect(f.count("activity WHERE action = 'sender_cancel'")).toBe(1);
    expect(await f.handOff(made.data.exportId)).toMatchObject({ status: 409, data: { error: "export_cancelled" } });
    expect(f.count("send_batch WHERE handed_off_at IS NOT NULL")).toBe(0);
  });

  it("an export that was handed off is not cancelled, and says why", async () => {
    const f = senderWorld();
    const made = await f.exportSheet(["g1"]);
    expect((await f.handOff(made.data.exportId)).status).toBe(200);
    expect(await f.cancelExport(made.data.exportId)).toMatchObject({ status: 409, data: { error: "export_handed_off" } });
    expect(f.outsideOf("g1")).toMatchObject([{ state: "sent" }]);
    expect(f.count("answer_token WHERE revoked_at IS NULL")).toBe(1);
  });

  it("a returned sheet proves the handoff only for a guest whose row the save changed or marked for a call", async () => {
    const f = senderWorld();
    f.automaticRules(REMIND_A_DAY_AFTER_THE_INVITATION);
    expect((await f.callerSets("g3", "confirmed")).status).toBe(200);
    f.raw.exec(
      `INSERT INTO guest (id, org_id, event_id, name, name_key, phone, email, seats, status, version, created_at, updated_at) VALUES ('g4', 'o1', 'e1', 'ضيف رابع تجريبي', 'ضيف رابع تجريبي', '0520996004', 'g4@check.example', 1, 'not_called', 1, ${START}, ${START})`,
    );
    f.at(START + MINUTE);
    const made = await f.exportSheet(["g1", "g2", "g3", "g4"]);
    const importedAt = START + DAY_MS;
    f.at(importedAt);
    const saved = await f.save({
      rows: [
        { Phone: "0520996001", Response: "مؤكد" },
        { Phone: "0520996002", Response: "" },
        { Phone: "0520996003", Response: "مؤكد" },
        { Phone: "0520996004", Response: "ربما لاحقا" },
        { Phone: "0520996099", Response: "مؤكد" },
      ],
      mapping: { Phone: "phone", Response: "answer" },
    });
    expect(saved).toMatchObject({ status: 201, data: { changed: 1, flagged: 1 } });
    expect(f.outsideOf("g1")).toMatchObject([{ state: "sent", sentAt: importedAt }]);
    expect(f.outsideOf("g2")).toMatchObject([{ state: "prepared", sentAt: null }]);
    expect(f.outsideOf("g3")).toMatchObject([{ state: "prepared", sentAt: null }]);
    expect(f.outsideOf("g4")).toMatchObject([{ state: "sent", sentAt: importedAt }]);
    expect(await f.exportsListed()).toMatchObject([{ id: made.data.exportId, handoff: { state: "prepared", prepared: 2, proven: 2 } }]);

    expect(await f.cron(importedAt + 25 * HOUR_MS)).toMatchObject({ queued: 1 });
    expect(f.count("message WHERE kind = 'reminder' AND guest_id = 'g4'")).toBe(1);
    expect(f.count("message WHERE kind = 'reminder' AND guest_id = 'g2'")).toBe(0);
  });

  it("a conflict the user did not tick proves nothing for that guest", async () => {
    const f = senderWorld();
    expect((await f.exportSheet(["g1", "g2"])).status).toBe(201);
    f.at(START + 10 * MINUTE);
    expect((await f.callerSets("g1", "confirmed")).status).toBe(200);
    f.at(START + 20 * MINUTE);
    const saved = await f.save(
      f.returnedSheet([
        ["g1", "يعتذر"],
        ["g2", "مؤكد"],
      ]),
    );
    expect(saved).toMatchObject({ status: 201, data: { changed: 1, untickedConflicts: 1 } });
    expect(f.outsideOf("g1")).toMatchObject([{ state: "prepared" }]);
    expect(f.outsideOf("g2")).toMatchObject([{ state: "sent" }]);
  });

  it("the sheet of a handed export proves nothing for another export that shares a guest, and that export is still cancelled whole", async () => {
    const f = senderWorld();
    f.automaticRules(INVITE_BY_EMAIL);
    const first = await f.exportSheet(["g1", "g2"]);
    f.at(START + MINUTE);
    expect((await f.handOff(first.data.exportId)).status).toBe(200);
    f.at(START + 2 * MINUTE);
    const second = await f.exportSheet(["g2", "g3"]);
    f.at(START + HOUR_MS);
    const saved = await f.save(
      f.returnedSheet([
        ["g1", "مؤكد"],
        ["g2", ""],
      ]),
    );
    expect(saved).toMatchObject({ status: 201, data: { changed: 1 } });
    expect(f.outsideOf("g2")).toMatchObject([
      { state: "sent", batchId: first.data.exportId },
      { state: "prepared", batchId: second.data.exportId },
    ]);
    expect(f.outsideOf("g3")).toMatchObject([{ state: "prepared" }]);
    expect(await f.exportsListed()).toMatchObject([
      { id: second.data.exportId, handoff: { state: "prepared", prepared: 2, proven: 0 } },
      { id: first.data.exportId, handoff: { state: "handed_off" } },
    ]);

    expect(await f.cancelExport(second.data.exportId)).toMatchObject({
      status: 200,
      data: { handoff: { state: "cancelled", proven: 0 }, removed: 2, kept: 0 },
    });
    expect(await f.cron(START + 2 * HOUR_MS)).toMatchObject({ queued: 1 });
    expect(f.count("message WHERE guest_id = 'g3' AND auto_rule = 'invite'")).toBe(1);
  });

  it("a guest with a handed off invitation and a newer prepared one: a sheet that changes them answers the handed one", async () => {
    const f = senderWorld();
    const first = await f.exportSheet(["g1"]);
    f.at(START + MINUTE);
    expect((await f.handOff(first.data.exportId)).status).toBe(200);
    f.at(START + 2 * MINUTE);
    const second = await f.exportSheet(["g1"]);
    f.at(START + HOUR_MS);
    expect(await f.save(f.returnedSheet([["g1", "مؤكد"]]))).toMatchObject({ status: 201, data: { changed: 1 } });
    expect(f.outsideOf("g1")).toMatchObject([
      { state: "sent", sentAt: START + MINUTE },
      { state: "prepared", batchId: second.data.exportId },
    ]);
  });

  it("two prepared exports share a guest: the sheet proves the older invitation only, and each export is cancelled for what it still holds", async () => {
    const f = senderWorld();
    const older = await f.exportSheet(["g1", "g2"]);
    f.at(START + MINUTE);
    const newer = await f.exportSheet(["g1", "g3"]);
    const importedAt = START + HOUR_MS;
    f.at(importedAt);
    expect(await f.save(f.returnedSheet([["g1", "مؤكد"]]))).toMatchObject({ status: 201, data: { changed: 1 } });
    expect(f.outsideOf("g1")).toMatchObject([
      { state: "sent", sentAt: importedAt, batchId: older.data.exportId },
      { state: "prepared", sentAt: null, batchId: newer.data.exportId },
    ]);
    expect(await f.exportsListed()).toMatchObject([
      { id: newer.data.exportId, handoff: { state: "prepared", prepared: 2, proven: 0 } },
      { id: older.data.exportId, handoff: { state: "prepared", prepared: 1, proven: 1 } },
    ]);

    const linkOfTheSecondGuest = f.answerLinkOf(older, NAME_OF.g2!);
    const linkOfTheProvenGuest = f.answerLinkOf(older, NAME_OF.g1!);
    f.as("manager", "مدير الإلغاء");
    expect(await f.cancelExport(older.data.exportId)).toMatchObject({
      status: 200,
      data: { handoff: { state: "cancelled", prepared: 0, proven: 1 }, removed: 1, kept: 1 },
    });
    expect(f.outsideOf("g2")).toEqual([]);
    expect(f.outsideOf("g1")).toMatchObject([{ state: "sent", batchId: older.data.exportId }, { state: "prepared" }]);
    expect((await f.call("GET", `/answer/${linkOfTheSecondGuest}`)).status).toBe(404);
    expect((await f.call("GET", `/answer/${linkOfTheProvenGuest}`)).status).toBe(200);
    expect(f.count("activity WHERE action = 'sender_cancel' AND new_value = '1' AND field = '1' AND user_name = 'مدير الإلغاء'")).toBe(1);

    expect(await f.cancelExport(newer.data.exportId)).toMatchObject({ status: 200, data: { removed: 2, kept: 0 } });
    expect(f.outsideOf("g1")).toMatchObject([{ state: "sent", batchId: older.data.exportId }]);
    expect(f.count("message WHERE channel = 'outside'")).toBe(1);
  });

  it("a guest's own answer through the export's link proves it for that guest; a cancel then removes the others only", async () => {
    const f = senderWorld();
    const made = await f.exportSheet(["g1", "g2"]);
    f.at(START + HOUR_MS);
    expect((await f.call("POST", `/answer/${f.answerLinkOf(made, NAME_OF.g1!)}`, { answer: "attend" })).status).toBe(200);
    expect(f.outsideOf("g1")).toMatchObject([{ state: "answered" }]);
    expect(f.outsideOf("g2")).toMatchObject([{ state: "prepared" }]);
    expect(await f.exportsListed()).toMatchObject([{ handoff: { state: "prepared", prepared: 1, proven: 1 } }]);
    expect(await f.cancelExport(made.data.exportId)).toMatchObject({ status: 200, data: { removed: 1, kept: 1 } });
    expect(f.outsideOf("g1")).toMatchObject([{ state: "answered" }]);
    expect(f.outsideOf("g2")).toEqual([]);
    expect(await f.handOff(made.data.exportId)).toMatchObject({ status: 409, data: { error: "export_cancelled" } });
  });

  it("a handoff after one guest answered confirms the others, at the handoff", async () => {
    const f = senderWorld();
    const made = await f.exportSheet(["g1", "g2"]);
    f.at(START + HOUR_MS);
    expect((await f.call("POST", `/answer/${f.answerLinkOf(made, NAME_OF.g1!)}`, { answer: "attend" })).status).toBe(200);
    expect((await f.handOff(made.data.exportId)).status).toBe(200);
    expect(f.outsideOf("g1")).toMatchObject([{ state: "answered" }]);
    expect(f.outsideOf("g2")).toMatchObject([{ state: "sent", sentAt: START + HOUR_MS }]);
    expect(f.count("activity WHERE action = 'sender_handoff' AND new_value = '1'")).toBe(1);
  });

  it("an export with no prepared invitation left takes neither action: no history line, no handoff time, nothing removed", async () => {
    const f = senderWorld();
    const made = await f.exportSheet(["g1"]);
    f.at(START + HOUR_MS);
    expect(await f.save(f.returnedSheet([["g1", "مؤكد"]]))).toMatchObject({ status: 201, data: { changed: 1 } });
    const asRead = { state: "handed_off", at: null, by: null, prepared: 0, proven: 1 };
    expect(await f.exportsListed()).toMatchObject([{ handoff: asRead }]);
    f.at(START + 2 * HOUR_MS);
    expect(await f.handOff(made.data.exportId)).toMatchObject({ status: 200, data: { handoff: asRead } });
    expect(await f.cancelExport(made.data.exportId)).toMatchObject({ status: 409, data: { error: "export_handed_off" } });
    expect(f.count("activity WHERE action IN ('sender_handoff', 'sender_cancel')")).toBe(0);
    expect(f.count("send_batch WHERE handed_off_at IS NOT NULL OR state = 'cancelled'")).toBe(0);
    expect(f.outsideOf("g1")).toMatchObject([{ state: "sent", sentAt: START + HOUR_MS }]);
    expect(f.count("answer_token WHERE revoked_at IS NULL")).toBe(1);
  });

  for (const status of ["closed", "archived"] as const) {
    it(`a ${status} event takes neither action, also when it is ${status} while the request is on its way`, async () => {
      const f = senderWorld();
      const made = await f.exportSheet(["g1"]);
      const unchanged = () => [
        f.outsideOf("g1")[0]?.state,
        f.count("answer_token WHERE revoked_at IS NULL"),
        f.count("send_batch WHERE state = 'done'"),
      ];
      for (const act of [f.handOff, f.cancelExport]) {
        f.raw.exec("UPDATE event SET status = 'active' WHERE id = 'e1'");
        f.hooks.beforeBatch = () => f.close(status);
        expect(await act(made.data.exportId)).toMatchObject({ status: 409, data: { error: "event_closed" } });
        expect(unchanged()).toEqual(["prepared", 1, 1]);
        expect(await act(made.data.exportId)).toMatchObject({ status: 409, data: { error: "event_closed" } });
        expect(unchanged()).toEqual(["prepared", 1, 1]);
      }
      expect(f.count("activity WHERE action IN ('sender_handoff', 'sender_cancel')")).toBe(0);
    });
  }

  it("both actions need the grants the export needs, and an export of this event", async () => {
    const f = senderWorld();
    const made = await f.exportSheet(["g1"]);
    f.raw.exec(
      `INSERT INTO send_batch (id, org_id, event_id, channel, kind, state, queued, created_at) VALUES ('b_wa', 'o1', 'e1', 'whatsapp', 'invitation', 'done', 1, ${START})`,
    );
    for (const act of [f.handOff, f.cancelExport]) {
      expect((await act("no-such-export")).status).toBe(404);
      expect((await act("b_wa")).status).toBe(404);
    }
    f.as("coordinator");
    for (const act of [f.handOff, f.cancelExport]) expect((await act(made.data.exportId)).status).toBe(403);
    expect(f.outsideOf("g1")).toMatchObject([{ state: "prepared" }]);
  });

  it("an export stored as sent with no handoff on its record, reads handed off and is not cancelled", async () => {
    const f = senderWorld();
    f.raw.exec(
      `INSERT INTO send_batch (id, org_id, event_id, channel, kind, state, queued, created_at, done_at) VALUES ('b_old', 'o1', 'e1', 'outside', 'invitation', 'done', 1, ${START}, ${START})`,
    );
    f.raw.exec(
      `INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, state, batch_id, created_at, sent_at) VALUES ('m_old', 'o1', 'e1', 'g1', 'out', 'outside', 'invitation', 'sent', 'b_old', ${START}, ${START})`,
    );
    expect(await f.exportsListed()).toMatchObject([
      { id: "b_old", handoff: { state: "handed_off", at: null, by: null, prepared: 0, proven: 1 } },
    ]);
    expect(await f.cancelExport("b_old")).toMatchObject({ status: 409, data: { error: "export_handed_off" } });
  });
});

const GUEST_IDS = ["g1", "g2", "g3"] as const;
type GuestId = (typeof GUEST_IDS)[number];
const SHEET_WORD = { confirmed: "مؤكد", declined: "يعتذر", blank: "", unclear: "ربما لاحقا" } as const;
type SheetAnswer = keyof typeof SHEET_WORD;
type Step =
  | { kind: "export"; guests: GuestId[] }
  | { kind: "handoff" | "cancel"; nth: number }
  | { kind: "sheet"; answers: Record<GuestId, SheetAnswer>; tickEveryConflict: boolean }
  | { kind: "caller"; guest: GuestId; status: "confirmed" | "declined" }
  | { kind: "inviteByHand"; guests: GuestId[] };
type OutsideRow = { id: string; guestId: GuestId; batchId: string; state: string; createdAt: number; rowid: number };

const aGuest = fc.constantFrom(...GUEST_IDS);
const aSheetAnswer = fc.constantFrom<SheetAnswer>("confirmed", "declined", "blank", "unclear");
const aStep: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constant("export" as const), guests: fc.uniqueArray(aGuest, { minLength: 1, maxLength: 3 }) }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant("inviteByHand" as const), guests: fc.uniqueArray(aGuest, { minLength: 1, maxLength: 3 }) }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("handoff" as const), nth: fc.nat({ max: 3 }) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("cancel" as const), nth: fc.nat({ max: 3 }) }) },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("sheet" as const),
      answers: fc.record({ g1: aSheetAnswer, g2: aSheetAnswer, g3: aSheetAnswer }),
      tickEveryConflict: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("caller" as const),
      guest: aGuest,
      status: fc.constantFrom("confirmed" as const, "declined" as const),
    }),
  },
);

describe("for any order of exports, handoffs, returned sheets, callers' decisions, invitations by hand and cancels", () => {
  it("a sheet proves one invitation per guest it changed or flagged and no other, a cancel always removes exactly what is still prepared, and an invitation by hand takes no guest a sheet still holds", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(aStep, { minLength: 2, maxLength: 9 }), async (steps) => {
        const f = senderWorld();
        const exportsMade: string[] = [];
        const outside = () =>
          f.raw
            .prepare(
              "SELECT id, guest_id AS guestId, batch_id AS batchId, state, created_at AS createdAt, rowid FROM message WHERE channel = 'outside' ORDER BY rowid",
            )
            .all() as OutsideRow[];
        const guestsNow = () =>
          Object.fromEntries(
            (
              f.raw.prepare("SELECT id, status, needs_call_at AS flaggedAt FROM guest").all() as {
                id: string;
                status: string;
                flaggedAt: number | null;
              }[]
            ).map((g) => [g.id, g]),
          );
        const stateOf = (rows: OutsideRow[]) => Object.fromEntries(rows.map((r) => [r.id, r.state]));
        const historyLines = (action: string) => f.count(`activity WHERE action = '${action}'`);

        for (const [i, step] of steps.entries()) {
          f.at(START + (i + 1) * 2 * MINUTE);
          const before = outside();
          const guestsBefore = guestsNow();
          if (step.kind === "export") {
            const made = await f.exportSheet(step.guests);
            expect(made.status).toBe(201);
            exportsMade.push(made.data.exportId);
            expect(stateOf(outside())).toMatchObject(stateOf(before));
          } else if (step.kind === "caller") {
            await f.callerSets(step.guest, step.status);
            expect(outside()).toEqual(before);
          } else if (step.kind === "inviteByHand") {
            const emailedBefore = new Set(
              (f.raw.prepare("SELECT guest_id AS guestId FROM message WHERE channel = 'email'").all() as { guestId: string }[]).map(
                (m) => m.guestId,
              ),
            );
            const held = new Set(before.filter((r) => r.state === "prepared").map((r) => r.guestId));
            const sent = await f.call("POST", "/events/e1/invitations", { channel: "email", guestIds: step.guests });
            const reasonOf = (g: GuestId) => (held.has(g) ? IN_A_SHEET : emailedBefore.has(g) ? "already_sent" : null);
            const byGuest = (a: { guestId: string }, b: { guestId: string }) => a.guestId.localeCompare(b.guestId);
            expect(sent.status, JSON.stringify(step)).toBe(202);
            expect([...sent.data.skipped].sort(byGuest)).toEqual(
              step.guests.flatMap((g) => (reasonOf(g) ? [{ guestId: g, reason: reasonOf(g) }] : [])).sort(byGuest),
            );
            expect(sent.data.queued).toBe(step.guests.filter((g) => !reasonOf(g)).length);
            expect(outside()).toEqual(before);
          } else if (step.kind === "sheet") {
            const sheet = f.returnedSheet(GUEST_IDS.map((g) => [g, SHEET_WORD[step.answers[g]]] as const));
            await f.save(sheet, step.tickEveryConflict ? [1, 2, 3] : []);
            const guestsAfter = guestsNow();
            const changedOrFlagged = GUEST_IDS.filter(
              (g) =>
                guestsAfter[g]!.status !== guestsBefore[g]!.status ||
                (guestsBefore[g]!.flaggedAt === null && guestsAfter[g]!.flaggedAt !== null),
            );
            const proven = changedOrFlagged.flatMap((g) => {
              const own = before.filter((r) => r.guestId === g);
              if (own.some((r) => r.state !== "prepared")) return [];
              return own.sort((a, b) => a.createdAt - b.createdAt || a.rowid - b.rowid).slice(0, 1);
            });
            const expected = { ...stateOf(before), ...Object.fromEntries(proven.map((r) => [r.id, "sent"])) };
            expect(stateOf(outside()), JSON.stringify(step)).toEqual(expected);
          } else {
            const exportId = exportsMade[step.nth];
            if (!exportId) continue;
            const own = before.filter((r) => r.batchId === exportId);
            const prepared = own.filter((r) => r.state === "prepared");
            const wasCancelled = f.count(`send_batch WHERE id = '${exportId}' AND state = 'cancelled'`) === 1;
            const linesBefore = historyLines(step.kind === "cancel" ? "sender_cancel" : "sender_handoff");
            const answer = await (step.kind === "cancel" ? f.cancelExport : f.handOff)(exportId);
            const after = outside();
            const acted = prepared.length > 0 && !wasCancelled;
            expect(historyLines(step.kind === "cancel" ? "sender_cancel" : "sender_handoff")).toBe(linesBefore + (acted ? 1 : 0));
            expect(after.filter((r) => r.batchId !== exportId)).toEqual(before.filter((r) => r.batchId !== exportId));
            expect(after.filter((r) => r.batchId === exportId && r.state === "prepared")).toEqual([]);
            if (step.kind === "cancel") {
              expect(after.filter((r) => r.batchId === exportId)).toEqual(own.filter((r) => r.state !== "prepared"));
              if (acted)
                expect(answer).toMatchObject({ status: 200, data: { removed: prepared.length, kept: own.length - prepared.length } });
              else expect(answer.status).toBe(wasCancelled ? 200 : 409);
              expect(f.count(`answer_token WHERE revoked_at IS NULL AND message_id NOT IN (SELECT id FROM message)`)).toBe(0);
            } else {
              expect(after.filter((r) => r.batchId === exportId).map((r) => r.id)).toEqual(own.map((r) => r.id));
              expect(answer.status).toBe(wasCancelled ? 409 : 200);
            }
          }
        }
        vi.useRealTimers();
      }),
      { numRuns: 40 },
    );
  });
});

describe("migration 0024 marks every export that already exists as handed off when it was made", () => {
  it("an outside export gets its own creation time; other sends get nothing", () => {
    const { raw } = migratedDb(undefined, (file) => file < HANDOFF_MIGRATION);
    raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'جهة تجريبية', 'o1', ${START})`);
    raw.exec(`INSERT INTO event (id, org_id, name_ar, created_at, updated_at) VALUES ('e1', 'o1', 'حفل تجريبي', ${START}, ${START})`);
    raw.exec(`INSERT INTO send_batch (id, org_id, event_id, channel, kind, state, queued, created_by, created_at) VALUES
      ('b_export', 'o1', 'e1', 'outside', 'invitation', 'done', 3, 'مديرة التجربة', ${START + MINUTE}),
      ('b_whatsapp', 'o1', 'e1', 'whatsapp', 'invitation', 'done', 3, 'مديرة التجربة', ${START + 2 * MINUTE})`);
    applyMigration(raw, HANDOFF_MIGRATION);
    expect(raw.prepare("SELECT id, handed_off_at AS at, handed_off_by AS by FROM send_batch ORDER BY id").all()).toEqual([
      { id: "b_export", at: START + MINUTE, by: null },
      { id: "b_whatsapp", at: null, by: null },
    ]);
  });
});
