import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { ALL_EVENTS, nameKey } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { migratedDb, type RawDb } from "./standInD1.ts";

const T = Date.now();
const KNOWN_PEOPLE = [
  { id: "p1", name: "سالم الروائي", phone: null, entity: null, position: null },
  { id: "p2", name: "نورة البرمجي", phone: "0520990002", entity: null, position: "مديرة" },
  { id: "p3", name: "فهد التقريبي", phone: null, entity: "هيئة تجريبية", position: null },
] as const;
const NEW_NAMES = ["ريم الشكلي", "خالد الشكلي", "منيرة السينمائي", "ماجد الأسطوري"] as const;

type SheetRow = { name: string; phone?: string; entity?: string; position?: string; email?: string };

const sheetRow: fc.Arbitrary<SheetRow> = fc
  .record({
    name: fc.constantFrom(...KNOWN_PEOPLE.map((p) => p.name), ...NEW_NAMES),
    phone: fc.option(fc.constantFrom("0520990002", "0520990011", "0520990012"), { nil: undefined }),
    entity: fc.option(fc.constantFrom("هيئة تجريبية", "جهة الورقة"), { nil: undefined }),
    position: fc.option(fc.constantFrom("مستشار", "وكيل"), { nil: undefined }),
    email: fc.option(fc.constantFrom("sheet@check.example", "other@check.example"), { nil: undefined }),
  })
  .map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)) as SheetRow);

const sheet = fc.uniqueArray(sheetRow, { minLength: 1, maxLength: 5, selector: (r) => r.name });

async function organisationWithADirectory() {
  const { raw, db } = migratedDb();
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'جهة', 'o1', ${T})`);
  raw.exec(`INSERT INTO event (id, org_id, name_ar, status, created_at, updated_at) VALUES ('e0', 'o1', 'حفل سابق', 'active', ${T}, ${T})`);
  raw.exec(`INSERT INTO event (id, org_id, name_ar, status, created_at, updated_at) VALUES ('e1', 'o1', 'حفل جديد', 'active', ${T}, ${T})`);
  for (const p of KNOWN_PEOPLE) {
    raw
      .prepare(
        "INSERT INTO person (id, org_id, name, name_key, phone, entity, position, version, created_at, updated_at) VALUES (?, 'o1', ?, ?, ?, ?, ?, 1, ?, ?)",
      )
      .run(p.id, p.name, nameKey(p.name), p.phone, p.entity, p.position, T, T);
    raw
      .prepare(
        "INSERT INTO guest (id, org_id, event_id, person_id, name, name_key, phone, version, created_at, updated_at) VALUES (?, 'o1', 'e0', ?, ?, ?, ?, 1, ?, ?)",
      )
      .run(`old-${p.id}`, p.id, p.name, nameKey(p.name), p.phone, T, T);
  }
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("db", db);
    c.set("orgId", "o1");
    c.set("role", "admin");
    c.set("scope", ALL_EVENTS);
    c.set("user", { id: "u1", name: "منسقة", email: "team@check.example" });
    await next();
  });
  mountMemberRoutes(app);
  const call = async (method: string, path: string, body: unknown) => {
    const r = await app.request(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, {});
    return { status: r.status, body: (await r.json()) as { jobId?: string; error?: string } };
  };
  return { raw, call };
}

const directory = (raw: RawDb) =>
  raw.prepare("SELECT id, name, phone, email, honorific, position, entity FROM person WHERE id IN ('p1', 'p2', 'p3') ORDER BY id").all();
const byId = (a: unknown, b: unknown) => ((a as { id: string }).id < (b as { id: string }).id ? -1 : 1);
const liveGuests = (raw: RawDb) =>
  raw.prepare("SELECT id, name, phone FROM guest WHERE event_id = 'e1' AND deleted_at IS NULL ORDER BY id").all();

describe("INV-6: an import's undo puts back what was there before the import", () => {
  it("the directory people a sheet matched and the event's live list read as before the import once it is undone, with a later import's rows kept", async () => {
    await fc.assert(
      fc.asyncProperty(sheet, fc.option(sheet, { nil: null }), async (first, second) => {
        const f = await organisationWithADirectory();
        const peopleBefore = directory(f.raw);
        const listBefore = liveGuests(f.raw);
        const imported = await f.call("POST", "/events/e1/import", { jobId: crypto.randomUUID(), fileName: "ورقة.xlsx", rows: first });
        expect(imported.status, JSON.stringify(imported.body)).toBe(201);
        let listAfterSecond: unknown[] | null = null;
        if (second) {
          const names = new Set(first.map((r) => r.name));
          const fresh = second.filter((r) => !names.has(r.name));
          if (fresh.length) {
            const again = await f.call("POST", "/events/e1/import", {
              jobId: crypto.randomUUID(),
              fileName: "ورقة ثانية.xlsx",
              rows: fresh,
            });
            expect(again.status, JSON.stringify(again.body)).toBe(201);
            listAfterSecond = liveGuests(f.raw).filter((g) => fresh.some((r) => r.name === (g as { name: string }).name));
          }
        }
        const undone = await f.call("POST", `/imports/${imported.body.jobId}/undo`, {});
        expect(undone.status).toBe(200);
        expect(liveGuests(f.raw)).toEqual([...listBefore, ...(listAfterSecond ?? [])].sort(byId));
        if (!listAfterSecond) expect(directory(f.raw)).toEqual(peopleBefore);
      }),
      { numRuns: 40 },
    );
  });
});
