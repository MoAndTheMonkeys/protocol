import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import * as s from "@protocol/db";
import { ALL_EVENTS, eventScopeOf, type EventScope, type Role } from "@protocol/domain";
import { eq } from "drizzle-orm";
import type { AppEnv } from "../src/context.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { migratedDb } from "./standInD1.ts";

const T = 1_800_000_000_000;

async function app(role: Role = "admin") {
  const { db } = migratedDb();
  await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) });
  await db.insert(s.event).values({ id: "e1", orgId: "o1", nameAr: "حفل", startsOn: "2027-01-10", createdAt: T, updatedAt: T });
  await db.insert(s.guestType).values([
    { id: "t_media", orgId: "o1", eventId: "e1", name: "الإعلام", color: "#123456", sort: 1, enabled: true },
    { id: "t_sponsors", orgId: "o1", eventId: "e1", name: "الرعاة", color: "#654321", sort: 2, enabled: true },
  ]);
  for (const id of ["g1", "g2"]) {
    await db
      .insert(s.guest)
      .values({ id, orgId: "o1", eventId: "e1", name: `ضيف ${id}`, nameKey: `ضيف ${id}`, typeId: "t_media", createdAt: T, updatedAt: T });
  }
  const a = new Hono<AppEnv>();
  let who = { id: "u1", name: "ريم المنسقة" };
  let roleNow = role;
  let scopeNow: EventScope = ALL_EVENTS;
  a.use(
    "*",
    createMiddleware<AppEnv>(async (c, next) => {
      c.set("db", db);
      c.set("role", roleNow);
      c.set("scope", scopeNow);
      c.set("orgId", "o1");
      c.set("user", { ...who, email: "check@check.example" });
      await next();
    }),
  );
  mountMemberRoutes(a);
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await a.request(
      path,
      { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
      {},
    );
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  return {
    db,
    call,
    as: (u: { id: string; name: string }) => {
      who = u;
    },
    asRole: (r: Role) => {
      roleNow = r;
    },
    within: (scope: EventScope) => {
      scopeNow = scope;
    },
  };
}

describe("the event's state rides on the guest list's live read", () => {
  it("the full read and the read since a time both say the event's state, and follow a close", async () => {
    const { db, call } = await app();
    expect((await call("GET", "/events/e1/guests")).body.eventStatus).toBe("active");
    await db.update(s.event).set({ status: "closed" });
    expect((await call("GET", `/events/e1/guests?since=${T}`)).body.eventStatus).toBe("closed");
  });
});

describe("who set one guest's status", () => {
  it("the history read narrows to one guest and one field, newest first, with the member's name", async () => {
    const { call, as } = await app();
    const g1 = (await call("GET", "/events/e1/guests")).body.guests as { id: string; version: number }[];
    const one = g1.find((g) => g.id === "g1")!;
    expect((await call("PATCH", "/guests/g1", { version: one.version, changes: { status: "confirmed" } })).status).toBe(200);
    as({ id: "u2", name: "سالم المدير" });
    expect((await call("PATCH", "/guests/g1", { version: one.version + 1, changes: { notes: "ملاحظة تجريبية" } })).status).toBe(200);
    expect((await call("PATCH", "/guests/g2", { version: 1, changes: { status: "declined" } })).status).toBe(200);
    const r = await call("GET", "/events/e1/activity?guest=g1&field=status&limit=1");
    const lines = r.body.activity as { guestId: string; field: string; userName: string; newValue: string; via: string | null }[];
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ guestId: "g1", field: "status", userName: "ريم المنسقة", newValue: "confirmed", via: null });
  });

  it("without the filters the feed is as before: every line of the event", async () => {
    const { call } = await app();
    await call("PATCH", "/guests/g1", { version: 1, changes: { status: "confirmed" } });
    await call("PATCH", "/guests/g2", { version: 1, changes: { seats: 2 } });
    expect(((await call("GET", "/events/e1/activity")).body.activity as unknown[]).length).toBe(2);
  });

  it("the event's feed says who made each status line, for the team and the client (the dashboard)", async () => {
    const { db, call, asRole } = await app();
    expect((await call("PATCH", "/guests/g1", { version: 1, changes: { status: "declined" } })).status).toBe(200);
    await db.insert(s.activity).values({
      id: "a_guest",
      orgId: "o1",
      eventId: "e1",
      guestId: "g2",
      userId: null,
      userName: "ضيف g2",
      action: "update",
      field: "status",
      oldValue: "not_called",
      newValue: "confirmed",
      via: "link",
      at: Date.now() + 1,
    });
    type Line = { guestId: string; userName: string | null; via: string | null; newValue: string };
    const team = (await call("GET", "/events/e1/activity")).body.activity as Line[];
    expect(team).toEqual([
      expect.objectContaining({ guestId: "g2", via: "link", newValue: "confirmed" }),
      expect.objectContaining({ guestId: "g1", via: null, userName: "ريم المنسقة", newValue: "declined" }),
    ]);
    asRole("client");
    const client = (await call("GET", "/events/e1/activity")).body.activity as Line[];
    expect(client).toEqual([
      expect.objectContaining({ guestId: "g2", via: "link", userName: null }),
      expect.objectContaining({ guestId: "g1", via: null, userName: null, newValue: "declined" }),
    ]);
  });

  it("the client's feed drops the lines of a removed guest, and the team's keeps them", async () => {
    const { call, asRole } = await app();
    await call("PATCH", "/guests/g1", { version: 1, changes: { status: "declined" } });
    expect((await call("DELETE", "/guests/g1", { version: 2 })).status).toBe(200);
    const feed = async () => (await call("GET", "/events/e1/activity")).body.activity as { guestName: string | null }[];
    expect((await feed()).map((line) => line.guestName)).toContain("ضيف g1");
    asRole("client");
    expect(await feed()).toEqual([]);
  });
});

describe("a guest's category is changed like the other fields", () => {
  it("on the version shown it moves, with a history line; on an older version it is a conflict with the current row", async () => {
    const { call } = await app();
    const moved = await call("PATCH", "/guests/g1", { version: 1, changes: { typeId: "t_sponsors" } });
    expect(moved.status).toBe(200);
    expect(moved.body.guest).toMatchObject({ typeId: "t_sponsors", version: 2 });
    const stale = await call("PATCH", "/guests/g1", { version: 1, changes: { typeId: "t_media" } });
    expect(stale.status).toBe(409);
    expect(stale.body.current).toMatchObject({ typeId: "t_sponsors", version: 2 });
    const lines = (await call("GET", "/events/e1/activity?guest=g1&field=typeId")).body.activity as {
      oldValue: string;
      newValue: string;
    }[];
    expect(lines).toEqual([expect.objectContaining({ oldValue: "t_media", newValue: "t_sponsors" })]);
  });

  it("a coordinator may not change it (the API refuses the field)", async () => {
    const { call } = await app("coordinator");
    expect((await call("PATCH", "/guests/g1", { version: 1, changes: { typeId: "t_sponsors" } })).status).toBe(403);
  });
});

describe("the guest list read carries each guest's allotment", () => {
  async function legacy() {
    const f = await app();
    await f.db.update(s.guest).set({ status: "confirmed", seats: 5, answerVia: "link" }).where(eq(s.guest.id, "g1"));
    await f.db.insert(s.answerToken).values([
      { id: "k_old", orgId: "o1", eventId: "e1", guestId: "g1", tokenHash: "h_old", seatsMax: 3, createdAt: T, revokedAt: T + 1 },
      { id: "k_new", orgId: "o1", eventId: "e1", guestId: "g1", tokenHash: "h_new", seatsMax: 3, createdAt: T + 2 },
    ]);
    return f;
  }
  type Row = { id: string; seats: number; status: string; allotment?: number | null; version: number };
  const read = async (call: Awaited<ReturnType<typeof app>>["call"], q = "") =>
    new Map(((await call("GET", `/events/e1/guests${q}`)).body.guests as Row[]).map((g) => [g.id, g]));

  it("the team reads the links' limit beside the confirmed seats; a guest with no link has none", async () => {
    const { call, db } = await legacy();
    const rows = await read(call);
    expect(rows.get("g1")).toMatchObject({ status: "confirmed", seats: 5, allotment: 3 });
    expect(rows.get("g2")).toMatchObject({ allotment: null });
    const readOnly = "the read changes nothing stored";
    expect((await db.select().from(s.guest).where(eq(s.guest.id, "g1")))[0], readOnly).toMatchObject({ seats: 5, status: "confirmed" });
    expect(
      (await db.select().from(s.answerToken)).map((k) => k.seatsMax),
      readOnly,
    ).toEqual([3, 3]);
  });

  it("a team seat edit moves the allotment with it, on the live read too", async () => {
    const { call } = await legacy();
    const before = (await read(call)).get("g1")!;
    expect((await call("PATCH", "/guests/g1", { version: before.version, changes: { seats: 4 } })).status).toBe(200);
    expect((await read(call, "?since=1")).get("g1")).toMatchObject({ seats: 4, allotment: 4 });
  });

  it("a stale save's conflict row carries the allotment the server holds now", async () => {
    const { call, db } = await app("coordinator");
    await db.update(s.guest).set({ status: "confirmed", seats: 2, answerVia: "link" }).where(eq(s.guest.id, "g1"));
    await db
      .insert(s.answerToken)
      .values({ id: "k1", orgId: "o1", eventId: "e1", guestId: "g1", tokenHash: "h1", seatsMax: 3, createdAt: T });
    expect((await call("PATCH", "/guests/g1", { version: 1, changes: { seats: 6 } })).status).toBe(200);
    const stale = await call("PATCH", "/guests/g1", { version: 1, changes: { seats: 4 } });
    expect(stale.status).toBe(409);
    expect(stale.body.current).toMatchObject({ seats: 6, allotment: 6 });
    expect((await call("PATCH", "/guests/g2", { version: 1, changes: { notes: "ملاحظة" } })).status).toBe(200);
    expect((await call("PATCH", "/guests/g2", { version: 1, changes: { seats: 2 } })).body.current).toMatchObject({ allotment: null });
    const del = await app("admin");
    await del.db
      .insert(s.answerToken)
      .values({ id: "k2", orgId: "o1", eventId: "e1", guestId: "g1", tokenHash: "h2", seatsMax: 3, createdAt: T });
    expect((await del.call("PATCH", "/guests/g1", { version: 1, changes: { notes: "ملاحظة" } })).status).toBe(200);
    const staleDelete = await del.call("DELETE", "/guests/g1", { version: 1 });
    expect(staleDelete.status).toBe(409);
    expect(staleDelete.body.current).toMatchObject({ allotment: 3 });
  });

  it("a save's answer carries the allotment the server holds after it", async () => {
    const { call, db } = await app("coordinator");
    await db.update(s.guest).set({ status: "confirmed", seats: 5, answerVia: "link" }).where(eq(s.guest.id, "g1"));
    await db
      .insert(s.answerToken)
      .values({ id: "k1", orgId: "o1", eventId: "e1", guestId: "g1", tokenHash: "h1", seatsMax: 3, createdAt: T });
    const note = await call("PATCH", "/guests/g1", { version: 1, changes: { notes: "ملاحظة" } });
    expect(note.body.guest).toMatchObject({ seats: 5, allotment: 3 });
    const seats = await call("PATCH", "/guests/g1", { version: 2, changes: { seats: 6 } });
    expect(seats.body.guest).toMatchObject({ seats: 6, allotment: 6 });
    const unchanged = await call("PATCH", "/guests/g1", { version: 3, changes: { seats: 6 } });
    expect(unchanged.body.guest, "a save that changes nothing").toMatchObject({
      version: 3,
      allotment: 6,
    });
    const noLink = await call("PATCH", "/guests/g2", { version: 1, changes: { seats: 2 } });
    expect(noLink.body.guest, "a guest with no link").toMatchObject({ allotment: null });
  });

  it("a restore's answer carries the allotment the server holds", async () => {
    const { call, db } = await app("manager");
    await db.update(s.guest).set({ status: "confirmed", seats: 5, answerVia: "link" }).where(eq(s.guest.id, "g1"));
    await db
      .insert(s.answerToken)
      .values({ id: "k1", orgId: "o1", eventId: "e1", guestId: "g1", tokenHash: "h1", seatsMax: 3, createdAt: T });
    expect((await call("DELETE", "/guests/g1", { version: 1 })).status).toBe(200);
    const back = await call("POST", "/guests/g1/restore", { version: 2 });
    expect(back.status).toBe(200);
    expect(back.body.guest).toMatchObject({ seats: 5, allotment: 3, version: 3 });
  });

  it("the client's read has no allotment", async () => {
    const { call, asRole } = await legacy();
    asRole("client");
    expect((await read(call)).get("g1")).not.toHaveProperty("allotment");
  });

  it("the client's live read says a guest was removed, without who it was", async () => {
    const { call, db, asRole } = await app("manager");
    await db.update(s.guest).set({ entity: "جهة g1", position: "منصب g1", seats: 3 }).where(eq(s.guest.id, "g1"));
    expect((await call("DELETE", "/guests/g1", { version: 1 })).status).toBe(200);
    expect((await read(call, "?since=1")).get("g1")).toMatchObject({ deleted: true, name: "ضيف g1" });
    asRole("client");
    const told = (await read(call, "?since=1")).get("g1")!;
    expect(told).toMatchObject({ id: "g1", version: 2, deleted: true, name: "", entity: null, position: null, seats: 0 });
    expect(JSON.stringify(told)).not.toContain("ضيف");
  });
});

describe("the guest list carries no directory id; the open card asks for it", () => {
  it("the full read and the read since a time carry no person id, for any role", async () => {
    const { db, call, asRole } = await app();
    await db.insert(s.person).values({ id: "p1", orgId: "o1", name: "ضيف g1", nameKey: "ضيف g1", createdAt: T, updatedAt: T });
    await db.update(s.guest).set({ personId: "p1" }).where(eq(s.guest.id, "g1"));
    for (const role of ["admin", "manager", "client"] as const) {
      asRole(role);
      for (const path of ["/events/e1/guests", `/events/e1/guests?since=${T - 1}`])
        for (const g of (await call("GET", path)).body.guests as Record<string, unknown>[])
          expect(Object.keys(g)).not.toContain("personId");
    }
  });

  it("the card's read answers the person id to a role that reads the directory, and nobody else", async () => {
    const { db, call, asRole, within } = await app("manager");
    await db.insert(s.person).values({ id: "p1", orgId: "o1", name: "ضيف g1", nameKey: "ضيف g1", createdAt: T, updatedAt: T });
    await db.update(s.guest).set({ personId: "p1" }).where(eq(s.guest.id, "g1"));
    expect(await call("GET", "/guests/g1/person")).toEqual({ status: 200, body: { personId: "p1" } });
    expect(await call("GET", "/guests/g2/person")).toEqual({ status: 200, body: { personId: null } });
    expect((await call("GET", "/guests/nobody/person")).status).toBe(404);
    within(eventScopeOf("manager", { narrowed: true, eventIds: ["e_other"] }));
    expect((await call("GET", "/guests/g1/person")).status).toBe(404);
    within(ALL_EVENTS);
    await db.update(s.guest).set({ deletedAt: T }).where(eq(s.guest.id, "g1"));
    expect((await call("GET", "/guests/g1/person")).status).toBe(404);
    asRole("client");
    expect((await call("GET", "/guests/g2/person")).status).toBe(403);
  });
});
