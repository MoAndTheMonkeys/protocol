import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { holdAfter, stillHeld, type Hold } from "../../src/index.ts";
import { RUNS } from "./gen.ts";

type Heard = { refused: Hold["level"] } | { answeredReadStartedRefusalsAgo: number };
const heard: fc.Arbitrary<Heard> = fc.oneof(
  fc.constantFrom<Hold["level"]>("page", "all").map((refused) => ({ refused })),
  fc.nat({ max: 3 }).map((answeredReadStartedRefusalsAgo) => ({ answeredReadStartedRefusalsAgo })),
);

describe('only a "who am I" read started after the latest refusal releases a hold', () => {
  it("held exactly while the latest answer's read started before the latest refusal; everything held while a whole-app hold is unreleased", () => {
    fc.assert(
      fc.property(fc.array(heard, { maxLength: 25 }), (steps) => {
        let hold: Hold | null = null;
        let refusalsHeardSoFar = 0;
        let refusalsHeardWhenLatestAnsweredReadStarted = 0;
        let wholeAppRefusedSinceLastRelease = false;
        for (const step of steps) {
          if ("refused" in step) {
            const released = refusalsHeardWhenLatestAnsweredReadStarted >= refusalsHeardSoFar;
            wholeAppRefusedSinceLastRelease = (released ? false : wholeAppRefusedSinceLastRelease) || step.refused === "all";
            hold = holdAfter(hold, step.refused, refusalsHeardWhenLatestAnsweredReadStarted);
            refusalsHeardSoFar++;
          } else refusalsHeardWhenLatestAnsweredReadStarted = Math.max(0, refusalsHeardSoFar - step.answeredReadStartedRefusalsAgo);
          const want =
            refusalsHeardWhenLatestAnsweredReadStarted >= refusalsHeardSoFar ? null : wholeAppRefusedSinceLastRelease ? "all" : "page";
          expect(stillHeld(hold, refusalsHeardWhenLatestAnsweredReadStarted), JSON.stringify(steps)).toBe(want);
        }
      }),
      RUNS,
    );
  });
});
