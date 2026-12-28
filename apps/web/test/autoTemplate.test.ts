import { describe, expect, it } from "vitest";
import { automaticTemplate } from "../src/lib/autoTemplate.ts";

const suggested = { name: "approved_invitation", language: "ar" };

describe("the first automatic WhatsApp setup", () => {
  it("uses the approved template when the operator made no choice", () => {
    expect(automaticTemplate({ choice: undefined, suggested })).toEqual(suggested);
  });

  it("preserves a saved or explicitly cleared choice", () => {
    const choice = { name: "another_approved_invitation", language: "en" };
    expect(automaticTemplate({ choice, suggested })).toEqual(choice);
    expect(automaticTemplate({ choice: null, suggested })).toBeNull();
    expect(automaticTemplate({ choice: undefined, suggested: null })).toBeNull();
  });
});
