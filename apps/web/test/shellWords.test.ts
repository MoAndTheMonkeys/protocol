import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { RUNS } from "../../../packages/domain/test/properties/gen.ts";
import { ar, en } from "./words.ts";

const count = fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 2500 }));
const ZERO_WRITTEN_AS_A_DIGIT = /(^|\D)0(\D|$)/;
const lang = fc.constantFrom("ar", "en");
const wordsIn = (l: string) => (l === "ar" ? ar : en);

type ArabicCountForms = { one: string; two: string; few: string; many: string; other: string };
function arabicCountAgreeingWithItsNoun(n: number, f: ArabicCountForms): string {
  if (n === 1) return f.one;
  if (n === 2) return f.two;
  const r = n % 100;
  return `${n} ${r >= 3 && r <= 10 ? f.few : r >= 11 ? f.many : f.other}`;
}
const holdsAsWholeWords = (text: string, part: string) =>
  new RegExp(`(^|[^\\p{L}])${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\p{L}]|$)`, "u").test(text);

const GUEST: ArabicCountForms = { one: "ضيف واحد", two: "ضيفان", few: "ضيوف", many: "ضيفا", other: "ضيف" };
const COUNTS: { name: string; text: (n: number) => string; forms: ArabicCountForms }[] = [
  { name: "guests", text: ar.guestsCount, forms: GUEST },
  {
    name: "the guests an event's confirmed are counted from",
    text: (n) => ar.confirmedOf(3, n),
    forms: { ...GUEST, two: "ضيفين" },
  },
  { name: "seats", text: ar.seatsN, forms: { one: "مقعد واحد", two: "مقعدان", few: "مقاعد", many: "مقعدا", other: "مقعد" } },
  {
    name: "guests placed in a hall",
    text: (n) => ar.hallInUse("القاعة الكبرى", n),
    forms: { one: "ضيف واحد مسكن", two: "ضيفان مسكنان", few: "ضيوف مسكنون", many: "ضيفا مسكنا", other: "ضيف مسكن" },
  },
  {
    name: "guests placed in a zone",
    text: (n) => ar.zoneInUse("المنطقة أ", n),
    forms: { one: "ضيف واحد مسكن", two: "ضيفان مسكنان", few: "ضيوف مسكنون", many: "ضيفا مسكنا", other: "ضيف مسكن" },
  },
  {
    name: "guests put on the board (the object)",
    text: (n) => ar.seatPutOn(n, 1),
    forms: { one: "ضيفا واحدا", two: "ضيفين", few: "ضيوف", many: "ضيفا", other: "ضيف" },
  },
  { name: "guests to seat (after a verbal noun)", text: (n) => ar.seatTapZone(n, 1, null), forms: { ...GUEST, two: "ضيفين" } },
  {
    name: "card files",
    text: (n) => ar.cardsFiles(n, 50),
    forms: { one: "ملف واحد", two: "ملفان", few: "ملفات", many: "ملفا", other: "ملف" },
  },
  {
    name: "people still to come",
    text: ar.doorLeftAsk,
    forms: { one: "شخص واحد", two: "شخصان", few: "أشخاص", many: "شخصا", other: "شخص" },
  },
];

describe("Arabic counts agree with their noun, and a zero count is said in words", () => {
  it("every count reads the form its number takes, one and two in words", () => {
    fc.assert(
      fc.property(fc.constantFrom(...COUNTS.map((c) => c.name)), fc.integer({ min: 1, max: 2500 }), (name, n) => {
        const { text, forms } = COUNTS.find((c) => c.name === name)!;
        const said = text(n);
        expect(holdsAsWholeWords(said, arabicCountAgreeingWithItsNoun(n, forms)), `${name} at ${n}: ${said}`).toBe(true);
        if (n <= 2) expect(said, `${name} at ${n}`).not.toMatch(new RegExp(`(^|\\D)${n}(\\D|$)`));
      }),
      RUNS,
    );
  });

  it("a deleted hall or zone names its guests with the pronoun of their number", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 2500 }), (n) => {
        const them = n === 1 ? "ه" : n === 2 ? "هما" : "هم";
        expect(holdsAsWholeWords(ar.hallInUse("القاعة الكبرى", n), `يزيل${them}`), `${n}`).toBe(true);
        expect(holdsAsWholeWords(ar.zoneInUse("المنطقة أ", n), `انقل${them}`), `${n}`).toBe(true);
      }),
      RUNS,
    );
  });

  it("guests, confirmed guests, seats and the people directory say none in words, in both languages", () => {
    fc.assert(
      fc.property(lang, count, (l, n) => {
        const s = wordsIn(l);
        for (const said of [s.guestsCount(n), s.confirmedOf(n, Math.max(1, n)), s.seatsN(n), s.peopleSub(n), s.peopleNarrowed(n)])
          expect(said, `${n}: ${said}`).not.toMatch(ZERO_WRITTEN_AS_A_DIGIT);
      }),
      RUNS,
    );
  });
});

describe("the home and report figures", () => {
  it("say none in words, in both languages, whatever the counts", () => {
    fc.assert(
      fc.property(lang, count, count, count, count, (l, confirmed, declined, pending, confirmedSeats) => {
        const s = wordsIn(l);
        const totalGuests = confirmed + declined + pending;
        const seats = confirmed ? Math.max(confirmed, confirmedSeats) : 0;
        for (const said of [
          s.reportLead({ totalGuests, confirmed, confirmedSeats: seats, declined, pending }),
          s.confirmedOf(confirmed, Math.max(1, totalGuests)),
          s.homeSeats(seats),
          s.dashOfGuests(totalGuests, "50%"),
          s.dashOfSeats(seats),
        ])
          expect(said, said).not.toMatch(ZERO_WRITTEN_AS_A_DIGIT);
      }),
      RUNS,
    );
  });

  it("the report opens with one sentence a leader can repeat", () => {
    const figures = { totalGuests: 180, confirmed: 75, confirmedSeats: 185, declined: 17, pending: 88 };
    expect(wordsIn("ar").reportLead(figures)).toBe(
      "أكد الحضور 75 ضيفا من أصل 180، بإجمالي 185 مقعدا. اعتذر 17 ضيفا. ما زال 88 ضيفا بانتظار الرد.",
    );
    expect(wordsIn("en").reportLead(figures)).toBe(
      "75 of 180 guests confirmed attendance, taking 185 seats. 17 guests declined. 88 guests still to answer.",
    );
  });
});

describe("a zero count is said in words on the import, sender answers and dashboard lines", () => {
  it("no line shows a zero in digits, and a line where nothing changed still says so", () => {
    fc.assert(
      fc.property(lang, count, count, count, (l, n, f, k) => {
        const s = wordsIn(l);
        const lines = [
          s.copyAdd(n),
          s.showNames(n),
          s.sndDownload(n),
          s.sndDone(n, f),
          s.sndHistoryLine(n, f),
          s.sndUndone(n, f, k),
          s.feedAnswersImport(String(n), String(f)),
          s.feedAnswersImportUndo(String(n)),
          ...(n || f ? [s.sndCommit(n, f)] : []),
        ];
        for (const said of lines) {
          expect(said, `${n}, ${f}, ${k}: ${said}`).not.toMatch(ZERO_WRITTEN_AS_A_DIGIT);
          expect(said.trim()).not.toBe("");
        }
      }),
      RUNS,
    );
  });
});

const pageHeaders = new Map(
  readFileSync(new URL("../headers.txt", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => /^\s+\S+:/.test(l))
    .map((l) => {
      const at = l.indexOf(":");
      return [l.slice(0, at).trim().toLowerCase(), l.slice(at + 1).trim()] as const;
    }),
);
const policy = new Map(
  (pageHeaders.get("content-security-policy") ?? "")
    .split(";")
    .map((d) => d.trim().split(/\s+/))
    .filter((d) => d[0])
    .map(([name, ...sources]) => [name!, sources] as const),
);

describe("the page policy allows styles only from the app's own files", () => {
  it("style-src is 'self' alone, and the static pages carry no inline style it would refuse", () => {
    expect(policy.get("style-src")).toEqual(["'self'"]);
    for (const page of ["site/about.html", "site/privacy.html", "index.html"]) {
      const html = readFileSync(new URL(`../${page}`, import.meta.url), "utf8");
      expect(html, page).not.toMatch(/<style[\s>]/i);
      expect(html, page).not.toMatch(/\sstyle\s*=/i);
    }
  });
});

describe("pages send Cross-Origin-Opener-Policy same-origin", () => {
  it("the pages' headers hold it for every page", () => {
    expect(
      readFileSync(new URL("../headers.txt", import.meta.url), "utf8")
        .split("\n")[0]
        ?.trim(),
    ).toBe("/*");
    expect(pageHeaders.get("cross-origin-opener-policy")).toBe("same-origin");
  });
});

describe("the page policy sets object-src 'none'", () => {
  it("object-src is 'none' of its own, not left to default-src", () => {
    expect(policy.get("object-src")).toEqual(["'none'"]);
  });
});
