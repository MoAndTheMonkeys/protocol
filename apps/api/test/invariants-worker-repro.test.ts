import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import * as s from "@protocol/db";
import type { AppEnv } from "../src/context.ts";
import { publicRoutes } from "../src/routes/public.ts";
import { sha256Hex } from "../src/secrets.ts";
import { migratedDb } from "./standInD1.ts";

const TOKEN = "invariants-check-answer-link-token";

async function guestWithAnAnswerLink() {
  const { raw, db, hooks } = migratedDb();
  const now = Date.now();
  await db.insert(s.organization).values({ id: "org", name: "جهة الفحص", slug: "org", createdAt: new Date(now) });
  await db.insert(s.event).values({ id: "event", orgId: "org", nameAr: "فعالية الفحص", createdAt: now, updatedAt: now });
  await db.insert(s.guest).values({
    id: "guest",
    orgId: "org",
    eventId: "event",
    name: "ضيف الفحص",
    nameKey: "ضيف الفحص",
    phone: "0520991201",
    seats: 2,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(s.answerToken).values({
    id: "token",
    orgId: "org",
    eventId: "event",
    guestId: "guest",
    tokenHash: await sha256Hex(TOKEN),
    seatsMax: 2,
    createdAt: now,
  });
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("db", db);
    await next();
  });
  app.route("/", publicRoutes);
  const answer = () =>
    app.request(`/answer/${TOKEN}`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "127.0.0.9" },
      body: JSON.stringify({ answer: "attend", seats: 1 }),
    });
  const closeTheEvent = () => raw.exec("UPDATE event SET status = 'closed' WHERE id = 'event'");
  const guest = () => raw.prepare("SELECT status, seats, version FROM guest WHERE id = 'guest'").get() as Record<string, unknown>;
  const answerLines = () => (raw.prepare("SELECT count(*) AS n FROM activity WHERE guest_id = 'guest'").get() as { n: number }).n;
  return { answer, closeTheEvent, guest, answerLines, hooks };
}

describe("found by scripts/invariants-check.mjs against a local Worker: a guest's answer racing the event's close", () => {
  it("an answer whose event closes after the answer page read it open lands nothing on the closed event", async () => {
    const w = await guestWithAnAnswerLink();
    w.hooks.beforeBatch = w.closeTheEvent;
    const r = await w.answer();
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error?: string }).error).toBe("event_closed");
    expect(w.guest()).toEqual({ status: "not_called", seats: 2, version: 1 });
    expect(w.answerLines()).toBe(0);
  });

  it("an answer on an event that stays open still lands", async () => {
    const w = await guestWithAnAnswerLink();
    const r = await w.answer();
    expect(r.status).toBe(200);
    expect(w.guest()).toEqual({ status: "confirmed", seats: 1, version: 2 });
  });
});
