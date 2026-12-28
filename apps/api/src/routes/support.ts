import { Hono } from "hono";
import { waitUntil } from "cloudflare:workers";
import { and, count, eq, gt } from "drizzle-orm";
import * as s from "@protocol/db";
import { canReceiveMail, cleanSupportMessage, shouldAlertSupport } from "@protocol/domain";
import { allow, type AppEnv } from "../context.ts";
import { newId } from "../ids.ts";
import { brandOfOrg, PROTOCOL_BRAND, sendMail, supportAlertLetter } from "../mail.ts";
import {
  latestMessages,
  messageColumns,
  neverEarlierThan,
  screenshotResponse,
  supportTeamNames,
  timeTheScreenReached,
  toMessageOut,
} from "../support-data.ts";

export const support = new Hono<AppEnv>();

const BURST_MESSAGES = 20;
const BURST_WINDOW_MS = 5 * 60_000;

async function threadOf(c: { var: AppEnv["Variables"] }) {
  const [t] = await c.var.db
    .select()
    .from(s.supportThread)
    .where(and(eq(s.supportThread.orgId, c.var.orgId), eq(s.supportThread.userId, c.var.user.id)));
  return t ?? null;
}

type Thread = NonNullable<Awaited<ReturnType<typeof threadOf>>>;

async function unreadReplies(db: AppEnv["Variables"]["db"], t: Thread): Promise<number> {
  if (t.lastFrom !== "staff") return 0;
  const [r] = await db
    .select({ n: count() })
    .from(s.supportMessage)
    .where(
      and(eq(s.supportMessage.threadId, t.id), eq(s.supportMessage.sender, "staff"), gt(s.supportMessage.createdAt, t.userReadAt ?? 0)),
    );
  return r?.n ?? 0;
}

support.get("/", allow("support.chat"), async (c) => {
  const t = await threadOf(c);
  const team = await supportTeamNames(c.var.db, c.env);
  if (!t) return c.json({ messages: [], earlier: false, team, staffReadAt: null, unread: 0 });
  const [shown, unread] = await Promise.all([
    latestMessages(c.var.db, and(eq(s.supportMessage.threadId, t.id), eq(s.supportMessage.orgId, c.var.orgId))),
    unreadReplies(c.var.db, t),
  ]);
  return c.json({ ...shown, team, staffReadAt: t.staffReadAt, unread });
});

support.get("/unread", allow("support.chat"), async (c) => {
  const t = await threadOf(c);
  return c.json({ unread: t ? await unreadReplies(c.var.db, t) : 0 });
});

support.post("/read", allow("support.chat"), async (c) => {
  const reached = timeTheScreenReached(await c.req.json().catch(() => null));
  if (reached === null) return c.json({ error: "up_to_required" }, 400);
  const t = await threadOf(c);
  if (t)
    await c.var.db
      .update(s.supportThread)
      .set({ userReadAt: neverEarlierThan(s.supportThread.userReadAt, reached) })
      .where(eq(s.supportThread.id, t.id));
  return c.json({ ok: true });
});

support.post("/messages", allow("support.chat"), async (c) => {
  const { db, orgId, user } = c.var;
  const res = cleanSupportMessage(await c.req.json().catch(() => null));
  if (!res.ok) return c.json({ error: res.error }, 400);
  const m = res.value;
  const now = Date.now();
  let t = await threadOf(c);
  if (t) {
    const [recent] = await db
      .select({ n: count() })
      .from(s.supportMessage)
      .where(
        and(
          eq(s.supportMessage.threadId, t.id),
          eq(s.supportMessage.sender, "user"),
          gt(s.supportMessage.createdAt, now - BURST_WINDOW_MS),
        ),
      );
    if ((recent?.n ?? 0) >= BURST_MESSAGES) return c.json({ error: "too_many" }, 429);
  } else {
    const id = newId();
    await db
      .insert(s.supportThread)
      .values({ id, orgId, userId: user.id, lastFrom: "user", createdAt: now, updatedAt: now })
      .onConflictDoNothing();
    t = await threadOf(c);
    if (!t) return c.json({ error: "server_error" }, 500);
  }
  const previousUserAt = t.lastUserAt;
  const id = newId();
  await db.batch([
    db.insert(s.supportMessage).values({
      id,
      threadId: t.id,
      orgId,
      sender: "user",
      authorId: user.id,
      authorName: user.name,
      body: m.body,
      topic: m.topic,
      page: m.page,
      appVersion: m.appVersion,
      screenshot: m.screenshot,
      createdAt: now,
    }),
    db
      .update(s.supportThread)
      .set({ lastFrom: "user", lastUserAt: now, updatedAt: now, userReadAt: now })
      .where(eq(s.supportThread.id, t.id)),
  ]);

  const inbox = c.env.SUPPORT_INBOX?.trim();
  if (inbox && canReceiveMail(inbox) && shouldAlertSupport(previousUserAt, now)) {
    const link = `${new URL(c.req.url).origin}/console/support/${t.id}`;
    const threadId = t.id;
    waitUntil(
      (async () => {
        const brand = await brandOfOrg(db, orgId);
        const result = await sendMail(c.env, PROTOCOL_BRAND, inbox, supportAlertLetter(brand.name, m.page, now, link));
        console.log("support", "alert", result, threadId.slice(0, 8));
      })(),
    );
  }

  const [row] = await db.select(messageColumns).from(s.supportMessage).where(eq(s.supportMessage.id, id));
  return c.json({ message: toMessageOut(row!) }, 201);
});

support.get("/messages/:id/screenshot", allow("support.chat"), async (c) => {
  const t = await threadOf(c);
  if (!t) return c.json({ error: "not_found" }, 404);
  const [row] = await c.var.db
    .select({ screenshot: s.supportMessage.screenshot })
    .from(s.supportMessage)
    .where(and(eq(s.supportMessage.id, c.req.param("id")), eq(s.supportMessage.threadId, t.id), eq(s.supportMessage.orgId, c.var.orgId)));
  return screenshotResponse(row?.screenshot) ?? c.json({ error: "not_found" }, 404);
});
