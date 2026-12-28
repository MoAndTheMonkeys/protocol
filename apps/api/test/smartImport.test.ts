import { describe, expect, it } from "vitest";
import { leaksContact } from "@protocol/domain";
import { cleanColumns, cleanSample, cleanTidyRows, fakeModelAllowed, smartModel } from "../src/smartImport.ts";
import type { Env } from "../src/env.ts";

const ctx = {
  categories: ["الضيوف"],
  sessions: [],
  details: [{ id: "det_zone", labelAr: "منطقة الجلوس", labelEn: null, kind: "text", choices: [] }],
};

describe("the fake model answers only on a local Worker", () => {
  it("needs the flag and a loopback http address", () => {
    expect(fakeModelAllowed({ SMART_IMPORT_FAKE: "1", BETTER_AUTH_URL: "http://127.0.0.1:8861" })).toBe(true);
    expect(fakeModelAllowed({ SMART_IMPORT_FAKE: "1", BETTER_AUTH_URL: "http://localhost:8861/" })).toBe(true);
    expect(fakeModelAllowed({ SMART_IMPORT_FAKE: "1", BETTER_AUTH_URL: "https://guests.example.com" })).toBe(false);
    expect(fakeModelAllowed({ SMART_IMPORT_FAKE: "1", BETTER_AUTH_URL: "https://staging-guests.example.com" })).toBe(false);
    expect(fakeModelAllowed({ SMART_IMPORT_FAKE: "1", BETTER_AUTH_URL: "http://127.0.0.1.evil.example" })).toBe(false);
    expect(fakeModelAllowed({ SMART_IMPORT_FAKE: "0", BETTER_AUTH_URL: "http://127.0.0.1:8861" })).toBe(false);
    expect(fakeModelAllowed({ BETTER_AUTH_URL: "http://127.0.0.1:8861" })).toBe(false);
  });
  it("uses Opus 5.5 unless an offered model is named", () => {
    expect(smartModel({} as Env)).toBe("claude-opus-5-5");
    expect(smartModel({ SMART_IMPORT_MODEL: "claude-haiku-5-5" } as Env)).toBe("claude-haiku-5-5");
    expect(smartModel({ SMART_IMPORT_MODEL: "gpt-anything" } as Env)).toBe("claude-opus-5-5");
  });
});

describe("the map sample from the browser", () => {
  it("is masked again, padded to one width, and limited", () => {
    const s = cleanSample({
      rows: [
        { r: 1, cells: ["الاسم", "الجوال", "البريد"] },
        { r: 2, cells: ["فهد الافتراضي", "٠٥٢١٢٣٠٠٠١", "fahd@demo.example"] },
        { r: 3, cells: ["ناصر"] },
      ],
    })!;
    expect(s.width).toBe(3);
    expect(s.rows[2]!.cells).toEqual(["ناصر", "", ""]);
    expect(s.rows.flatMap((r) => r.cells).some(leaksContact)).toBe(false);
    expect(s.rows[1]!.cells).toEqual(["فهد الافتراضي", "[phone]", "[email]"]);
  });
  it("refuses too many rows, a bad row number or no rows", () => {
    expect(cleanSample({ rows: Array.from({ length: 16 }, (_, i) => ({ r: i + 1, cells: ["x"] })) })).toBeNull();
    expect(cleanSample({ rows: [{ r: 0, cells: ["x"] }] })).toBeNull();
    expect(cleanSample({ rows: [] })).toBeNull();
    expect(cleanSample(null)).toBeNull();
  });
});

describe("a tidy batch from the browser", () => {
  it("is masked again, at most 100 rows, ids unique", () => {
    const rows = cleanTidyRows({
      rows: [{ id: 5, section: "الضيوف", cells: { الاسم: "فهد الافتراضي 0521230001", الجوال: "0521230001 مكتب", "": "" } }],
    })!;
    expect(rows[0]!.cells).toEqual({ الاسم: "فهد الافتراضي [phone]", الجوال: "[phone] مكتب" });
    expect(cleanTidyRows({ rows: Array.from({ length: 101 }, (_, i) => ({ id: i + 1, cells: { a: "x" } })) })).toBeNull();
    expect(
      cleanTidyRows({
        rows: [
          { id: 1, cells: { a: "x" } },
          { id: 1, cells: { a: "y" } },
        ],
      }),
    ).toBeNull();
    expect(cleanTidyRows({ rows: [{ id: "x", cells: {} }] })).toBeNull();
  });
  it("keeps only known targets for headers that were sent", () => {
    const rows = cleanTidyRows({ rows: [{ id: 1, cells: { الاسم: "فهد", المنطقة: "المنصة" } }] })!;
    expect(cleanColumns({ columns: { الاسم: "name", المنطقة: "detail:det_zone", غيره: "name", x: "drop table" } }, rows, ctx)).toEqual({
      الاسم: "name",
      المنطقة: "detail:det_zone",
    });
  });
});
