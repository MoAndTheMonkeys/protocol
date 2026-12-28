import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { AppEnv, DB } from "../src/context.ts";
import type { Env } from "../src/env.ts";
import { adminApp } from "./adminApp.ts";
import { migratedDb } from "./standInD1.ts";

const STAFF = { id: "u_staff", name: "دعم تجريبي", email: "support@check.example", emailVerified: true, twoFactorEnabled: true };
vi.mock("../src/auth.ts", () => ({
  auth: { api: { getSession: async () => ({ headers: new Headers(), response: { user: STAFF, session: {} } }) } },
}));
const { support } = await import("../src/routes/support.ts");
const { consoleRoutes } = await import("../src/routes/console.ts");

type Message = { id: string; sender: "user" | "staff"; body: string; createdAt: number };
type Conversation = { messages: Message[]; unread: number; earlier: boolean };
type InboxRow = { id: string; unread: number };

const FIRST_MESSAGE_AT = Date.now() - 3_600_000;
const SHOWN = 300;

function fixture(messages: number, last: "user" | "staff" = "user") {
  const { raw, db } = migratedDb();
  const now = Date.now();
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'منظمة', 'o1', ${now})`);
  raw.exec(
    `INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('u1', 'فحص', 'check@check.example', 1, ${now}, ${now})`,
  );
  raw.exec(
    `INSERT INTO support_thread (id, org_id, user_id, last_from, last_user_at, created_at, updated_at)
     VALUES ('t1', 'o1', 'u1', 'user', ${FIRST_MESSAGE_AT}, ${FIRST_MESSAGE_AT}, ${FIRST_MESSAGE_AT})`,
  );
  const insert = raw.prepare(
    "INSERT INTO support_message (id, thread_id, org_id, sender, author_name, body, created_at) VALUES (?, 't1', 'o1', ?, 'تجريبي', ?, ?)",
  );
  let written = 0;
  const write = (sender: "user" | "staff", at = FIRST_MESSAGE_AT + written + 1) => {
    written += 1;
    insert.run(`m${String(written).padStart(4, "0")}`, sender, `رسالة ${written}`, at);
    raw
      .prepare(
        `UPDATE support_thread SET last_from = ?, updated_at = ?, last_user_at = CASE WHEN ? = 'user' THEN ? ELSE last_user_at END WHERE id = 't1'`,
      )
      .run(sender, at, sender, at);
    return at;
  };
  for (let i = 1; i < messages; i++) write("user");
  write(last);

  const member = adminApp(db as DB).route("/support", support);
  const staff = new Hono<AppEnv>();
  staff.use("*", async (c, next) => {
    c.set("db", db as DB);
    await next();
  });
  staff.route("/console", consoleRoutes);
  const env = { SUPPORT_STAFF: STAFF.email } as Env;
  const ask = (app: Hono<AppEnv>) => async (method: string, path: string, body?: unknown) => {
    const r = await app.request(
      path,
      { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
      env,
    );
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  const asUser = ask(member);
  const asStaff = ask(staff);
  return {
    write,
    userView: async () => (await asUser("GET", "/support")).body as unknown as Conversation,
    userBadge: async () => (await asUser("GET", "/support/unread")).body.unread as number,
    userMarksRead: (upTo?: number) => asUser("POST", "/support/read", upTo === undefined ? undefined : { upTo }),
    staffView: async () => (await asStaff("GET", "/console/support/threads/t1")).body as unknown as Conversation,
    staffInboxUnread: async () => ((await asStaff("GET", "/console/support/threads")).body.threads as InboxRow[])[0]!.unread,
    staffBadge: async () => (await asStaff("GET", "/console/support/unread")).body.unread as number,
    staffMarksRead: (upTo?: number) => asStaff("POST", "/console/support/threads/t1/read", upTo === undefined ? undefined : { upTo }),
  };
}

const bodies = (c: Conversation) => c.messages.map((m) => m.body);
const newestShown = (c: Conversation) => c.messages.at(-1)!.createdAt;

describe("the help conversation shows its newest messages, however long it is", () => {
  for (const count of [299, 300, 301]) {
    const shown = Math.min(count, SHOWN);
    const expected = Array.from({ length: shown }, (_, i) => `رسالة ${count - shown + i + 1}`);

    it(`${count} messages, the user's view: the newest ${shown}, oldest first, ending with message ${count}`, async () => {
      const view = await fixture(count).userView();
      expect(bodies(view)).toEqual(expected);
      expect(view.earlier).toBe(count > SHOWN);
    });

    it(`${count} messages, the support team's view: the newest ${shown}, oldest first, ending with message ${count}`, async () => {
      const view = await fixture(count).staffView();
      expect(bodies(view)).toEqual(expected);
      expect(view.earlier).toBe(count > SHOWN);
    });

    it(`${count} messages, the last one an unread reply: it shows, and the conversation's unread figure is the badge's`, async () => {
      const f = fixture(count, "staff");
      const view = await f.userView();
      expect(view.messages.at(-1)).toMatchObject({ sender: "staff", body: `رسالة ${count}` });
      expect(view.unread).toBe(1);
      expect(await f.userBadge()).toBe(1);

      expect((await f.userMarksRead(newestShown(view))).status).toBe(200);
      expect((await f.userView()).unread).toBe(0);
      expect(await f.userBadge()).toBe(0);
    });
  }

  it("the user's read mark covers the messages the screen showed: a reply that came after stays unread", async () => {
    const f = fixture(301, "staff");
    const onScreen = await f.userView();
    f.write("staff");

    expect((await f.userMarksRead(newestShown(onScreen))).status).toBe(200);
    expect(await f.userBadge()).toBe(1);
    const next = await f.userView();
    expect(next.unread).toBe(1);
    expect(next.messages.at(-1)!.body).toBe("رسالة 302");
  });

  it("the support team's read mark covers the messages the screen showed: a message that came after stays unread", async () => {
    const f = fixture(301);
    const onScreen = await f.staffView();
    expect(await f.staffInboxUnread()).toBe(301);
    f.write("user");

    expect((await f.staffMarksRead(newestShown(onScreen))).status).toBe(200);
    expect(await f.staffInboxUnread()).toBe(1);
    expect(await f.staffBadge()).toBe(1);

    expect((await f.staffMarksRead(newestShown(await f.staffView()))).status).toBe(200);
    expect(await f.staffInboxUnread()).toBe(0);
    expect(await f.staffBadge()).toBe(0);
  });

  it("a read mark never moves back, never runs ahead of the clock, and is refused without the time the screen reached", async () => {
    const f = fixture(3, "staff");
    const view = await f.userView();
    expect((await f.userMarksRead(newestShown(view))).status).toBe(200);
    expect((await f.userMarksRead(FIRST_MESSAGE_AT)).status).toBe(200);
    expect(await f.userBadge()).toBe(0);

    expect((await f.userMarksRead(Date.now() + 3_600_000)).status).toBe(200);
    f.write("staff", Date.now() + 60_000);
    expect(await f.userBadge()).toBe(1);

    expect((await f.userMarksRead()).status).toBe(400);
    expect((await f.staffMarksRead()).status).toBe(400);
  });
});
