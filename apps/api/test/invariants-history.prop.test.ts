import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  deeper,
  grownBy,
  invariantsWorld,
  linesNow,
  racing,
  versionsNow,
  versionsThatFell,
  type Line,
  type World,
} from "./invariantsWorld.ts";

const GUESTS = 3;
const TRACKED = ["position", "seats", "status", "notes"] as const;
type Tracked = (typeof TRACKED)[number];

type Write =
  | { kind: "guest"; guest: number; field: Tracked; value: number; fresh: boolean }
  | { kind: "person"; position: number; fresh: boolean }
  | { kind: "delete" | "restore"; guest: number; fresh: boolean }
  | { kind: "arrive"; guest: number; seats: number; fresh: boolean }
  | { kind: "eventVenue"; value: number; fresh: boolean }
  | { kind: "eventStatus"; action: "close" | "reopen" };

const guest = fc.integer({ min: 0, max: GUESTS - 1 });
const write: fc.Arbitrary<Write> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      kind: fc.constant("guest" as const),
      guest,
      field: fc.constantFrom(...TRACKED),
      value: fc.integer({ min: 0, max: 2 }),
      fresh: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant("person" as const), position: fc.integer({ min: 0, max: 2 }), fresh: fc.boolean() }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constantFrom("delete" as const, "restore" as const), guest, fresh: fc.boolean() }) },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant("arrive" as const), guest, seats: fc.integer({ min: 0, max: 1 }), fresh: fc.boolean() }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant("eventVenue" as const), value: fc.integer({ min: 0, max: 2 }), fresh: fc.boolean() }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant("eventStatus" as const), action: fc.constantFrom("close" as const, "reopen" as const) }),
  },
);

const POSITIONS = ["مدير تجريبي", "مستشار تجريبي", "وكيل تجريبي"];
const NOTES = ["ملاحظة أولى", "ملاحظة ثانية", "ملاحظة ثالثة"];
const STATUSES = ["confirmed", "declined", "not_called"];
const VENUES = ["قاعة أ", "قاعة ب", "قاعة ج"];
const valueFor = (field: Tracked, i: number): string | number =>
  field === "position" ? POSITIONS[i]! : field === "notes" ? NOTES[i]! : field === "status" ? STATUSES[i]! : i + 1;

type Seen = { guests: Map<string, number>; person: number; arrivals: Map<string, number>; event: number };

function look(w: World): Seen {
  const rows = (table: string, key = "id") =>
    new Map(
      (w.raw.prepare(`SELECT ${key} AS k, version FROM ${table}`).all() as { k: string; version: number }[]).map((r) => [r.k, r.version]),
    );
  return {
    guests: rows("guest"),
    person: rows("person").get("p1") ?? 1,
    arrivals: rows("arrival", "guest_id"),
    event: rows("event").get("e1") ?? 1,
  };
}

function withPerson(w: World) {
  w.raw.exec(
    `INSERT INTO person (id, org_id, name, name_key, position, version, created_at, updated_at) VALUES ('p1', 'o1', 'شخص تجريبي', 'شخص تجريبي', '${POSITIONS[0]}', 1, 0, 0)`,
  );
  w.raw.exec(`UPDATE guest SET person_id = 'p1', name = 'شخص تجريبي', name_key = 'شخص تجريبي', position = '${POSITIONS[0]}'`);
  w.raw.exec("UPDATE event SET starts_on = NULL");
}

async function act(w: World, seen: Seen[], actor: number, x: Write) {
  if ("fresh" in x && x.fresh) seen[actor] = look(w);
  const me = seen[actor]!;
  const g = (i: number) => w.guestIds[i]!;
  switch (x.kind) {
    case "guest":
      return w.call("PATCH", `/guests/${g(x.guest)}`, {
        version: me.guests.get(g(x.guest)) ?? 1,
        changes: { [x.field]: valueFor(x.field, x.value) },
      });
    case "person":
      return w.call("PATCH", "/people/p1", { version: me.person, changes: { position: POSITIONS[x.position] } });
    case "delete":
      return w.call("DELETE", `/guests/${g(x.guest)}`, { version: me.guests.get(g(x.guest)) ?? 1 });
    case "restore":
      return w.call("POST", `/guests/${g(x.guest)}/restore`, { version: me.guests.get(g(x.guest)) ?? 1 });
    case "arrive":
      return w.call("POST", "/events/e1/arrivals", {
        sessionId: null,
        guestId: g(x.guest),
        seats: x.seats,
        version: me.arrivals.get(g(x.guest)) ?? 0,
      });
    case "eventVenue":
      return w.call("PATCH", "/events/e1", { version: me.event, nameAr: "حفل تجريبي", venue: VENUES[x.value] });
    case "eventStatus":
      return w.call("POST", "/events/e1/status", { action: x.action });
  }
}

const asText = (v: unknown) => (v === null || v === undefined ? null : String(v));

function chainsFrom(start: string | null, end: string | null, lines: readonly Line[]): boolean {
  if (!lines.length) return start === end;
  return lines.some((l, i) => l.oldValue === start && chainsFrom(l.newValue, end, [...lines.slice(0, i), ...lines.slice(i + 1)]));
}

function fieldsNow(w: World) {
  return new Map(
    (w.raw.prepare(`SELECT id, ${TRACKED.join(", ")} FROM guest`).all() as Record<string, unknown>[]).map((r) => [r.id as string, r]),
  );
}

const step = fc.record({
  actor: fc.constantFrom(0, 1),
  write,
  racedBy: fc.option(fc.record({ actor: fc.constantFrom(0, 1), write }), { nil: null, freq: 2 }),
});

describe("Invariant 3: every landed change has exactly one history line that tells the truth, and versions only grow", () => {
  it("guest edits, a directory edit, deletes, restores, door ticks and event edits from two teammates, one landing inside the other's write", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 3, maxLength: 12 }), async (steps) => {
        const w = invariantsWorld(Array.from({ length: GUESTS }, () => 1));
        withPerson(w);
        const seen = [look(w), look(w)];
        for (const { actor, write: x, racedBy } of steps) {
          const versionsBefore = versionsNow(w.raw);
          const fieldsBefore = fieldsNow(w);
          const linesBefore = new Set(linesNow(w.raw).map((l) => l.id));
          const answers = await racing(
            w.hooks,
            () => act(w, seen, actor, x),
            racedBy ? () => act(w, seen, racedBy.actor, racedBy.write) : null,
          );
          for (const a of answers) if (a) expect(a.status, JSON.stringify(a.body)).toBeLessThan(500);
          const versionsAfter = versionsNow(w.raw);
          const fieldsAfter = fieldsNow(w);
          expect(versionsThatFell(versionsBefore, versionsAfter)).toEqual([]);
          const fresh = linesNow(w.raw).filter((l) => !linesBefore.has(l.id));
          const guestMoves = grownBy(versionsBefore, versionsAfter, "guest", (id) => id);
          const arrivalOwner = new Map(
            (w.raw.prepare("SELECT id, guest_id AS g FROM arrival").all() as { id: string; g: string }[]).map((r) => [r.id, r.g]),
          );
          const arrivalMoves = grownBy(versionsBefore, versionsAfter, "arrival", (id) => arrivalOwner.get(id));
          for (const id of w.guestIds) {
            const mine = fresh.filter((l) => l.guestId === id);
            const guestLines = mine.filter((l) => l.field !== "arrival" && l.field !== "placement").length;
            const arrivalLines = mine.filter((l) => l.field === "arrival").length;
            expect({ id, guestLines }).toEqual({ id, guestLines: guestMoves.get(id) ?? 0 });
            expect({ id, arrivalLines }).toEqual({ id, arrivalLines: arrivalMoves.get(id) ?? 0 });
            for (const field of TRACKED) {
              const lines = mine.filter((l) => l.field === field && l.action === "update");
              const from = asText(fieldsBefore.get(id)![field]);
              const to = asText(fieldsAfter.get(id)![field]);
              expect({
                id,
                field,
                from,
                to,
                lines: lines.map((l) => [l.oldValue, l.newValue]),
                tellsTheTruth: chainsFrom(from, to, lines),
              }).toEqual({
                id,
                field,
                from,
                to,
                lines: lines.map((l) => [l.oldValue, l.newValue]),
                tellsTheTruth: true,
              });
            }
          }
          const eventLines = fresh.filter((l) => l.action === "event_edit").length;
          expect({ eventLines }).toEqual({ eventLines: (versionsAfter.get("event:e1") ?? 0) - (versionsBefore.get("event:e1") ?? 0) });
        }
      }),
      { numRuns: deeper(60) },
    );
  }, 60_000);
});

describe("a directory edit never writes over a guest row a teammate changed after it was read", () => {
  it("the person's new position reaches the untouched rows; the row a teammate edited meanwhile keeps the teammate's value and the history tells exactly that", async () => {
    const w = invariantsWorld([1, 1]);
    withPerson(w);
    const [directoryEdit, teammateEdit] = await racing(
      w.hooks,
      () => w.call("PATCH", "/people/p1", { version: 1, changes: { position: POSITIONS[2] } }),
      () => w.call("PATCH", "/guests/g0", { version: 1, changes: { position: POSITIONS[1] } }),
    );
    expect([directoryEdit.status, teammateEdit?.status]).toEqual([200, 200]);
    const rows = w.raw.prepare("SELECT id, position, version FROM guest ORDER BY id").all();
    expect(rows).toEqual([
      { id: "g0", position: POSITIONS[1], version: 2 },
      { id: "g1", position: POSITIONS[2], version: 2 },
    ]);
    const history = w.raw
      .prepare("SELECT guest_id AS g, old_value AS was, new_value AS now FROM activity WHERE field = 'position' ORDER BY guest_id")
      .all();
    expect(history).toEqual([
      { g: "g0", was: POSITIONS[0], now: POSITIONS[1] },
      { g: "g1", was: POSITIONS[0], now: POSITIONS[2] },
    ]);
  });
});
