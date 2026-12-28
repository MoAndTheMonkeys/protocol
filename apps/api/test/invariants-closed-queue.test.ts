import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DAY_MS, DEFAULT_AUTO_CONFIG, waNumber, type HookEvent } from "@protocol/domain";
import type { Env, SendJob } from "../src/env.ts";
import { runAuto } from "../src/invitations/auto.ts";
import { dispatchDue, sendLater, sendNow, sendsOf, type SendSpec } from "../src/invitations/sends.ts";
import type { RawDb, StandInHooks } from "./standInD1.ts";
import { eventWithAQueue, NOW, PHONE_OF_THE_GUEST, sentAnywhere, TPL } from "./sendQueueWorld.ts";
import { processSend, handleQueue, QUEUE_MAX_RETRIES } from "../src/invitations/deliver.ts";
import { processHook } from "../src/invitations/replies.ts";

const READ_ONLY = ["closed", "archived"] as const;

function rowsOf(raw: RawDb, tables: readonly string[]): string {
  return JSON.stringify(tables.map((n) => [n, raw.prepare(`SELECT * FROM "${n}" ORDER BY rowid`).all()]));
}

describe("INV-5: a closed event's queued messages are withdrawn, never delivered", () => {
  for (const status of READ_ONLY) {
    it(`a manual invitation queued before the event was ${status}: the queue withdraws it, mints no answer link and sends nothing`, async () => {
      const f = await eventWithAQueue();
      expect((await f.inviteByHand()).queued).toBe(1);
      f.close(status);
      await f.deliver();
      expect(f.count("message WHERE direction = 'out'")).toBe(0);
      expect(f.count("answer_token")).toBe(0);
      expect(sentAnywhere(f.raw)).toBe(0);
    });

    it(`the event ${status} while the queue works on a manual invitation, just before its answer link: no link, nothing sent`, async () => {
      const f = await eventWithAQueue();
      expect((await f.inviteByHand()).queued).toBe(1);
      let closed = false;
      const closeOnce = () => {
        if (closed) return;
        closed = true;
        f.close(status);
      };
      f.hooks.beforeRead = (sql) => {
        if (/^\s*insert\s+into\s+"answer_token"/i.test(sql)) closeOnce();
      };
      f.hooks.beforeBatch = closeOnce;
      await f.deliver();
      expect(closed).toBe(true);
      expect(f.count("answer_token")).toBe(0);
      expect(sentAnywhere(f.raw)).toBe(0);
    });
  }
});

describe("INV-5: a WhatsApp reply on a closed event is kept in the history and flags nobody", () => {
  for (const status of READ_ONLY) {
    for (const text of ["ربما", "سأحاول الحضور"]) {
      it(`an unclear reply "${text}" on a ${status} event: recorded, and the guest is not marked for a call`, async () => {
        const f = await eventWithAQueue();
        expect((await f.inviteByHand()).queued).toBe(1);
        await f.deliver();
        expect(sentAnywhere(f.raw)).toBe(1);
        f.close(status);
        const guestBefore = f.raw.prepare("SELECT * FROM guest WHERE id = 'g1'").get();
        const reply: HookEvent = {
          kind: "text",
          from: waNumber(PHONE_OF_THE_GUEST)!,
          text,
          providerId: `wamid.reply.${status}`,
          contextId: null,
          at: NOW,
        } as HookEvent;
        const r = await processHook(f.db, "o1", [reply]);
        expect(r.replies).toBe(1);
        expect(f.count("message WHERE direction = 'in' AND event_id = 'e1' AND guest_id = 'g1'")).toBe(1);
        expect(f.raw.prepare("SELECT * FROM guest WHERE id = 'g1'").get()).toEqual(guestBefore);
      });
    }
  }
});

describe("a WhatsApp reply on an open event", () => {
  it("an unclear reply marks the guest for a call", async () => {
    const f = await eventWithAQueue();
    expect((await f.inviteByHand()).queued).toBe(1);
    await f.deliver();
    const reply = {
      kind: "text",
      from: waNumber(PHONE_OF_THE_GUEST)!,
      text: "ربما",
      providerId: "wamid.reply.open",
      contextId: null,
      at: NOW,
    } as HookEvent;
    expect((await processHook(f.db, "o1", [reply])).replies).toBe(1);
    expect(f.raw.prepare("SELECT needs_call_at AS at FROM guest WHERE id = 'g1'").get()).toEqual({ at: NOW });
  });
});

describe("INV-5: the automatic run writes nothing on an event closed while it runs", () => {
  const AUTO_TABLES = ["message", "auto_mark", "activity", "guest", "answer_token"] as const;
  for (const status of READ_ONLY)
    for (const atBatch of [0, 1]) {
      it(`the event ${status} before the run's write batch ${atBatch}: nothing of the run lands after the close`, async () => {
        const f = await eventWithAQueue();
        f.raw.exec(
          `INSERT INTO auto_rule (id, org_id, event_id, config, invite_since, consent_id, consent_at) VALUES ('r1', 'o1', 'e1', '${JSON.stringify(
            { ...DEFAULT_AUTO_CONFIG, invite: { on: true, channel: "email" } },
          )}', 0, 'k1', ${NOW - DAY_MS})`,
        );
        let seen = 0;
        let afterClose: string | null = null;
        const closeAtTheBatch = () => {
          if (seen++ === atBatch) {
            f.close(status);
            afterClose = rowsOf(f.raw, AUTO_TABLES);
            return;
          }
          f.hooks.beforeBatch = closeAtTheBatch;
        };
        f.hooks.beforeBatch = closeAtTheBatch;
        await runAuto(f.env, f.db, NOW);
        expect(afterClose, "the run reached the batch").not.toBeNull();
        expect(rowsOf(f.raw, AUTO_TABLES)).toBe(afterClose);
      });
    }

  it("on an open event the same run invites by email and marks the guest with no channel for a call", async () => {
    const f = await eventWithAQueue();
    f.raw.exec(
      `INSERT INTO auto_rule (id, org_id, event_id, config, invite_since, consent_id, consent_at) VALUES ('r1', 'o1', 'e1', '${JSON.stringify(
        { ...DEFAULT_AUTO_CONFIG, invite: { on: true, channel: "email" } },
      )}', 0, 'k1', ${NOW - DAY_MS})`,
    );
    const r = await runAuto(f.env, f.db, NOW);
    expect(r.queued).toBeGreaterThan(0);
    expect(r.calls).toBe(1);
    expect(f.raw.prepare("SELECT needs_call_at IS NOT NULL AS flagged FROM guest WHERE id = 'g3'").get()).toEqual({ flagged: 1 });
  });
});

const GUESTS_IN_MORE_THAN_ONE_BATCH = 105;

function addMailedGuests(raw: RawDb, n: number): string[] {
  const ids = Array.from({ length: n }, (_, i) => `gm${i}`);
  for (const [i, id] of ids.entries())
    raw.exec(
      `INSERT INTO guest (id, org_id, event_id, name, name_key, email, created_at, updated_at) VALUES ('${id}', 'o1', 'e1', 'ضيف ${i}', 'ضيف ${i}', 'guest${i}@check.example', ${NOW}, ${NOW})`,
    );
  return ids;
}

function closeBeforeTheSecondMessageBatch(hooks: StandInHooks, close: () => void) {
  const seen = { batches: 0 };
  const watch = (statements: readonly string[]) => {
    if (statements.some((q) => /insert into "message"/i.test(q)) && ++seen.batches === 2) return close();
    hooks.beforeBatch = watch;
  };
  hooks.beforeBatch = watch;
  return seen;
}

const byHand = (guestIds: string[], channel: "email" | "whatsapp" = "email"): SendSpec => ({
  orgId: "o1",
  eventId: "e1",
  channel,
  kind: "invitation",
  guestIds,
  template: channel === "whatsapp" ? TPL : null,
  provider: "fake",
  userName: "فحص",
  userId: "u1",
});

describe("INV-5: a send refused part way leaves nothing queued and nothing on the queue", () => {
  for (const status of READ_ONLY) {
    it(`a send now of ${GUESTS_IN_MORE_THAN_ONE_BATCH} guests, the event ${status} before its second batch: refused, no message left, no job`, async () => {
      const f = await eventWithAQueue();
      const ids = addMailedGuests(f.raw, GUESTS_IN_MORE_THAN_ONE_BATCH);
      const seen = closeBeforeTheSecondMessageBatch(f.hooks, () => f.close(status));
      const r = await sendNow(f.env, f.db, byHand(ids));
      expect(seen.batches).toBe(2);
      expect("error" in r && r.error).toBe("event_closed");
      expect(f.count("message WHERE direction = 'out'")).toBe(0);
      expect(f.count("send_batch")).toBe(0);
      expect(f.jobs).toEqual([]);
    });

    it(`a scheduled send of ${GUESTS_IN_MORE_THAN_ONE_BATCH} guests, the event ${status} before its second batch when dispatched: failed with the reason, no message left, no job`, async () => {
      const f = await eventWithAQueue();
      const ids = addMailedGuests(f.raw, GUESTS_IN_MORE_THAN_ONE_BATCH);
      const runAt = NOW + 3_600_000;
      await sendLater(f.db, byHand(ids), runAt);
      const seen = closeBeforeTheSecondMessageBatch(f.hooks, () => f.close(status));
      expect(await dispatchDue(f.env, f.db, runAt + 1)).toBe(0);
      expect(seen.batches).toBe(2);
      expect(f.raw.prepare("SELECT state, error_code AS code FROM send_batch").all()).toEqual([{ state: "failed", code: "event_closed" }]);
      expect(f.count("message WHERE direction = 'out'")).toBe(0);
      expect(f.jobs).toEqual([]);
    });
  }
});

describe("a send refused part way puts back a failed message it was sending again", () => {
  it("the earlier failed invitation reads failed with its own reason again, and nothing is queued", async () => {
    const f = await eventWithAQueue();
    const ids = addMailedGuests(f.raw, GUESTS_IN_MORE_THAN_ONE_BATCH);
    f.raw.exec(
      `INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, dedupe_key, to_key, state, error_code, failed_at, attempts, created_at) VALUES ('m-old', 'o1', 'e1', 'gm0', 'out', 'email', 'invitation', 'fake', 'invitation:email:gm0', 'guest0@check.example', 'failed', 'bounced', ${NOW - DAY_MS}, 2, ${NOW - DAY_MS})`,
    );
    const before = f.raw.prepare("SELECT * FROM message WHERE id = 'm-old'").get();
    closeBeforeTheSecondMessageBatch(f.hooks, () => f.close("closed"));
    const r = await sendNow(f.env, f.db, byHand(ids));
    expect("error" in r && r.error).toBe("event_closed");
    expect(f.raw.prepare("SELECT * FROM message WHERE id = 'm-old'").get()).toEqual(before);
    expect(f.count("message WHERE direction = 'out'")).toBe(1);
    expect(f.jobs).toEqual([]);
  });

  it("a send made after a reopen, before the refused send puts its messages back, keeps the message it queued", async () => {
    const f = await eventWithAQueue();
    const ids = addMailedGuests(f.raw, GUESTS_IN_MORE_THAN_ONE_BATCH);
    const last = ids.toSorted().at(-1)!;
    f.raw.exec(
      `INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, dedupe_key, to_key, state, error_code, failed_at, attempts, batch_id, created_at) VALUES ('m-old', 'o1', 'e1', '${last}', 'out', 'email', 'invitation', 'fake', 'invitation:email:${last}', 'guest${last.slice(2)}@check.example', 'failed', 'bounced', ${NOW - DAY_MS}, 2, 'b-orig', ${NOW - DAY_MS})`,
    );
    let second: Awaited<ReturnType<typeof sendNow>> | undefined;
    closeBeforeTheSecondMessageBatch(f.hooks, () => {
      f.close("closed");
      f.hooks.beforeBatch = async () => {
        f.raw.exec("UPDATE event SET status = 'active' WHERE id = 'e1'");
        second = await sendNow(f.env, f.db, byHand([last]));
      };
    });
    const r = await sendNow(f.env, f.db, byHand(ids));
    expect("error" in r && r.error).toBe("event_closed");
    expect(second && "queued" in second && second.queued).toBe(1);
    expect(f.raw.prepare("SELECT state, batch_id AS batch FROM message WHERE id = 'm-old'").get()).toEqual({
      state: "queued",
      batch: second && "batchId" in second ? second.batchId : null,
    });
    expect(f.jobs).toEqual([{ orgId: "o1", messageId: "m-old" }]);
  });
});

describe("INV-5: the send history tells a send the close stopped from one that went", () => {
  it("every message withdrawn when the event closed: the send reads stopped, with the count", async () => {
    const f = await eventWithAQueue();
    const r = await sendNow(f.env, f.db, byHand(["g1"], "whatsapp"));
    expect("queued" in r && r.queued).toBe(1);
    f.close("closed");
    await f.deliver();
    const [send] = await sendsOf(f.db, "o1", "e1");
    expect(send).toMatchObject({ result: "stopped", failed: 0, withdrawn: 1 });
  });

  it("one failed and one withdrawn, none sent: the send reads failed, never partly sent", async () => {
    const f = await eventWithAQueue();
    f.raw.exec(`UPDATE guest SET phone = '0520997002' WHERE id = 'g2'`);
    const r = await sendNow(f.env, f.db, byHand(["g1", "g2"], "whatsapp"));
    expect("queued" in r && r.queued).toBe(2);
    f.raw.exec(`UPDATE message SET state = 'failed', error_code = 'provider_error', failed_at = ${NOW} WHERE guest_id = 'g2'`);
    f.close("closed");
    await f.deliver();
    const [send] = await sendsOf(f.db, "o1", "e1");
    expect(send).toMatchObject({ result: "failed", failed: 1, withdrawn: 1 });
  });

  it("one sent and one withdrawn: the send reads partly sent, with the count stopped", async () => {
    const f = await eventWithAQueue();
    f.raw.exec(`UPDATE guest SET phone = '0520997002' WHERE id = 'g2'`);
    expect("queued" in (await sendNow(f.env, f.db, byHand(["g1", "g2"], "whatsapp")))).toBe(true);
    await processSend(f.env, f.db, f.jobs.shift()!);
    f.close("closed");
    await f.deliver();
    expect(sentAnywhere(f.raw)).toBe(1);
    const [send] = await sendsOf(f.db, "o1", "e1");
    expect(send).toMatchObject({ result: "partial", failed: 0, withdrawn: 1 });
  });
});

describe("a manual send never stays queued for ever", () => {
  it("a manual invitation whose queue job was lost is put on the queue again by the next run", async () => {
    const f = await eventWithAQueue();
    expect(await f.inviteByHand()).toMatchObject({ queued: 1 });
    const [lost] = f.jobs.splice(0);
    f.raw.exec(`UPDATE message SET created_at = ${Date.now() - 20 * 60 * 1000} WHERE id = '${lost!.messageId}'`);
    await runAuto(f.env, f.db, NOW);
    expect(f.jobs).toEqual([lost]);
  });

  const queueMessage = (job: SendJob, attempts: number) => ({ body: job, attempts, ack: vi.fn(), retry: vi.fn() });
  async function failingOnce(attempts: number) {
    const f = await eventWithAQueue();
    await f.inviteByHand();
    const [job] = f.jobs.splice(0);
    let claimed = false;
    let thrown = false;
    f.hooks.beforeRead = (sql) => {
      if (claimed && !thrown) {
        thrown = true;
        throw new Error("D1_ERROR: an error the send did not expect");
      }
      if (/^update "message"/i.test(sql) && sql.includes('"claimed_at"')) claimed = true;
    };
    const msg = queueMessage(job!, attempts);
    await handleQueue({ messages: [msg] } as unknown as MessageBatch<SendJob>, { ...f.env, DB: f.binding } as Env);
    f.hooks.beforeRead = null;
    return { f, msg, row: f.raw.prepare(`SELECT state, error_code AS code FROM message WHERE id = '${job!.messageId}'`).get() };
  }

  it("a send that fails unexpectedly goes back on the queue while the queue still has retries", async () => {
    const { msg, row } = await failingOnce(1);
    expect(row).toEqual({ state: "queued", code: null });
    expect(msg.retry).toHaveBeenCalledOnce();
    expect(msg.ack).not.toHaveBeenCalled();
  });

  it("a send that fails unexpectedly on the queue's last try is marked failed, so the team sees it and can send it again", async () => {
    const { msg, row } = await failingOnce(QUEUE_MAX_RETRIES + 1);
    expect(row).toEqual({ state: "failed", code: "send_error" });
    expect(msg.ack).toHaveBeenCalledOnce();
    expect(msg.retry).not.toHaveBeenCalled();
  });

  it("a failed invitation sent again whose queue job was lost is put on the queue again by the next run", async () => {
    const f = await eventWithAQueue();
    await f.inviteByHand();
    const [first] = f.jobs.splice(0);
    f.raw.exec(`UPDATE message SET state = 'failed', claimed_at = ${NOW - 30 * 60 * 1000}, attempts = 1 WHERE id = '${first!.messageId}'`);
    expect(await f.inviteByHand()).toMatchObject({ queued: 1 });
    const [lost] = f.jobs.splice(0);
    f.raw.exec(`UPDATE message SET created_at = ${Date.now() - 20 * 60 * 1000} WHERE id = '${lost!.messageId}'`);
    await runAuto(f.env, f.db, NOW);
    expect(f.jobs).toEqual([lost]);
  });

  it("a provider's passing error on the queue's last try marks the message failed, since no later try would come", async () => {
    const f = await eventWithAQueue();
    f.raw.exec(`UPDATE guest SET phone = '0520990598' WHERE id = 'g1'`);
    await f.inviteByHand();
    const [job] = f.jobs.splice(0);
    const msg = queueMessage(job!, QUEUE_MAX_RETRIES + 1);
    await handleQueue({ messages: [msg] } as unknown as MessageBatch<SendJob>, { ...f.env, DB: f.binding } as Env);
    expect(f.raw.prepare(`SELECT state, error_code AS code FROM message WHERE id = '${job!.messageId}'`).get()).toEqual({
      state: "failed",
      code: "http_503",
    });
    expect(msg.ack).toHaveBeenCalledOnce();
    expect(msg.retry).not.toHaveBeenCalled();
  });

  it("the queue's last try is the one wrangler.jsonc sets for production and staging", () => {
    const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
    const set = [...config.matchAll(/"max_retries":\s*(\d+)/g)].map((m) => Number(m[1]));
    expect(set).toEqual([QUEUE_MAX_RETRIES, QUEUE_MAX_RETRIES]);
  });
});

describe("a scheduled send whose run stopped part way is taken up again", () => {
  const STOPPED_RUN = 20 * 60 * 1000;
  const MINUTES = 60 * 1000;
  async function claimedAndStopped() {
    const f = await eventWithAQueue();
    const runAt = NOW + 3_600_000;
    await sendLater(f.db, byHand(["g1"], "whatsapp"), runAt);
    f.raw.exec(`UPDATE send_batch SET state = 'sending', claimed_at = ${runAt + MINUTES}`);
    return { f, runAt };
  }

  it("a claim older than any cron run is taken again and the send goes", async () => {
    const { f, runAt } = await claimedAndStopped();
    expect(await dispatchDue(f.env, f.db, runAt + MINUTES + 31 * MINUTES)).toBe(1);
    expect(f.raw.prepare("SELECT state FROM send_batch").get()).toEqual({ state: "done" });
    expect(f.jobs).toHaveLength(1);
  });

  it("a claim a cron run may still hold is left alone", async () => {
    const { f, runAt } = await claimedAndStopped();
    expect(await dispatchDue(f.env, f.db, runAt + MINUTES + STOPPED_RUN)).toBe(0);
    expect(f.raw.prepare("SELECT state FROM send_batch").get()).toEqual({ state: "sending" });
    expect(f.jobs).toEqual([]);
  });
});
