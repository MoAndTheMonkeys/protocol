import { describe, expect, it } from "vitest";
import { ar, en } from "./words.ts";

const table = ar.tw(null, null);
const tableEn = en.tw(null, null);
const wordTheAppDoesNotKnow = ar.tw("ركن", null);

describe("the table delete sheet agrees with its seated guests", () => {
  it("one guest: the singular, and «انقله»", () => {
    expect(ar.tableInUse("طاولة 4", table, 1)).toBe("في «طاولة 4» ضيف واحد مسكن. انقله إلى طاولة أخرى، أو أزله من اللوحة.");
    expect(ar.tableMoveAndDelete(table, 1)).toBe("انقله واحذف الطاولة");
    expect(ar.zoneMoveTo(1)).toBe("انقله إلى");
    expect(en.tableInUse("Table 4", tableEn, 1)).toBe(
      "Table 4 has 1 guest placed. Move the guest to another table, or take the guest off the board.",
    );
    expect(en.tableMoveAndDelete(tableEn, 1)).toBe("Move the guest and delete the table");
  });
  it("two guests: the dual, and «انقلهما»", () => {
    expect(ar.tableInUse("طاولة 5", table, 2)).toBe("في «طاولة 5» ضيفان مسكنان. انقلهما إلى طاولة أخرى، أو أزلهما من اللوحة.");
    expect(ar.tableMoveAndDelete(table, 2)).toBe("انقلهما واحذف الطاولة");
    expect(en.tableInUse("Table 5", tableEn, 2)).toBe(
      "Table 5 has 2 guests placed. Move them to another table, or take them off the board.",
    );
  });
  it("three guests and a place with no table word: the plural", () => {
    expect(ar.tableInUse("ركن 2", wordTheAppDoesNotKnow, 3)).toBe(
      "في «ركن 2» 3 ضيوف مسكنون. اختر مكانا آخر تنقلهم إليه، أو أزلهم من اللوحة.",
    );
    expect(ar.zoneMoveAndDelete(3)).toBe("انقلهم واحذف المنطقة");
    expect(en.zoneMoveAndDelete(1)).toBe("Move the guest and delete the zone");
  });
});

describe("«ب» joins the hours, as in «بيومين»", () => {
  it("the details hint and the reminder step after the invitation", () => {
    expect(ar.auDetailsHint(1)).toMatch(/^قبل الفعالية بساعة واحدة يصل/);
    expect(ar.auDetailsHint(2)).toMatch(/^قبل الفعالية بساعتين يصل/);
    expect(ar.auDetailsHint(24)).toMatch(/^قبل الفعالية بـ24 ساعة يصل/);
    expect(ar.auStepHours(2)).toBe("بعد الدعوة بساعتين");
    for (const h of [1, 2, 3, 11, 24, 48]) {
      expect(ar.auDetailsHint(h)).not.toMatch(/بـ\s/);
      expect(ar.auStepHours(h)).not.toMatch(/بـ\s/);
    }
  });
});

describe("none in words, not a zero in digits", () => {
  it("copy from an event with no names", () => {
    expect(ar.copyAdd(0)).toBe("لن يضاف أحد");
    expect(en.copyAdd(0)).toBe("No one will be added");
    expect(ar.copyAdd(1)).toBe("سيضاف ضيف واحد");
    expect(en.copyAdd(3)).toBe("3 will be added");
  });
  it("New send for an event with no guests", () => {
    for (const s of [ar, en]) {
      expect(s.showNames(0)).not.toMatch(/\d/);
      expect(s.sndDownload(0)).not.toMatch(/\d/);
    }
    expect(ar.showNames(0)).toBe("عرض الأسماء واستثناء بعضهم (لا ضيوف)");
    expect(ar.sndDownload(0)).toBe("تنزيل ملف جهة الإرسال (لا ضيوف)");
    expect(en.sndDownload(0)).toBe("Download the sender's sheet (no guests)");
    expect(ar.sndDownload(2)).toBe("تنزيل ملف جهة الإرسال (ضيفان)");
  });
  it("sender answers with no guest to call: Save, the done line, the history line and Undo", () => {
    for (const s of [ar, en]) {
      for (const text of [
        s.sndCommit(3, 0),
        s.sndCommit(0, 2),
        s.sndDone(3, 0),
        s.sndDone(0, 2),
        s.sndDone(0, 0),
        s.sndHistoryLine(3, 0),
        s.sndHistoryLine(0, 2),
        s.sndHistoryLine(0, 0),
        s.sndUndone(3, 0, 0),
        s.sndUndone(0, 2, 0),
        s.sndUndone(0, 0, 1),
      ]) {
        expect(text, text).not.toMatch(/(^|[^\d])0([^\d]|$)/);
      }
    }
    expect(ar.sndCommit(3, 0)).toBe("احفظ: 3 تغييرات");
    expect(ar.sndCommit(3, 2)).toBe("احفظ: 3 تغييرات، ضيفان للاتصال");
    expect(en.sndCommit(3, 0)).toBe("Save: 3 changes");
    expect(ar.sndDone(3, 0)).toBe("تغيرت حالة 3 ضيوف.");
    expect(ar.sndDone(3, 1)).toBe("تغيرت حالة 3 ضيوف، وأضيف وسم «يحتاج اتصالا» إلى ضيف واحد.");
    expect(en.sndDone(0, 0)).toBe("No one's status changed.");
    expect(ar.sndHistoryLine(3, 0)).toBe("تغيرت حالة 3 ضيوف");
    expect(en.sndHistoryLine(3, 0)).toBe("3 guests changed");
    expect(ar.sndUndone(3, 0, 0)).toBe("أعيدت حالة 3 ضيوف.");
    expect(ar.sndUndone(0, 0, 2)).toBe("لم يتغير شيء. بقيت تعديلات الفريق بعد الاستيراد (ضيفان).");
    expect(en.sndUndone(3, 0, 0)).toBe("3 guests back to their status.");
  });
});

describe("the dashboard's sender answers lines say none in words", () => {
  it("drops a zero part, and says so when nothing changed", () => {
    for (const s of [ar, en]) {
      for (const text of [
        s.feedAnswersImport("2", "0"),
        s.feedAnswersImport("0", "3"),
        s.feedAnswersImport("0", "0"),
        s.feedAnswersImportUndo("0"),
      ]) {
        expect(text, text).not.toMatch(/(^|[^\d])0([^\d]|$)/);
      }
    }
    expect(ar.feedAnswersImport("2", "0")).toBe("استيراد ردود جهة الإرسال: تغييران");
    expect(ar.feedAnswersImport("2", "1")).toBe("استيراد ردود جهة الإرسال: تغييران، ضيف واحد للاتصال");
    expect(ar.feedAnswersImport("0", "0")).toBe("استيراد ردود جهة الإرسال: لم تتغير حالة أحد");
    expect(en.feedAnswersImport("2", "0")).toBe("Imported the sender's answers: 2 changed");
    expect(en.feedAnswersImport("2", "3")).toBe("Imported the sender's answers: 2 changed, 3 to call");
    expect(en.feedAnswersImport("0", "0")).toBe("Imported the sender's answers: no changes");
    expect(ar.feedAnswersImportUndo("0")).toBe("تراجع عن استيراد ردود جهة الإرسال");
    expect(ar.feedAnswersImportUndo("3")).toBe("تراجع عن استيراد ردود جهة الإرسال (3 تغييرات)");
    expect(en.feedAnswersImportUndo("0")).toBe("Undid an import of the sender's answers");
  });
});
