import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { eventScopeOf, type EventScope, type Role } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";

const CHECKS_ITS_EVENT_ITSELF: Record<string, string> = {
  "GET /events": "the list keeps only the events within reach",
  "GET /overview": "the home dashboard keeps only the events within reach, as the list does (overview.test.ts)",
  "POST /events": "the owner rule: a narrowed creator is assigned to the new event",
  "PATCH /guests/:id": "the guest's event",
  "DELETE /guests/:id": "the guest's event",
  "POST /guests/:id/restore": "the guest's event",
  "GET /guests/:id/person": "the guest's event",
  "POST /imports/:id/undo": "the import's event",
  "POST /guests/:id/answer-links/revoke": "the guest's event",
  "POST /guests/:id/needs-call/clear": "the guest's event",
  "POST /assistant/find": "the event named in the body",
  "POST /assistant/:id/accepted": "the event the request was made for",
  "GET /library": "usage counts cover only the events within reach",
  "GET /people": "only people with an invitation in an event within reach, with only those events",
  "GET /people/removed": "a narrowed member does not manage removed directory records (403)",
  "GET /people/:id": "404 unless the person has an invitation in an event within reach; history within reach",
  "PATCH /people/:id": "a narrowed member does not edit the directory (403): an edit reaches every open event",
  "POST /people/:id/add": "the target event in the body, and the person must be within reach",
  "POST /events/:id/copy": "the target by its address (rule 1) and the source event in the body",
  "GET /people/:id/photo": "404 unless the person has a live invitation in an event within reach",
  "PUT /people/:id/photo": "404 unless the person has a live invitation in an event within reach",
  "DELETE /people/:id/photo": "404 unless the person has a live invitation in an event within reach",
  "DELETE /people/:id": "a narrowed member does not edit the directory (403), and only a person with no live invitation goes",
};

const REACHES_NO_EVENT = new Set([
  "PUT /branding",
  "GET /events/deleted",
  "GET /members",
  "POST /invitations",
  "DELETE /invitations/:id",
  "PATCH /members/:id",
  "PUT /members/:id/events",
  "DELETE /members/:id",
  "GET /assistant/usage",
  "GET /support",
  "GET /support/unread",
  "POST /support/read",
  "POST /support/messages",
  "GET /support/messages/:id/screenshot",
  "POST /library/categories",
  "PATCH /library/categories/:id",
  "PUT /library/categories/order",
  "POST /library/details",
  "PATCH /library/details/:id",
  "PUT /library/details/order",
  "POST /library/kinds",
  "PATCH /library/kinds/:id",
  "PUT /settings",
  "POST /settings/setup",
  "GET /channels",
  "PUT /channels/whatsapp",
  "DELETE /channels/whatsapp",
  "PUT /channels/email",
  "GET /channels/whatsapp/templates",
  "GET /check/outbox",
  "GET /answer-words",
  "PUT /answer-words",
  "GET /auto/settings",
  "PUT /auto/settings",
]);

const EVENT_ADDRESS = /^\/events\/:[A-Za-z]+(\/|$)/;

function appFor(role: Role, scope: EventScope) {
  const app = new Hono<AppEnv>();
  app.use(
    "*",
    createMiddleware<AppEnv>(async (c, next) => {
      c.set("role", role);
      c.set("scope", scope);
      c.set("orgId", "org_test");
      c.set("user", { id: "u_test", name: "فحص", email: "check@check.example" });
      await next();
    }),
  );
  app.onError((_e, c) => c.json({ error: "reached_the_route" }, 500));
  return mountMemberRoutes(app);
}

const routesOf = (app: Hono<AppEnv>) => [
  ...new Map(
    app.routes.filter((r) => r.method !== "ALL").map((r) => [`${r.method} ${r.path}`, { method: r.method, path: r.path }]),
  ).values(),
];

const fill = (path: string, eventId: string) => path.replace(/^\/events\/:[A-Za-z]+/, `/events/${eventId}`).replace(/:[A-Za-z]+/g, "x1");

async function call(app: Hono<AppEnv>, method: string, path: string) {
  const res = await app.request(path, {
    method,
    headers: { "content-type": "application/json" },
    body: method === "GET" || method === "HEAD" ? undefined : "{}",
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as { error?: string } | null };
}

const narrowed = (role: Role) => eventScopeOf(role, { narrowed: true, eventIds: ["ev_mine"] });

describe("every member route keeps to the narrowing", () => {
  const routes = routesOf(appFor("manager", narrowed("manager")));

  it("the routes are all listed: by an event address, as reaching an event another way, or as reaching none", () => {
    const unlisted = routes
      .map((r) => `${r.method} ${r.path}`)
      .filter((k) => !EVENT_ADDRESS.test(k.split(" ")[1]!) && !(k in CHECKS_ITS_EVENT_ITSELF) && !REACHES_NO_EVENT.has(k));
    expect(unlisted).toEqual([]);
    const keys = new Set(routes.map((r) => `${r.method} ${r.path}`));
    expect([...Object.keys(CHECKS_ITS_EVENT_ITSELF), ...REACHES_NO_EVENT].filter((k) => !keys.has(k))).toEqual([]);
    expect(routes.length).toBeGreaterThanOrEqual(70);
  });

  const byAddress = routes.filter((r) => EVENT_ADDRESS.test(r.path));
  it("names at least the 26 routes whose address names an event", () => {
    expect(byAddress.length).toBeGreaterThanOrEqual(26);
  });

  for (const role of ["manager", "coordinator", "door", "client"] as const) {
    it(`a narrowed ${role} gets 404 on every one of them for an event beyond reach, before the route runs`, async () => {
      const app = appFor(role, narrowed(role));
      const wrong: string[] = [];
      for (const r of byAddress) {
        const res = await call(app, r.method, fill(r.path, "ev_other"));
        if (res.status !== 404 || res.body?.error !== "not_found") wrong.push(`${r.method} ${r.path}: ${res.status} ${res.body?.error}`);
      }
      expect(wrong).toEqual([]);
    });

    it(`a narrowed ${role} passes the check for their own event (the route's own checks follow)`, async () => {
      const app = appFor(role, narrowed(role));
      for (const r of byAddress) {
        const res = await call(app, r.method, fill(r.path, "ev_mine"));
        expect(`${r.method} ${r.path}: ${res.body?.error}`).not.toBe(`${r.method} ${r.path}: not_found`);
      }
    });
  }

  it("a member on every event and an admin pass the check for any event", async () => {
    for (const [role, scope] of [
      ["manager", eventScopeOf("manager", null)],
      ["admin", eventScopeOf("admin", { narrowed: true, eventIds: [] })],
    ] as const) {
      const app = appFor(role, scope);
      for (const r of byAddress) {
        const res = await call(app, r.method, fill(r.path, "ev_other"));
        expect(`${r.method} ${r.path}: ${res.body?.error}`).not.toBe(`${r.method} ${r.path}: not_found`);
      }
    }
  });

  it("a narrowed manager is refused the directory edit, whoever the person", async () => {
    const res = await call(appFor("manager", narrowed("manager")), "PATCH", "/people/p1");
    expect(res.status).toBe(403);
    expect(res.body?.error).toBe("forbidden");
  });
});
