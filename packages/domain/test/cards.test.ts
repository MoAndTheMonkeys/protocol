import { describe, expect, it } from "vitest";
import { cardForSession, DEFAULT_CARD_LAYOUT } from "../src/cards.ts";

const layout = { ...DEFAULT_CARD_LAYOUT, date: "2026-12-20", time: "18:00" };
const sessions = [
  { id: "am", startsAt: "10:00" },
  { id: "pm", startsAt: "19:30" },
  { id: "untimed", startsAt: null },
];

describe("personalised cards", () => {
  it("uses each guest's own session for a combined PDF", () => {
    expect(cardForSession(layout, sessions, null, "am").time).toBe("10:00");
    expect(cardForSession(layout, sessions, null, "pm").time).toBe("19:30");
    expect(layout.time).toBe("18:00");
  });

  it("uses the chosen session, including guests placed there with a different RSVP session", () => {
    expect(cardForSession(layout, sessions, "am", "pm").time).toBe("10:00");
    expect(cardForSession(layout, sessions, "am", null).time).toBe("10:00");
  });

  it("keeps the design time when the matched session has no start time", () => {
    expect(cardForSession(layout, sessions, "untimed", "am").time).toBe("18:00");
    expect(cardForSession(layout, sessions, null, null).time).toBe("18:00");
  });
});
