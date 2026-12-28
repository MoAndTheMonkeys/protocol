import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { ALL_EVENTS, DEFAULT_AUTO_CONFIG, type EventScope, type Role } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { migratedDb, type RawDb } from "./standInD1.ts";

const T = Date.now();
const AN_HOUR_FROM_NOW = T + 3_600_000;
const TABLES_THE_EVENT_STATE_DOES_NOT_COVER = new Set(["rate_limit", "hit_counter", "d1_migrations", "sqlite_sequence", "_cf_KV"]);

type Write = {
  name: string;
  method: string;
  path: string;
  body: unknown;
  rowsOutsideTheEvent?: readonly string[];
  answerWhenClosedMidWrite?: { status: number; error?: string };
};

const A_PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const FILES_THAT_KEEP_NOTHING = { put: async () => null, get: async () => null, delete: async () => undefined };
const A_QUEUE_THAT_KEEPS_NOTHING = { send: async () => undefined, sendBatch: async () => undefined };
const ENV = {
  FILES: FILES_THAT_KEEP_NOTHING,
  SEND_QUEUE: A_QUEUE_THAT_KEEPS_NOTHING,
  BETTER_AUTH_SECRET: "a-check-secret-that-signs-nothing-real-0001",
  BETTER_AUTH_URL: "http://127.0.0.1:8787",
};

const WRITES_ON_A_GUEST_LIST: readonly Write[] = [
  { name: "add a guest", method: "POST", path: "/events/e1/guests", body: { name: "ضيف جديد", phone: "0520991234" } },
  { name: "change a guest", method: "PATCH", path: "/guests/g1", body: { version: 1, changes: { seats: 3, notes: "ملاحظة" } } },
  { name: "delete a guest", method: "DELETE", path: "/guests/g1", body: { version: 1 } },
  { name: "restore a guest", method: "POST", path: "/guests/g2/restore", body: { version: 2 } },
  { name: "add a session", method: "POST", path: "/events/e1/sessions", body: { name: "الجلسة الثالثة" } },
  {
    name: "rename a session",
    method: "PATCH",
    path: "/events/e1/sessions/s1",
    body: { base: { name: "الجلسة الأولى", startsAt: null }, name: "الافتتاح" },
  },
  { name: "order the sessions", method: "PUT", path: "/events/e1/sessions/order", body: { ids: ["s2", "s1"] } },
  { name: "remove a session", method: "DELETE", path: "/events/e1/sessions/s2", body: {} },
  { name: "let guests choose a session", method: "PUT", path: "/events/e1/answer-options", body: { answerSessions: true } },
  { name: "switch a category on", method: "PUT", path: "/events/e1/categories", body: { ids: ["c1"] } },
  { name: "switch a detail on", method: "PUT", path: "/events/e1/details", body: { ids: ["d1"] } },
  { name: "add a hall", method: "POST", path: "/events/e1/halls", body: { name: "القاعة الكبرى", seats: 50 } },
  { name: "order the halls", method: "PUT", path: "/events/e1/halls/order", body: { ids: ["h3", "h2", "h1"] } },
  { name: "rename a hall", method: "PATCH", path: "/events/e1/halls/h1", body: { version: 1, name: "القاعة الصغرى" } },
  { name: "remove a hall", method: "DELETE", path: "/events/e1/halls/h2", body: { version: 1 } },
  { name: "add a zone", method: "POST", path: "/events/e1/halls/h1/zones", body: { name: "الإعلام", seats: 3 } },
  { name: "resize a zone", method: "PATCH", path: "/events/e1/zones/z1", body: { version: 1, seats: 6 } },
  { name: "order the zones", method: "PUT", path: "/events/e1/halls/h1/zones/order", body: { ids: ["z2", "z1"] } },
  { name: "remove a zone", method: "DELETE", path: "/events/e1/zones/z2", body: { version: 1 } },
  {
    name: "place a guest",
    method: "POST",
    path: "/events/e1/seating/place",
    body: { sessionId: "s1", zoneId: "z2", items: [{ guestId: "g3", version: 0 }] },
  },
  {
    name: "take a guest off the board",
    method: "POST",
    path: "/events/e1/seating/unplace",
    body: { sessionId: "s1", items: [{ guestId: "g1", version: 1 }] },
  },
  { name: "tick an arrival", method: "POST", path: "/events/e1/arrivals", body: { sessionId: "s1", guestId: "g1", version: 0, seats: 1 } },
  { name: "tick the sending consent", method: "POST", path: "/events/e1/consent", body: { accepted: true } },
  { name: "clear a needs-call flag", method: "POST", path: "/guests/g3/needs-call/clear", body: { needsCallAt: T } },
  {
    name: "turn automatic invitations on",
    method: "PUT",
    path: "/events/e1/auto",
    body: { config: { ...DEFAULT_AUTO_CONFIG, invite: { on: true, channel: "email" } }, consent: true, base: null },
  },
  { name: "save the card design", method: "PUT", path: "/events/e1/card", body: { version: 1, font: "cairo", layout: {} } },
  { name: "upload a card background", method: "PUT", path: "/events/e1/card/background", body: A_PNG_HEADER },
  { name: "remove the card background", method: "DELETE", path: "/events/e1/card/background", body: {} },
  { name: "add a person from the directory", method: "POST", path: "/people/p1/add", body: { eventId: "e1" } },
  {
    name: "edit a person in the directory",
    method: "PATCH",
    path: "/people/p2",
    body: { version: 1, changes: { position: "مستشار" } },
    rowsOutsideTheEvent: ["person"],
    answerWhenClosedMidWrite: { status: 200 },
  },
  { name: "add tables", method: "POST", path: "/events/e1/halls/h3/tables", body: { count: 1, seats: 4 } },
  {
    name: "change a run of tables",
    method: "PATCH",
    path: "/events/e1/halls/h3/tables",
    body: { from: 1, to: 1, seen: [{ id: "t1", no: 1, version: 1 }], label: "كبار الشخصيات" },
  },
  { name: "edit the event", method: "PATCH", path: "/events/e1", body: { version: 1, nameAr: "حفل الافتتاح" } },
  { name: "make card answer links", method: "POST", path: "/events/e1/card/links", body: { guestIds: ["g4"] } },
  { name: "export for an outside sender", method: "POST", path: "/events/e1/sender-export", body: { guestIds: ["g4"] } },
  { name: "send invitations now", method: "POST", path: "/events/e1/invitations", body: { channel: "email", guestIds: ["g4"] } },
  { name: "send reminders now", method: "POST", path: "/events/e1/reminders", body: { channel: "email" } },
  {
    name: "schedule invitations",
    method: "POST",
    path: "/events/e1/invitations",
    body: { channel: "email", guestIds: ["g4"], runAt: AN_HOUR_FROM_NOW },
  },
  { name: "schedule reminders", method: "POST", path: "/events/e1/reminders", body: { channel: "email", runAt: AN_HOUR_FROM_NOW } },
  {
    name: "rename a category of the library",
    method: "PATCH",
    path: "/library/categories/c2",
    body: { name: "الوفود الرسمية", color: "#654321" },
    rowsOutsideTheEvent: ["guest_category"],
    answerWhenClosedMidWrite: { status: 200 },
  },
];

const STATEMENT_POSITIONS = Array.from({ length: 13 }, (_, i) => i);

const STATUSES_THAT_MAKE_AN_EVENT_READ_ONLY = ["closed", "archived"] as const;

function snapshot(raw: RawDb, alsoLeftOut: readonly string[] = []): string {
  const tables = (raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
    .map((t) => t.name)
    .filter((n) => !TABLES_THE_EVENT_STATE_DOES_NOT_COVER.has(n) && !alsoLeftOut.includes(n) && !n.startsWith("sqlite_"));
  return JSON.stringify(tables.map((n) => [n, raw.prepare(`SELECT * FROM "${n}" ORDER BY rowid`).all()]));
}

async function eventWithAGuestList(as: { role: Role; scope: EventScope } = { role: "admin", scope: ALL_EVENTS }) {
  const { raw, db, hooks } = migratedDb();
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'جهة', 'o1', ${T})`);
  raw.exec(`INSERT INTO event (id, org_id, name_ar, status, created_at, updated_at) VALUES ('e1', 'o1', 'حفل', 'active', ${T}, ${T})`);
  raw.exec(
    `INSERT INTO guest (id, org_id, event_id, name, name_key, seats, status, version, created_at, updated_at) VALUES ('g1', 'o1', 'e1', 'ضيف أول', 'ضيف أول', 1, 'confirmed', 1, ${T}, ${T})`,
  );
  raw.exec(
    `INSERT INTO guest (id, org_id, event_id, name, name_key, seats, status, version, deleted_at, created_at, updated_at) VALUES ('g2', 'o1', 'e1', 'ضيف ثان', 'ضيف ثان', 1, 'confirmed', 2, ${T}, ${T}, ${T})`,
  );
  raw.exec(
    `INSERT INTO event_session (id, org_id, event_id, name, sort) VALUES ('s1', 'o1', 'e1', 'الجلسة الأولى', 0), ('s2', 'o1', 'e1', 'الجلسة الثانية', 1)`,
  );
  raw.exec(
    `INSERT INTO guest_category (id, org_id, name, color, created_at, updated_at) VALUES ('c1', 'o1', 'كبار الضيوف', '#123456', ${T}, ${T}), ('c2', 'o1', 'الوفود', '#abcdef', ${T}, ${T})`,
  );
  raw.exec(
    `INSERT INTO guest_detail (id, org_id, key, label_ar, kind, created_at, updated_at) VALUES ('d1', 'o1', 'companions', 'المرافقون', 'number', ${T}, ${T})`,
  );
  raw.exec(
    `INSERT INTO guest (id, org_id, event_id, name, name_key, seats, status, version, needs_call_at, created_at, updated_at) VALUES ('g3', 'o1', 'e1', 'ضيف ثالث', 'ضيف ثالث', 1, 'confirmed', 1, ${T}, ${T}, ${T})`,
  );
  raw.exec(`INSERT INTO event (id, org_id, name_ar, status, created_at, updated_at) VALUES ('e2', 'o1', 'حفل سابق', 'active', ${T}, ${T})`);
  raw.exec(
    `INSERT INTO guest_type (id, org_id, event_id, category_id, name, color, sort) VALUES ('gt2', 'o1', 'e1', 'c2', 'الوفود', '#abcdef', 0)`,
  );
  raw.exec(`INSERT INTO person (id, org_id, name, name_key, version) VALUES ('p1', 'o1', 'ضيف من الدليل', 'ضيف من الدليل', 1)`);
  raw.exec(
    `INSERT INTO guest (id, org_id, event_id, person_id, name, name_key, seats, status, version, created_at, updated_at) VALUES ('g9', 'o1', 'e2', 'p1', 'ضيف من الدليل', 'ضيف من الدليل', 1, 'confirmed', 1, ${T}, ${T})`,
  );
  raw.exec(`INSERT INTO person (id, org_id, name, name_key, version) VALUES ('p2', 'o1', 'ضيف في الدليل', 'ضيف في الدليل', 1)`);
  raw.exec(
    `INSERT INTO guest (id, org_id, event_id, person_id, name, name_key, seats, status, version, created_at, updated_at) VALUES ('g10', 'o1', 'e1', 'p2', 'ضيف في الدليل', 'ضيف في الدليل', 1, 'confirmed', 1, ${T}, ${T})`,
  );
  raw.exec(
    `INSERT INTO hall (id, org_id, event_id, name, seats, table_word, table_no_last, table_numbered, sort, version) VALUES ('h3', 'o1', 'e1', 'قاعة الطاولات', 4, 'طاولة', 1, 0, 2, 1)`,
  );
  raw.exec(
    `INSERT INTO zone (id, org_id, event_id, hall_id, name, name_key, seats, table_no, sort, version) VALUES ('t1', 'o1', 'e1', 'h3', 'طاولة 1', 'طاوله 1', 4, 1, 0, 1)`,
  );
  raw.exec(
    `INSERT INTO card_design (event_id, org_id, font, layout, background_key, background_type, background_size, background_at, version) VALUES ('e1', 'o1', 'plex', '{}', 'cards/o1/old', 'image/png', 12, ${T}, 1)`,
  );
  raw.exec(
    `INSERT INTO hall (id, org_id, event_id, name, seats, sort, version) VALUES ('h1', 'o1', 'e1', 'القاعة الرئيسية', 10, 0, 1), ('h2', 'o1', 'e1', 'القاعة الجانبية', 5, 1, 1)`,
  );
  raw.exec(
    `INSERT INTO zone (id, org_id, event_id, hall_id, name, seats, sort, version) VALUES ('z1', 'o1', 'e1', 'h1', 'كبار الضيوف', 5, 0, 1), ('z2', 'o1', 'e1', 'h1', 'الأسر', 2, 1, 1)`,
  );
  raw.exec(
    `INSERT INTO placement (id, org_id, event_id, guest_id, session_key, hall_id, zone_id, version) VALUES ('p1', 'o1', 'e1', 'g1', 's1', 'h1', 'z1', 1)`,
  );
  raw.exec(
    `INSERT INTO guest (id, org_id, event_id, name, name_key, phone, email, seats, status, version, created_at, updated_at) VALUES ('g4', 'o1', 'e1', 'ضيف رابع', 'ضيف رابع', '0520991004', 'g4@check.example', 1, 'not_called', 1, ${T}, ${T}), ('g5', 'o1', 'e1', 'ضيف خامس', 'ضيف خامس', '0520991005', 'g5@check.example', 1, 'not_called', 1, ${T}, ${T})`,
  );
  raw.exec(
    `INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, dedupe_key, to_key, state, created_at) VALUES ('m5', 'o1', 'e1', 'g5', 'out', 'email', 'invitation', 'resend', 'invitation:email:g5', 'g5@check.example', 'sent', ${T})`,
  );
  raw.exec(
    `INSERT INTO consent (id, org_id, event_id, user_id, user_name, wording, at) VALUES ('k1', 'o1', 'e1', 'u1', 'منسقة التجربة', 'موافقة', ${T})`,
  );
  const app = new Hono<AppEnv>();
  app.use(
    "*",
    createMiddleware<AppEnv>(async (c, next) => {
      c.set("db", db);
      c.set("role", as.role);
      c.set("scope", as.scope);
      c.set("orgId", "o1");
      c.set("user", { id: "u1", name: "منسقة التجربة", email: "check@check.example" });
      await next();
    }),
  );
  mountMemberRoutes(app);
  const send = async (w: Write) => {
    const r = await app.request(
      w.path,
      w.body instanceof Uint8Array
        ? { method: w.method, headers: { "content-type": "image/png" }, body: w.body }
        : { method: w.method, headers: { "content-type": "application/json" }, body: JSON.stringify(w.body) },
      ENV,
    );
    return { status: r.status, body: (await r.json().catch(() => null)) as { error?: string } | null };
  };
  const isAWrite = (sql: string) => /^\s*(insert|update|delete)\b/i.test(sql) && !/\b(rate_limit|hit_counter)\b/i.test(sql);
  const closeAtTheNthStatement = (status: string, nth: number, alsoLeftOut: readonly string[] = []) => {
    const taken = { afterClose: null as string | null };
    let seen = 0;
    const close = () => {
      if (taken.afterClose !== null) return;
      raw.exec(`UPDATE event SET status = '${status}' WHERE id = 'e1'`);
      taken.afterClose = snapshot(raw, alsoLeftOut);
      hooks.beforeRead = null;
      hooks.beforeBatch = null;
    };
    hooks.beforeRead = (sql) => {
      if (seen++ === nth || isAWrite(sql)) close();
    };
    hooks.beforeBatch = close;
    return taken;
  };
  return { raw, hooks, send, closeAtTheNthStatement };
}

describe("INV-5: a closed or archived event takes no write, even when the close lands while the write is on its way", () => {
  for (const w of WRITES_ON_A_GUEST_LIST) {
    it(`${w.name}: lands on an open event`, async () => {
      const f = await eventWithAGuestList();
      const before = snapshot(f.raw);
      const r = await f.send(w);
      expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
      expect(snapshot(f.raw)).not.toBe(before);
    });
  }

  for (const w of WRITES_ON_A_GUEST_LIST) {
    it(`${w.name}: with the close landing before any of its statements, changes nothing of the event after the close`, async () => {
      for (const nth of STATEMENT_POSITIONS) {
        const status = STATUSES_THAT_MAKE_AN_EVENT_READ_ONLY[nth % STATUSES_THAT_MAKE_AN_EVENT_READ_ONLY.length]!;
        const f = await eventWithAGuestList();
        const taken = f.closeAtTheNthStatement(status, nth, w.rowsOutsideTheEvent);
        const r = await f.send(w);
        if (taken.afterClose === null) continue;
        expect(snapshot(f.raw, w.rowsOutsideTheEvent), `${w.name} after a ${status} at statement ${nth}`).toBe(taken.afterClose);
        const expected = w.answerWhenClosedMidWrite ?? { status: 409, error: "event_closed" };
        expect([r.status, expected.error === undefined ? undefined : r.body?.error], w.name).toEqual([expected.status, expected.error]);
      }
    });
  }
});

describe("INV-5: closing an event refuses an event deleted while the close was on its way", () => {
  for (const action of ["close", "archive"] as const) {
    it(`${action}: a delete landing before the batch answers not found and leaves the deleted event as it was, with no status line`, async () => {
      const f = await eventWithAGuestList();
      f.hooks.beforeBatch = () => f.raw.exec(`UPDATE event SET deleted_at = ${T + 1} WHERE id = 'e1'`);
      const r = await f.send({ name: action, method: "POST", path: "/events/e1/status", body: { action } });
      expect([r.status, r.body?.error]).toEqual([404, "not_found"]);
      expect(f.raw.prepare("SELECT status FROM event WHERE id = 'e1'").get()).toEqual({ status: "active" });
      expect(f.raw.prepare("SELECT count(*) AS n FROM activity WHERE action = 'event_status'").get()).toEqual({ n: 0 });
    });
  }
});

describe("INV-5: reading the directory writes nothing on a closed event or an event beyond the reader's reach", () => {
  const UNLINKED_ON_E2 = `INSERT INTO guest (id, org_id, event_id, name, name_key, seats, status, version, created_at, updated_at) VALUES ('g11', 'o1', 'e2', 'ضيف غير مربوط', 'ضيف غير مربوط', 1, 'confirmed', 1, ${T}, ${T})`;
  const personOf = (raw: RawDb, id: string) =>
    (raw.prepare("SELECT person_id AS p FROM guest WHERE id = ?").get(id) as { p: string | null }).p;

  for (const status of STATUSES_THAT_MAKE_AN_EVENT_READ_ONLY) {
    it(`an admin's read leaves a ${status} event's unlinked guest as it was, and links the open event's`, async () => {
      const f = await eventWithAGuestList();
      f.raw.exec(UNLINKED_ON_E2);
      f.raw.exec(`UPDATE event SET status = '${status}' WHERE id = 'e2'`);
      const r = await f.send({ name: "read the directory", method: "GET", path: "/people", body: undefined });
      expect(r.status).toBe(200);
      expect(personOf(f.raw, "g11")).toBeNull();
      expect(personOf(f.raw, "g1")).not.toBeNull();
    });
  }

  it("a manager narrowed to one event: the read leaves an unlinked guest of another event as it was", async () => {
    const f = await eventWithAGuestList({ role: "manager", scope: { all: false, events: new Set(["e1"]) } });
    f.raw.exec(UNLINKED_ON_E2);
    const r = await f.send({ name: "read the directory", method: "GET", path: "/people", body: undefined });
    expect(r.status).toBe(200);
    expect(personOf(f.raw, "g11")).toBeNull();
    expect(personOf(f.raw, "g1")).not.toBeNull();
  });

  it("the event closing while the read links its guests: nothing of the event changes after the close", async () => {
    const f = await eventWithAGuestList();
    const taken = f.closeAtTheNthStatement("closed", 0);
    f.hooks.beforeRead = null;
    const r = await f.send({ name: "read the directory", method: "GET", path: "/people", body: undefined });
    expect(r.status).toBe(200);
    expect(taken.afterClose).not.toBeNull();
    expect(snapshot(f.raw)).toBe(taken.afterClose);
  });
});

describe("INV-5: a closed event keeps its categories as they were when it closed", () => {
  for (const status of STATUSES_THAT_MAKE_AN_EVENT_READ_ONLY) {
    it(`renaming a category of the library leaves a ${status} event's copy of it as it was and renames the open event's`, async () => {
      const f = await eventWithAGuestList();
      f.raw.exec(
        `INSERT INTO guest_type (id, org_id, event_id, category_id, name, color, sort) VALUES ('gt9', 'o1', 'e2', 'c2', 'الوفود', '#abcdef', 0)`,
      );
      f.raw.exec(`UPDATE event SET status = '${status}' WHERE id = 'e2'`);
      const r = await f.send({
        name: "rename",
        method: "PATCH",
        path: "/library/categories/c2",
        body: { name: "الوفود الرسمية", color: "#654321" },
      });
      expect(r.status).toBe(200);
      const typeOf = (id: string) => f.raw.prepare("SELECT name, color FROM guest_type WHERE id = ?").get(id);
      expect(typeOf("gt9")).toEqual({ name: "الوفود", color: "#abcdef" });
      expect(typeOf("gt2")).toEqual({ name: "الوفود الرسمية", color: "#654321" });
    });
  }
});

describe("INV-5: an outside sender export refused part way leaves no record, message or answer link", () => {
  const GUESTS_IN_MORE_THAN_ONE_BATCH = 65;
  for (const status of STATUSES_THAT_MAKE_AN_EVENT_READ_ONLY) {
    it(`the event ${status} before the export's second batch: 409, and nothing of the export is left`, async () => {
      const f = await eventWithAGuestList();
      const ids = Array.from({ length: GUESTS_IN_MORE_THAN_ONE_BATCH }, (_, i) => `gx${i}`);
      for (const [i, id] of ids.entries())
        f.raw.exec(
          `INSERT INTO guest (id, org_id, event_id, name, name_key, phone, seats, status, version, created_at, updated_at) VALUES ('${id}', 'o1', 'e1', 'ضيف ${i}', 'ضيف ${i}', '05209980${String(i).padStart(2, "0")}', 1, 'not_called', 1, ${T}, ${T})`,
        );
      let messageBatches = 0;
      const closeBeforeTheSecond = (statements: readonly string[]) => {
        if (statements.some((q) => /insert into "message"/i.test(q)) && ++messageBatches === 2) {
          f.raw.exec(`UPDATE event SET status = '${status}' WHERE id = 'e1'`);
          return;
        }
        f.hooks.beforeBatch = closeBeforeTheSecond;
      };
      f.hooks.beforeBatch = closeBeforeTheSecond;
      const r = await f.send({ name: "export", method: "POST", path: "/events/e1/sender-export", body: { guestIds: ids } });
      expect(messageBatches).toBe(2);
      expect([r.status, r.body?.error]).toEqual([409, "event_closed"]);
      const count = (q: string) => (f.raw.prepare(`SELECT count(*) AS n FROM ${q}`).get() as { n: number }).n;
      expect(count("send_batch WHERE channel = 'outside'")).toBe(0);
      expect(count("message WHERE channel = 'outside'")).toBe(0);
      expect(count("answer_token")).toBe(0);
      expect(count("activity WHERE action = 'export'")).toBe(0);
    });
  }
});
