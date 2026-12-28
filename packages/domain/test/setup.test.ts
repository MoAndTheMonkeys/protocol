import { describe, expect, it } from "vitest";
import {
  applySetupChange,
  can,
  checklistOpen,
  cleanCategory,
  cleanChoices,
  cleanDetailDef,
  cleanDetailPatch,
  cleanKind,
  cleanPatch,
  cleanStatusWords,
  detailBreakdown,
  detailTarget,
  DETAIL_CATALOGUE,
  editableFields,
  EMPTY_SETUP,
  EVENT_KINDS,
  fitsKind,
  mapRow,
  mergeDetails,
  nextColor,
  parseDate,
  parseDetailValue,
  parseStatus,
  proposeMapping,
  proposeSetup,
  readDetails,
  readSetup,
  sameName,
  setupProgress,
  starterKinds,
  statusWord,
  uniqueKey,
  wizardDue,
  CATEGORY_COLORS,
  type DetailDef,
  type ReportGuest,
  type Status,
} from "../src/index.ts";

const def = (p: Partial<DetailDef> & Pick<DetailDef, "id" | "kind">): DetailDef => ({
  key: p.id,
  labelAr: "تفصيل",
  labelEn: null,
  choices: [],
  required: false,
  sort: 0,
  archived: false,
  show: { list: false, filter: false, import: true, report: false },
  ...p,
});

const side = def({
  id: "d_side",
  key: "side",
  kind: "choice",
  choices: ["أهل العريس", "أهل العروس"],
  required: true,
  labelAr: "الطرف",
  labelEn: "Side",
});
const zone = def({ id: "d_zone", key: "seating_zone", kind: "choice", choices: ["المنصة", "الصف الأول"], labelAr: "منطقة الجلوس" });
const companions = def({ id: "d_comp", key: "companions", kind: "text", labelAr: "أسماء المرافقين" });
const table = def({ id: "d_table", key: "table", kind: "number", labelAr: "رقم الطاولة" });
const parking = def({ id: "d_park", key: "parking", kind: "yesno", labelAr: "موقف خاص" });
const arrival = def({ id: "d_arr", key: "arrival", kind: "date", labelAr: "تاريخ الوصول" });

const STANDARD: Record<Status, string> = {
  not_called: "لم يتم الاتصال",
  no_answer: "لم يتم الرد",
  confirmed: "مؤكد",
  declined: "يعتذر",
  tentative: "مبدئي",
};

describe("guest detail values", () => {
  it("matches a choice through Arabic spelling variants and stores it as defined", () => {
    expect(parseDetailValue(side, "اهل العريس")).toEqual({ ok: true, value: "أهل العريس" });
    expect(parseDetailValue(side, "  أهل  العروس ")).toEqual({ ok: true, value: "أهل العروس" });
    expect(parseDetailValue(side, "الجيران")).toEqual({ ok: false, error: "choice_unknown" });
  });

  it("reads numbers with Arabic digits and separators, and refuses words", () => {
    expect(parseDetailValue(table, "١٢")).toEqual({ ok: true, value: 12 });
    expect(parseDetailValue(table, "1,250")).toEqual({ ok: true, value: 1250 });
    expect(parseDetailValue(table, 7)).toEqual({ ok: true, value: 7 });
    expect(parseDetailValue(table, "سبعة").ok).toBe(false);
    expect(parseDetailValue(table, Number.NaN).ok).toBe(false);
  });

  it("takes yes or no as true or false on the screen, and the sheet's words and ticks on import", () => {
    expect(parseDetailValue(parking, true)).toEqual({ ok: true, value: true });
    expect(parseDetailValue(parking, "نعم").ok).toBe(false);
    expect(parseDetailValue(parking, "نعم", true)).toEqual({ ok: true, value: true });
    expect(parseDetailValue(parking, "✓", true)).toEqual({ ok: true, value: true });
    expect(parseDetailValue(parking, "لا", true)).toEqual({ ok: true, value: false });
    expect(parseDetailValue(parking, "ربما", true).ok).toBe(false);
  });

  it("keeps dates as YYYY-MM-DD; a sheet may write them day first or as an Excel day number", () => {
    expect(parseDetailValue(arrival, "2026-12-10")).toEqual({ ok: true, value: "2026-12-10" });
    expect(parseDetailValue(arrival, "10/12/2026").ok).toBe(false);
    expect(parseDetailValue(arrival, "10/12/2026", true)).toEqual({ ok: true, value: "2026-12-10" });
    expect(parseDetailValue(arrival, "١٠/١٢/٢٠٢٦", true)).toEqual({ ok: true, value: "2026-12-10" });
    expect(parseDate(46366, true)).toBe("2026-12-10");
    expect(parseDetailValue(arrival, "2026-02-30").ok).toBe(false);
  });

  it("cleans text and treats an empty value as none", () => {
    expect(parseDetailValue(companions, "  سالم   وخالد ")).toEqual({ ok: true, value: "سالم وخالد" });
    expect(parseDetailValue(companions, "   ")).toEqual({ ok: true, value: null });
    expect(parseDetailValue(side, null)).toEqual({ ok: true, value: null });
  });
});

describe("guest detail changes", () => {
  const defs = [side, zone, companions, table];

  it("refuses a detail the event does not use and a value that does not fit", () => {
    expect(cleanDetailPatch({ d_other: "x" }, defs)).toEqual({ ok: false, error: "detail_unknown:d_other" });
    expect(cleanDetailPatch({ d_zone: "الشرفة" }, defs)).toEqual({ ok: false, error: "detail_invalid:seating_zone" });
    expect(cleanDetailPatch({ d_table: "خمسة" }, defs)).toEqual({ ok: false, error: "detail_invalid:table" });
  });

  it("needs every required detail on a new guest and never clears a required one", () => {
    expect(cleanDetailPatch({ d_zone: "المنصة" }, defs, { isNew: true })).toEqual({ ok: false, error: "detail_required:side" });
    expect(cleanDetailPatch({ d_side: "أهل العروس" }, defs, { isNew: true })).toEqual({ ok: true, patch: { d_side: "أهل العروس" } });
    expect(cleanDetailPatch({ d_side: null }, defs)).toEqual({ ok: false, error: "detail_required:side" });
    expect(cleanDetailPatch({ d_zone: null }, defs)).toEqual({ ok: true, patch: { d_zone: null } });
  });

  it("an archived detail takes no more values", () => {
    expect(cleanDetailPatch({ d_zone: "المنصة" }, [{ ...zone, archived: true }]).ok).toBe(false);
  });

  it("merges a change into stored values: null removes one, the rest stay (a hidden detail keeps its values)", () => {
    expect(mergeDetails({ d_side: "أهل العريس", d_hidden: "kept" }, { d_side: null, d_zone: "المنصة" })).toEqual({
      d_hidden: "kept",
      d_zone: "المنصة",
    });
    expect(readDetails('{"a":"x","b":2,"c":true,"d":{"no":1}}')).toEqual({ a: "x", b: 2, c: true });
    expect(readDetails("not json")).toEqual({});
  });

  it("goes through the guest patch with the fixed fields", () => {
    expect(cleanPatch({ name: "ضيف تجريبي" }, { requireName: true, details: defs })).toEqual({ ok: false, error: "detail_required:side" });
    expect(
      cleanPatch({ name: "ضيف تجريبي", details: { d_side: "اهل العريس", d_table: "٣" } }, { requireName: true, details: defs }),
    ).toEqual({ ok: true, patch: { name: "ضيف تجريبي", details: { d_side: "أهل العريس", d_table: 3 } } });
    expect(cleanPatch({ details: { d_side: "أهل العريس" } })).toEqual({ ok: false, error: "detail_unknown:d_side" });
    expect(cleanPatch({ status: "confirmed" }, { details: defs })).toEqual({ ok: true, patch: { status: "confirmed" } });
  });

  it("shows when a kept value no longer fits a detail whose kind changed", () => {
    expect(fitsKind(table, 3)).toBe(true);
    expect(fitsKind(table, "3")).toBe(false);
    expect(fitsKind(side, "الجيران")).toBe(false);
  });
});

describe("guest detail definitions", () => {
  it("needs an Arabic label and a known kind, and a choice detail needs choices", () => {
    expect(cleanDetailDef({ labelAr: "", kind: "text" })).toEqual({ ok: false, error: "label_required" });
    expect(cleanDetailDef({ labelAr: "اللون", kind: "colour" })).toEqual({ ok: false, error: "kind_invalid" });
    expect(cleanDetailDef({ labelAr: "الطرف", kind: "choice", choices: [] })).toEqual({ ok: false, error: "choices_required" });
  });

  it("merges choices that differ only in spelling and makes a unique key from the English label", () => {
    const r = cleanDetailDef(
      { labelAr: "رقم الطاولة", labelEn: "Table number", kind: "choice", choices: ["الأولى", "الاولى", " الثانية ", ""] },
      { takenKeys: ["table_number"] },
    );
    expect(r.ok && r.def.choices).toEqual(["الأولى", "الثانية"]);
    expect(r.ok && r.def.key).toBe("table_number_2");
    expect(cleanChoices(["أهل العريس", "اهل العريس", "أهل العروس"])).toEqual(["أهل العريس", "أهل العروس"]);
    expect(uniqueKey("detail", [])).toBe("detail");
  });

  it("keeps details out of the executive report unless switched on", () => {
    const r = cleanDetailDef({ labelAr: "موقف خاص", kind: "yesno" });
    expect(r.ok && r.def.show).toEqual({ list: false, filter: false, import: true, report: false });
    expect(DETAIL_CATALOGUE.every((d) => d.show.report === false)).toBe(true);
    const on = cleanDetailDef({ labelAr: "الطرف", kind: "choice", choices: ["أ"], show: { report: true } });
    expect(on.ok && on.def.show.report).toBe(true);
  });

  it("an existing detail keeps its key when its labels change", () => {
    const r = cleanDetailDef({ labelAr: "اسم جديد", labelEn: "New name", kind: "text" }, { key: "companions" });
    expect(r.ok && r.def.key).toBe("companions");
  });
});

describe("event kinds as data", () => {
  it("the six built-in kinds are each organisation's starting rows, with their details", () => {
    const rows = starterKinds();
    expect(rows.map((k) => k.key)).toEqual(["wedding", "premiere", "match", "awards", "official", "conference"]);
    expect(rows[0]!.details).toContain("side");
    for (const k of EVENT_KINDS) for (const d of k.details) expect(DETAIL_CATALOGUE.some((x) => x.key === d)).toBe(true);
  });

  it("a kind proposes categories from the library by name, new ones with unused colours, and details by key", () => {
    const wedding = EVENT_KINDS[0]!;
    const library = {
      categories: [{ id: "c1", name: "كبار الشخصيات", nameEn: "VIPs", color: CATEGORY_COLORS[0]!, sort: 0, archived: false }],
      details: [{ ...side, id: "own_side" }],
    };
    const p = proposeSetup([wedding], library);
    expect(p.sessions).toEqual(wedding.sessions);
    expect(p.categories[0]).toEqual({ name: "كبار الشخصيات", nameEn: "VIPs", color: CATEGORY_COLORS[0], id: "c1" });
    expect(p.categories.slice(1).every((c) => c.id === null && c.color !== CATEGORY_COLORS[0])).toBe(true);
    expect(new Set(p.categories.map((c) => c.color)).size).toBe(p.categories.length);
    expect(p.details.map((d) => [d.key, d.id])).toEqual([
      ["side", "own_side"],
      ["seating_zone", null],
      ["companions", null],
    ]);
    expect(p.details[1]!.template?.kind).toBe("choice");
  });

  it("several kinds merge their categories once each, spelling variants included", () => {
    const p = proposeSetup(
      [
        { sessions: [], categories: ["الإعلام", "الرعاة"], details: [] },
        { sessions: [], categories: ["الاعلام", "الضيوف"], details: [] },
      ],
      { categories: [], details: [] },
    );
    expect(p.categories.map((c) => c.name)).toEqual(["الإعلام", "الرعاة", "الضيوف"]);
  });

  it("a library category keeps its own English name in the proposal", () => {
    const lib = {
      categories: [{ id: "c1", name: "ضيوف الشرف", nameEn: "Guests of honour", color: "#123456", sort: 0, archived: false }],
      details: [],
    };
    const p = proposeSetup([{ sessions: [], categories: ["ضيوف الشرف"], details: [] }], lib);
    expect(p.categories[0]).toMatchObject({ id: "c1", name: "ضيوف الشرف", nameEn: "Guests of honour" });
  });

  it("no kind gives the general categories", () => {
    expect(proposeSetup([], { categories: [], details: [] }).categories.map((c) => c.name)).toEqual(["كبار الشخصيات", "الضيوف", "الإعلام"]);
  });

  it("a saved kind is cleaned: names merged, limits kept", () => {
    const r = cleanKind({
      nameAr: " حفل تخرج ",
      sessions: ["الحفل", "الحفل", "العشاء"],
      categories: ["الأهالي", "الاهالي"],
      details: ["side", "side"],
    });
    expect(r).toEqual({
      ok: true,
      kind: { nameAr: "حفل تخرج", nameEn: null, sessions: ["الحفل", "العشاء"], categories: ["الأهالي"], details: ["side"] },
    });
    expect(cleanKind({ nameAr: "" })).toEqual({ ok: false, error: "name_required" });
  });

  it("categories: a name is required, the colour is a hex colour, names compare across spelling", () => {
    expect(cleanCategory({ name: "  الرعاة ", color: "#2f6fb0" })).toEqual({
      ok: true,
      name: "الرعاة",
      nameEn: "Sponsors",
      color: "#2F6FB0",
    });
    expect(cleanCategory({ name: "ضيوف الشرف", color: "#2f6fb0" })).toEqual({
      ok: true,
      name: "ضيوف الشرف",
      nameEn: null,
      color: "#2F6FB0",
    });
    expect(cleanCategory({ name: "ضيوف الشرف", nameEn: " Guests of honour " })).toEqual({
      ok: true,
      name: "ضيوف الشرف",
      nameEn: "Guests of honour",
      color: null,
    });
    expect(cleanCategory({ name: "الرعاة", nameEn: "" })).toEqual({ ok: true, name: "الرعاة", nameEn: null, color: null });
    expect(cleanCategory({ name: "الرعاة", color: "red" })).toEqual({ ok: false, error: "color_invalid" });
    expect(sameName("أهل العروسة", "اهل العروسه")).toBe(true);
    expect(nextColor([CATEGORY_COLORS[0]!, CATEGORY_COLORS[1]!])).toBe(CATEGORY_COLORS[2]);
  });
});

describe("status words", () => {
  it("keeps only the words that differ from the standard set, and refuses two statuses with one word", () => {
    expect(cleanStatusWords({ confirmed: "سيحضر", declined: "يعتذر" }, STANDARD)).toEqual({ ok: true, words: { confirmed: "سيحضر" } });
    expect(cleanStatusWords({ confirmed: "يعتذر" }, STANDARD)).toEqual({ ok: false, error: "words_duplicate" });
    expect(cleanStatusWords({ arrived: "حضر" }, STANDARD)).toEqual({ ok: false, error: "unknown_status:arrived" });
    expect(statusWord("confirmed", { confirmed: "سيحضر" }, STANDARD)).toBe("سيحضر");
    expect(statusWord("declined", { confirmed: "سيحضر" }, STANDARD)).toBe("يعتذر");
  });

  it("an import reads the organisation's own words", () => {
    expect(parseStatus("تم الحجز")).toBe(null);
    expect(parseStatus("تم الحجز", { confirmed: "تم الحجز" })).toBe("confirmed");
  });
});

describe("guided first run", () => {
  it("the wizard opens by itself only for an admin of an organisation with no events that never closed it", () => {
    expect(wizardDue("admin", EMPTY_SETUP, 0)).toBe(true);
    expect(wizardDue("admin", EMPTY_SETUP, 1)).toBe(false);
    expect(wizardDue("manager", EMPTY_SETUP, 0)).toBe(false);
    expect(wizardDue("admin", { ...EMPTY_SETUP, wizard: "skipped" }, 0)).toBe(false);
  });

  it("steps are done or skipped in any order; a done step stays done; only done steps count, and the checklist stays until all are done", () => {
    let s = readSetup(null);
    const step = (step: string, state: string | null) => {
      const r = applySetupChange(s, { step, state });
      if (!r.ok) throw new Error(r.error);
      s = r.setup;
    };
    expect(setupProgress(s)).toEqual({ done: 0, total: 3, next: "look" });
    step("look", "skipped");
    expect(setupProgress(s)).toEqual({ done: 0, total: 3, next: "team" });
    step("team", "done");
    step("team", "skipped");
    expect(s.steps.team).toBe("done");
    expect(setupProgress(s)).toEqual({ done: 1, total: 3, next: "event" });
    expect(checklistOpen(s)).toBe(true);
    step("event", "skipped");
    expect(setupProgress(s)).toEqual({ done: 1, total: 3, next: "look" });
    expect(checklistOpen(s)).toBe(true);
    for (const k of ["look", "event"]) step(k, "done");
    expect(setupProgress(s)).toEqual({ done: 3, total: 3, next: null });
    expect(checklistOpen(s)).toBe(false);
    expect(checklistOpen({ ...s, steps: { ...s.steps, look: "skipped" } })).toBe(true);
    expect(checklistOpen({ ...s, steps: { ...s.steps, look: "skipped" }, hidden: true })).toBe(false);
    expect(applySetupChange(s, { step: "billing", state: "done" }).ok).toBe(false);
    expect(readSetup({ wizard: "done", steps: { look: "done", nonsense: "done" }, hidden: 1 })).toEqual({
      wizard: "done",
      steps: { look: "done" },
      hidden: true,
    });
  });

  it("an organisation that finished the longer first run stays finished; its old steps are left out, not refused", () => {
    const stored = { look: "done", kinds: "done", categories: "skipped", details: "done", statuses: "done", team: "done", event: "done" };
    const setup = readSetup({ wizard: "done", steps: stored, hidden: false });
    expect(setup.steps).toEqual({ look: "done", team: "done", event: "done" });
    expect(checklistOpen(setup)).toBe(false);
  });
});

describe("who manages the library", () => {
  it("admins manage the library; event managers read it and switch details per event; callers neither", () => {
    expect(can("admin", "library.manage")).toBe(true);
    expect(can("manager", "library.manage")).toBe(false);
    expect(can("manager", "library.read")).toBe(true);
    expect(can("manager", "event.configure")).toBe(true);
    expect(can("coordinator", "event.configure")).toBe(false);
    expect(can("coordinator", "library.read")).toBe(false);
    expect(can("client", "library.read")).toBe(false);
    expect(editableFields("coordinator")).toContain("details");
    expect(editableFields("client")).not.toContain("details");
  });
});

describe("guest details in the import", () => {
  const details = [side, zone, parking];

  it("maps a column named like a detail, in Arabic or English", () => {
    const m = proposeMapping(["الاسم", "Side", "منطقه الجلوس", "الجوال"], details);
    expect(m).toEqual({ الاسم: "name", Side: detailTarget("d_side"), "منطقه الجلوس": detailTarget("d_zone"), الجوال: "phone" });
  });

  it("reads detail cells in the sheet's forms; a missing required detail makes the row invalid", () => {
    const mapping = {
      الاسم: "name",
      الطرف: detailTarget("d_side"),
      موقف: detailTarget("d_park"),
      المنطقة: detailTarget("d_zone"),
    } as const;
    const ctx = { types: [], sessions: [], details };
    const ok = mapRow({ الاسم: "ضيف تجريبي", الطرف: "اهل العروس", موقف: "✓", المنطقة: "السطح" }, mapping, 1, ctx);
    expect(ok.details).toEqual({ d_side: "أهل العروس", d_park: true });
    expect(ok.changes).toContain("detail_invalid");
    expect(ok.problems).toEqual([]);
    const missing = mapRow({ الاسم: "ضيف تجريبي آخر", الطرف: "" }, mapping, 2, ctx);
    expect(missing.problems).toEqual(["detail_required"]);
  });
});

describe("guest details in the report", () => {
  const g = (id: string, status: Status, seats: number, details: Record<string, string | boolean>): ReportGuest => ({
    id,
    honorific: null,
    name: id,
    position: null,
    entity: null,
    typeId: null,
    status,
    sessionId: null,
    seats,
    stars: 0,
    details,
  });
  it("counts guests, confirmed and seats per choice, then those with no value", () => {
    const rows = detailBreakdown(
      [
        g("a", "confirmed", 3, { d_side: "أهل العريس" }),
        g("b", "declined", 1, { d_side: "أهل العريس" }),
        g("c", "confirmed", 2, { d_side: "أهل العروس" }),
        g("d", "confirmed", 1, {}),
      ],
      side,
    );
    expect(rows).toEqual([
      { value: "أهل العريس", total: 2, confirmed: 1, seats: 3 },
      { value: "أهل العروس", total: 1, confirmed: 1, seats: 2 },
      { value: null, total: 1, confirmed: 1, seats: 1 },
    ]);
    expect(detailBreakdown([g("a", "confirmed", 1, {})], companions)).toEqual([]);
  });
});
