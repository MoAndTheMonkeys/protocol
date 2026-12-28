import { Hono } from "hono";
import * as Sentry from "@sentry/cloudflare";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as s from "@protocol/db";
import {
  DEFAULT_BRANDING,
  grantsWithin,
  isRole,
  needsSecondFactor,
  platformNeedsSecondFactor,
  withinReach,
  type Branding,
} from "@protocol/domain";
import { addressesAreConfirmed, auth, authRequest, googleEnabled } from "./auth.ts";
import { hit, networkOf } from "./ratelimit.ts";
import { accessOf, narrowingOf, platformOf, scopeIn, requireMember, sessionOf, withDb, type AppEnv } from "./context.ts";
import { applyInvitationLimit } from "./eventAccess.ts";
import { mountMemberRoutes } from "./memberRoutes.ts";
import { fakeModelAllowed } from "./smartImport.ts";
import { consoleRoutes } from "./routes/console.ts";
import { toSettings } from "./library.ts";
import { publicRoutes } from "./routes/public.ts";
import { platformHookRoutes } from "./routes/platformHook.ts";
import { handleScheduled } from "./invitations/sends.ts";
import { reportDbBusy, reportScheduledDbBusy, sentryOptions } from "./monitoring.ts";
import { isTransientDbError, RETRY_AFTER_S } from "./transient.ts";
import { refuseUnexpectedEncoding } from "./inflate.ts";
import type { Env, SendJob } from "./env.ts";
import { handleQueue } from "./invitations/deliver.ts";

const app = new Hono<AppEnv>();

const MONITORING_REPORTS_PER_MINUTE = 30;
const MAX_MONITORING_ENVELOPE_LENGTH = 256_000;

function editResponseHeaders(c: { res: Response }, edit: (headers: Headers) => void): void {
  try {
    edit(c.res.headers);
  } catch {
    c.res = new Response(c.res.body, c.res);
    edit(c.res.headers);
  }
}

function setResponseHeader(c: { res: Response }, name: string, value: string): void {
  editResponseHeaders(c, (h) => h.set(name, value));
}

app.use("*", async (c, next) => {
  await next();
  if (c.env.ENVIRONMENT === "staging") setResponseHeader(c, "X-Robots-Tag", "noindex, nofollow");
});
const answerHeaders = secureHeaders({
  crossOriginResourcePolicy: "same-origin",
  strictTransportSecurity: "max-age=31536000; includeSubDomains",
  xFrameOptions: "DENY",
});
app.use("/api/*", answerHeaders);
app.use("/robots.txt", answerHeaders);

app.get("/robots.txt", async (c) =>
  c.env.ENVIRONMENT === "staging" ? c.text(["User-agent: *", "Disallow: /", ""].join("\n")) : await c.env.ASSETS.fetch(c.req.raw),
);

app.use("/api/*", async (c, next) => {
  const started = Date.now();
  await next();
  setResponseHeader(c, "Cache-Control", "no-store");
  setResponseHeader(c, "Server-Timing", `worker;dur=${Date.now() - started}`);
  const cookies = c.var.sessionCookies ?? [];
  if (cookies.length) editResponseHeaders(c, (h) => cookies.forEach((cookie) => h.append("set-cookie", cookie)));
});

const ORIGIN_FREE = [/^\/api\/auth\//, /^\/api\/hooks\/whatsapp\/[^/]+\/[^/]+$/, /^\/api\/answer\/[^/]+\/stop$/];
app.use("/api/*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD" && !ORIGIN_FREE.some((re) => re.test(c.req.path))) {
    const origin = c.req.header("origin");
    const allowed = [c.env.BETTER_AUTH_URL, ...(c.env.TRUSTED_ORIGINS ?? "").split(",")].map((x) => x?.trim()).filter(Boolean);
    if (!origin || !allowed.includes(origin)) return c.json({ error: "bad_origin" }, 403);
  }
  await next();
});

app.use("/api/*", refuseUnexpectedEncoding);

app.all("/api/auth/organization/*", (c) => c.json({ error: "not_found" }, 404));

app.on(["GET", "POST"], "/api/auth/*", async (c) => {
  const box = { transient: false };
  const res = await authRequest.run(box, () => auth.handler(c.req.raw));
  if (res.status >= 500 && box.transient) {
    const ref = crypto.randomUUID().slice(0, 8);
    console.error("busy", ref, c.req.method, c.req.routePath);
    reportDbBusy(c.req.routePath, ref);
    c.header("Retry-After", String(RETRY_AFTER_S));
    return c.json({ error: "busy", ref }, 503);
  }
  return res;
});

app.post("/api/monitoring", async (c) => {
  const dsn = c.env.SENTRY_WEB_DSN;
  if (!dsn) return c.body(null, 204);
  const db = drizzle(c.env.DB, { schema: s });
  if (!(await hit(db, `monitoring:${networkOf(c.req.header("cf-connecting-ip"))}`, MONITORING_REPORTS_PER_MINUTE, 60_000)))
    return c.body(null, 429);
  const envelope = await c.req.text();
  if (envelope.length > MAX_MONITORING_ENVELOPE_LENGTH) return c.body(null, 413);
  let header: { dsn?: unknown };
  try {
    header = JSON.parse(envelope.slice(0, envelope.indexOf("\n") >>> 0));
  } catch {
    return c.body(null, 400);
  }
  if (header.dsn !== dsn) return c.body(null, 400);
  const u = new URL(dsn);
  const res = await fetch(`https://${u.host}/api${u.pathname}/envelope/`, {
    method: "POST",
    headers: { "content-type": "application/x-sentry-envelope" },
    body: envelope,
  }).catch(() => null);
  return c.body(null, res?.ok ? 204 : 502);
});

app.get("/api/check/server-error", (c) => {
  if (c.env.ENVIRONMENT !== "staging") return c.json({ error: "not_found" }, 404);
  throw new Error('check "فحص الخطأ 0525234567" check@example.com');
});

app.use("/api/*", withDb);

app.get("/api/config", (c) =>
  c.json({
    googleEnabled,
    assistantConfigured: Boolean(c.env.ANTHROPIC_API_KEY),
    importAiConfigured: Boolean(c.env.ANTHROPIC_API_KEY) || fakeModelAllowed(c.env),
    sentryDsn: c.env.SENTRY_WEB_DSN ?? null,
    environment: c.env.ENVIRONMENT ?? "production",
  }),
);

function toBranding(b: typeof s.branding.$inferSelect | undefined): Branding & { assistantEnabled: boolean; importAiEnabled: boolean } {
  if (!b) return { ...DEFAULT_BRANDING, assistantEnabled: false, importAiEnabled: false };
  return {
    nameAr: b.nameAr,
    nameEn: b.nameEn,
    logo: b.logo,
    primary: b.primary,
    secondary: b.secondary,
    assistantEnabled: b.assistantEnabled,
    importAiEnabled: b.importAiEnabled,
  };
}

app.get("/api/me", async (c) => {
  const session = await sessionOf(c);
  if (!session) return c.json({ user: null }, 200);
  const { db } = c.var;
  const userId = session.user.id;
  const theirOrgs = db.select({ orgId: s.member.organizationId }).from(s.member).where(eq(s.member.userId, userId));
  const [rows, limits, brandings, settings, liveEvents] = await db.batch([
    db
      .select({ orgId: s.member.organizationId, role: s.member.role, orgName: s.organization.name })
      .from(s.member)
      .innerJoin(s.organization, eq(s.organization.id, s.member.organizationId))
      .where(eq(s.member.userId, userId)),
    narrowingOf(db, userId),
    db.select().from(s.branding).where(inArray(s.branding.orgId, theirOrgs)),
    db.select().from(s.orgSettings).where(inArray(s.orgSettings.orgId, theirOrgs)),
    db
      .select({ id: s.event.id, orgId: s.event.orgId, isSample: s.event.isSample })
      .from(s.event)
      .where(and(inArray(s.event.orgId, theirOrgs), isNull(s.event.deletedAt))),
  ]);
  const active = (session.session as { activeOrganizationId?: string | null }).activeOrganizationId;
  const m = rows.find((r) => r.orgId === active) ?? rows[0];
  const user = {
    id: session.user.id,
    name: session.user.name,
    email: session.user.email,
    twoFactorEnabled: Boolean((session.user as { twoFactorEnabled?: boolean }).twoFactorEnabled),
  };
  const platform = platformOf(c.env, session);
  const platformSecondFactorRequired = platformNeedsSecondFactor(platform) && !user.twoFactorEnabled;
  if (!m || !isRole(m.role))
    return c.json({
      user,
      platform,
      platformSecondFactorRequired,
      org: null,
      role: null,
      grants: [],
      branding: DEFAULT_BRANDING,
      secondFactorRequired: false,
    });
  const secondFactorRequired = needsSecondFactor(m.role) && !user.twoFactorEnabled;
  const scope = scopeIn(m.orgId, m.role, limits);
  const live = liveEvents.filter((e) => e.orgId === m.orgId);
  return c.json({
    user,
    platform,
    platformSecondFactorRequired,
    org: { id: m.orgId, name: m.orgName },
    role: m.role,
    grants: secondFactorRequired ? [] : grantsWithin(m.role, scope),
    branding: toBranding(brandings.find((b) => b.orgId === m.orgId)),
    secondFactorRequired,
    settings: toSettings(settings.find((x) => x.orgId === m.orgId)),
    eventCount: withinReach(scope, live).filter((e) => !e.isSample).length,
    narrowed: !scope.all,
    access: await accessOf(
      m.orgId,
      m.role,
      scope,
      live.map((e) => e.id),
    ),
  });
});

app.get("/api/invitations/:id", async (c) => {
  const session = await sessionOf(c);
  const [inv] = await c.var.db
    .select({
      id: s.invitation.id,
      email: s.invitation.email,
      role: s.invitation.role,
      status: s.invitation.status,
      expiresAt: s.invitation.expiresAt,
      orgName: s.organization.name,
      orgId: s.organization.id,
    })
    .from(s.invitation)
    .innerJoin(s.organization, eq(s.organization.id, s.invitation.organizationId))
    .where(eq(s.invitation.id, c.req.param("id")));
  if (!inv) return c.json({ error: "not_found" }, 404);
  const [stored] = await c.var.db.select().from(s.branding).where(eq(s.branding.orgId, inv.orgId));
  const b = toBranding(stored);
  return c.json({
    orgName: b.nameAr || inv.orgName,
    branding: b,
    role: inv.role,
    status: inv.status,
    expired: inv.expiresAt.getTime() < Date.now(),
    signedIn: Boolean(session),
    emailMatches: session ? session.user.email.toLowerCase() === inv.email.toLowerCase() : null,
    emailHint: inv.email.replace(/^(.).*(@.*)$/, "$1***$2"),
  });
});

app.post("/api/invitations/:id/accept", async (c) => {
  const session = await sessionOf(c);
  if (session && (session.user.emailVerified || !addressesAreConfirmed))
    await applyInvitationLimit(c.var.db, c.req.param("id"), session.user);
  try {
    const res = await auth.api.acceptInvitation({ headers: c.req.raw.headers, body: { invitationId: c.req.param("id") } });
    return c.json({ ok: true, orgId: res?.member?.organizationId ?? null });
  } catch (e) {
    const err = e as { body?: { message?: string; code?: string } };
    return c.json({ error: err?.body?.code ?? "accept_failed", message: err?.body?.message ?? null }, 400);
  }
});

app.route("/api/console", consoleRoutes);

app.route("/api", platformHookRoutes);
app.route("/api", publicRoutes);

const member = new Hono<AppEnv>();
member.use("*", requireMember);
mountMemberRoutes(member);

app.route("/api", member);

app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse();
  const ref = crypto.randomUUID().slice(0, 8);
  if (isTransientDbError(err)) {
    console.error("busy", ref, c.req.method, c.req.routePath);
    reportDbBusy(c.req.routePath, ref);
    c.header("Retry-After", String(RETRY_AFTER_S));
    return c.json({ error: "busy", ref }, 503);
  }
  console.error("unhandled", ref, c.req.method, c.req.routePath, err?.name ?? "Error");
  Sentry.captureException(err, { tags: { ref, route: c.req.routePath } });
  return c.json({ error: "server_error", ref }, 500);
});

app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default Sentry.withSentry((env: Env) => sentryOptions(env), {
  fetch: app.fetch,
  queue: (batch, env) => handleQueue(batch, env),
  scheduled: (controller, env, ctx) =>
    ctx.waitUntil(
      handleScheduled(env, controller.scheduledTime).catch((error: unknown) => {
        if (!reportScheduledDbBusy(error, "scheduled")) throw error;
      }),
    ),
} satisfies ExportedHandler<Env, SendJob>);
