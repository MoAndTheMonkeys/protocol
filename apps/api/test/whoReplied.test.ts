import { afterEach, describe, expect, it, vi } from "vitest";
import * as s from "@protocol/db";
import { buttonId, type HookEvent } from "@protocol/domain";
import { processPlatformHook } from "../src/invitations/platform.ts";
import { processHook } from "../src/invitations/replies.ts";
import { publicRoutes } from "../src/routes/public.ts";
import { adminApp } from "./adminApp.ts";
import { INVITE_BY_WHATSAPP, NOW, PHONE_KEY_OF_THE_GUEST, PHONE_OF_THE_GUEST, teamWithAutomaticSending } from "./sendQueueWorld.ts";

const MAIL = "g1@check.example";
const FROM = PHONE_KEY_OF_THE_GUEST;
type Reply = { guestId: string | null; body: string; lastDigits: string | null };

async function guestInvitedByWhatsApp() {
  const f = await teamWithAutomaticSending();
  f.raw.exec(`UPDATE guest SET email = '${MAIL}' WHERE id = 'g1'`);
  await f.sendByHand("invitation", "whatsapp", ["g1"]);
  await f.deliver();
  const guest = (id = "g1") =>
    f.raw.prepare("SELECT status, needs_call_at AS needsCallAt FROM guest WHERE id = ?").get(id) as {
      status: string;
      needsCallAt: number | null;
    };
  const stopTheLink = () =>
    f.raw.exec("UPDATE message SET link_stopped_at = 1 WHERE direction = 'out'; UPDATE answer_token SET revoked_at = 1");
  const justBefore = (write: RegExp, what: () => void) => {
    let waiting = true;
    const now = () => {
      waiting = false;
      what();
    };
    f.hooks.beforeRead = (sql) => {
      if (waiting && write.test(sql)) now();
    };
    const inBatch = (statements: readonly string[]) => {
      if (statements.some((sql) => write.test(sql))) now();
      else f.hooks.beforeBatch = inBatch;
    };
    f.hooks.beforeBatch = inBatch;
    return { happened: () => !waiting };
  };
  const { ref } = f.raw.prepare("SELECT ref FROM message WHERE guest_id = 'g1'").get() as { ref: string };
  const press = (answer: "attend" | "stop") =>
    processHook(f.db, "o1", [
      { kind: "button", from: FROM, payload: buttonId(answer, ref), text: answer, providerId: "wamid.b", contextId: null, at: NOW },
    ] as HookEvent[]);
  const write = (text: string, providerId = "wamid.t") =>
    processHook(f.db, "o1", [{ kind: "text", from: FROM, text, providerId, contextId: null, at: NOW }] as HookEvent[]);
  const replies = async () => (await f.ask<{ replies: Reply[] }>("GET", "/events/e1/messages")).body.replies;
  return { ...f, guest, stopTheLink, justBefore, press, write, replies };
}

describe("the host stops the invitation while a WhatsApp reply is being read", () => {
  it("the button no longer answers for the guest, asks for no call and is put on no guest", async () => {
    const f = await guestInvitedByWhatsApp();
    const before = f.guest();
    const stop = f.justBefore(/^update "guest" set/i, f.stopTheLink);
    await f.press("attend");
    expect(stop.happened()).toBe(true);
    expect(f.guest()).toEqual(before);
    expect(f.count("activity WHERE guest_id = 'g1' AND via = 'whatsapp'")).toBe(0);
    expect(f.count("message WHERE state = 'answered'")).toBe(0);
    expect(await f.replies()).toMatchObject([{ guestId: null }]);
  });

  it("a text asks for no call", async () => {
    const f = await guestInvitedByWhatsApp();
    const stop = f.justBefore(/^update "guest" set/i, f.stopTheLink);
    await f.write("كيف أصل؟");
    expect(stop.happened()).toBe(true);
    expect(f.guest().needsCallAt).toBeNull();
  });

  it("a text is put on no guest", async () => {
    const f = await guestInvitedByWhatsApp();
    const stop = f.justBefore(/^insert into "message"/i, f.stopTheLink);
    await f.write("كيف أصل؟");
    expect(stop.happened()).toBe(true);
    expect(await f.replies()).toMatchObject([{ guestId: null, body: "كيف أصل؟", lastDigits: "7001" }]);
  });

  it("a stop request still stops that number, and not the guest's email", async () => {
    const f = await guestInvitedByWhatsApp();
    const stop = f.justBefore(/^insert into "activity"/i, f.stopTheLink);
    await f.press("stop");
    expect(stop.happened()).toBe(true);
    expect(f.count(`do_not_message WHERE key = '${FROM}'`)).toBe(1);
    expect(f.count(`do_not_message WHERE key = '${MAIL}'`)).toBe(0);
    expect(f.count("activity WHERE action = 'opt_out'")).toBe(0);
  });

  it("the stop button on the guest's page does nothing once the link is stopped", async () => {
    const f = await guestInvitedByWhatsApp();
    const token = /\/a\/([\w-]+)|"text":"([\w-]{30,})"/.exec(JSON.stringify(f.handed()))!;
    const stop = f.justBefore(/^insert into "do_not_message"/i, f.stopTheLink);
    const page = adminApp(f.db).route("/", publicRoutes);
    const answer = await page.request(`/answer/${token[1] ?? token[2]}/stop`, { method: "POST" }, f.env);
    expect(stop.happened()).toBe(true);
    expect(answer.status).toBe(404);
    expect(f.count("do_not_message")).toBe(0);
  });
});

describe("whose reply a free text is", () => {
  it("goes to the guest whose message was sent, not to one whose message is queued or failed", async () => {
    const f = await guestInvitedByWhatsApp();
    for (const [id, state] of [
      ["g8", "failed"],
      ["g9", "queued"],
    ] as const) {
      await f.addGuest(id, { phone: PHONE_OF_THE_GUEST });
      await f.sendByHand("invitation", "whatsapp", [id]);
      f.raw.exec(`UPDATE message SET state = '${state}', created_at = created_at + 5000 WHERE guest_id = '${id}'`);
    }
    await f.write("كيف أصل؟");
    expect(await f.replies()).toMatchObject([{ guestId: "g1" }]);
    expect(f.guest("g1").needsCallAt).not.toBeNull();
    expect([f.guest("g8").needsCallAt, f.guest("g9").needsCallAt]).toEqual([null, null]);
  });

  it("goes by when a message was sent, not by when it was made", async () => {
    const f = await guestInvitedByWhatsApp();
    await f.addGuest("g9", { phone: PHONE_OF_THE_GUEST });
    f.raw.exec("UPDATE guest SET name_key = 'ضيف أول' WHERE id = 'g9'");
    await f.sendByHand("invitation", "whatsapp", ["g9"]);
    await f.deliver();
    f.raw.exec("UPDATE message SET created_at = 1000, sent_at = 9000 WHERE guest_id = 'g1'");
    f.raw.exec("UPDATE message SET created_at = 2000, sent_at = 3000 WHERE guest_id = 'g9'");
    await f.write("كيف أصل؟");
    expect(await f.replies()).toMatchObject([{ guestId: "g1" }]);
  });

  it("goes to no guest when two people were written to on that number, and the last four digits show", async () => {
    const f = await guestInvitedByWhatsApp();
    await f.addGuest("g9", { phone: PHONE_OF_THE_GUEST });
    await f.sendByHand("invitation", "whatsapp", ["g9"]);
    await f.deliver();
    await f.write("كيف أصل؟");
    expect(await f.replies()).toMatchObject([{ guestId: null, body: "كيف أصل؟", lastDigits: "7001" }]);
    expect([f.guest("g1").needsCallAt, f.guest("g9").needsCallAt]).toEqual([null, null]);
  });

  it("goes to no guest, and is still shown, when no message to that number was sent", async () => {
    const f = await guestInvitedByWhatsApp();
    f.raw.exec("UPDATE message SET state = 'failed'");
    await f.write("كيف أصل؟");
    expect(await f.replies()).toMatchObject([{ guestId: null, lastDigits: "7001" }]);
    expect(f.guest().needsCallAt).toBeNull();
  });

  it("a reply on a guest carries no digits of the number", async () => {
    const f = await guestInvitedByWhatsApp();
    await f.write("كيف أصل؟");
    expect(await f.replies()).toMatchObject([{ guestId: "g1", lastDigits: null }]);
  });

  it("on the shared number, a message another organisation has not sent yet does not make the reply unclear", async () => {
    const f = await guestInvitedByWhatsApp();
    await f.db.insert(s.organization).values({ id: "o2", name: "جهة ثانية", slug: "o2", createdAt: new Date(NOW) });
    const { id } = f.raw.prepare("SELECT id FROM message WHERE guest_id = 'g1'").get() as { id: string };
    const base = { toKey: FROM, provider: "fake", category: "marketing", kind: "invitation" };
    await f.db.insert(s.platformSend).values([
      { ...base, id: "p1", orgId: "o1", messageId: id, state: "sent", createdAt: NOW - 2000 },
      { ...base, id: "p2", orgId: "o2", messageId: null, state: "sending", createdAt: NOW - 1000 },
    ]);
    const text = { from: FROM, id: "wamid.p", timestamp: String(Math.floor(NOW / 1000)), type: "text", text: { body: "كيف أصل؟" } };
    const read = await processPlatformHook(f.db, {
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value: { messages: [text] } }] }],
    });
    expect(read).toMatchObject({ replies: 1, unrouted: 0 });
    expect(await f.replies()).toMatchObject([{ guestId: "g1" }]);
  });
});

it("a delivery report that crosses the guest's answer does not take the answer off the message", async () => {
  const f = await guestInvitedByWhatsApp();
  f.raw.exec("UPDATE message SET provider_message_id = 'wamid.o', state = 'delivered'");
  const answer = f.justBefore(/^update "message" set/i, () => f.raw.exec("UPDATE message SET state = 'answered', answered_at = 5"));
  await processHook(f.db, "o1", [{ kind: "status", providerId: "wamid.o", state: "read", at: NOW }] as HookEvent[]);
  expect(answer.happened()).toBe(true);
  expect(f.raw.prepare("SELECT state, read_at AS readAt FROM message").get()).toEqual({ state: "answered", readAt: NOW });
});

it("the rules ask for no call about a guest who answers meanwhile", async () => {
  const f = await teamWithAutomaticSending();
  await f.saveRules(INVITE_BY_WHATSAPP);
  const flagged = () => f.count("guest WHERE id = 'g3' AND needs_call_at IS NOT NULL");
  f.hooks.beforeBatch = function whenTheCallsAreWritten(statements) {
    if (statements.some((sql) => sql.includes("auto_mark"))) f.raw.exec("UPDATE guest SET status = 'confirmed' WHERE id = 'g3'");
    else f.hooks.beforeBatch = whenTheCallsAreWritten;
  };
  await f.cron();
  expect(f.raw.prepare("SELECT status FROM guest WHERE id = 'g3'").get()).toEqual({ status: "confirmed" });
  expect(flagged()).toBe(0);
  expect(f.count("auto_mark WHERE guest_id = 'g3'")).toBe(0);
});

afterEach(() => void vi.restoreAllMocks());

it("only the call shown with the reply can be cleared, even for two replies in one second", async () => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  const f = await guestInvitedByWhatsApp();
  const shown = async () => (await f.ask<{ needsCall: Record<string, number> }>("GET", "/events/e1/messages")).body.needsCall.g1;
  const clear = (needsCallAt?: number) => f.ask("POST", "/guests/g1/needs-call/clear", { needsCallAt });
  await f.write("كيف أصل؟");
  const first = await shown();
  await f.write("ومتى يبدأ؟", "wamid.t2");
  const second = await shown();
  expect((await clear()).status).toBe(400);
  expect((await clear(first)).status).toBe(409);
  expect(await shown()).toBe(second);
  expect((await clear(second)).status).toBe(200);
  expect(await shown()).toBeUndefined();
  await f.write("هل من موقف؟", "wamid.t3");
  expect((await clear(second)).status).toBe(409);
  expect(await shown()).toBeDefined();
});
