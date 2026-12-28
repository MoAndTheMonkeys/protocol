import { describe, expect, it } from "vitest";
import {
  checkSeatChange,
  cleanHall,
  cleanHallMeta,
  cleanHallSetup,
  cleanTableLabel,
  cleanTableRange,
  cleanTableWord,
  cleanTableWordEn,
  countAr,
  englishWordFor,
  isolateRtl,
  MAX_TABLES_PER_HALL,
  nextTableNo,
  planMove,
  planTables,
  renameForWord,
  seatsAr,
  tableName,
  tableNumbering,
  zoneNameEn,
  zoneNameKey,
  type TableLite,
} from "../src/index.ts";

const lite = (no: number, seats = 10, name = tableName("طاولة", no)): TableLite => ({ id: `z${no}`, no, name, seats });

describe("making a hall's tables", () => {
  it("30 tables of 10 from «طاولة 1», the hall's seats are theirs", () => {
    const r = cleanHallSetup({ name: "القاعة الكبرى", tables: { count: 30, seats: 10, word: "طاولة", firstNo: 1, numbered: true } }, []);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.setup.hall).toEqual({ name: "القاعة الكبرى", nameEn: null, seats: 300 });
    expect(r.setup.tableWord).toBe("طاولة");
    expect(r.setup.tableWordEn).toBe("Table");
    expect(r.setup.tables).toHaveLength(30);
    expect(r.setup.tables[0]).toEqual({ no: 1, name: "طاولة 1", seats: 10, numbering: { prefix: "", from: 1, to: 10 } });
    expect(r.setup.tables.at(-1)!.name).toBe("طاولة 30");
  });

  it("another word and first number, seats not numbered", () => {
    const r = cleanHallSetup({ name: "قاعة الورش", tables: { count: 3, seats: 8, word: "  مجموعة  ", firstNo: 101 } }, []);
    expect(r.ok && r.setup.tables.map((t) => [t.name, t.numbering])).toEqual([
      ["مجموعة 101", null],
      ["مجموعة 102", null],
      ["مجموعة 103", null],
    ]);
  });

  it("the word defaults to «طاولة» and the first number to 1", () => {
    const r = cleanHallSetup({ name: "قاعة", tables: { count: 2, seats: 6 } }, []);
    expect(r.ok && r.setup.tables.map((t) => t.name)).toEqual(["طاولة 1", "طاولة 2"]);
  });

  it("open seating stays as before", () => {
    expect(cleanHallSetup({ name: "الشاشة 1", seats: 300 }, [])).toEqual({
      ok: true,
      setup: { hall: { name: "الشاشة 1", nameEn: null, seats: 300 }, tableWord: null, tableWordEn: null, tables: [] },
    });
    expect(cleanHallSetup({ name: "الشاشة 1", seats: 0 }, [])).toEqual({ ok: false, error: "seats_invalid" });
  });

  it("refuses a bad count, seats, first number, word, a hall too big, a taken hall name", () => {
    const setup = (tables: Record<string, unknown>, others: string[] = []) => cleanHallSetup({ name: "قاعة", tables }, others);
    for (const count of [0, -1, 2.5, "30", MAX_TABLES_PER_HALL + 1])
      expect(setup({ count, seats: 10 })).toEqual({ ok: false, error: "count_invalid" });
    for (const seats of [0, 5001, "10"]) expect(setup({ count: 3, seats })).toEqual({ ok: false, error: "seats_invalid" });
    expect(setup({ count: 3, seats: 10, firstNo: 0 })).toEqual({ ok: false, error: "first_invalid" });
    expect(setup({ count: 3, seats: 10, firstNo: 9_998 })).toEqual({ ok: false, error: "first_invalid" });
    expect(setup({ count: 3, seats: 10, word: "   " })).toEqual({ ok: false, error: "word_required" });
    for (const word of [{ x: 1 }, 5, null, ["طاولة"]])
      expect(setup({ count: 3, seats: 10, word })).toEqual({ ok: false, error: "word_required" });
    expect(setup({ count: 3, seats: 10, wordEn: { x: 1 } })).toEqual({ ok: false, error: "word_en_invalid" });
    expect(setup({ count: 200, seats: 101 })).toEqual({ ok: false, error: "hall_too_big" });
    expect(setup({ count: 3, seats: 10 }, ["قاعه"])).toEqual({ ok: false, error: "name_taken" });
  });

  it("the English word is the known twin of the word, or the one given", () => {
    const wordEn = (tables: Record<string, unknown>) => {
      const r = cleanHallSetup({ name: "قاعة", tables: { count: 1, seats: 5, ...tables } }, []);
      return r.ok ? r.setup.tableWordEn : r.error;
    };
    expect(wordEn({})).toBe("Table");
    expect(wordEn({ word: "مجموعة" })).toBe("Group");
    expect(wordEn({ word: "دائرة" })).toBeNull();
    expect(wordEn({ word: "دائرة", wordEn: " Circle " })).toBe("Circle");
    expect(englishWordFor("طاولة")).toBe("Table");
    expect(cleanTableWordEn("")).toEqual({ ok: true, word: null });
    expect(cleanTableWordEn(7)).toEqual({ ok: false });
  });

  it("adding tables continues the numbers and keeps the hall within its limits", () => {
    const have = [lite(1), lite(2), lite(5)];
    expect(nextTableNo(have)).toBe(6);
    expect(nextTableNo([])).toBe(1);
    expect(nextTableNo([lite(1)], 2)).toBe(3);
    expect(nextTableNo([], 32)).toBe(33);
    expect(nextTableNo(have, 3)).toBe(6);
    const r = planTables({ word: "طاولة", count: 2, seats: 12, firstNo: nextTableNo(have), numbered: false }, have);
    expect(r).toEqual({
      ok: true,
      tables: [
        { no: 6, name: "طاولة 6", seats: 12, numbering: null },
        { no: 7, name: "طاولة 7", seats: 12, numbering: null },
      ],
    });
    expect(planTables({ word: "طاولة", count: 1, seats: 10, firstNo: 5, numbered: false }, have)).toEqual({
      ok: false,
      error: "first_invalid",
    });
    const renamedToTheNextDefaultName = lite(1, 10, "طاوله 6");
    expect(planTables({ word: "طاولة", count: 2, seats: 10, firstNo: 6, numbered: false }, [renamedToTheNextDefaultName])).toEqual({
      ok: true,
      tables: [
        { no: 7, name: "طاولة 7", seats: 10, numbering: null },
        { no: 8, name: "طاولة 8", seats: 10, numbering: null },
      ],
    });
    const full = Array.from({ length: MAX_TABLES_PER_HALL }, (_, i) => lite(i + 1, 1));
    expect(planTables({ word: "طاولة", count: 1, seats: 1, firstNo: 201, numbered: false }, full)).toEqual({
      ok: false,
      error: "too_many_tables",
    });
    expect(planTables({ word: "طاولة", count: 1, seats: 50, firstNo: 2, numbered: false }, [lite(1, 19_990)])).toEqual({
      ok: false,
      error: "hall_too_big",
    });
  });

  it("seat numbers at a table run from 1 to its seats", () => {
    expect(tableNumbering(4, true)).toEqual({ prefix: "", from: 1, to: 4 });
    expect(tableNumbering(4, false)).toBeNull();
  });

  it("words and labels are tidied; an empty label clears", () => {
    expect(cleanTableWord("  مجموعة   عمل ")).toBe("مجموعة عمل");
    expect(cleanTableWord("")).toBeNull();
    expect(cleanTableWord({ toString: () => "طاولة" })).toBeNull();
    expect(cleanTableLabel("  كبار   الشخصيات ")).toEqual({ ok: true, label: "كبار الشخصيات" });
    expect(cleanTableLabel("")).toEqual({ ok: true, label: null });
    expect(cleanTableLabel(null)).toEqual({ ok: true, label: null });
    expect(cleanTableLabel(5)).toEqual({ ok: false });
  });
});

describe("a run of tables at once", () => {
  const tables = [lite(3), lite(1), lite(2), lite(4), lite(5), lite(6), lite(9)];

  it("label tables 1 to 5: the run's ids in number order", () => {
    expect(cleanTableRange({ from: 1, to: 5, label: " كبار الشخصيات " }, tables)).toEqual({
      ok: true,
      ids: ["z1", "z2", "z3", "z4", "z5"],
      change: { label: "كبار الشخصيات" },
    });
  });

  it("a run skips numbers that no table has", () => {
    expect(cleanTableRange({ from: 6, to: 9, seats: 12 }, tables)).toEqual({ ok: true, ids: ["z6", "z9"], change: { seats: 12 } });
  });

  it("the category and the label clear with null; several changes at once", () => {
    expect(cleanTableRange({ from: 1, to: 2, label: null, typeId: null, seats: 8 }, tables)).toEqual({
      ok: true,
      ids: ["z1", "z2"],
      change: { label: null, typeId: null, seats: 8 },
    });
    expect(cleanTableRange({ from: 1, to: 2, typeId: "type_vip" }, tables)).toEqual({
      ok: true,
      ids: ["z1", "z2"],
      change: { typeId: "type_vip" },
    });
  });

  it("refuses a bad run, an empty run, no change, bad values", () => {
    expect(cleanTableRange({ from: 5, to: 1, label: "x" }, tables)).toEqual({ ok: false, error: "range_invalid" });
    expect(cleanTableRange({ from: "1", to: 5, label: "x" }, tables)).toEqual({ ok: false, error: "range_invalid" });
    expect(cleanTableRange({ from: 7, to: 8, label: "x" }, tables)).toEqual({ ok: false, error: "range_empty" });
    expect(cleanTableRange({ from: 1, to: 5 }, tables)).toEqual({ ok: false, error: "change_required" });
    expect(cleanTableRange({ from: 1, to: 5, label: 3 }, tables)).toEqual({ ok: false, error: "label_invalid" });
    expect(cleanTableRange({ from: 1, to: 5, seats: 0 }, tables)).toEqual({ ok: false, error: "seats_invalid" });
    expect(cleanTableRange({ from: 1, to: 5, typeId: "" }, tables)).toEqual({ ok: false, error: "type_invalid" });
  });
});

describe("a new word for the hall's tables", () => {
  it("renames the tables still named from the old word, keeps renamed ones", () => {
    const tables = [lite(1), lite(2, 10, "طاولة العريس"), lite(3)];
    expect(renameForWord(tables, "طاولة", "مجموعة")).toEqual({
      ok: true,
      renames: [
        { id: "z1", name: "مجموعة 1" },
        { id: "z3", name: "مجموعة 3" },
      ],
    });
  });

  it("refuses a word whose names clash with a renamed table, and names that table", () => {
    expect(renameForWord([lite(1), lite(2, 10, "مجموعة 1")], "طاولة", "مجموعة")).toEqual({
      ok: false,
      error: "name_taken",
      taken: { no: 2, name: "مجموعة 1" },
    });
  });
});

describe("changing seats under placed guests (zones and tables alike)", () => {
  const numbered = (seats: number) => ({ seats, numbering: tableNumbering(seats, true) });
  const p = (seats: number, seatNos: string[] = [], sessionKey = "s1") => ({ sessionKey, seats, seatNos });

  it("growing, or shrinking while the guests still fit, needs nothing", () => {
    expect(checkSeatChange({ seats: 10 }, { seats: 12, numbering: null }, [p(4)], false)).toEqual({ ok: true });
    expect(checkSeatChange({ seats: 10 }, { seats: 6, numbering: null }, [p(4), p(2)], false)).toEqual({ ok: true });
  });

  it("shrinking below the seats its guests hold needs the person's confirm", () => {
    expect(checkSeatChange({ seats: 10 }, { seats: 6, numbering: null }, [p(4), p(3)], false)).toEqual({
      ok: false,
      error: "seats_below_held",
      held: 7,
      guests: 2,
    });
    expect(checkSeatChange({ seats: 10 }, { seats: 6, numbering: null }, [p(4), p(3)], true)).toEqual({ ok: true });
  });

  it("counts each session on its own: the fullest one decides", () => {
    const placed = [p(4, [], "s1"), p(3, [], "s2"), p(2, [], "s2")];
    expect(checkSeatChange({ seats: 10 }, { seats: 5, numbering: null }, placed, false)).toEqual({ ok: true });
    expect(checkSeatChange({ seats: 10 }, { seats: 4, numbering: null }, placed, false)).toEqual({
      ok: false,
      error: "seats_below_held",
      held: 5,
      guests: 2,
    });
  });

  it("a table already over may still grow without a confirm", () => {
    expect(checkSeatChange({ seats: 4 }, { seats: 6, numbering: null }, [p(9)], false)).toEqual({ ok: true });
  });

  it("numbered seats that would drop a placed guest's seat are refused, even with a confirm", () => {
    expect(checkSeatChange({ seats: 10 }, numbered(8), [p(2, ["9", "10"])], true)).toEqual({
      ok: false,
      error: "numbering_in_use",
      guests: 1,
    });
    expect(checkSeatChange({ seats: 10 }, numbered(10), [p(2, ["9", "10"])], false)).toEqual({ ok: true });
  });
});

describe("a hall's name without its seats (a tables hall)", () => {
  it("is checked on its own, so an empty tables hall can still be renamed", () => {
    expect(cleanHallMeta({ name: " القاعة  الكبرى ", nameEn: "Main hall" }, [])).toEqual({
      ok: true,
      hall: { name: "القاعة الكبرى", nameEn: "Main hall" },
    });
    expect(cleanHallMeta({ name: "" }, [])).toEqual({ ok: false, error: "name_required" });
    expect(cleanHallMeta({ name: "قاعه" }, ["قاعة"])).toEqual({ ok: false, error: "name_taken" });
  });

  it("an open hall still needs its seats", () => {
    expect(cleanHall({ name: "قاعة", seats: null }, [])).toEqual({ ok: false, error: "seats_invalid" });
    expect(cleanHall({ name: "قاعة", seats: 300 }, [])).toEqual({ ok: true, hall: { name: "قاعة", nameEn: null, seats: 300 } });
  });
});

describe("table names on English screens and cards", () => {
  const hall = { tableWord: "طاولة", tableWordEn: "Table" };
  const z = (name: string, tableNo: number | null = 3, nameEn: string | null = null) => ({ name, nameEn, tableNo });

  it("a table still named from the word takes the English word", () => {
    expect(zoneNameEn(z("طاولة 3"), hall)).toBe("Table 3");
    expect(zoneNameEn(z("مجموعة 7", 7), { tableWord: "مجموعة", tableWordEn: "Group" })).toBe("Group 7");
  });

  it("its own English name wins; a renamed table or a block keeps its name", () => {
    expect(zoneNameEn(z("طاولة 3", 3, "Head table"), hall)).toBe("Head table");
    expect(zoneNameEn(z("طاولة العريس"), hall)).toBe("طاولة العريس");
    expect(zoneNameEn(z("كبار الشخصيات", null), { tableWord: null, tableWordEn: null })).toBe("كبار الشخصيات");
    expect(zoneNameEn(z("طاولة 3"), { tableWord: "طاولة", tableWordEn: null })).toBe("طاولة 3");
  });

  it("Arabic inside English text is isolated, so it keeps its order", () => {
    expect(isolateRtl("طاولة العريس")).toBe("⁨طاولة العريس⁩");
    expect(isolateRtl("Table 3")).toBe("Table 3");
  });
});

describe("counting in Arabic", () => {
  it("1, 2, 3, 10, 11, 100, 101, 300 seats", () => {
    expect([1, 2, 3, 10, 11, 100, 101, 300].map(seatsAr)).toEqual([
      "مقعد واحد",
      "مقعدان",
      "3 مقاعد",
      "10 مقاعد",
      "11 مقعدا",
      "100 مقعد",
      "101 مقعد",
      "300 مقعد",
    ]);
  });

  it("goes by the last two digits past a hundred", () => {
    expect([103, 110, 111, 199, 1000, 1002].map(seatsAr)).toEqual([
      "103 مقاعد",
      "110 مقاعد",
      "111 مقعدا",
      "199 مقعدا",
      "1000 مقعد",
      "1002 مقعد",
    ]);
    expect(countAr(200, { one: "طاولة واحدة", two: "طاولتان", few: "طاولات", many: "طاولة", other: "طاولة" })).toBe("200 طاولة");
  });
});

describe("names as they are compared", () => {
  it("one key for spellings that are one name, and a table's key is its word's key and its number", () => {
    expect(zoneNameKey("طاولة 3")).toBe(zoneNameKey(" طاوله  ٣"));
    expect(zoneNameKey("كبار الشخصيات")).not.toBe(zoneNameKey("كبار الضيوف"));
    for (const w of ["طاولة", "مجموعةً", "ركن ـ", "Table", "مائدة‏"]) expect(zoneNameKey(tableName(w, 12))).toBe(`${zoneNameKey(w)} 12`);
  });

  it("a word with no letters to compare is refused", () => {
    expect(cleanTableWord("ـــ")).toBeNull();
  });

  it("knows the English word of «طاولة» and «مجموعة» only, whatever the word typed", () => {
    expect(englishWordFor("constructor")).toBeNull();
    expect(englishWordFor("toString")).toBeNull();
    expect(englishWordFor("__proto__")).toBeNull();
    const r = cleanHallSetup({ name: "قاعة", tables: { count: 2, seats: 5, word: "constructor" } }, []);
    expect(r.ok && r.setup.tableWordEn).toBeNull();
  });
});

describe("moving a table's guests to another place", () => {
  const at = (id: string, seats: number, sessionKey = "s1") => ({ id, sessionKey, seats });
  const there = (seats: number, seatNos: string[] = [], sessionKey = "s1") => ({ sessionKey, seats, seatNos });

  it("asks first when a session's guests do not fit, naming each session's free seats", () => {
    const r = planMove({
      target: { seats: 10, numbering: null },
      moving: [at("p1", 6), at("p2", 1, "s2")],
      there: [there(7), there(2, [], "s2")],
      confirmed: null,
    });
    expect(r).toEqual({ ok: false, error: "over_capacity", sessions: [{ sessionKey: "s1", free: 3, need: 6 }] });
  });

  it("moves over the seats with the confirm of the sessions shown", () => {
    const r = planMove({
      target: { seats: 10, numbering: null },
      moving: [at("p1", 6)],
      there: [there(7)],
      confirmed: [{ sessionKey: "s1", free: 3, need: 6 }],
    });
    expect(r).toEqual({ ok: true, seatNos: { p1: [] }, limits: { s1: 13 } });
  });

  it("gives each moved party the lowest free numbers of its session at a numbered table", () => {
    const numbering = tableNumbering(10, true);
    const r = planMove({
      target: { seats: 10, numbering },
      moving: [at("p1", 2), at("p2", 1), at("p3", 3, "s2")],
      there: [there(1, ["1"]), there(2, ["3", "4"]), there(1, ["1"], "s2")],
      confirmed: null,
    });
    expect(r).toEqual({ ok: true, seatNos: { p1: ["5", "6"], p2: ["2"], p3: ["2", "3", "4"] }, limits: { s1: 10, s2: 10 } });
  });

  it("a party over the free numbers keeps no numbers rather than part of them", () => {
    const r = planMove({
      target: { seats: 2, numbering: tableNumbering(2, true) },
      moving: [at("p1", 3)],
      there: [],
      confirmed: [{ sessionKey: "s1", free: 2, need: 3 }],
    });
    expect(r).toEqual({ ok: true, seatNos: { p1: [] }, limits: { s1: 3 } });
  });
});
