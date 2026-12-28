import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import * as s from "@protocol/db";
import { ALL_EVENTS, STATUSES, type GuestPatch } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { migratedDb } from "./standInD1.ts";

const T = 1_800_000_000_000;

async function app() {
  const { db, raw } = migratedDb();
  await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) });
  await db.insert(s.event).values({ id: "e1", orgId: "o1", nameAr: "حفل", startsOn: "2027-01-10", createdAt: T, updatedAt: T });
  await db
    .insert(s.guest)
    .values({ id: "g1", orgId: "o1", eventId: "e1", name: "ضيف تجريبي", nameKey: "ضيف تجريبي", createdAt: T, updatedAt: T });
  const a = new Hono<AppEnv>();
  a.use(
    "*",
    createMiddleware<AppEnv>(async (c, next) => {
      c.set("db", db);
      c.set("role", "admin");
      c.set("scope", ALL_EVENTS);
      c.set("orgId", "o1");
      c.set("user", { id: "u1", name: "ريم المنسقة", email: "check@check.example" });
      await next();
    }),
  );
  mountMemberRoutes(a);
  const patch = async (version: number, changes: GuestPatch) => {
    const r = await a.request("/guests/g1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version, changes }),
    });
    return { status: r.status, body: (await r.json()) as { guest?: Row; current?: Row; error?: string } };
  };
  const row = () => raw.prepare("SELECT status, seats, notes, version FROM guest WHERE id = 'g1'").get() as Row;
  const lines = () => (raw.prepare("SELECT count(*) AS n FROM activity WHERE guest_id = 'g1'").get() as { n: number }).n;
  return { patch, row, lines };
}
type Row = { status: string; seats: number; notes: string | null; version: number };

const change: fc.Arbitrary<GuestPatch> = fc.oneof(
  fc.record({ seats: fc.integer({ min: 1, max: 4 }) }),
  fc.record({ status: fc.constantFrom(...STATUSES) }),
  fc.record({ notes: fc.constantFrom("ملاحظة أولى", "ملاحظة ثانية") }),
);

const callerWritesWhatAfterReadingOrNot = fc.tuple(fc.constantFrom(0, 1), change, fc.boolean());

describe("every write carries a version check; a conflict shows both values and never drops one", () => {
  it("two callers on one guest: a write from the row shown lands; a write from an older row changes nothing, records nothing and answers with the current row, which the caller then sees beside its own value", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(callerWritesWhatAfterReadingOrNot, { minLength: 2, maxLength: 6 }), async (steps) => {
        const { patch, row, lines } = await app();
        const rowShownToCaller = [row(), row()];
        let landed = 0;
        for (const [who, c, readFirst] of steps) {
          if (readFirst) rowShownToCaller[who] = row();
          const before = row();
          const linesBefore = lines();
          const r = await patch(rowShownToCaller[who]!.version, c);
          if (rowShownToCaller[who]!.version === before.version) {
            expect(r.status).toBe(200);
            const changed = Object.entries(c).some(([k, v]) => before[k as keyof Row] !== v);
            expect(row()).toEqual(changed ? { ...before, ...c, version: before.version + 1 } : before);
            if (changed) landed++;
            rowShownToCaller[who] = row();
          } else {
            expect(r.status).toBe(409);
            expect(r.body.error).toBe("stale");
            expect(r.body.current).toMatchObject(before);
            expect(row()).toEqual(before);
            expect(lines()).toBe(linesBefore);
            rowShownToCaller[who] = row();
          }
        }
        expect(row().version).toBe(1 + landed);
      }),
      { numRuns: 20 },
    );
  });
});
