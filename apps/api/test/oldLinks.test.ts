import { describe, expect, it } from "vitest";
import { buttonId, waNumber, type HookEvent } from "@protocol/domain";
import { processHook } from "../src/invitations/replies.ts";
import { publicRoutes } from "../src/routes/public.ts";
import { INVITE_BY_WHATSAPP, NOW, PHONE_KEY_OF_THE_GUEST, PHONE_OF_THE_GUEST, teamWithAutomaticSending } from "./sendQueueWorld.ts";
import { adminApp } from "./adminApp.ts";

const RIGHT_PHONE = "0520997002";
const RIGHT_KEY = waNumber(RIGHT_PHONE)!;
const MAIL = "g1@check.example";

type MessagesRead = {
  version: string;
  messages: { guestId: string; linkStopped: boolean }[];
  oldLinks: string[];
  replies: { guestId: string | null; body: string }[];
};

async function guestInvitedByWhatsApp() {
  const f = await teamWithAutomaticSending();
  const guest = () =>
    f.raw.prepare("SELECT version, phone, status, needs_call_at AS needsCallAt FROM guest WHERE id = 'g1'").get() as {
      version: number;
      phone: string;
      status: string;
      needsCallAt: number | null;
    };
  const correct = async (changes: { phone?: string; email?: string }) =>
    expect((await f.ask("PATCH", "/guests/g1", { version: guest().version, changes })).status).toBe(200);
  const read = async () => (await f.ask<MessagesRead>("GET", "/events/e1/messages")).body;
  const stopOldLinks = async () =>
    (await f.ask<{ revoked: number }>("POST", "/guests/g1/answer-links/revoke", { oldContactOnly: true })).body.revoked;
  const tokensSentTo = (key: string) =>
    f
      .handed()
      .flatMap((x) => (x.to === key ? [/\/a\/([\w-]+)|"text":"([\w-]{30,})"/.exec(JSON.stringify(x))] : []))
      .map((m) => m![1] ?? m![2]!);
  const guestPage = adminApp(f.db).route("/", publicRoutes);
  const opens = async (token: string) => (await guestPage.request(`/answer/${token}`, {}, f.env)).status;
  const invite = (channel: "whatsapp" | "email") => f.sendByHand("invitation", channel, ["g1"]);
  await invite("whatsapp");
  await f.deliver();
  return { ...f, guest, correct, read, stopOldLinks, tokensSentTo, opens, invite };
}

describe("a guest's number is corrected after the link went to the wrong one", () => {
  it("the team is offered to stop the old link, and the stranger's page closes only when they do", async () => {
    const f = await guestInvitedByWhatsApp();
    const [wrong] = f.tokensSentTo(PHONE_KEY_OF_THE_GUEST);
    expect((await f.read()).oldLinks).toEqual([]);
    await f.correct({ phone: RIGHT_PHONE });
    expect((await f.read()).oldLinks).toEqual(["g1"]);
    expect(await f.opens(wrong!)).toBe(200);
    expect(await f.stopOldLinks()).toBe(1);
    expect(await f.opens(wrong!)).toBe(404);
    const after = await f.read();
    expect(after.oldLinks).toEqual([]);
    expect(after.messages.map((m) => m.linkStopped)).toEqual([true]);
  });

  it("then the invitation goes to the right number, once", async () => {
    const f = await guestInvitedByWhatsApp();
    await f.correct({ phone: RIGHT_PHONE });
    expect((await f.invite("whatsapp")).body).toMatchObject({ queued: 0, skipped: [{ guestId: "g1", reason: "already_sent" }] });
    await f.stopOldLinks();
    expect((await f.invite("whatsapp")).body).toMatchObject({ queued: 1, skipped: [] });
    expect((await f.invite("whatsapp")).body).toMatchObject({ queued: 0, skipped: [{ guestId: "g1", reason: "already_sent" }] });
    await f.deliver();
    expect(f.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(1);
    expect(f.handedTo(RIGHT_KEY)).toBe(1);
    expect(await f.opens(f.tokensSentTo(RIGHT_KEY)[0]!)).toBe(200);
  });

  it("the same for an invitation the rules sent, and the rules do not send a second one by themselves", async () => {
    const f = await teamWithAutomaticSending();
    await f.saveRules(INVITE_BY_WHATSAPP);
    await f.cron();
    await f.deliver();
    expect(f.handedTo(PHONE_KEY_OF_THE_GUEST)).toBe(1);
    f.raw.exec(`UPDATE guest SET phone = '${RIGHT_PHONE}', version = version + 1 WHERE id = 'g1'`);
    expect((await f.sendByHand("invitation", "whatsapp", ["g1"])).body).toMatchObject({ queued: 0 });
    await f.ask("POST", "/guests/g1/answer-links/revoke", { oldContactOnly: true });
    await f.cron();
    await f.deliver();
    expect(f.handedTo(RIGHT_KEY)).toBe(0);
    expect((await f.sendByHand("invitation", "whatsapp", ["g1"])).body).toMatchObject({ queued: 1 });
    await f.deliver();
    expect(f.handedTo(RIGHT_KEY)).toBe(1);
  });

  it("a screen that already knew the messages hears that the old link stopped", async () => {
    const f = await guestInvitedByWhatsApp();
    await f.correct({ phone: RIGHT_PHONE });
    const { version } = await f.read();
    expect((await f.ask("GET", `/events/e1/messages?version=${version}`)).body).toMatchObject({ unchanged: true });
    await f.stopOldLinks();
    expect((await f.ask("GET", `/events/e1/messages?version=${version}`)).body).toMatchObject({ oldLinks: [] });
  });

  it("the stranger's answer button and text no longer speak for the guest", async () => {
    const f = await guestInvitedByWhatsApp();
    await f.correct({ phone: RIGHT_PHONE });
    await f.stopOldLinks();
    const before = f.guest();
    const { ref } = f.raw.prepare("SELECT ref FROM message WHERE guest_id = 'g1'").get() as { ref: string };
    const from = PHONE_KEY_OF_THE_GUEST;
    await processHook(f.db, "o1", [
      { kind: "button", from, payload: buttonId("attend", ref), text: "سأحضر", providerId: "wamid.b", contextId: null, at: NOW },
      { kind: "text", from, text: "من أنتم", providerId: "wamid.t", contextId: null, at: NOW },
    ] as HookEvent[]);
    expect(f.guest()).toEqual(before);
    expect(f.count("message WHERE direction = 'in' AND guest_id = 'g1'")).toBe(0);
    expect(f.count("message WHERE direction = 'in'")).toBe(2);
  });

  it("nor does the stranger's text jump to another guest who once had that number", async () => {
    const f = await guestInvitedByWhatsApp();
    f.raw.exec("UPDATE message SET created_at = created_at - 1000");
    await f.addGuest("g9", { phone: PHONE_OF_THE_GUEST });
    await f.sendByHand("invitation", "whatsapp", ["g9"]);
    await f.deliver();
    f.raw.exec(`UPDATE guest SET phone = '${RIGHT_PHONE}', version = version + 1 WHERE id = 'g9'`);
    await f.ask("POST", "/guests/g9/answer-links/revoke", { oldContactOnly: true });
    await processHook(f.db, "o1", [
      { kind: "text", from: PHONE_KEY_OF_THE_GUEST, text: "من أنتم", providerId: "wamid.t", contextId: null, at: NOW },
    ] as HookEvent[]);
    expect(f.guest().needsCallAt).toBeNull();
    expect((await f.read()).replies).toMatchObject([{ guestId: null, body: "من أنتم" }]);
  });

  it("a link sent before five thousand later messages is still offered", async () => {
    const f = await guestInvitedByWhatsApp();
    await f.correct({ phone: RIGHT_PHONE });
    const later = Date.now() + 1000;
    f.raw.exec(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5001)
       INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, state, to_key, created_at)
       SELECT 'later' || i, 'o1', 'e1', 'g1', 'out', 'whatsapp', 'reminder', 'delivered', '${RIGHT_KEY}', ${later} + i FROM n`,
    );
    expect((await f.read()).oldLinks).toEqual(["g1"]);
  });

  it("when a teammate puts the old number back meanwhile, nothing stops", async () => {
    const f = await guestInvitedByWhatsApp();
    await f.correct({ phone: RIGHT_PHONE });
    const together = f.db.batch.bind(f.db);
    f.db.batch = ((writes: Parameters<typeof together>[0]) => {
      f.db.batch = together;
      f.raw.exec(`UPDATE guest SET phone = '${PHONE_OF_THE_GUEST}', version = version + 1 WHERE id = 'g1'`);
      return together(writes);
    }) as unknown as typeof f.db.batch;
    const refused = await f.ask("POST", "/guests/g1/answer-links/revoke", { oldContactOnly: true });
    expect(refused).toMatchObject({ status: 409, body: { error: "stale" } });
    expect(await f.opens(f.tokensSentTo(PHONE_KEY_OF_THE_GUEST)[0]!)).toBe(200);
    expect((await f.read()).messages.map((m) => m.linkStopped)).toEqual([false]);
  });
});

describe("a change that leaves the guest's own link in the right hands", () => {
  it("an email added beside the number: no offer, and the link keeps working", async () => {
    const f = await guestInvitedByWhatsApp();
    await f.correct({ email: MAIL });
    expect((await f.read()).oldLinks).toEqual([]);
    expect(await f.stopOldLinks()).toBe(0);
    expect(await f.opens(f.tokensSentTo(PHONE_KEY_OF_THE_GUEST)[0]!)).toBe(200);
  });

  it("the same number written another way: no offer", async () => {
    const f = await guestInvitedByWhatsApp();
    f.raw.exec(`UPDATE guest SET phone = '+966 ${PHONE_OF_THE_GUEST.slice(1)}', version = version + 1 WHERE id = 'g1'`);
    expect((await f.read()).oldLinks).toEqual([]);
  });

  it("only the wrong number's link stops when the guest also has one by email", async () => {
    const f = await guestInvitedByWhatsApp();
    await f.correct({ email: MAIL });
    await f.invite("email");
    await f.deliver();
    await f.correct({ phone: RIGHT_PHONE });
    expect((await f.read()).oldLinks).toEqual(["g1"]);
    expect(await f.stopOldLinks()).toBe(1);
    expect(await f.opens(f.tokensSentTo(PHONE_KEY_OF_THE_GUEST)[0]!)).toBe(404);
    expect(await f.opens(f.tokensSentTo(MAIL)[0]!)).toBe(200);
  });
});

it("the person's page names the event whose old link still opens", async () => {
  const f = await guestInvitedByWhatsApp();
  f.raw.exec(
    `INSERT INTO person (id, org_id, name, name_key, phone, created_at, updated_at) VALUES ('p1', 'o1', 'ضيف أول', 'ضيف أول', '${PHONE_OF_THE_GUEST}', 0, 0)`,
  );
  f.raw.exec("UPDATE guest SET person_id = 'p1' WHERE id = 'g1'");
  type Page = { person: { version: number }; history: { guestId: string; oldLink: boolean }[] };
  const page = async () => (await f.ask<Page>("GET", "/people/p1")).body;
  const first = await page();
  expect(first.history).toMatchObject([{ guestId: "g1", oldLink: false }]);
  expect((await f.ask("PATCH", "/people/p1", { version: first.person.version, changes: { phone: RIGHT_PHONE } })).status).toBe(200);
  expect(f.guest().phone).toBe(RIGHT_PHONE);
  expect((await page()).history).toMatchObject([{ guestId: "g1", oldLink: true }]);
});
