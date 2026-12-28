import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { and, eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { ALL_EVENTS } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { migratedDb } from "./standInD1.ts";

const T = 1_800_000_000_000;
const CATEGORIES = ["cA", "cB", "cC", "cD", "cE"];
const RUNS_THAT_EACH_BUILD_AN_APP = { numRuns: 20 } as const;

async function eventWithCategoriesOn(on: string[]) {
  const { db } = migratedDb();
  await db.insert(s.organization).values({ id: "o1", name: "جهة تجريبية", slug: "o1", createdAt: new Date(T) });
  await db.insert(s.event).values({ id: "e1", orgId: "o1", nameAr: "حفل تجريبي", status: "active", createdAt: T, updatedAt: T });
  await db
    .insert(s.guestCategory)
    .values(CATEGORIES.map((id, i) => ({ id, orgId: "o1", name: `فئة ${i}`, color: "#1E3055", sort: i, createdAt: T, updatedAt: T })));
  if (on.length)
    await db.insert(s.guestType).values(
      on.map((id, i) => ({
        id: `t${id}`,
        orgId: "o1",
        eventId: "e1",
        categoryId: id,
        name: id,
        color: "#1E3055",
        sort: i,
        enabled: true,
      })),
    );
  const a = new Hono<AppEnv>();
  a.use(
    "*",
    createMiddleware<AppEnv>(async (c, next) => {
      c.set("db", db);
      c.set("role", "manager");
      c.set("scope", ALL_EVENTS);
      c.set("orgId", "o1");
      c.set("user", { id: "u1", name: "حساب تجريبي", email: "check@check.example" });
      await next();
    }),
  );
  const app = mountMemberRoutes(a);
  const put = async (body: unknown) =>
    (
      await app.request(
        "/events/e1/categories",
        { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
        {},
      )
    ).status;
  const onNow = async () =>
    (
      await db
        .select()
        .from(s.guestType)
        .where(and(eq(s.guestType.eventId, "e1"), eq(s.guestType.enabled, true)))
    )
      .map((x) => x.categoryId)
      .sort();
  return { put, onNow };
}

describe("quick switch taps each land, a later tap never undoes an earlier one", () => {
  it("taps on different categories, all built on one read, end as every tap asked", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.subarray(CATEGORIES),
        fc.uniqueArray(fc.constantFrom(...CATEGORIES), { minLength: 2, maxLength: 4 }),
        async (on, tapped) => {
          const { put, onNow } = await eventWithCategoriesOn(on);
          for (const id of tapped) {
            const listAfterTapOnFirstRead = on.includes(id) ? on.filter((x) => x !== id) : [...on, id];
            expect(await put({ ids: listAfterTapOnFirstRead, base: on })).toBe(200);
          }
          const expected = CATEGORIES.filter((id) => on.includes(id) !== tapped.includes(id));
          expect(await onNow()).toEqual(expected.sort());
        },
      ),
      RUNS_THAT_EACH_BUILD_AN_APP,
    );
  });
});
