import fc from "fast-check";

export const RUNS = { numRuns: 150 } as const;

export const testMobile = fc.integer({ min: 0, max: 9999 }).map((n) => `052099${String(n).padStart(4, "0")}`);

const WAYS_TO_START_A_SAUDI_MOBILE = ["0", "", "+966 ", "+966", "00966", "966", "+966 0", "966 0"];
const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export const typedMobile = (canonical: string) =>
  fc
    .tuple(fc.constantFrom(...WAYS_TO_START_A_SAUDI_MOBILE), fc.boolean(), fc.constantFrom("", " ", "-"))
    .map(([prefix, inArabicIndicDigits, separator]) => {
      const withoutLeadingZero = canonical.slice(1);
      const grouped = separator
        ? [withoutLeadingZero.slice(0, 2), withoutLeadingZero.slice(2, 5), withoutLeadingZero.slice(5)].join(separator)
        : withoutLeadingZero;
      const typed = `${prefix}${grouped}`;
      return inArabicIndicDigits ? typed.replace(/\d/g, (d) => ARABIC_INDIC_DIGITS[Number(d)]!) : typed;
    });

const PLAIN_ARABIC_LETTERS_WITH_NO_SPELLING_VARIANTS = [..."بتثجحخدذرزسشصضطظعغفقكلمنهوي"];

export const arabicWord = fc
  .array(fc.constantFrom(...PLAIN_ARABIC_LETTERS_WITH_NO_SPELLING_VARIANTS), { minLength: 3, maxLength: 6 })
  .map((a) => a.join(""));

export const arabicName = fc.array(arabicWord, { minLength: 2, maxLength: 4 }).map((w) => w.join(" "));
