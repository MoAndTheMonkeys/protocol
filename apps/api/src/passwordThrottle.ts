import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import { and, eq, lt, sql } from "drizzle-orm";
import { KNOWN_DEVICE_DAYS, STOP_AFTER_FAILURES, passwordGate, waitMinutes } from "@protocol/domain";
import * as s from "@protocol/db";
import type { DB } from "./context.ts";
import { sha256Hex } from "./secrets.ts";

const SIGN_IN = "/sign-in/email";
const KNOWN_DEVICE_COOKIE = "known_device";
const WRONG_PASSWORD = "INVALID_EMAIL_OR_PASSWORD";
const CLAIM_ATTEMPTS = 3;
const CONTENDED_RETRY_MS = 5_000;
const FAILURE_ROW_KEPT_MS = 90 * 24 * 60 * 60 * 1000;

async function accountKey(email: string): Promise<string> {
  return (await sha256Hex(`password-throttle:${email.trim().toLowerCase()}`)).slice(0, 40);
}

type Claim = { ok: true } | { ok: false; error: APIError };

function refused(gate: Exclude<ReturnType<typeof passwordGate>, { allow: true }>): APIError {
  if (gate.reason === "reset_needed") {
    return new APIError("TOO_MANY_REQUESTS", {
      code: "PASSWORD_RESET_NEEDED",
      message: `Password sign-in is stopped for this account after ${STOP_AFTER_FAILURES} wrong passwords in a row; set a new one with "forgot password".`,
    });
  }
  const seconds = Math.ceil(gate.retryAfterMs / 1000);
  return new APIError(
    "TOO_MANY_REQUESTS",
    {
      code: "SIGN_IN_SLOWED",
      message: "Too many wrong passwords for this account; try again later.",
      retryAfterSeconds: seconds,
      retryAfterMinutes: waitMinutes(gate.retryAfterMs),
    },
    { "Retry-After": String(seconds) },
  );
}

async function claimTry(db: DB, key: string, knownDevice: boolean, now = Date.now()): Promise<Claim> {
  for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
    const [row] = await db.select().from(s.signInFailure).where(eq(s.signInFailure.key, key));
    const gate = passwordGate(row ? { failures: row.failures, lastAt: row.lastAt } : null, now, knownDevice);
    if (!gate.allow) return { ok: false, error: refused(gate) };
    const claimed = row
      ? await db
          .update(s.signInFailure)
          .set({ failures: row.failures + 1, lastAt: now })
          .where(and(eq(s.signInFailure.key, key), eq(s.signInFailure.failures, row.failures), eq(s.signInFailure.lastAt, row.lastAt)))
          .returning({ key: s.signInFailure.key })
      : await db
          .insert(s.signInFailure)
          .values({ key, failures: 1, lastAt: now })
          .onConflictDoNothing()
          .returning({ key: s.signInFailure.key });
    if (claimed.length) return { ok: true };
  }
  return { ok: false, error: refused({ allow: false, reason: "slowed", retryAfterMs: CONTENDED_RETRY_MS }) };
}

export async function clearFailures(db: DB, email: string): Promise<void> {
  await db.delete(s.signInFailure).where(eq(s.signInFailure.key, await accountKey(email)));
}

async function giveBack(db: DB, key: string): Promise<void> {
  await db
    .update(s.signInFailure)
    .set({ failures: sql`max(${s.signInFailure.failures} - 1, 0)` })
    .where(eq(s.signInFailure.key, key));
}

export async function clearOldFailures(db: DB, now = Date.now()): Promise<void> {
  await db
    .delete(s.signInFailure)
    .where(and(lt(s.signInFailure.lastAt, now - FAILURE_ROW_KEPT_MS), lt(s.signInFailure.failures, STOP_AFTER_FAILURES)));
}

function emailOf(body: unknown): string | null {
  const email = (body as { email?: unknown } | undefined)?.email;
  return typeof email === "string" && email.trim() ? email : null;
}

export function passwordThrottle(db: DB) {
  return {
    id: "protocol-password-throttle",
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === SIGN_IN,
          handler: createAuthMiddleware(async (ctx) => {
            const email = emailOf(ctx.body);
            if (!email) return;
            const key = await accountKey(email);
            const cookie = ctx.context.createAuthCookie(KNOWN_DEVICE_COOKIE);
            const known = (await ctx.getSignedCookie(cookie.name, ctx.context.secret)) === key;
            const claim = await claimTry(db, key, known);
            if (!claim.ok) throw claim.error;
          }),
        },
      ],
      after: [
        {
          matcher: (ctx) => ctx.path === SIGN_IN,
          handler: createAuthMiddleware(async (ctx) => {
            const email = emailOf(ctx.body);
            if (!email) return;
            const returned = ctx.context.returned;
            if (isAPIError(returned)) {
              const code = (returned.body as { code?: string } | undefined)?.code;
              if (code === "SIGN_IN_SLOWED" || code === "PASSWORD_RESET_NEEDED" || code === WRONG_PASSWORD) return;
              await giveBack(db, await accountKey(email));
              return;
            }
            if (returned instanceof Response && !returned.ok) return;
            const key = await accountKey(email);
            await db.delete(s.signInFailure).where(eq(s.signInFailure.key, key));
            const cookie = ctx.context.createAuthCookie(KNOWN_DEVICE_COOKIE, { maxAge: KNOWN_DEVICE_DAYS * 24 * 60 * 60 });
            await ctx.setSignedCookie(cookie.name, key, ctx.context.secret, cookie.attributes);
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
