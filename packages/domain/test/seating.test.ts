import { describe, expect, it } from "vitest";
import {
  allocateSeats,
  can,
  canBeNarrowed,
  checkPicture,
  cleanArrival,
  cleanCardDesign,
  cleanHall,
  cleanMapUrl,
  cleanNumbering,
  cleanOrder,
  cleanPlaceItems,
  cleanZone,
  compareNames,
  declaredTooLarge,
  DEFAULT_CARD_LAYOUT,
  doorLanding,
  doorOpenFor,
  doorOrder,
  onEventDay,
  hallUsage,
  isGap,
  lastFour,
  noSeatYet,
  pictureKey,
  PICTURE_MAX_BYTES,
  planPlacement,
  planUnplace,
  readCardLayout,
  seatLabels,
  seatRows,
  sessionTotals,
  sniffPicture,
  zoneRemoval,
  zoneUsage,
  type PlaceGuest,
  type PlacedGuest,
  type PlaceZone,
} from "../src/index.ts";

const placed = (guestId: string, zoneId: string, seats: number, extra: Partial<PlacedGuest> = {}): PlacedGuest => ({
  guestId,
  zoneId,
  seats,
  status: "confirmed",
  deleted: false,
  seatNos: [],
  ...extra,
});
const guest = (id: string, seats: number, extra: Partial<PlaceGuest> = {}): PlaceGuest => ({
  id,
  seats,
  status: "confirmed",
  deleted: false,
  current: null,
  ...extra,
});
const mapOf = (...gs: PlaceGuest[]) => new Map(gs.map((g) => [g.id, g]));

describe("halls and zones", () => {
  it("a hall needs a name unique in the event and a seat count", () => {
    expect(cleanHall({ name: "  الشاشة   1 ", seats: 300 }, [])).toEqual({
      ok: true,
      hall: { name: "الشاشة 1", nameEn: null, seats: 300 },
    });
    expect(cleanHall({ name: "", seats: 3 }, [])).toEqual({ ok: false, error: "name_required" });
    expect(cleanHall({ name: "القاعة الكبرى", seats: 3 }, ["القاعه الكبري"])).toEqual({ ok: false, error: "name_taken" });
    for (const seats of [0, -1, 2.5, "10", 20_001])
      expect(cleanHall({ name: "قاعة", seats }, [])).toEqual({ ok: false, error: "seats_invalid" });
  });

  it("a zone has seats, optional numbering that covers them, and an optional category", () => {
    const z = cleanZone(
      { name: "كبار الشخصيات", nameEn: "VIP", seats: 40, numbering: { prefix: "a-b", from: 1, to: 20 }, typeId: "t1" },
      [],
    );
    expect(z).toEqual({
      ok: true,
      zone: { name: "كبار الشخصيات", nameEn: "VIP", seats: 40, numbering: { prefix: "A-B", from: 1, to: 20 }, typeId: "t1" },
    });
    expect(cleanZone({ name: "الإعلام", seats: 40, numbering: { prefix: "A", from: 1, to: 30 } }, [])).toEqual({
      ok: false,
      error: "numbering_short",
    });
    expect(cleanZone({ name: "الإعلام", seats: 10, numbering: { prefix: "A", from: 5, to: 1 } }, [])).toEqual({
      ok: false,
      error: "numbering_invalid",
    });
    expect(cleanZone({ name: "الإعلام", seats: 10, numbering: "A1-A10" }, [])).toEqual({ ok: false, error: "numbering_invalid" });
    expect(cleanZone({ name: "الإعلام", seats: 10 }, ["الاعلام"])).toEqual({ ok: false, error: "name_taken" });
    expect(cleanZone({ name: "العائلات", seats: 80 }, [])).toMatchObject({ ok: true, zone: { numbering: null, typeId: null } });
  });

  it("seat labels: a prefix and a range, rows A to C, or plain numbers, never more than the zone's seats", () => {
    expect(seatRows("A-C")).toEqual(["A", "B", "C"]);
    expect(seatRows("VIP")).toEqual(["VIP"]);
    expect(seatLabels({ prefix: "A-B", from: 1, to: 3 }, 6)).toEqual(["A1", "A2", "A3", "B1", "B2", "B3"]);
    expect(seatLabels({ prefix: "A-B", from: 1, to: 3 }, 4)).toEqual(["A1", "A2", "A3", "B1"]);
    expect(seatLabels({ prefix: "", from: 10, to: 12 }, 3)).toEqual(["10", "11", "12"]);
    expect(seatLabels(null, 5)).toEqual([]);
    expect(cleanNumbering({ prefix: "٣", from: 1, to: 9 }, 9)).toEqual({ ok: false, error: "numbering_invalid" });
  });

  it("a new order names every current id once", () => {
    expect(cleanOrder(["b", "a"], ["a", "b"])).toEqual(["b", "a"]);
    expect(cleanOrder(["a", "a"], ["a", "b"])).toBeNull();
    expect(cleanOrder(["a"], ["a", "b"])).toBeNull();
    expect(cleanOrder(["a", "c"], ["a", "b"])).toBeNull();
  });

  it("a zone with guests is deleted only with a zone to move them to or a confirm", () => {
    expect(zoneRemoval(0, { moveTo: null, confirm: false })).toEqual({ ok: true, action: "none" });
    expect(zoneRemoval(3, { moveTo: null, confirm: false })).toEqual({ ok: false, error: "zone_in_use", guests: 3 });
    expect(zoneRemoval(3, { moveTo: "z2", confirm: false })).toEqual({ ok: true, action: "move" });
    expect(zoneRemoval(3, { moveTo: null, confirm: true })).toEqual({ ok: true, action: "unplace" });
  });
});

describe("seats used per zone, hall and session", () => {
  const zones = [
    { id: "z1", seats: 10 },
    { id: "z2", seats: 5 },
    { id: "z3", seats: 4 },
  ];
  const places = [
    placed("g1", "z1", 3),
    placed("g2", "z1", 1),
    placed("g3", "z1", 12 - 4, { status: "declined" }),
    placed("g4", "z2", 2, { deleted: true }),
    placed("g5", "z2", 4),
  ];
  const per = zoneUsage(zones, places);

  it("counts each guest's whole party, and gaps still hold their seats", () => {
    expect(per.get("z1")).toEqual({ capacity: 10, used: 4, gaps: 8, held: 12, free: -2, over: 2, guests: 2, gapGuests: 1 });
    expect(per.get("z2")).toEqual({ capacity: 5, used: 4, gaps: 2, held: 6, free: -1, over: 1, guests: 1, gapGuests: 1 });
    expect(per.get("z3")).toEqual({ capacity: 4, used: 0, gaps: 0, held: 0, free: 4, over: 0, guests: 0, gapGuests: 0 });
  });

  it("a hall adds its zones and names the zones that are over", () => {
    const h = hallUsage({ seats: 18 }, zones, per);
    expect(h).toMatchObject({
      capacity: 18,
      zoneSeats: 19,
      used: 8,
      gaps: 10,
      held: 18,
      free: 0,
      over: 0,
      guests: 3,
      gapGuests: 2,
      overZones: ["z1", "z2"],
      zonesOverHall: true,
    });
  });

  it("a session adds its halls", () => {
    const t = sessionTotals([
      { capacity: 18, used: 8, gaps: 10, held: 18, over: 0, guests: 3, gapGuests: 2 },
      { capacity: 100, used: 120, gaps: 0, held: 120, over: 20, guests: 60, gapGuests: 0 },
    ]);
    expect(t).toEqual({ capacity: 118, used: 128, gaps: 10, held: 138, free: -20, guests: 63, gapGuests: 2, overHalls: 1 });
  });

  it("a declined or deleted guest leaves a gap; a confirmed or pending one does not", () => {
    expect(isGap({ status: "declined", deleted: false })).toBe(true);
    expect(isGap({ status: "confirmed", deleted: true })).toBe(true);
    expect(isGap({ status: "tentative", deleted: false })).toBe(false);
    expect(isGap({ status: "confirmed", deleted: false })).toBe(false);
  });
});

describe("placing guests", () => {
  const plain: PlaceZone = { id: "z1", seats: 10, numbering: null };

  it("checks the request: guests with versions, a group of at most 200, no guest twice", () => {
    expect(cleanPlaceItems([{ guestId: "g1" }, { guestId: "g2", version: 3 }])).toEqual({
      ok: true,
      items: [
        { guestId: "g1", version: 0 },
        { guestId: "g2", version: 3 },
      ],
    });
    expect(cleanPlaceItems([])).toEqual({ ok: false, error: "items_invalid" });
    expect(cleanPlaceItems([{ guestId: "g1" }, { guestId: "g1" }])).toEqual({ ok: false, error: "duplicate_guest" });
    expect(cleanPlaceItems(Array.from({ length: 201 }, (_, i) => ({ guestId: `g${i}` })))).toEqual({ ok: false, error: "too_many" });
    expect(cleanPlaceItems([{ guestId: "g1", version: -1 }])).toEqual({ ok: false, error: "items_invalid" });
  });

  it("places a group in one zone, every party whole", () => {
    const r = planPlacement({
      zone: plain,
      items: [
        { guestId: "g1", version: 0 },
        { guestId: "g2", version: 0 },
      ],
      guests: mapOf(guest("g1", 3), guest("g2", 2)),
      others: [placed("x", "z1", 4)],
      allowOver: false,
    });
    expect(r).toEqual({
      ok: true,
      over: 0,
      rows: [
        { guestId: "g1", seatNos: [], seats: 3, current: null },
        { guestId: "g2", seatNos: [], seats: 2, current: null },
      ],
    });
  });

  it("places the whole delegation after confirmation, assigning every available seat number", () => {
    const zone: PlaceZone = { id: "zn", seats: 14, numbering: { prefix: "A", from: 1, to: 14 } };
    const big = guest("d1", 12);
    const ok = planPlacement({ zone, items: [{ guestId: "d1", version: 0 }], guests: mapOf(big), others: [], allowOver: false });
    expect(ok.ok && ok.rows[0]!.seatNos).toEqual(Array.from({ length: 12 }, (_, i) => `A${i + 1}`));
    const tenSeatsFree = [placed("x", "zn", 4, { seatNos: ["A1", "A2", "A3", "A4"] })];
    expect(
      planPlacement({ zone, items: [{ guestId: "d1", version: 0 }], guests: mapOf(big), others: tenSeatsFree, allowOver: false }),
    ).toEqual({
      ok: false,
      error: "over_capacity",
      free: 10,
      need: 12,
      over: 2,
    });
    const over = planPlacement({ zone, items: [{ guestId: "d1", version: 0 }], guests: mapOf(big), others: tenSeatsFree, allowOver: true });
    expect(over, "with the confirm the party goes whole").toEqual({
      ok: true,
      over: 2,
      rows: [{ guestId: "d1", seatNos: ["A5", "A6", "A7", "A8", "A9", "A10", "A11", "A12", "A13", "A14"], seats: 12, current: null }],
    });
  });

  it("over capacity only with the flag, and the result says by how much", () => {
    const items = [{ guestId: "g1", version: 0 }];
    const others = [placed("x", "z1", 9)];
    expect(planPlacement({ zone: plain, items, guests: mapOf(guest("g1", 2)), others, allowOver: false })).toEqual({
      ok: false,
      error: "over_capacity",
      free: 1,
      need: 2,
      over: 1,
    });
    expect(planPlacement({ zone: plain, items, guests: mapOf(guest("g1", 2)), others, allowOver: true })).toMatchObject({
      ok: true,
      over: 1,
    });
    const withGap = [placed("x", "z1", 8), placed("gap", "z1", 2, { status: "declined" })];
    expect(planPlacement({ zone: plain, items, guests: mapOf(guest("g1", 1)), others: withGap, allowOver: false })).toMatchObject({
      ok: false,
      error: "over_capacity",
    });
  });

  it("a guest already over in this zone can be placed again without the confirm when nothing grows", () => {
    const zone: PlaceZone = { id: "z1", seats: 3, numbering: null };
    const g = guest("g1", 5, { current: { zoneId: "z1", version: 4, seatNos: [] } });
    expect(planPlacement({ zone, items: [{ guestId: "g1", version: 4 }], guests: mapOf(g), others: [], allowOver: false })).toMatchObject({
      ok: true,
      over: 2,
    });
  });

  it("one place per guest per session: placing a placed guest elsewhere is a move of their one place", () => {
    const g = guest("g1", 2, { current: { zoneId: "z9", version: 2, seatNos: [] } });
    const r = planPlacement({ zone: plain, items: [{ guestId: "g1", version: 2 }], guests: mapOf(g), others: [], allowOver: false });
    expect(r).toEqual({
      ok: true,
      over: 0,
      rows: [{ guestId: "g1", seatNos: [], seats: 2, current: { zoneId: "z9", version: 2, seatNos: [] } }],
    });
  });

  it("a version that does not match is a conflict, never a silent overwrite", () => {
    const g = guest("g1", 2, { current: { zoneId: "z9", version: 3, seatNos: [] } });
    expect(planPlacement({ zone: plain, items: [{ guestId: "g1", version: 2 }], guests: mapOf(g), others: [], allowOver: false })).toEqual({
      ok: false,
      error: "stale",
      guestIds: ["g1"],
    });
    expect(planPlacement({ zone: plain, items: [{ guestId: "g1", version: 0 }], guests: mapOf(g), others: [], allowOver: false })).toEqual({
      ok: false,
      error: "stale",
      guestIds: ["g1"],
    });
    expect(planUnplace([{ guestId: "g1", version: 2 }], mapOf(g))).toEqual({ ok: false, error: "stale", guestIds: ["g1"] });
    expect(planUnplace([{ guestId: "g1", version: 3 }], mapOf(g))).toEqual({ ok: true, guestIds: ["g1"] });
    expect(planUnplace([{ guestId: "g2", version: 1 }], mapOf(g))).toEqual({ ok: false, error: "not_placed", guestIds: ["g2"] });
  });

  it("a deleted or declined guest is not placed", () => {
    expect(
      planPlacement({
        zone: plain,
        items: [{ guestId: "g1", version: 0 }],
        guests: mapOf(guest("g1", 1, { deleted: true })),
        others: [],
        allowOver: true,
      }),
    ).toEqual({ ok: false, error: "guest_not_found", guestIds: ["g1"] });
    expect(
      planPlacement({
        zone: plain,
        items: [{ guestId: "g1", version: 0 }],
        guests: mapOf(guest("g1", 1, { status: "declined" })),
        others: [],
        allowOver: true,
      }),
    ).toEqual({ ok: false, error: "guest_declined", guestIds: ["g1"] });
    expect(
      planPlacement({ zone: plain, items: [{ guestId: "nobody", version: 0 }], guests: mapOf(), others: [], allowOver: true }),
    ).toMatchObject({ ok: false, error: "guest_not_found" });
  });
});

describe("seat numbers", () => {
  const numbered: PlaceZone = { id: "zn", seats: 6, numbering: { prefix: "A-B", from: 1, to: 3 } };
  const labels = seatLabels(numbered.numbering, 6);

  it("a party gets a run in one row first, then across rows, then the first free seats", () => {
    expect(allocateSeats(labels, new Set(["A1"]), 2, numbered.numbering)).toEqual(["A2", "A3"]);
    expect(allocateSeats(labels, new Set(["A2"]), 2, numbered.numbering)).toEqual(["B1", "B2"]);
    expect(allocateSeats(labels, new Set(["A2", "B2"]), 2, numbered.numbering)).toEqual(["A3", "B1"]);
    expect(allocateSeats(labels, new Set(["A2", "A3", "B2"]), 3, numbered.numbering)).toEqual(["A1", "B1", "B3"]);
    expect(allocateSeats(labels, new Set(["A1", "A2", "A3", "B1"]), 3, numbered.numbering)).toEqual([]);
  });

  it("each guest of a group gets their own seats, after the seats already taken", () => {
    const r = planPlacement({
      zone: numbered,
      items: [
        { guestId: "g1", version: 0 },
        { guestId: "g2", version: 0 },
      ],
      guests: mapOf(guest("g1", 2), guest("g2", 2)),
      others: [placed("x", "zn", 1, { seatNos: ["A1"] })],
      allowOver: false,
    });
    expect(r.ok && r.rows.map((x) => x.seatNos)).toEqual([
      ["A2", "A3"],
      ["B1", "B2"],
    ]);
  });

  it("a guest who stays in the zone keeps their seats", () => {
    const g = guest("g1", 2, { current: { zoneId: "zn", version: 1, seatNos: ["B2", "B3"] } });
    const r = planPlacement({ zone: numbered, items: [{ guestId: "g1", version: 1 }], guests: mapOf(g), others: [], allowOver: false });
    expect(r.ok && r.rows[0]!.seatNos).toEqual(["B2", "B3"]);
  });

  it("chosen seats must be the zone's, free, not repeated, for one guest, and no more than the party", () => {
    const items = [{ guestId: "g1", version: 0 }];
    const gs = mapOf(guest("g1", 2), guest("g2", 1));
    const others = [placed("x", "zn", 1, { seatNos: ["A1"] })];
    expect(planPlacement({ zone: numbered, items, guests: gs, others, allowOver: false, seatNos: ["b 3", "a2"] })).toMatchObject({
      ok: true,
      rows: [{ seatNos: ["B3", "A2"] }],
    });
    expect(planPlacement({ zone: numbered, items, guests: gs, others, allowOver: false, seatNos: ["A1"] })).toEqual({
      ok: false,
      error: "seat_taken",
    });
    expect(planPlacement({ zone: numbered, items, guests: gs, others, allowOver: false, seatNos: ["C1"] })).toEqual({
      ok: false,
      error: "seat_numbers_invalid",
    });
    expect(planPlacement({ zone: numbered, items, guests: gs, others, allowOver: false, seatNos: ["A2", "A2"] })).toEqual({
      ok: false,
      error: "seat_numbers_invalid",
    });
    expect(planPlacement({ zone: numbered, items, guests: gs, others, allowOver: false, seatNos: ["A2", "A3", "B1"] })).toEqual({
      ok: false,
      error: "seat_numbers_too_many",
    });
    expect(
      planPlacement({
        zone: numbered,
        items: [...items, { guestId: "g2", version: 0 }],
        guests: gs,
        others,
        allowOver: false,
        seatNos: ["A2"],
      }),
    ).toEqual({ ok: false, error: "seat_numbers_group" });
    expect(
      planPlacement({ zone: { id: "z1", seats: 9, numbering: null }, items, guests: gs, others: [], allowOver: false, seatNos: ["1"] }),
    ).toEqual({ ok: false, error: "seat_numbers_invalid" });
  });
});

describe("the door", () => {
  it("shows the last 4 digits only, and nothing for a number too short to be a phone", () => {
    expect(lastFour("0525001234")).toBe("1234");
    expect(lastFour("+966 52 500 ٥٦٧٨")).toBe("5678");
    expect(lastFour("12345")).toBeNull();
    expect(lastFour(null)).toBeNull();
    expect(lastFour("")).toBeNull();
  });

  it("orders by zone, then name without the honorific; guests with no zone last", () => {
    const rows = [
      { name: "الدكتور سالم التجريبي", zoneSort: 1, zoneName: "الإعلام" },
      { name: "أحمد التجريبي", zoneSort: 1, zoneName: "الإعلام" },
      { name: "معالي بدر التجريبي", zoneSort: 0, zoneName: "كبار الشخصيات" },
      { name: "آمنة التجريبية", zoneSort: null, zoneName: null },
      { name: "ثامر التجريبي", zoneSort: 0, zoneName: "كبار الشخصيات" },
    ];
    expect(doorOrder(rows).map((r) => r.name)).toEqual([
      "معالي بدر التجريبي",
      "ثامر التجريبي",
      "أحمد التجريبي",
      "الدكتور سالم التجريبي",
      "آمنة التجريبية",
    ]);
    expect(compareNames("إبراهيم", "ابراهيم")).toBe(compareNames("ابراهيم", "ابراهيم"));
  });

  it("ends with confirmed guests of the session who have no place yet", () => {
    const gs = [
      { id: "a", name: "سالم", status: "confirmed" as const, deleted: false, sessionId: "s1" },
      { id: "b", name: "بدر", status: "confirmed" as const, deleted: false, sessionId: null },
      { id: "c", name: "حمد", status: "confirmed" as const, deleted: false, sessionId: "s2" },
      { id: "d", name: "جابر", status: "declined" as const, deleted: false, sessionId: "s1" },
      { id: "e", name: "خالد", status: "confirmed" as const, deleted: true, sessionId: "s1" },
      { id: "f", name: "ثامر", status: "confirmed" as const, deleted: false, sessionId: "s1" },
    ];
    expect(noSeatYet(gs, "s1", new Set(["f"])).map((g) => g.id)).toEqual(["b", "a"]);
    expect(noSeatYet(gs, null, new Set()).map((g) => g.id)).toEqual(["b", "f", "c", "a"]);
  });

  it("an arrival admits 0 up to the party's seats: part of a delegation (7 of 12), or the tick taken back", () => {
    expect(cleanArrival(7, 12)).toEqual({ ok: true, seats: 7 });
    expect(cleanArrival(0, 12)).toEqual({ ok: true, seats: 0 });
    expect(cleanArrival(13, 12)).toEqual({ ok: false, error: "seats_invalid" });
    expect(cleanArrival(1.5, 12)).toEqual({ ok: false, error: "seats_invalid" });
    expect(cleanArrival("3", 12)).toEqual({ ok: false, error: "seats_invalid" });
  });
});

describe("who may do what at the board and the door", () => {
  it("managers and admins set halls and place; coordinators see the board; the client only totals", () => {
    for (const a of ["venue.manage", "seating.place", "photo.manage", "card.manage"] as const) {
      expect([can("admin", a), can("manager", a), can("coordinator", a), can("door", a), can("client", a)]).toEqual([
        true,
        true,
        false,
        false,
        false,
      ]);
    }
    expect([
      can("coordinator", "seating.read"),
      can("client", "seating.read"),
      can("client", "seating.totals"),
      can("door", "seating.read"),
    ]).toEqual([true, false, true, false]);
  });

  it("door staff read the door list, tick arrivals and see photos; no phones, no guest list, no dashboard", () => {
    expect(["door.read", "arrival.mark", "photo.read"].map((a) => can("door", a as never))).toEqual([true, true, true]);
    expect(
      ["guest.read", "guest.readPhones", "dashboard.read", "report.read", "people.read", "guest.update"].map((a) =>
        can("door", a as never),
      ),
    ).toEqual([false, false, false, false, false, false]);
    expect([can("client", "door.read"), can("client", "photo.read"), can("client", "arrival.mark")]).toEqual([false, false, false]);
    expect(canBeNarrowed("door")).toBe(true);
  });
});

describe("the card design", () => {
  const good = {
    font: "cairo",
    layout: {
      background: "upload",
      title: { ar: "دعوة", en: "Invitation" },
      line: { ar: "يسعدنا حضوركم\nمساء الخميس" },
      place: { ar: "قاعة الفحص" },
      date: "2026-12-31",
      time: "7:30",
      mapUrl: "https://maps.example.com/?q=1,2",
      showCalendar: false,
      position: "bottom",
      nameSize: 115,
      nameOffset: -12,
    },
  };

  it("takes a design in the fixed schema, with defaults for what is left out", () => {
    const r = cleanCardDesign(good);
    expect(r).toEqual({
      ok: true,
      design: {
        font: "cairo",
        layout: {
          background: "upload",
          title: { ar: "دعوة", en: "Invitation" },
          line: { ar: "يسعدنا حضوركم\nمساء الخميس", en: null },
          place: { ar: "قاعة الفحص", en: null },
          date: "2026-12-31",
          time: "07:30",
          mapUrl: "https://maps.example.com/?q=1,2",
          showCalendar: false,
          showPlace: false,
          position: "bottom",
          nameSize: 115,
          nameOffset: -12,
        },
      },
    });
    expect(cleanCardDesign({ layout: { showPlace: true } })).toMatchObject({ ok: true, design: { layout: { showPlace: true } } });
    expect(cleanCardDesign({})).toEqual({ ok: true, design: { font: "plex", layout: DEFAULT_CARD_LAYOUT } });
  });

  it("refuses anything outside the schema: unknown fields, fonts, positions, sizes, dates, links", () => {
    const bad = (patch: Record<string, unknown>, top: Record<string, unknown> = {}) =>
      cleanCardDesign({ ...good, ...top, layout: { ...good.layout, ...patch } });
    expect(bad({}, { font: "comic" })).toEqual({ ok: false, error: "design_invalid", field: "font" });
    expect(bad({}, { script: "x" })).toEqual({ ok: false, error: "design_invalid", field: "script" });
    expect(bad({ x: 10, y: 20 })).toMatchObject({ ok: false, field: "layout.x" });
    expect(bad({ position: "left" })).toMatchObject({ field: "layout.position" });
    expect(bad({ background: "https://elsewhere.example.com/a.png" })).toMatchObject({ field: "layout.background" });
    expect(bad({ nameSize: 200 })).toMatchObject({ field: "layout.nameSize" });
    expect(bad({ nameSize: 101 })).toMatchObject({ field: "layout.nameSize" });
    expect(bad({ nameOffset: 41 })).toMatchObject({ field: "layout.nameOffset" });
    expect(bad({ date: "2026-02-30" })).toMatchObject({ field: "layout.date" });
    expect(bad({ time: "25:00" })).toMatchObject({ field: "layout.time" });
    expect(bad({ title: { ar: "x".repeat(121) } })).toMatchObject({ field: "layout.title" });
    expect(bad({ title: { ar: "دعوة", html: "<b>" } })).toMatchObject({ field: "layout.title" });
    expect(bad({ showCalendar: "yes" })).toMatchObject({ field: "layout.showCalendar" });
    expect(bad({ showPlace: 1 })).toMatchObject({ field: "layout.showPlace" });
    for (const url of [
      "http://maps.example.com",
      "javascript:alert(1)",
      "https://user:pw@maps.example.com",
      "https://localhost/x",
      "https://maps.example.com/a b",
      "data:text/html,x",
    ]) {
      expect(cleanMapUrl(url)).toEqual({ ok: false });
    }
    expect(cleanCardDesign("not a design")).toMatchObject({ ok: false, field: "design" });
  });

  it("reads a stored layout back, and falls back to the default for anything unreadable", () => {
    const r = cleanCardDesign(good);
    expect(readCardLayout(JSON.stringify(r.ok ? r.design.layout : null))).toEqual(r.ok ? r.design.layout : null);
    expect(readCardLayout("{broken")).toEqual(DEFAULT_CARD_LAYOUT);
    expect(readCardLayout(null)).toEqual(DEFAULT_CARD_LAYOUT);
  });
});

describe("pictures (guest photos and card backgrounds)", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const webp = new Uint8Array(
    [..."RIFF"]
      .map((c) => c.charCodeAt(0))
      .concat(
        [1, 0, 0, 0],
        [..."WEBPVP8 "].map((c) => c.charCodeAt(0)),
      ),
  );
  const text = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

  it("reads the type from the bytes: JPEG, PNG and WebP only", () => {
    expect([sniffPicture(jpeg), sniffPicture(png), sniffPicture(webp)]).toEqual(["image/jpeg", "image/png", "image/webp"]);
    expect(sniffPicture(text("GIF89a"))).toBeNull();
    expect(sniffPicture(text("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(sniffPicture(text("%PDF-1.7"))).toBeNull();
    expect(sniffPicture(text("RIFF0000WAVE"))).toBeNull();
    expect(sniffPicture(new Uint8Array([0xff, 0xd8]))).toBeNull();
  });

  it("refuses an empty file, one over 2 MB, and anything that is not one of the three", () => {
    expect(checkPicture(new Uint8Array())).toEqual({ ok: false, error: "picture_empty" });
    const big = new Uint8Array(PICTURE_MAX_BYTES + 1);
    big.set(jpeg);
    expect(checkPicture(big)).toEqual({ ok: false, error: "picture_too_large" });
    const edge = new Uint8Array(PICTURE_MAX_BYTES);
    edge.set(png);
    expect(checkPicture(edge)).toEqual({ ok: true, type: "image/png", size: PICTURE_MAX_BYTES });
    expect(checkPicture(text("<html>"))).toEqual({ ok: false, error: "picture_type" });
    expect([declaredTooLarge(String(PICTURE_MAX_BYTES + 1)), declaredTooLarge(String(PICTURE_MAX_BYTES)), declaredTooLarge(null)]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("keeps each picture under its organisation, with a fresh name", () => {
    expect(pictureKey("org_1", "person", "p1", "abc")).toBe("orgs/org_1/people/p1/abc");
    expect(pictureKey("org/../x", "card", "ev 1", "n")).toBe("orgs/org____x/cards/ev_1/n");
  });
});

describe("the door day", () => {
  const at = (iso: string) => Date.parse(iso);
  it("opens at midnight of the event's date, Riyadh time, and closes at 6 the next morning", () => {
    expect(onEventDay("2027-01-14", at("2027-01-13T20:59:00Z"))).toBe(false);
    expect(onEventDay("2027-01-14", at("2027-01-13T21:00:00Z"))).toBe(true);
    expect(onEventDay("2027-01-14", at("2027-01-14T20:30:00Z"))).toBe(true);
    expect(onEventDay("2027-01-14", at("2027-01-15T02:59:00Z"))).toBe(true);
    expect(onEventDay("2027-01-14", at("2027-01-15T03:00:00Z"))).toBe(false);
  });
  it("an event with no date has no door day", () => {
    expect(onEventDay(null, Date.now())).toBe(false);
    expect(onEventDay("", Date.now())).toBe(false);
  });
  it("only door staff are held to the day", () => {
    const off = at("2027-03-01T10:00:00Z");
    expect(doorOpenFor("door", "2027-01-14", off)).toBe(false);
    expect(doorOpenFor("coordinator", "2027-01-14", off)).toBe(true);
    expect(doorOpenFor("manager", null, off)).toBe(true);
    expect(doorOpenFor("door", "2027-03-01", off)).toBe(true);
  });

  const evs = [
    { id: "later", startsOn: "2027-03-20" },
    { id: "soon", startsOn: "2027-03-05" },
    { id: "today", startsOn: "2027-03-01" },
    { id: "today2", startsOn: "2027-03-01" },
    { id: "undated", startsOn: null },
    { id: "past", startsOn: "2027-02-01" },
  ];
  const morning = at("2027-03-01T07:00:00Z");
  it("lands door staff on today's event before any other, the one used last if several are today", () => {
    expect(doorLanding(evs, morning, null)).toBe("today");
    expect(doorLanding(evs, morning, "later")).toBe("today");
    expect(doorLanding(evs, morning, "today2")).toBe("today2");
    expect(doorLanding(evs, at("2027-03-01T23:00:00Z"), "soon"), "past midnight, the evening's door stays open until 6").toBe("today");
  });
  it("else on the soonest event ahead, else on the one used last, else on none", () => {
    const noneToday = evs.filter((e) => !e.id.startsWith("today"));
    expect(doorLanding(noneToday, morning, "past")).toBe("soon");
    expect(
      doorLanding(
        evs.filter((e) => e.id === "past" || e.id === "undated"),
        morning,
        "past",
      ),
    ).toBe("past");
    expect(
      doorLanding(
        evs.filter((e) => e.id === "past" || e.id === "undated"),
        morning,
        "gone",
      ),
    ).toBeNull();
    expect(doorLanding([], morning, null)).toBeNull();
  });
});
