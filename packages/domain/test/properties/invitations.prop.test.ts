import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cardForSession, DEFAULT_CARD_LAYOUT, detailsLetter, invitationLetter } from "../../src/index.ts";
import { RUNS, arabicName, arabicWord } from "./gen.ts";

const pad = (n: number) => String(n).padStart(2, "0");
const sessionStartHHMM = fc.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 })).map(([h, m]) => `${pad(h)}:${pad(m)}`);
const isoDay = fc
  .date({ min: new Date("2026-01-01T00:00:00Z"), max: new Date("2030-12-31T00:00:00Z"), noInvalidDate: true })
  .map((d) => d.toISOString().slice(0, 10));

const sessionsWithDistinctIdsSomeUntimed = fc.uniqueArray(
  fc.record({ id: fc.constantFrom("s1", "s2", "s3", "s4", "s5"), startsAt: fc.option(sessionStartHHMM, { nil: null }) }),
  {
    minLength: 1,
    maxLength: 5,
    selector: (x) => x.id,
  },
);

describe("a card shows the time of the guest's own session", () => {
  it("takes the selected session's start, else the guest's own, and the design's time only when that session has none, changing nothing else", () => {
    fc.assert(
      fc.property(
        sessionsWithDistinctIdsSomeUntimed,
        sessionStartHHMM,
        fc.option(fc.constantFrom("s1", "s2", "s3", "s4", "s5", "gone"), { nil: null }),
        fc.option(fc.constantFrom("s1", "s2", "s3", "s4", "s5", "gone"), { nil: null }),
        (list, designTime, selected, own) => {
          const layout = { ...DEFAULT_CARD_LAYOUT, date: "2026-12-20", time: designTime };
          const chosen = list.find((x) => x.id === (selected ?? own));
          const card = cardForSession(layout, list, selected, own);
          expect(card.time).toBe(chosen?.startsAt ?? designTime);
          expect({ ...card, time: designTime }).toEqual(layout);
          expect(layout.time).toBe(designTime);
        },
      ),
      RUNS,
    );
  });
});

const ARABIC_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const appointmentOf = (lines: readonly string[]) => lines.find((l) => l.startsWith("الموعد: "));

describe("guest emails show a readable date and time in the guest's language", () => {
  it("an invitation or reminder writes the day in Arabic words with its year and the time isolated left to right, never the ISO date", () => {
    fc.assert(
      fc.property(
        isoDay,
        fc.option(sessionStartHHMM, { nil: null }),
        fc.constantFrom<"invitation" | "reminder">("invitation", "reminder"),
        arabicName,
        (day, time, kind, name) => {
          const l = invitationLetter("جهة تجريبية", name, { nameAr: "حفل تجريبي", startsOn: day, venue: null, time }, kind);
          const line = appointmentOf(l.lines);
          expect(line).toBeDefined();
          expect(line).not.toMatch(/\d{4}-\d{2}-\d{2}/);
          expect(line).toContain(day.slice(0, 4));
          expect(ARABIC_MONTHS.some((m) => line!.includes(m))).toBe(true);
          if (time) expect(line).toContain(`الساعة ⁦${time}⁩`);
          else expect(line).not.toContain("الساعة");
        },
      ),
      RUNS,
    );
  });

  it("the details letter writes the same appointment and says «حضوركم في» the event", () => {
    fc.assert(
      fc.property(isoDay, fc.option(sessionStartHHMM, { nil: null }), arabicWord, (day, time, event) => {
        const nameAr = `حفل ${event}`;
        const facts = { nameAr, startsOn: day, time, venue: null, mapUrl: null, seats: 1, session: null };
        const l = detailsLetter("جهة تجريبية", "ضيف تجريبي", facts);
        expect(l.lines).toContain(`جهة تجريبية يسعدها حضوركم في ${nameAr}. هذه تفاصيل الحضور:`);
        const invitation = invitationLetter("جهة تجريبية", "ضيف تجريبي", { nameAr, startsOn: day, venue: null, time }, "invitation");
        expect(appointmentOf(l.lines)).toBe(appointmentOf(invitation.lines));
        expect(appointmentOf(l.lines)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      }),
      RUNS,
    );
  });
});
