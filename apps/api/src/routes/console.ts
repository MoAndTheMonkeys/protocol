import { Hono } from "hono";
import { and, count, desc, eq, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  cleanOrgInput,
  cleanSupportMessage,
  DEFAULT_BRANDING,
  emailKey,
  firstName,
  orgHealth,
  orgSlug,
  platformGrantsOf,
  previewOf,
} from "@protocol/domain";
import { allowPlatform, requirePlatform, runBatch, type AppEnv } from "../context.ts";
import { newId } from "../ids.ts";
import { invitationLetter, sendMail } from "../mail.ts";
import { sampleProjectStatements } from "../sample.ts";
import {
  latestMessages,
  messageColumns,
  neverEarlierThan,
  screenshotResponse,
  supportTeamNames,
  timeTheScreenReached,
  toMessageOut,
} from "../support-data.ts";
import { mountConsoleWhatsapp } from "./consoleWhatsapp.ts";
import { jsonBody } from "./routeHelpers.ts";

export const consoleRoutes = new Hono<AppEnv>();

consoleRoutes.use("*", requirePlatform("console.open"));

const INVITE_DAYS = 7;
const DAY_MS = 86_400_000;

const firstAdminInvitation = (id: string, organizationId: string, email: string, inviterId: string, now: number) => ({
  id,
  organizationId,
  email,
  role: "admin",
  status: "pending",
  expiresAt: new Date(now + INVITE_DAYS * DAY_MS),
  createdAt: new Date(now),
  inviterId,
});

consoleRoutes.get("/me", async (c) => {
  return c.json({
    platform: c.var.platform,
    grants: platformGrantsOf(c.var.platform),
    user: { id: c.var.user.id, name: c.var.user.name, firstName: firstName(c.var.user.name) },
    team: await supportTeamNames(c.var.db, c.env),
    supportInbox: Boolean(c.env.SUPPORT_INBOX),
  });
});

consoleRoutes.get("/orgs", allowPlatform("org.list"), async (c) => {
  const now = Date.now();
  const o = s.organization.id;
  const rows = await c.var.db
    .select({
      id: s.organization.id,
      name: s.organization.name,
      slug: s.organization.slug,
      createdAt: s.organization.createdAt,
      nameAr: s.branding.nameAr,
      nameEn: s.branding.nameEn,
      members: sql<number>`(select count(*) from member m where m.organization_id = ${o})`,
      pendingInvites: sql<number>`(select count(*) from invitation i where i.organization_id = ${o} and i.status = 'pending' and i.expires_at > ${now})`,
      events: sql<number>`(select count(*) from event e where e.org_id = ${o} and e.deleted_at is null and e.is_sample = 0)`,
      sampleEvents: sql<number>`(select count(*) from event e where e.org_id = ${o} and e.deleted_at is null and e.is_sample = 1)`,
      lastActivityAt: sql<number | null>`nullif(max(
        coalesce((select max(a.at) from activity a where a.org_id = ${o}), 0),
        coalesce((select max(e.updated_at) from event e where e.org_id = ${o}), 0),
        coalesce((select max(ss.updated_at) from session ss join member m on m.user_id = ss.user_id where m.organization_id = ${o}), 0)
      ), 0)`,
    })
    .from(s.organization)
    .leftJoin(s.branding, eq(s.branding.orgId, s.organization.id))
    .orderBy(desc(s.organization.createdAt));
  const orgs = rows.map((r) => {
    const counts = {
      members: Number(r.members),
      pendingInvites: Number(r.pendingInvites),
      lastActivityAt: r.lastActivityAt === null ? null : Number(r.lastActivityAt),
    };
    return {
      id: r.id,
      nameAr: r.nameAr ?? r.name,
      nameEn: r.nameEn ?? null,
      slug: r.slug,
      createdAt: r.createdAt.getTime(),
      ...counts,
      events: Number(r.events),
      sampleEvents: Number(r.sampleEvents),
      health: orgHealth(counts, now),
    };
  });
  return c.json({ orgs });
});

consoleRoutes.post("/orgs", allowPlatform("org.create"), async (c) => {
  const input = cleanOrgInput(await c.req.json().catch(() => null));
  if (!input.ok) return c.json({ error: input.error }, 400);
  const { db, user } = c.var;
  if (input.adminEmail === user.email.toLowerCase()) return c.json({ error: "own_email" }, 400);
  const now = Date.now();
  const orgId = newId();
  const invitationId = newId();
  const sample = sampleProjectStatements(db, orgId, now);
  await runBatch(db, [
    db.insert(s.organization).values({
      id: orgId,
      name: input.nameAr,
      slug: orgSlug(input.nameEn, orgId.replace(/-/g, "").slice(0, 8)),
      createdAt: new Date(now),
    }),
    db.insert(s.branding).values({
      orgId,
      nameAr: input.nameAr,
      nameEn: input.nameEn,
      logo: null,
      primary: DEFAULT_BRANDING.primary,
      secondary: DEFAULT_BRANDING.secondary,
      assistantEnabled: false,
      updatedAt: now,
    }),
    ...sample.items,
    db.insert(s.invitation).values(firstAdminInvitation(invitationId, orgId, input.adminEmail, user.id, now)),
  ]);
  const link = `${new URL(c.req.url).origin}/invite/${invitationId}`;
  const brand = { name: input.nameAr, primary: DEFAULT_BRANDING.primary };
  const mailed = await sendMail(c.env, brand, input.adminEmail, invitationLetter(brand, user.name, "admin", link));
  return c.json({ id: orgId, sampleEventId: sample.eventId, inviteLink: link, mailed }, 201);
});

consoleRoutes.post("/orgs/:id/invitations", allowPlatform("org.create"), async (c) => {
  const { db, user } = c.var;
  const body = await jsonBody(c);
  const email = emailKey(String(body.adminEmail ?? ""));
  if (!email) return c.json({ error: "email_invalid" }, 400);
  if (email === user.email.toLowerCase()) return c.json({ error: "own_email" }, 400);
  const [org] = await db
    .select({ id: s.organization.id, name: s.organization.name, nameAr: s.branding.nameAr })
    .from(s.organization)
    .leftJoin(s.branding, eq(s.branding.orgId, s.organization.id))
    .where(eq(s.organization.id, c.req.param("id")));
  if (!org) return c.json({ error: "not_found" }, 404);
  const [m] = await db.select({ n: count() }).from(s.member).where(eq(s.member.organizationId, org.id));
  if ((m?.n ?? 0) > 0) return c.json({ error: "has_members" }, 409);
  const now = Date.now();
  const id = newId();
  await db.insert(s.invitation).values(firstAdminInvitation(id, org.id, email, user.id, now));
  const link = `${new URL(c.req.url).origin}/invite/${id}`;
  const brand = { name: org.nameAr ?? org.name, primary: DEFAULT_BRANDING.primary };
  const mailed = await sendMail(c.env, brand, email, invitationLetter(brand, user.name, "admin", link));
  return c.json({ inviteLink: link, mailed }, 201);
});

consoleRoutes.get("/support/threads", allowPlatform("support.inbox"), async (c) => {
  const t = s.supportThread;
  const rows = await c.var.db
    .select({
      id: t.id,
      orgId: t.orgId,
      orgName: sql<string>`coalesce(${s.branding.nameAr}, ${s.organization.name})`,
      userName: s.user.name,
      lastFrom: t.lastFrom,
      updatedAt: t.updatedAt,
      staffReadAt: t.staffReadAt,
      last: sql<string | null>`(select m.body from support_message m where m.thread_id = ${t.id} order by m.created_at desc limit 1)`,
      unread: sql<number>`(select count(*) from support_message m where m.thread_id = ${t.id} and m.sender = 'user' and m.created_at > coalesce(${t.staffReadAt}, 0))`,
    })
    .from(t)
    .innerJoin(s.organization, eq(s.organization.id, t.orgId))
    .leftJoin(s.branding, eq(s.branding.orgId, t.orgId))
    .innerJoin(s.user, eq(s.user.id, t.userId))
    .orderBy(desc(t.updatedAt))
    .limit(200);
  return c.json({
    threads: rows.map((r) => ({
      id: r.id,
      orgId: r.orgId,
      orgName: r.orgName,
      userName: r.userName,
      lastFrom: r.lastFrom,
      updatedAt: r.updatedAt,
      preview: previewOf(r.last ?? ""),
      unread: Number(r.unread),
    })),
  });
});

consoleRoutes.get("/support/unread", allowPlatform("support.inbox"), async (c) => {
  const [r] = await c.var.db
    .select({ n: count() })
    .from(s.supportThread)
    .where(and(eq(s.supportThread.lastFrom, "user"), sql`${s.supportThread.updatedAt} > coalesce(${s.supportThread.staffReadAt}, 0)`));
  return c.json({ unread: r?.n ?? 0 });
});

async function threadById(c: { var: AppEnv["Variables"] }, id: string) {
  const [t] = await c.var.db
    .select({
      id: s.supportThread.id,
      orgId: s.supportThread.orgId,
      userId: s.supportThread.userId,
      userReadAt: s.supportThread.userReadAt,
      orgName: sql<string>`coalesce(${s.branding.nameAr}, ${s.organization.name})`,
      userName: s.user.name,
      role: sql<
        string | null
      >`(select m.role from member m where m.organization_id = ${s.supportThread.orgId} and m.user_id = ${s.supportThread.userId} limit 1)`,
    })
    .from(s.supportThread)
    .innerJoin(s.organization, eq(s.organization.id, s.supportThread.orgId))
    .leftJoin(s.branding, eq(s.branding.orgId, s.supportThread.orgId))
    .innerJoin(s.user, eq(s.user.id, s.supportThread.userId))
    .where(eq(s.supportThread.id, id));
  return t ?? null;
}

consoleRoutes.get("/support/threads/:id", allowPlatform("support.inbox"), async (c) => {
  const t = await threadById(c, c.req.param("id"));
  if (!t) return c.json({ error: "not_found" }, 404);
  const shown = await latestMessages(c.var.db, eq(s.supportMessage.threadId, t.id));
  return c.json({
    thread: { id: t.id, orgId: t.orgId, orgName: t.orgName, userName: t.userName, role: t.role, userReadAt: t.userReadAt },
    ...shown,
  });
});

consoleRoutes.post("/support/threads/:id/read", allowPlatform("support.inbox"), async (c) => {
  const reached = timeTheScreenReached(await c.req.json().catch(() => null));
  if (reached === null) return c.json({ error: "up_to_required" }, 400);
  await c.var.db
    .update(s.supportThread)
    .set({ staffReadAt: neverEarlierThan(s.supportThread.staffReadAt, reached) })
    .where(eq(s.supportThread.id, c.req.param("id")));
  return c.json({ ok: true });
});

consoleRoutes.post("/support/threads/:id/messages", allowPlatform("support.reply"), async (c) => {
  const raw = (await c.req.json().catch(() => null)) as { body?: unknown } | null;
  const res = cleanSupportMessage({ body: raw?.body });
  if (!res.ok) return c.json({ error: res.error }, 400);
  const t = await threadById(c, c.req.param("id"));
  if (!t) return c.json({ error: "not_found" }, 404);
  const { db, user } = c.var;
  const now = Date.now();
  const id = newId();
  await db.batch([
    db.insert(s.supportMessage).values({
      id,
      threadId: t.id,
      orgId: t.orgId,
      sender: "staff",
      authorId: user.id,
      authorName: firstName(user.name) || null,
      body: res.value.body,
      createdAt: now,
    }),
    db.update(s.supportThread).set({ lastFrom: "staff", updatedAt: now, staffReadAt: now }).where(eq(s.supportThread.id, t.id)),
  ]);
  const [row] = await db.select(messageColumns).from(s.supportMessage).where(eq(s.supportMessage.id, id));
  return c.json({ message: toMessageOut(row!) }, 201);
});

consoleRoutes.get("/support/messages/:id/screenshot", allowPlatform("support.inbox"), async (c) => {
  const [row] = await c.var.db
    .select({ screenshot: s.supportMessage.screenshot })
    .from(s.supportMessage)
    .where(eq(s.supportMessage.id, c.req.param("id")));
  return screenshotResponse(row?.screenshot) ?? c.json({ error: "not_found" }, 404);
});

mountConsoleWhatsapp(consoleRoutes);
