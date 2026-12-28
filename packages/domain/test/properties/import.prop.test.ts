import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  applyLayout,
  classifyRows,
  cleanPatch,
  englishWordFor,
  GUEST_NAME_LIMIT,
  mapRow,
  nameKey,
  planCopy,
  planTables,
  proposeMapping,
  ruleHeaderRow,
  splitHonorific,
  tableName,
  zoneNameKey,
  type CopySourceRow,
} from "../../src/index.ts";
import { RUNS, arabicName, arabicWord, testMobile } from "./gen.ts";

const ctx = { types: [], sessions: [] };
const mapping = proposeMapping(["الاسم"]);
const preview = (names: string[]) =>
  classifyRows(
    names.map((name, i) => mapRow({ الاسم: name }, mapping, i + 2, ctx)),
    [],
  );

const overlongName = fc
  .tuple(fc.array(arabicName, { minLength: 1, maxLength: 3 }), fc.integer({ min: 0, max: 40 }))
  .map(([words, extra]) => {
    let s = words.join(" ");
    while (s.length <= GUEST_NAME_LIMIT + extra) s = `${s} ${words.join(" ")}`;
    return s;
  });

describe("the import saves what its preview showed, a long name is never cut into a duplicate", () => {
  it("two different overlong names sharing their first 200 characters are both invalid in the preview", () => {
    fc.assert(
      fc.property(overlongName, arabicName, arabicName, (base, a, b) => {
        fc.pre(a !== b);
        const rows = preview([`${base} ${a}`, `${base} ${b}`]);
        expect(rows.map((r) => [r.kind, r.problems.includes("name_too_long")])).toEqual([
          ["invalid", true],
          ["invalid", true],
        ]);
      }),
      RUNS,
    );
  });

  it("the save refuses an overlong name and keeps a name within the limit exactly as previewed, less a leading title the preview moves to the honorific", () => {
    fc.assert(
      fc.property(overlongName, arabicName, (long, short) => {
        expect(cleanPatch({ name: long }, { requireName: true, rejectLongName: true })).toEqual({ ok: false, error: "name_too_long" });
        const kept = cleanPatch({ name: short }, { requireName: true, rejectLongName: true });
        expect(kept.ok && kept.patch.name).toBe(short);
        const { honorific, name } = splitHonorific(short);
        expect(preview([short])[0]).toMatchObject({ name, honorific });
        expect(honorific ? short.endsWith(` ${name}`) : name === short).toBe(true);
      }),
      RUNS,
    );
  });
});

describe("the header row of a one-column sheet is never read as a guest", () => {
  const headers = ["الاسم", "الاسم الكامل", "Name", "Full Name"];
  const layout = (grid: string[][]) =>
    applyLayout(
      grid,
      { headerRow: ruleHeaderRow(grid), columns: {}, sectionRows: false },
      { columnName: (c) => `Column ${c}`, sectionHeader: "Section" },
    );

  it("a standard name header over a one-column list is the header, and every name under it is a row", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...headers),
        fc.array(arabicName, { minLength: 1, maxLength: 8 }),
        fc.nat({ max: 2 }),
        (header, names, blanks) => {
          const grid = [...Array.from({ length: blanks }, () => [""]), [header], ...names.map((n) => [n])];
          const laid = layout(grid);
          expect(laid.headers).toEqual([header]);
          expect(laid.rows.map((r) => r.cells[header])).toEqual(names);
        },
      ),
      RUNS,
    );
  });

  it("a one-column list with no header keeps its first name", () => {
    fc.assert(
      fc.property(fc.array(arabicName, { minLength: 1, maxLength: 8 }), (names) => {
        expect(ruleHeaderRow(names.map((n) => [n]))).toBe(0);
      }),
      RUNS,
    );
  });
});

describe("a copy never adds two guests under one name key", () => {
  const sourceWithRepeatedNames = fc
    .tuple(fc.uniqueArray(arabicName, { minLength: 1, maxLength: 4 }), fc.uniqueArray(testMobile, { minLength: 8, maxLength: 8 }))
    .chain(([names, phones]) =>
      fc.array(fc.nat({ max: names.length - 1 }), { minLength: 1, maxLength: 8 }).map((picks) =>
        picks.map((n, i): CopySourceRow => ({
          id: `g${i}`,
          personId: null,
          name: names[n]!,
          phone: phones[i]!,
          status: "confirmed",
          typeId: null,
          seats: 1,
          stars: 0,
        })),
      ),
    );

  it("each name key is added once, its repeats are duplicates, and every picked guest is counted once", () => {
    fc.assert(
      fc.property(sourceWithRepeatedNames, (rows) => {
        const { add, duplicates } = planCopy(rows, [], { who: "all" });
        const keys = add.map((g) => nameKey(g.name));
        expect(new Set(keys).size).toBe(keys.length);
        expect(new Set(keys)).toEqual(new Set(rows.map((g) => nameKey(g.name))));
        expect(add.length + duplicates.length).toBe(rows.length);
      }),
      RUNS,
    );
  });
});

describe("new tables pass over a number whose name a renamed table already has", () => {
  const indic = (n: number) => String(n).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]!);

  it("adding tables never makes a second table of one name, and makes as many as asked", () => {
    fc.assert(
      fc.property(arabicWord, fc.nat({ max: 5 }), fc.integer({ min: 1, max: 4 }), fc.nat({ max: 3 }), (word, k, count, ahead) => {
        const tablesWithOneRenamedAhead = [
          ...Array.from({ length: k }, (_, i) => ({ id: `t${i + 1}`, no: i + 1, name: tableName(word, i + 1), seats: 4 })),
          { id: "renamed", no: 500, name: `${word} ${indic(k + 1 + ahead)}`, seats: 4 },
        ];
        const plan = planTables({ word, count, seats: 4, firstNo: k + 1, numbered: false }, tablesWithOneRenamedAhead);
        expect(plan.ok).toBe(true);
        if (!plan.ok) return;
        expect(plan.tables).toHaveLength(count);
        const taken = new Set(tablesWithOneRenamedAhead.map((t) => zoneNameKey(t.name)));
        for (const t of plan.tables) expect(taken.has(zoneNameKey(t.name))).toBe(false);
        expect(new Set(plan.tables.map((t) => t.no)).size).toBe(count);
      }),
      RUNS,
    );
  });

  it("only the words we know have an English twin, an object's own names included", () => {
    for (const word of ["constructor", "toString", "__proto__", "hasOwnProperty"]) expect(englishWordFor(word)).toBeNull();
    expect(englishWordFor("طاولة")).toBe("Table");
  });
});
