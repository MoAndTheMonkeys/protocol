import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { and, eq, isNull } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "@protocol/db";
import {
  canBeNarrowed,
  canPlatform,
  canWithin,
  eventScopeOf,
  isReadOnlyEvent,
  isRole,
  needsSecondFactor,
  platformNeedsSecondFactor,
  platformRoleOf,
  reachOf,
  reaches,
  type Access,
  type Action,
  type EventScope,
  type PlatformAction,
  type PlatformRole,
  type Role,
} from "@protocol/domain";
import { auth } from "./auth.ts";
import type { Env } from "./env.ts";
import { sha256Hex } from "./secrets.ts";

export type DB = DrizzleD1Database<typeof schema>;
export type SessionUser = { id: string; name: string; email: string };

export type AppEnv = {
  Bindings: Env;
  Variables: {
    db: DB;
    user: SessionUser;
    orgId: string;
    role: Role;
    scope: EventScope;
    platform: PlatformRole;
    sessionCookies: string[];
  };
};

export async function sessionOf(c: Context<AppEnv>) {
  const { headers, response } = await auth.api.getSession({ headers: c.req.raw.headers, returnHeaders: true });
  c.set("sessionCookies", headers.getSetCookie());
  return response;
}

export const withDb = createMiddleware<AppEnv>(async (c, next) => {
  c.set("db", drizzle(c.env.DB, { schema }));
  await next();
});

export const requireMember = createMiddleware<AppEnv>(async (c, next) => {
  const session = await sessionOf(c);
  if (!session) return c.json({ error: "not_signed_in" }, 401);
  const [rows, limits] = await c.var.db.batch([
    c.var.db.select().from(schema.member).where(eq(schema.member.userId, session.user.id)),
    narrowingOf(c.var.db, session.user.id),
  ]);
  const active = (session.session as { activeOrganizationId?: string | null }).activeOrganizationId;
  const m = rows.find((r) => r.organizationId === active) ?? rows[0];
  if (!m || !isRole(m.role)) return c.json({ error: "no_organisation" }, 403);
  if (needsSecondFactor(m.role) && !(session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled) {
    return c.json({ error: "two_factor_required" }, 403);
  }
  c.set("user", { id: session.user.id, name: session.user.name, email: session.user.email });
  c.set("orgId", m.organizationId);
  c.set("role", m.role);
  c.set("scope", scopeIn(m.organizationId, m.role, limits));
  await next();
});

export function narrowingOf(db: DB, userId: string) {
  return db
    .select({ orgId: schema.memberEventLimit.orgId, eventId: schema.memberEvent.eventId })
    .from(schema.memberEventLimit)
    .leftJoin(
      schema.memberEvent,
      and(eq(schema.memberEvent.orgId, schema.memberEventLimit.orgId), eq(schema.memberEvent.userId, schema.memberEventLimit.userId)),
    )
    .where(eq(schema.memberEventLimit.userId, userId));
}

export function scopeIn(orgId: string, role: Role, limits: Awaited<ReturnType<typeof narrowingOf>>): EventScope {
  const mine = limits.filter((r) => r.orgId === orgId);
  if (!canBeNarrowed(role) || !mine.length) return eventScopeOf(role, null);
  return eventScopeOf(role, { narrowed: true, eventIds: mine.map((r) => r.eventId).filter((x): x is string => Boolean(x)) });
}

export async function accessOf(orgId: string, role: Role, scope: EventScope, liveEventIds: readonly string[]): Promise<Access> {
  return { orgId, role, reach: await sha256Hex(`reach:${reachOf(orgId, role, scope, liveEventIds)}`) };
}

export const allow = (action: Action) =>
  createMiddleware<AppEnv>(async (c, next) => {
    if (!canWithin(c.var.role, c.var.scope, action)) return c.json({ error: "forbidden", needs: action }, 403);
    await next();
  });

export const allowAny = (...actions: Action[]) =>
  createMiddleware<AppEnv>(async (c, next) => {
    if (!actions.some((a) => canWithin(c.var.role, c.var.scope, a))) return c.json({ error: "forbidden", needs: actions[0] }, 403);
    await next();
  });

export const inReach = (v: { scope: EventScope }, eventId: string | null | undefined) => reaches(v.scope, eventId);

export const eventInReach = (param: string) =>
  createMiddleware<AppEnv>(async (c, next) => {
    if (!reaches(c.var.scope, c.req.param(param))) return c.json({ error: "not_found" }, 404);
    await next();
  });

export const eventStatusOf = (db: DB, orgId: string, eventId: string) =>
  db
    .select({ status: schema.event.status })
    .from(schema.event)
    .where(and(eq(schema.event.id, eventId), eq(schema.event.orgId, orgId), isNull(schema.event.deletedAt)));

export type EventWriteRefusal = { error: "not_found" | "event_closed"; status: 404 | 409 };

export function writeRefusalOf(ev: { status: string } | undefined): EventWriteRefusal | null {
  if (!ev) return { error: "not_found", status: 404 };
  if (isReadOnlyEvent(ev.status)) return { error: "event_closed", status: 409 };
  return null;
}

export async function eventWriteRefusal(db: DB, orgId: string, eventId: string) {
  const [ev] = await eventStatusOf(db, orgId, eventId);
  return writeRefusalOf(ev);
}

const STATEMENTS_PER_D1_BATCH = 100;

export async function runBatch(db: DB, items: BatchItem<"sqlite">[]): Promise<void> {
  if (!items.length) return;
  for (let i = 0; i < items.length; i += STATEMENTS_PER_D1_BATCH) {
    const chunk = items.slice(i, i + STATEMENTS_PER_D1_BATCH);
    await db.batch(chunk as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  }
}

type SessionLike = { user: { id: string; email: string; emailVerified?: boolean | null } } | null;

export function platformOf(env: Env, session: SessionLike): PlatformRole | null {
  if (!session) return null;
  return platformRoleOf(
    { id: session.user.id, email: session.user.email, emailVerified: session.user.emailVerified ?? false },
    { owners: env.PLATFORM_OWNERS, support: env.SUPPORT_STAFF },
  );
}

export const requirePlatform = (action: PlatformAction) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const session = await sessionOf(c);
    if (!session) return c.json({ error: "not_signed_in" }, 401);
    const platform = platformOf(c.env, session);
    if (!canPlatform(platform, action)) return c.json({ error: "forbidden", needs: action }, 403);
    if (platformNeedsSecondFactor(platform) && !(session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled) {
      return c.json({ error: "two_factor_required" }, 403);
    }
    c.set("user", { id: session.user.id, name: session.user.name, email: session.user.email });
    c.set("platform", platform!);
    await next();
  });

export const allowPlatform = (action: PlatformAction) =>
  createMiddleware<AppEnv>(async (c, next) => {
    if (!canPlatform(c.var.platform, action)) return c.json({ error: "forbidden", needs: action }, 403);
    await next();
  });
