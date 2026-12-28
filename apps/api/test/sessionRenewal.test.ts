import { env as workerEnv } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.ts";
import { migratedDb } from "./standInD1.ts";

vi.mock("@sentry/cloudflare", () => ({
  withSentry: (_options: unknown, handler: unknown) => handler,
  captureMessage: vi.fn(),
  captureException: vi.fn(),
}));

const env = workerEnv as unknown as Record<string, unknown>;
const store = migratedDb();
Object.assign(env, { DB: store.binding });
const { default: worker } = await import("../src/index.ts");
const { auth } = await import("../src/auth.ts");

const ORIGIN = String(env.BETTER_AUTH_URL);
const PASSWORD = "check-password-0002";
const DAY_MS = 24 * 3600 * 1000;
const WEEK_SECONDS = 7 * 24 * 3600;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const files = {
  get: async () => ({ body: new Blob([PNG]).stream(), size: PNG.length, httpMetadata: { contentType: "image/png" } }),
} as unknown as R2Bucket;

async function call(path: string, cookie = "", init: RequestInit = {}) {
  return worker.fetch(
    new Request(ORIGIN + path, { ...init, headers: { origin: ORIGIN, "content-type": "application/json", cookie, ...init.headers } }),
    { BETTER_AUTH_URL: ORIGIN, DB: store.binding, FILES: files } as Env,
    { waitUntil: () => undefined } as unknown as ExecutionContext,
  );
}

const sessionCookies = (res: Response) => res.headers.getSetCookie().filter((c) => /session_token=/.test(c));

async function signedIn() {
  const res = await call("/api/auth/sign-in/email", "", {
    method: "POST",
    body: JSON.stringify({ email: "renewal@check.example", password: PASSWORD }),
  });
  expect(res.status).toBe(200);
  return sessionCookies(res)[0]!.split(";")[0]!;
}

function daysLater(days: number) {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
  vi.setSystemTime(Date.now() + days * DAY_MS);
}

beforeAll(async () => {
  const made = await auth.api.signUpEmail({ body: { email: "renewal@check.example", password: PASSWORD, name: "منسق (تجريبي)" } });
  store.raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'جهة تجريبية', 'check-org', 0)`);
  store.raw.exec(
    `INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('m1', 'o1', '${made.user.id}', 'coordinator', 0)`,
  );
  store.raw.exec(`INSERT INTO person (id, org_id, name, name_key) VALUES ('p1', 'o1', 'شخص تجريبي', 'شخص تجريبي')`);
  store.raw.exec(
    `INSERT INTO event (id, org_id, name_ar, starts_on, venue, created_at, updated_at) VALUES ('e1', 'o1', 'حفل تجريبي', '${new Date(Date.now() + 30 * DAY_MS).toISOString().slice(0, 10)}', 'قاعة', 0, 0)`,
  );
  store.raw.exec(
    `INSERT INTO guest (id, org_id, event_id, name, name_key, person_id, created_at, updated_at) VALUES ('g1', 'o1', 'e1', 'شخص تجريبي', 'شخص تجريبي', 'p1', 0, 0)`,
  );
  store.raw.exec(
    `INSERT INTO person_photo (person_id, org_id, r2_key, content_type, size) VALUES ('p1', 'o1', 'photos/p1', 'image/png', ${PNG.length})`,
  );
});

afterEach(() => vi.useRealTimers());

describe("an active person stays signed in past the first week", () => {
  for (const path of ["/api/events", "/api/me", "/api/people/p1/photo"]) {
    it(`${path} sends a session renewed after a day back to the browser, once, for another seven days`, async () => {
      const pair = await signedIn();
      daysLater(2);
      const res = await call(path, pair);
      expect(res.status).toBe(200);
      const renewed = sessionCookies(res);
      expect(renewed).toHaveLength(1);
      expect(renewed[0]).toContain(pair);
      expect(renewed[0]).toMatch(new RegExp(`Max-Age=${WEEK_SECONDS}`, "i"));
    });
  }

  it("sends no cookie for a session less than a day old", async () => {
    const pair = await signedIn();
    expect(sessionCookies(await call("/api/events", pair))).toEqual([]);
  });

  it("a browser whose first call after a day fetches a photo is still signed in on the eighth day", async () => {
    const pair = await signedIn();
    const signedInAt = Date.now();
    daysLater(2);
    const renewed = sessionCookies(await call("/api/people/p1/photo", pair));
    expect(sessionCookies(await call("/api/events", pair))).toEqual([]);
    const keptUntil = renewed.length ? Date.now() + WEEK_SECONDS * 1000 : signedInAt + WEEK_SECONDS * 1000;
    daysLater(6);
    expect(Date.now() < keptUntil && (await call("/api/events", pair)).status === 200).toBe(true);
  });
});
