import { expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { sqlId } from "../src/writes.ts";
import { migratedDb } from "./standInD1.ts";

const idsOf = async (db: ReturnType<typeof migratedDb>["db"], n: number) =>
  (await db.all<{ id: string }>(sql`select ${sqlId} as id from json_each(${JSON.stringify(Array.from({ length: n }, (_, i) => i))})`)).map(
    (r) => r.id,
  );

it("makes 32 lowercase hex digits, unique, that sort after the ids of an earlier statement", async () => {
  const { db } = migratedDb();
  const first = await idsOf(db, 500);
  await new Promise((r) => setTimeout(r, 5));
  const second = await idsOf(db, 500);
  for (const id of [...first, ...second]) expect(id).toMatch(/^[0-9a-f]{32}$/);
  expect(new Set([...first, ...second]).size).toBe(1000);
  expect(second.every((b) => first.every((a) => b > a))).toBe(true);
});

it("starts with the time in milliseconds", async () => {
  const { db } = migratedDb();
  const before = Date.now();
  const [id] = await idsOf(db, 1);
  const after = Date.now();
  const ms = parseInt(id!.slice(0, 12), 16);
  expect(ms).toBeGreaterThanOrEqual(before - 2);
  expect(ms).toBeLessThanOrEqual(after + 2);
});
