import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@protocol/domain";
import { ar, en } from "./words.ts";

describe("the door's sheet and counts in words", () => {
  it("the sheet asks for the people still to come", () => {
    expect(ar.doorLeftAsk(1)).toBe("بقي شخص واحد من الدعوة. كم شخصا يدخل الآن؟");
    expect(ar.doorLeftAsk(2)).toContain("بقي شخصان");
    expect(ar.doorInNow(3, 4)).toBe("حضر 3 من 4");
    expect(ar.doorInNow(4, 4)).toBe("حضر الجميع");
    expect(en.doorLeftAsk(1)).toBe("1 person still to come. How many are coming in now?");
    expect(en.doorInNow(3, 4)).toBe("3 of 4 in");
  });

  it("the note says plainly what the counts take in", () => {
    expect(ar.doorCountsWithNoSeat(1)).toBe("الأعداد تشمل المؤكدين بلا مقعد بعد: ضيف واحد");
    expect(en.doorCountsWithNoSeat(3)).toBe("Counts include confirmed guests with no seat yet: 3 guests");
  });
});

describe("a reversed run of tables says why Apply is off", () => {
  it("names the order", () => {
    expect(ar.tablesRangeReversed).toBe("الرقم الأول أكبر من الأخير. اكتب الأصغر أولا.");
    expect(en.tablesRangeReversed).toMatch(/smaller number first/);
  });
});

describe("Arabic counts on the board, the halls and the door", () => {
  it("two guests as the object: «ضع ضيفين» and «اسحب ضيفين»", () => {
    expect(ar.seatPutOn(2, 11)).toBe("ضع ضيفين (11 مقعدا) على اللوحة");
    expect(ar.seatDragHint(2, 8, null)).toBe("اسحب ضيفين (8 مقاعد) إلى منطقة، أو اضغط على المنطقة");
    expect(ar.seatTapZone(2, 8, null)).toContain("لتسكين ضيفين");
  });

  it("one seated guest in the singular", () => {
    expect(ar.hallInUse("طاولة الشرف", 1)).toBe("في «طاولة الشرف» ضيف واحد مسكن. حذفها يزيله من اللوحة.");
    expect(ar.hallInUse("طاولة الشرف", 2)).toBe("في «طاولة الشرف» ضيفان مسكنان. حذفها يزيلهما من اللوحة.");
    expect(ar.hallInUse("طاولة الشرف", 5)).toBe("في «طاولة الشرف» 5 ضيوف مسكنون. حذفها يزيلهم من اللوحة.");
    expect(ar.zoneInUse("الصف الأول", 1)).toBe("في «الصف الأول» ضيف واحد مسكن. انقله إلى منطقة أخرى، أو أزله من اللوحة.");
  });

  it("the door's empty counts in words", () => {
    expect(ar.doorNoneIn).toBe("لم يحضر أحد بعد");
    expect(en.doorNoneIn).toBe("Nobody in yet");
    expect(ar.doorAllIn).toBe("حضر الجميع");
  });
});

describe("the declined-after-seated chip reads at 4.5:1", () => {
  const css = readFileSync(new URL("../src/styles-seating.css", import.meta.url), "utf8");
  const root = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  const colour = (name: string) => new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`).exec(root)![1]!;

  it("the struck name is not faded", () => {
    const rule = /\.sx-name\.gap s\s*\{([^}]*)\}/.exec(css)![1]!;
    expect(rule).not.toMatch(/opacity/);
  });

  it("the chip's text colour on both of its stripes is at least 4.5:1 (no client colour in it)", () => {
    const rule = /\.sx-name\.gap\s*\{([^}]*)\}/.exec(css)![1]!;
    expect(rule).toMatch(/color:\s*var\(--color-danger-text\)/);
    expect(rule).not.toMatch(/--c\b|--color-primary|--color-secondary/);
    const text = colour("color-danger-text");
    expect(contrastRatio(text, colour("color-danger-bg"))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(text, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
  });
});
