import { describe, expect, it } from "vitest";
import {
  answersOpen,
  checkRunAt,
  fillTemplate,
  firstInvitation,
  funnel,
  heldByASheet,
  inviteStage,
  invitationLetter,
  latestByGuest,
  reach,
  whatsappText,
  RUN_AT_MAX_MS,
  type MessageView,
  type Status,
} from "../src/index.ts";

const NOW = 1_800_000_000_000;

function msg(p: Partial<MessageView> & { guestId: string }): MessageView {
  return {
    id: Math.random().toString(36).slice(2),
    channel: "whatsapp",
    kind: "invitation",
    state: "sent",
    errorCode: null,
    attempts: 1,
    batchId: null,
    createdAt: NOW,
    sentAt: NOW,
    deliveredAt: null,
    readAt: null,
    answeredAt: null,
    failedAt: null,
    ...p,
  };
}

describe("answers close with the event", () => {
  it("takes answers while a draft or active, never once closed or archived", () => {
    expect(answersOpen("active")).toBe(true);
    expect(answersOpen("draft")).toBe(true);
    expect(answersOpen(null)).toBe(true);
    expect(answersOpen("closed")).toBe(false);
    expect(answersOpen("archived")).toBe(false);
  });
});

describe("sending at a set time", () => {
  it("takes a time at least a minute ahead and at most 60 days ahead", () => {
    expect(checkRunAt(NOW + 10 * 60_000, NOW)).toEqual({ ok: true, runAt: NOW + 10 * 60_000 });
    expect(checkRunAt(String(NOW + 10 * 60_000), NOW).ok).toBe(true);
    expect(checkRunAt(NOW + 30_000, NOW)).toEqual({ ok: false, error: "run_at_past" });
    expect(checkRunAt(NOW - 1, NOW)).toEqual({ ok: false, error: "run_at_past" });
    expect(checkRunAt(NOW + RUN_AT_MAX_MS + 1, NOW)).toEqual({ ok: false, error: "run_at_too_far" });
    for (const bad of ["tomorrow", 1.5, -1, null, {}, NaN]) expect(checkRunAt(bad, NOW)).toEqual({ ok: false, error: "run_at_invalid" });
  });
});

describe("each guest's latest message", () => {
  it("keeps the newest message per guest; a reminder after an invitation wins", () => {
    const inv = msg({ guestId: "g1", state: "read", readAt: NOW + 5 });
    const rem = msg({ guestId: "g1", kind: "reminder", createdAt: NOW + 100, sentAt: NOW + 101 });
    const other = msg({ guestId: "g2", state: "failed", sentAt: null, failedAt: NOW + 3 });
    const latest = latestByGuest([inv, rem, other, msg({ guestId: "" })]);
    expect(latest.get("g1")).toBe(rem);
    expect(latest.get("g2")).toBe(other);
    expect(latest.size).toBe(2);
  });
  it("between two made at once, the one that moved last", () => {
    const a = msg({ guestId: "g1", channel: "email", state: "sent" });
    const b = msg({ guestId: "g1", state: "delivered", deliveredAt: NOW + 50 });
    expect(latestByGuest([a, b]).get("g1")).toBe(b);
    expect(latestByGuest([b, a]).get("g1")).toBe(b);
  });
});

describe("a prepared row of a sheet not handed over never stands in for a real message", () => {
  const delivered = msg({ guestId: "g1", state: "delivered", deliveredAt: NOW + 5 });
  const preparedLater = msg({ guestId: "g1", channel: "outside", state: "prepared", createdAt: NOW + 1000, sentAt: null });
  const preparedOnly = msg({ guestId: "g2", channel: "outside", state: "prepared", sentAt: null });

  it("a newer prepared row does not hide the guest's delivered invitation, in whatever order they are read", () => {
    expect(latestByGuest([delivered, preparedLater]).get("g1")).toBe(delivered);
    expect(latestByGuest([preparedLater, delivered]).get("g1")).toBe(delivered);
  });

  it("a guest whose only row is prepared keeps it for the list's pill, and is not invited yet", () => {
    expect(latestByGuest([preparedOnly, delivered, preparedLater]).get("g2")).toBe(preparedOnly);
    expect(inviteStage(preparedOnly, "not_called")).toBe("none");
    expect(inviteStage(preparedOnly, "confirmed")).toBe("none");
  });

  it("the results count the earlier invitation and count the prepared-only guest nowhere", () => {
    const latest = latestByGuest([delivered, preparedLater, preparedOnly]);
    expect(funnel(latest.values(), () => "not_called")).toEqual({
      total: 1,
      queued: 0,
      sent: 1,
      delivered: 1,
      read: 0,
      answered: 0,
      noAnswer: 1,
      failed: 0,
    });
  });
});

describe("a guest in a sheet not handed over is offered no other invitation", () => {
  const prepared = (guestId: string) => msg({ guestId, channel: "outside", state: "prepared", sentAt: null });
  const handedOver = (guestId: string) => msg({ guestId, channel: "outside", state: "sent" });
  const messages = [
    prepared("onlyInASheet"),
    handedOver("handedOver"),
    msg({ guestId: "failedThenASheet", state: "failed", sentAt: null, failedAt: NOW }),
    prepared("failedThenASheet"),
    handedOver("handedThenASheetAgain"),
    prepared("handedThenASheetAgain"),
    msg({ guestId: "byWhatsApp", state: "delivered" }),
  ];
  const held = heldByASheet(messages);
  const latest = latestByGuest(messages);
  const first = (id: string, status: Status = "not_called") => firstInvitation({ id, status }, latest, held);

  it("a sheet holds every guest with a prepared row in it, whatever else they were sent, and no guest of a handed sheet", () => {
    expect([...held].sort()).toEqual(["failedThenASheet", "handedThenASheetAgain", "onlyInASheet"]);
  });

  it("not invited yet: a guest with nothing sent is open to a first invitation, a guest only in a sheet is held by it", () => {
    expect(first("nothingSent")).toBe("open");
    expect(first("nothingSent", "tentative")).toBe("open");
    expect(first("onlyInASheet")).toBe("held_by_a_sheet");
    expect(first("onlyInASheet", "no_answer")).toBe("held_by_a_sheet");
  });

  it("a guest who answered, or was invited another way, is not among the not invited at all", () => {
    expect(first("nothingSent", "confirmed")).toBeNull();
    expect(first("onlyInASheet", "declined")).toBeNull();
    expect(first("byWhatsApp")).toBeNull();
    expect(first("handedOver")).toBeNull();
    expect(first("failedThenASheet")).toBeNull();
  });

  it("the stage and the results still read a guest only in a sheet as not invited yet", () => {
    expect(inviteStage(latest.get("onlyInASheet"), "not_called")).toBe("none");
    expect(funnel([latest.get("onlyInASheet")!], () => "not_called").total).toBe(0);
  });

  it("a send by hand leaves the sheet's guests out before any other reason, and takes the others", () => {
    const guests = [
      { id: "onlyInASheet", phone: "0525234561", email: "a@check.example" },
      { id: "failedThenASheet", phone: null, email: null },
      { id: "handedOver", phone: "0525234562", email: "b@check.example" },
      { id: "nothingSent", phone: "0525234563", email: null },
    ];
    const r = reach(guests, "whatsapp", { stopped: new Set(["onlyInASheet"]), alreadySent: new Set(["onlyInASheet"]), heldByASheet: held });
    expect(r.heldByASheet.map((g) => g.id)).toEqual(["onlyInASheet", "failedThenASheet"]);
    expect(r.send.map((g) => g.id)).toEqual(["handedOver", "nothingSent"]);
    expect([r.noAddress, r.stopped, r.already]).toEqual([[], [], []]);
    expect(reach(guests, "whatsapp", { stopped: new Set() }).heldByASheet).toEqual([]);
  });
});

describe("where a guest stands", () => {
  it("none, on its way, waiting, answered, not delivered", () => {
    expect(inviteStage(undefined, "not_called")).toBe("none");
    expect(inviteStage(msg({ guestId: "g", state: "queued" }), "not_called")).toBe("queued");
    expect(inviteStage(msg({ guestId: "g", state: "sending" }), "not_called")).toBe("queued");
    expect(inviteStage(msg({ guestId: "g", state: "read" }), "no_answer")).toBe("waiting");
    expect(inviteStage(msg({ guestId: "g", state: "answered" }), "confirmed")).toBe("answered");
    expect(inviteStage(msg({ guestId: "g", state: "delivered" }), "declined")).toBe("answered");
    expect(inviteStage(msg({ guestId: "g", state: "failed" }), "not_called")).toBe("failed");
  });
  it("counts the results: delivered includes read and answered; failures stand apart", () => {
    const status: Record<string, Status> = {
      a: "not_called",
      b: "not_called",
      c: "confirmed",
      d: "not_called",
      e: "not_called",
      f: "declined",
    };
    const list = [
      msg({ guestId: "a", state: "sent" }),
      msg({ guestId: "b", state: "delivered" }),
      msg({ guestId: "c", state: "answered" }),
      msg({ guestId: "d", state: "failed" }),
      msg({ guestId: "e", state: "queued" }),
      msg({ guestId: "f", state: "read" }),
    ];
    expect(funnel(list, (id) => status[id])).toEqual({
      total: 6,
      queued: 1,
      sent: 4,
      delivered: 3,
      read: 2,
      answered: 2,
      noAnswer: 2,
      failed: 1,
    });
  });
});

describe("whom a send reaches", () => {
  const guests = [
    { id: "1", phone: "0525234567", email: null },
    { id: "2", phone: null, email: "guest2@example.com" },
    { id: "3", phone: "0525234568", email: "guest3@example.com" },
    { id: "4", phone: "123", email: "not-an-address" },
    { id: "5", phone: "0525234569", email: null },
  ];
  it("WhatsApp: needs a usable number; stops and earlier invitations are kept apart", () => {
    const r = reach(guests, "whatsapp", { stopped: new Set(["3"]), alreadySent: new Set(["5"]) });
    expect(r.send.map((g) => g.id)).toEqual(["1"]);
    expect(r.noAddress.map((g) => g.id)).toEqual(["2", "4"]);
    expect(r.stopped.map((g) => g.id)).toEqual(["3"]);
    expect(r.already.map((g) => g.id)).toEqual(["5"]);
  });
  it("email: needs a usable address", () => {
    const r = reach(guests, "email", { stopped: new Set() });
    expect(r.send.map((g) => g.id)).toEqual(["2", "3"]);
    expect(r.noAddress.map((g) => g.id)).toEqual(["1", "4", "5"]);
  });
});

describe("the words a guest receives", () => {
  const values = { guestName: "الأستاذ ضيف تجريبي", eventName: "حفل تجريبي", answerUrl: "https://example.com/a/tok", token: "tok" };
  it("fills a template's numbered placeholders as the guest will read them", () => {
    expect(fillTemplate({ body: "دعوة {{1}} لحضور {{2}}: {{3}} {{9}}", namedParams: false }, values)).toBe(
      "دعوة الأستاذ ضيف تجريبي لحضور حفل تجريبي: https://example.com/a/tok {{9}}",
    );
  });
  it("fills named placeholders", () => {
    expect(fillTemplate({ body: "{{ guest_name }} / {{event_name}} / {{answer_link}} / {{other}}", namedParams: true }, values)).toBe(
      "الأستاذ ضيف تجريبي / حفل تجريبي / https://example.com/a/tok / {{other}}",
    );
  });
  it("an email invitation names the organisation, the event, the place and the date; a reminder says so", () => {
    const ev = { nameAr: "حفل تجريبي", startsOn: "2026-12-12", venue: "قاعة تجريبية", time: "19:30" };
    const l = invitationLetter("جهة تجريبية", "الأستاذ ضيف", ev, "invitation");
    expect(l.subject).toBe("دعوة لحضور حفل تجريبي");
    expect(l.lines).toContain("جهة تجريبية تتشرف بدعوتكم لحضور حفل تجريبي.");
    expect(l.lines).toContain("المكان: قاعة تجريبية");
    expect(l.lines).toContain("الموعد: السبت، 12 ديسمبر 2026 الساعة \u206619:30\u2069");
    expect(l.footerLabel).toBe("إيقاف رسائل جهة تجريبية");
    expect(invitationLetter("جهة", "ضيف", { ...ev, venue: null, startsOn: null }, "reminder").subject.startsWith("تذكير: ")).toBe(true);
    expect(whatsappText("جهة", "ضيف", ev, "https://example.com/a/t", "invitation")).toContain("https://example.com/a/t");
  });
  it("no em or en dashes in anything a guest reads", () => {
    const ev = { nameAr: "حفل", startsOn: "2026-12-12", venue: "قاعة" };
    const all = [
      JSON.stringify(invitationLetter("جهة", "ضيف", ev, "invitation")),
      JSON.stringify(invitationLetter("جهة", "ضيف", ev, "reminder")),
      whatsappText("جهة", "ضيف", ev, "x", "reminder"),
    ];
    for (const text of all) expect(/[\u2013\u2014]/.test(text)).toBe(false);
  });
});
