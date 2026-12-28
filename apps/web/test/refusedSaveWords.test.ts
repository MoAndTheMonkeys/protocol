import { describe, expect, it } from "vitest";
import { autoAr } from "../src/strings-auto.ts";
import { autoEn } from "../src/strings-auto-en.ts";
import { setupAr } from "../src/strings-setup.ts";
import { setupEn } from "../src/strings-setup-en.ts";

describe("a refused save of the automatic rules names the teammate and says nothing was saved", () => {
  it("in Arabic and English, with or without a name", () => {
    expect(autoAr.auStale("بدر (تجريبي)")).toContain("عدل بدر (تجريبي) قواعد الإرسال التلقائي");
    expect(autoAr.auStale("")).toContain("عدل زميل");
    expect(autoAr.auStale("")).toContain("فلم يحفظ تعديلك");
    expect(autoEn.auStale("Badr (test)")).toMatch(
      /^Badr \(test\) changed the automatic sending rules meanwhile, so your change was not saved/,
    );
    expect(autoEn.auStale("")).toMatch(/^A teammate changed/);
  });
});

describe("a refused session delete says what holds the session and what to do first", () => {
  it("places only", () => {
    expect(setupAr.sessionSeated(2, 0)).toBe("فيها ضيفان على لوحة الجلوس. أنزل من فيها عن لوحة الجلوس قبل حذفها.");
    expect(setupEn.sessionSeated(2, 0)).toBe(
      "It has 2 guests on the seating board, so it cannot be deleted. First take them off the seating board.",
    );
  });
  it("arrivals only", () => {
    expect(setupAr.sessionSeated(0, 1)).toBe("فيها حضور ضيف واحد مسجل عند الباب. ألغ تسجيل الحضور عند الباب قبل حذفها.");
    expect(setupEn.sessionSeated(0, 1)).toBe(
      "It has 1 guest marked arrived at the door, so it cannot be deleted. First undo their arrival at the door.",
    );
  });
  it("both", () => {
    expect(setupAr.sessionSeated(3, 2)).toBe(
      "فيها 3 ضيوف على لوحة الجلوس وحضور ضيفين مسجل عند الباب. أنزل من فيها عن لوحة الجلوس وألغ تسجيل الحضور عند الباب قبل حذفها.",
    );
    expect(setupEn.sessionSeated(3, 2)).toBe(
      "It has 3 guests on the seating board and 2 guests marked arrived at the door, so it cannot be deleted. First take them off the seating board and undo their arrival at the door.",
    );
  });
});
