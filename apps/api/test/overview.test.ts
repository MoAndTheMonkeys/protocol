import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { sql } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  eventScopeOf,
  ALL_EVENTS,
  latestByGuest,
  MESSAGE_STATES,
  sameAccess,
  type Access,
  type EventScope,
  type EventStats,
  type MessageView,
  type Role,
} from "@protocol/domain";
import { accessOf, type AppEnv, type DB } from "../src/context.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { migratedDb, type Ran, type RawDb } from "./standInD1.ts";
import { decidingMessageFirst } from "../src/invitations/plan.ts";

const T = 1_800_000_000_000;

async function seed(db: DB) {
  await db.insert(s.organization).values([
    { id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) },
    { id: "o2", name: "جهة ثانية", slug: "o2", createdAt: new Date(T) },
  ]);
  await db.insert(s.event).values([
    { id: "e_gala", orgId: "o1", nameAr: "حفل", startsOn: "2027-01-10", createdAt: T, updatedAt: T },
    { id: "e_forum", orgId: "o1", nameAr: "ملتقى", startsOn: "2026-12-20", createdAt: T, updatedAt: T },
    { id: "e_gone", orgId: "o1", nameAr: "محذوفة", startsOn: "2026-12-25", deletedAt: T, createdAt: T, updatedAt: T },
    { id: "e_theirs", orgId: "o2", nameAr: "جهة أخرى", startsOn: "2026-12-22", createdAt: T, updatedAt: T },
  ]);
  const guest = (id: string, orgId: string, eventId: string, status: string, seats: number, deletedAt: number | null = null) => ({
    id,
    orgId,
    eventId,
    name: id,
    nameKey: id,
    status,
    seats,
    deletedAt,
    createdAt: T,
    updatedAt: T,
  });
  for (const g of [
    guest("g1", "o1", "e_gala", "confirmed", 3),
    guest("g2", "o1", "e_gala", "confirmed", 2),
    guest("g3", "o1", "e_gala", "no_answer", 1),
    guest("g4", "o1", "e_gala", "not_called", 1),
    guest("g5", "o1", "e_gala", "declined", 1),
    guest("g6", "o1", "e_gala", "confirmed", 9, T),
    guest("g7", "o1", "e_forum", "tentative", 2),
    guest("g8", "o1", "e_gone", "confirmed", 1),
    guest("g9", "o2", "e_theirs", "confirmed", 1),
  ])
    await db.insert(s.guest).values(g);
  const msg = (
    id: string,
    orgId: string,
    eventId: string,
    guestId: string,
    state: string,
    createdAt: number,
    more: { direction?: string; channel?: string; kind?: string } = {},
  ) => {
    const direction = more.direction ?? "out";
    return {
      id,
      orgId,
      eventId,
      guestId,
      direction,
      channel: more.channel ?? "whatsapp",
      kind: more.kind ?? (direction === "out" ? "invitation" : "reply"),
      state,
      createdAt,
    };
  };
  await db
    .insert(s.message)
    .values([
      msg("m1", "o1", "e_gala", "g1", "answered", T),
      msg("m2", "o1", "e_gala", "g2", "failed", T),
      msg("m3", "o1", "e_gala", "g2", "delivered", T + 60_000, { channel: "email", kind: "reminder" }),
      msg("m4", "o1", "e_gala", "g3", "read", T),
      msg("m5", "o1", "e_gala", "g3", "received", T + 1, { direction: "in" }),
      msg("m6", "o1", "e_gala", "g5", "failed", T),
      msg("m7", "o2", "e_gala", "g4", "answered", T),
      msg("m8", "o2", "e_theirs", "g9", "answered", T),
      msg("m9", "o1", "e_theirs", "g9", "failed", T + 120_000),
    ]);
}

async function memberApp(role: Role, scope: EventScope = ALL_EVENTS, orgId = "o1", more?: (raw: RawDb) => void) {
  const ran: Ran[] = [];
  const { db, raw } = migratedDb(ran);
  await seed(db);
  more?.(raw);
  const app = new Hono<AppEnv>();
  app.use(
    "*",
    createMiddleware<AppEnv>(async (c, next) => {
      c.set("db", db);
      c.set("role", role);
      c.set("scope", scope);
      c.set("orgId", orgId);
      c.set("user", { id: "u1", name: "فحص", email: "check@check.example" });
      await next();
    }),
  );
  mountMemberRoutes(app);
  return { app, raw, ran };
}

async function overviewAs(role: Role, scope: EventScope = ALL_EVENTS, orgId = "o1", more?: (raw: RawDb) => void) {
  const { app, raw, ran } = await memberApp(role, scope, orgId, more);
  const res = await app.request("/overview");
  const plans = ran.map((r) =>
    raw
      .prepare(`explain query plan ${r.sql}`)
      .all(...r.params)
      .map((x) => String(x.detail)),
  );
  return { status: res.status, body: (await res.json()) as { events?: EventStats[]; error?: string }, plans };
}

const byId = (events: EventStats[] | undefined) => new Map((events ?? []).map((e) => [e.id, e]));

describe("GET /overview", () => {
  it("gives an admin each live event of the organisation with its guests by status and the invitations' progress", async () => {
    const { status, body } = await overviewAs("admin");
    expect(status).toBe(200);
    expect(body.events!.map((e) => e.id)).toEqual(["e_gala", "e_forum"]);
    const gala = byId(body.events).get("e_gala")!;
    expect(gala.guestCount).toBe(5);
    expect(gala.confirmedCount).toBe(2);
    expect(gala.byStatus.confirmed).toEqual({ guests: 2, seats: 5 });
    expect(gala.byStatus.no_answer).toEqual({ guests: 1, seats: 1 });
    expect(gala.byStatus.declined).toEqual({ guests: 1, seats: 1 });
    const latestEach = "g1 answered, g2 delivered and confirmed, g3 read and waiting, g5 not delivered, g4 never messaged";
    expect(gala.invites, latestEach).toEqual({ messaged: 4, sent: 3, delivered: 3, answered: 2, failed: 1 });
    const forum = byId(body.events).get("e_forum")!;
    expect(forum.byStatus.tentative).toEqual({ guests: 1, seats: 2 });
    expect(forum.invites).toEqual({ messaged: 0, sent: 0, delivered: 0, answered: 0, failed: 0 });
  });

  it("a sheet prepared for the outside sender and not handed over changes no figure: an earlier invitation still counts, a prepared-only guest is not messaged", async () => {
    const before = byId((await overviewAs("admin")).body.events).get("e_gala")!.invites;
    const preparedSheet = (raw: RawDb) =>
      raw.exec(`INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, state, created_at) VALUES
        ('p1', 'o1', 'e_gala', 'g1', 'out', 'outside', 'invitation', 'prepared', ${T + 600_000}),
        ('p3', 'o1', 'e_gala', 'g3', 'out', 'outside', 'invitation', 'prepared', ${T + 600_000}),
        ('p4', 'o1', 'e_gala', 'g4', 'out', 'outside', 'invitation', 'prepared', ${T + 600_000})`);
    const { body } = await overviewAs("admin", ALL_EVENTS, "o1", preparedSheet);
    expect(before).toEqual({ messaged: 4, sent: 3, delivered: 3, answered: 2, failed: 1 });
    expect(byId(body.events).get("e_gala")!.invites).toEqual(before);
  });

  it("gives a narrowed manager only the events they are assigned to", async () => {
    const { status, body } = await overviewAs("manager", eventScopeOf("manager", { narrowed: true, eventIds: ["e_forum", "e_theirs"] }));
    expect(status).toBe(200);
    expect(body.events!.map((e) => e.id)).toEqual(["e_forum"]);
  });

  it("gives the client the counts without the invitations' progress", async () => {
    const { body } = await overviewAs("client");
    expect(body.events!.map((e) => e.id)).toEqual(["e_gala", "e_forum"]);
    expect(body.events!.every((e) => e.invites === null)).toBe(true);
    expect(byId(body.events).get("e_gala")!.confirmedCount).toBe(2);
  });

  it("refuses door staff, whose screens are the door list only", async () => {
    const { status, body } = await overviewAs("door");
    expect(status).toBe(403);
    expect(body.error).toBe("forbidden");
  });

  it("keeps each organisation to its own events and its own messages", async () => {
    const { body } = await overviewAs("admin", ALL_EVENTS, "o2");
    expect(body.events!.map((e) => [e.id, e.guestCount, e.invites])).toEqual([
      ["e_theirs", 1, { messaged: 1, sent: 1, delivered: 1, answered: 1, failed: 0 }],
    ]);
  });

  it("reads each guest's messages through the (event, guest) index, and the client reads no messages", async () => {
    const admin = (await overviewAs("admin")).plans.flat();
    expect(admin.filter((p) => /^SCAN (message|m)\b/.test(p))).toEqual([]);
    expect(admin.some((p) => /^SEARCH m USING INDEX message_event_guest_idx \(event_id=\? AND guest_id=\?\)/.test(p))).toBe(true);
    expect(admin.some((p) => /^SEARCH g USING INDEX guest_event_\w+ \(event_id=\?\)/.test(p))).toBe(true);
    const client = (await overviewAs("client")).plans.flat();
    expect(client.filter((p) => /\b(message|m)\b/.test(p))).toEqual([]);
  });
});

describe("the message that decides where a guest stands is the same one in the database's order and in the screens' function", () => {
  const aMessageOfOneGuest = fc.record({
    state: fc.constantFrom(...MESSAGE_STATES),
    madeAfterMinutes: fc.integer({ min: 0, max: 500 }),
    movedAfterMinutes: fc.option(fc.integer({ min: 1, max: 500 }), { nil: null }),
  });

  it("for any messages of a guest, a prepared row among them or alone", async () => {
    const { db, raw } = migratedDb();
    await seed(db);
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(aMessageOfOneGuest, { minLength: 1, maxLength: 6, selector: (m) => m.madeAfterMinutes }),
        async (generated) => {
          raw.exec("DELETE FROM message WHERE guest_id = 'g4'");
          const views = generated.map((m, i): MessageView => {
            const createdAt = T + m.madeAfterMinutes * 60_000;
            return {
              id: `t${i}`,
              guestId: "g4",
              channel: m.state === "prepared" ? "outside" : "whatsapp",
              kind: "invitation",
              state: m.state,
              errorCode: null,
              attempts: 0,
              createdAt,
              sentAt: m.movedAfterMinutes === null ? null : createdAt + m.movedAfterMinutes * 60_000,
              deliveredAt: null,
              readAt: null,
              answeredAt: null,
              failedAt: null,
            };
          });
          for (const m of views)
            raw.exec(
              `INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, state, created_at, sent_at) VALUES ('${m.id}', 'o1', 'e_gala', 'g4', 'out', '${m.channel}', 'invitation', '${m.state}', ${m.createdAt}, ${m.sentAt ?? "null"})`,
            );
          const [inTheDatabase] = await db.all<{ id: string }>(
            sql`select m.id as id from message m where m.event_id = 'e_gala' and m.guest_id = 'g4' and m.direction = 'out' order by ${decidingMessageFirst} limit 1`,
          );
          expect(inTheDatabase!.id).toBe(latestByGuest(views).get("g4")!.id);
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe("the access each read states", () => {
  const read = async (path: string, role: Role, scope: EventScope = ALL_EVENTS, orgId = "o1", more?: (raw: RawDb) => void) => {
    const { app } = await memberApp(role, scope, orgId, more);
    const res = await app.request(path);
    return { status: res.status, access: ((await res.json()) as { access: Access }).access };
  };
  const narrowed = (ids: string[]) => eventScopeOf("manager", { narrowed: true, eventIds: ids });

  it("is the same on the overview and the events list for the same person, and is what /api/me states", async () => {
    const overview = await read("/overview", "manager");
    const list = await read("/events", "manager");
    expect(overview.status).toBe(200);
    expect(list.access).toEqual(overview.access);
    expect(overview.access).toEqual(await accessOf("o1", "manager", ALL_EVENTS, ["e_forum", "e_gala"]));
  });

  it("is stated by an event's own read and its full guest list too, for the team and for the client", async () => {
    const overview = await read("/overview", "manager");
    expect((await read("/events/e_gala", "manager")).access).toEqual(overview.access);
    expect((await read("/events/e_gala/guests", "manager")).access).toEqual(overview.access);
    const client = (await read("/overview", "client")).access;
    expect((await read("/events/e_gala", "client")).access).toEqual(client);
    expect((await read("/events/e_gala/guests", "client")).access).toEqual(client);
    expect(sameAccess(client, overview.access)).toBe(false);
    const one = narrowed(["e_gala"]);
    expect((await read("/events/e_gala", "manager", one)).access).toEqual((await read("/overview", "manager", one)).access);
  });

  it("is left out of the guest list's live reads, which follow a full read", async () => {
    const live = await read(`/events/e_gala/guests?since=${T - 1}`, "manager");
    expect(live.status).toBe(200);
    expect(live.access).toBeUndefined();
  });

  it("names the organisation the session answered for, so a session moved to another one is told apart", async () => {
    const first = await read("/overview", "admin", ALL_EVENTS, "o1");
    const moved = await read("/overview", "admin", ALL_EVENTS, "o2");
    expect([first.access.orgId, moved.access.orgId]).toEqual(["o1", "o2"]);
    expect(sameAccess(first.access, moved.access)).toBe(false);
  });

  it("changes with the role, with the events assigned, and when an assigned event is deleted", async () => {
    const both = (await read("/overview", "manager", narrowed(["e_gala", "e_forum"]))).access;
    expect((await read("/overview", "client", narrowed(["e_gala", "e_forum"]))).access.reach).not.toBe(both.reach);
    expect((await read("/overview", "manager", narrowed(["e_gala"]))).access.reach).not.toBe(both.reach);
    const oneDeleted = await read("/events", "manager", narrowed(["e_gala", "e_forum"]), "o1", (raw) =>
      raw.exec(`update event set deleted_at = ${T} where id = 'e_forum'`),
    );
    expect(oneDeleted.access.reach).not.toBe(both.reach);
  });

  it("is an opaque SHA-256 that tells apart two four-event assignments a short hash would mix up", async () => {
    const live = Array.from({ length: 50 }, (_, i) => `e${i + 1}`);
    const a = await accessOf("o1", "manager", narrowed(["e5", "e9", "e21", "e29"]), live);
    const b = await accessOf("o1", "manager", narrowed(["e6", "e11", "e17", "e28"]), live);
    expect(a.reach).toMatch(/^[0-9a-f]{64}$/);
    expect(a.reach).not.toBe(b.reach);
  });
});

describe("GET /events/:eventId/messages, the invitations page's results", () => {
  const flood = (raw: RawDb) => {
    const rows = (prefix: string, guest: string, direction: string, kind: string, state: string) =>
      raw.exec(`insert into message (id, org_id, event_id, guest_id, direction, channel, kind, state, created_at)
        with recursive n(i) as (select 0 union all select i + 1 from n where i < 5000)
        select '${prefix}' || i, 'o1', 'e_gala', '${guest}', '${direction}', 'email', '${kind}', '${state}', ${T} + 1000000 + i from n`);
    rows("r", "g2", "out", "reminder", "delivered");
    rows("x", "g3", "in", "reply", "received");
  };

  it("holds every live guest's latest outbound message, however many newer rows there are", async () => {
    const { app } = await memberApp("admin", ALL_EVENTS, "o1", flood);
    const res = await app.request("/events/e_gala/messages");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { messages: { id: string; guestId: string }[]; replies: { id: string }[] };
    const ids = new Set(body.messages.map((m) => m.id));
    const latestOfEachGuest = {
      m1: "g1's answered invitation",
      r5000: "g2's newest reminder",
      m4: "g3's read invitation",
      m6: "g5's failed one",
    };
    for (const [id, what] of Object.entries(latestOfEachGuest)) expect(ids.has(id), what).toBe(true);
    expect(body.messages.length).toBeLessThanOrEqual(5000 + 4);
    expect(body.replies).toHaveLength(5000);
  });
});
