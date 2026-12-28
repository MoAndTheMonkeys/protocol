import { describe, expect, it } from "vitest";
import {
  can,
  checkBrand,
  classifyRows,
  createOwnSteps,
  cleanBranding,
  cleanPatch,
  computeReport,
  contrastRatio,
  findDuplicates,
  mapRow,
  canReceiveMail,
  nameKey,
  normalizeArabic,
  normalizePhone,
  parseCount,
  parseStatus,
  proposeMapping,
  rankOf,
  scrubText,
  scrubUrl,
  splitHonorific,
  summarize,
  textOn,
  type ReportGuest,
} from "../src/index.ts";

describe("Arabic normalisation", () => {
  it("unifies alef forms, ta marbuta, ya, diacritics and digits", () => {
    expect(normalizeArabic("أحْمَد إبراهيم آل تجريب")).toBe("احمد ابراهيم ال تجريب");
    expect(normalizeArabic("فاطمة  ليلى")).toBe("فاطمه ليلي");
    expect(normalizeArabic("٠٥٢٥٢٣٤٥٦٧")).toBe("0525234567");
  });

  it("gives the same key for spelling variants and titles", () => {
    expect(nameKey("معالي الدكتور عبد الله بن خالد")).toBe(nameKey("عبدالله ابن خالد"));
    expect(nameKey("د. أحمد الكرتوني")).toBe(nameKey("احمد الكرتوني"));
    expect(nameKey("فاطمة")).toBe(nameKey("فاطمه"));
  });
});

describe("name keys as stored", () => {
  it("keeps the title Major in the name key, as stored keys hold it", () => {
    expect(nameKey("الرائد خالد سعد")).toBe("الرايد خالد سعد");
    expect(nameKey("العقيد خالد سعد")).toBe("خالد سعد");
  });
});

describe("phones", () => {
  it("reads Saudi mobiles in every common form", () => {
    for (const p of [
      "0525234567",
      "+966525234567",
      "00966525234567",
      "966 52 523 4567",
      "525234567",
      "٠٥٢٥٢٣٤٥٦٧",
      "+966 0525234567",
      "00966 052 523 4567",
    ]) {
      expect(normalizePhone(p)).toBe("0525234567");
    }
  });
  it("keeps international numbers with a plus", () => {
    expect(normalizePhone("+44 20 7946 0000")).toBe("+442079460000");
  });
  it("reads counts", () => {
    expect(parseCount("3 مقاعد")).toBe(3);
    expect(parseCount("٤")).toBe(4);
    expect(parseCount("مقعدان")).toBe(2);
    expect(parseCount("شخصان")).toBe(2);
    expect(parseCount("ثلاثة")).toBe(3);
    expect(parseCount("ثلاثة أشخاص")).toBe(3);
    expect(parseCount("شخص واحد")).toBe(1);
    expect(parseCount("")).toBeNull();
  });
});

describe("honorifics", () => {
  it("splits leading titles off a name, abbreviations too", () => {
    expect(splitHonorific("معالي د. خالد بن تجريب")).toEqual({ honorific: "معالي الدكتور", name: "خالد بن تجريب", rank: "minister" });
    expect(splitHonorific("صاحب السمو الملكي الأمير مثال")).toMatchObject({
      honorific: "صاحب السمو الملكي الأمير",
      name: "مثال",
      rank: "royal",
    });
    expect(splitHonorific("اللواء سالم التجريبي")).toMatchObject({ rank: "military", name: "سالم التجريبي" });
    expect(splitHonorific("م/ نورة")).toMatchObject({ honorific: "المهندس", name: "نورة" });
    expect(splitHonorific("أحمد الكرتوني")).toEqual({ honorific: "", name: "أحمد الكرتوني", rank: "none" });
    expect(splitHonorific("د. سارة بنت سعد")).toMatchObject({ honorific: "الدكتورة", name: "سارة بنت سعد" });
    expect(splitHonorific("معالي أ. هند بنت فهد")).toMatchObject({ honorific: "معالي الأستاذة" });
    expect(splitHonorific("الدكتور سارة بنت سعد")).toMatchObject({ honorific: "الدكتور" });
  });
  it("ranks council members by position", () => {
    expect(rankOf("الدكتور", "عضو مجلس الشورى")).toBe("council");
    expect(rankOf("معالي", "عضو مجلس الشورى")).toBe("minister");
  });
});

describe("statuses", () => {
  it("reads sheet words", () => {
    expect(parseStatus("مؤكد")).toBe("confirmed");
    expect(parseStatus("اعتذر")).toBe("declined");
    expect(parseStatus("لم يرد")).toBe("no_answer");
    expect(parseStatus("Confirmed")).toBe("confirmed");
    expect(parseStatus("لم يتم التواصل")).toBe("not_called");
    expect(parseStatus("???")).toBeNull();
  });
});

describe("permissions", () => {
  it("lets a client read the report but never phones or edits", () => {
    expect(can("client", "report.read")).toBe(true);
    expect(can("client", "guest.readPhones")).toBe(false);
    expect(can("client", "guest.update")).toBe(false);
  });
  it("lets a coordinator update guests but not import or brand", () => {
    expect(can("coordinator", "guest.update")).toBe(true);
    expect(can("coordinator", "guest.import")).toBe(false);
    expect(can("coordinator", "branding.edit")).toBe(false);
    expect(can("admin", "branding.edit")).toBe(true);
    expect(can(null, "guest.read")).toBe(false);
  });
});

describe("guest patches", () => {
  it("cleans and refuses bad values", () => {
    expect(cleanPatch({ status: "confirmed" })).toEqual({ ok: true, patch: { status: "confirmed" } });
    expect(cleanPatch({ seats: 0 })).toMatchObject({ ok: false });
    expect(cleanPatch({ phone: "+966 52 523 4567" })).toEqual({ ok: true, patch: { phone: "0525234567" } });
    expect(cleanPatch({ phone: "123" })).toMatchObject({ ok: false, error: "phone_invalid" });
    expect(cleanPatch({ role: "admin" })).toMatchObject({ ok: false });
    expect(cleanPatch({}, { requireName: true })).toMatchObject({ ok: false, error: "name_required" });
  });
  it("finds duplicates by name variant or phone", () => {
    const guests = [
      { id: "1", name: "عبدالله بن خالد", phone: null },
      { id: "2", name: "سارة", phone: "0525234567" },
    ];
    expect(findDuplicates({ name: "عبد الله ابن خالد" }, guests).map((g) => g.id)).toEqual(["1"]);
    expect(findDuplicates({ name: "شخص آخر", phone: "+966525234567" }, guests).map((g) => g.id)).toEqual(["2"]);
    expect(findDuplicates({ name: "نورة" }, guests)).toEqual([]);
  });
});

describe("branding", () => {
  it("picks readable text and flags weak colours", () => {
    expect(textOn("#1E3055")).toBe("#FFFFFF");
    expect(textOn("#C8963A")).toBe("#0E1930");
    expect(contrastRatio("#000000", "#FFFFFF")).toBe(21);
    expect(checkBrand("#1E3055", "#C8963A").ok).toBe(true);
    expect(checkBrand("#FFEE88", "#C8963A").problems).toContain("primary_on_page_low");
  });
  it("refuses bad logos and colours", () => {
    expect(cleanBranding({ nameAr: "x", primary: "red", secondary: "#000000" })).toMatchObject({ ok: false });
    expect(cleanBranding({ nameAr: "x", primary: "#000000", secondary: "#ffffff", logo: "javascript:alert(1)" })).toMatchObject({
      ok: false,
    });
    expect(cleanBranding({ nameAr: "x", primary: "#00aa00", secondary: "#ffffff" })).toMatchObject({
      ok: true,
      branding: { primary: "#00AA00" },
    });
  });
});

describe("import", () => {
  const types = [
    { id: "t1", name: "الوفود" },
    { id: "t2", name: "أصحاب المعالي" },
    { id: "t3", name: "الضيوف" },
  ];
  const sessions = [
    { id: "s1", name: "الاستقبال" },
    { id: "s2", name: "الحفل" },
    { id: "s3", name: "العشاء" },
  ];

  it("proposes a mapping from messy headers", () => {
    const m = proposeMapping(["م", "الاسم الكامل", "المسمى الوظيفي", "رقم الجوال", "الفئة", "عدد المقاعد", "ملاحظات", ""]);
    expect(m).toMatchObject({
      م: "ignore",
      "الاسم الكامل": "name",
      "المسمى الوظيفي": "position",
      "رقم الجوال": "phone",
      الفئة: "type",
      "عدد المقاعد": "seats",
      ملاحظات: "notes",
    });
  });

  it("cleans a row and notes each change", () => {
    const mapping = proposeMapping(["الاسم", "الجوال", "الفئة", "العدد", "الحالة", "الجلسة"]);
    const c = mapRow(
      {
        الاسم: "  معالي د.  خالد بن تجريب ",
        الجوال: "+966 52 511 2222",
        الفئة: "اصحاب المعالي",
        العدد: "٣",
        الحالة: "تم التأكيد",
        الجلسة: "العشاء",
      },
      mapping,
      1,
      { types, sessions },
    );
    expect(c).toMatchObject({
      honorific: "معالي الدكتور",
      name: "خالد بن تجريب",
      phone: "0525112222",
      typeId: "t2",
      seats: 3,
      status: "confirmed",
      sessionId: "s3",
      problems: [],
    });
    expect(c.changes).toEqual(expect.arrayContaining(["title_split", "phone_cleaned", "spaces_cleaned"]));
  });

  it("sorts rows into new, duplicate and invalid", () => {
    const mapping = proposeMapping(["الاسم", "الجوال"]);
    const rows = [
      { الاسم: "سارة المثالي", الجوال: "0525234567" },
      { الاسم: "ساره المثالي", الجوال: "" },
      { الاسم: "", الجوال: "0525999999" },
      { الاسم: "فهد", الجوال: "0520000001" },
    ].map((r, i) => mapRow(r, mapping, i + 1, { types, sessions }));
    const out = classifyRows(rows, [{ id: "g9", nameKey: nameKey("فهد"), phone: null }]);
    expect(out.map((r) => r.kind)).toEqual(["new", "duplicate", "invalid", "duplicate"]);
    expect(out[1]!.dupes).toEqual([{ by: ["name"], row: 1 }]);
    expect(out[3]!.dupes).toEqual([{ by: ["name"], guestId: "g9" }]);
    expect(summarize(out)).toMatchObject({ read: 4, new: 1, duplicate: 2, invalid: 1 });
  });
});

describe("report", () => {
  const g = (
    id: string,
    status: ReportGuest["status"],
    seats: number,
    sessionId: string | null,
    typeId = "t1",
    stars = 0,
  ): ReportGuest => ({
    id,
    honorific: null,
    name: id,
    position: null,
    entity: null,
    typeId,
    status,
    sessionId,
    seats,
    stars,
  });
  it("counts guests, seats and rates", () => {
    const r = computeReport(
      [
        g("a", "confirmed", 2, "s1"),
        g("b", "confirmed", 5, "s2"),
        g("c", "declined", 1, null),
        g("d", "not_called", 1, null),
        g("e", "confirmed", 1, null),
      ],
      [
        { id: "s1", name: "الاستقبال" },
        { id: "s2", name: "الحفل" },
      ],
      [{ id: "t1", name: "الضيوف" }],
    );
    expect(r).toMatchObject({
      totalGuests: 5,
      confirmed: 3,
      confirmedSeats: 8,
      declined: 1,
      pending: 1,
      confirmationRate: 60,
      answeredRate: 80,
    });
    expect(r.bySession).toEqual([
      { id: "s1", name: "الاستقبال", confirmed: 1, seats: 2 },
      { id: "s2", name: "الحفل", confirmed: 1, seats: 5 },
      { id: null, name: null, confirmed: 1, seats: 1 },
    ]);
    expect(r.largestDelegations.map((x) => x.id)).toEqual(["b", "a"]);
  });
});

describe("own saves", () => {
  it("moves a change made on an older row over this phone's own saves", () => {
    const s = createOwnSteps();
    s.note("g1", 5, 6);
    s.note("g1", 6, 7);
    expect(s.rebase("g1", 5)).toBe(7);
    expect(s.rebase("g1", 6)).toBe(7);
  });
  it("never skips a teammate's change", () => {
    const s = createOwnSteps();
    s.note("g1", 5, 6);
    expect(s.rebase("g1", 5)).toBe(6);
    expect(s.rebase("g1", 7)).toBe(7);
  });
  it("keeps guests apart and ignores saves that changed nothing", () => {
    const s = createOwnSteps();
    s.note("g1", 3, 3);
    s.note("g2", 3, 4);
    expect(s.rebase("g1", 3)).toBe(3);
    expect(s.rebase("g2", 3)).toBe(4);
  });
});

describe("what leaves for outside services", () => {
  it("sends no mail to the demo accounts or reserved test domains", () => {
    expect(canReceiveMail("admin@demo.example")).toBe(false);
    expect(canReceiveMail("someone@example.com")).toBe(false);
    expect(canReceiveMail("a@mail.example.org")).toBe(false);
    expect(canReceiveMail("x@site.test")).toBe(false);
    expect(canReceiveMail("no-domain")).toBe(false);
    expect(canReceiveMail("someone+staging@gmail.com")).toBe(true);
    expect(canReceiveMail("person@gmail.com")).toBe(true);
  });
  it("keeps an invitation's id and a reset token out of an address", () => {
    expect(scrubUrl("https://p.example/invite/abc123")).toBe("https://p.example/invite/:id");
    expect(scrubUrl("https://p.example/api/invitations/abc123/accept")).toBe("https://p.example/api/invitations/:id/accept");
    expect(scrubUrl("https://p.example/reset-password?token=secret")).toBe("https://p.example/reset-password");
    expect(scrubUrl("/api/auth/reset-password/tok?callbackURL=%2F")).toBe("/api/auth/reset-password/:token");
    expect(scrubUrl("/api/guests/gst_1")).toBe("/api/guests/gst_1");
  });
  it("keeps quoted answers, emails and phone numbers out of an error's text", () => {
    expect(scrubText(`Unexpected token 'a', "أحمد 0525234567" is not valid JSON`)).toBe(`Unexpected token 'a', "…" is not valid JSON`);
    expect(scrubText("failed for a.b@gmail.com")).toBe("failed for [email]");
    expect(scrubText("call +966 52 523 4567 now")).toBe("call [number] now");
    expect(scrubText("Cannot read properties of undefined (reading 'name')")).toBe("Cannot read properties of undefined (reading 'name')");
  });
});
