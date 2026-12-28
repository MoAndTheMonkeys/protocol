import { describe, expect, it } from "vitest";
import {
  ANSWER_NOTE_MAX,
  DELETED_EVENT_RETENTION_DAYS,
  answerPatch,
  cleanAnswerNote,
  cleanSession,
  cleanTime,
  daysLeft,
  detailErrorKey,
  exportRows,
  foldLine,
  icsEvent,
  icsText,
  isRestorable,
  missingRequired,
  needsSecondFactor,
  platformNeedsSecondFactor,
  purgeAt,
  purgeCutoff,
  sameName,
  sessionRemoval,
  utf8Bytes,
  type DetailDef,
} from "../src/index.ts";

const DAY = 86_400_000;
const NUL = String.fromCharCode(0);

describe("our own team passes the authenticator step for the console", () => {
  it("owners and support need it; nobody else does", () => {
    expect(platformNeedsSecondFactor("owner")).toBe(true);
    expect(platformNeedsSecondFactor("support")).toBe(true);
    expect(platformNeedsSecondFactor(null)).toBe(false);
    expect(platformNeedsSecondFactor(undefined)).toBe(false);
    expect(platformNeedsSecondFactor("admin" as never)).toBe(false);
  });
  it("the organisation rule is unchanged: admins only", () => {
    expect(needsSecondFactor("admin")).toBe(true);
    expect(needsSecondFactor("manager")).toBe(false);
  });
});

describe("deleted events are kept 30 days", () => {
  const deletedAt = Date.UTC(2026, 11, 1, 10);
  it("can be restored until 30 days have passed", () => {
    expect(DELETED_EVENT_RETENTION_DAYS).toBe(30);
    expect(purgeAt(deletedAt)).toBe(deletedAt + 30 * DAY);
    expect(isRestorable(deletedAt, deletedAt + 29 * DAY)).toBe(true);
    expect(isRestorable(deletedAt, deletedAt + 30 * DAY - 1)).toBe(true);
    expect(isRestorable(deletedAt, deletedAt + 30 * DAY)).toBe(false);
    expect(isRestorable(null, deletedAt)).toBe(false);
  });
  it("the purge takes events deleted before the cutoff", () => {
    const now = deletedAt + 31 * DAY;
    expect(deletedAt < purgeCutoff(now)).toBe(true);
    expect(deletedAt + 2 * DAY < purgeCutoff(now)).toBe(false);
  });
  it("counts whole days left", () => {
    expect(daysLeft(deletedAt, deletedAt)).toBe(30);
    expect(daysLeft(deletedAt, deletedAt + 29.5 * DAY)).toBe(0);
    expect(daysLeft(deletedAt, deletedAt + 40 * DAY)).toBe(0);
  });
});

const def = (id: string, key: string, extra: Partial<DetailDef> = {}): DetailDef => ({
  id,
  key,
  labelAr: key,
  labelEn: key.toUpperCase(),
  kind: "text",
  choices: [],
  required: false,
  show: { list: false, filter: false, import: true, report: false },
  sort: 0,
  archived: false,
  ...extra,
});

describe("the export carries the event's guest details", () => {
  const guests = [
    {
      honorific: null,
      name: "اسم أ",
      position: null,
      entity: null,
      phone: "0520000001",
      email: "a@x.test",
      typeId: null,
      status: "confirmed",
      sessionId: null,
      seats: 2,
      stars: 3,
      notes: null,
      details: { d1: "أهل العروس", d2: true, d3: 4, d4: "هاتفه 0521234567" },
    },
    {
      honorific: null,
      name: "اسم ب",
      position: null,
      entity: null,
      phone: null,
      email: null,
      typeId: null,
      status: "declined",
      sessionId: null,
      seats: 1,
      stars: 0,
      notes: null,
      details: null,
    },
  ];
  const details = [
    def("d1", "side", { kind: "choice", choices: ["أهل العروس"] }),
    def("d2", "parking", { kind: "yesno" }),
    def("d3", "count", { kind: "number" }),
    def("d4", "companions"),
  ];
  const base = { typeName: () => undefined, sessionName: () => undefined, statusName: (s: string) => s };

  it("one column per detail switched on, in the event's order, with typed values", () => {
    const r = exportRows(guests, { ...base, withPhones: true, details });
    expect(r.detailColumns.map((c) => c.id)).toEqual(["d1", "d2", "d3", "d4"]);
    expect(r.detailColumns[0]).toEqual({ id: "d1", labelAr: "side", labelEn: "SIDE", kind: "choice" });
    expect(r.rows[0]!.details).toEqual(["أهل العروس", true, 4, "هاتفه 0521234567"]);
    expect(r.rows[1]!.details).toEqual(["", "", "", ""]);
  });

  it("without phones, a number typed into a text detail is hidden like a note", () => {
    const r = exportRows(guests, { ...base, withPhones: false, details });
    expect(r.columns).not.toContain("phone");
    expect(r.rows[0]!.details![3]).toBe("هاتفه [phone]");
    expect(r.rows[0]!.details![2]).toBe(4);
  });

  it("an event with no details keeps the old shape", () => {
    const r = exportRows(guests, { ...base, withPhones: false });
    expect(r.detailColumns).toEqual([]);
    expect(r.rows[0]!.details).toBeUndefined();
  });
});

describe("the assistant's add asks for required details", () => {
  const defs = [
    def("a", "side", { required: true }),
    def("b", "zone"),
    def("c", "old", { required: true, archived: true }),
    def("d", "plate", { required: true }),
  ];
  it("lists the required details without a value", () => {
    expect(missingRequired(defs, {}).map((d) => d.id)).toEqual(["a", "d"]);
    expect(missingRequired(defs, { a: "x" }).map((d) => d.id)).toEqual(["d"]);
    expect(missingRequired(defs, { a: "x", d: false }).map((d) => d.id)).toEqual([]);
    expect(missingRequired(defs, { a: "", d: null }).map((d) => d.id)).toEqual(["a", "d"]);
    expect(missingRequired(defs, null).map((d) => d.id)).toEqual(["a", "d"]);
  });
  it("reads the detail from the server's error", () => {
    expect(detailErrorKey("detail_required:side")).toEqual({ kind: "required", key: "side" });
    expect(detailErrorKey("detail_invalid:arrival_date")).toEqual({ kind: "invalid", key: "arrival_date" });
    expect(detailErrorKey("duplicate")).toBe(null);
    expect(detailErrorKey(undefined)).toBe(null);
  });
});

describe("sessions in the event's settings", () => {
  it("takes a name and an optional time", () => {
    expect(cleanSession({ name: "  العشاء  " }, [], sameName)).toEqual({ ok: true, session: { name: "العشاء", startsAt: null } });
    expect(cleanSession({ name: "الحفل", startsAt: "7:30" }, [], sameName)).toEqual({
      ok: true,
      session: { name: "الحفل", startsAt: "07:30" },
    });
    expect(cleanSession({ name: "الحفل", startsAt: "" }, [], sameName)).toEqual({ ok: true, session: { name: "الحفل", startsAt: null } });
  });
  it("refuses an empty name, a bad time and a name the event already has", () => {
    expect(cleanSession({ name: " " }, [], sameName)).toEqual({ ok: false, error: "name_required" });
    expect(cleanSession({ name: "الحفل", startsAt: "25:00" }, [], sameName)).toEqual({ ok: false, error: "time_invalid" });
    expect(cleanSession({ name: "الاستقبال" }, ["الأستقبال"], sameName)).toEqual({ ok: false, error: "name_taken" });
    expect(cleanSession(null, [], sameName)).toEqual({ ok: false, error: "name_required" });
  });
  it("reads times", () => {
    expect(cleanTime("19:05")).toBe("19:05");
    expect(cleanTime("9:60")).toBe(null);
    expect(cleanTime("noon")).toBe(null);
  });
  it("a session with guests, places or arrivals cannot be removed", () => {
    expect(sessionRemoval({ guests: 0, places: 0, arrivals: 0 })).toEqual({ ok: true });
    expect(sessionRemoval({ guests: 3, places: 2, arrivals: 1 })).toEqual({ ok: false, error: "session_in_use", guests: 3 });
    expect(sessionRemoval({ guests: 0, places: 2, arrivals: 0 })).toEqual({ ok: false, error: "session_seated", places: 2, arrivals: 0 });
    expect(sessionRemoval({ guests: 0, places: 0, arrivals: 1 })).toEqual({ ok: false, error: "session_seated", places: 0, arrivals: 1 });
  });
});

describe("the answer page: a session, and a note with a decline", () => {
  const guest = { status: "not_called" as const, seats: 2, sessionId: "s1" };
  const allowed = ["s1", "s2"];
  it("attending may choose one of the event's sessions", () => {
    expect(answerPatch(guest, "attend", 1, 2, { id: "s2", allowed })).toEqual({
      ok: true,
      patch: { seats: 1, sessionId: "s2", status: "confirmed" },
    });
    expect(answerPatch(guest, "attend", null, 2, { id: "s1", allowed })).toEqual({ ok: true, patch: { status: "confirmed" } });
    expect(answerPatch(guest, "attend", null, 2, { id: "s9", allowed })).toEqual({ ok: false, error: "session_invalid" });
  });
  it("no session given keeps the one the guest had", () => {
    expect(answerPatch(guest, "attend", null, 2, { id: null, allowed })).toEqual({ ok: true, patch: { status: "confirmed" } });
    expect(answerPatch(guest, "attend", null, 2)).toEqual({ ok: true, patch: { status: "confirmed" } });
  });
  it("a session sent while choosing is off is refused", () => {
    expect(answerPatch(guest, "attend", null, 2, { id: "s1", allowed: [] })).toEqual({ ok: false, error: "session_invalid" });
  });
  it("declining never touches the session", () => {
    expect(answerPatch(guest, "decline", null, 2, { id: "s2", allowed })).toEqual({ ok: true, patch: { status: "declined" } });
  });
  it("cleans the note", () => {
    expect(cleanAnswerNote(`  أعتذر لسفري،${NUL} وأتمنى لكم حفلا سعيدا  `)).toBe("أعتذر لسفري، وأتمنى لكم حفلا سعيدا");
    expect(cleanAnswerNote("   ")).toBe(null);
    expect(cleanAnswerNote(42)).toBe(null);
    expect(cleanAnswerNote("a\n\n\n\nb")).toBe("a\n\nb");
    expect(cleanAnswerNote("x".repeat(900))!.length).toBe(ANSWER_NOTE_MAX);
  });
});

describe("add to calendar", () => {
  const stamp = new Date(Date.UTC(2026, 11, 5, 9, 0, 0));
  it("an all-day entry when there is no time", () => {
    const ics = icsEvent({ uid: "g1-e1@answer", title: "حفل زفاف (تجريبي)", date: "2026-12-31", venue: "قاعة النموذج, الرياض", stamp })!;
    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20270101\r\n");
    expect(ics).toContain("LOCATION:قاعة النموذج\\, الرياض\r\n");
    expect(ics).toContain("DTSTAMP:20261205T090000Z");
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
  it("a timed entry at the session's local hour, two hours long", () => {
    const ics = icsEvent({ uid: "u", title: "Gala", date: "2026-12-12", time: "23:30", stamp })!;
    expect(ics).toContain("DTSTART:20261212T233000\r\n");
    expect(ics).toContain("DTEND:20261213T013000\r\n");
  });
  it("no date, no file", () => {
    expect(icsEvent({ uid: "u", title: "x", date: null, stamp })).toBe(null);
    expect(icsEvent({ uid: "u", title: "x", date: "12/12/2026", stamp })).toBe(null);
  });
  it("escapes and folds as RFC 5545 asks", () => {
    expect(icsText("a, b; c\\d\ne")).toBe("a\\, b\\; c\\\\d\\ne");
    const long = "SUMMARY:" + "ع".repeat(60);
    const folded = foldLine(long);
    for (const part of folded.split("\r\n")) expect([...part].reduce((n, ch) => n + utf8Bytes(ch), 0)).toBeLessThanOrEqual(75);
    expect(folded.split("\r\n ").join("")).toBe(long);
  });
});
