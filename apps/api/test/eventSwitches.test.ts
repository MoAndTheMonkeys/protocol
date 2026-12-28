import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { and, asc, eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { ALL_EVENTS } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { migratedDb } from "./standInD1.ts";

const T = 1_800_000_000_000;

async function setup() {
  const { db, hooks } = migratedDb();
  await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) });
  await db
    .insert(s.event)
    .values({ id: "e1", orgId: "o1", nameAr: "ملتقى تجريبي", startsOn: "2027-01-10", status: "active", createdAt: T, updatedAt: T });
  await db.insert(s.guestCategory).values([
    { id: "cA", orgId: "o1", name: "الإعلام", color: "#1E3055", sort: 0, createdAt: T, updatedAt: T },
    { id: "cB", orgId: "o1", name: "الرعاة", color: "#0F5C4D", sort: 1, createdAt: T, updatedAt: T },
    { id: "cC", orgId: "o1", name: "الضيوف", color: "#5B2A86", sort: 2, createdAt: T, updatedAt: T },
  ]);
  await db.insert(s.guestType).values([
    { id: "tA", orgId: "o1", eventId: "e1", categoryId: "cA", name: "الإعلام", color: "#1E3055", sort: 0, enabled: true },
    { id: "tB", orgId: "o1", eventId: "e1", categoryId: "cB", name: "الرعاة", color: "#0F5C4D", sort: 1, enabled: true },
  ]);
  await db.insert(s.guestDetail).values([
    { id: "dA", orgId: "o1", key: "side", labelAr: "الطرف", kind: "text", createdAt: T, updatedAt: T },
    { id: "dB", orgId: "o1", key: "table", labelAr: "الطاولة", kind: "text", createdAt: T, updatedAt: T },
    { id: "dC", orgId: "o1", key: "car", labelAr: "السيارة", kind: "text", createdAt: T, updatedAt: T },
  ]);
  await db.insert(s.eventDetail).values([
    { orgId: "o1", eventId: "e1", detailId: "dA", enabled: true, sort: 0, updatedAt: T },
    { orgId: "o1", eventId: "e1", detailId: "dB", enabled: true, sort: 1, updatedAt: T },
  ]);
  const a = new Hono<AppEnv>();
  a.use(
    "*",
    createMiddleware<AppEnv>(async (c, next) => {
      c.set("db", db);
      c.set("role", "manager");
      c.set("scope", ALL_EVENTS);
      c.set("orgId", "o1");
      c.set("user", { id: "u1", name: "فحص", email: "check@check.example" });
      await next();
    }),
  );
  const app = mountMemberRoutes(a);
  const put = async (what: "categories" | "details", body: unknown) =>
    (
      await app.request(
        `/events/e1/${what}`,
        { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
        {},
      )
    ).status;
  const categoriesOn = async () =>
    (
      await db
        .select()
        .from(s.guestType)
        .where(and(eq(s.guestType.eventId, "e1"), eq(s.guestType.enabled, true)))
        .orderBy(asc(s.guestType.sort))
    ).map((x) => x.categoryId);
  const detailsOn = async () =>
    (
      await db
        .select()
        .from(s.eventDetail)
        .where(and(eq(s.eventDetail.eventId, "e1"), eq(s.eventDetail.enabled, true)))
        .orderBy(asc(s.eventDetail.sort))
    ).map((x) => x.detailId);
  const afterReadOf = (table: string, race: () => Promise<void>) => {
    hooks.beforeRead = (sql) => {
      if (!sql.includes(`from "${table}"`)) return;
      hooks.beforeRead = null;
      hooks.beforeAnyBatch = race;
    };
  };
  return { hooks, put, categoriesOn, detailsOn, afterReadOf };
}

describe("quick taps on an event's switches land as tapped", () => {
  it("categories: two taps built on the same read both land", async () => {
    const { put, categoriesOn } = await setup();
    expect(await put("categories", { ids: ["cB"], base: ["cA", "cB"] })).toBe(200);
    expect(await put("categories", { ids: ["cA"], base: ["cA", "cB"] })).toBe(200);
    expect(await categoriesOn()).toEqual([]);
  });

  it("categories: a tap landing between the other's read and its write is kept", async () => {
    const { hooks, put, categoriesOn } = await setup();
    hooks.beforeBatch = async () => {
      expect(await put("categories", { ids: ["cA"], base: ["cA", "cB"] })).toBe(200);
    };
    expect(await put("categories", { ids: ["cB"], base: ["cA", "cB"] })).toBe(200);
    expect(await categoriesOn()).toEqual([]);
  });

  it("categories: switched on goes to the end and leaves the others as they are", async () => {
    const { put, categoriesOn } = await setup();
    expect(await put("categories", { ids: ["cB"], base: ["cA", "cB"] })).toBe(200);
    const onTheOldReadSwitchingCOn = { ids: ["cA", "cB", "cC"], base: ["cA", "cB"] };
    expect(await put("categories", onTheOldReadSwitchingCOn)).toBe(200);
    expect(await categoriesOn()).toEqual(["cB", "cC"]);
  });

  it("categories: a list with no base still sets the list as sent", async () => {
    const { put, categoriesOn } = await setup();
    expect(await put("categories", { ids: ["cC", "cA"] })).toBe(200);
    expect(await categoriesOn()).toEqual(["cC", "cA"]);
  });

  it("details: two taps built on the same read both land", async () => {
    const { put, detailsOn } = await setup();
    expect(await put("details", { ids: ["dB"], base: ["dA", "dB"] })).toBe(200);
    expect(await put("details", { ids: ["dA"], base: ["dA", "dB"] })).toBe(200);
    expect(await detailsOn()).toEqual([]);
  });

  it("details: a tap landing between the other's read and its write is kept", async () => {
    const { hooks, put, detailsOn } = await setup();
    hooks.beforeBatch = async () => {
      expect(await put("details", { ids: ["dA"], base: ["dA", "dB"] })).toBe(200);
    };
    expect(await put("details", { ids: ["dB"], base: ["dA", "dB"] })).toBe(200);
    expect(await detailsOn()).toEqual([]);
  });

  it("categories: a tap on still lands when the switch read on goes off before the write", async () => {
    const { put, categoriesOn, afterReadOf } = await setup();
    expect(await put("categories", { ids: ["cA", "cB", "cC"], base: ["cA", "cB"] })).toBe(200);
    let raced = false;
    afterReadOf("guest_type", async () => {
      expect(await put("categories", { ids: ["cA", "cB"], base: ["cA", "cB", "cC"] })).toBe(200);
      raced = true;
    });
    expect(await put("categories", { ids: ["cA", "cB", "cC"], base: ["cA", "cB"] })).toBe(200);
    expect(raced).toBe(true);
    expect(await categoriesOn()).toEqual(["cA", "cB", "cC"]);
  });

  it("categories: a stale tap on a category already on leaves its place", async () => {
    const { put, categoriesOn } = await setup();
    expect(await put("categories", { ids: ["cA", "cB", "cC"], base: ["cA", "cB"] })).toBe(200);
    expect(await put("categories", { ids: ["cA", "cB", "cC"], base: ["cA", "cC"] })).toBe(200);
    expect(await categoriesOn()).toEqual(["cA", "cB", "cC"]);
  });

  it("details: a tap on still lands when the switch read on goes off before the write", async () => {
    const { put, detailsOn, afterReadOf } = await setup();
    expect(await put("details", { ids: ["dA", "dB", "dC"], base: ["dA", "dB"] })).toBe(200);
    let raced = false;
    afterReadOf("event_detail", async () => {
      expect(await put("details", { ids: ["dA", "dB"], base: ["dA", "dB", "dC"] })).toBe(200);
      raced = true;
    });
    expect(await put("details", { ids: ["dA", "dB", "dC"], base: ["dA", "dB"] })).toBe(200);
    expect(raced).toBe(true);
    expect(await detailsOn()).toEqual(["dA", "dB", "dC"]);
  });

  it("details: a stale tap on a detail already on leaves its place", async () => {
    const { put, detailsOn } = await setup();
    expect(await put("details", { ids: ["dA", "dB", "dC"], base: ["dA", "dB"] })).toBe(200);
    expect(await put("details", { ids: ["dA", "dB", "dC"], base: ["dA", "dC"] })).toBe(200);
    expect(await detailsOn()).toEqual(["dA", "dB", "dC"]);
  });
});
