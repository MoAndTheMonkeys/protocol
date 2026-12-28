import { describe, expect, it } from "vitest";
import {
  classifyRows,
  cleanNamedDetails,
  detailByLabel,
  detailTarget,
  draftNamedDetail,
  heldBy,
  mapRow,
  MAX_DETAIL_LABEL,
  MAX_DETAILS_PER_ORG,
  MAX_NAMED_DETAILS,
  nameKey,
  NAMED_DETAIL_SHOW,
  planNamedDetails,
  proposeMapping,
  proposeRow,
  readDetailRecord,
  readNamedLabel,
  cleanImportSummary,
  sharedTarget,
  type DetailDef,
} from "../src/index.ts";

const ctx = { types: [], sessions: [] };
const mapping = proposeMapping(["الاسم", "الجوال"]);
const rows = (list: [string, string][]) => list.map(([name, phone], i) => mapRow({ الاسم: name, الجوال: phone }, mapping, i + 2, ctx));

it("marks overlong names as invalid before comparing their shared prefix", () => {
  const limit = "A".repeat(200);
  const preview = classifyRows(
    rows([
      [`${limit} One`, ""],
      [`${limit} Two`, ""],
      [limit, ""],
    ]),
    [],
  );
  expect(preview.map((r) => [r.kind, r.problems])).toEqual([
    ["invalid", ["name_too_long"]],
    ["invalid", ["name_too_long"]],
    ["new", []],
  ]);
});

it("retains an overlong name when AI saw a shortened cell", () => {
  const shortened = "A".repeat(160);
  const full = `${shortened}${"B".repeat(42)}`;
  const cells = { الاسم: full };
  const base = mapRow(cells, mapping, 2, ctx);
  const review = proposeRow(
    base,
    {
      id: 2,
      unclear: false,
      noAnswer: false,
      reason: "",
      guards: [],
      people: [{ name: shortened, honorific: "", position: "", entity: "", category: "", session: "", seats: null, notes: "" }],
    },
    cells,
    mapping,
    ctx,
  );
  expect(review.proposed).toBeNull();
  expect(review.base.name).toBe(full);
});

describe("a duplicate says which cell matched", () => {
  it("names the earlier row and the shared name, phone or both", () => {
    const out = classifyRows(
      rows([
        ["سارة التجريبية", "0525230001"],
        ["ساره التجريبيه", "0525230002"],
        ["نوف الافتراضي", "0525230001"],
        ["سارة التجريبية", "0525230001"],
      ]),
      [],
    );
    expect(out.map((r) => r.kind)).toEqual(["new", "duplicate", "duplicate", "duplicate"]);
    expect(out.map((r) => r.dupes.map((d) => ("row" in d ? d.row : null)))).toEqual([[], [2], [2], [2]]);
    expect(out.map((r) => r.duplicateBy)).toEqual([[], ["name"], ["phone"], ["name", "phone"]]);
  });

  it("names the guest already in the list, preferring the one that shares both", () => {
    const existing = [
      { id: "g_name", nameKey: nameKey("فهد الروائي"), phone: "0525239999" },
      { id: "g_both", nameKey: nameKey("فهد الروائي"), phone: "0525230005" },
    ];
    const out = classifyRows(
      rows([
        ["فهد الروائي", "0525230005"],
        ["فهد الروائي", ""],
      ]),
      existing,
    );
    expect(out[0]).toMatchObject({
      kind: "duplicate",
      dupes: [{ by: ["name", "phone"], guestId: "g_both" }],
      duplicateBy: ["name", "phone"],
    });
    expect(out[1]).toMatchObject({ kind: "duplicate", dupes: [{ by: ["name"], guestId: "g_name" }], duplicateBy: ["name"] });
  });

  it("leaves new and invalid rows without a match", () => {
    const out = classifyRows(
      rows([
        ["", "0525230007"],
        ["ريم البرمجي", ""],
      ]),
      [],
    );
    expect(out.map((r) => [r.kind, r.duplicateBy])).toEqual([
      ["invalid", []],
      ["new", []],
    ]);
  });
});

const lib = (id: string, labelAr: string, extra: Partial<DetailDef> = {}): DetailDef => ({
  id,
  key: id,
  labelAr,
  labelEn: null,
  kind: "text",
  choices: [],
  required: false,
  show: { list: false, filter: false, import: true, report: false },
  sort: 0,
  archived: false,
  ...extra,
});

describe("a column lands in a guest detail the person names", () => {
  it("previews a plain-text detail shown in the list and the import", () => {
    const d = draftNamedDetail("new:1", "  رقم   المقعد ", 3);
    expect(d).toMatchObject({
      id: "new:1",
      labelAr: "رقم المقعد",
      labelEn: null,
      kind: "text",
      required: false,
      show: NAMED_DETAIL_SHOW,
      sort: 3,
    });
    expect(draftNamedDetail("new:2", "Seat number", 0).labelEn).toBe("Seat number");
    const c = mapRow({ الاسم: "سارة التجريبية", المقعد: "ب 12" }, { الاسم: "name", المقعد: detailTarget("new:1") }, 2, {
      ...ctx,
      details: [d],
    });
    expect(c.details).toEqual({ "new:1": "ب 12" });
  });

  it("finds a detail by either label and its spelling variants, never an archived one", () => {
    const defs = [lib("d1", "منطقة الجلوس", { labelEn: "Seating zone" }), lib("d2", "اللوحة", { archived: true })];
    expect(detailByLabel("منطقه  الجلوس", defs)?.id).toBe("d1");
    expect(detailByLabel("seating zone", defs)?.id).toBe("d1");
    expect(detailByLabel("اللوحة", defs)).toBeNull();
    expect(detailByLabel("  ", defs)).toBeNull();
  });

  it("reads the browser's list strictly", () => {
    expect(cleanNamedDetails(undefined)).toEqual({ ok: true, named: [] });
    expect(cleanNamedDetails([{ ref: "new:1", label: " رقم المقعد " }])).toEqual({
      ok: true,
      named: [{ ref: "new:1", label: "رقم المقعد" }],
    });
    expect(cleanNamedDetails([{ ref: "new:1", label: "" }])).toMatchObject({ ok: false });
    expect(
      cleanNamedDetails([
        { ref: "new:1", label: "أ" },
        { ref: "new:1", label: "ب" },
      ]),
    ).toEqual({ ok: false, error: "ref_invalid" });
    expect(cleanNamedDetails("x")).toMatchObject({ ok: false });
    expect(cleanNamedDetails(Array.from({ length: MAX_NAMED_DETAILS + 1 }, (_, i) => ({ ref: `new:${i}`, label: `حقل ${i}` })))).toEqual({
      ok: false,
      error: "too_many_named",
    });
  });

  it("reuses the library's detail of the same name and creates one per new name", () => {
    const library = [lib("d_zone", "منطقة الجلوس"), lib("detail", "تفصيل")];
    const res = planNamedDetails(
      [
        { ref: "new:1", label: "منطقه الجلوس" },
        { ref: "new:2", label: "رقم المقعد" },
        { ref: "new:3", label: "رقم  المقعد" },
        { ref: "new:4", label: "Car colour" },
      ],
      library,
    );
    if (!res.ok) throw new Error(res.error);
    expect(res.plan.target).toEqual({ "new:1": { id: "d_zone" }, "new:2": { create: 0 }, "new:3": { create: 0 }, "new:4": { create: 1 } });
    expect(res.plan.create).toEqual([
      { key: "detail_2", labelAr: "رقم المقعد", labelEn: null, kind: "text", choices: [], required: false, show: NAMED_DETAIL_SHOW },
      {
        key: "car_colour",
        labelAr: "Car colour",
        labelEn: "Car colour",
        kind: "text",
        choices: [],
        required: false,
        show: NAMED_DETAIL_SHOW,
      },
    ]);
  });

  it("refuses to pass the organisation's limit of details", () => {
    const full = Array.from({ length: MAX_DETAILS_PER_ORG }, (_, i) => lib(`d${i}`, `تفصيل ${i}`));
    expect(planNamedDetails([{ ref: "new:1", label: "رقم المقعد" }], full)).toEqual({ ok: false, error: "too_many_details" });
    expect(planNamedDetails([{ ref: "new:1", label: "تفصيل 3" }], full)).toMatchObject({
      ok: true,
      plan: { target: { "new:1": { id: "d3" } }, create: [] },
    });
  });
});

describe("a row matching two people names both", () => {
  it("lists the name of one guest and the phone of another, each with its reason", () => {
    const existing = [
      { id: "g_name", nameKey: nameKey("فهد الروائي"), phone: "0525239999" },
      { id: "g_phone", nameKey: nameKey("نوف المثالي"), phone: "0525230005" },
    ];
    const [r] = classifyRows(rows([["فهد الروائي", "0525230005"]]), existing);
    expect(r).toMatchObject({ kind: "duplicate", duplicateBy: ["name", "phone"] });
    expect(r!.dupes).toEqual([
      { by: ["name"], guestId: "g_name" },
      { by: ["phone"], guestId: "g_phone" },
    ]);
  });

  it("lists a guest for one field and an earlier row for the other", () => {
    const existing = [{ id: "g_name", nameKey: nameKey("فهد الروائي"), phone: null }];
    const out = classifyRows(
      rows([
        ["ريم البرمجي", "0525230007"],
        ["فهد الروائي", "0525230007"],
      ]),
      existing,
    );
    expect(out[1]!.duplicateBy).toEqual(["name", "phone"]);
    expect(out[1]!.dupes).toEqual([
      { by: ["name"], guestId: "g_name" },
      { by: ["phone"], row: 2 },
    ]);
  });
});

describe("a detail named like a fixed field", () => {
  const nameDetail = [lib("d_name", "Name", { labelEn: "Name" }), lib("d_car", "رقم اللوحة")];

  it("leaves an exact fixed header to its field, and a detail's exact label still beats a loose match", () => {
    const m = proposeMapping(["Name", "Phone", "رقم اللوحة", "اسم الضيف الكامل"], nameDetail);
    expect(m).toMatchObject({ Name: "name", Phone: "phone", "رقم اللوحة": detailTarget("d_car") });
  });

  it("refuses a fixed field's name, an empty name, a direction mark alone, a number, an object and a long name", () => {
    expect(readNamedLabel("الجوال")).toEqual({ ok: false, error: "label_fixed_field", field: "phone" });
    expect(readNamedLabel(" Phone ")).toMatchObject({ ok: false, error: "label_fixed_field" });
    expect(readNamedLabel("‏")).toEqual({ ok: false, error: "label_empty" });
    expect(readNamedLabel("   ")).toEqual({ ok: false, error: "label_empty" });
    expect(readNamedLabel(12)).toEqual({ ok: false, error: "label_not_text" });
    expect(readNamedLabel({ toString: () => "x" })).toEqual({ ok: false, error: "label_not_text" });
    expect(readNamedLabel("ب".repeat(MAX_DETAIL_LABEL + 1))).toEqual({ ok: false, error: "label_too_long" });
    expect(readNamedLabel("ب".repeat(MAX_DETAIL_LABEL))).toEqual({ ok: true, label: "ب".repeat(MAX_DETAIL_LABEL) });
    expect(readNamedLabel("‏رقم   المقعد‎ ")).toEqual({ ok: true, label: "رقم المقعد" });
  });

  it("refuses the same in the browser's list, saying why", () => {
    expect(cleanNamedDetails([{ ref: "new:1", label: 7 }])).toEqual({ ok: false, error: "label_not_text" });
    expect(cleanNamedDetails([{ ref: "new:1", label: "‎" }])).toEqual({ ok: false, error: "label_empty" });
    expect(cleanNamedDetails([{ ref: "new:1", label: "ب".repeat(81) }])).toEqual({ ok: false, error: "label_too_long" });
    expect(cleanNamedDetails([{ ref: "new:1", label: "الجوال" }])).toEqual({ ok: false, error: "label_fixed_field" });
  });
});

describe("a value that does not fit a detail's kind", () => {
  it("is left out of the guest and kept to show in the preview", () => {
    const date = lib("d_date", "تاريخ الوصول", { kind: "date" });
    const c = mapRow({ الاسم: "سارة التجريبية", الوصول: "بعد العيد" }, { الاسم: "name", الوصول: detailTarget("d_date") }, 2, {
      ...ctx,
      details: [date],
    });
    expect(c.details).toEqual({});
    expect(c.detailMisfits).toEqual({ d_date: "بعد العيد" });
    expect(c.changes).toContain("detail_invalid");
  });
});

describe("what an import switched on is the server's record", () => {
  it("keeps only the preview's counts and the AI line from the browser's summary", () => {
    const sent = {
      read: 3,
      new: 2,
      duplicate: 1,
      invalid: 0,
      changes: { phone_cleaned: 2, made_up: 9 },
      detailsOn: ["d_victim"],
      details: { on: ["d_victim"], used: ["d_victim"] },
      ai: { layout: "ai", tidied: 3, suggested: 1, accepted: 1, costUsd: 0.00123456, extra: "x" },
    };
    expect(cleanImportSummary(sent)).toEqual({
      read: 3,
      new: 2,
      duplicate: 1,
      invalid: 0,
      changes: { phone_cleaned: 2 },
      ai: { layout: "ai", tidied: 3, suggested: 1, accepted: 1, costUsd: 0.0012 },
    });
    expect(cleanImportSummary("x")).toEqual({ read: 0, new: 0, duplicate: 0, invalid: 0, changes: {} });
  });

  it("reads the record back, and nothing from an unreadable summary", () => {
    expect(readDetailRecord(JSON.stringify({ details: { on: ["d1"], used: ["d1", "d2", 3] } }))).toEqual({
      on: ["d1"],
      used: ["d1", "d2"],
    });
    expect(readDetailRecord("{")).toEqual({ on: [], used: [] });
    expect(readDetailRecord(JSON.stringify({ detailsOn: ["d1"], named: { on: ["d1"] } }))).toEqual({ on: [], used: [] });
  });
});

describe("a library detail the person picked goes by its id", () => {
  const twins = [
    lib("d_a", "المقعد", { labelEn: "Seat A" }),
    lib("d_b", "المقعد", { labelEn: "Seat B" }),
    lib("d_old", "قديم", { archived: true }),
  ];

  it("reads a picked detail by id and a draft by its new: ref and name", () => {
    expect(cleanNamedDetails([{ id: "d_b" }, { ref: "new:1", label: " لون السيارة " }])).toEqual({
      ok: true,
      named: [{ id: "d_b" }, { ref: "new:1", label: "لون السيارة" }],
    });
    expect(cleanNamedDetails([{ id: "d_b" }, { id: "d_b" }])).toEqual({ ok: false, error: "ref_invalid" });
    expect(cleanNamedDetails([{ ref: "d_b", label: "المقعد" }])).toEqual({ ok: false, error: "ref_invalid" });
  });

  it("lands a picked detail in itself, never in the first detail of the same name", () => {
    const res = planNamedDetails([{ id: "d_b" }], twins);
    expect(res).toEqual({ ok: true, plan: { target: { d_b: { id: "d_b" } }, create: [] } });
  });

  it("refuses an id outside the library or archived", () => {
    expect(planNamedDetails([{ id: "d_elsewhere" }], twins)).toEqual({ ok: false, error: "detail_unknown" });
    expect(planNamedDetails([{ id: "d_old" }], twins)).toEqual({ ok: false, error: "detail_unknown" });
  });
});

describe("a field takes one column", () => {
  const m = { الاسم: "name", "الاسم الثاني": "ignore", الجوال: "phone", المقعد: detailTarget("d1") } as const;

  it("names the other column holding a field or a detail, and none for ignore or the column itself", () => {
    expect(heldBy(m, "name", "الاسم الثاني")).toBe("الاسم");
    expect(heldBy(m, "name", "الاسم")).toBeUndefined();
    expect(heldBy(m, detailTarget("d1"), "الجوال")).toBe("المقعد");
    expect(heldBy(m, "ignore", "الجوال")).toBeUndefined();
    expect(heldBy(m, "email", "الجوال")).toBeUndefined();
  });
});

describe("two columns never land in one detail", () => {
  it("finds two new names that land in one detail, and a new name landing in a detail another column holds", () => {
    expect(sharedTarget(["new:2", "new:1"], { "new:1": "d_1", "new:2": "d_1" })).toEqual({ id: "d_1", refs: ["new:1", "new:2"] });
    expect(sharedTarget(["d_1", "new:1"], { "new:1": "d_1" })).toEqual({ id: "d_1", refs: ["d_1", "new:1"] });
  });

  it("lets each key land in its own detail, a picked detail named by its own id included", () => {
    expect(sharedTarget(["new:1", "new:2", "d_3", "d_3"], { "new:1": "d_1", "new:2": "d_2", d_3: "d_3" })).toBeNull();
  });
});
