import { describe, expect, it } from "vitest";
import { daysUntil, eventStats, homeOverview, isUpcoming, nextSteps, type EventStats, type StatRow } from "../src/index.ts";

const TODAY = "2026-12-07";

const ev = (id: string, p: Partial<Omit<EventStats, "byStatus" | "invites" | "guestCount" | "confirmedCount">> = {}) => ({
  id,
  nameAr: `فعالية ${id}`,
  nameEn: null,
  startsOn: "2026-12-20",
  venue: null,
  status: "active" as const,
  isSample: false,
  ...p,
});

const row = (eventId: string, status: string, state: string | null, guests: number, seats = guests): StatRow => ({
  eventId,
  status,
  state,
  guests,
  seats,
});

describe("an event's counts from the grouped read", () => {
  const rows = [
    row("e1", "confirmed", "answered", 3, 7),
    row("e1", "confirmed", "delivered", 2, 2),
    row("e1", "confirmed", null, 1, 4),
    row("e1", "no_answer", "read", 4),
    row("e1", "not_called", "sent", 5),
    row("e1", "not_called", "queued", 2),
    row("e1", "declined", "failed", 1),
    row("e1", "not_called", null, 6),
    row("e1", "not_called", "prepared", 3),
    row("e1", "confirmed", "prepared", 1, 2),
    row("e2", "confirmed", null, 9),
    row("e_other", "confirmed", null, 50),
  ];

  it("counts guests and seats by status, and the invitation progress as the results page does", () => {
    const [e1] = eventStats([ev("e1")], rows, true);
    expect(e1!.guestCount).toBe(28);
    expect(e1!.confirmedCount).toBe(7);
    expect(e1!.byStatus.confirmed).toEqual({ guests: 7, seats: 15 });
    expect(e1!.byStatus.not_called).toEqual({ guests: 16, seats: 16 });
    expect(e1!.byStatus.tentative).toEqual({ guests: 0, seats: 0 });
    expect(e1!.invites).toEqual({ messaged: 17, sent: 14, delivered: 9, answered: 5, failed: 1 });
  });

  it("lists exactly the events given, in their order, with nothing from other events", () => {
    const out = eventStats([ev("e2"), ev("e1"), ev("e3")], rows, true);
    expect(out.map((e) => [e.id, e.guestCount])).toEqual([
      ["e2", 9],
      ["e1", 28],
      ["e3", 0],
    ]);
  });

  it("gives no invitation figures to a role that does not read messages", () => {
    expect(eventStats([ev("e1")], rows, false)[0]!.invites).toBeNull();
  });

  it("ignores a status it does not know", () => {
    expect(eventStats([ev("e1")], [row("e1", "maybe", null, 3)], true)[0]!.guestCount).toBe(0);
  });
});

describe("days to an event", () => {
  it("counts whole days, today being 0 and the past negative", () => {
    expect(daysUntil("2026-12-07", TODAY)).toBe(0);
    expect(daysUntil("2026-12-08", TODAY)).toBe(1);
    expect(daysUntil("2027-01-06", TODAY)).toBe(30);
    expect(daysUntil("2026-12-01", TODAY)).toBe(-6);
    expect(daysUntil(null, TODAY)).toBeNull();
    expect(daysUntil("next week", TODAY)).toBeNull();
  });

  it("calls an open event ahead when it is today, later or not dated; never a closed one", () => {
    expect(isUpcoming({ status: "active", startsOn: TODAY }, TODAY)).toBe(true);
    expect(isUpcoming({ status: "draft", startsOn: null }, TODAY)).toBe(true);
    expect(isUpcoming({ status: "active", startsOn: "2026-12-06" }, TODAY)).toBe(false);
    expect(isUpcoming({ status: "closed", startsOn: "2027-02-01" }, TODAY)).toBe(false);
    expect(isUpcoming({ status: "archived", startsOn: null }, TODAY)).toBe(false);
  });
});

describe("the home overview", () => {
  const stats = eventStats(
    [
      ev("later", { startsOn: "2027-01-10" }),
      ev("undated", { startsOn: null }),
      ev("soon", { startsOn: "2026-12-09" }),
      ev("past", { startsOn: "2026-11-30" }),
      ev("closed", { startsOn: "2026-12-30", status: "closed" }),
      ev("sample", { startsOn: "2026-12-28", isSample: true }),
    ],
    [
      row("later", "confirmed", null, 10, 15),
      row("later", "tentative", null, 2),
      row("soon", "no_answer", null, 4),
      row("soon", "declined", null, 1),
      row("undated", "not_called", null, 3),
      row("past", "confirmed", null, 100),
      row("closed", "confirmed", null, 100),
      row("sample", "confirmed", null, 180),
    ],
    true,
  );

  it("puts the events ahead soonest first with undated ones last, and the rest latest first", () => {
    const o = homeOverview(stats, TODAY, true);
    expect(o.upcoming.map((e) => e.id)).toEqual(["soon", "sample", "later", "undated"]);
    expect(o.earlier.map((e) => e.id)).toEqual(["closed", "past"]);
  });

  it("totals only the real events ahead, leaving out the sample, the past and the closed", () => {
    const { totals } = homeOverview(stats, TODAY, true);
    expect(totals).toMatchObject({
      events: 3,
      guests: 20,
      confirmed: 10,
      pending: 9,
      declined: 1,
      confirmedSeats: 15,
      fromSample: false,
      sampleLeftOut: true,
    });
    expect(totals.byStatus.tentative.guests).toBe(2);
  });

  it("says nothing about the sample when none is ahead", () => {
    expect(
      homeOverview(
        stats.filter((e) => e.id !== "sample"),
        TODAY,
        true,
      ).totals.sampleLeftOut,
    ).toBe(false);
  });

  it("drops the invitation figures when the person's current role does not read messages, though the counts were read with them", () => {
    const withInvites = stats.map((e) => ({ ...e, invites: { messaged: 4, sent: 3, delivered: 2, answered: 1, failed: 1 } }));
    const o = homeOverview(withInvites, TODAY, false);
    expect([...o.upcoming, ...o.earlier].map((e) => e.invites)).toEqual(Array(6).fill(null));
    expect(o.totals.guests).toBe(20);
    expect(homeOverview(withInvites, TODAY, true).upcoming[0]!.invites).toEqual({
      messaged: 4,
      sent: 3,
      delivered: 2,
      answered: 1,
      failed: 1,
    });
  });

  it("shows the sample's numbers while it is the only event ahead", () => {
    const { totals } = homeOverview(
      stats.filter((e) => e.id === "sample" || e.id === "past"),
      TODAY,
      true,
    );
    expect(totals).toMatchObject({ events: 1, guests: 180, confirmed: 180, fromSample: true, sampleLeftOut: false });
  });

  it("is empty for an organisation without events", () => {
    const o = homeOverview([], TODAY, true);
    expect(o.upcoming).toEqual([]);
    expect(o.totals).toMatchObject({ events: 0, guests: 0, fromSample: false });
  });
});

describe("what needs the team now", () => {
  const of = (o: Partial<EventStats>, rows: StatRow[]) => eventStats([ev("e1", o)], rows, true);
  const kinds = (events: EventStats[], role: Parameters<typeof nextSteps>[2] = "admin") =>
    nextSteps(events, TODAY, role).map((x) => [x.kind, x.count]);
  const busy = [row("e1", "not_called", null, 5), row("e1", "no_answer", "failed", 3), row("e1", "tentative", null, 2)];

  it("on the event's day: the door first, then what did not arrive, who to call and who still owes an answer", () => {
    expect(kinds(of({ startsOn: TODAY }, busy))).toEqual([
      ["door", 10],
      ["undelivered", 3],
      ["to_call", 5],
      ["waiting", 5],
    ]);
  });

  it("asks for late answers from seven days before the event, not earlier", () => {
    expect(kinds(of({ startsOn: "2026-12-14" }, busy))).toContainEqual(["waiting", 5]);
    expect(kinds(of({ startsOn: "2026-12-15" }, busy)).map(([kind]) => kind)).toEqual(["undelivered", "to_call"]);
  });

  it("asks for a date and a guest list where there is none", () => {
    expect(kinds(of({ startsOn: null }, []))).toEqual([
      ["no_date", 1],
      ["no_guests", 1],
    ]);
  });

  it("asks nothing when every guest has answered and every message arrived", () => {
    expect(kinds(of({}, [row("e1", "confirmed", "answered", 4), row("e1", "declined", null, 1)]))).toEqual([]);
  });

  it("offers each role only the steps it may take", () => {
    expect(kinds(of({ startsOn: null }, []), "coordinator")).toEqual([]);
    expect(kinds(of({ startsOn: TODAY }, busy), "client")).toEqual([]);
  });
});
