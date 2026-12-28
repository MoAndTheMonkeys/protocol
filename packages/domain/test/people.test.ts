import { describe, expect, it } from "vitest";
import {
  can,
  cleanPersonPatch,
  copiedFields,
  COPY_DEFAULTS,
  directoryOrder,
  entityKey,
  fillBlanks,
  groupForBackfill,
  guestChangesFromPersonEdit,
  historyCounts,
  matchesDirectory,
  matchPerson,
  nameKey,
  openForPersonEdit,
  planCopy,
  riyadhToday,
  type BackfillGuest,
  type CopySourceRow,
  type DirectoryEntry,
  type PersonFields,
  type PersonKeys,
} from "../src/index.ts";

const P = (id: string, name: string, phone: string | null, entity: string | null, phone2: string | null = null): PersonKeys => ({
  id,
  nameKey: nameKey(name),
  phone,
  phone2,
  entity,
});
const IN = (name: string, phone: string | null, entity: string | null) => ({ nameKey: nameKey(name), phone, entity });

describe("people permissions", () => {
  it("lets admins and event managers see and edit the directory", () => {
    for (const role of ["admin", "manager"] as const) {
      expect(can(role, "people.read")).toBe(true);
      expect(can(role, "people.edit")).toBe(true);
    }
  });
  it("keeps coordinators and clients out of the directory", () => {
    for (const role of ["coordinator", "client"] as const) {
      expect(can(role, "people.read")).toBe(false);
      expect(can(role, "people.edit")).toBe(false);
    }
  });
});

describe("matching a new guest to a known person", () => {
  const people = [
    P("a", "معالي خالد بن تجريب الافتراضي", "0520999001", "هيئة تجريبية"),
    P("b", "فهد بن ناصر القصصي", null, "شركة النموذج للتقنية"),
    P("c", "ريم بنت حمد النموذجي", "0520999003", null),
  ];
  it("matches by phone and name key first, whatever the entity", () => {
    expect(matchPerson(IN("خالد بن تجريب الافتراضى", "0520999001", "جهة أخرى"), people)).toEqual({ personId: "a", by: "phone" });
  });
  it("matches a second phone number too", () => {
    const withSecond = [P("d", "سارة بنت علي الوهمي", "0520999010", null, "0520999011")];
    expect(matchPerson(IN("سارة بنت علي الوهمي", "0520999011", null), withSecond)).toEqual({ personId: "d", by: "phone" });
  });
  it("does not match a shared office number under another name", () => {
    expect(matchPerson(IN("سلطان بن فهد التدريبي", "0520999001", null), people)).toEqual({ personId: null, by: null, reason: "none" });
  });
  it("matches by name key with the same entity, spelling variants included", () => {
    expect(matchPerson(IN("فهد ابن ناصر القصصى", null, "شركة  النموذج للتقنيه"), people)).toEqual({ personId: "b", by: "name" });
    expect(matchPerson(IN("فهد بن ناصر القصصي", "0520999020", "شركة النموذج للتقنية"), people)).toEqual({ personId: "b", by: "name" });
  });
  it("never matches by name alone when the entity is blank or different", () => {
    expect(matchPerson(IN("ريم بنت حمد النموذجي", null, null), people).personId).toBeNull();
    expect(matchPerson(IN("فهد بن ناصر القصصي", null, "جهة أخرى"), people).personId).toBeNull();
  });
  it("does not match by name when both have numbers and they differ", () => {
    const known = [P("e", "تركي بن صالح الروائي", "0520999030", "هيئة تجريبية")];
    expect(matchPerson(IN("تركي بن صالح الروائي", "0520999031", "هيئة تجريبية"), known)).toEqual({
      personId: null,
      by: null,
      reason: "none",
    });
  });
  it("makes a new person when two people fit", () => {
    const twins = [P("f", "نايف بن خالد الحكائي", null, "جامعة تجريبية"), P("g", "نايف بن خالد الحكائي", null, "جامعة تجريبية")];
    expect(matchPerson(IN("نايف بن خالد الحكائي", null, "جامعة تجريبية"), twins)).toEqual({
      personId: null,
      by: null,
      reason: "ambiguous",
    });
  });
  it("makes a new person when the one who fits is already on this event", () => {
    expect(matchPerson(IN("خالد بن تجريب الافتراضي", "0520999001", null), people, new Set(["a"]))).toEqual({
      personId: null,
      by: null,
      reason: "on_event",
    });
  });
  it("keys entities on normalised letters and no punctuation", () => {
    expect(entityKey("هيئة «تجريبية».")).toBe(entityKey("هيئه تجريبيه"));
    expect(entityKey(null)).toBe("");
  });
});

describe("the backfill of existing guests (migration 0007_people)", () => {
  const G = (id: string, orgId: string, eventId: string, name: string, phone: string | null, entity: string | null): BackfillGuest => ({
    id,
    orgId,
    eventId,
    nameKey: nameKey(name),
    phone,
    entity,
  });
  const people = (m: Map<string, string>) => new Set(m.values()).size;

  it("joins one person across events by phone and name", () => {
    const m = groupForBackfill([
      G("1", "o", "e1", "خالد بن تجريب الافتراضي", "0520999001", "أ"),
      G("2", "o", "e2", "خالد بن تجريب الافتراضى", "0520999001", "ب"),
    ]);
    expect(m.get("1")).toBe(m.get("2"));
  });
  it("never joins across organisations", () => {
    const m = groupForBackfill([
      G("1", "o1", "e1", "خالد بن تجريب الافتراضي", "0520999001", "أ"),
      G("2", "o2", "e2", "خالد بن تجريب الافتراضي", "0520999001", "أ"),
    ]);
    expect(people(m)).toBe(2);
  });
  it("joins by name and entity when there is no phone", () => {
    const m = groupForBackfill([
      G("1", "o", "e1", "فهد بن ناصر القصصي", null, "هيئة تجريبية"),
      G("2", "o", "e2", "فهد ابن ناصر القصصي", null, "هيئه تجريبيه"),
    ]);
    expect(m.get("1")).toBe(m.get("2"));
  });
  it("keeps names with no phone and no entity apart", () => {
    const m = groupForBackfill([G("1", "o", "e1", "فهد بن ناصر القصصي", null, null), G("2", "o", "e2", "فهد بن ناصر القصصي", null, null)]);
    expect(people(m)).toBe(2);
  });
  it("splits a group that holds two rows of one event (ambiguous)", () => {
    const m = groupForBackfill([
      G("1", "o", "e1", "خالد بن تجريب الافتراضي", "0520999001", null),
      G("2", "o", "e1", "خالد بن تجريب الافتراضي", "0520999001", null),
      G("3", "o", "e2", "خالد بن تجريب الافتراضي", "0520999001", null),
    ]);
    expect(people(m)).toBe(3);
  });
  it("joins a no-phone row to the one phone person with the same name and entity", () => {
    const m = groupForBackfill([
      G("1", "o", "e1", "فهد بن ناصر القصصي", "0520999002", "هيئة تجريبية"),
      G("2", "o", "e2", "فهد بن ناصر القصصي", null, "هيئة تجريبية"),
    ]);
    expect(m.get("1")).toBe(m.get("2"));
  });
  it("keeps a no-phone row apart when two phone people fit", () => {
    const m = groupForBackfill([
      G("1", "o", "e1", "فهد بن ناصر القصصي", "0520999002", "هيئة تجريبية"),
      G("2", "o", "e2", "فهد بن ناصر القصصي", "0520999004", "هيئة تجريبية"),
      G("3", "o", "e3", "فهد بن ناصر القصصي", null, "هيئة تجريبية"),
    ]);
    expect(people(m)).toBe(3);
  });
  it("keeps a no-phone row apart when it shares an event with the phone person", () => {
    const m = groupForBackfill([
      G("1", "o", "e1", "فهد بن ناصر القصصي", "0520999002", "هيئة تجريبية"),
      G("2", "o", "e1", "فهد بن ناصر القصصي", null, "هيئة تجريبية"),
    ]);
    expect(people(m)).toBe(2);
  });
  it("does not join a shared number under two names", () => {
    const m = groupForBackfill([
      G("1", "o", "e1", "خالد بن تجريب الافتراضي", "0520999001", null),
      G("2", "o", "e2", "سلطان بن فهد التدريبي", "0520999001", null),
    ]);
    expect(people(m)).toBe(2);
  });
  it("agrees with the live matching rule on the plain cases", () => {
    const known = [P("x", "فهد بن ناصر القصصي", "0520999002", "هيئة تجريبية")];
    expect(matchPerson(IN("فهد بن ناصر القصصي", null, "هيئة تجريبية"), known).personId).toBe("x");
  });
});

describe("a person's own fields", () => {
  it("cleans a change like a guest row: phones in one form, stars 0 to 5", () => {
    const r = cleanPersonPatch({ name: "  فهد   بن ناصر ", phone: "+966 520 999 002", phone2: "", email: "A@Example.COM", stars: 4 });
    expect(r).toEqual({ ok: true, patch: { name: "فهد بن ناصر", phone: "0520999002", phone2: null, email: "a@example.com", stars: 4 } });
    expect(cleanPersonPatch({ phone: "12" })).toEqual({ ok: false, error: "phone_invalid" });
    expect(cleanPersonPatch({ stars: 6 })).toEqual({ ok: false, error: "stars_out_of_range" });
    expect(cleanPersonPatch({ name: "" })).toEqual({ ok: false, error: "name_required" });
    expect(cleanPersonPatch({ status: "confirmed" })).toEqual({ ok: false, error: "unknown_field:status" });
  });
  it("fills a known person's blanks from a new guest, never overwriting", () => {
    expect(
      fillBlanks(
        { honorific: "معالي", position: null, entity: "أ", phone: null, email: null },
        { honorific: "سعادة", position: "رئيس", entity: "ب", phone: "0520999002" },
      ),
    ).toEqual({ position: "رئيس", phone: "0520999002" });
  });
});

describe("editing a person reaches open events only", () => {
  const today = "2026-12-05";
  it("treats closed, archived, deleted and past events as kept records", () => {
    expect(openForPersonEdit({ status: "active", startsOn: "2026-12-24" }, today)).toBe(true);
    expect(openForPersonEdit({ status: "active", startsOn: today }, today)).toBe(true);
    expect(openForPersonEdit({ status: "draft", startsOn: null }, today)).toBe(true);
    expect(openForPersonEdit({ status: "active", startsOn: "2026-11-30" }, today)).toBe(false);
    expect(openForPersonEdit({ status: "closed", startsOn: "2026-12-24" }, today)).toBe(false);
    expect(openForPersonEdit({ status: "archived", startsOn: null }, today)).toBe(false);
    expect(openForPersonEdit({ status: "active", startsOn: null, deleted: true }, today)).toBe(false);
  });
  it("reads today in Riyadh", () => {
    expect(riyadhToday(Date.UTC(2026, 11, 4, 21, 30))).toBe("2026-12-05");
    expect(riyadhToday(Date.UTC(2026, 11, 4, 20, 30))).toBe("2026-12-04");
  });
  const before: PersonFields = {
    honorific: "سعادة",
    name: "فهد بن ناصر القصصي",
    position: "وكيل",
    entity: "هيئة تجريبية",
    phone: "0520999002",
    phone2: null,
    email: null,
    stars: 3,
    notes: null,
  };
  it("writes the changed fields through, and nothing else", () => {
    const after = { ...before, honorific: "معالي", position: "رئيس", notes: "ملاحظة" };
    const guest = {
      honorific: "سعادة",
      name: "فهد بن ناصر القصصي",
      position: "وكيل",
      entity: "هيئة تجريبية",
      phone: "0520999002",
      email: null,
      stars: 3,
    };
    expect(guestChangesFromPersonEdit(before, after, guest)).toEqual({ honorific: "معالي", position: "رئيس" });
  });
  it("moves stars only where the event had the person's old stars", () => {
    const after = { ...before, stars: 5 };
    const plain = {
      honorific: "سعادة",
      name: before.name,
      position: "وكيل",
      entity: "هيئة تجريبية",
      phone: "0520999002",
      email: null,
      stars: 3,
    };
    expect(guestChangesFromPersonEdit(before, after, plain)).toEqual({ stars: 5 });
    expect(guestChangesFromPersonEdit(before, after, { ...plain, stars: 1 })).toEqual({});
  });
});

describe("history and the directory list", () => {
  it("counts invited, confirmed and declined; attended is unknown when no event used the door", () => {
    expect(
      historyCounts([
        { eventId: "1", status: "confirmed" },
        { eventId: "2", status: "declined" },
        { eventId: "3", status: "no_answer" },
      ]),
    ).toEqual({ invited: 3, confirmed: 1, declined: 1, attended: null });
  });
  const entry = (over: Partial<DirectoryEntry>): DirectoryEntry => ({
    id: "p",
    honorific: null,
    name: "فهد بن ناصر القصصي",
    position: null,
    entity: null,
    phone: "0520999002",
    stars: 0,
    history: [],
    ...over,
  });
  it("searches names, entities and numbers, with spelling variants", () => {
    expect(matchesDirectory(entry({}), { q: "القصصى" })).toBe(true);
    expect(matchesDirectory(entry({ entity: "هيئة تجريبية" }), { q: "هيئه" })).toBe(true);
    expect(matchesDirectory(entry({}), { q: "٩٩٩٠٠٢" })).toBe(true);
    expect(matchesDirectory(entry({}), { q: "التدريبي" })).toBe(false);
  });
  it("filters by rank class, stars, entity, event and past answers", () => {
    expect(matchesDirectory(entry({ honorific: "معالي" }), { rank: "minister" })).toBe(true);
    expect(matchesDirectory(entry({ honorific: "اللواء" }), { rank: "minister" })).toBe(false);
    expect(matchesDirectory(entry({ stars: 3 }), { minStars: 4 })).toBe(false);
    expect(matchesDirectory(entry({ entity: "هيئة تجريبية" }), { entity: "هيئه تجريبيه" })).toBe(true);
    const h = { history: [{ eventId: "e1", status: "declined" as const }] };
    expect(matchesDirectory(entry(h), { eventId: "e1" })).toBe(true);
    expect(matchesDirectory(entry(h), { eventId: "e2" })).toBe(false);
    expect(matchesDirectory(entry(h), { answered: "declined" })).toBe(true);
    expect(matchesDirectory(entry(h), { answered: "confirmed" })).toBe(false);
  });
  it("lists the most important first, then by name", () => {
    const list = [
      entry({ id: "1", name: "ب", stars: 2 }),
      entry({ id: "2", name: "أ", stars: 2 }),
      entry({ id: "3", name: "ج", stars: 5 }),
    ];
    expect(list.sort(directoryOrder).map((x) => x.id)).toEqual(["3", "2", "1"]);
  });
});

describe("copying a list from a past event", () => {
  const S = (
    id: string,
    personId: string | null,
    name: string,
    status: CopySourceRow["status"],
    extra: Partial<CopySourceRow> = {},
  ): CopySourceRow => ({ id, personId, name, phone: null, status, typeId: "t_vip", seats: 3, stars: 4, ...extra });
  const source = [
    S("1", "p1", "خالد بن تجريب الافتراضي", "confirmed"),
    S("2", "p2", "فهد بن ناصر القصصي", "declined"),
    S("3", "p3", "ريم بنت حمد النموذجي", "confirmed", { typeId: "t_friends" }),
    S("4", "p4", "سارة بنت علي الوهمي", "confirmed"),
    S("5", "p5", "نايف بن خالد الحكائي", "no_answer"),
  ];
  const target = [
    { personId: "p3", name: "ريم بنت حمد النموذجي", phone: null },
    { personId: null, name: "سارة بنت علي الوهمى", phone: null },
  ];
  it("defaults to confirmed guests only, with category, seats and stars", () => {
    expect(COPY_DEFAULTS).toEqual({ who: "confirmed", carry: { category: true, seats: true, stars: true } });
  });
  it("adds the confirmed and skips who is already on the list, by person or by the duplicate rule", () => {
    const r = planCopy(source, target, { who: "confirmed" });
    expect(r.add.map((g) => g.id)).toEqual(["1"]);
    expect(r.duplicates.map((g) => g.id)).toEqual(["3", "4"]);
  });
  it("copies everyone invited when asked, and only chosen categories", () => {
    expect(planCopy(source, [], { who: "all" }).add.length).toBe(5);
    expect(planCopy(source, [], { who: "all", categories: ["t_friends"] }).add.map((g) => g.id)).toEqual(["3"]);
  });
  it("resets the answer and the session; carries what was chosen", () => {
    const map = new Map([["t_vip", "t_new_vip"]]);
    expect(copiedFields(source[0]!, COPY_DEFAULTS.carry, map)).toEqual({
      typeId: "t_new_vip",
      seats: 3,
      stars: 4,
      status: "not_called",
      sessionId: null,
    });
    expect(copiedFields(source[2]!, COPY_DEFAULTS.carry, map).typeId).toBeNull();
    expect(copiedFields(source[0]!, { category: false, seats: false, stars: false }, map)).toEqual({
      typeId: null,
      seats: 1,
      stars: 0,
      status: "not_called",
      sessionId: null,
    });
  });
});
