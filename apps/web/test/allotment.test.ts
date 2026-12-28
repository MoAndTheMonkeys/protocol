import { describe, expect, it, vi } from "vitest";
import type { Guest } from "@protocol/domain";
import { ar, en } from "./words.ts";
import { aboveAllotment, keepAllotment } from "../src/lib/guestList.ts";

vi.hoisted(function libDataReadsWindowAsItLoads() {
  (globalThis as { window?: unknown }).window ??= globalThis;
});
const { withPatch } = await import("../src/lib/data.ts");

const guest = (o: Partial<Guest>): Guest => ({
  id: "g1",
  eventId: "e1",
  honorific: null,
  name: "ضيف تجريبي",
  position: null,
  entity: null,
  phone: null,
  email: null,
  typeId: null,
  status: "confirmed",
  sessionId: null,
  seats: 5,
  stars: 0,
  notes: null,
  answerVia: "link",
  details: {},
  version: 3,
  deleted: false,
  updatedAt: 1,
  updatedByName: null,
  needsCall: false,
  ...o,
});

describe("a guest confirmed above the allotment", () => {
  it("is a confirmed guest with more seats than the links allow; no link, or not confirmed, is not", () => {
    expect(aboveAllotment(guest({ allotment: 3 }))).toBe(3);
    expect(aboveAllotment(guest({ allotment: 5 }))).toBeNull();
    expect(aboveAllotment(guest({ allotment: 6, seats: 2 }))).toBeNull();
    expect(aboveAllotment(guest({ allotment: null }))).toBeNull();
    expect(aboveAllotment(guest({}))).toBeNull();
    for (const status of ["declined", "tentative", "no_answer", "not_called"] as const)
      expect(aboveAllotment(guest({ status, allotment: 3 }))).toBeNull();
  });

  it("a save's row keeps the allotment on screen, and a team seat edit moves it as the server moves the links", () => {
    const shown = guest({ allotment: 3 });
    const saved = guest({ version: 4, notes: "ملاحظة تجريبية" });
    expect(keepAllotment(saved, shown).allotment).toBe(3);
    expect(keepAllotment(guest({ allotment: 4 }), shown).allotment).toBe(4);
    expect(keepAllotment(saved, undefined).allotment).toBeUndefined();
    expect(withPatch(shown, { seats: 4 })).toMatchObject({ seats: 4, allotment: 4 });
    expect(aboveAllotment(withPatch(shown, { seats: 4 }))).toBeNull();
    expect(withPatch(shown, { notes: "ملاحظة" }).allotment).toBe(3);
    expect(withPatch(guest({ allotment: null }), { seats: 4 }).allotment, "a guest with no link").toBeNull();
  });

  it("a stale seat edit's conflict row takes the server's allotment, so no false warning", () => {
    const optimistic = withPatch(guest({ seats: 2, allotment: 3 }), { seats: 4 });
    expect(optimistic.allotment).toBe(4);
    const theirs = guest({ seats: 6, version: 4, allotment: 6 });
    const shown = keepAllotment(theirs, optimistic);
    expect(shown).toMatchObject({ seats: 6, allotment: 6 });
    expect(aboveAllotment(shown)).toBeNull();
    const withoutTheServersAllotment: Guest = { ...theirs };
    delete withoutTheServersAllotment.allotment;
    expect(aboveAllotment(keepAllotment(withoutTheServersAllotment, optimistic))).toBe(4);
  });

  for (const [lang, s] of [
    ["ar", ar],
    ["en", en],
  ] as const) {
    it(`${lang}: the row says the allotment and the card both numbers, in words`, () => {
      expect(s.aboveAllotment(3)).toContain(lang === "ar" ? "3 مقاعد" : "3 seats");
      expect(s.aboveAllotment(1)).toBe(lang === "ar" ? "المخصص مقعد واحد فقط" : "Only 1 seat allotted");
      const line = s.aboveAllotmentLine(5, 3);
      expect(line).toContain(lang === "ar" ? "5 مقاعد" : "5 seats");
      expect(line).toContain(lang === "ar" ? "3 مقاعد" : "3 seats");
      expect(line).not.toMatch(/[–—]/);
    });
  }
});
