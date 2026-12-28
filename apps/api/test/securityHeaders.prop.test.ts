import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import fc from "fast-check";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_EVENTS } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import type { Env } from "../src/env.ts";
import worker from "../src/index.ts";
import { guests } from "../src/routes/guests.ts";
import { migratedDb } from "./standInD1.ts";

const { auth } = vi.hoisted(() => ({ auth: { api: { getSession: vi.fn() }, handler: vi.fn() } }));
vi.mock("@sentry/cloudflare", () => ({
  withSentry: (_options: unknown, handler: unknown) => handler,
  captureMessage: vi.fn(),
  captureException: vi.fn(),
}));
vi.mock("../src/auth.ts", () => ({ auth, authRequest: new AsyncLocalStorage<{ transient: boolean }>(), googleEnabled: false }));

const ORIGIN = "http://127.0.0.1:9431";
const call = (path: string, env: Partial<Env> = {}, init: RequestInit = {}) =>
  worker.fetch(new Request(ORIGIN + path, init), { BETTER_AUTH_URL: ORIGIN, ...env } as Env, {} as ExecutionContext);

const pageHeaders = new Map(
  readFileSync(new URL("../../web/headers.txt", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => /^\s+\S+:/.test(l))
    .map((l) => {
      const at = l.indexOf(":");
      return [l.slice(0, at).trim().toLowerCase(), l.slice(at + 1).trim()] as const;
    }),
);

const apiPath = fc.constantFrom("/api/me", "/api/config", "/api/events", "/api/nothing-here", "/api/guests/g1", "/api/auth/get-session");

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  auth.api.getSession.mockResolvedValue({ headers: new Headers(), response: null });
  auth.handler.mockImplementation(() => Promise.resolve(new Response("{}", { status: 200 })));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("HSTS is one year with subdomains on every answer", () => {
  it("every API answer sends the same HSTS as the pages, a year long", async () => {
    expect(pageHeaders.get("strict-transport-security")).toBe("max-age=31536000; includeSubDomains");
    await fc.assert(
      fc.asyncProperty(apiPath, async (path) => {
        const res = await call(path);
        expect(res.headers.get("strict-transport-security"), path).toBe(pageHeaders.get("strict-transport-security"));
      }),
      { numRuns: 12 },
    );
  });
});

describe("no answer may be framed", () => {
  it("every API answer says DENY, as the pages do", async () => {
    expect(pageHeaders.get("x-frame-options")).toBe("DENY");
    await fc.assert(
      fc.asyncProperty(apiPath, async (path) => {
        const res = await call(path);
        expect(res.headers.get("x-frame-options"), path).toBe("DENY");
      }),
      { numRuns: 12 },
    );
  });
});

describe("staging answers noindex and a closed robots.txt", () => {
  const assets = {
    fetch: () => Promise.resolve(new Response("<!doctype html><title>app</title>", { headers: { "content-type": "text/html" } })),
  } as unknown as Env["ASSETS"];
  const staging: Partial<Env> = { ENVIRONMENT: "staging", ASSETS: assets };
  const production: Partial<Env> = { ENVIRONMENT: "production", ASSETS: assets };
  const anyPath = fc.oneof(apiPath, fc.constantFrom("/", "/robots.txt", "/e/ev_sample", "/privacy", "/assets/app.js", "/events"));

  it("on staging every answer says noindex, and robots.txt turns every crawler away", async () => {
    await fc.assert(
      fc.asyncProperty(anyPath, async (path) => {
        const res = await call(path, staging);
        expect(res.headers.get("x-robots-tag"), path).toBe("noindex, nofollow");
      }),
      { numRuns: 15 },
    );
    const robots = await call("/robots.txt", staging);
    expect(await robots.text()).toBe("User-agent: *\nDisallow: /\n");
    expect(robots.headers.get("x-content-type-options")).toBe("nosniff");
    expect(robots.headers.get("strict-transport-security")).toContain("max-age=31536000");
  });

  it("production is unchanged: no noindex, and robots.txt is the app's own file", async () => {
    for (const path of ["/", "/robots.txt", "/api/me"]) {
      const res = await call(path, production);
      expect(res.headers.get("x-robots-tag"), path).toBeNull();
    }
    expect(await (await call("/robots.txt", production)).text()).toContain("<title>app");
  });
});

describe("error reports are limited to 30 a minute per address", () => {
  const DSN = "https://publickey@o1.ingest.example/4242";
  const report = (env: Partial<Env>, ip: string) =>
    call("/api/monitoring", env, {
      method: "POST",
      headers: { origin: ORIGIN, "cf-connecting-ip": ip, "content-type": "application/x-sentry-envelope" },
      body: `${JSON.stringify({ dsn: DSN })}\n{"type":"event"}\n{}`,
    });

  it("passes the first 30 from one address in a minute, refuses the rest, and leaves other addresses alone", async () => {
    vi.spyOn(Date, "now").mockReturnValue(60_000 * 500 + 5_000);
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 25, max: 40 }), fc.integer({ min: 1, max: 5 }), async (fromOne, fromOther) => {
        const forwarded: string[] = [];
        vi.stubGlobal("fetch", (url: string) => {
          forwarded.push(url);
          return Promise.resolve(new Response(null, { status: 200 }));
        });
        const env = { SENTRY_WEB_DSN: DSN, DB: migratedDb().binding } as Partial<Env>;
        const one: number[] = [];
        for (let i = 0; i < fromOne; i++) one.push((await report(env, "198.51.100.7")).status);
        const other: number[] = [];
        for (let i = 0; i < fromOther; i++) other.push((await report(env, "198.51.100.8")).status);
        expect(one.filter((st) => st === 204)).toHaveLength(Math.min(fromOne, 30));
        expect(one.filter((st) => st === 429)).toHaveLength(Math.max(0, fromOne - 30));
        expect(other.every((st) => st === 204)).toBe(true);
        expect(forwarded).toHaveLength(Math.min(fromOne, 30) + fromOther);
      }),
      { numRuns: 4 },
    );
  });
});

describe("a busy database answers 503 with Retry-After", () => {
  const passing = fc.constantFrom(
    "D1 DB is overloaded. Requests queued for too long.",
    "Network connection lost.",
    "D1 DB storage operation exceeded timeout which caused object to be reset.",
    "Internal error in D1 DB storage caused object to be reset.",
    "D1 DB reset because its code was updated.",
  );
  const wrapped = (message: string, depth: number) => {
    let e = new Error(message);
    for (let i = 0; i < depth; i++) e = new Error("Failed query: select ...", { cause: e });
    return e;
  };

  it("any passing D1 error, however wrapped, is a 503 with a time to try again; any other fault stays a 500", async () => {
    await fc.assert(
      fc.asyncProperty(passing, fc.integer({ min: 0, max: 3 }), fc.boolean(), async (message, depth, busy) => {
        auth.api.getSession.mockRejectedValueOnce(busy ? wrapped(message, depth) : wrapped("no such column: x", depth));
        const res = await call("/api/me");
        if (busy) {
          expect(res.status).toBe(503);
          expect(res.headers.get("retry-after")).toBe("2");
          expect(await res.json()).toMatchObject({ error: "busy" });
        } else {
          expect(res.status).toBe(500);
          expect(res.headers.get("retry-after")).toBeNull();
        }
      }),
      { numRuns: 20 },
    );
  });
});

describe("a guest's change and its history line are written together or not at all", () => {
  function guestApp() {
    const { raw, db } = migratedDb();
    const now = Date.now();
    raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('org', 'منظمة', 'org', ${now})`);
    raw.exec(
      `INSERT INTO event (id, org_id, name_ar, status, created_at, updated_at) VALUES ('ev', 'org', 'حفل', 'active', ${now}, ${now})`,
    );
    raw.exec(
      `INSERT INTO guest (id, org_id, event_id, name, name_key, seats, notes, version, created_at, updated_at) VALUES ('g1', 'org', 'ev', 'ضيف', 'ضيف', 1, 'أولى', 1, ${now}, ${now})`,
    );
    const app = new Hono<AppEnv>();
    app.use("*", async (c, next) => {
      c.set("db", db);
      c.set("orgId", "org");
      c.set("role", "admin");
      c.set("scope", ALL_EVENTS);
      c.set("user", { id: "u1", name: "منسق", email: "coordinator@check.example" });
      await next();
    });
    app.route("/", guests);
    app.onError((_err, c) => c.json({ error: "server_error" }, 500));
    const historyFails = () =>
      raw.exec("CREATE TRIGGER history_write_fails BEFORE INSERT ON activity BEGIN SELECT RAISE(ABORT, 'D1 DB is overloaded'); END");
    const guest = () =>
      raw.prepare("SELECT seats, notes, version FROM guest WHERE id = 'g1'").get() as { seats: number; notes: string; version: number };
    const lines = () => (raw.prepare("SELECT count(*) AS n FROM activity WHERE guest_id = 'g1'").get() as { n: number }).n;
    const edit = (version: number, changes: Record<string, unknown>) =>
      app.request("/guests/g1", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version, changes }),
      });
    return { historyFails, guest, lines, edit };
  }

  const change = fc.oneof(
    fc.integer({ min: 2, max: 9 }).map((seats) => ({ seats })),
    fc.constantFrom("ملاحظة", "يصل متأخرا", "مع مرافق").map((notes) => ({ notes })),
    fc.tuple(fc.integer({ min: 2, max: 9 }), fc.constantFrom("ملاحظة", "يصل متأخرا")).map(([seats, notes]) => ({ seats, notes })),
  );

  it("an edit lands with exactly its lines, or, when the history cannot be written, does not land at all", async () => {
    await fc.assert(
      fc.asyncProperty(change, fc.boolean(), async (changes, fails) => {
        const g = guestApp();
        if (fails) g.historyFails();
        const before = g.guest();
        const res = await g.edit(1, changes);
        const after = g.guest();
        const landed = after.version !== before.version;
        if (fails) {
          expect(res.status).toBeGreaterThanOrEqual(500);
          expect(after).toEqual(before);
          expect(g.lines()).toBe(0);
        } else {
          expect(res.status).toBe(200);
          expect(landed).toBe(true);
          expect(g.lines()).toBe(Object.keys(changes).length);
        }
      }),
      { numRuns: 20 },
    );
  });
});
