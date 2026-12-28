import { describe, expect, it } from "vitest";
import { arrivalTotal, doorCounts, doorSearch } from "../src/lib/door.ts";
import { rebaseDraft } from "../src/lib/draft.ts";
import { entry } from "./doorEntry.ts";

describe("the door adds the people coming in now to those already in", () => {
  it("3 of 4 in, then 1 comes in: 4 of 4, never the 1 alone", () => {
    expect(arrivalTotal(3, 1, 4)).toBe(4);
    expect(arrivalTotal(0, 3, 4)).toBe(3);
    expect(arrivalTotal(2, 1, 12)).toBe(3);
  });

  it("never more than the party", () => {
    expect(arrivalTotal(3, 5, 4)).toBe(4);
    expect(arrivalTotal(4, 1, 4)).toBe(4);
  });
});

describe("the door's counts include a guest with no seat who came in", () => {
  it("one confirmed guest with no seat admitted: one guest in, their seats in", () => {
    const c = doorCounts({ entries: [entry("a", 2, 0), entry("b", 1, 0)], noSeat: [entry("c", 3, 3)] });
    expect(c.guests).toBe(3);
    expect(c.guestsIn).toBe(1);
    expect(c.seats).toBe(6);
    expect(c.seatsIn).toBe(3);
  });
});

describe("the door search folds names as the guest list does", () => {
  const amal = entry("d", 1, 0, { name: "أمل التجريبية", last4: "4821" });
  it("a plain alef finds a hamza", () => {
    expect(doorSearch("امل")(amal)).toBe(true);
    expect(doorSearch("امل التجريبيه")(amal)).toBe(true);
    expect(doorSearch("أمل")(amal)).toBe(true);
  });
  it("the last 4 digits, in Latin or Arabic digits", () => {
    expect(doorSearch("4821")(amal)).toBe(true);
    expect(doorSearch("٤٨٢١")(amal)).toBe(true);
    expect(doorSearch("9999")(amal)).toBe(false);
  });
});

describe("a save a teammate got to first keeps only what was typed", () => {
  const was = { name: "طاولة 8", seats: "10", label: "" };
  const theirs = { name: "طاولة 8", seats: "11", label: "" };
  it("the typed name stays; the seats show the teammate's 11, not the 10 the form began with", () => {
    expect(rebaseDraft({ ...was, name: "طاولة المسودة" }, was, theirs)).toEqual({ name: "طاولة المسودة", seats: "11", label: "" });
  });
  it("a field both changed keeps what this person typed; nothing typed shows theirs", () => {
    expect(rebaseDraft({ ...was, seats: "150" }, was, theirs)).toEqual({ ...theirs, seats: "150" });
    expect(rebaseDraft(was, was, theirs)).toEqual(theirs);
  });
});
