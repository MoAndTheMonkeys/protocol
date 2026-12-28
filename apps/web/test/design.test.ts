import { readFileSync } from "node:fs";
import { readSiteSettings, sitePage } from "../build/pageShell.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CATEGORY_COLORS } from "@protocol/domain";
import { ar, en } from "./words.ts";

async function inEnglish<T>(path: string): Promise<T> {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "protocol:lang" ? "en" : null), setItem: () => undefined });
  return (await import(path)) as T;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

type Format = typeof import("../src/lib/format.ts");
type I18n = typeof import("../src/lib/i18n.ts");

describe("an English time says which end of the day", () => {
  it("English: two-digit 24-hour times, 03:10 and 15:10", async () => {
    const { fmtTime, fmtDateTime } = await inEnglish<Format>("../src/lib/format.ts");
    expect(fmtTime(new Date(2026, 11, 8, 3, 10).getTime())).toBe("03:10");
    expect(fmtTime(new Date(2026, 11, 8, 15, 10).getTime())).toBe("15:10");
    expect(fmtDateTime(new Date(2026, 11, 8, 3, 10).getTime())).toContain("03:10");
  });
  it("Arabic: the hour with «ص» or «م», Latin digits", async () => {
    vi.resetModules();
    const { fmtTime } = (await import("../src/lib/format.ts")) as Format;
    expect(fmtTime(new Date(2026, 11, 8, 3, 10).getTime())).toMatch(/^3:10\sص$/);
    expect(fmtTime(new Date(2026, 11, 8, 15, 10).getTime())).toMatch(/^3:10\sم$/);
  });
});

describe("the privacy page writes its date in Latin digits", () => {
  it("no Arabic-Indic digit anywhere on the page", () => {
    const web = new URL("../", import.meta.url);
    const html = sitePage(readFileSync(new URL("site/privacy.html", web), "utf8"), {
      ...readSiteSettings(web),
      privacyUpdated: "2026-12-12",
    });
    expect(html).not.toMatch(/[٠-٩۰-۹]/);
    expect(html).toContain("آخر تحديث: 12 ديسمبر 2026");
  });
});

describe("no count in digits at zero, and none at all when the read failed", () => {
  it("guests, confirmed guests and seats at zero are words", () => {
    for (const s of [ar, en]) {
      for (const text of [s.guestsCount(0), s.confirmedOf(0, 5).replace("5", ""), s.seatsN(0)]) expect(text, text).not.toMatch(/\d/);
    }
    expect(ar.guestsCount(0)).toBe("لا ضيوف");
    expect(ar.seatsN(0)).toBe("لا مقاعد");
    expect(ar.seatsN(3)).toBe("3 مقاعد");
    expect(en.guestsCount(2)).toBe("2 guests");
  });
  it("the people directory's line has no count while it loads or after its read failed", () => {
    for (const s of [ar, en]) {
      expect(s.peopleSub(null)).not.toMatch(/\d/);
      expect(s.peopleNarrowed(null)).not.toMatch(/\d/);
      expect(s.peopleSub(0)).not.toMatch(/\d/);
    }
    expect(ar.peopleSub(12)).toContain("12 شخصا");
    expect(en.peopleSub(1)).toContain("1 person");
  });
});

describe("a failed read says what could not load, and says try again only on its button", () => {
  it("one sentence naming the part, in both languages", () => {
    expect(ar.loadFailed(ar.loadWhat.guests)).toBe("تعذر تحميل قائمة الضيوف.");
    expect(en.loadFailed(en.loadWhat.guests)).toBe("Could not load the guest list.");
    for (const s of [ar, en]) {
      for (const what of Object.values(s.loadWhat)) {
        expect(s.loadFailed(what)).not.toContain(s.retry);
        expect(s.loadFailed(what)).not.toMatch(/حاول|try again/i);
      }
    }
    expect(Object.keys(en.loadWhat).sort()).toEqual(Object.keys(ar.loadWhat).sort());
  });
});

describe("the category colours are read out by name, not by code", () => {
  it("every offered colour has a name in Arabic and in English", () => {
    for (const c of CATEGORY_COLORS) {
      expect(ar.colorName[c], c).toBeTruthy();
      expect(en.colorName[c], c).toBeTruthy();
      expect(ar.colorName[c]).not.toMatch(/#|\d/);
    }
  });
});

describe("the top bar's report shortcut is a whole name", () => {
  it("«التقرير» and Report, not the first word of «التقرير التنفيذي» / Executive report", () => {
    expect(ar.reportShort).toBe("التقرير");
    expect(en.reportShort).toBe("Report");
  });
});

describe("a category reads in the screen's language wherever it shows", () => {
  it("English: the built-in English name of a known category stored without one", async () => {
    const { typeName } = await inEnglish<I18n>("../src/lib/i18n.ts");
    expect(typeName({ name: "كبار الشخصيات", nameEn: null })).toBe("VIPs");
    expect(typeName({ name: "كبار الشخصيات", nameEn: "Top guests" })).toBe("Top guests");
    expect(typeName({ name: "العائلة", nameEn: null })).toBe("العائلة");
  });
  it("Arabic: the Arabic name", async () => {
    vi.resetModules();
    const { typeName } = (await import("../src/lib/i18n.ts")) as I18n;
    expect(typeName({ name: "كبار الشخصيات", nameEn: "VIPs" })).toBe("كبار الشخصيات");
  });
  it("no «(sandbox)» on the Arabic channels screen", () => {
    expect(ar.waModeSandbox).not.toMatch(/[A-Za-z]/);
  });
});
