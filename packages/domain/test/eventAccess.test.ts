import { describe, expect, it } from "vitest";
import {
  ALL_EVENTS,
  EVENT_ITEM_READS,
  MAX_ASSIGNED_EVENTS,
  NARROWABLE_ROLES,
  ROLES,
  assignmentsToSave,
  assignsCreator,
  can,
  canAsMember,
  canBeNarrowed,
  canWithin,
  cleanEventLimit,
  eventOpen,
  eventScopeOf,
  grantsOf,
  grantsWithin,
  holdAfter,
  idsWithinReach,
  personInReach,
  reachOf,
  reaches,
  refusalOf,
  refusedAfter,
  sameAccess,
  stillHeld,
  withinReach,
  type EventScope,
} from "../src/index.ts";

const narrowed = (ids: string[]): EventScope => eventScopeOf("manager", { narrowed: true, eventIds: ids });

describe("who can be narrowed", () => {
  it("event managers, coordinators, door staff and clients; never an admin", () => {
    expect(NARROWABLE_ROLES).toEqual(["manager", "coordinator", "door", "client"]);
    expect(canBeNarrowed("manager")).toBe(true);
    expect(canBeNarrowed("coordinator")).toBe(true);
    expect(canBeNarrowed("client")).toBe(true);
    expect(canBeNarrowed("admin")).toBe(false);
    expect(canBeNarrowed(null)).toBe(false);
    expect(canBeNarrowed("member" as never)).toBe(false);
  });
});

describe("a member's reach", () => {
  it("defaults to every event: nothing stored, or stored but not narrowed", () => {
    for (const role of ROLES) {
      expect(eventScopeOf(role, null)).toEqual(ALL_EVENTS);
      expect(eventScopeOf(role, undefined)).toEqual(ALL_EVENTS);
      expect(eventScopeOf(role, { narrowed: false, eventIds: ["e1"] })).toEqual(ALL_EVENTS);
    }
  });
  it("an admin reaches every event even with a narrowing stored (a promotion never leaves one narrowed)", () => {
    const s = eventScopeOf("admin", { narrowed: true, eventIds: ["e1"] });
    expect(s.all).toBe(true);
    expect(reaches(s, "e2")).toBe(true);
  });
  it("a narrowed manager, coordinator or client reaches only their events", () => {
    for (const role of NARROWABLE_ROLES) {
      const s = eventScopeOf(role, { narrowed: true, eventIds: ["e1", "e3"] });
      expect(s.all).toBe(false);
      expect(reaches(s, "e1")).toBe(true);
      expect(reaches(s, "e3")).toBe(true);
      expect(reaches(s, "e2")).toBe(false);
    }
  });
  it("narrowed to no event reaches none", () => {
    const s = narrowed([]);
    expect(reaches(s, "e1")).toBe(false);
    expect(withinReach(s, [{ id: "e1" }])).toEqual([]);
  });
  it("no event id is never within a narrowed reach", () => {
    const s = narrowed(["e1"]);
    expect(reaches(s, null)).toBe(false);
    expect(reaches(s, undefined)).toBe(false);
    expect(reaches(s, "")).toBe(false);
    expect(reaches(ALL_EVENTS, null)).toBe(true);
  });
  it("an unknown role reaches every event here, and the role check refuses it everywhere else", () => {
    expect(eventScopeOf("member" as never, { narrowed: true, eventIds: [] }).all).toBe(true);
    expect(can("member" as never, "guest.read")).toBe(false);
  });
});

describe("what a member reaches now", () => {
  const live = Array.from({ length: 50 }, (_, i) => `e${i + 1}`);
  it("is the same for the same events in any order, and differs when an event is added, removed or swapped", () => {
    expect(reachOf("o1", "manager", narrowed(["e1", "e2"]), live)).toBe(
      reachOf("o1", "manager", narrowed(["e2", "e1"]), [...live].reverse()),
    );
    const reaches = [narrowed([]), narrowed(["e1"]), narrowed(["e1", "e2"]), narrowed(["e1", "e3"]), narrowed(["e2"]), ALL_EVENTS].map(
      (s) => reachOf("o1", "manager", s, live),
    );
    expect(new Set(reaches).size).toBe(reaches.length);
  });
  it("changes when one of two assigned events is deleted, and again when it is restored", () => {
    const both = reachOf("o1", "manager", narrowed(["e1", "e2"]), ["e1", "e2", "e3"]);
    const oneDeleted = reachOf("o1", "manager", narrowed(["e1", "e2"]), ["e1", "e3"]);
    expect(oneDeleted).not.toBe(both);
    expect(reachOf("o1", "manager", narrowed(["e1", "e2"]), ["e1", "e2", "e3"])).toBe(both);
  });
  it("tells two different four-event assignments among 50 apart (a short hash can give both the same)", () => {
    expect(reachOf("o1", "manager", narrowed(["e5", "e9", "e21", "e29"]), live)).not.toBe(
      reachOf("o1", "manager", narrowed(["e6", "e11", "e17", "e28"]), live),
    );
  });
  it("names the organisation and the role, and no event beyond reach", () => {
    expect(reachOf("o1", "manager", narrowed(["e1"]), live)).not.toBe(reachOf("o2", "manager", narrowed(["e1"]), live));
    expect(reachOf("o1", "manager", ALL_EVENTS, live)).not.toBe(reachOf("o1", "coordinator", ALL_EVENTS, live));
    expect(reachOf("o1", "manager", narrowed(["e1", "e99"]), ["e1", "e2"])).toBe(JSON.stringify(["o1", "manager", ["e1"]]));
  });
  it("covers every live event for a member on all events, the sample among them", () => {
    expect(reachOf("o1", "admin", ALL_EVENTS, ["e2", "sample", "e1"])).toBe(JSON.stringify(["o1", "admin", ["e1", "e2", "sample"]]));
  });
});

describe("the access a read was answered for", () => {
  it("is the same only for the same organisation, role and reach", () => {
    const a = { orgId: "o1", role: "manager", reach: "r1" } as const;
    expect(sameAccess(a, { ...a })).toBe(true);
    expect(sameAccess(a, { ...a, orgId: "o2" })).toBe(false);
    expect(sameAccess(a, { ...a, role: "client" })).toBe(false);
    expect(sameAccess(a, { ...a, reach: "r2" })).toBe(false);
  });
});

describe("what a refused call says about the person's access", () => {
  const call = (path: string, status: number, code = "", method = "GET") => refusalOf({ path, method, status, code });
  it("a 401 anywhere is signed out", () => {
    expect(call("/api/overview", 401, "not_signed_in")).toBe("signedOut");
    expect(call("/api/guests/g1", 401, "not_signed_in", "PATCH")).toBe("signedOut");
  });
  it("a read of an event or one of its lists refused is that event beyond reach", () => {
    expect(call("/api/events/e1", 404, "not_found")).toEqual({ event: "e1" });
    expect(call("/api/events/e1/guests?since=5", 404, "not_found")).toEqual({ event: "e1" });
    expect(call("/api/events/e1/messages", 403, "no_organisation")).toEqual({ event: "e1" });
  });
  it("a read at any depth under an event refused with 404 is that event beyond reach (apps/api/test/eventReads.test.ts walks every one)", () => {
    expect(call("/api/events/e1/arrivals/summary", 404, "not_found")).toEqual({ event: "e1" });
    expect(call("/api/events/e1/arrivals/summary?at=1", 404, "not_found")).toEqual({ event: "e1" });
    for (const item of EVENT_ITEM_READS) expect(call(`/api/events/e1/${item}`, 404, "not_found")).toBeNull();
  });
  it("a 403 for a removed member, a smaller role or the authenticator step is a moved access", () => {
    for (const code of ["forbidden", "forbidden_fields", "no_organisation", "two_factor_required"])
      expect(call("/api/overview", 403, code)).toBe("access");
    expect(call("/api/events/e1/guests", 403, "forbidden")).toBe("access");
    expect(call("/api/events/e1/guests", 403, "forbidden", "POST")).toBe("access");
  });
  it("other failures say nothing about access: the door's day rule, a missing item, a write's 404, a busy server", () => {
    expect(call("/api/events/e1/halls", 403, "not_event_day")).toBeNull();
    expect(call("/api/assistant", 403, "assistant_off", "POST")).toBeNull();
    expect(call("/api/events/e1/card/background", 404, "not_found")).toBeNull();
    expect(call("/api/events/e1/sends/s1/cancel", 404, "not_found", "POST")).toBeNull();
    expect(call("/api/guests/g1", 404, "not_found", "PATCH")).toBeNull();
    expect(call("/api/events/e1/guests", 503, "busy")).toBeNull();
  });
});

describe("the events the server refused, as the screens keep them", () => {
  const heard = (path: string, status: number, code: string, method = "GET") => refusalOf({ path, method, status, code })!;
  it("an event beyond reach stays unavailable until the events list under the current access holds it again", () => {
    const refused = refusedAfter(new Set(), heard("/api/events/e1/guests", 404, "not_found"));
    expect(eventOpen("e1", refused, undefined)).toBe(false);
    expect(eventOpen("e1", refused, ["e1", "e2"])).toBe(false);
    expect(eventOpen("e2", refused, undefined)).toBe(true);
    const back = refusedAfter(refused, { listed: ["e1", "e2"] });
    expect(eventOpen("e1", back, undefined)).toBe(true);
    expect(eventOpen("e1", back, ["e1"])).toBe(true);
  });
  it("a list that leaves the event out keeps it unavailable", () => {
    const refused = refusedAfter(new Set(), heard("/api/events/e1", 404, "not_found"));
    expect(eventOpen("e1", refusedAfter(refused, { listed: ["e2"] }), undefined)).toBe(false);
    expect(eventOpen("e1", new Set(), ["e2"])).toBe(false);
  });
  it("a refusal heard before the reach came back does not hide the event while the list is read again after a smaller role's 403", () => {
    let refused = refusedAfter(new Set(), heard("/api/events/e1/invitations", 404, "not_found"));
    refused = refusedAfter(refused, { listed: ["e1"] });
    refused = refusedAfter(refused, heard("/api/events/e1/invitations", 403, "forbidden", "POST"));
    expect(eventOpen("e1", refused, undefined)).toBe(true);
  });
  it("a role-limited 403 on any call to an event never marks it unavailable", () => {
    for (const [path, method] of [
      ["/api/events/e1/guests", "GET"],
      ["/api/events/e1/invitations", "POST"],
      ["/api/events/e1/halls", "POST"],
      ["/api/events/e1", "DELETE"],
    ] as const) {
      for (const code of ["forbidden", "forbidden_fields", "two_factor_required"]) {
        expect(eventOpen("e1", refusedAfter(new Set(), heard(path, 403, code, method)), undefined)).toBe(true);
      }
    }
  });
});

describe('a refusal of the person holds the screens until "who am I" answers a read started after the latest one', () => {
  it("an answer to a read started before the refusal keeps the page held; one started after releases it", () => {
    const hold = holdAfter(null, "page", 0);
    expect(stillHeld(hold, 0)).toBe("page");
    expect(stillHeld(hold, hold.generation)).toBeNull();
  });
  it("a second refusal while a read started after the first is on its way: that read's answer no longer releases the page", () => {
    const first = holdAfter(null, "page", 0);
    const startedBetween = first.generation;
    const second = holdAfter(first, "page", 0);
    expect(stillHeld(second, startedBetween)).toBe("page");
    expect(stillHeld(second, second.generation)).toBeNull();
  });
  it("a refusal heard after an answer released the page holds it again", () => {
    const first = holdAfter(null, "page", 0);
    const again = holdAfter(first, "page", first.generation);
    expect(stillHeld(again, first.generation)).toBe("page");
  });
  it('signed out holds everything; a smaller role heard before "who am I" answers keeps it whole', () => {
    const out = holdAfter(null, "all", 0);
    expect(stillHeld(holdAfter(out, "page", 0), 0)).toBe("all");
  });
  it("once released, the next refusal holds only what it asks", () => {
    const out = holdAfter(null, "all", 0);
    expect(stillHeld(holdAfter(out, "page", out.generation), out.generation)).toBe("page");
  });
  it("no refusal heard: nothing held", () => {
    expect(stillHeld(null, 0)).toBeNull();
  });
});

describe("lists within reach", () => {
  const events = [
    { id: "e1", n: 1 },
    { id: "e2", n: 2 },
    { id: "e3", n: 3 },
  ];
  it("keep the events in their order", () => {
    expect(withinReach(narrowed(["e3", "e1"]), events).map((e) => e.n)).toEqual([1, 3]);
    expect(idsWithinReach(narrowed(["e3", "e1"]), ["e1", "e2", "e3"])).toEqual(["e1", "e3"]);
  });
  it("every event for a member on all events, as a copy", () => {
    const all = withinReach(ALL_EVENTS, events);
    expect(all).toEqual(events);
    expect(all).not.toBe(events);
    expect(idsWithinReach(ALL_EVENTS, ["e1", "e2"])).toEqual(["e1", "e2"]);
  });
});

describe("the owner rule", () => {
  it("a narrowed creator is assigned to the event they create; a member on every event needs nothing", () => {
    expect(assignsCreator(narrowed(["e1"]))).toBe(true);
    expect(assignsCreator(narrowed([]))).toBe(true);
    expect(assignsCreator(ALL_EVENTS)).toBe(false);
  });
});

describe("the people directory for a narrowed member", () => {
  it("shows a person only with an invitation in an event within reach", () => {
    const s = narrowed(["e1"]);
    expect(personInReach(s, ["e2", "e1"])).toBe(true);
    expect(personInReach(s, ["e2"])).toBe(false);
    expect(personInReach(s, [])).toBe(false);
    expect(personInReach(ALL_EVENTS, [])).toBe(true);
  });
  it("a narrowed manager reads the directory but does not edit it (an edit reaches every open event)", () => {
    const s = narrowed(["e1"]);
    expect(can("manager", "people.edit")).toBe(true);
    expect(canWithin("manager", ALL_EVENTS, "people.edit")).toBe(true);
    expect(canWithin("manager", s, "people.edit")).toBe(false);
    expect(canWithin("manager", s, "people.read")).toBe(true);
  });
  it("narrowing takes nothing else from a role and adds nothing to it", () => {
    for (const role of NARROWABLE_ROLES) {
      const s = eventScopeOf(role, { narrowed: true, eventIds: ["e1"] });
      const full = grantsOf(role);
      expect(grantsWithin(role, ALL_EVENTS)).toEqual(full);
      expect(grantsWithin(role, s)).toEqual(full.filter((a) => a !== "people.edit"));
    }
    expect(canWithin("coordinator", narrowed(["e1"]), "event.create")).toBe(false);
    expect(canWithin("client", narrowed(["e1"]), "guest.read")).toBe(false);
    expect(canWithin(null, ALL_EVENTS, "guest.read")).toBe(false);
  });
  it('the screens ask the same question with only "narrowed" to go on', () => {
    expect(canAsMember("manager", false, "people.edit")).toBe(true);
    expect(canAsMember("manager", true, "people.edit")).toBe(false);
    expect(canAsMember("manager", true, "people.read")).toBe(true);
    expect(canAsMember("manager", undefined, "people.edit")).toBe(true);
    expect(canAsMember("coordinator", false, "people.edit")).toBe(false);
  });
  it("an admin keeps every grant", () => {
    expect(grantsWithin("admin", eventScopeOf("admin", { narrowed: true, eventIds: [] }))).toEqual(grantsOf("admin"));
  });
});

describe("the narrowing a request asks for", () => {
  it('nothing, null or "all" mean every event (the default)', () => {
    for (const v of [undefined, null, "all"]) expect(cleanEventLimit(v, "coordinator")).toEqual({ ok: true, limit: { all: true } });
    expect(cleanEventLimit("all", "admin")).toEqual({ ok: true, limit: { all: true } });
  });
  it("a list of event ids narrows, once each", () => {
    expect(cleanEventLimit(["e1", "e2", "e1"], "manager")).toEqual({ ok: true, limit: { all: false, eventIds: ["e1", "e2"] } });
    expect(cleanEventLimit([], "client")).toEqual({ ok: true, limit: { all: false, eventIds: [] } });
  });
  it("an admin cannot be narrowed", () => {
    expect(cleanEventLimit(["e1"], "admin")).toEqual({ ok: false, error: "role_not_narrowable" });
    expect(cleanEventLimit([], "admin")).toEqual({ ok: false, error: "role_not_narrowable" });
  });
  it("refuses anything else", () => {
    for (const v of ["some", 3, true, { all: true }, [1], [""], ["x".repeat(81)], [null]]) {
      expect(cleanEventLimit(v, "manager")).toEqual({ ok: false, error: "events_invalid" });
    }
  });
  it("at most 200 events", () => {
    const ids = Array.from({ length: MAX_ASSIGNED_EVENTS + 1 }, (_, i) => `e${i}`);
    expect(cleanEventLimit(ids.slice(0, MAX_ASSIGNED_EVENTS), "manager").ok).toBe(true);
    expect(cleanEventLimit(ids, "manager")).toEqual({ ok: false, error: "too_many_events" });
  });
});

describe("saving a narrowing", () => {
  it("keeps the ticked live events and the member's deleted ones, drops unknown ids", () => {
    const live = new Set(["e1", "e2", "e3"]);
    expect(assignmentsToSave(["e2", "x", "e1"], live, ["gone"])).toEqual(["e2", "e1", "gone"]);
    expect(assignmentsToSave([], live, [])).toEqual([]);
    expect(assignmentsToSave(["e1", "e1"], live, ["e1"])).toEqual(["e1"]);
  });
});
