import { describe, expect, it } from "vitest";
import { categoryName } from "../src/index.ts";

describe("a guest category's name in a language", () => {
  it("Arabic: the stored Arabic name, whatever English name it has", () => {
    expect(categoryName({ name: "إعلام تجريبي", nameEn: "Test media" }, false)).toBe("إعلام تجريبي");
    expect(categoryName({ name: "الرعاة" }, false)).toBe("الرعاة");
  });
  it("English: the stored English name, then the built-in one, then the Arabic name", () => {
    expect(categoryName({ name: "إعلام تجريبي", nameEn: "Test media" }, true)).toBe("Test media");
    expect(categoryName({ name: "الرعاة", nameEn: null }, true)).toBe("Sponsors");
    expect(categoryName({ name: "الرعاة", nameEn: "  " }, true)).toBe("Sponsors");
    expect(categoryName({ name: "فئة خاصة تجريبية", nameEn: null }, true)).toBe("فئة خاصة تجريبية");
  });
});
