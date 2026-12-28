import { describe, expect, it } from "vitest";
import type { DetailDef, EventDetail, Guest, MessageView } from "@protocol/domain";
import { filterFields, NO_FILTERS, pickedWords, siftGuests, type Filters } from "../src/lib/guestFilters.ts";

const detail = (o: Partial<DetailDef>): DetailDef =>
  ({
    id: "car",
    key: "car",
    labelAr: "السيارة",
    labelEn: "Car",
    kind: "yesno",
    choices: [],
    required: false,
    show: { filter: true, list: true },
    ...o,
  }) as DetailDef;
const event = {
  types: [{ id: "vip", name: "تجريبي", nameEn: null, color: "#111" }],
  sessions: [{ id: "s1", name: "الصباح" }],
  details: [detail({}), detail({ id: "meal", kind: "choice", choices: ["none", "yes"] }), detail({ id: "flight", kind: "text" })],
} as unknown as EventDetail;
const guest = (id: string, o: Partial<Guest> = {}): Guest =>
  ({
    id,
    name: `ضيف ${id}`,
    honorific: null,
    position: null,
    status: "not_called",
    seats: 2,
    stars: 0,
    typeId: null,
    sessionId: null,
    details: {},
    ...o,
  }) as Guest;

const GUESTS = [
  guest("a", { status: "confirmed", typeId: "vip", stars: 5, sessionId: "s1", details: { car: true, meal: "none" } }),
  guest("b", { typeId: "vip", stars: 3, details: { car: false, flight: "SV 100" } }),
  guest("c", { typeId: "retired", needsCall: true }),
];
const latest = new Map([["b", { state: "failed" } as MessageView]]);
const fields = filterFields(event, latest);
const sift = (o: Partial<Filters>) => siftGuests(GUESTS, { ...NO_FILTERS, ...o }, fields, event);
const ids = (o: Partial<Filters>) =>
  sift(o)
    .shown.map((g) => g.id)
    .join("");

describe("the guest list's filters", () => {
  it("each picked filter keeps only the guests it names", () => {
    const cases: [Filters["picked"], string][] = [
      [{ session: "s1" }, "a"],
      [{ session: "none" }, "bc"],
      [{ stars: "3" }, "ab"],
      [{ stage: "failed" }, "b"],
      [{ stage: "needsCall" }, "c"],
      [{ "detail:car": "yes" }, "a"],
      [{ "detail:car": "no" }, "b"],
      [{ "detail:car": "none" }, "c"],
      [{ "detail:flight": "has" }, "b"],
      [{ stars: "3", "detail:car": "no" }, "b"],
      [{ session: "" }, "abc"],
    ];
    for (const [picked, want] of cases) expect(ids({ picked }), JSON.stringify(picked)).toBe(want);
  });
  it("a choice worded like a filter's own value is still that choice", () => {
    expect(ids({ picked: { "detail:meal": "=none" } })).toBe("a");
    expect(ids({ picked: { "detail:meal": "none" } })).toBe("bc");
  });
  it("search reads a guest's own text details", () => {
    expect(ids({ q: "sv 100" })).toBe("b");
  });
  it("a category the event no longer has counts as none", () => {
    expect(ids({ type: "none" })).toBe("c");
  });
  it("a status counts what its tap would show: every other filter applied, its own left out; categories the same", () => {
    const { byStatus, byType, ofAnyType } = sift({ status: "confirmed", type: "vip" });
    expect([byStatus.confirmed.guests, byStatus.not_called.guests, byStatus.not_called.seats]).toEqual([1, 1, 2]);
    expect([byType.get("vip"), byType.get("none"), ofAnyType]).toEqual([1, undefined, 1]);
  });
  it("a picked value the event no longer offers shows no chip", () => {
    expect(pickedWords(fields, { session: "gone" })).toEqual([]);
    expect(pickedWords(fields, { session: "s1" })).toEqual([{ key: "session", word: "الصباح" }]);
  });
  it("without the right to read messages there is no invitation filter", () => {
    expect(filterFields(event, null).map((f) => f.key)).not.toContain("stage");
  });
});
