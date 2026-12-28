import { describe, expect, it } from "vitest";
import { ar, en } from "./words.ts";
import { failReasonOf } from "../src/lib/failText.ts";

const EN_OR_EM_DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

it("uses words for the dual and empty counts in invitations and cards", () => {
  expect(ar.cardsFiles(2, 300)).toBe("ملفان، حتى 300 صفحة في كل ملف");
  expect(ar.auStepDays(2)).toBe("قبل الفعالية بيومين، الساعة 10:00");
  expect(ar.answeredLine(0, 0)).toContain("أكد الحضور: لا ضيوف، واعتذر: لا ضيوف");
  expect(en.answeredLine(0, 0)).toContain("none attending, none declined");
});

function texts(v: unknown, path = ""): [string, string][] {
  if (typeof v === "string") return [[path, v]];
  if (typeof v === "function") {
    try {
      const out = (v as (...a: unknown[]) => unknown)(3, 5, 7, 9);
      return typeof out === "string" ? [[path, out]] : [];
    } catch {
      return [];
    }
  }
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => texts(x, path ? `${path}.${k}` : k));
  return [];
}

describe("WhatsApp's refusals read as a reason and a next step", () => {
  for (const [lang, s] of [
    ["ar", ar],
    ["en", en],
  ] as const) {
    it(`${lang}: each code has its own words, not the generic failure`, () => {
      for (const code of ["131049", "131050", "130472"]) {
        expect(s.failReason[code], code).toBeTruthy();
        expect(s.failReason[code]).not.toBe(s.failOther);
        expect(failReasonOf(s, { errorCode: code })).toBe(s.failReason[code]);
      }
    });
  }

  it("131049 names WhatsApp's limit on marketing messages for this guest and, with no retry to come, promises none", () => {
    for (const s of [ar.failReason["131049"]!, ar.failHeldDue]) {
      expect(s).toContain("حجب واتساب الرسالة مؤقتا بسبب الحد المفروض على رسائل التسويق لهذا الضيف");
      expect(s).toContain("اتصلوا");
      expect(s).toContain("البريد");
    }
    expect(en.failReason["131049"]).toMatch(/limit on marketing messages/);
    expect(en.failReason["131049"]).toMatch(/Call the guest or use email/);
    const promisesNoRetry = "the plain words (a closed or started event, an answered guest) promise no retry";
    expect(ar.failReason["131049"], promisesNoRetry).not.toContain("يعيد بروتوكول");
    expect(en.failReason["131049"], promisesNoRetry).not.toMatch(/Protocol/);
    expect(failReasonOf(ar, { errorCode: "131049", heldRetry: null })).toBe(ar.failReason["131049"]);
    expect(failReasonOf(en, { errorCode: "131049" })).toBe(en.failReason["131049"]);
  });

  it("131049 with a retry to come promises it, after a day, unless the guest answers", () => {
    expect(ar.failHeldDue).toContain("يعيد بروتوكول المحاولة مرة واحدة تلقائيا بعد يوم");
    expect(ar.failHeldDue).toContain("ما لم يرد الضيف");
    expect(en.failHeldDue).toMatch(/Protocol tries once more by itself after a day unless the guest answers first/);
    expect(en.failHeldDue).toMatch(/call the guest or use email/);
  });

  it("131050 says the guest opted out of marketing from this WhatsApp sender, and to call or email", () => {
    expect(ar.failReason["131050"]).toContain("رسائل التسويق من هذا المرسل في واتساب");
    expect(ar.failReason["131050"]).toContain("اتصلوا");
    expect(en.failReason["131050"]).toMatch(/turned off marketing messages from this WhatsApp sender/);
    expect(en.failReason["131050"]).toMatch(/Call them or use email/);
  });

  it("130472 names Meta's test group and offers email or a call", () => {
    expect(ar.failReason["130472"]).toContain("تجربة");
    expect(en.failReason["130472"]).toMatch(/Meta test group.*email or a call/);
  });

  for (const [lang, s] of [
    ["ar", ar],
    ["en", en],
  ] as const) {
    it(`${lang}: the first message reads by its retry's real state (to come, on its way, tried); a retry held back again says to call or email`, () => {
      expect(failReasonOf(s, { errorCode: "131049", heldRetry: "due" })).toBe(s.failHeldDue);
      expect(failReasonOf(s, { errorCode: "131049", heldRetry: "queued" })).toBe(s.failHeldQueued);
      expect(failReasonOf(s, { errorCode: "131049", heldRetry: "tried" })).toBe(s.failHeldRetried);
      expect(failReasonOf(s, { errorCode: "131049", auto: "retry" })).toBe(s.failHeldAgain);
      expect(failReasonOf(s, { errorCode: "131049", auto: "retry", heldRetry: "tried" })).toBe(s.failHeldAgain);
      expect(new Set([s.failReason["131049"], s.failHeldDue, s.failHeldQueued, s.failHeldRetried, s.failHeldAgain]).size).toBe(5);
      expect(failReasonOf(s, { errorCode: "131050", heldRetry: "tried" }), "only 131049 is ever retried").toBe(s.failReason["131050"]);
      expect(failReasonOf(s, { errorCode: "unknown_code" })).toBe(s.failOther);
      expect(failReasonOf(s, { errorCode: null })).toBe(s.failOther);
      expect(s.retryTag).toBeTruthy();
      expect(s.auRuleName.retry).toBeTruthy();
    });
  }
  it("the retry's words say what happened", () => {
    expect(en.failHeldQueued).toMatch(/trying again now/);
    expect(ar.failHeldQueued).toContain("يعيد بروتوكول المحاولة الآن");
    expect(en.failHeldRetried).toMatch(/tried again a day later/);
    expect(ar.failHeldRetried).toContain("فأعاد بروتوكول المحاولة بعد يوم");
    expect(en.failHeldAgain).toMatch(/again.*Call the guest or use email/);
    expect(ar.failHeldAgain).toContain("مرة أخرى");
  });
});
describe("house style", () => {
  const sources = import.meta.glob("../src/strings*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  it("no em or en dash in any string file", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(5);
    for (const [file, src] of Object.entries(sources)) expect(EN_OR_EM_DASH.test(src), file).toBe(false);
  });
  for (const [lang, s] of [
    ["ar", ar],
    ["en", en],
  ] as const) {
    it(`${lang}: no em or en dash in any string`, () => {
      const bad = texts(s)
        .filter(([, x]) => EN_OR_EM_DASH.test(x))
        .map(([k]) => k);
      expect(bad).toEqual([]);
    });
  }
});
