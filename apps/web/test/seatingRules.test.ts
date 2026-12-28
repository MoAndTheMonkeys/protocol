import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import type { Guest } from "@protocol/domain";
import { arrivalTotal, doorCounts, doorSearch } from "../src/lib/door.ts";
import { rebaseDraft } from "../src/lib/draft.ts";
import { guestSearch } from "../src/lib/guestList.ts";
import { listSep } from "../src/lib/i18n.ts";
import { seatText, zoneTitleIn } from "../src/lib/seating.ts";
import { ar, en } from "./words.ts";
import { autoAr } from "../src/strings-auto.ts";
import { autoEn } from "../src/strings-auto-en.ts";
import { designAr } from "../src/strings-design.ts";
import { designEn } from "../src/strings-design-en.ts";
import { peopleAr } from "../src/strings-people.ts";
import { peopleEn } from "../src/strings-people-en.ts";
import { platformAr } from "../src/strings-platform.ts";
import { platformEn } from "../src/strings-platform-en.ts";
import { seatingAr } from "../src/strings-seating.ts";
import { seatingEn } from "../src/strings-seating-en.ts";
import { senderAr } from "../src/strings-sender.ts";
import { senderEn } from "../src/strings-sender-en.ts";
import { setupAr } from "../src/strings-setup.ts";
import { shellAr } from "../src/strings-shell.ts";
import { shellEn } from "../src/strings-shell-en.ts";
import { smartAr } from "../src/strings-smart.ts";
import { smartEn } from "../src/strings-smart-en.ts";
import { RUNS, arabicName } from "../../../packages/domain/test/properties/gen.ts";
import { entry } from "./doorEntry.ts";

vi.hoisted(function libSeatingReadsWindowOnLoad() {
  (globalThis as { window?: unknown }).window ??= globalThis;
});

const partyWithSomeIn = fc
  .integer({ min: 1, max: 12 })
  .chain((seats) => fc.integer({ min: 0, max: seats }).map((arrived) => ({ seats, arrived })));

function byCount(n: number, one: string, two: string, few: string, many: string, other: string) {
  if (n === 1) return one;
  if (n === 2) return two;
  const r = n % 100;
  return r >= 3 && r <= 10 ? `${n} ${few}` : r >= 11 ? `${n} ${many}` : `${n} ${other}`;
}
const freeSeats = (n: number) => byCount(n, "مقعد واحد شاغر", "مقعدان شاغران", "مقاعد شاغرة", "مقعدا شاغرا", "مقعد شاغر");
const count = fc.integer({ min: 1, max: 100_000 });
const table = ar.tw(null, null);
const tableEn = en.tw(null, null);
const wordWithNoPlural = ar.tw("ركن", null);

describe("an arrival count never goes down when more of a party arrive", () => {
  it("saves those already in plus those coming in now, never more than the party", () => {
    fc.assert(
      fc.property(partyWithSomeIn, fc.integer({ min: 1, max: 20 }), ({ seats, arrived }, now) => {
        const total = arrivalTotal(arrived, now, seats);
        expect(total).toBeGreaterThanOrEqual(arrived);
        expect(total).toBe(Math.min(seats, arrived + now));
      }),
      RUNS,
    );
  });
});

describe("door counters count every admitted guest, seated or not", () => {
  it("the guests and seats in take in the guests with no seat yet", () => {
    fc.assert(
      fc.property(
        fc.array(partyWithSomeIn, { maxLength: 8 }),
        fc.array(partyWithSomeIn, { maxLength: 8 }),
        partyWithSomeIn,
        (hall, waiting, alwaysInNoSeat) => {
          const entries = hall.map((p, i) => entry(`h${i}`, p.seats, p.arrived));
          const noSeat = [...waiting, { seats: alwaysInNoSeat.seats, arrived: Math.max(1, alwaysInNoSeat.arrived) }].map((p, i) =>
            entry(`n${i}`, p.seats, p.arrived),
          );
          const all = [...entries, ...noSeat];
          const c = doorCounts({ entries, noSeat });
          expect(c.guests).toBe(all.length);
          expect(c.guestsIn).toBe(all.filter((e) => (e.arrival?.seats ?? 0) > 0).length);
          expect(c.seats).toBe(all.reduce((n, e) => n + e.seats, 0));
          expect(c.seatsIn).toBe(all.reduce((n, e) => n + (e.arrival?.seats ?? 0), 0));
        },
      ),
      RUNS,
    );
  });
});

describe("every name search folds Arabic spelling variants the same way", () => {
  const hamzaStoredPlainTyped = arabicName.map((name) => ({ stored: `أ${name}ة`, plain: `ا${name}ه` }));
  const guest = (name: string): Guest =>
    ({ id: "g1", eventId: "e1", honorific: null, name, position: null, entity: null, phone: null }) as unknown as Guest;

  it("the door finds a name in either spelling, as the guest list does", () => {
    fc.assert(
      fc.property(hamzaStoredPlainTyped, ({ stored, plain }) => {
        for (const [typed, held] of [
          [plain, stored],
          [stored, plain],
        ] as const) {
          expect(guestSearch(typed)(guest(held))).toBe(true);
          expect(doorSearch(typed)(entry("d", 1, 0, { name: held }))).toBe(true);
        }
      }),
      RUNS,
    );
  });
});

describe("a refused stale save keeps the user's draft", () => {
  const draft = fc.record({ name: fc.string(), nameEn: fc.string(), seats: fc.string(), word: fc.string(), wordEn: fc.string() });
  it("every field typed stays as typed; every other field takes the teammate's value", () => {
    fc.assert(
      fc.property(
        draft,
        draft,
        draft,
        fc.uniqueArray(fc.constantFrom("name", "nameEn", "seats", "word", "wordEn"), { minLength: 1 }),
        (was, now, typedValues, keys) => {
          const typed = { ...was };
          for (const k of keys) typed[k] = `${typedValues[k]}+`;
          const kept = rebaseDraft(typed, was, now);
          for (const k of Object.keys(was) as (keyof typeof was)[]) expect(kept[k]).toBe(typed[k] !== was[k] ? typed[k] : now[k]);
        },
      ),
      RUNS,
    );
  });
});

describe("Arabic counts use singular and dual forms where they apply", () => {
  it("the hall, zone and table delete sheets agree with their seated guests, in Arabic and English", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 500 }), (n) => {
        const them = n === 1 ? "ه" : n === 2 ? "هما" : "هم";
        expect(ar.tableInUse("طاولة 4", table, n)).toContain(`أزل${them} من اللوحة`);
        expect(ar.zoneInUse("منطقة", n)).toContain(`أزل${them} من اللوحة`);
        expect(ar.hallInUse("قاعة", n)).toContain(`يزيل${them} من اللوحة`);
        expect(ar.tableMoveAndDelete(table, n)).toBe(`انقل${them} واحذف الطاولة`);
        const placed = byCount(n, "ضيف واحد مسكن", "ضيفان مسكنان", "ضيوف مسكنون", "ضيفا مسكنا", "ضيف مسكن");
        expect(ar.tableInUse("طاولة 4", table, n)).toContain(`في «طاولة 4» ${placed}.`);
        const theGuest = n === 1 ? "the guest" : "them";
        expect(en.tableInUse("Table 4", tableEn, n)).toContain(`${n === 1 ? "1 guest" : `${n} guests`} placed`);
        expect(en.tableInUse("Table 4", tableEn, n)).toContain(`take ${theGuest} off the board`);
      }),
      RUNS,
    );
  });
});

describe("a refused door tap says it was not saved and offers the people still to come", () => {
  it("the refusal's toast says the tap was not saved, and its button lets the rest in", () => {
    expect(ar.doorStale).toContain("لم يحفظ");
    expect(en.doorStale).toContain("not saved");
    expect(ar.doorStaleAgain.trim()).not.toBe("");
    expect(en.doorStaleAgain.trim()).not.toBe("");
  });
});

describe("an empty venue count reads in words, never a 0", () => {
  it("no seats, no halls, no pages and no seats taken, in Arabic and English", () => {
    for (const s of [ar, en]) {
      for (const text of [s.seatCount(0), s.seatGuestsN(0), s.hallsSummary(0, 0), s.doorPrintN(0), s.seatHeldOf(0, 12), s.hallLine(0, 0)])
        expect(text).not.toMatch(/\b0\b/);
    }
  });
});

describe("an English count of none that stands alone reads as a sentence", () => {
  it("No guests, No seats", () => {
    expect(en.seatGuestsN(0)).toBe("No guests");
    expect(en.seatCount(0)).toBe("No seats");
  });
});

describe("a run of tables' Apply names no count when no tables are left", () => {
  it("Apply alone at none, the count with one or more", () => {
    expect(ar.tablesApply(0, table)).toBe("طبّق");
    expect(en.tablesApply(0, tableEn)).toBe("Apply");
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 200 }), (n) => {
        expect(en.tablesApply(n, tableEn)).toBe(`Apply to ${n === 1 ? "1 table" : `${n} tables`}`);
        expect(ar.tablesApply(n, table)).not.toMatch(/\b0\b/);
      }),
      RUNS,
    );
  });
});

describe("a count past a hundred takes its noun by the last two digits", () => {
  it("the board's line of seats freed by guests who declined", () => {
    fc.assert(
      fc.property(count, (n) => {
        const places = byCount(n, "مكان شاغر واحد", "مكانان شاغران", "أماكن شاغرة", "مكانا شاغرا", "مكان شاغر");
        expect(ar.seatGapsLine(n, false)).toBe(`${places}: ضيوف اعتذروا بعد تسكينهم.`);
      }),
      RUNS,
    );
  });
});

describe("free seats agree with their count in Arabic", () => {
  it("a declined or deleted guest's gap names its free seats with an agreeing adjective", () => {
    fc.assert(
      fc.property(count, (n) => {
        expect(ar.seatGapDeclined(n)).toBe(`اعتذر بعد تسكينه. ${freeSeats(n)} هنا.`);
        expect(ar.seatGapDeleted(n)).toBe(`حذف من القائمة بعد تسكينه. ${freeSeats(n)} هنا.`);
      }),
      RUNS,
    );
  });
});

describe("free seats read with an agreeing adjective", () => {
  it("a place to move guests to, and each session's free seats", () => {
    fc.assert(
      fc.property(count, fc.integer({ min: 1, max: 100_000 }), (free, need) => {
        fc.pre(need <= free);
        expect(ar.moveFree(free, need, table)).toBe(freeSeats(free));
        expect(ar.moveOverSession(null, free, need)).toBe(`${freeSeats(free)} ويحتاجون ${need}`);
      }),
      RUNS,
    );
  });
});

describe("a place with a word the app does not know is spoken of in neutral words", () => {
  it("no free seats is «لا مقاعد شاغرة», not the feminine «ممتلئة»; going over and a delete read neutrally", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 500 }), (need) => {
        expect(ar.moveFree(0, need, wordWithNoPlural)).toBe(`لا مقاعد شاغرة، يحتاجون ${need}`);
        expect(ar.moveFree(0, need, table)).toBe(`ممتلئة، يحتاجون ${need}`);
        expect(ar.moveOverAsk("ركن 2", "", wordWithNoPlural)).toContain("صار المكان فوق سعته");
        expect(ar.tableMovedDeleted(need, wordWithNoPlural)).toMatch(/وتم الحذف$/);
      }),
      RUNS,
    );
  });
});

describe("one table left out of a run reads in the singular", () => {
  it("in Arabic and English", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 200 }), (no) => {
        expect(ar.tablesStale([no], table)).toMatch(new RegExp(`^غير زميل الطاولة ${no} قبل قليل، فبقيت كما هي`));
        expect(en.tablesStale([no], tableEn)).toMatch(new RegExp(`^A teammate changed table ${no} a moment ago, so it was left`));
      }),
      RUNS,
    );
  });
});

describe("seats after a verb read in the accusative", () => {
  it("one seat held and two seats asked", () => {
    const ask = seatingAr.seatsBelowAsk("الطاولة 4", 2, 1, null);
    expect(ask).toContain("يشغلون مقعدا واحدا");
    expect(ask).toContain("مقاعدها مقعدين");
  });
});

describe("seat numbers list each seat, joining only seats that follow each other", () => {
  const seatsNamedByText = (text: string) =>
    text
      .replace(/[⁦-⁩]/g, "")
      .split(listSep)
      .flatMap((part) => {
        const [a, b] = part.split("-").map(Number);
        return Array.from({ length: (b ?? a!) - a! + 1 }, (_, i) => a! + i);
      });
  it("the text names exactly the seats held", () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: 1, max: 40 }), { minLength: 1, maxLength: 12 }), (seats) => {
        const nos = [...seats].sort((a, b) => a - b);
        expect(seatsNamedByText(seatText(nos.map(String)))).toEqual(nos);
      }),
      RUNS,
    );
  });
});

describe("table screens speak their hall's word", () => {
  it("a groups hall never says «طاولة»; a word the app does not know reads «الكلمة × n»", () => {
    const groups = ar.tw("مجموعة", null);
    const ring = ar.tw("حلقة", null);
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 200 }), count, (n, seats) => {
        expect(ar.hallTablesLine(n, seats, groups)).not.toContain("طاول");
        expect(groups.n(n)).toContain("مجموع");
        expect(ring.n(n)).toBe(`حلقة × ${n}`);
      }),
      RUNS,
    );
  });
});

describe("English screens name a table still named from its hall's word in English", () => {
  it("«طاولة n» is Table n and «مجموعة n» is Group n", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 200 }), (n) => {
        expect(zoneTitleIn("en", { name: `طاولة ${n}`, nameEn: null, tableNo: n }, { tableWord: "طاولة", tableWordEn: "Table" })).toBe(
          `Table ${n}`,
        );
        expect(zoneTitleIn("en", { name: `مجموعة ${n}`, nameEn: null, tableNo: n }, { tableWord: "مجموعة", tableWordEn: "Group" })).toBe(
          `Group ${n}`,
        );
      }),
      RUNS,
    );
  });
});

describe("each screen's words keep their own keys, so a later string file never replaces another screen's sentence", () => {
  const parts = {
    ar: { setupAr, peopleAr, smartAr, senderAr, autoAr, platformAr, seatingAr, shellAr, designAr },
    en: { peopleEn, smartEn, senderEn, autoEn, platformEn, seatingEn, shellEn, designEn },
  };
  for (const [lang, files] of Object.entries(parts)) {
    it(`no key is in two ${lang} string files`, () => {
      const owner = new Map<string, string>();
      const shared: string[] = [];
      for (const [file, words] of Object.entries(files)) {
        for (const key of Object.keys(words)) {
          const first = owner.get(key);
          if (first) shared.push(`${key}: ${first} and ${file}`);
          else owner.set(key, file);
        }
      }
      expect(shared).toEqual([]);
    });
  }
});
