import { env as workerEnv } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.ts";
import { fakeFetch, json } from "./fakeFetch.ts";
import { migratedDb } from "./standInD1.ts";

vi.mock("@sentry/cloudflare", () => ({
  withSentry: (_options: unknown, handler: unknown) => handler,
  captureMessage: vi.fn(),
  captureException: vi.fn(),
}));

const env = workerEnv as unknown as Record<string, unknown>;
const store = migratedDb();
Object.assign(env, { DB: store.binding, RESEND_API_KEY: "unit-test-only", MAIL_FROM: "no-reply@check.example" });
const { default: worker } = await import("../src/index.ts");

const ORIGIN = String(env.BETTER_AUTH_URL);
const STRANGERS_PASSWORD = "strangers-password-01";
const OWNERS_PASSWORD = "owners-password-0001";
const outbox = fakeFetch(() => json(200, { id: "mail_1" }));
vi.stubGlobal("fetch", outbox.f);

let address = 0;
let owner = "";
let email = "";
beforeEach(() => {
  address++;
  owner = `198.51.100.${address}`;
  email = `owner${address}@gmail.com`;
  outbox.calls.length = 0;
});

async function call(path: string, method = "GET", body?: unknown, cookie = "") {
  const res = await worker.fetch(
    new Request(path.startsWith("http") ? path : ORIGIN + path, {
      method,
      redirect: "manual",
      headers: { origin: ORIGIN, "content-type": "application/json", "cf-connecting-ip": owner, cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { BETTER_AUTH_URL: ORIGIN, DB: store.binding } as Env,
    { waitUntil: () => undefined } as unknown as ExecutionContext,
  );
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null, res };
}

const signUp = (password: string) => call("/api/auth/sign-up/email", "POST", { email, password, name: "ضيف (تجريبي)", callbackURL: "/" });
const signIn = (password: string) => call("/api/auth/sign-in/email", "POST", { email, password });
const cookiesOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

async function letterLink(kind: "verify-email" | "reset-password"): Promise<string> {
  return vi.waitFor(() => {
    const text = outbox.calls.map((c) => (c.body as { to: string[]; text: string }).text).find((x) => x.includes(kind));
    const link = text?.match(/https?:\/\/\S+/)?.[0];
    if (!link) throw new Error(`no ${kind} letter yet`);
    return link;
  });
}

const twoFactorRows = () =>
  Number(
    (
      store.raw.prepare(`SELECT count(*) AS n FROM two_factor WHERE user_id = (SELECT id FROM user WHERE email = '${email}')`).get() as {
        n: number;
      }
    ).n,
  );

describe("an account opens only for the person who reads its mailbox", () => {
  it("signing up starts no session, and the password works only after the emailed link", async () => {
    const made = await signUp(OWNERS_PASSWORD);
    expect(made).toMatchObject({ status: 200, body: { token: null } });
    expect(cookiesOf(made.res)).not.toContain("session_token");
    expect(await signIn(OWNERS_PASSWORD)).toMatchObject({ status: 403, body: { code: "EMAIL_NOT_VERIFIED" } });

    const opened = await call(await letterLink("verify-email"));
    expect(opened.status).toBe(302);
    expect(cookiesOf(opened.res)).not.toContain("session_token");
    expect((await signIn(OWNERS_PASSWORD)).status).toBe(200);
  });

  it("an address a stranger took first goes to its owner, without the stranger's password or authenticator", async () => {
    await signUp(STRANGERS_PASSWORD);
    store.raw.exec(
      `INSERT INTO two_factor (id, secret, backup_codes, user_id) SELECT 'tf${address}', 'strangers', '[]', id FROM user WHERE email = '${email}'`,
    );
    store.raw.exec(`UPDATE user SET two_factor_enabled = 1 WHERE email = '${email}'`);

    expect((await signUp(OWNERS_PASSWORD)).status).toBe(200);
    const token = new URL(await letterLink("reset-password")).pathname.split("/").at(-1);
    expect((await call("/api/auth/reset-password", "POST", { token, newPassword: OWNERS_PASSWORD })).status).toBe(200);

    expect(twoFactorRows()).toBe(0);
    expect((await signIn(STRANGERS_PASSWORD)).status).toBe(401);
    const mine = await signIn(OWNERS_PASSWORD);
    expect(mine.status).toBe(200);
    expect(cookiesOf(mine.res)).toContain("session_token");
  });

  const guarded: [string, (userId: string) => void][] = [
    [
      "a member",
      (id) =>
        store.raw.exec(
          `INSERT INTO organization (id, name, slug, created_at) VALUES ('o${address}', 'جهة', 'org-${address}', 0);
           INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('m${address}', 'o${address}', '${id}', 'admin', 0)`,
        ),
    ],
    ["a platform owner", (id) => Object.assign(env, { PLATFORM_OWNERS: id })],
    ["support staff", (id) => Object.assign(env, { SUPPORT_STAFF: id })],
  ];
  for (const [who, give] of guarded) {
    it(`${who} who resets a password still needs the authenticator to sign in`, async () => {
      await signUp(OWNERS_PASSWORD);
      const { id } = store.raw.prepare(`SELECT id FROM user WHERE email = '${email}'`).get() as { id: string };
      give(id);
      store.raw.exec(`INSERT INTO two_factor (id, secret, backup_codes, user_id) VALUES ('tf${address}', 'own', '[]', '${id}')`);
      store.raw.exec(`UPDATE user SET two_factor_enabled = 1 WHERE id = '${id}'`);
      await call("/api/auth/request-password-reset", "POST", { email, redirectTo: "/reset-password" });
      const token = new URL(await letterLink("reset-password")).pathname.split("/").at(-1);
      expect((await call("/api/auth/reset-password", "POST", { token, newPassword: OWNERS_PASSWORD })).status).toBe(200);
      expect(twoFactorRows()).toBe(1);
      const back = await signIn(OWNERS_PASSWORD);
      expect(back.body).toMatchObject({ twoFactorRedirect: true });
    });
  }

  it("signing up says the same for a new address and a taken one", async () => {
    const first = await signUp(OWNERS_PASSWORD);
    const second = await signUp(OWNERS_PASSWORD);
    expect(second.status).toBe(first.status);
    expect(Object.keys(second.body ?? {})).toEqual(Object.keys(first.body ?? {}));
  });

  it("an invitation link joins nobody until the invited address is confirmed", async () => {
    await signUp(OWNERS_PASSWORD);
    await call(await letterLink("verify-email"));
    const session = cookiesOf((await signIn(OWNERS_PASSWORD)).res);
    store.raw.exec(`UPDATE user SET email_verified = 0 WHERE email = '${email}'`);
    const { id } = store.raw.prepare(`SELECT id FROM user WHERE email = '${email}'`).get() as { id: string };
    store.raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('oi', 'جهة', 'org-inv', 0)`);
    store.raw.exec(
      `INSERT INTO invitation (id, organization_id, email, role, status, expires_at, created_at, inviter_id) VALUES ('inv1', 'oi', '${email}', 'coordinator', 'pending', ${Date.now() + 3_600_000}, 0, '${id}')`,
    );
    const refused = await call("/api/invitations/inv1/accept", "POST", undefined, session);
    expect(refused).toMatchObject({
      status: 400,
      body: { error: "EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION" },
    });
    store.raw.exec(`UPDATE user SET email_verified = 1 WHERE email = '${email}'`);
    expect((await call("/api/invitations/inv1/accept", "POST", undefined, session)).status).toBe(200);
  });
});
