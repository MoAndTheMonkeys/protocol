import { AsyncLocalStorage } from "node:async_hooks";
import { env, waitUntil } from "cloudflare:workers";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { generateRandomString } from "better-auth/crypto";
import { organization, twoFactor } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "@protocol/db";
import { platformRoleOf, type PlatformUser } from "@protocol/domain";
import { ac, roles } from "./roles-ac.ts";
import type { Env } from "./env.ts";
import { brandOfUser, confirmLetter, mailReady, resetLetter, sendMail } from "./mail.ts";
import { clearFailures, passwordThrottle } from "./passwordThrottle.ts";
import { isTransientDbError } from "./transient.ts";

const e = env as unknown as Env;
const db = drizzle(e.DB, { schema });

const trusted = [e.BETTER_AUTH_URL, ...(e.TRUSTED_ORIGINS ?? "").split(",")].map((s) => s?.trim()).filter(Boolean) as string[];

const google =
  e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET
    ? { google: { clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET, prompt: "select_account" as const } }
    : {};

const TWO_FACTOR_COOKIE = "two_factor";
const CHALLENGE_SECONDS = 600;
const secondStepEverywhere = {
  id: "protocol-second-step",
  hooks: {
    before: [
      {
        matcher: (ctx) => ctx.path === "/sign-in/social",
        handler: createAuthMiddleware(async (ctx) => {
          if ((ctx.body as { idToken?: unknown } | undefined)?.idToken)
            throw new APIError("BAD_REQUEST", { message: "Sign in by redirect", code: "ID_TOKEN_SIGN_IN_OFF" });
        }),
      },
    ],
    after: [
      {
        matcher: (ctx) => ctx.path === "/callback/:id",
        handler: createAuthMiddleware(async (ctx) => {
          const data = ctx.context.newSession;
          if (!data?.user || !(data.user as { twoFactorEnabled?: boolean }).twoFactorEnabled) return;
          const tf = await ctx.context.adapter.findOne<{ verified?: boolean | null }>({
            model: "twoFactor",
            where: [{ field: "userId", value: data.user.id }],
          });
          if (!tf || tf.verified === false) return;
          deleteSessionCookie(ctx, true);
          await ctx.context.internalAdapter.deleteSession(data.session.token);
          ctx.context.setNewSession(null);
          const identifier = `2fa-${generateRandomString(20)}`;
          const expiresAt = new Date(Date.now() + CHALLENGE_SECONDS * 1000);
          await ctx.context.internalAdapter.createVerificationValue({ value: data.user.id, identifier, expiresAt });
          await ctx.context.internalAdapter.createVerificationValue({ value: "0", identifier: `2fa-attempts-${identifier}`, expiresAt });
          const cookie = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE, { maxAge: CHALLENGE_SECONDS });
          await ctx.setSignedCookie(cookie.name, identifier, ctx.context.secret, cookie.attributes);
          throw ctx.redirect(new URL("/two-factor", ctx.context.baseURL).toString());
        }),
      },
      {
        matcher: (ctx) => ctx.path === "/two-factor/verify-totp",
        handler: createAuthMiddleware(async (ctx) => {
          const fresh = ctx.context.newSession;
          if (!fresh?.user || !(fresh.user as { twoFactorEnabled?: boolean }).twoFactorEnabled) return;
          const before = await ctx.getSignedCookie(ctx.context.authCookies.sessionToken.name, ctx.context.secret);
          if (!before || before === fresh.session.token) return;
          const all = await ctx.context.internalAdapter.listSessions(fresh.user.id);
          await Promise.all(
            all.filter((x) => x.token !== fresh.session.token).map((x) => ctx.context.internalAdapter.deleteSession(x.token)),
          );
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;

const safeLogText = (m: string) => (/params|query|select |insert |update |delete |@/i.test(m) || m.length > 120 ? "(withheld)" : m);

export const addressesAreConfirmed = mailReady(e);

async function sendSetPasswordLink(email: string): Promise<void> {
  await auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });
}

async function hasAccessToLose(user: PlatformUser): Promise<boolean> {
  if (platformRoleOf(user, { owners: e.PLATFORM_OWNERS, support: e.SUPPORT_STAFF })) return true;
  const [joined] = await db.select({ id: schema.member.id }).from(schema.member).where(eq(schema.member.userId, user.id)).limit(1);
  return Boolean(joined);
}

async function confirmByReset(user: PlatformUser): Promise<void> {
  const keepsSecondStep = await hasAccessToLose(user);
  if (!keepsSecondStep) await db.delete(schema.twoFactor).where(eq(schema.twoFactor.userId, user.id));
  await db
    .update(schema.user)
    .set({ emailVerified: true, ...(keepsSecondStep ? {} : { twoFactorEnabled: false }) })
    .where(eq(schema.user.id, user.id));
}

export const authRequest = new AsyncLocalStorage<{ transient: boolean }>();

export const auth = betterAuth({
  appName: "Protocol",
  logger: {
    log: (level, message, ...args) =>
      console[level === "debug" || level === "info" ? "log" : level](
        "auth",
        safeLogText(message),
        ...args.map((a) => (a instanceof Error ? a.name : typeof a)),
      ),
  },
  onAPIError: {
    onError: (err) => {
      const box = authRequest.getStore();
      if (box && isTransientDbError(err)) box.transient = true;
      console.error("auth", "error", err instanceof Error ? err.name : typeof err, (err as { status?: unknown })?.status ?? "");
    },
  },
  secret: e.BETTER_AUTH_SECRET,
  baseURL: e.BETTER_AUTH_URL,
  trustedOrigins: trusted,
  database: drizzleAdapter(db, { provider: "sqlite", schema }),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: addressesAreConfirmed,
    minPasswordLength: 10,
    maxPasswordLength: 128,
    async sendResetPassword({ user, url }) {
      const brand = await brandOfUser(db, user.id);
      await sendMail(e, brand, user.email, resetLetter(brand, url));
    },
    resetPasswordTokenExpiresIn: 60 * 60,
    revokeSessionsOnPasswordReset: true,
    async onPasswordReset({ user }) {
      await clearFailures(db, user.email);
      if (!user.emailVerified) await confirmByReset(user);
    },
    onExistingUserSignUp: ({ user }) => sendSetPasswordLink(user.email),
  },
  emailVerification: {
    sendOnSignUp: addressesAreConfirmed,
    expiresIn: 24 * 60 * 60,
    async sendVerificationEmail({ user, url }) {
      const brand = await brandOfUser(db, user.id);
      await sendMail(e, brand, user.email, confirmLetter(brand, url));
    },
  },
  socialProviders: google,
  session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
  advanced: {
    ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    database: { joins: true },
    backgroundTasks: { handler: waitUntil },
  },
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 120,
    customRules: {
      "/sign-in/email": { window: 60, max: 10 },
      "/sign-up/email": { window: 60, max: 5 },
      "/two-factor/verify-totp": { window: 60, max: 5 },
      "/two-factor/verify-backup-code": { window: 60, max: 5 },
      "/two-factor/enable": { window: 60, max: 5 },
      "/revoke-sessions": { window: 60, max: 5 },
      "/request-password-reset": { window: 60, max: 3 },
      "/send-verification-email": { window: 60, max: 3 },
      "/reset-password": { window: 60, max: 5 },
    },
  },
  plugins: [
    organization({
      ac,
      roles,
      creatorRole: "admin",
      allowUserToCreateOrganization: false,
      invitationExpiresIn: 60 * 60 * 24 * 7,
      cancelPendingInvitationsOnReInvite: true,
      requireEmailVerificationOnInvitation: addressesAreConfirmed,
    }),
    twoFactor({
      issuer: "Protocol",
      allowPasswordless: true,
      accountLockout: { enabled: true, maxFailedAttempts: 10, durationSeconds: 15 * 60 },
    }),
    secondStepEverywhere,
    passwordThrottle(db),
  ],
});

export const googleEnabled = Boolean(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET);
