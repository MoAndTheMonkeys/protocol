import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { readFileSync } from "node:fs";
import * as s from "@protocol/db";
import { ALL_EVENTS } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import type { Env } from "../src/env.ts";
import { cards } from "../src/routes/cards.ts";
import { guests } from "../src/routes/guests.ts";
import { invitations } from "../src/routes/invitations.ts";
import { publicRoutes } from "../src/routes/public.ts";
import { sha256Hex } from "../src/secrets.ts";
import { migratedDb } from "./standInD1.ts";
import { processSend } from "../src/invitations/deliver.ts";
import { mintToken } from "../src/invitations/tokens.ts";

const allotmentMigration = new URL("../../../packages/db/migrations/0020_answer_token_allotment.sql", import.meta.url);

async function fixture(seats = 2, storedSeats = seats) {
  const { raw, db, hooks } = migratedDb();
  const now = Date.now();
  const token = "demo-answer-token-with-old-limit";
  await db.insert(s.organization).values({ id: "org", name: "Demo", slug: "demo", createdAt: new Date(now) });
  await db.insert(s.event).values({ id: "event", orgId: "org", nameAr: "تجربة", createdAt: now, updatedAt: now });
  await db.insert(s.guest).values({
    id: "guest",
    orgId: "org",
    eventId: "event",
    name: "تجربة",
    nameKey: "تجربة",
    email: "guest@check.example",
    seats,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(s.answerToken).values({
    id: "token",
    orgId: "org",
    eventId: "event",
    guestId: "guest",
    tokenHash: await sha256Hex(token),
    seatsMax: storedSeats,
    createdAt: now,
  });
  await db.insert(s.answerToken).values({
    id: "revoked",
    orgId: "org",
    eventId: "event",
    guestId: "guest",
    tokenHash: await sha256Hex(token + "-revoked"),
    seatsMax: storedSeats,
    createdAt: now + 1,
    revokedAt: now + 1,
  });
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("db", db);
    c.set("orgId", "org");
    c.set("role", "admin");
    c.set("scope", ALL_EVENTS);
    c.set("user", { id: "team", name: "Demo", email: "team@check.example" });
    await next();
  });
  app.route("/", publicRoutes);
  app.route("/", guests);
  app.route("/", cards);
  app.route("/", invitations);
  const path = "/answer/" + token;
  const answerAt = (path: string, seats: number) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ answer: "attend", seats }),
    });
  return {
    db,
    hooks,
    migrateAllotments: () => raw.exec(readFileSync(allotmentMigration, "utf8")),
    legacySeatEdit: (seats: number, who: "team" | "guest", millisecondsAfterLink: number, from?: number) =>
      db.insert(s.activity).values({
        id: `legacy-${who}-${millisecondsAfterLink}`,
        orgId: "org",
        eventId: "event",
        guestId: "guest",
        action: "update",
        field: "seats",
        oldValue: from === undefined ? null : String(from),
        newValue: String(seats),
        userId: who === "team" ? "team" : null,
        via: who === "guest" ? "link" : null,
        at: now + millisecondsAfterLink,
      }),
    allot: (seats: number, version = 1) =>
      app.request("/guests/guest", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version, changes: { seats } }),
      }),
    read: () => app.request(path),
    revoke: () => app.request("/guests/guest/answer-links/revoke", { method: "POST" }),
    readCard: async () => {
      const res = await app.request(
        "/events/event/card/links",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ guestIds: ["guest"] }),
        },
        { BETTER_AUTH_SECRET: "local-answer-seat-test-key", BETTER_AUTH_URL: "http://127.0.0.1:9421" },
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      if (
        !data ||
        typeof data !== "object" ||
        !("links" in data) ||
        !data.links ||
        typeof data.links !== "object" ||
        !("guest" in data.links) ||
        typeof data.links.guest !== "string"
      ) {
        throw new Error("the cards route did not return the guest's link");
      }
      return (await app.request(new URL(data.links.guest).pathname.replace("/a/", "/answer/"))).json();
    },
    readInvitation: async () => {
      const minted = await mintToken(db, { orgId: "org", eventId: "event", guestId: "guest", messageId: "invitation" });
      return (await app.request("/answer/" + minted!.token)).json();
    },
    sendReminder: async () => {
      await db.insert(s.channelConnection).values({ id: "email", orgId: "org", channel: "email", provider: "fake" });
      await db.insert(s.message).values({
        id: "reminder",
        orgId: "org",
        eventId: "event",
        guestId: "guest",
        channel: "email",
        kind: "reminder",
        createdAt: now + 2,
      });
      const env = { ENVIRONMENT: "staging", BETTER_AUTH_URL: "http://127.0.0.1:9421" } as Env;
      await processSend(env, db, { orgId: "org", messageId: "reminder" });
      const [sent] = await db.select().from(s.fakeOutbox);
      if (!sent) throw new Error("the reminder did not reach the fake sender");
      const payload: unknown = JSON.parse(sent.payload);
      if (
        !payload ||
        typeof payload !== "object" ||
        !("button" in payload) ||
        !payload.button ||
        typeof payload.button !== "object" ||
        !("url" in payload.button) ||
        typeof payload.button.url !== "string"
      ) {
        throw new Error("the reminder did not include an answer link");
      }
      const reminderPath = new URL(payload.button.url).pathname.replace("/a/", "/answer/");
      return { read: () => app.request(reminderPath), answer: (seats: number) => answerAt(reminderPath, seats) };
    },
    answer: (seats: number) => answerAt(path, seats),
  };
}

describe("answer links use the current seat allotment", () => {
  it("shows the lowered limit and refuses the old number", async () => {
    const f = await fixture();
    expect((await f.allot(1)).status).toBe(200);
    expect(await f.db.select({ id: s.answerToken.id, seatsMax: s.answerToken.seatsMax }).from(s.answerToken)).toEqual([
      { id: "token", seatsMax: 1 },
      { id: "revoked", seatsMax: 1 },
    ]);
    expect(await (await f.read()).json()).toMatchObject({ guest: { seats: 1, seatsMax: 1 } });
    const stale = await f.answer(2);
    expect(stale.status).toBe(400);
    expect(await stale.json()).toEqual({ error: "seats_out_of_range" });
    expect(await (await f.answer(1)).json()).toMatchObject({ ok: true, seats: 1 });
  });

  it("lets the guest use a later increase and accept fewer seats", async () => {
    const f = await fixture();
    expect((await f.allot(4)).status).toBe(200);
    expect(await (await f.read()).json()).toMatchObject({ guest: { seats: 4, seatsMax: 4 } });
    expect(await (await f.answer(3)).json()).toMatchObject({ ok: true, seats: 3 });
  });

  it("lets a guest return to the original allotment after accepting fewer seats", async () => {
    const f = await fixture(4);
    expect(await (await f.answer(2)).json()).toMatchObject({ ok: true, seats: 2 });
    expect(await (await f.read()).json()).toMatchObject({ guest: { seats: 2, seatsMax: 4 } });
    expect(await (await f.answer(4)).json()).toMatchObject({ ok: true, seats: 4 });
  });

  it("gives new cards and invitations the same allotment after a guest accepts fewer seats", async () => {
    const f = await fixture(4);
    expect(await (await f.answer(2)).json()).toMatchObject({ ok: true, seats: 2 });
    expect(await f.readCard()).toMatchObject({ guest: { seats: 2, seatsMax: 4 } });
    expect(await f.readInvitation()).toMatchObject({ guest: { seats: 2, seatsMax: 4 } });
    expect((await f.allot(3, 2)).status).toBe(200);
    expect(await f.readCard()).toMatchObject({ guest: { seats: 3, seatsMax: 3 } });
  });

  it("preserves the allotment when the team revokes all links and issues a new one", async () => {
    const f = await fixture(4);
    expect(await (await f.answer(2)).json()).toMatchObject({ ok: true, seats: 2 });
    expect(await (await f.revoke()).json()).toEqual({ revoked: 1 });
    expect((await f.read()).status).toBe(404);
    expect(await f.readCard()).toMatchObject({ guest: { seats: 2, seatsMax: 4 } });
  });

  it("honours a team seat edit made while all links are revoked", async () => {
    const f = await fixture(4);
    expect((await f.revoke()).status).toBe(200);
    expect((await f.allot(3)).status).toBe(200);
    const old = await f.db.select({ seatsMax: s.answerToken.seatsMax, revokedAt: s.answerToken.revokedAt }).from(s.answerToken);
    expect(old).toEqual([
      { seatsMax: 3, revokedAt: expect.any(Number) },
      { seatsMax: 3, revokedAt: expect.any(Number) },
    ]);
    expect(await f.readInvitation()).toMatchObject({ guest: { seats: 3, seatsMax: 3 } });
  });

  it.each([
    { allotted: 2, storedSeats: 4, attending: 1 },
    { allotted: 4, storedSeats: 2, attending: 3 },
  ])(
    "uses the last staff edit of $allotted seats when old links and the next reminder are opened",
    async ({ allotted, storedSeats, attending }) => {
      const f = await fixture(attending, storedSeats);
      await f.legacySeatEdit(5, "team", 2);
      await f.legacySeatEdit(allotted, "team", 3);
      await f.legacySeatEdit(attending, "guest", 4);
      f.migrateAllotments();
      const reminder = await f.sendReminder();
      expect(await (await reminder.read()).json()).toMatchObject({ guest: { seats: attending, seatsMax: allotted } });
      expect(await (await f.read()).json()).toMatchObject({ guest: { seats: attending, seatsMax: allotted } });
      if (storedSeats > allotted) expect((await reminder.answer(storedSeats)).status).toBe(400);
      expect(await (await reminder.answer(allotted)).json()).toMatchObject({ ok: true, seats: allotted, seatsMax: allotted });
    },
  );

  it("keeps the link's stored allotment after a guest-only reduction, including after revocation and resend", async () => {
    const f = await fixture(2, 4);
    await f.legacySeatEdit(2, "guest", 2, 4);
    f.migrateAllotments();
    expect(await (await f.read()).json()).toMatchObject({ guest: { seats: 2, seatsMax: 4 } });
    expect(await (await f.revoke()).json()).toEqual({ revoked: 1 });
    expect((await f.read()).status).toBe(404);
    const reminder = await f.sendReminder();
    expect(await (await reminder.read()).json()).toMatchObject({ guest: { seats: 2, seatsMax: 4 } });
    expect(await (await reminder.answer(4)).json()).toMatchObject({ ok: true, seats: 4, seatsMax: 4 });
  });

  it("gives a link sent after a guest's lower answer the team's last seat edit", async () => {
    const f = await fixture(1, 1);
    await f.legacySeatEdit(3, "team", -5, 4);
    await f.legacySeatEdit(1, "guest", -2, 3);
    f.migrateAllotments();
    expect(await f.db.select({ id: s.answerToken.id, seatsMax: s.answerToken.seatsMax }).from(s.answerToken)).toEqual([
      { id: "token", seatsMax: 3 },
      { id: "revoked", seatsMax: 3 },
    ]);
    expect(await (await f.read()).json()).toMatchObject({ guest: { seats: 1, seatsMax: 3 } });
    expect(await f.readInvitation()).toMatchObject({ guest: { seats: 1, seatsMax: 3 } });
  });

  it("gives a link sent after a guest's lower answer the number from before it when the team never edited seats", async () => {
    const f = await fixture(1, 1);
    await f.legacySeatEdit(1, "guest", -2, 4);
    f.migrateAllotments();
    expect(await (await f.read()).json()).toMatchObject({ guest: { seats: 1, seatsMax: 4 } });
    expect(await f.readCard()).toMatchObject({ guest: { seats: 1, seatsMax: 4 } });
    expect(await (await f.answer(4)).json()).toMatchObject({ ok: true, seats: 4, seatsMax: 4 });
  });

  it("leaves links alone when no seat line holds a number", async () => {
    const f = await fixture(2, 4);
    await f.legacySeatEdit(2, "guest", 2);
    f.migrateAllotments();
    expect(await (await f.read()).json()).toMatchObject({ guest: { seats: 2, seatsMax: 4 } });
  });

  it("does not change a link when a team edit loses its version check", async () => {
    const f = await fixture(4);
    f.hooks.beforeBatch = async () => {
      expect(await (await f.answer(2)).json()).toMatchObject({ ok: true, seats: 2 });
    };
    expect((await f.allot(1)).status).toBe(409);
    expect(await (await f.read()).json()).toMatchObject({ guest: { seats: 2, seatsMax: 4 } });
  });

  it("checks the new limit when a teammate saves during the answer write", async () => {
    const f = await fixture();
    f.hooks.beforeBatch = async () => {
      expect((await f.allot(1)).status).toBe(200);
    };
    expect(await (await f.answer(2)).json()).toEqual({ error: "seats_out_of_range" });
    const [guest] = await f.db.select().from(s.guest);
    const [token] = await f.db.select().from(s.answerToken);
    expect(guest).toMatchObject({ seats: 1, version: 2, status: "not_called" });
    expect(token?.usedAt).toBeNull();
    expect(await f.db.select({ field: s.activity.field, via: s.activity.via }).from(s.activity)).toEqual([{ field: "seats", via: null }]);
  });
});
