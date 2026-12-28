import { describe, expect, it } from "vitest";
import {
  cleanAnswerWords,
  commitPlan,
  isConflict,
  matchRow,
  nameKey,
  planSenderImport,
  proposeSenderMapping,
  readAnswer,
  readAnswerWords,
  readDelivery,
  readSenderRow,
  senderAudience,
  senderRow,
  senderText,
  summarizeSender,
  type PlanGuest,
  type SenderSheetRow,
} from "../src/index.ts";

const guest = (id: string, name: string, phone: string | null, extra: Partial<PlanGuest> = {}): PlanGuest => ({
  id,
  name,
  honorific: null,
  nameKey: nameKey(name),
  phone,
  status: "not_called",
  version: 1,
  needsCall: false,
  statusChangedAt: null,
  exportedAt: null,
  firstExportedAt: null,
  ...extra,
});
const row = (n: number, phone: string, name: string, answer: string, delivery = ""): SenderSheetRow =>
  readSenderRow({ p: phone, n: name, a: answer, d: delivery }, { p: "phone", n: "name", a: "answer", d: "delivery" }, n);

describe("the sender's sheet: who goes in it", () => {
  const gs = [
    { id: "g1", honorific: "الأستاذ", name: "سالم التجريبي", phone: "0525000101", typeId: "t1", sessionId: "s1", seats: 2 },
    { id: "g2", honorific: null, name: "بلا رقم", phone: null, typeId: null, sessionId: null, seats: 1 },
    { id: "g3", honorific: null, name: "طلب الإيقاف", phone: "0525000103", typeId: null, sessionId: null, seats: 1 },
    { id: "g4", honorific: null, name: "رقم ناقص", phone: "12345", typeId: null, sessionId: null, seats: 1 },
  ];
  it("never includes a 'do not message' guest or one without a usable number", () => {
    const a = senderAudience(gs, new Set(["g3"]));
    expect(a.rows.map((g) => g.id)).toEqual(["g1"]);
    expect(a.skipped).toEqual([
      { guestId: "g2", reason: "no_phone" },
      { guestId: "g3", reason: "do_not_message" },
      { guestId: "g4", reason: "no_phone" },
    ]);
  });
  it("writes the phone in 9665 form, the honorific, name, category, session, seats, wording and link", () => {
    const r = senderRow(gs[0]!, {
      orgName: "جهة تجريبية",
      event: { nameAr: "حفل تجريبي", startsOn: "2026-12-31", venue: "قاعة الفحص" },
      typeName: () => "كبار الشخصيات",
      sessionName: () => "الاستقبال",
      link: "https://example.test/a/tok",
      lang: "ar",
    });
    expect(r.phone).toBe("966525000101");
    expect([r.honorific, r.name, r.category, r.session, r.seats]).toEqual(["الأستاذ", "سالم التجريبي", "كبار الشخصيات", "الاستقبال", 2]);
    expect(r.message).toContain("الأستاذ سالم التجريبي");
    expect(r.message).toContain("https://example.test/a/tok");
    expect(r.link).toBe("https://example.test/a/tok");
  });
  it("works without links: the guest answers the sender", () => {
    const text = senderText("جهة تجريبية", "سالم", { nameAr: "حفل", startsOn: null, venue: null }, null, "ar");
    expect(text).not.toContain("http");
    expect(text).toContain("بالرد على هذه الرسالة");
    expect(
      senderText("Test org", "Salem", { nameAr: "حفل", nameEn: "Gala", startsOn: null, venue: null }, "https://x.test/a/t", "en"),
    ).toContain("Gala");
  });
  it("has no em or en dashes in the words a guest reads", () => {
    const all = [
      senderText("أ", "ب", { nameAr: "ج", startsOn: "2026-01-01", venue: "د" }, "l", "ar"),
      senderText("a", "b", { nameAr: "c", startsOn: "2026-01-01", venue: "d" }, null, "en"),
    ];
    for (const s of all) expect(s).not.toMatch(new RegExp("[\\u2013\\u2014]"));
  });
});

describe("the returned sheet: columns", () => {
  it("reads a sender-style Arabic layout", () => {
    expect(proposeSenderMapping(["م", "رقم الجوال", "الاسم", "الرد", "حالة الإرسال"])).toEqual({
      م: "ignore",
      "رقم الجوال": "phone",
      الاسم: "name",
      الرد: "answer",
      "حالة الإرسال": "delivery",
    });
  });
  it("reads an English layout, and 'delivery status' is not the answer's 'status'", () => {
    expect(proposeSenderMapping(["Mobile Number", "Guest Name", "Delivery Status", "Response"])).toEqual({
      "Mobile Number": "phone",
      "Guest Name": "name",
      "Delivery Status": "delivery",
      Response: "answer",
    });
    expect(proposeSenderMapping(["SMS Status", "Status", "Phone", "Name"])).toEqual({
      "SMS Status": "delivery",
      Status: "answer",
      Phone: "phone",
      Name: "name",
    });
  });
  it("does not read our own export's link or message column as the answer", () => {
    const m = proposeSenderMapping(["رقم الجوال", "اللقب", "الاسم", "الفئة", "الجلسة", "المقاعد", "نص الرسالة", "رابط الرد", "حالة الرد"]);
    expect(m["رابط الرد"]).toBe("ignore");
    expect(m["نص الرسالة"]).toBe("ignore");
    expect(m["حالة الرد"]).toBe("answer");
  });
});

describe("the returned sheet: answer words", () => {
  it("reads the standard confirm and decline words in Arabic and English", () => {
    for (const w of ["مؤكد", "تم التأكيد", "نعم", "حضور", "Confirmed", "YES", "نعم.", " مؤكّد "]) expect(readAnswer(w), w).toBe("confirmed");
    for (const w of ["يعتذر", "اعتذار", "لا", "Declined", "no", "لا!"]) expect(readAnswer(w), w).toBe("declined");
  });
  it("a blank cell or a 'no reply' word changes nothing", () => {
    for (const w of ["", null, undefined, "لم يرد", "No reply", "Pending"]) expect(readAnswer(w)).toBe("none");
  });
  it("anything else is unclear, never guessed", () => {
    for (const w of ["ربما", "سأحاول الحضور", "نعم ولكن متأخر", "maybe", "2", "لا أعرف"]) expect(readAnswer(w), w).toBe("unclear");
  });
  it("the organisation's own status words and the admin's added words count, the admin's first", () => {
    expect(readAnswer("تمام", { statusWords: { confirmed: "تمام" } })).toBe("confirmed");
    expect(readAnswer("1", { words: { confirmed: ["1"], declined: ["2"] } })).toBe("confirmed");
    expect(readAnswer("2", { words: { confirmed: ["1"], declined: ["2"] } })).toBe("declined");
    expect(readAnswer("لا", { words: { confirmed: ["لا"], declined: [] } })).toBe("confirmed");
  });
  it("cleans the admin's words: no word in both lists, no repeats, at most 30", () => {
    expect(cleanAnswerWords({ confirmed: [" تمام ", "تمام", "1"], declined: ["2"] })).toEqual({
      ok: true,
      words: { confirmed: ["تمام", "1"], declined: ["2"] },
    });
    expect(cleanAnswerWords({ confirmed: ["1"], declined: ["1"] })).toEqual({ ok: false, error: "words_in_both" });
    expect(cleanAnswerWords({ confirmed: Array.from({ length: 31 }, (_, i) => `w${i}`) })).toEqual({ ok: false, error: "words_too_many" });
    expect(cleanAnswerWords({ confirmed: "x" })).toEqual({ ok: false, error: "words_not_list" });
    expect(readAnswerWords("not json")).toEqual({ confirmed: [], declined: [] });
  });
  it("reads delivery states, a failure anywhere in the cell", () => {
    for (const w of ["فشل الإرسال", "لم يتم الإرسال", "Failed (invalid number)", "UNDELIVERED"]) expect(readDelivery(w), w).toBe("failed");
    for (const w of ["تم التسليم", "Delivered", "sent"]) expect(readDelivery(w), w).toBe("ok");
    expect(readDelivery("")).toBe("unknown");
  });
});

describe("the returned sheet: matching", () => {
  const gs = [
    guest("a", "سالم بن علي التجريبي", "0525000101"),
    guest("b", "نورة التجريبية", "0525000102"),
    guest("c", "عبد الله التجريبي", null),
    guest("d1", "فهد المكرر", "0525000104"),
    guest("d2", "فهد المكرر", "0525000105"),
  ];
  it("matches by phone first, in any common form", () => {
    expect(matchRow(row(1, "966525000101", "اسم مختلف", "").valueOf() as SenderSheetRow, gs)).toEqual({
      guestId: "a",
      by: "phone",
      reason: null,
    });
    expect(matchRow(row(1, "+966 52 500 0102", "", ""), gs).guestId).toBe("b");
    expect(matchRow(row(1, "٠٥٢٥٠٠٠١٠٢", "", ""), gs).guestId).toBe("b");
  });
  it("then by name key: titles and spelling variants", () => {
    expect(matchRow(row(1, "", "الأستاذ عبدالله التجريبي", ""), gs)).toEqual({ guestId: "c", by: "name", reason: null });
    expect(matchRow(row(1, "0525999999", "نورة التجريبيه", ""), gs)).toEqual({ guestId: "b", by: "name", reason: null });
  });
  it("two guests with the same name are ambiguous, never guessed", () => {
    expect(matchRow(row(1, "", "فهد المكرر", ""), gs)).toEqual({ guestId: null, by: null, reason: "ambiguous" });
    expect(matchRow(row(1, "0525000105", "فهد المكرر", ""), gs).guestId).toBe("d2");
  });
  it("no number and no name, or nobody: not found", () => {
    expect(matchRow(row(1, "", "", "نعم"), gs).reason).toBe("no_phone_or_name");
    expect(matchRow(row(1, "0525999998", "ضيف غير موجود", "نعم"), gs).reason).toBe("no_match");
  });
});

describe("the returned sheet: the preview groups and conflicts", () => {
  const EXPORT = 1_000;
  const gs = [
    guest("w", "ضيف سيتغير", "0525000201", { exportedAt: EXPORT }),
    guest("al", "ضيف مؤكد سلفا", "0525000202", { status: "confirmed", exportedAt: EXPORT, statusChangedAt: 500 }),
    guest("cf", "ضيف غيره متصل", "0525000203", {
      status: "confirmed",
      exportedAt: EXPORT,
      statusChangedAt: 2_000,
      statusChangedBy: "متصل",
    }),
    guest("un", "ضيف رده غير واضح", "0525000204", { exportedAt: EXPORT }),
    guest("fd", "ضيف لم تصله", "0525000205", { exportedAt: EXPORT }),
    guest("na", "ضيف لم يرد", "0525000206", { exportedAt: EXPORT }),
    guest("old", "ضيف قبل التصدير", "0525000207", { status: "declined", exportedAt: EXPORT, statusChangedAt: 900 }),
    guest("nx", "ضيف بلا تصدير", "0525000208", { status: "confirmed", statusChangedAt: 900 }),
    guest("rp", "ضيف مكرر", "0525000209", { exportedAt: EXPORT }),
    guest("df", "ضيف متناقض", "0525000210", { exportedAt: EXPORT }),
  ];
  const plan = planSenderImport(
    [
      row(1, "966525000201", "ضيف سيتغير", "مؤكد", "تم التسليم"),
      row(2, "966525000202", "ضيف مؤكد سلفا", "نعم"),
      row(3, "966525000203", "ضيف غيره متصل", "يعتذر"),
      row(4, "966525000204", "ضيف رده غير واضح", "ربما"),
      row(5, "966525000205", "ضيف لم تصله", "نعم", "فشل الإرسال"),
      row(6, "966525000206", "ضيف لم يرد", ""),
      row(7, "966525000207", "ضيف قبل التصدير", "مؤكد"),
      row(8, "966525000208", "ضيف بلا تصدير", "اعتذار"),
      row(9, "966525999999", "شخص غير مدعو", "نعم"),
      row(10, "966525000209", "ضيف مكرر", "نعم"),
      row(11, "966525000209", "ضيف مكرر", "مؤكد"),
      row(12, "966525000210", "ضيف متناقض", "نعم"),
      row(13, "966525000210", "ضيف متناقض", "لا"),
    ],
    gs,
  );
  const at = (n: number) => plan.find((p) => p.row === n)!;

  it("puts every row in one group", () => {
    expect(plan.map((p) => [p.row, p.group])).toEqual([
      [1, "change"],
      [2, "already"],
      [3, "conflict"],
      [4, "unclear"],
      [5, "unclear"],
      [6, "no_answer"],
      [7, "change"],
      [8, "conflict"],
      [9, "not_found"],
      [10, "change"],
      [11, "already"],
      [12, "unclear"],
      [13, "unclear"],
    ]);
    expect(summarizeSender(plan)).toEqual({
      read: 13,
      change: 3,
      already: 2,
      conflict: 2,
      unclear: 4,
      no_answer: 1,
      not_found: 1,
      flags: 4,
    });
  });
  it("a status a caller changed after the export is a conflict; one changed before it is not", () => {
    expect(at(3).reason).toBe("changed_after_export");
    expect(at(7)).toMatchObject({ group: "change", from: "declined", to: "confirmed" });
    expect(isConflict({ status: "confirmed", statusChangedAt: 2_000, exportedAt: EXPORT, firstExportedAt: EXPORT }, "declined")).toBe(
      "changed_after_export",
    );
    expect(
      isConflict({ status: "confirmed", statusChangedAt: 2_000, exportedAt: EXPORT, firstExportedAt: EXPORT }, "confirmed"),
    ).toBeNull();
  });
  it("without an export record, a decided status is never overwritten without a tick", () => {
    expect(at(8).reason).toBe("decided_without_export");
    expect(isConflict({ status: "no_answer", statusChangedAt: 2_000, exportedAt: null, firstExportedAt: null }, "confirmed")).toBeNull();
  });
  it("unclear answers and failed deliveries change no status and flag a call", () => {
    expect(at(4)).toMatchObject({ reason: "unclear_answer", flag: true, to: null });
    expect(at(5)).toMatchObject({ reason: "delivery_failed", flag: true, to: null });
    expect(at(12)).toMatchObject({ reason: "answers_differ", flag: true });
  });
  it("never shows a whole number: only its last 4 digits", () => {
    expect(at(9).phoneTail).toBe("9999");
    expect(JSON.stringify(plan)).not.toContain("0525000");
  });
  it("a commit changes the change rows and only the ticked conflicts, and flags the unclear ones once", () => {
    const c = commitPlan(plan, new Set([3]));
    expect(c.changes.map((x) => [x.guestId, x.to])).toEqual([
      ["w", "confirmed"],
      ["cf", "declined"],
      ["old", "confirmed"],
      ["rp", "confirmed"],
    ]);
    expect(c.flags.map((x) => x.guestId)).toEqual(["un", "fd", "df"]);
    expect(c.untickedConflicts).toBe(1);
    expect(commitPlan(plan, new Set()).changes.some((x) => x.guestId === "cf")).toBe(false);
  });
});
