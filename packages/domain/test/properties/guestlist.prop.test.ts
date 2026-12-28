import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { answerPatch, STATUSES, type AnswerGuest } from "../../src/index.ts";
import { RUNS } from "./gen.ts";

const SESSIONS = ["s1", "s2", "s3"] as const;
const guestNow: fc.Arbitrary<AnswerGuest> = fc.record({
  status: fc.constantFrom(...STATUSES),
  seats: fc.integer({ min: 1, max: 8 }),
  sessionId: fc.constantFrom<string | null>(null, ...SESSIONS),
});
const sessionsOfferedNoneOrSome = fc.subarray([...SESSIONS], { minLength: 0 });
const noSessionChosenLeftOutOrEmpty = fc.constantFrom(undefined, null);

describe("a status change never clears another field", () => {
  it("declining changes the status only, and never touches the session or the seats", () => {
    fc.assert(
      fc.property(
        guestNow,
        fc.option(fc.integer({ min: 1, max: 8 })),
        sessionsOfferedNoneOrSome,
        noSessionChosenLeftOutOrEmpty,
        (g, seats, allowed, sid) => {
          const r = answerPatch(g, "decline", seats, 8, { id: sid, allowed });
          expect(r.ok).toBe(true);
          if (r.ok) expect(Object.keys(r.patch).filter((k) => k !== "status")).toEqual([]);
        },
      ),
      RUNS,
    );
  });

  it("declining, then attending again with no session given, keeps the session the guest had", () => {
    fc.assert(
      fc.property(guestNow, sessionsOfferedNoneOrSome, noSessionChosenLeftOutOrEmpty, (g, allowed, sid) => {
        const off = answerPatch(g, "decline", null, g.seats, { id: sid, allowed });
        if (!off.ok) throw new Error(off.error);
        const between = { ...g, ...off.patch };
        const on = answerPatch(between, "attend", null, g.seats, { id: sid, allowed });
        if (!on.ok) throw new Error(on.error);
        const after = { ...between, ...on.patch };
        expect(after).toEqual({ ...g, status: "confirmed" });
      }),
      RUNS,
    );
  });

  it("no answer sets any field to empty", () => {
    fc.assert(
      fc.property(
        guestNow,
        fc.constantFrom("attend", "decline" as const),
        sessionsOfferedNoneOrSome,
        noSessionChosenLeftOutOrEmpty,
        (g, answer, allowed, sid) => {
          const r = answerPatch(g, answer, null, g.seats, { id: sid, allowed });
          if (!r.ok) throw new Error(r.error);
          for (const v of Object.values(r.patch)) expect(v === null || v === undefined || v === "").toBe(false);
        },
      ),
      RUNS,
    );
  });
});

describe("a session is set only by an explicit choice", () => {
  it("attending with no session chosen sets no session, whatever the event offers", () => {
    fc.assert(
      fc.property(guestNow, sessionsOfferedNoneOrSome, noSessionChosenLeftOutOrEmpty, (g, allowed, sid) => {
        const r = answerPatch(g, "attend", null, g.seats, { id: sid, allowed });
        if (!r.ok) throw new Error(r.error);
        expect("sessionId" in r.patch).toBe(false);
      }),
      RUNS,
    );
  });

  it("an explicit choice of an offered session sets that one; a session not offered is refused", () => {
    fc.assert(
      fc.property(guestNow, sessionsOfferedNoneOrSome, fc.constantFrom(...SESSIONS), (g, allowed, choice) => {
        const r = answerPatch(g, "attend", null, g.seats, { id: choice, allowed });
        if (!allowed.includes(choice)) expect(r).toEqual({ ok: false, error: "session_invalid" });
        else if (r.ok) expect(r.patch.sessionId ?? g.sessionId).toBe(choice);
        else throw new Error(r.error);
      }),
      RUNS,
    );
  });
});
