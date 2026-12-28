import { describe, expect, it } from "vitest";
import { STANDARD_STATUS_WORDS, STANDARD_STATUS_WORDS_EN } from "@protocol/domain";
import { ar, en } from "./words.ts";

describe("the standard status words", () => {
  it("are the same on the screens and on the server", () => {
    expect(ar.status).toEqual(STANDARD_STATUS_WORDS);
    expect(en.status).toEqual(STANDARD_STATUS_WORDS_EN);
  });
});
