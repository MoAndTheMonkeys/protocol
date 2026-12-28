import { describe, expect, it } from "vitest";
import type { Guest } from "@protocol/domain";
import { ar, en } from "./words.ts";
import {
  allSample,
  answerLine,
  answerSource,
  changedBy,
  conflictFields,
  guestSearch,
  lineBy,
  phoneSearch,
  rowView,
  sortGuests,
  statusNotSaved,
} from "../src/lib/guestList.ts";

const T = 1_800_000_000_000;
const guest = (o: Partial<Guest> & { id: string; name: string }): Guest => ({
  eventId: "e1",
  honorific: null,
  position: null,
  entity: null,
  phone: null,
  email: null,
  typeId: null,
  status: "not_called",
  sessionId: null,
  seats: 1,
  stars: 0,
  notes: null,
  answerVia: null,
  details: {},
  version: 1,
  deleted: false,
  updatedAt: T,
  updatedByName: null,
  needsCall: false,
  ...o,
});

describe("a phone typed with +966 and spaces finds the guest", () => {
  const g = guest({ id: "g1", name: "ضيف تجريبي", phone: "0525001234" });
  it("every way of writing the same number finds the guest", () => {
    for (const q of [
      "0525001234",
      "+966 52 500 1234",
      "+966525001234",
      "00966 52 500 1234",
      "52 500 1234",
      "٠٥٢٥٠٠١٢٣٤",
      "052-500-1234",
      "1234",
    ]) {
      expect([q, guestSearch(q)(g)]).toEqual([q, true]);
    }
  });
  it("another number and words that match nothing find nothing; words still search names", () => {
    expect(guestSearch("+966 52 599 8888")(g)).toBe(false);
    expect(guestSearch("أحمد")(g)).toBe(false);
    expect(guestSearch("تجريبي")(g)).toBe(true);
    expect(phoneSearch("تجريبي")).toBeNull();
    expect(phoneSearch("+966")).toBeNull();
  });
});

describe("the list's order can be changed; importance first stays the default", () => {
  const list = [
    guest({ id: "a", name: "بدر", stars: 1, updatedAt: T + 3 }),
    guest({ id: "b", name: "أحمد", stars: 5, updatedAt: T + 1 }),
    guest({ id: "c", name: "جمال", stars: 3, updatedAt: T + 2 }),
  ];
  it("importance first by default, by name, and recently changed first", () => {
    expect(sortGuests(list).map((g) => g.id)).toEqual(["b", "c", "a"]);
    expect(sortGuests(list, "name").map((g) => g.id)).toEqual(["b", "a", "c"]);
    expect(sortGuests(list, "recent").map((g) => g.id)).toEqual(["a", "c", "b"]);
  });
});

describe("a status the team set reads as the team's, in words", () => {
  it("caller (and the sample's phone) is the team; the link, WhatsApp, email and the outside sender are the guest", () => {
    expect(["caller", "phone"].map(answerSource)).toEqual(["team", "team"]);
    expect(["link", "whatsapp", "email", "sender"].map(answerSource)).toEqual(["guest", "guest", "guest", "guest"]);
    expect(answerSource(null)).toBeNull();
  });
  for (const [lang, s] of [
    ["ar", ar],
    ["en", en],
  ] as const) {
    it(`${lang}: the team's change names the member, never the guest, never the raw key`, () => {
      for (const via of ["caller", "phone"]) {
        for (const member of ["ريم المنسقة", null]) {
          const line = answerLine(s, via, member);
          expect(line).not.toMatch(/caller|phone/);
          expect(line).not.toContain(lang === "ar" ? "الضيف نفسه" : "by the guest");
          expect(line).toContain(lang === "ar" ? "الفريق" : "the team");
          if (member) expect(line).toContain(member);
        }
      }
      expect(answerLine(s, "link", "ريم المنسقة")).toBe(s.answeredBy(s.viaName.link!));
    });
  }
  it("a history line (the dashboard's latest updates): no channel is a member's change; the guest's channels are the guest's", () => {
    expect(lineBy({ via: null, userName: "ريم المنسقة" })).toEqual({ by: "team", member: "ريم المنسقة" });
    expect(lineBy({ via: null, userName: null })).toEqual({ by: "team", member: null });
    expect(lineBy({ userName: "ريم المنسقة" })).toEqual({ by: "team", member: "ريم المنسقة" });
    for (const via of ["link", "whatsapp", "email", "sender"]) expect(lineBy({ via, userName: "ضيف تجريبي" })).toEqual({ by: "guest" });
  });
});

describe("a guest's own answer that came in meanwhile is named as the guest's and shown whole", () => {
  const answered = guest({
    id: "g1",
    honorific: "الأستاذ",
    name: "ماجد التجريبي",
    status: "confirmed",
    seats: 2,
    sessionId: "s1",
    answerVia: "link",
    updatedByName: "الأستاذ ماجد التجريبي",
  });
  it("the guest's answer through the link or WhatsApp is the guest's; a status a member set after it is the team's", () => {
    expect(changedBy(answered)).toBe("guest");
    expect(changedBy({ ...answered, answerVia: "whatsapp" })).toBe("guest");
    expect(changedBy({ ...answered, updatedByName: "ريم المنسقة" }, answered)).toBe("team");
    expect(changedBy({ ...answered, answerVia: "caller", updatedByName: "ريم المنسقة" })).toBe("team");
  });
  it("the sheet compares the guest's status, seats and session, and the team's change field by field", () => {
    expect(conflictFields({ status: "declined" }, "guest", true)).toEqual(["status", "seats", "sessionId"]);
    expect(conflictFields({ status: "declined" }, "guest", false)).toEqual(["status", "seats"]);
    expect(conflictFields({ notes: "x", status: "declined" }, "guest", true)).toEqual(["status", "seats", "sessionId", "notes"]);
    expect(conflictFields({ status: "declined" }, "team", true)).toEqual(["status"]);
  });
  it("its words name the guest and the safe choice keeps the guest's answer", () => {
    for (const s of [ar, en]) {
      expect(s.theirsGuest).not.toBe(s.theirs);
      expect(s.keepGuest).not.toBe(s.keepTheirs);
      expect(s.conflictGuestTitle).not.toBe(s.conflictTitle);
    }
    expect(ar.theirsGuest).toBe("رد الضيف");
    expect(ar.conflictGuestStatus(ar.viaName.link!, "مؤكد", "يعتذر")).toContain("الضيف نفسه عبر رابط الرد");
  });
});

describe("a note saved after the guest's answer does not hide the answer", () => {
  const shown = guest({ id: "g1", honorific: "الأستاذ", name: "ماجد التجريبي", version: 1 });
  const answered = {
    ...shown,
    status: "confirmed" as const,
    seats: 2,
    sessionId: "s1",
    answerVia: "link",
    updatedByName: "الأستاذ ماجد التجريبي",
    version: 2,
  };
  const noted = { ...answered, notes: "ملاحظة الزميل", updatedByName: "سالم المدير", version: 3 };

  it("the status the save ran into is the guest's own answer, though a teammate touched the row last", () => {
    expect(changedBy(noted, shown)).toBe("guest");
    expect(conflictFields({ status: "declined" }, changedBy(noted, shown), true)).toEqual(["status", "seats", "sessionId"]);
  });
  it("by WhatsApp too; and with nothing known of the row shown, the status the guest set is the guest's", () => {
    expect(changedBy({ ...noted, answerVia: "whatsapp" }, shown)).toBe("guest");
    expect(changedBy(noted)).toBe("guest");
  });
  it("an answer the screen already showed, or a status a member set after the answer, is the team's", () => {
    expect(changedBy(noted, answered)).toBe("team");
    expect(changedBy({ ...noted, status: "tentative", answerVia: "caller", version: 4 }, shown)).toBe("team");
    expect(changedBy({ ...shown, notes: "ملاحظة الزميل", updatedByName: "سالم المدير", version: 2 }, shown)).toBe("team");
  });
});

describe("a status that did not land says so beside the status buttons, with both values", () => {
  const base = guest({ id: "g1", name: "ضيف" });
  it("a conflict and a failure on the status are told; other saves are left to the row's own line", () => {
    expect(statusNotSaved({ state: "conflict", current: { ...base, status: "confirmed" }, mine: { status: "declined" } })).toEqual({
      kind: "conflict",
      mine: "declined",
    });
    expect(statusNotSaved({ state: "failed", changes: { status: "tentative" }, base })).toEqual({ kind: "failed", mine: "tentative" });
    expect(statusNotSaved({ state: "conflict", current: base, mine: { seats: 3 } })).toBeNull();
    expect(statusNotSaved({ state: "closed", changes: { status: "declined" } })).toBeNull();
    expect(statusNotSaved(undefined)).toBeNull();
  });
  it("the line names both values and keeps the words the conflict sheet opens with", () => {
    expect(ar.conflictStatus("مؤكد", "يعتذر")).toContain(ar.conflictTitle);
    expect(ar.conflictStatus("مؤكد", "يعتذر")).toMatch(/«مؤكد».*«يعتذر»/);
    expect(en.conflictStatus("Confirmed", "Declined")).toContain(en.conflictTitle);
    expect(ar.statusNotSaved("مبدئي")).toContain("«مبدئي»");
  });
});

describe("what an open row offers", () => {
  it("a closed event shows saved notes read only; an open one edits them", () => {
    expect(rowView("admin", true, { notes: "ملاحظة محفوظة" }, 2).notes).toBe("read");
    expect(rowView("coordinator", true, { notes: "ملاحظة محفوظة" }, 2).notes).toBe("read");
    expect(rowView("admin", true, { notes: null }, 2).notes).toBeNull();
    expect(rowView("admin", false, { notes: "ملاحظة محفوظة" }, 2).notes).toBe("edit");
  });
  it("admins and event managers change a guest's category on an open event; callers and closed events do not", () => {
    expect(rowView("admin", false, { notes: null }, 2).category).toBe(true);
    expect(rowView("manager", false, { notes: null }, 2).category).toBe(true);
    expect(rowView("coordinator", false, { notes: null }, 2).category).toBe(false);
    expect(rowView("admin", true, { notes: null }, 2).category).toBe(false);
    expect(rowView("admin", false, { notes: null }, 0).category).toBe(false);
  });
});

describe("the sample-data line only where everything is sample data", () => {
  it("a sample event, or a list whose every event is one; never a real event or a mixed list", () => {
    expect(allSample([{ isSample: true }])).toBe(true);
    expect(allSample([{ isSample: false }])).toBe(false);
    expect(allSample([{ isSample: true }, { isSample: false }])).toBe(false);
    expect(allSample([])).toBe(false);
    expect(allSample(undefined)).toBe(false);
  });
});

describe("the words of two buttons", () => {
  it("the more button says what it does and how many, in Arabic counts", () => {
    expect(ar.moreNames(146)).toBe("أظهر 146 اسما آخر");
    expect(ar.moreNames(1)).toBe("أظهر اسما واحدا آخر");
    expect(ar.moreNames(2)).toBe("أظهر اسمين آخرين");
    expect(ar.moreNames(5)).toBe("أظهر 5 أسماء أخرى");
    expect(ar.moreNames(150)).toBe("أظهر 150 اسما آخر");
    expect(en.moreNames(146)).toBe("Show 146 more names");
  });
  it("the duplicate override is true whether the name is the same or only similar", () => {
    expect(ar.dupAddAnyway).not.toContain("الاسم مختلف");
    expect(ar.dupAddAnyway).toContain("شخص آخر");
  });
});
