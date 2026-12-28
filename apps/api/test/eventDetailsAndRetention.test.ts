import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { ALL_EVENTS, DEFAULT_AUTO_CONFIG, eventScopeOf, riyadhToday, type Role } from "@protocol/domain";
import { eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../src/context.ts";
import type { Env } from "../src/env.ts";
import { handleScheduled } from "../src/invitations/sends.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { cleanPersonPhotos, purgeDeletedEvents, purgeOrphanedPeople } from "../src/purge.ts";
import type { FileStore } from "../src/files.ts";
import { migratedDb } from "./standInD1.ts";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const ORIGINAL = { nameAr: "فعالية تجريبية", nameEn: "Test event", venue: "Hall 1", startsOn: "2027-01-10" };
const EDITED = { nameAr: "فعالية معدلة", nameEn: "Updated event", venue: "Hall 2", startsOn: "2027-02-09" };

async function fixture(ran?: Parameters<typeof migratedDb>[0]) {
  const { db, raw, hooks, binding } = migratedDb(ran);
  await db.insert(s.organization).values({ id: "o1", name: "Test organisation", slug: "o1", createdAt: new Date(NOW) });
  await db.insert(s.event).values({ id: "e1", orgId: "o1", ...ORIGINAL, createdAt: NOW, updatedAt: NOW });
  const appFor = (role: Role, assigned?: string[]) => {
    const app = new Hono<AppEnv>();
    app.use(
      "*",
      createMiddleware<AppEnv>(async (c, next) => {
        c.set("db", db);
        c.set("role", role);
        c.set("scope", assigned ? eventScopeOf(role, { narrowed: true, eventIds: assigned }) : ALL_EVENTS);
        c.set("orgId", "o1");
        c.set("user", { id: "u1", name: "Test account", email: "check@check.example" });
        await next();
      }),
    );
    return mountMemberRoutes(app);
  };
  const request = async (path: string, method = "GET", body?: unknown, app = appFor("admin")) =>
    app.request(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, {});
  return { appFor, request, db, raw, hooks, binding };
}

describe("saved event details", () => {
  it("allows the assigned manager to edit, and returns both versions to a stale editor", async () => {
    const { appFor, request } = await fixture();
    const patch = { version: 1, ...EDITED };
    expect((await request("/events/e1", "PATCH", patch, appFor("manager", []))).status).toBe(404);
    expect((await request("/events/e1", "PATCH", patch, appFor("coordinator"))).status).toBe(403);
    const saved = await request("/events/e1", "PATCH", patch, appFor("manager", ["e1"]));
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ event: { ...EDITED, version: 2 } });
    const stale = await request("/events/e1", "PATCH", { ...ORIGINAL, version: 1 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "stale", current: { ...EDITED, version: 2 }, attempted: { ...ORIGINAL, version: 1 } });
    expect(await (await request("/events/e1")).json()).toMatchObject({ event: { ...EDITED, version: 2 } });
  });

  it("moves the door-day check and rejects impossible dates and read-only edits", async () => {
    const { appFor, request, raw } = await fixture();
    const door = () => request("/events/e1/door?since=1", "GET", undefined, appFor("door", ["e1"]));
    expect((await door()).status).toBe(403);
    expect((await request("/events/e1", "PATCH", { ...EDITED, startsOn: "2027-02-30", version: 1 })).status).toBe(400);
    expect((await request("/events/e1", "PATCH", { ...EDITED, startsOn: riyadhToday(), version: 1 })).status).toBe(200);
    expect((await door()).status).toBe(200);
    for (const status of ["closed", "archived"]) {
      raw.prepare("update event set status = ? where id = 'e1'").run(status);
      const response = await request("/events/e1", "PATCH", { ...ORIGINAL, version: 2 });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: "event_closed" });
    }
  });

  it("refuses a close between the read and the write", async () => {
    const { hooks, raw, request } = await fixture();
    hooks.beforeBatch = () => {
      raw.exec("update event set status = 'closed' where id = 'e1'");
    };
    const response = await request("/events/e1", "PATCH", { ...EDITED, version: 1 });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "event_closed" });
    expect(await (await request("/events/e1")).json()).toMatchObject({ event: ORIGINAL });
  });

  it("recalculates an upcoming automatic send with the saved date and existing session time", async () => {
    const { appFor, db, request } = await fixture();
    await db.insert(s.eventSession).values({ id: "s1", orgId: "o1", eventId: "e1", name: "Test session", startsAt: "19:30" });
    await db
      .insert(s.guest)
      .values({ id: "g1", orgId: "o1", eventId: "e1", name: "Test record", nameKey: "test record", status: "confirmed" });
    await db.insert(s.autoRule).values({
      id: "a1",
      orgId: "o1",
      eventId: "e1",
      consentAt: NOW,
      config: JSON.stringify({ ...DEFAULT_AUTO_CONFIG, details: { on: true, hours: 24, mapUrl: null } }),
    });
    const preview = async () => {
      const response = await appFor("admin").request(
        "/events/e1/auto",
        {
          headers: { "x-auto-now": String(Date.parse("2026-12-08T00:00:00Z")) },
        },
        { AUTO_CLOCK_TEST: "1", BETTER_AUTH_URL: "http://127.0.0.1:9471" },
      );
      expect(response.status).toBe(200);
      return response.json();
    };
    expect(await preview()).toMatchObject({ preview: { upcoming: [{ rule: "details", at: Date.parse("2027-01-09T16:30:00Z") }] } });
    expect((await request("/events/e1", "PATCH", { ...EDITED, version: 1 })).status).toBe(200);
    expect(await preview()).toMatchObject({ preview: { upcoming: [{ rule: "details", at: Date.parse("2027-02-08T16:30:00Z") }] } });
  });
});

describe("event export categories", () => {
  it("omits a switched-off category until it is re-enabled", async () => {
    const { db, request } = await fixture();
    await db.insert(s.guestType).values({ id: "t1", orgId: "o1", eventId: "e1", name: "Test category", color: "#336699", enabled: false });
    await db.insert(s.guest).values({ id: "g1", orgId: "o1", eventId: "e1", name: "Test record", nameKey: "test record", typeId: "t1" });
    const exportList = async () => (await request("/events/e1/export", "POST", {})).json();
    expect(await exportList()).toMatchObject({ rows: [{ type: "" }] });
    await db.update(s.guestType).set({ enabled: true }).where(eq(s.guestType.id, "t1"));
    expect(await exportList()).toMatchObject({ rows: [{ type: "Test category" }] });
  });

  it("names a category in the workbook's language, after it is switched off and on again", async () => {
    const { db, request } = await fixture();
    await db.insert(s.guestCategory).values([
      { id: "c_media", orgId: "o1", name: "إعلام تجريبي", nameEn: "Test media", color: "#336699", createdAt: NOW, updatedAt: NOW },
      { id: "c_builtin", orgId: "o1", name: "الرعاة", nameEn: null, color: "#996633", createdAt: NOW, updatedAt: NOW },
    ]);
    const categories = async (ids: string[]) => (await request("/events/e1/categories", "PUT", { ids })).status;
    expect(await categories(["c_media", "c_builtin"])).toBe(200);
    const types = await db.select().from(s.guestType).where(eq(s.guestType.eventId, "e1"));
    const typeOf = (categoryId: string) => types.find((x) => x.categoryId === categoryId)!.id;
    await db.insert(s.guest).values([
      { id: "g1", orgId: "o1", eventId: "e1", name: "Test record", nameKey: "test record", typeId: typeOf("c_media") },
      { id: "g2", orgId: "o1", eventId: "e1", name: "Test record two", nameKey: "test record two", typeId: typeOf("c_builtin") },
    ]);
    const exportIn = async (lang?: string) =>
      ((await (await request("/events/e1/export", "POST", lang ? { lang } : {})).json()) as { rows: { type: string }[] }).rows
        .map((r) => r.type)
        .sort();
    expect(await categories(["c_builtin"])).toBe(200);
    expect(await exportIn("en")).toEqual(["", "Sponsors"]);
    expect(await categories(["c_media", "c_builtin"])).toBe(200);
    const storedEnglishAndBuiltInEnglish = ["Sponsors", "Test media"];
    expect(await exportIn("en")).toEqual(storedEnglishAndBuiltInEnglish);
    const arabicNames = ["إعلام تجريبي", "الرعاة"].sort();
    expect(await exportIn("ar")).toEqual(arabicNames);
    expect(await exportIn(), "an older screen that does not say its language").toEqual(arabicNames);
  });
});

async function retentionFixture() {
  const f = await fixture();
  const { db } = f;
  await db.insert(s.event).values([
    { id: "old", orgId: "o1", ...ORIGINAL, deletedAt: NOW - 31 * DAY },
    { id: "recent", orgId: "o1", ...ORIGINAL, deletedAt: NOW - DAY },
  ]);
  const ids = ["expired", "shared", "restorable", "unlinked", "p-removed"];
  await db
    .insert(s.person)
    .values(ids.map((id) => ({ id, orgId: "o1", name: "Test record", nameKey: id, createdAt: NOW, updatedAt: NOW })));
  for (const [eventId, personId, deletedAt] of [
    ["old", "expired", null],
    ["old", "shared", null],
    ["e1", "shared", null],
    ["old", "restorable", null],
    ["recent", "restorable", null],
    ["e1", "p-removed", NOW],
  ] satisfies [string, string, number | null][]) {
    await db
      .insert(s.guest)
      .values({ id: `${eventId}-${personId}`, orgId: "o1", eventId, personId, name: "Test record", nameKey: personId, deletedAt });
  }
  await db
    .insert(s.personPhoto)
    .values({ personId: "expired", orgId: "o1", r2Key: "test/photo", contentType: "image/png", size: 1, uploadedAt: NOW });
  return f;
}

describe("people left by deleted events", () => {
  it("hides the direct profile and allows an authorised directory editor to remove records without invitations", async () => {
    const { appFor, request } = await retentionFixture();
    for (const id of ["expired", "restorable", "p-removed"]) expect((await request(`/people/${id}`)).status).toBe(404);
    const directory = await request("/people/removed");
    expect(directory.status).toBe(200);
    expect(await directory.json()).toMatchObject({ people: [{ id: "p-removed", version: 1 }] });
    expect((await request("/people/removed", "GET", undefined, appFor("manager", ["e1"]))).status).toBe(403);
    expect((await request("/people/p-removed", "DELETE", { version: 1 }, appFor("manager"))).status).toBe(200);
    expect((await request("/people/shared", "DELETE", { version: 1 })).status).toBe(409);
    expect(await (await request("/people/removed")).json()).toMatchObject({ people: [] });
  });

  it("purges exclusive people and their photo metadata, keeping live, restorable and fresh unlinked records", async () => {
    const { db } = await retentionFixture();
    expect(await purgeDeletedEvents(db, NOW)).toMatchObject({ gone: 1 });
    expect((await db.select({ id: s.person.id }).from(s.person)).map(({ id }) => id).sort()).toEqual([
      "p-removed",
      "restorable",
      "shared",
      "unlinked",
    ]);
    expect(await db.select().from(s.personPhoto)).toEqual([]);
    expect(await db.select().from(s.personPhotoCleanup)).toEqual([{ r2Key: "test/photo" }]);
    const deletes: (string | string[])[] = [];
    const store: FileStore = {
      put: async () => {},
      get: async () => null,
      delete: async (keys) => {
        deletes.push(keys);
        if (deletes.length === 1) throw new Error("test store outage");
      },
    };
    await expect(cleanPersonPhotos(db, store)).rejects.toThrow("test store outage");
    await cleanPersonPhotos(db, store);
    expect(deletes).toEqual([["test/photo"], ["test/photo"]]);
    expect(await db.select().from(s.personPhotoCleanup)).toEqual([]);

    await db
      .insert(s.guest)
      .values({ id: "pending-add", orgId: "o1", eventId: "e1", personId: "expired", name: "Test record", nameKey: "test record" });
    const guestLink = () => db.select({ personId: s.guest.personId }).from(s.guest).where(eq(s.guest.id, "pending-add")).get();
    expect(await guestLink()).toEqual({ personId: null });
    await db.update(s.guest).set({ personId: "expired" }).where(eq(s.guest.id, "pending-add"));
    expect(await guestLink()).toEqual({ personId: null });
    await purgeDeletedEvents(db, NOW + 31 * DAY);
    expect((await db.select({ id: s.person.id }).from(s.person)).map(({ id }) => id).sort()).toEqual(["p-removed", "shared", "unlinked"]);
  });
});

describe("expired event purge", () => {
  it("yields between bounded batches and finishes a large event over successive runs", async () => {
    const ran: NonNullable<Parameters<typeof migratedDb>[0]> = [];
    const { db, raw, hooks, request } = await fixture(ran);
    raw.prepare("update event set deleted_at = ? where id = 'e1'").run(NOW - 31 * DAY);
    raw.exec(`
      INSERT INTO organization (id, name, slug, created_at) VALUES ('o2', 'Test org', 'o2', 0);
      INSERT INTO event (id, org_id, name_ar, starts_on) VALUES
        ('other', 'o2', 'Test event', '2027-02-09'), ('live', 'o1', 'Test event', '2027-02-09');
      INSERT INTO guest (id, org_id, event_id, name, name_key) VALUES
        ('other-guest','o2','other','Test record','other'), ('live-guest','o1','live','Test record','live');
      INSERT INTO answer_import (id, org_id, event_id) VALUES ('import', 'o1', 'e1'), ('keep', 'o2', 'other');
      INSERT INTO answer_import_change (id, org_id, import_id, guest_id, kind)
      VALUES ('keep', 'o2', 'keep', 'other-guest', 'status');
      WITH RECURSIVE nums(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM nums WHERE n<3000)
      INSERT INTO person (id, org_id, name, name_key, created_at, updated_at)
      SELECT 'p'||n, 'o1', 'Test record', 'test', ${NOW}, ${NOW} FROM nums;
      INSERT INTO person_photo (person_id, org_id, r2_key, content_type, size)
      SELECT id, 'o1', 'test/'||id, 'image/png', 1 FROM person;
      WITH RECURSIVE nums(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM nums WHERE n<3000)
      INSERT INTO guest (id, org_id, event_id, name, name_key, person_id)
      SELECT 'g'||n, 'o1', 'e1', 'Test record', 'test', 'p'||n FROM nums;
      WITH RECURSIVE nums(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM nums WHERE n<30000)
      INSERT INTO answer_import_change (id, org_id, import_id, guest_id, kind)
      SELECT 'change'||n, 'o1', 'import', 'g'||(1+(n-1)%3000), 'status' FROM nums;
      WITH RECURSIVE nums(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM nums WHERE n<60000)
      INSERT INTO activity (id, org_id, event_id, guest_id, action, field, at)
      SELECT 'history'||n, 'o1','e1','g'||(1+(n-1)%3000),'update','status',n FROM nums;
      INSERT INTO activity (id, org_id, event_id, action) VALUES
        ('keep-other','o2','other','update'), ('keep-live','o1','live','update');
    `);
    const count = (table: string, where: string) => raw.prepare(`select count(*) as n from ${table} where ${where}`).get();
    const n = (row: unknown) => Number(row && typeof row === "object" && "n" in row ? row.n : NaN);
    const eventExists = () => n(count("event", "id = 'e1'")) === 1;
    const remaining = () => [
      n(count("activity", "event_id = 'e1'")),
      n(count("answer_import_change", "import_id = 'import'")),
      n(count("guest", "event_id = 'e1'")),
      n(count("person", "org_id = 'o1'")) + n(count("person_photo", "org_id = 'o1'")),
    ];
    expect(remaining()).toEqual([60000, 30000, 3000, 6000]);

    let clock = NOW;
    const time = vi.spyOn(Date, "now").mockImplementation(() => clock);
    const batches: number[] = [];
    let first = 0;
    let previous = remaining();
    const afterBatch = () => {
      batches.push(ran.length - first);
      const next = remaining();
      for (let i = 0; i < next.length; i++) expect(previous[i]! - next[i]!).toBeLessThanOrEqual(2000);
      previous = next;
      clock += 400;
      hooks.beforeAnyBatch = beforeBatch;
      hooks.afterBatch = afterBatch;
    };
    const beforeBatch = () => {
      first = ran.length;
    };
    hooks.beforeAnyBatch = beforeBatch;
    hooks.afterBatch = afterBatch;
    try {
      expect(await purgeDeletedEvents(db, NOW)).toMatchObject({ gone: 0 });
      expect(batches.length).toBeGreaterThan(1);
      expect(clock - NOW).toBe(10_000);
      expect(eventExists()).toBe(true);

      expect((await request("/events/e1/restore", "POST")).status, "the event exists, its restore window has passed").toBe(404);

      for (let run = 0; run < 8 && eventExists(); run++) await purgeDeletedEvents(db, NOW);
      expect(eventExists()).toBe(false);
      expect(remaining()).toEqual([0, 0, 0, 0]);
      expect(Math.max(...batches)).toBeLessThanOrEqual(4);
      expect(count("event", "id in ('live','other')")).toEqual({ n: 2 });
      expect(count("guest", "id in ('live-guest','other-guest')")).toEqual({ n: 2 });
      expect(count("activity", "id in ('keep-live','keep-other')")).toEqual({ n: 2 });
      expect(count("answer_import_change", "id = 'keep'")).toEqual({ n: 1 });
      expect(count("person_photo_cleanup", "1")).toEqual({ n: 3000 });
    } finally {
      time.mockRestore();
    }
  });

  it("retries a failed batch after earlier batches committed, including the card background", async () => {
    const { db, raw, hooks, binding } = await fixture();
    raw.prepare("update event set deleted_at = ? where id = 'e1'").run(Date.now() - 31 * DAY);
    await db.insert(s.activity).values({ id: "history", orgId: "o1", eventId: "e1", action: "update" });
    await db.insert(s.cardDesign).values({ eventId: "e1", orgId: "o1", layout: "{}", backgroundKey: "test/card" });
    hooks.afterBatch = function afterThePurgeMark() {
      hooks.afterBatch = function afterTheHistoryDelete() {
        hooks.beforeAnyBatch = () => {
          throw new Error("test interrupted purge");
        };
      };
    };
    await expect(purgeDeletedEvents(db)).rejects.toThrow("test interrupted purge");
    expect(await db.select().from(s.activity)).toEqual([]);
    expect(await db.select().from(s.event)).toHaveLength(1);
    expect(await db.select().from(s.cardDesign)).toHaveLength(1);

    const remove = vi.fn().mockRejectedValueOnce(new Error("test storage outage")).mockResolvedValue(undefined);
    const env = { DB: binding, FILES: { delete: remove } } as unknown as Env;
    await expect(handleScheduled(env)).rejects.toThrow("test storage outage");
    expect(await db.select().from(s.event)).toEqual([]);
    expect(await db.select().from(s.activity)).toEqual([]);
    await handleScheduled(env);
    expect(remove.mock.calls).toEqual([[["test/card"]], [["test/card"]]]);
    expect(await db.select().from(s.personPhotoCleanup)).toEqual([]);
  });
});

describe("legacy directory orphans", () => {
  it("removes expired card backgrounds even if the orphan sweep fails", async () => {
    const { db, raw, binding } = await fixture();
    const expired = Date.now() - 31 * DAY;
    await db.update(s.event).set({ deletedAt: expired }).where(eq(s.event.id, "e1"));
    await db.insert(s.cardDesign).values({ eventId: "e1", orgId: "o1", layout: "{}", backgroundKey: "test/card-background" });
    await db
      .insert(s.person)
      .values({ id: "legacy", orgId: "o1", name: "Test record", nameKey: "legacy", createdAt: expired, updatedAt: expired });
    raw.exec(`CREATE TRIGGER fail_orphan_sweep BEFORE DELETE ON person WHEN OLD.id = 'legacy'
      BEGIN SELECT raise(ABORT, 'test orphan sweep failure'); END;`);
    const removed: string[] = [];
    const env = {
      DB: binding,
      FILES: {
        delete: async (keys: string[]) => {
          removed.push(...keys);
        },
      },
    } as unknown as Env;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const failure = await handleScheduled(env).catch((error: unknown) => error);
      expect(await db.select().from(s.event)).toEqual([]);
      expect(removed).toEqual(["test/card-background"]);
      expect(failure).toBeUndefined();
      expect(logged).toHaveBeenCalledWith("purge_orphaned_people", "Error");
      expect(await db.select({ id: s.person.id }).from(s.person)).toEqual([{ id: "legacy" }]);
    } finally {
      logged.mockRestore();
    }
  });

  it("purges old unlinked records and queues their photos while keeping fresh or linked records", async () => {
    const { db, hooks } = await fixture();
    const old = NOW - 2 * DAY;
    const fresh = NOW - DAY / 2;
    await db.insert(s.person).values(
      [
        { id: "orphan", createdAt: old, updatedAt: old },
        { id: "fresh", createdAt: fresh, updatedAt: fresh },
        { id: "recent-update", createdAt: old, updatedAt: fresh },
        { id: "soft-linked", createdAt: old, updatedAt: old },
        { id: "new-link", createdAt: old, updatedAt: old },
      ].map((p) => ({ ...p, orgId: "o1", name: "Test record", nameKey: p.id })),
    );
    await db.insert(s.personPhoto).values(
      ["orphan", "new-link"].map((personId) => ({
        personId,
        orgId: "o1",
        r2Key: `test/${personId}`,
        contentType: "image/png",
        size: 1,
        uploadedAt: old,
      })),
    );
    await db.insert(s.guest).values({
      id: "soft-guest",
      personId: "soft-linked",
      orgId: "o1",
      eventId: "e1",
      name: "Test record",
      nameKey: "soft linked",
      deletedAt: old,
    });
    hooks.beforeBatch = async () => {
      await db
        .insert(s.guest)
        .values({ id: "new-guest", personId: "new-link", orgId: "o1", eventId: "e1", name: "Test record", nameKey: "new link" });
    };
    await purgeOrphanedPeople(db, NOW);
    expect((await db.select({ id: s.person.id }).from(s.person).orderBy(s.person.id)).map((p) => p.id)).toEqual([
      "fresh",
      "new-link",
      "recent-update",
      "soft-linked",
    ]);
    expect(await db.select({ personId: s.personPhoto.personId }).from(s.personPhoto)).toEqual([{ personId: "new-link" }]);
    expect(await db.select().from(s.personPhotoCleanup)).toEqual([{ r2Key: "test/orphan" }]);
  });

  it("clears a backlog over multiple scheduled runs", async () => {
    const { db } = await fixture();
    const old = NOW - 2 * DAY;
    for (let i = 0; i < 21; i++) {
      const id = `orph-${i}`;
      await db.insert(s.person).values({ id, orgId: "o1", name: "Test record", nameKey: id, createdAt: old, updatedAt: old });
    }
    await purgeOrphanedPeople(db, NOW);
    expect(await db.select().from(s.person)).toHaveLength(1);
    await purgeOrphanedPeople(db, NOW);
    expect(await db.select().from(s.person)).toHaveLength(0);
  });
});
