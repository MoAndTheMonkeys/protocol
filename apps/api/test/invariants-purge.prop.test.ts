import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DELETED_EVENT_RETENTION_DAYS } from "@protocol/domain";
import { purgeDeletedEvents } from "../src/purge.ts";
import { migratedDb, type RawDb } from "./standInD1.ts";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const DUE = NOW - (DELETED_EVENT_RETENTION_DAYS + 1) * DAY;
const NOT_YET_DUE = NOW - (DELETED_EVENT_RETENTION_DAYS - 1) * DAY;

type Column = { name: string; type: string; notnull: number; dflt_value: unknown; pk: number };
type EventPlace = { org: string; event: string };

const PURGED: EventPlace = { org: "o1", event: "e1" };
const SAME_ORG_LIVE: EventPlace = { org: "o1", event: "e2" };
const OTHER_ORG_DELETED_RECENTLY: EventPlace = { org: "o2", event: "e3" };
const PLACES = [PURGED, SAME_ORG_LIVE, OTHER_ORG_DELETED_RECENTLY];

const tablesOf = (raw: RawDb) =>
  (
    raw
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf%' AND name <> 'd1_migrations' ORDER BY name",
      )
      .all() as { name: string }[]
  ).map((t) => t.name);
const columnsOf = (raw: RawDb, table: string) => raw.prepare(`PRAGMA table_info("${table}")`).all() as Column[];

function valueFor(table: string, column: Column, at: EventPlace): unknown {
  const own = `${table}-${at.event}`;
  const idOfTheRowOthersPointAt: Record<string, string> = {
    guest: `g-${at.event}`,
    hall: `h-${at.event}`,
    answer_import: `ai-${at.event}`,
  };
  switch (column.name) {
    case "id":
      return idOfTheRowOthersPointAt[table] ?? own;
    case "org_id":
    case "organization_id":
      return at.org;
    case "event_id":
      return at.event;
    case "guest_id":
      return `g-${at.event}`;
    case "person_id":
      return `p-${at.event}`;
    case "hall_id":
      return `h-${at.event}`;
    case "import_id":
      return `ai-${at.event}`;
    case "detail_id":
      return `d-${at.org}`;
    case "user_id":
    case "inviter_id":
    case "created_by":
      return "u1";
    case "invitation_id":
      return `inv-${at.org}`;
    case "thread_id":
      return `th-${at.org}`;
    case "message_id":
      return `message-${at.event}`;
    case "session_key":
      return "";
    default:
      return /INT/i.test(column.type) ? 1 : own;
  }
}

function rowFor(raw: RawDb, table: string, at: EventPlace) {
  const columns = columnsOf(raw, table);
  const named: Record<string, unknown> = {};
  for (const c of columns) {
    const required = (c.notnull && c.dflt_value === null) || c.pk;
    const linksOut = ["org_id", "event_id", "guest_id", "person_id", "hall_id", "import_id", "message_id"].includes(c.name);
    if (required || linksOut) named[c.name] = valueFor(table, c, at);
  }
  if (table === "guest") named.person_id = at.event === PURGED.event ? `p-${at.event}` : named.person_id;
  return named;
}

function insert(raw: RawDb, table: string, row: Record<string, unknown>) {
  const cols = Object.keys(row);
  try {
    raw
      .prepare(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`)
      .run(...cols.map((c) => row[c]));
  } catch (e) {
    throw new Error(`${table} ${JSON.stringify(row)}`, { cause: e });
  }
}

function worldWithEveryTableFilled(personSharedWithALiveEvent: boolean, skipped: ReadonlySet<string>) {
  const { raw, db } = migratedDb();
  raw.exec(
    `INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('u1', 'منسقة', 'u1@check.example', 1, ${NOW}, ${NOW})`,
  );
  for (const org of ["o1", "o2"]) {
    raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('${org}', 'جهة ${org}', '${org}', ${NOW})`);
    raw.exec(
      `INSERT INTO guest_detail (id, org_id, key, label_ar, kind) VALUES ('d-${org}', '${org}', 'companions', 'المرافقون', 'number')`,
    );
  }
  raw.exec(
    `INSERT INTO invitation (id, organization_id, email, role, status, expires_at, inviter_id) VALUES ('inv-o1', 'o1', 'a@check.example', 'coordinator', 'pending', ${NOW}, 'u1'), ('inv-o2', 'o2', 'b@check.example', 'coordinator', 'pending', ${NOW}, 'u1')`,
  );
  raw.exec(`INSERT INTO support_thread (id, org_id, user_id) VALUES ('th-o1', 'o1', 'u1'), ('th-o2', 'o2', 'u1')`);
  const deletedAt = { e1: DUE, e2: null, e3: NOT_YET_DUE } as Record<string, number | null>;
  for (const at of PLACES) {
    raw
      .prepare("INSERT INTO event (id, org_id, name_ar, deleted_at, created_at, updated_at) VALUES (?, ?, 'حفل', ?, ?, ?)")
      .run(at.event, at.org, deletedAt[at.event], NOW, NOW);
    raw
      .prepare("INSERT INTO person (id, org_id, name, name_key, version, created_at, updated_at) VALUES (?, ?, 'ضيف', 'ضيف', 1, ?, ?)")
      .run(`p-${at.event}`, at.org, NOW, NOW);
  }
  const eventTables = tablesOf(raw).filter((t) => t !== "event" && columnsOf(raw, t).some((c) => c.name === "event_id") && !skipped.has(t));
  const first = ["guest", "hall", "answer_import", "message"];
  const ordered = [...first.filter((t) => eventTables.includes(t)), ...eventTables.filter((t) => !first.includes(t))];
  for (const table of ordered) for (const at of PLACES) insert(raw, table, rowFor(raw, table, at));
  for (const at of PLACES) {
    if (!skipped.has("answer_import") && eventTables.includes("answer_import"))
      insert(raw, "answer_import_change", rowFor(raw, "answer_import_change", at));
    insert(raw, "person_photo", rowFor(raw, "person_photo", at));
    if (!skipped.has("message"))
      insert(raw, "platform_send", {
        ...rowFor(raw, "platform_send", at),
        id: `platform_send-${at.event}`,
        message_id: `message-${at.event}`,
      });
  }
  if (personSharedWithALiveEvent)
    insert(raw, "guest", { ...rowFor(raw, "guest", SAME_ORG_LIVE), id: "g-shared", person_id: `p-${PURGED.event}` });
  return { raw, db, eventTables };
}

function everyRow(raw: RawDb) {
  return Object.fromEntries(
    tablesOf(raw).map((t) => [t, raw.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all() as Record<string, unknown>[]]),
  );
}

const OPTIONAL_TABLES = ["answer_import", "message", "placement", "arrival", "zone", "auto_mark", "member_event", "card_design", "consent"];

describe("INV-7: the purge removes every row of a deleted event that is due, and nothing else", () => {
  it("every table that names the purged event is empty of it; every other row reads as before, but for its exclusive person and their photo, the import changes of its imports, and the shared number's link to its messages", async () => {
    await fc.assert(
      fc.asyncProperty(fc.boolean(), fc.subarray(OPTIONAL_TABLES), async (shared, skippedTables) => {
        const skipped = new Set<string>(skippedTables);
        if (skipped.has("answer_import")) skipped.add("answer_import_change");
        const { raw, db, eventTables } = worldWithEveryTableFilled(shared, skipped);
        expect(eventTables.length).toBeGreaterThan(10);
        const before = everyRow(raw);
        expect((await purgeDeletedEvents(db, NOW)).gone).toBe(1);
        const after = everyRow(raw);
        const purgedImports = new Set(before.answer_import?.filter((r) => r.event_id === PURGED.event).map((r) => r.id));
        const purgedMessages = new Set(before.message?.filter((r) => r.event_id === PURGED.event).map((r) => r.id));
        const purgedPersonGoes = !shared;
        const stays = (table: string, r: Record<string, unknown>) => {
          if (table === "event") return r.id !== PURGED.event;
          if (r.event_id === PURGED.event) return false;
          if (table === "answer_import_change") return !purgedImports.has(r.import_id);
          if ((table === "person" && r.id === `p-${PURGED.event}`) || (table === "person_photo" && r.person_id === `p-${PURGED.event}`))
            return !purgedPersonGoes;
          return true;
        };
        for (const table of Object.keys(before)) {
          if (table === "person_photo_cleanup") continue;
          const expected = before[table]!.filter((r) => stays(table, r)).map((r) =>
            table === "platform_send" && purgedMessages.has(r.message_id) ? { ...r, message_id: null, to_key: "" } : r,
          );
          expect(after[table], table).toEqual(expected);
        }
        const photoKeyOfPurgedPerson = before.person_photo!.find((r) => r.person_id === `p-${PURGED.event}`)?.r2_key;
        expect(after.person_photo_cleanup!.some((r) => r.r2_key === photoKeyOfPurgedPerson)).toBe(purgedPersonGoes);
      }),
      { numRuns: 30 },
    );
  });
});
