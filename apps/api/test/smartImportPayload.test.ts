import { afterEach, describe, expect, it, vi } from "vitest";
import * as s from "@protocol/db";
import type { Env } from "../src/env.ts";
import { cleanSample, cleanTidyRows, smartMap, smartTidy } from "../src/smartImport.ts";
import { fakeFetch, json } from "./fakeFetch.ts";
import { migratedDb } from "./standInD1.ts";

const T = 1_800_000_000_000;
const DIGITS = "0521230001";
const WRITTEN = ["052/123/0001", "052,123,0001", "052_123_0001", "052‑123‑0001", "052–123–0001", "052 123 0001", "٠٥٢ـ١٢٣ـ٠٠٠١"];
const env = { ANTHROPIC_API_KEY: "unit-test-only", BETTER_AUTH_URL: "https://guests.example.com" } as Env;
type Sent = { system: string; messages: { content: string }[]; output_config: unknown };

async function eventWhoseListsHoldNumbers() {
  const { db } = migratedDb();
  const own = { orgId: "o1", eventId: "e1" };
  await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) });
  await db.insert(s.branding).values({ orgId: "o1", nameAr: "جهة", primary: "#123456", secondary: "#654321", importAiEnabled: true });
  await db.insert(s.event).values({ id: "e1", orgId: "o1", nameAr: "حفل", createdAt: T, updatedAt: T });
  await db.insert(s.guestType).values(WRITTEN.map((n, i) => ({ ...own, id: `t${i}`, name: `وفد ${n}`, color: "#123456", sort: i })));
  await db.insert(s.eventSession).values(WRITTEN.map((n, i) => ({ ...own, id: `s${i}`, name: `جلسة ${n}`, sort: i })));
  const { f, calls } = fakeFetch(() => json(500, { type: "error", error: { type: "api_error", message: "down" } }));
  vi.stubGlobal("fetch", f);
  const sent = () => {
    expect(calls).toHaveLength(1);
    return calls[0]!.body as Sent;
  };
  return { who: { db, env, orgId: "o1", userId: "u1", eventId: "e1" }, sent };
}

const textsIn = (v: unknown): string[] =>
  typeof v === "string" ? [v] : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [k, ...textsIn(x)]) : [];
const ARABIC = "٠١٢٣٤٥٦٧٨٩";
const digitsOf = (text: string) => text.replace(/[٠-٩]/g, (d) => String(ARABIC.indexOf(d))).replace(/\D/g, "");

afterEach(() => vi.unstubAllGlobals());

describe("what really goes out to the model", () => {
  it("to match the columns: no number of nine digits, in the cells, the event's lists or the schema, however it is written", async () => {
    const f = await eventWhoseListsHoldNumbers();
    const rows = [
      { r: 1, cells: ["الاسم", "الجوال"] },
      { r: 2, cells: ["ضيف", ...WRITTEN] },
    ];
    await expect(smartMap(f.who, cleanSample({ rows })!)).rejects.toThrow();
    const { messages, output_config } = f.sent();
    const texts = [...textsIn(JSON.parse(messages[0]!.content)), ...textsIn(output_config)];
    expect(texts.filter((x) => x.includes("[phone]")).length).toBeGreaterThan(WRITTEN.length);
    expect(texts.filter((x) => digitsOf(x).includes(DIGITS))).toEqual([]);
  });

  it("to tidy the rows: the same, in the cells, the column names and the section title", async () => {
    const f = await eventWhoseListsHoldNumbers();
    const rows = WRITTEN.map((n, i) => ({ id: i + 1, section: `قسم ${n}`, cells: { الاسم: `ضيف ${n}`, [`عمود ${n}`]: n } }));
    await expect(smartTidy(f.who, cleanTidyRows({ rows })!, { columns: { الاسم: "name" } })).rejects.toThrow();
    const { messages, output_config } = f.sent();
    const texts = [...textsIn(JSON.parse(messages[0]!.content)), ...textsIn(output_config)];
    expect(texts.filter((x) => x.includes("[phone]")).length).toBeGreaterThan(WRITTEN.length * 2);
    expect(texts.filter((x) => digitsOf(x).includes(DIGITS))).toEqual([]);
  });

  it("five rows that may hold a guest at most, even when a browser hands over more", async () => {
    const f = await eventWhoseListsHoldNumbers();
    const names = Array.from({ length: 14 }, (_, i) => `ضيف رقم ${i + 1}`);
    const rows = [{ r: 5, cells: ["الاسم", "الجوال"] }, ...names.map((n, i) => ({ r: i + 6, cells: [n] }))];
    await expect(smartMap(f.who, cleanSample({ rows })!)).rejects.toThrow();
    const out = JSON.parse(f.sent().messages[0]!.content) as { rows: { r: number; cells: string[] }[] };
    expect(out.rows.map((r) => r.r)).toEqual([5, 6, 7, 8, 9, 10]);
    expect(names.filter((n) => JSON.stringify(out.rows).includes(`"${n}"`))).toHaveLength(5);
  });
});
