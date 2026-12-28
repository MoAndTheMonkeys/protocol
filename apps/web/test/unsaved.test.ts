import { describe, expect, it } from "vitest";
import type { Guest } from "@protocol/domain";
import { keepUnsaved, type SaveState } from "../src/lib/unsaved.ts";

const base = { id: "g1", version: 3 } as Guest;
const theirs = { id: "g1", version: 5 } as Guest;
const saved: SaveState = { state: "saved", at: 1 };
const failedNote: SaveState = { state: "failed", changes: { notes: "كرسي متحرك" }, base };

describe("a change that did not save stays until it is sent again or dropped", () => {
  it("another field that saves leaves the failed note waiting", () => {
    expect(keepUnsaved(failedNote, { status: "confirmed" }, saved)).toEqual(failedNote);
  });

  it("the same field saved again is done", () => {
    expect(keepUnsaved(failedNote, { notes: "كرسي" }, saved)).toEqual(saved);
  });

  it("a second failure waits together with the first, from the older reading", () => {
    const now: SaveState = { state: "failed", changes: { status: "declined" }, base: theirs };
    expect(keepUnsaved(failedNote, { status: "declined" }, now)).toEqual({
      state: "failed",
      changes: { notes: "كرسي متحرك", status: "declined" },
      base,
    });
  });

  it("a teammate's conflict stays open when another field saves", () => {
    const conflict: SaveState = { state: "conflict", current: theirs, mine: { status: "declined", details: { a: "1", b: "2" } }, base };
    expect(keepUnsaved(conflict, { status: "confirmed", details: { a: "3" } }, saved)).toEqual({
      ...conflict,
      mine: { details: { b: "2" } },
    });
  });
});
