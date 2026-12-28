import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import * as s from "@protocol/db";
import { ALL_EVENTS, isRole, refusalOf, type EventScope, type Role } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { migratedDb } from "./standInD1.ts";

const T = 1_800_000_000_000;

async function app(status = "active") {
  const { db } = migratedDb();
  await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) });
  await db.insert(s.event).values({ id: "e_live", orgId: "o1", nameAr: "حفل", startsOn: "2027-01-10", status, createdAt: T, updatedAt: T });
  const a = new Hono<AppEnv>();
  a.use(
    "*",
    createMiddleware<AppEnv>(async (c, next) => {
      const role = c.req.header("x-role");
      if (!isRole(role)) throw new Error("x-role required");
      const scope: EventScope = c.req.header("x-narrowed") ? { all: false, events: new Set() } : ALL_EVENTS;
      c.set("db", db);
      c.set("role", role);
      c.set("scope", scope);
      c.set("orgId", "o1");
      c.set("user", { id: "u1", name: "فحص", email: "check@check.example" });
      await next();
    }),
  );
  return mountMemberRoutes(a);
}

const read = async (role: Role, path: string, narrowed = false) => {
  const res = await (await app()).request(path, { headers: { "x-role": role, ...(narrowed ? { "x-narrowed": "1" } : {}) } }, {});
  return { status: res.status, code: res.status === 200 ? null : ((await res.json()) as { error: string }).error };
};

describe("the halls editor's read", () => {
  it("answers the roles that may edit the halls", async () => {
    for (const role of ["admin", "manager"] as const)
      expect([role, await read(role, "/events/e_live/halls?edit=1")]).toEqual([role, { status: 200, code: null }]);
  });

  it("refuses every other role, which still reads the halls without it", async () => {
    for (const role of ["coordinator", "client"] as const) {
      expect([role, await read(role, "/events/e_live/halls?edit=1")]).toEqual([role, { status: 403, code: "forbidden" }]);
      expect([role, await read(role, "/events/e_live/halls")]).toEqual([role, { status: 200, code: null }]);
    }
  });

  it("carries the event's status, so the editor's one poll also sees the event closed", async () => {
    for (const status of ["active", "closed", "archived"]) {
      const res = await (await app(status)).request("/events/e_live/halls?edit=1", { headers: { "x-role": "manager" } }, {});
      expect([status, res.status, ((await res.json()) as { eventStatus?: string }).eventStatus]).toEqual([status, 200, status]);
    }
  });

  it("answers 404 for an event beyond reach, before the role", async () => {
    expect(await read("manager", "/events/e_live/halls?edit=1", true)).toEqual({ status: 404, code: "not_found" });
  });

  it("the screens take its refusal for a moved access, and its 404 for the event beyond reach", () => {
    const path = "/api/events/e_live/halls?edit=1";
    expect(refusalOf({ path, method: "GET", status: 403, code: "forbidden" })).toBe("access");
    expect(refusalOf({ path, method: "GET", status: 404, code: "not_found" })).toEqual({ event: "e_live" });
  });
});
