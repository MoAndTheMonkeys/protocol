import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { ALL_EVENTS, isRole } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { migratedDb } from "./standInD1.ts";

const T = 1_800_000_000_000;

async function setup() {
  const { db, raw, hooks } = migratedDb();
  await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) });
  await db
    .insert(s.event)
    .values({ id: "e1", orgId: "o1", nameAr: "ملتقى تجريبي", startsOn: "2027-01-10", status: "active", createdAt: T, updatedAt: T });
  await db.insert(s.eventSession).values([
    { id: "s1", orgId: "o1", eventId: "e1", name: "ورش العمل", startsAt: "10:00", sort: 0 },
    { id: "s2", orgId: "o1", eventId: "e1", name: "العشاء", startsAt: null, sort: 1 },
  ]);
  const a = new Hono<AppEnv>();
  a.use(
    "*",
    createMiddleware<AppEnv>(async (c, next) => {
      const role = c.req.header("x-role") ?? "manager";
      if (!isRole(role)) throw new Error("x-role");
      c.set("db", db);
      c.set("role", role);
      c.set("scope", ALL_EVENTS);
      c.set("orgId", "o1");
      c.set("user", { id: "u1", name: "فحص", email: "check@check.example" });
      await next();
    }),
  );
  const app = mountMemberRoutes(a);
  const patch = async (id: string, body: unknown) => {
    const res = await app.request(
      `/events/e1/sessions/${id}`,
      { method: "PATCH", headers: { "content-type": "application/json", "x-role": "manager" }, body: JSON.stringify(body) },
      {},
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const row = async (id: string) => (await db.select().from(s.eventSession).where(eq(s.eventSession.id, id)))[0];
  return { raw, hooks, patch, row };
}

describe("a session's change carries what it was based on", () => {
  it("refuses a change based on a name a teammate has since changed, and keeps the rename", async () => {
    const { patch, row } = await setup();
    const adminRenames = await patch("s1", {
      name: "ورش العمل التخصصية",
      startsAt: "10:00",
      base: { name: "ورش العمل", startsAt: "10:00" },
    });
    expect(adminRenames.status).toBe(200);
    const staleTabChangesOnlyTheTime = await patch("s1", {
      name: "ورش العمل",
      startsAt: "16:00",
      base: { name: "ورش العمل", startsAt: "10:00" },
    });
    expect(staleTabChangesOnlyTheTime.status).toBe(409);
    expect(staleTabChangesOnlyTheTime.body.error).toBe("stale");
    expect(staleTabChangesOnlyTheTime.body.current).toMatchObject({ id: "s1", name: "ورش العمل التخصصية", startsAt: "10:00" });
    expect(await row("s1")).toMatchObject({ name: "ورش العمل التخصصية", startsAt: "10:00" });
  });

  it("refuses a change based on a time a teammate has since changed", async () => {
    const { patch, row } = await setup();
    expect((await patch("s2", { name: "العشاء", startsAt: "21:00", base: { name: "العشاء", startsAt: null } })).status).toBe(200);
    const stale = await patch("s2", { name: "العشاء الرسمي", startsAt: null, base: { name: "العشاء", startsAt: null } });
    expect(stale.status).toBe(409);
    expect(stale.body.current).toMatchObject({ id: "s2", name: "العشاء", startsAt: "21:00" });
    expect(await row("s2")).toMatchObject({ name: "العشاء", startsAt: "21:00" });
  });

  it("saves a change based on the saved name and time", async () => {
    const { patch, row } = await setup();
    const ok = await patch("s1", { name: "ورش العمل", startsAt: "16:00", base: { name: "ورش العمل", startsAt: "10:00" } });
    expect(ok.status).toBe(200);
    expect(await row("s1")).toMatchObject({ name: "ورش العمل", startsAt: "16:00" });
  });

  it("asks for what the change was based on", async () => {
    const { patch, row } = await setup();
    const res = await patch("s1", { name: "ورش", startsAt: "16:00" });
    expect([res.status, res.body.error]).toEqual([400, "base_required"]);
    expect(await row("s1")).toMatchObject({ name: "ورش العمل", startsAt: "10:00" });
  });

  it("refuses the change when the teammate's rename lands between the read and the write", async () => {
    const { raw, hooks, patch, row } = await setup();
    hooks.beforeBatch = function anotherPersonsSaveLandsFirst() {
      raw.exec(`UPDATE event_session SET name = 'ورش العمل التخصصية' WHERE id = 's1'`);
    };
    const res = await patch("s1", { name: "ورش العمل", startsAt: "16:00", base: { name: "ورش العمل", startsAt: "10:00" } });
    expect(res.status).toBe(409);
    expect(res.body.current).toMatchObject({ name: "ورش العمل التخصصية", startsAt: "10:00" });
    expect(await row("s1")).toMatchObject({ name: "ورش العمل التخصصية", startsAt: "10:00" });
  });
});
