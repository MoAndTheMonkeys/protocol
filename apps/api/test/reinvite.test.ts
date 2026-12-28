import { env as workerEnv } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";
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
const PASSWORD = "check-password-0003";
const INVITEE = "invitee@check.example";

async function call(path: string, cookie: string, method = "GET", body?: unknown) {
  const res = await worker.fetch(
    new Request(ORIGIN + path, {
      method,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { BETTER_AUTH_URL: ORIGIN, DB: store.binding } as Env,
    { waitUntil: () => undefined } as unknown as ExecutionContext,
  );
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null, res };
}

async function signedIn(email: string) {
  const r = await call("/api/auth/sign-in/email", "", "POST", { email, password: PASSWORD });
  expect(r.status).toBe(200);
  return r.res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

let admin = "";
beforeAll(async () => {
  const made = await auth.api.signUpEmail({ body: { email: "admin@check.example", password: PASSWORD, name: "مشرف (تجريبي)" } });
  await auth.api.signUpEmail({ body: { email: INVITEE, password: PASSWORD, name: "مدعو (تجريبي)" } });
  store.raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'جهة تجريبية', 'check-org', 0)`);
  store.raw.exec(`INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('m1', 'o1', '${made.user.id}', 'admin', 0)`);
  store.raw.exec(
    `INSERT INTO event (id, org_id, name_ar, starts_on, venue, created_at, updated_at) VALUES ('e1', 'o1', 'حفل تجريبي', '2027-06-01', 'قاعة', 0, 0)`,
  );
  admin = await signedIn("admin@check.example");
  store.raw.exec(`UPDATE user SET two_factor_enabled = 1 WHERE id = '${made.user.id}'`);
});

describe("inviting a person again with another role", () => {
  it("the person joins with the role and events of the latest invitation, and the earlier link no longer works", async () => {
    const first = await call("/api/invitations", admin, "POST", { email: INVITEE, role: "admin" });
    expect(first.status).toBe(201);
    const again = await call("/api/invitations", admin, "POST", { email: INVITEE, role: "coordinator", events: ["e1"] });
    expect(again.status).toBe(201);

    const invitee = await signedIn(INVITEE);
    expect((await call(`/api/invitations/${String(first.body?.id)}/accept`, invitee, "POST")).status).toBe(400);
    expect((await call(`/api/invitations/${String(again.body?.id)}/accept`, invitee, "POST")).status).toBe(200);
    const joined = store.raw.prepare(`SELECT role FROM member WHERE user_id = (SELECT id FROM user WHERE email = '${INVITEE}')`).get();
    expect(joined).toEqual({ role: "coordinator" });
    const me = await call("/api/me", invitee);
    expect(me.body).toMatchObject({ role: "coordinator", narrowed: true });
  });
});
