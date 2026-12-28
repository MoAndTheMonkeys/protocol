import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { describe, expect, it } from "vitest";
import { ALL_EVENTS, type EventScope } from "@protocol/domain";
import type { AppEnv, DB } from "../src/context.ts";
import { guests } from "../src/routes/guests.ts";
import { imports } from "../src/routes/imports.ts";
import { people } from "../src/routes/people.ts";
import { migratedDb } from "./standInD1.ts";

const KNOWN = { name: "شخص تجريبي", entity: "جهة تجريبية" };
const PRIVATE_PHONE = "966521234567";

function world() {
  const { raw, db } = migratedDb();
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'جهة', 'check-org', 0)`);
  for (const id of ["mine", "theirs"])
    raw.exec(`INSERT INTO event (id, org_id, name_ar, created_at, updated_at) VALUES ('${id}', 'o1', 'حفل', 0, 0)`);
  const appFor = (scope: EventScope, database: DB = db) => {
    const app = new Hono<AppEnv>();
    app.use(
      "*",
      createMiddleware<AppEnv>(async (c, next) => {
        c.set("db", database);
        c.set("role", "manager");
        c.set("scope", scope);
        c.set("orgId", "o1");
        c.set("user", { id: "u1", name: "مدير", email: "manager@check.example" });
        await next();
      }),
    );
    for (const route of [guests, imports, people]) app.route("/api", route);
    return async (method: string, path: string, body?: unknown) => {
      const res = await app.request(
        path,
        { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
        { BETTER_AUTH_SECRET: "unit-test-only" },
      );
      return res.status;
    };
  };
  const personOn = (event: string) =>
    raw.prepare(`SELECT p.id, p.phone FROM guest g JOIN person p ON p.id = g.person_id WHERE g.event_id = '${event}'`).get() as
      { id: string; phone: string | null } | undefined;
  const deleteEvent = (id: string) => raw.exec(`UPDATE event SET deleted_at = 1 WHERE id = '${id}'`);
  return { appFor, personOn, deleteEvent };
}

const onlyMine: EventScope = { all: false, events: new Set(["mine"]) };

describe("a member kept to some events links guests only to people already on those events", () => {
  const waysIn: [string, (call: ReturnType<ReturnType<typeof world>["appFor"]>) => Promise<number>][] = [
    ["adding a guest", (call) => call("POST", "/api/events/mine/guests", KNOWN)],
    ["importing a sheet", (call) => call("POST", "/api/events/mine/import", { rows: [{ ...KNOWN, status: "not_called", seats: 1 }] })],
  ];
  for (const [way, enter] of waysIn) {
    it(`${way} with the same name and body as a person on another event makes a new person`, async () => {
      const w = world();
      expect(await w.appFor(ALL_EVENTS)("POST", "/api/events/theirs/guests", { ...KNOWN, phone: PRIVATE_PHONE })).toBe(201);
      expect(await enter(w.appFor(onlyMine))).toBe(201);
      expect(w.personOn("mine")!.id).not.toBe(w.personOn("theirs")!.id);
      expect(w.personOn("mine")!.phone).toBeNull();
    });
  }

  it("a member with every event still gets the known person", async () => {
    const w = world();
    const call = w.appFor(ALL_EVENTS);
    await call("POST", "/api/events/theirs/guests", { ...KNOWN, phone: PRIVATE_PHONE });
    await call("POST", "/api/events/mine/guests", KNOWN);
    expect(w.personOn("mine")!.id).toBe(w.personOn("theirs")!.id);
  });

  it("a person whose only event was deleted does not come back through a match", async () => {
    const w = world();
    const call = w.appFor(ALL_EVENTS);
    await call("POST", "/api/events/theirs/guests", { ...KNOWN, phone: PRIVATE_PHONE });
    w.deleteEvent("theirs");
    await call("POST", "/api/events/mine/guests", KNOWN);
    expect(w.personOn("mine")!.id).not.toBe(w.personOn("theirs")!.id);
    expect(w.personOn("mine")!.phone).toBeNull();
  });
});
