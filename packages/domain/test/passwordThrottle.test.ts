import { describe, expect, it } from "vitest";
import { FIRST_WAIT_MS, LONGEST_WAIT_MS, STOP_AFTER_FAILURES, passwordGate, waitAfter, waitMinutes } from "../src/index.ts";

const MIN = 60_000;

describe("password throttle per account (NIST SP 800-63B-4, 3.2.2)", () => {
  it("lets the first five wrong passwords through without a wait", () => {
    for (let n = 0; n < 5; n++) expect(waitAfter(n)).toBe(0);
    for (let n = 1; n < 5; n++) expect(passwordGate({ failures: n, lastAt: 1000 }, 1000, false)).toEqual({ allow: true });
  });

  it("then waits 30 seconds, doubling up to an hour, and never longer", () => {
    expect([5, 6, 7, 8, 9, 10, 11, 12].map(waitAfter)).toEqual([30_000, MIN, 2 * MIN, 4 * MIN, 8 * MIN, 16 * MIN, 32 * MIN, 60 * MIN]);
    expect(waitAfter(5)).toBe(FIRST_WAIT_MS);
    for (let n = 12; n < STOP_AFTER_FAILURES; n++) expect(waitAfter(n)).toBe(LONGEST_WAIT_MS);
    expect(waitAfter(10_000)).toBe(LONGEST_WAIT_MS);
  });

  it("refuses a try during the wait and says how long is left", () => {
    const record = { failures: 6, lastAt: 100_000 };
    expect(passwordGate(record, 100_000 + 20_000, false)).toEqual({ allow: false, reason: "slowed", retryAfterMs: 40_000 });
    expect(passwordGate(record, 100_000 + MIN - 1, false)).toMatchObject({ allow: false, reason: "slowed", retryAfterMs: 1 });
  });

  it("always lets the next try through once the wait is over (no lock for good before the stop)", () => {
    for (let n = 5; n < STOP_AFTER_FAILURES; n++)
      expect(passwordGate({ failures: n, lastAt: 0 }, waitAfter(n), false)).toEqual({ allow: true });
  });

  it("does not hold a browser that signed in to the account before", () => {
    expect(passwordGate({ failures: 40, lastAt: 1000 }, 1001, true)).toEqual({ allow: true });
  });

  it("stops password sign-in at 100 failures in a row, for every browser the account does not know, until a reset", () => {
    expect(passwordGate({ failures: STOP_AFTER_FAILURES - 1, lastAt: 0 }, LONGEST_WAIT_MS, false)).toEqual({ allow: true });
    expect(passwordGate({ failures: STOP_AFTER_FAILURES, lastAt: 0 }, 10 * LONGEST_WAIT_MS, false)).toEqual({
      allow: false,
      reason: "reset_needed",
    });
  });

  it("leaves the owner's own browser one try every 30 seconds past the stop, so a stranger cannot lock them out", () => {
    const stopped = { failures: STOP_AFTER_FAILURES, lastAt: 100_000 };
    expect(passwordGate(stopped, 100_000 + FIRST_WAIT_MS - 1, true)).toEqual({ allow: false, reason: "slowed", retryAfterMs: 1 });
    expect(passwordGate(stopped, 100_000 + FIRST_WAIT_MS, true)).toEqual({ allow: true });
  });

  it("lets anyone through with no record or a cleared one", () => {
    expect(passwordGate(null, 0, false)).toEqual({ allow: true });
    expect(passwordGate({ failures: 0, lastAt: 5 }, 5, false)).toEqual({ allow: true });
  });

  it("takes at least three days of steady guessing to reach the stop", () => {
    let total = 0;
    for (let n = 1; n < STOP_AFTER_FAILURES; n++) total += waitAfter(n);
    expect(total).toBeGreaterThan(3 * 24 * 60 * MIN);
  });

  it("shows whole minutes, never zero", () => {
    expect(waitMinutes(1)).toBe(1);
    expect(waitMinutes(30_000)).toBe(1);
    expect(waitMinutes(61_000)).toBe(2);
  });
});
