import { expect, it, vi } from "vitest";
import { applyLayout, proposeMapping, ruleHeaderRow } from "@protocol/domain";
import { isTable, pastedSheet, readWorkbook } from "../src/lib/guestImport.ts";
import { columnsToAsk } from "../src/pages/import/sheet.ts";
import { readSheets } from "../src/lib/sender.ts";

vi.mock("../src/lib/api.ts", () => ({ api: vi.fn() }));

const arabicCsv = 'الاسم الكامل,الجوال\r\n"ضيف، تجريبي",0520000001\r\n\r\nضيف تجريبي,0520000002';
const windows1256 = Buffer.from(
  "c7e1c7d3e320c7e1dfc7e3e12cc7e1cce6c7e10d0a22d6eddda120caccd1edc8ed222c303532303030303030310d0a0d0ad6eddd20caccd1edc8ed2c30353230303030303032",
  "hex",
);

const encodings = [
  ["UTF-8 without a mark", Buffer.from(arabicCsv)],
  ["UTF-8 with a mark", Buffer.from(`\uFEFF${arabicCsv}`)],
  ["UTF-16LE with a mark", Buffer.from(`\uFEFF${arabicCsv}`, "utf16le")],
  ["UTF-16BE with a mark", Buffer.from(`\uFEFF${arabicCsv}`, "utf16le").swap16()],
  ["Windows-1256", windows1256],
] satisfies [string, Buffer][];

it.each(encodings)("reads Arabic guest CSV headers and rows in %s", async (_encoding, bytes) => {
  const [sheet] = await readWorkbook(new File([Uint8Array.from(bytes)], "fixture.CSV"));
  expect(sheet?.grid).toEqual([
    ["الاسم الكامل", "الجوال"],
    ["ضيف، تجريبي", "0520000001"],
    ["", ""],
    ["ضيف تجريبي", "0520000002"],
  ]);
});

it.each(encodings)("reads Arabic sender CSV headers and rows in %s", async (_encoding, bytes) => {
  const [sheet] = await readSheets(new File([Uint8Array.from(bytes)], "fixture.CSV"), String);
  expect(sheet?.headers).toEqual(["الاسم الكامل", "الجوال"]);
  expect(sheet?.rows).toEqual([
    { "الاسم الكامل": "ضيف، تجريبي", الجوال: "0520000001" },
    { "الاسم الكامل": "ضيف تجريبي", الجوال: "0520000002" },
  ]);
});

it("keeps the Western single-byte fallback for accented Latin names", async () => {
  const singleByte = new File([Buffer.from("Name,Notes\nÉlodie,Café", "latin1")], "single-byte.csv");
  expect((await readWorkbook(singleByte))[0]?.grid).toEqual([
    ["Name", "Notes"],
    ["Élodie", "Café"],
  ]);
  expect((await readSheets(singleByte, String))[0]?.rows).toEqual([{ Name: "Élodie", Notes: "Café" }]);
});

it("keeps a Western name whose accented letters look Arabic under Windows-1256", async () => {
  const western = new File([Buffer.from("Name,City\nMARIA CANÇÃO,SÃO PAULO\nJOÃO,Café", "latin1")], "western.csv");
  expect((await readWorkbook(western))[0]?.grid).toEqual([
    ["Name", "City"],
    ["MARIA CANÇÃO", "SÃO PAULO"],
    ["JOÃO", "Café"],
  ]);
  expect((await readSheets(western, String))[0]?.rows).toEqual([
    { Name: "MARIA CANÇÃO", City: "SÃO PAULO" },
    { Name: "JOÃO", City: "Café" },
  ]);
});

it.each(["Maria da CANÇÃO", "João INVENÇÃO", "CRÉÉ"])("keeps the Western file %s", async (name) => {
  const western = new File(
    [
      Buffer.from(
        `Name,City
${name},Lisboa
Ana,Porto`,
        "latin1",
      ),
    ],
    "western.csv",
  );
  expect((await readSheets(western, String))[0]?.rows).toEqual([
    { Name: name, City: "Lisboa" },
    { Name: "Ana", City: "Porto" },
  ]);
});

it.each(["الاسم الكامل", "Full Name"])("keeps a standard one-column header out of the rows: %s", async (header) => {
  const csv = `\n${header}\nFixture A\n${header}\nFixture B`;
  const [sheet] = await readWorkbook(new File([csv], "one-column.csv"));
  const grid = sheet?.grid ?? [];
  const layout = applyLayout(
    grid,
    { headerRow: ruleHeaderRow(grid), columns: {}, sectionRows: false },
    {
      columnName: (column) => `Column ${column}`,
      sectionHeader: "Section",
    },
  );
  expect(proposeMapping(layout.headers)).toEqual({ [header]: "name" });
  expect(layout.rows).toMatchObject([
    { row: 3, cells: { [header]: "Fixture A" } },
    { row: 5, cells: { [header]: "Fixture B" } },
  ]);
});

it("keeps the first guest when a one-column CSV has no header", () => {
  expect(ruleHeaderRow([["Fixture A"], ["Fixture B"]])).toBe(0);
});

it("reads rows pasted from Excel through the same reader as a file, commas and leading zeros kept", async () => {
  const [sheet] = await readWorkbook(pastedSheet('الاسم\tالجهة\tالجوال\nضيف تجريبي\t"وزارة، تجريبية"\t0520000001\n', "pasted"));
  expect(sheet?.grid).toEqual([
    ["الاسم", "الجهة", "الجوال"],
    ["ضيف تجريبي", "وزارة، تجريبية", "0520000001"],
  ]);
});

it.each([
  ["cells side by side", "الاسم\tالجوال", true],
  ["one column of names", "الاسم\nضيف تجريبي", true],
  ["a stray word", "ضيف تجريبي\n", false],
  ["nothing", "", false],
])("a paste of %s is taken as a table: %s", (_what, text, table) => {
  expect(isTable(text)).toBe(table);
});

it("asks only about columns it does not know, and never about running numbers or empty columns", () => {
  const grid = [
    ["م", "الاسم", "رقم المقعد", "فارغ"],
    ["1", "ضيف تجريبي", "أ 1", ""],
    ["2", "ضيف تجريبي آخر", "أ 2", ""],
  ];
  const columns = { 0: "ignore", 1: "name", 2: "ignore", 3: "ignore" } as const;
  const laid = applyLayout(grid, { headerRow: 1, columns, sectionRows: false }, { columnName: String, sectionHeader: "" });
  expect(columnsToAsk(laid)).toEqual(["رقم المقعد"]);
});
