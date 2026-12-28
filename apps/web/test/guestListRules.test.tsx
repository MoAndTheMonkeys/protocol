import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Guest } from "@protocol/domain";
import { RUNS, testMobile, typedMobile } from "../../../packages/domain/test/properties/gen.ts";

const net = vi.hoisted(() => {
  (globalThis as { window?: unknown }).window ??= globalThis;
  return { answers: [] as unknown[] };
});
vi.mock("../src/lib/api.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/api.ts")>()),
  api: function answerGuestsReadFromQueueOthersNever(path: string) {
    return path.startsWith("/api/events/e1/guests") ? Promise.resolve(net.answers.shift()) : new Promise(() => undefined);
  },
}));
const { readGuests, useGuests } = await import("../src/lib/data.ts");
const { guestSearch, sortGuests, SORTS } = await import("../src/lib/guestList.ts");

const T = 1_800_000_000_000;
const guest = (o: Partial<Guest> & { id: string }): Guest => ({
  eventId: "e1",
  honorific: null,
  name: "ضيف تجريبي",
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
afterEach(() => {
  net.answers.length = 0;
});

describe("a phone number finds its guest however it is typed", () => {
  it("every way of typing the guest's number finds the guest; another number does not", () => {
    fc.assert(
      fc.property(
        testMobile.chain((m) => typedMobile(m).map((typed) => ({ m, typed }))),
        testMobile,
        ({ m, typed }, other) => {
          const g = guest({ id: "g1", phone: m });
          expect([typed, guestSearch(typed)(g)]).toEqual([typed, true]);
          if (other !== m) expect([typed, guestSearch(typed)(guest({ id: "g2", phone: other }))]).toEqual([typed, false]);
        },
      ),
      RUNS,
    );
  });
});

describe("the list's order can be chosen, importance first by default", () => {
  const list = fc.uniqueArray(
    fc.record({
      id: fc.uuid(),
      name: fc.constantFrom("أحمد", "بدر", "جمال", "دانة", "هلا", "وليد", "يارا"),
      stars: fc.integer({ min: 0, max: 5 }),
      updatedAt: fc.integer({ min: T, max: T + 1000 }),
    }),
    { selector: (g) => g.id, maxLength: 12 },
  );
  const AR = new Intl.Collator("ar");

  it("every order keeps every guest; by name is the Arabic order, recent puts the newest change first, the default the most stars", () => {
    fc.assert(
      fc.property(list, (rows) => {
        const guests = rows.map((r) => guest(r));
        for (const by of SORTS)
          expect(
            sortGuests(guests, by)
              .map((g) => g.id)
              .sort(),
          ).toEqual(guests.map((g) => g.id).sort());
        const pairs = (by?: (typeof SORTS)[number]) => {
          const s = by ? sortGuests(guests, by) : sortGuests(guests);
          return s.slice(1).map((b, i) => [s[i]!, b] as const);
        };
        for (const [a, b] of pairs("name")) expect(AR.compare(a.name, b.name)).toBeLessThanOrEqual(0);
        for (const [a, b] of pairs("recent")) expect(a.updatedAt).toBeGreaterThanOrEqual(b.updatedAt);
        for (const [a, b] of pairs()) expect(a.stars).toBeGreaterThanOrEqual(b.stars);
      }),
      RUNS,
    );
  });
});

const noteAtVersionClearedEveryThird = (version: number) => (version % 3 === 0 ? null : `ملاحظة ${version}`);
const rowAt = (id: string, version: number): Guest =>
  guest({ id, version, notes: noteAtVersionClearedEveryThird(version), updatedAt: T + version });

describe("the server is the source of truth; a refresh never brings back a cleared value", () => {
  it("whatever order the reads come back in, the list keeps each guest's newest row", async () => {
    const ids = ["g1", "g2", "g3"];
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(fc.tuple(fc.constantFrom(...ids), fc.integer({ min: 1, max: 6 })), { maxLength: 4 }), {
          minLength: 1,
          maxLength: 6,
        }),
        async (reads) => {
          const qc = new QueryClient();
          net.answers.push({ guests: ids.map((id) => rowAt(id, 1)), serverTime: T, full: true });
          qc.setQueryData(["guests", "e1"], await readGuests(qc, "e1"));
          const newest: Record<string, number> = Object.fromEntries(ids.map((id) => [id, 1]));
          for (const [n, read] of reads.entries()) {
            net.answers.push({ guests: read.map(([id, v]) => rowAt(id, v)), serverTime: T + n + 1, full: false });
            const cache = await readGuests(qc, "e1");
            qc.setQueryData(["guests", "e1"], cache);
            for (const [id, v] of read) newest[id] = Math.max(newest[id]!, v);
            for (const id of ids) expect(cache.byId[id]).toEqual(rowAt(id, newest[id]!));
          }
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe("the list syncs itself every few seconds; no manual refresh is needed", () => {
  it("the guest list reads again on its own within 5 s, and a teammate's change comes in on that read", async () => {
    const qc = new QueryClient();
    const Probe = () => {
      useGuests("e1");
      return null;
    };
    renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <Probe />
      </QueryClientProvider>,
    );
    const every = qc.getQueryCache().find({ queryKey: ["guests", "e1"] })?.options as { refetchInterval?: unknown } | undefined;
    expect(typeof every?.refetchInterval).toBe("number");
    expect(every?.refetchInterval).toBeGreaterThan(0);
    expect(every?.refetchInterval).toBeLessThanOrEqual(5000);

    net.answers.push({ guests: [rowAt("g1", 1)], serverTime: T, full: true });
    qc.setQueryData(["guests", "e1"], await readGuests(qc, "e1"));
    net.answers.push({
      guests: [{ ...rowAt("g1", 2), status: "confirmed", updatedByName: "ريم المنسقة" }],
      serverTime: T + 4000,
      full: false,
    });
    const next = await readGuests(qc, "e1");
    expect(next.byId.g1).toMatchObject({ version: 2, status: "confirmed", updatedByName: "ريم المنسقة" });
  });
});
