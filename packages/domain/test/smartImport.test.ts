import { describe, expect, it } from "vitest";
import {
  applyLayout,
  checkMapAnswer,
  checkTidyAnswer,
  chooseRows,
  leaksContact,
  mapRow,
  mapSample,
  mapSchema,
  maskContacts,
  phonesIn,
  proposeRow,
  ruleHeaderRow,
  rulesUnsure,
  smartCostMicros,
  tidyColumns,
  tidyInput,
  tidySchema,
  tidyUserContent,
  mapUserContent,
  type SmartCtx,
  type TidyInputRow,
} from "../src/index.ts";

const ctx: SmartCtx = {
  categories: ["كبار الشخصيات", "الوفود", "الضيوف"],
  sessions: ["الحفل", "العشاء"],
  details: [{ id: "det_zone", labelAr: "منطقة الجلوس", labelEn: "Seating zone", kind: "choice", choices: ["المنصة", "الشرفة"] }],
};
const opts = { columnName: (i: number) => `عمود ${i}`, sectionHeader: "القسم" };
const H = "٠١٢٣٤٥٦٧٨٩";
const hindi = (s: string) => s.replace(/\d/g, (d) => H[Number(d)]!);

const messySheet = [
  ["قائمة تجريبية", "", "", "", "", ""],
  [],
  ["م", "بيانات المدعو", "", "التواصل", "", ""],
  ["م", "الاسم والمنصب", "الجهة", "الجوال", "البريد", "العدد"],
  ["كبار الشخصيات", "", "", "", "", ""],
  ["١", "معالي الدكتور فهد بن سالم الافتراضي - نائب الرئيس", "هيئة تجريبية", hindi("0521230001"), "fahd@demo.example", "٢"],
  ["٢", "سعادة الأستاذ ناصر التوضيحي وسعادة الأستاذ سلطان التخيلي", "", "0521230002 / 0521230003", "", "٢"],
  [],
  ["الوفود", "", "", "", "", ""],
  ["٣", "وفد شركة النموذج", "شركة النموذج", "0521230004 مكتب", "", "٥"],
  ["٤", "أ. منيرة بنت علي الكرتوني", "بنك تجريبي", "+966 52 123 0005", "منيرة@مثال.إختبار", ""],
  ["م", "الاسم والمنصب", "الجهة", "الجوال", "البريد", "العدد"],
  ["٥", "عادل بن حمد الوهمي", "", "0521230006", "", "١"],
];
const layout = {
  headerRow: 4,
  sectionRows: true,
  columns: { 0: "ignore", 1: "name", 2: "entity", 3: "phone", 4: "email", 5: "seats" } as const,
  alsoHolds: { 1: ["honorific", "position", "second_person"] },
};

describe("masking: no phone or email ever leaves", () => {
  it("hides phones in any digits and spacing, and emails in any script", () => {
    for (const p of [
      "0521230001",
      hindi("0521230001"),
      "۰۵۲۱۲۳۰۰۰۱",
      "+966 52 123 0001",
      "00966521230001",
      "052-123-0001",
      "(052) 123 0001",
      "52 123 0001",
    ]) {
      const m = maskContacts(`رقمه ${p} مكتب`);
      expect(m).toMatch(/^رقمه \(?\[phone\] مكتب$/);
      expect(m).not.toMatch(/\d/);
    }
    expect(maskContacts("fahd@demo.example و منيرة@مثال.إختبار")).toBe("[email] و [email]");
    expect(maskContacts("05‏2123‎0001")).toBe("[phone]");
  });
  it.each([
    "/",
    ",",
    "_",
    "\u2011",
    "\u2013",
    "\u2014",
    "\u2212",
    "\u00A0",
    "\u202F",
    "\u060C",
    "\u0640",
    ".",
    " - ",
    "*",
    "\u00B7",
    ":",
    "|",
    "\u00AD",
    "'",
  ])("hides a number of nine digits written with %j between them", (mark) => {
    for (const number of [["052", "123", "0001"], [..."521230001"], ["٠٥٢", "١٢٣", "٠٠٠١"], ["０５２", "１２３", "０００１"]]) {
      const written = `رقمه ${number.join(mark)} مكتب`;
      expect(leaksContact(written)).toBe(true);
      expect(maskContacts(written)).toBe("رقمه [phone] مكتب");
      expect(leaksContact(maskContacts(written))).toBe(false);
    }
  });
  it("two phones in one cell are hidden together, and the app still reads both", () => {
    expect(maskContacts("0521230002 / 0521230003")).toBe("[phone]");
    expect(phonesIn("0521230002 / 0521230003")).toEqual(["0521230002", "0521230003"]);
  });
  it("keeps short numbers and year ranges as written", () => {
    expect(maskContacts("العدد 12، دورة 2025-2026")).toBe("العدد 12، دورة 2025-2026");
  });
  it("leaksContact finds what masking would hide", () => {
    expect(leaksContact("0521230001")).toBe(true);
    expect(leaksContact(hindi("052 123 0001"))).toBe(true);
    expect(leaksContact("a@mail.example")).toBe(true);
    expect(leaksContact("[phone] مكتب")).toBe(false);
    expect(leaksContact("وفد من 5 أشخاص")).toBe(false);
  });
  it("the map sample and every tidy batch carry no phone or email", () => {
    const sample = mapSample(messySheet);
    expect(sample.rows.flatMap((r) => r.cells).some(leaksContact)).toBe(false);
    expect(mapUserContent(sample, ctx)).not.toMatch(/0521230001|demo\.example|٠٥٢١/);
    const laid = applyLayout(messySheet, layout, opts);
    const sent = tidyInput(laid.rows, laid.mapping, [laid.headers[1]!]);
    expect(sent.flatMap((r) => Object.values(r.cells)).some(leaksContact)).toBe(false);
    const body = tidyUserContent(sent, ctx, tidyColumns(sent, laid.mapping));
    expect(body).not.toMatch(/\d{9}|@/);
    expect(body).toContain("[phone] مكتب");
  });
  it("a tidy batch sends only the columns the model needs: no email, status or stars", () => {
    const laid = applyLayout(messySheet, layout, opts);
    const sent = tidyInput(laid.rows, laid.mapping);
    for (const r of sent) expect(Object.keys(r.cells)).not.toContain("البريد");
  });
});

describe("the names of the event's own lists", () => {
  const withContacts: SmartCtx = {
    categories: ["الضيوف", "وفد 0521230007", "وفد 0521230008", "الفئة ١"],
    sessions: ["الحفل", "العشاء hall@demo.example"],
    details: [
      { id: "det_host", labelAr: "المضيف 0521230009", labelEn: "Host 0521230009", kind: "choice", choices: ["فهد 0521230010", "سلمى"] },
    ],
  };
  const sent: TidyInputRow[] = [{ id: 1, cells: { الاسم: "ناصر التوضيحي", الفئة: "الفئة 1" } }];
  const answer = (category: string, session: string) => ({
    rows: [
      {
        id: 1,
        unclear: false,
        reason: "",
        people: [{ honorific: "", name: "ناصر التوضيحي", position: "", entity: "", category, session, seats: 0, notes: "" }],
      },
    ],
  });
  it("go out with no number or email in them", () => {
    const out = [
      mapUserContent(mapSample(messySheet), withContacts),
      JSON.stringify(mapSchema(withContacts)),
      tidyUserContent(sent, withContacts),
      JSON.stringify(tidySchema(withContacts)),
    ];
    for (const text of out) expect(leaksContact(text)).toBe(false);
    expect(out[0]).toContain("فهد [phone]");
  });
  it("come back as the event wrote them, and two that look the same when hidden are left empty", () => {
    const person = (category: string, session: string) => checkTidyAnswer(answer(category, session), sent, withContacts)[0]!.people[0]!;
    expect(person("الفئة 1", "العشاء [email]")).toMatchObject({ category: "الفئة ١", session: "العشاء hall@demo.example" });
    expect(person("وفد [phone]", "الحفل")).toMatchObject({ category: "", session: "الحفل" });
  });
});

describe("the map sample", () => {
  const guest = (i: number) => [`${i}`, `ضيف ${i} التوضيحي`, "هيئة تجريبية", `052123000${i}`];
  const nameOnly = (i: number) => ["", `ضيفة ${i} النموذجية`];
  const guests = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => guest(from + i));
  const HEADER = ["م", "الاسم", "الجهة", "الجوال"];
  const rowsWithAGuest = (grid: unknown[][]) => mapSample(grid).rows.filter((r) => r.cells.some((c) => c && !HEADER.includes(c))).length;

  it.each<[string, unknown[][]]>([
    ["with a header", [HEADER, ...guests(1, 9)]],
    [
      "with rows of a name alone among the others",
      [HEADER, guest(1), nameOnly(2), guest(3), nameOnly(4), guest(5), nameOnly(6), ...guests(7, 9)],
    ],
    ["with guests above a late header", [nameOnly(1), nameOnly(2), nameOnly(3), nameOnly(4), HEADER, ...guests(5, 9)]],
    ["with no header, where a guest's words read like column names", [["1", "ضيف 1 التوضيحي", "الوظيفة", "الجهة"], ...guests(2, 9)]],
    ["with no header and nothing that reads like one", guests(1, 9)],
    ["that opens with short rows", [["ضيف أول", "0521230001"], ["ضيف ثان", "0521230002"], ...guests(3, 9)]],
  ])("holds five rows that may be a guest at most, of a sheet %s", (_, grid) => {
    expect(rowsWithAGuest(grid)).toBeLessThanOrEqual(5);
    expect(rowsWithAGuest(grid)).toBeGreaterThan(2);
  });
  it("sends a header that stands above wider rows", () => {
    expect(
      mapSample([
        ["الاسم", "الجوال"],
        ["ضيف 1", "0521230001", "ملاحظة"],
        ["ضيف 2", "0521230002", "ملاحظة"],
      ]).rows[0]!.r,
    ).toBe(1);
  });
  it("starts at the header, keeps a section title and two guests, and names the sheet's own rows", () => {
    const sample = mapSample(messySheet);
    expect(sample.rows.map((r) => r.r)).toEqual([3, 4, 5, 6, 7]);
    expect(sample.width).toBe(6);
  });
});

describe("checking the map answer", () => {
  const sample = mapSample(messySheet);
  it("keeps known targets on real columns, each field once", () => {
    const l = checkMapAnswer(
      {
        headerRow: 4,
        sectionRows: true,
        confidence: "high",
        columns: [
          { col: 1, target: "name", alsoHolds: ["honorific", "position", "made_up"] },
          { col: 2, target: "entity", alsoHolds: [] },
          { col: 3, target: "entity", alsoHolds: [] },
          { col: 9, target: "notes", alsoHolds: [] },
          { col: 5, target: "detail:det_zone", alsoHolds: [] },
          { col: 0, target: "password", alsoHolds: [] },
        ],
      },
      sample,
      ctx,
    );
    expect(l).not.toBeNull();
    expect(l!.columns).toEqual({ 1: "name", 2: "entity", 5: "detail:det_zone" });
    expect(l!.alsoHolds[1]).toEqual(["honorific", "position"]);
    expect(l!.sectionRows).toBe(true);
  });
  it("refuses an answer without a name column, or with a header row that was not sent", () => {
    expect(
      checkMapAnswer(
        { headerRow: 4, sectionRows: false, confidence: "high", columns: [{ col: 2, target: "entity", alsoHolds: [] }] },
        sample,
        ctx,
      ),
    ).toBeNull();
    expect(
      checkMapAnswer(
        { headerRow: 400, sectionRows: false, confidence: "high", columns: [{ col: 1, target: "name", alsoHolds: [] }] },
        sample,
        ctx,
      ),
    ).toBeNull();
    expect(checkMapAnswer("not json", sample, ctx)).toBeNull();
  });
  it("its schema offers only the event's own targets", () => {
    const s = JSON.stringify(mapSchema(ctx));
    expect(s).toContain("detail:det_zone");
    expect(s).toContain('"additionalProperties":false');
  });
});

describe("laying the sheet out", () => {
  it("skips title, blank and repeated header rows and turns section rows into the category", () => {
    const laid = applyLayout(messySheet, layout, opts);
    expect(laid.rows.map((r) => r.row)).toEqual([6, 7, 10, 11, 13]);
    expect(laid.mapping["القسم"]).toBe("type");
    expect(laid.rows.map((r) => r.cells["القسم"])).toEqual(["كبار الشخصيات", "كبار الشخصيات", "الوفود", "الوفود", "الوفود"]);
  });
  it("the rules read the first row with two filled cells as the header, and say when they are unsure", () => {
    expect(ruleHeaderRow(messySheet)).toBe(3);
    const laid = applyLayout(messySheet, layout, opts);
    expect(rulesUnsure(laid)).toContain("combined_cells");
    expect(rulesUnsure({ ...laid, mapping: { ...laid.mapping, "الاسم والمنصب": "ignore" } })).toContain("no_name_column");
    expect(rulesUnsure(laid, { requiredDetailIds: ["det_zone"] })).toContain("required_detail");
  });
});

const sent: TidyInputRow[] = [
  {
    id: 6,
    section: "كبار الشخصيات",
    cells: { "الاسم والمنصب": "معالي الدكتور فهد بن سالم الافتراضي - نائب الرئيس", الجهة: "هيئة تجريبية", الجوال: "[phone]", العدد: "2" },
  },
  {
    id: 7,
    section: "كبار الشخصيات",
    cells: { "الاسم والمنصب": "سعادة الأستاذ ناصر التوضيحي وسعادة الأستاذ سلطان التخيلي", الجوال: "[phone] / [phone]", العدد: "2" },
  },
  { id: 10, section: "الوفود", cells: { "الاسم والمنصب": "وفد شركة النموذج", الجهة: "شركة النموذج", الجوال: "[phone] مكتب", العدد: "5" } },
];
const person = (o: Record<string, unknown>) => ({
  honorific: "",
  name: "",
  position: "",
  entity: "",
  category: "",
  session: "",
  seats: 0,
  notes: "",
  ...o,
});

describe("checking the tidy answer", () => {
  it("gives every sent row exactly one result, in order: a missing row keeps the rules' read", () => {
    const out = checkTidyAnswer(
      {
        rows: [
          {
            id: 7,
            people: [
              person({ honorific: "سعادة الأستاذ", name: "ناصر التوضيحي" }),
              person({ honorific: "سعادة الأستاذ", name: "سلطان التخيلي" }),
            ],
            unclear: false,
            reason: "two_people",
          },
          { id: 7, people: [person({ name: "ناصر التوضيحي" })], unclear: false, reason: "" },
          { id: 99, people: [person({ name: "شخص آخر" })], unclear: false, reason: "" },
        ],
      },
      sent,
      ctx,
    );
    expect(out.map((r) => r.id)).toEqual([6, 7, 10]);
    expect(out[0]!.noAnswer).toBe(true);
    expect(out[1]!.people).toHaveLength(2);
    expect(out[2]!.noAnswer).toBe(true);
  });
  it("refuses a name the row does not hold, and clears an invented position or note", () => {
    const [r] = checkTidyAnswer(
      {
        rows: [
          {
            id: 6,
            people: [
              person({
                honorific: "معالي الدكتور",
                name: "فهد بن سالم الافتراضي",
                position: "وزير الخارجية",
                notes: "يحب القهوة",
                category: "كبار الشخصيات",
              }),
            ],
            unclear: false,
            reason: "",
          },
        ],
      },
      sent.slice(0, 1),
      ctx,
    );
    expect(r!.people[0]!.name).toBe("فهد بن سالم الافتراضي");
    expect(r!.people[0]!.position).toBe("");
    expect(r!.people[0]!.notes).toBe("");
    expect(r!.guards).toEqual(expect.arrayContaining(["invented_position", "invented_notes"]));
    expect(r!.unclear).toBe(true);
    const [bad] = checkTidyAnswer(
      { rows: [{ id: 6, people: [person({ name: "خالد المختلق" })], unclear: false, reason: "" }] },
      sent.slice(0, 1),
      ctx,
    );
    expect(bad!.noAnswer).toBe(true);
    expect(bad!.guards).toContain("invented_name");
  });
  it("accepts a short title written in full, but not a title the row does not support", () => {
    const rows: TidyInputRow[] = [{ id: 1, cells: { الاسم: "د. ريم بنت سعد التدريبي" } }];
    const [ok] = checkTidyAnswer(
      { rows: [{ id: 1, people: [person({ honorific: "الدكتورة", name: "ريم بنت سعد التدريبي" })], unclear: false, reason: "" }] },
      rows,
      ctx,
    );
    expect(ok!.people[0]!.honorific).toBe("الدكتورة");
    expect(ok!.guards).toEqual([]);
  });
  it("takes only the event's categories and sessions, and seats from 1 to 500", () => {
    const [r] = checkTidyAnswer(
      {
        rows: [
          {
            id: 6,
            people: [person({ name: "فهد بن سالم الافتراضي", category: "الوزراء", session: "الغداء", seats: 900 })],
            unclear: false,
            reason: "",
          },
        ],
      },
      sent.slice(0, 1),
      ctx,
    );
    expect(r!.people[0]!.category).toBe("");
    expect(r!.people[0]!.session).toBe("");
    expect(r!.people[0]!.seats).toBeNull();
  });
  it("never takes a phone or email from the model", () => {
    const [r] = checkTidyAnswer(
      {
        rows: [
          { id: 10, people: [person({ name: "وفد شركة النموذج", notes: "مكتب 0529999999 x@mail.example" })], unclear: false, reason: "" },
        ],
      },
      sent.slice(2),
      ctx,
    );
    expect(r!.people[0]!.notes).not.toMatch(/\d{9}|@/);
    expect(r!.guards).toContain("contact_removed");
  });
  it("refuses more than two people in a row", () => {
    const [r] = checkTidyAnswer(
      {
        rows: [
          {
            id: 7,
            people: [person({ name: "ناصر التوضيحي" }), person({ name: "سلطان التخيلي" }), person({ name: "ناصر" })],
            unclear: false,
            reason: "",
          },
        ],
      },
      sent.slice(1, 2),
      ctx,
    );
    expect(r!.noAnswer).toBe(true);
    expect(r!.guards).toContain("too_many_people");
  });
  it("its schema lists only the event's categories and sessions", () => {
    const s = JSON.stringify(tidySchema(ctx));
    for (const c of [...ctx.categories, ...ctx.sessions]) expect(s).toContain(c);
  });
});

describe("from the answer to import rows", () => {
  const laid = applyLayout(messySheet, layout, opts);
  const types = ctx.categories.map((name, i) => ({ id: `t${i}`, name }));
  const sessions = ctx.sessions.map((name, i) => ({ id: `s${i}`, name }));
  const base = (row: number) => {
    const r = laid.rows.find((x) => x.row === row)!;
    return { cells: r.cells, base: mapRow(r.cells, laid.mapping, row, { types, sessions }) };
  };
  it("reads every phone in a cell, in any digits", () => {
    expect(phonesIn("0521230002 / 0521230003")).toEqual(["0521230002", "0521230003"]);
    expect(phonesIn(hindi("0521230001"))).toEqual(["0521230001"]);
    expect(phonesIn("+966 52 123 0005")).toEqual(["0521230005"]);
  });
  it("a pair gets one phone each when the row has two, from the row itself", () => {
    const { cells, base: b } = base(7);
    const [tidy] = checkTidyAnswer(
      {
        rows: [
          {
            id: 7,
            people: [
              person({ honorific: "سعادة الأستاذ", name: "ناصر التوضيحي", category: "كبار الشخصيات" }),
              person({ honorific: "سعادة الأستاذ", name: "سلطان التخيلي", category: "كبار الشخصيات" }),
            ],
            unclear: false,
            reason: "two_people",
          },
        ],
      },
      sent.slice(1, 2),
      ctx,
    );
    const r = proposeRow(b, tidy, cells, laid.mapping, { types, sessions });
    expect(r.proposed!.map((p) => [p.name, p.phone, p.typeId, p.seats])).toEqual([
      ["ناصر التوضيحي", "0521230002", "t0", 1],
      ["سلطان التخيلي", "0521230003", "t0", 1],
    ]);
    expect(r.changes).toContain("split");
  });
  it("the model never removes a row the rules read as a person; it can only flag it", () => {
    const { cells, base: b } = base(10);
    const [tidy] = checkTidyAnswer({ rows: [{ id: 10, people: [], unclear: true, reason: "no_name" }] }, sent.slice(2), ctx);
    const r = proposeRow(b, tidy, cells, laid.mapping, { types, sessions });
    expect(r.proposed).toBeNull();
    expect(r.unclear).toBe(true);
    expect(chooseRows([r], () => true)).toEqual([b]);
  });
  it("a woman's title is made feminine by rule, and a value the rules read from its own column is kept", () => {
    const { cells, base: b } = base(11);
    const rows: TidyInputRow[] = [
      { id: 11, section: "الوفود", cells: { "الاسم والمنصب": "أ. منيرة بنت علي الكرتوني", الجهة: "بنك تجريبي", الجوال: "[phone]" } },
    ];
    const [tidy] = checkTidyAnswer(
      {
        rows: [
          {
            id: 11,
            people: [person({ honorific: "الأستاذ", name: "منيرة بنت علي الكرتوني", category: "الوفود" })],
            unclear: false,
            reason: "",
          },
        ],
      },
      rows,
      ctx,
    );
    const r = proposeRow(b, tidy, cells, laid.mapping, { types, sessions });
    expect(r.proposed![0]!.honorific).toBe("الأستاذة");
    expect(r.proposed![0]!.entity).toBe("بنك تجريبي");
    expect(r.proposed![0]!.phone).toBe("0521230005");
    expect(r.proposed![0]!.email).toBe("منيرة@مثال.إختبار");
  });
  it("a rejected suggestion keeps the rules' read; an accepted one replaces it", () => {
    const { cells, base: b } = base(6);
    const [tidy] = checkTidyAnswer(
      {
        rows: [
          {
            id: 6,
            people: [
              person({ honorific: "معالي الدكتور", name: "فهد بن سالم الافتراضي", position: "نائب الرئيس", category: "كبار الشخصيات" }),
            ],
            unclear: false,
            reason: "",
          },
        ],
      },
      sent.slice(0, 1),
      ctx,
    );
    const r = proposeRow(b, tidy, cells, laid.mapping, { types, sessions });
    expect(r.changes).toEqual(expect.arrayContaining(["name", "position"]));
    expect(chooseRows([r], () => false)[0]!.name).toBe(b.name);
    expect(chooseRows([r], () => true)[0]!.name).toBe("فهد بن سالم الافتراضي");
    expect(chooseRows([r], () => true)[0]!.phone).toBe("0521230001");
  });
});

describe("cost", () => {
  it("is counted in millionths of a dollar at each model's list price", () => {
    expect(smartCostMicros("claude-opus-5-5", 1_000_000, 0)).toBe(4_000_000);
    expect(smartCostMicros("claude-opus-5-5", 0, 1_000_000)).toBe(20_000_000);
    expect(smartCostMicros("claude-haiku-5-5", 1_000_000, 1_000_000)).toBe(600_000);
  });
});
