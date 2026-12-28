import { describe, expect, it } from "vitest";
import { cleanStatusWords, STANDARD_STATUS_WORDS, STANDARD_STATUS_WORDS_EN } from "../src/index.ts";

describe("the organisation's own status words", () => {
  it("does not store a status's standard English word as the organisation's own", () => {
    const fromEnglishScreen = {
      not_called: "Not called",
      no_answer: "no answer",
      confirmed: "Attending",
      declined: "Declined",
      tentative: "Tentative",
    };
    expect(cleanStatusWords(fromEnglishScreen, STANDARD_STATUS_WORDS, STANDARD_STATUS_WORDS_EN)).toEqual({
      ok: true,
      words: { confirmed: "Attending" },
    });
  });

  it("keeps the Arabic words an admin changed, and drops the standard Arabic ones", () => {
    const words = { not_called: "لم يتم الاتصال", no_answer: "لم يرد", confirmed: "سيحضر", declined: "يعتذر", tentative: "مبدئي" };
    expect(cleanStatusWords(words, STANDARD_STATUS_WORDS, STANDARD_STATUS_WORDS_EN)).toEqual({
      ok: true,
      words: { no_answer: "لم يرد", confirmed: "سيحضر" },
    });
  });

  it("knows the English screens' standard words", () => {
    expect(STANDARD_STATUS_WORDS_EN).toEqual({
      not_called: "Not called",
      no_answer: "No answer",
      confirmed: "Confirmed",
      declined: "Declined",
      tentative: "Tentative",
    });
  });
});
