import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { findDuplicates, nameKey, normalizePhone } from "../../src/index.ts";
import { RUNS, arabicName, testMobile, typedMobile } from "./gen.ts";

const spelledAsASecondCallerTypesIt = (name: string) =>
  fc
    .tuple(fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(), fc.constantFrom("", "معالي ", "الدكتور ", "د. ", "سعادة "))
    .map(([hamza, marbuta, tashkeel, spaces, title]) => {
      let s = name;
      if (hamza) s = s.replace(/(^|\s)(\S)/g, "$1أ$2");
      if (marbuta) s = `${s}ة`;
      if (tashkeel) s = s.replace(/(\S)(\s|$)/g, "$1َ$2");
      if (spaces) s = `  ${s.replace(/ /g, "   ")} `;
      return { typed: `${title}${s}`, base: `${hamza ? name.replace(/(^|\s)(\S)/g, "$1ا$2") : name}${marbuta ? "ه" : ""}` };
    });

describe("Arabic spelling variants of one name are one person", () => {
  it("gives every spelling of a name the key of its plain spelling", () => {
    fc.assert(
      fc.property(
        arabicName.chain((n) => spelledAsASecondCallerTypesIt(n)),
        ({ typed, base }) => {
          expect(nameKey(typed)).toBe(nameKey(base));
        },
      ),
      RUNS,
    );
  });

  it("finds the existing guest when a second caller adds the same name in another spelling", () => {
    fc.assert(
      fc.property(
        arabicName.chain((n) => spelledAsASecondCallerTypesIt(n).map((r) => ({ n, r }))),
        ({ r }) => {
          const existing = [{ id: "g1", name: r.base, phone: null }];
          expect(findDuplicates({ name: r.typed }, existing).map((g) => g.id)).toEqual(["g1"]);
        },
      ),
      RUNS,
    );
  });
});

describe("phone numbers: one number, one canonical form", () => {
  it("reads every way a Saudi mobile is typed as the same 05XXXXXXXX", () => {
    fc.assert(
      fc.property(
        testMobile.chain((m) => typedMobile(m).map((typed) => ({ m, typed }))),
        ({ m, typed }) => {
          expect(normalizePhone(typed)).toBe(m);
        },
      ),
      RUNS,
    );
  });

  it("an international prefix alone is no number", () => {
    for (const typed of ["00", "+00", "00 ", "٠٠"]) expect(normalizePhone(typed)).toBe("");
  });

  it("is idempotent", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 20 }), (s) => {
        const once = normalizePhone(s);
        expect(normalizePhone(once)).toBe(once);
      }),
      RUNS,
    );
  });
});
