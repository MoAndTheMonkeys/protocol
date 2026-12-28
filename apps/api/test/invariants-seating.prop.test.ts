import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  deeper,
  grownBy,
  invariantsWorld,
  linesNow,
  overByZone,
  placementOwners,
  racing,
  seatsGivenTwice,
  seatsOutsideTheirZone,
  versionsNow,
  versionsThatFell,
  type World,
} from "./invariantsWorld.ts";
import type { Answer } from "./adminApp.ts";

const GUESTS = 4;

type Step =
  | { kind: "look" }
  | { kind: "place"; guests: number[]; zone: number; allowOver: boolean; seatIndex: number | null }
  | { kind: "unplace"; guest: number }
  | { kind: "guestSeats"; guest: number; seats: number }
  | { kind: "guestStatus"; guest: number; status: "declined" | "confirmed" }
  | { kind: "guestDelete"; guest: number }
  | { kind: "guestRestore"; guest: number }
  | { kind: "zoneSeats"; zone: number; seats: number; confirm: boolean; renumberTo: number | null }
  | { kind: "tableSeats"; seats: number; confirm: boolean }
  | { kind: "zoneDelete"; zone: number; moveTo: number | null; confirm: boolean; allowOver: boolean }
  | { kind: "hallDelete"; confirm: boolean };

const guestIndex = fc.integer({ min: 0, max: GUESTS - 1 });
const zoneIndex = fc.integer({ min: 0, max: 3 });

const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 2, arbitrary: fc.constant<Step>({ kind: "look" }) },
  {
    weight: 10,
    arbitrary: fc.record({
      kind: fc.constant("place" as const),
      guests: fc.uniqueArray(guestIndex, { minLength: 1, maxLength: 3 }),
      zone: fc.constantFrom(0, 0, 1, 2, 2, 3),
      allowOver: fc.boolean(),
      seatIndex: fc.option(fc.integer({ min: 0, max: 7 }), { nil: null }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("unplace" as const), guest: guestIndex }) },
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constant("guestSeats" as const), guest: guestIndex, seats: fc.integer({ min: 1, max: 4 }) }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("guestStatus" as const),
      guest: guestIndex,
      status: fc.constantFrom("declined" as const, "confirmed" as const),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("guestDelete" as const), guest: guestIndex }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("guestRestore" as const), guest: guestIndex }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("zoneSeats" as const),
      zone: zoneIndex,
      seats: fc.integer({ min: 1, max: 8 }),
      confirm: fc.boolean(),
      renumberTo: fc.option(fc.integer({ min: 1, max: 9 }), { nil: null }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant("tableSeats" as const), seats: fc.integer({ min: 1, max: 5 }), confirm: fc.boolean() }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("zoneDelete" as const),
      zone: zoneIndex,
      moveTo: fc.option(zoneIndex, { nil: null }),
      confirm: fc.boolean(),
      allowOver: fc.boolean(),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("hallDelete" as const), confirm: fc.constant(false) }) },
);

const turn = fc.record({ actor: fc.constantFrom(0, 1), looksFirst: fc.boolean(), step });
const actorStep = fc.record({
  actor: fc.constantFrom(0, 1),
  looksFirst: fc.boolean(),
  step,
  racedBy: fc.option(turn, { nil: null, freq: 2 }),
});

type Seen = { guests: Map<string, number>; places: Map<string, number>; zones: Map<string, number>; halls: Map<string, number> };

async function venue(w: World) {
  const open = await w.call("POST", "/events/e1/halls", { name: "القاعة الكبرى", seats: 30 });
  const hallId = open.body.hall!.id;
  const numbered = await w.call("POST", `/events/e1/halls/${hallId}/zones`, {
    name: "منطقة أ",
    seats: 6,
    numbering: { prefix: "A", from: 1, to: 6 },
  });
  const plain = await w.call("POST", `/events/e1/halls/${hallId}/zones`, { name: "منطقة ب", seats: 4 });
  const tables = await w.call("POST", "/events/e1/halls", { name: "قاعة الطاولات", tables: { count: 2, seats: 3, numbered: true } });
  const tableZones = tables.body.hall!.zones.map((z) => z.id);
  return {
    zones: [numbered.body.zone!.id, plain.body.zone!.id, ...tableZones],
    tablesHall: tables.body.hall!.id,
  };
}

function look(w: World): Seen {
  const guests = new Map(
    (w.raw.prepare("SELECT id, version FROM guest").all() as { id: string; version: number }[]).map((r) => [r.id, r.version]),
  );
  const places = new Map(
    (w.raw.prepare("SELECT guest_id AS g, version FROM placement").all() as { g: string; version: number }[]).map((r) => [r.g, r.version]),
  );
  const zones = new Map(
    (w.raw.prepare("SELECT id, version FROM zone").all() as { id: string; version: number }[]).map((r) => [r.id, r.version]),
  );
  const halls = new Map(
    (w.raw.prepare("SELECT id, version FROM hall").all() as { id: string; version: number }[]).map((r) => [r.id, r.version]),
  );
  return { guests, places, zones, halls };
}

type Outcome = { answer: Answer; mayGoOver: string[] };

async function act(
  w: World,
  v: { zones: string[]; tablesHall: string },
  seen: Seen[],
  actor: number,
  looksFirst: boolean,
  s: Step,
): Promise<Outcome> {
  if (looksFirst) seen[actor] = look(w);
  const me = seen[actor]!;
  const gid = (i: number) => w.guestIds[i]!;
  const none: Outcome = { answer: { status: 200, body: {} }, mayGoOver: [] };
  switch (s.kind) {
    case "look":
      seen[actor] = look(w);
      return none;
    case "place": {
      const zoneId = v.zones[s.zone]!;
      const labels = ["A1", "A2", "A3", "A4", "A5", "A6", "1", "2"];
      const seatNos = s.seatIndex !== null && s.guests.length === 1 ? [labels[s.seatIndex]!] : undefined;
      const answer = await w.call("POST", "/events/e1/seating/place", {
        sessionId: null,
        zoneId,
        items: s.guests.map((i) => ({ guestId: gid(i), version: me.places.get(gid(i)) ?? 0 })),
        allowOver: s.allowOver,
        ...(seatNos ? { seatNos } : {}),
      });
      return { answer, mayGoOver: s.allowOver && answer.status === 200 ? [zoneId] : [] };
    }
    case "unplace":
      return {
        answer: await w.call("POST", "/events/e1/seating/unplace", {
          sessionId: null,
          items: [{ guestId: gid(s.guest), version: me.places.get(gid(s.guest)) ?? 0 }],
        }),
        mayGoOver: [],
      };
    case "guestSeats": {
      const answer = await w.call("PATCH", `/guests/${gid(s.guest)}`, {
        version: me.guests.get(gid(s.guest)) ?? 1,
        changes: { seats: s.seats },
      });
      const placedIn = w.raw.prepare("SELECT zone_id AS z FROM placement WHERE guest_id = ? AND removed_at IS NULL").all(gid(s.guest)) as {
        z: string;
      }[];
      return { answer, mayGoOver: answer.status === 200 ? placedIn.map((p) => p.z) : [] };
    }
    case "guestStatus":
      return {
        answer: await w.call("PATCH", `/guests/${gid(s.guest)}`, {
          version: me.guests.get(gid(s.guest)) ?? 1,
          changes: { status: s.status },
        }),
        mayGoOver: [],
      };
    case "guestDelete":
      return { answer: await w.call("DELETE", `/guests/${gid(s.guest)}`, { version: me.guests.get(gid(s.guest)) ?? 1 }), mayGoOver: [] };
    case "guestRestore":
      return {
        answer: await w.call("POST", `/guests/${gid(s.guest)}/restore`, { version: me.guests.get(gid(s.guest)) ?? 1 }),
        mayGoOver: [],
      };
    case "zoneSeats": {
      const zoneId = v.zones[s.zone]!;
      const isTable = s.zone >= 2;
      const numbering =
        !isTable && s.zone === 0 && s.renumberTo !== null ? { prefix: "A", from: 1, to: Math.max(s.renumberTo, s.seats) } : undefined;
      const answer = await w.call("PATCH", `/events/e1/zones/${zoneId}`, {
        version: me.zones.get(zoneId) ?? 1,
        seats: s.seats,
        confirm: s.confirm,
        ...(s.zone === 0 ? { numbering: numbering ?? { prefix: "A", from: 1, to: Math.max(6, s.seats) } } : {}),
      });
      return { answer, mayGoOver: s.confirm && answer.status === 200 ? [zoneId] : [] };
    }
    case "tableSeats": {
      const seenTables = v.zones.slice(2).map((id, i) => ({ id, no: i + 1, version: me.zones.get(id) ?? 1 }));
      const answer = await w.call("PATCH", `/events/e1/halls/${v.tablesHall}/tables`, {
        from: 1,
        to: 2,
        seats: s.seats,
        seen: seenTables,
        confirm: s.confirm,
      });
      return { answer, mayGoOver: s.confirm && answer.status === 200 ? v.zones.slice(2) : [] };
    }
    case "zoneDelete": {
      const zoneId = v.zones[s.zone]!;
      const moveTo = s.moveTo === null ? null : v.zones[s.moveTo]!;
      const body = { version: me.zones.get(zoneId) ?? 1, moveTo, confirm: s.confirm };
      let answer = await w.call("DELETE", `/events/e1/zones/${zoneId}`, body);
      if (answer.status === 409 && answer.body.error === "over_capacity" && s.allowOver)
        answer = await w.call("DELETE", `/events/e1/zones/${zoneId}`, {
          ...body,
          allowOver: { from: zoneId, to: moveTo, sessions: answer.body.sessions },
        });
      return { answer, mayGoOver: s.allowOver && moveTo && answer.status === 200 ? [moveTo] : [] };
    }
    case "hallDelete":
      return {
        answer: await w.call("DELETE", `/events/e1/halls/${v.tablesHall}`, {
          version: me.halls.get(v.tablesHall) ?? 1,
          confirm: s.confirm,
        }),
        mayGoOver: [],
      };
  }
}

const isServerError = (a: Answer) => a.status >= 500;

describe("Invariant 2: no seat twice, and no zone over its seats without the person's confirm", () => {
  it("two teammates placing, moving, resizing and deleting, each from what they last saw, one landing between the other's read and write", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 1, max: 3 }), { minLength: GUESTS, maxLength: GUESTS }),
        fc.array(actorStep, { minLength: 4, maxLength: 14 }),
        async (partySizes, steps) => {
          const w = invariantsWorld(partySizes);
          const v = await venue(w);
          const seen = [look(w), look(w)];
          for (const { actor, looksFirst, step: s, racedBy } of steps) {
            const overBefore = overByZone(w.raw);
            const [first, second] = await racing(
              w.hooks,
              () => act(w, v, seen, actor, looksFirst, s),
              racedBy ? () => act(w, v, seen, racedBy.actor, racedBy.looksFirst, racedBy.step) : null,
            );
            const outcomes = [first, second].filter((o): o is Outcome => o !== null);
            for (const o of outcomes) expect(isServerError(o.answer), JSON.stringify(o.answer.body)).toBe(false);
            expect(seatsGivenTwice(w.raw)).toEqual([]);
            expect(seatsOutsideTheirZone(w.raw)).toEqual([]);
            const mayGoOver = new Set(outcomes.flatMap((o) => o.mayGoOver));
            const overAfter = overByZone(w.raw);
            const wentOver = [...overAfter]
              .filter(([key, over]) => over > (overBefore.get(key) ?? 0) && !mayGoOver.has(key.split("|")[0]!))
              .map(([key, over]) => `${key} from ${overBefore.get(key) ?? 0} to ${over}`);
            expect(wentOver).toEqual([]);
          }
        },
      ),
      { numRuns: deeper(40) },
    );
  }, 60_000);
});

const into = fc.constantFrom("numbered" as const, "table" as const, "plain" as const);
const seldomConfirmed = fc.constantFrom(false, false, false, true);
const racedWrite = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("place" as const),
      guests: fc.uniqueArray(fc.integer({ min: 0, max: GUESTS - 1 }), { minLength: 1, maxLength: 2 }),
      into,
      allowOver: seldomConfirmed,
      seat: fc.option(fc.constantFrom("A1", "A2", "A3", "1", "2"), { nil: null }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant("resize" as const), into, seats: fc.integer({ min: 1, max: 6 }), confirm: seldomConfirmed }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("moveIn" as const), into, allowOver: seldomConfirmed }) },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("grow" as const),
      guest: fc.integer({ min: 0, max: GUESTS - 1 }),
      seats: fc.integer({ min: 1, max: 4 }),
    }),
  },
);
type RacedWrite = typeof racedWrite extends fc.Arbitrary<infer W> ? W : never;
const placeInto = (zone: "numbered" | "table" | "plain") =>
  fc.record({
    kind: fc.constant("place" as const),
    guests: fc.uniqueArray(fc.integer({ min: 0, max: GUESTS - 1 }), { minLength: 1, maxLength: 2 }),
    into: fc.constant(zone),
    allowOver: seldomConfirmed,
    seat: fc.option(fc.constantFrom("A1", "A2", "A3", "1", "2"), { nil: null }),
  });
const moveInto = (zone: "numbered" | "table" | "plain") =>
  fc.record({ kind: fc.constant("moveIn" as const), into: fc.constant(zone), allowOver: seldomConfirmed });
const resizeOf = (zone: "numbered" | "table" | "plain") =>
  fc.record({
    kind: fc.constant("resize" as const),
    into: fc.constant(zone),
    seats: fc.integer({ min: 1, max: 6 }),
    confirm: seldomConfirmed,
  });
const inEitherOrder = (pair: fc.Arbitrary<[RacedWrite, RacedWrite]>) =>
  fc.tuple(pair, fc.boolean()).map(([[a, b], swap]): [RacedWrite, RacedWrite] => (swap ? [b, a] : [a, b]));
const twoPlaces = into.chain((zone) => fc.tuple(placeInto(zone), placeInto(zone)));
const aPlaceAndAMove = inEitherOrder(into.chain((zone) => fc.tuple(placeInto(zone), moveInto(zone))));
const aPlaceAndAResize = inEitherOrder(into.chain((zone) => fc.tuple(placeInto(zone), resizeOf(zone))));
const anyTwoWrites = fc.tuple(racedWrite, racedWrite);

async function twoZonesAndASpare(w: World) {
  const hall = await w.call("POST", "/events/e1/halls", { name: "القاعة", seats: 30 });
  const hallId = hall.body.hall!.id;
  const numbered = await w.call("POST", `/events/e1/halls/${hallId}/zones`, {
    name: "أ",
    seats: 4,
    numbering: { prefix: "A", from: 1, to: 4 },
  });
  const plain = await w.call("POST", `/events/e1/halls/${hallId}/zones`, { name: "ب", seats: 4 });
  const spare = await w.call("POST", `/events/e1/halls/${hallId}/zones`, { name: "احتياط", seats: 6 });
  const tables = await w.call("POST", "/events/e1/halls", { name: "الطاولات", tables: { count: 1, seats: 4, numbered: true } });
  return {
    numbered: numbered.body.zone!.id,
    table: tables.body.hall!.zones[0]!.id,
    plain: plain.body.zone!.id,
    spare: spare.body.zone!.id,
  };
}

async function racedAct(w: World, z: { numbered: string; table: string; plain: string; spare: string }, x: RacedWrite): Promise<Outcome> {
  const zoneVersion = (id: string) =>
    (w.raw.prepare("SELECT version FROM zone WHERE id = ?").get(id) as { version: number } | undefined)?.version ?? 1;
  const placeVersion = (g: string) =>
    (w.raw.prepare("SELECT version FROM placement WHERE guest_id = ?").get(g) as { version: number } | undefined)?.version ?? 0;
  const guestVersion = (g: string) => (w.raw.prepare("SELECT version FROM guest WHERE id = ?").get(g) as { version: number }).version;
  if (x.kind === "place") {
    const zoneId = z[x.into];
    const answer = await w.call("POST", "/events/e1/seating/place", {
      sessionId: null,
      zoneId,
      items: x.guests.map((i) => ({ guestId: w.guestIds[i]!, version: placeVersion(w.guestIds[i]!) })),
      allowOver: x.allowOver,
      ...(x.seat && x.guests.length === 1 ? { seatNos: [x.seat] } : {}),
    });
    return { answer, mayGoOver: x.allowOver && answer.status === 200 ? [zoneId] : [] };
  }
  if (x.kind === "resize") {
    const zoneId = z[x.into];
    const answer = await w.call("PATCH", `/events/e1/zones/${zoneId}`, {
      version: zoneVersion(zoneId),
      seats: x.seats,
      confirm: x.confirm,
      ...(x.into === "numbered" ? { numbering: { prefix: "A", from: 1, to: Math.max(4, x.seats) } } : {}),
    });
    return { answer, mayGoOver: x.confirm && answer.status === 200 ? [zoneId] : [] };
  }
  if (x.kind === "moveIn") {
    const zoneId = z[x.into];
    const body = { version: zoneVersion(z.spare), moveTo: zoneId };
    let answer = await w.call("DELETE", `/events/e1/zones/${z.spare}`, body);
    if (answer.status === 409 && answer.body.error === "over_capacity" && x.allowOver)
      answer = await w.call("DELETE", `/events/e1/zones/${z.spare}`, {
        ...body,
        allowOver: { from: z.spare, to: zoneId, sessions: answer.body.sessions },
      });
    return { answer, mayGoOver: x.allowOver && answer.status === 200 ? [zoneId] : [] };
  }
  const g = w.guestIds[x.guest]!;
  const answer = await w.call("PATCH", `/guests/${g}`, { version: guestVersion(g), changes: { seats: x.seats } });
  const placedIn = w.raw.prepare("SELECT zone_id AS z FROM placement WHERE guest_id = ? AND removed_at IS NULL").all(g) as { z: string }[];
  return { answer, mayGoOver: answer.status === 200 ? placedIn.map((p) => p.z) : [] };
}

async function crossingHolds(pairs: fc.Arbitrary<[RacedWrite, RacedWrite]>) {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.integer({ min: 1, max: 2 }), { minLength: GUESTS, maxLength: GUESTS }),
      fc.array(fc.constantFrom("numbered" as const, "table" as const, "plain" as const, "spare" as const, "none" as const), {
        minLength: GUESTS,
        maxLength: GUESTS,
      }),
      pairs,
      async (partySizes, startsIn, [first, second]) => {
        const w = invariantsWorld(partySizes);
        const z = await twoZonesAndASpare(w);
        for (const [i, where] of startsIn.entries())
          if (where !== "none")
            await w.call("POST", "/events/e1/seating/place", {
              sessionId: null,
              zoneId: z[where],
              items: [{ guestId: w.guestIds[i]!, version: 0 }],
            });
        const overBefore = overByZone(w.raw);
        const [a, b] = await racing(
          w.hooks,
          () => racedAct(w, z, first),
          () => racedAct(w, z, second),
        );
        for (const o of [a, b]) expect(isServerError(o!.answer), JSON.stringify(o!.answer.body)).toBe(false);
        expect(seatsGivenTwice(w.raw)).toEqual([]);
        expect(seatsOutsideTheirZone(w.raw)).toEqual([]);
        const mayGoOver = new Set([...a.mayGoOver, ...b!.mayGoOver]);
        const wentOver = [...overByZone(w.raw)]
          .filter(([key, over]) => over > (overBefore.get(key) ?? 0) && !mayGoOver.has(key.split("|")[0]!))
          .map(([key, over]) => `${key} from ${overBefore.get(key) ?? 0} to ${over}`);
        expect(wentOver).toEqual([]);
      },
    ),
    { numRuns: deeper(80) },
  );
}

describe("Invariant 2 at the moment two writes cross: a seat number and a zone's last seats go to one of them", () => {
  it("two places into one zone, the second landing between the first's read and its write", () => crossingHolds(twoPlaces), 60_000);
  it("a place and a move of another zone's guests into the same zone, in either order", () => crossingHolds(aPlaceAndAMove), 60_000);
  it("a place and a change of the same zone's seats or numbers, in either order", () => crossingHolds(aPlaceAndAResize), 60_000);
  it("any two writes on the board or a guest's party", () => crossingHolds(anyTwoWrites), 60_000);
});

describe("Invariant 3 on the board: every landed place change has its one history line, and versions only grow", () => {
  it("a place's version moves exactly as many times as its guest has new placement lines, less the trims a party shrinking makes", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 1, max: 3 }), { minLength: GUESTS, maxLength: GUESTS }),
        fc.array(actorStep, { minLength: 4, maxLength: 12 }),
        async (partySizes, steps) => {
          const w = invariantsWorld(partySizes);
          const v = await venue(w);
          const seen = [look(w), look(w)];
          for (const { actor, looksFirst, step: s, racedBy } of steps) {
            const versionsBefore = versionsNow(w.raw);
            const linesBefore = new Set(linesNow(w.raw).map((l) => l.id));
            await racing(
              w.hooks,
              () => act(w, v, seen, actor, looksFirst, s),
              racedBy ? () => act(w, v, seen, racedBy.actor, racedBy.looksFirst, racedBy.step) : null,
            );
            const versionsAfter = versionsNow(w.raw);
            expect(versionsThatFell(versionsBefore, versionsAfter)).toEqual([]);
            const fresh = linesNow(w.raw).filter((l) => !linesBefore.has(l.id));
            const owners = placementOwners(w.raw);
            const placeMoves = grownBy(versionsBefore, versionsAfter, "placement", (id) => owners.get(id));
            const guestMoves = grownBy(versionsBefore, versionsAfter, "guest", (id) => id);
            for (const g of w.guestIds) {
              const placeLines = fresh.filter((l) => l.guestId === g && l.field === "placement").length;
              const shrinks = fresh.filter((l) => l.guestId === g && l.field === "seats" && Number(l.newValue) < Number(l.oldValue)).length;
              const guestLines = fresh.filter((l) => l.guestId === g && l.field !== "placement").length;
              const trims = (placeMoves.get(g) ?? 0) - placeLines;
              expect({ g, trimsWithinShrinks: trims >= 0 && trims <= shrinks }).toEqual({ g, trimsWithinShrinks: true });
              expect({ g, guestLines }).toEqual({ g, guestLines: guestMoves.get(g) ?? 0 });
            }
          }
        },
      ),
      { numRuns: deeper(40) },
    );
  }, 60_000);
});
