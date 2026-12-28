import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { canBeNarrowed, cleanEventLimit, emailKey, isRole, type Role } from "@protocol/domain";
import { auth } from "../auth.ts";
import { allow, runBatch, type AppEnv, type DB } from "../context.ts";
import { clearLimitItems, invitationLimitsOf, limitsOf, liveEventIds, saveInvitationLimit, saveLimit } from "../eventAccess.ts";
import { brandOfOrg, invitationLetter, sendMail } from "../mail.ts";
import { jsonBody } from "./routeHelpers.ts";

export const members = new Hono<AppEnv>();

const authErrorAnswer = (e: unknown) => {
  const betterAuthBody = (e as { body?: { message?: string; code?: string } } | null)?.body;
  return { error: betterAuthBody?.code ?? "auth_error", message: betterAuthBody?.message ?? null };
};

members.get("/members", allow("member.manage"), async (c) => {
  const { db, orgId } = c.var;
  const [rows, invites, limits, inviteLimits] = await Promise.all([
    db
      .select({
        id: s.member.id,
        role: s.member.role,
        userId: s.user.id,
        name: s.user.name,
        email: s.user.email,
        createdAt: s.member.createdAt,
      })
      .from(s.member)
      .innerJoin(s.user, eq(s.user.id, s.member.userId))
      .where(eq(s.member.organizationId, orgId)),
    db
      .select({
        id: s.invitation.id,
        email: s.invitation.email,
        role: s.invitation.role,
        status: s.invitation.status,
        expiresAt: s.invitation.expiresAt,
      })
      .from(s.invitation)
      .where(and(eq(s.invitation.organizationId, orgId), eq(s.invitation.status, "pending"))),
    limitsOf(db, orgId),
    invitationLimitsOf(db, orgId),
  ]);
  const eventsOf = (role: string | null, ids: string[] | undefined) => (isRole(role) && canBeNarrowed(role) && ids ? ids : "all");
  return c.json({
    members: rows.map((m) => ({ ...m, events: eventsOf(m.role, limits.get(m.userId)) })),
    invitations: invites.map((i) => ({ ...i, events: eventsOf(i.role, inviteLimits.get(i.id)) })),
  });
});

async function limitFrom(db: DB, orgId: string, value: unknown, role: Role) {
  const res = cleanEventLimit(value, role);
  if (!res.ok || res.limit.all) return res;
  const live = await liveEventIds(db, orgId, res.limit.eventIds);
  if (res.limit.eventIds.some((id) => !live.has(id))) return { ok: false as const, error: "event_invalid" as const };
  return res;
}

members.post("/invitations", allow("member.manage"), async (c) => {
  const body = await jsonBody(c);
  const email = emailKey(String(body.email ?? ""));
  if (!email) return c.json({ error: "email_invalid" }, 400);
  if (!isRole(body.role)) return c.json({ error: "role_invalid" }, 400);
  const limit = await limitFrom(c.var.db, c.var.orgId, body.events, body.role);
  if (!limit.ok) return c.json({ error: limit.error }, 400);
  try {
    const inv = await auth.api.createInvitation({
      headers: c.req.raw.headers,
      body: { email, role: body.role, organizationId: c.var.orgId },
    });
    try {
      await saveInvitationLimit(c.var.db, c.var.orgId, inv.id, limit.limit);
    } catch (e) {
      await auth.api.cancelInvitation({ headers: c.req.raw.headers, body: { invitationId: inv.id } }).catch(() => null);
      throw e;
    }
    const link = `${new URL(c.req.url).origin}/invite/${inv.id}`;
    const brand = await brandOfOrg(c.var.db, c.var.orgId);
    const mailed = await sendMail(c.env, brand, email, invitationLetter(brand, c.var.user.name, body.role, link));
    return c.json({ id: inv.id, link, mailed }, 201);
  } catch (e) {
    return c.json(authErrorAnswer(e), 400);
  }
});

members.delete("/invitations/:id", allow("member.manage"), async (c) => {
  const [inv] = await c.var.db
    .select({ id: s.invitation.id })
    .from(s.invitation)
    .where(and(eq(s.invitation.id, c.req.param("id")), eq(s.invitation.organizationId, c.var.orgId)));
  if (!inv) return c.json({ error: "not_found" }, 404);
  try {
    await auth.api.cancelInvitation({ headers: c.req.raw.headers, body: { invitationId: c.req.param("id") } });
    return c.json({ ok: true });
  } catch (e) {
    return c.json(authErrorAnswer(e), 400);
  }
});

members.patch("/members/:id", allow("member.manage"), async (c) => {
  const body = await jsonBody(c);
  if (!isRole(body.role)) return c.json({ error: "role_invalid" }, 400);
  const { db, orgId, user } = c.var;
  const [m] = await db
    .select()
    .from(s.member)
    .where(and(eq(s.member.id, c.req.param("id")), eq(s.member.organizationId, orgId)));
  if (!m) return c.json({ error: "not_found" }, 404);
  if (m.userId === user.id) return c.json({ error: "cannot_change_own_role" }, 400);
  try {
    await auth.api.updateMemberRole({ headers: c.req.raw.headers, body: { memberId: m.id, role: body.role, organizationId: orgId } });
  } catch (e) {
    return c.json(authErrorAnswer(e), 400);
  }
  if (!canBeNarrowed(body.role)) await runBatch(db, clearLimitItems(db, orgId, m.userId));
  return c.json({ ok: true });
});

members.put("/members/:id/events", allow("member.manage"), async (c) => {
  const { db, orgId, user } = c.var;
  const body = await jsonBody(c);
  const [m] = await db
    .select()
    .from(s.member)
    .where(and(eq(s.member.id, c.req.param("id")), eq(s.member.organizationId, orgId)));
  if (!m || !isRole(m.role)) return c.json({ error: "not_found" }, 404);
  if (body.events === undefined) return c.json({ error: "events_invalid" }, 400);
  const limit = await limitFrom(db, orgId, body.events, m.role);
  if (!limit.ok) return c.json({ error: limit.error }, 400);
  const events = await saveLimit(db, orgId, m.userId, limit.limit, user.name);
  return c.json({ events });
});

members.delete("/members/:id", allow("member.manage"), async (c) => {
  const { db, orgId, user } = c.var;
  const [m] = await db
    .select()
    .from(s.member)
    .where(and(eq(s.member.id, c.req.param("id")), eq(s.member.organizationId, orgId)));
  if (!m) return c.json({ error: "not_found" }, 404);
  if (m.userId === user.id) return c.json({ error: "cannot_remove_self" }, 400);
  try {
    await auth.api.removeMember({ headers: c.req.raw.headers, body: { memberIdOrEmail: m.id, organizationId: orgId } });
  } catch (e) {
    return c.json(authErrorAnswer(e), 400);
  }
  await runBatch(db, clearLimitItems(db, orgId, m.userId)).catch(() => console.error("narrowing not cleared", "member_remove"));
  return c.json({ ok: true });
});
