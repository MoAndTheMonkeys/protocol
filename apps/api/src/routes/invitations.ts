import { Hono } from "hono";
import { and, desc, eq, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  answersOpen,
  checkPlatformTemplate,
  checkRunAt,
  checkTemplate,
  consentWording,
  isChannel,
  limitRoom,
  waNumber,
  type MessageKind,
  type TemplateInfo,
} from "@protocol/domain";
import { allow, inReach, type AppEnv } from "../context.ts";
import { newId } from "../ids.ts";
import { writableEvent, requireWritable, landOnEvent } from "../eventWrites.ts";
import { eventInOrg } from "../library.ts";
import { connectionOf, fakeAllowed, senderFor, whatsappOf, type Connection } from "../channels/index.ts";
import { platformConfig, platformHeld, platformOrgOf } from "../channels/platform.ts";
import { platformUsed } from "../invitations/platform.ts";
import { MAX_GUESTS, sendLater, sendNow, sendsOf, type SendSpec } from "../invitations/sends.ts";
import { brandOfOrg } from "../mail.ts";
import { randomToken, seal, sha256Hex } from "../secrets.ts";
import { messagesOf } from "../invitations/messagesRead.ts";
import { stopLinks } from "../invitations/oldLinks.ts";
import { jsonBody, versionIn } from "./routeHelpers.ts";

export const invitations = new Hono<AppEnv>();

function summary(c: Connection | null) {
  if (!c) return null;
  return {
    provider: c.provider,
    mode: c.mode,
    displayNumber: c.displayNumber,
    senderName: c.senderName,
    webhookSet: Boolean(c.webhookSetAt),
    connectedAt: c.updatedAt,
  };
}

invitations.get("/channels", allow("invite.send"), async (c) => {
  const { db, orgId } = c.var;
  const [wa, mail, org] = await Promise.all([
    connectionOf(db, orgId, "whatsapp"),
    connectionOf(db, orgId, "email"),
    platformOrgOf(db, orgId),
  ]);
  const cfg = platformConfig(c.env);
  const platform = org.enabled
    ? {
        configured: cfg.ok,
        held: cfg.ok ? await platformHeld(db) : false,
        displayNumber: waNumber(c.env.WHATSAPP_PLATFORM_DISPLAY_NUMBER ?? "") ?? null,
        dailyLimit: org.dailyLimit,
        monthlyLimit: org.monthlyLimit,
        used: await platformUsed(db, orgId),
      }
    : null;
  const whatsappSender = wa ? "own" : platform?.configured ? "platform" : null;
  return c.json({ whatsapp: summary(wa), email: summary(mail), queueReady: Boolean(c.env.SEND_QUEUE), whatsappSender, platform });
});

invitations.put("/channels/whatsapp", allow("channel.manage"), async (c) => {
  const { db, orgId, user } = c.var;
  const body = await jsonBody(c);
  const provider = body.provider === "fake" ? "fake" : body.provider === "360dialog" ? "360dialog" : null;
  if (!provider) return c.json({ error: "provider_invalid" }, 400);
  if (provider === "fake" && !fakeAllowed(c.env)) return c.json({ error: "provider_invalid" }, 400);
  const mode = body.mode === "sandbox" ? "sandbox" : "production";
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (provider === "360dialog" && (apiKey.length < 10 || apiKey.length > 512)) return c.json({ error: "api_key_invalid" }, 400);
  const displayNumber = body.displayNumber ? waNumber(String(body.displayNumber)) : null;
  if (body.displayNumber && !displayNumber) return c.json({ error: "display_number_invalid" }, 400);
  if (provider === "360dialog" && !c.env.CHANNEL_KEYS_SECRET) return c.json({ error: "channel_secret_missing" }, 503);

  const hookSecret = randomToken(32);
  const t = Date.now();
  const values = {
    provider,
    mode,
    apiKeyEnc: provider === "360dialog" ? await seal(c.env.CHANNEL_KEYS_SECRET!, apiKey, orgId) : null,
    displayNumber,
    hookSecretHash: await sha256Hex(hookSecret),
    webhookSetAt: null,
    connectedBy: user.id,
    updatedAt: t,
  };
  await db
    .insert(s.channelConnection)
    .values({ id: newId(), orgId, channel: "whatsapp", ...values, createdAt: t })
    .onConflictDoUpdate({ target: [s.channelConnection.orgId, s.channelConnection.channel], set: values });
  const conn = await connectionOf(db, orgId, "whatsapp");
  const wa = await whatsappOf(c.env, db, conn);
  if (!wa.ok) return c.json({ whatsapp: summary(conn), webhook: "failed", code: wa.code });
  const url = `${c.env.BETTER_AUTH_URL.replace(/\/$/, "")}/api/hooks/whatsapp/${encodeURIComponent(orgId)}/${hookSecret}`;
  const set = await wa.channel.setWebhook(url);
  if (set.ok) {
    await db
      .update(s.channelConnection)
      .set({ webhookSetAt: Date.now() })
      .where(and(eq(s.channelConnection.orgId, orgId), eq(s.channelConnection.channel, "whatsapp")));
  }
  return c.json({
    whatsapp: summary(await connectionOf(db, orgId, "whatsapp")),
    webhook: set.ok ? "set" : "failed",
    code: set.ok ? null : set.code,
  });
});

invitations.delete("/channels/whatsapp", allow("channel.manage"), async (c) => {
  const { db, orgId } = c.var;
  await db.delete(s.channelConnection).where(and(eq(s.channelConnection.orgId, orgId), eq(s.channelConnection.channel, "whatsapp")));
  return c.json({ ok: true });
});

invitations.put("/channels/email", allow("channel.manage"), async (c) => {
  const { db, orgId, user } = c.var;
  const body = await jsonBody(c);
  const provider = body.provider === "fake" ? "fake" : "resend";
  if (provider === "fake" && !fakeAllowed(c.env)) return c.json({ error: "provider_invalid" }, 400);
  const senderName =
    typeof body.senderName === "string"
      ? body.senderName
          .replace(/["\\\r\n<>]/g, "")
          .trim()
          .slice(0, 80) || null
      : null;
  const t = Date.now();
  const values = { provider, senderName, connectedBy: user.id, updatedAt: t };
  await db
    .insert(s.channelConnection)
    .values({ id: newId(), orgId, channel: "email", ...values, createdAt: t })
    .onConflictDoUpdate({ target: [s.channelConnection.orgId, s.channelConnection.channel], set: values });
  return c.json({ email: summary(await connectionOf(db, orgId, "email")) });
});

const PROTOCOL_TEMPLATE_PREFIX = "protocol_";

async function templatesOf(c: { env: AppEnv["Bindings"]; var: AppEnv["Variables"] }) {
  const wa = await senderFor(c.env, c.var.db, c.var.orgId);
  if (!wa.ok) return { ok: false as const, code: wa.code };
  const list = await wa.channel.listTemplates();
  if (!list.ok) return list;
  return {
    ok: true as const,
    sender: wa.sender,
    templates: wa.sender === "own" ? list.templates : list.templates.filter((t) => t.name.startsWith(PROTOCOL_TEMPLATE_PREFIX)),
  };
}

invitations.get("/channels/whatsapp/templates", allow("invite.send"), async (c) => {
  const r = await templatesOf(c);
  if (!r.ok) return c.json({ error: r.code }, r.code === "channel_not_connected" || r.code.startsWith("platform_") ? 409 : 502);
  return c.json({
    sender: r.sender,
    templates: r.templates.map((t) => {
      const check = r.sender === "platform" ? checkPlatformTemplate(t) : checkTemplate(t);
      return {
        name: t.name,
        language: t.language,
        status: t.status,
        category: t.category,
        body: t.body,
        buttons: t.buttons,
        namedParams: t.namedParams,
        usable: check.ok,
        problem: check.ok ? null : check.error,
      };
    }),
  });
});

invitations.get("/events/:eventId/consent", allow("invite.send"), async (c) => {
  const { db, orgId } = c.var;
  const ev = await eventInOrg(db, orgId, c.req.param("eventId"));
  if (!ev) return c.json({ error: "not_found" }, 404);
  const [row] = await db
    .select()
    .from(s.consent)
    .where(and(eq(s.consent.orgId, orgId), eq(s.consent.eventId, ev.id)))
    .orderBy(desc(s.consent.at))
    .limit(1);
  const brand = await brandOfOrg(db, orgId);
  return c.json({
    organisationName: brand.name,
    wording: consentWording(brand.name),
    consent: row ? { userName: row.userName, at: row.at, wording: row.wording } : null,
  });
});

invitations.post("/events/:eventId/consent", allow("invite.send"), writableEvent, async (c) => {
  const { db, orgId, user, eventId, land } = c.var;
  const body = await jsonBody(c);
  if (body.accepted !== true) return c.json({ error: "consent_not_ticked" }, 400);
  const brand = await brandOfOrg(db, orgId);
  const row = { id: newId(), orgId, eventId, userId: user.id, userName: user.name, wording: consentWording(brand.name), at: Date.now() };
  await land([db.insert(s.consent).values(row)]);
  return c.json({ consent: { userName: row.userName, at: row.at, wording: row.wording } }, 201);
});

type SendBody = { channel?: unknown; guestIds?: unknown; template?: { name?: unknown; language?: unknown }; runAt?: unknown };

async function prepareSend(c: { env: AppEnv["Bindings"]; var: AppEnv["Variables"] }, eventId: string, body: SendBody | null) {
  const { db, orgId } = c.var;
  const ev = await eventInOrg(db, orgId, eventId);
  if (!ev) return { error: "not_found", status: 404 as const };
  if (!answersOpen(ev.status)) return { error: "event_closed", status: 409 as const };
  if (!c.env.SEND_QUEUE) return { error: "queue_not_configured", status: 503 as const };
  const channel = body?.channel;
  if (!isChannel(channel)) return { error: "channel_invalid", status: 400 as const };
  const [ok] = await db
    .select({ id: s.consent.id })
    .from(s.consent)
    .where(and(eq(s.consent.orgId, orgId), eq(s.consent.eventId, ev.id)))
    .limit(1);
  if (!ok) return { error: "consent_required", status: 409 as const };
  const conn = await connectionOf(db, orgId, channel);
  let template: TemplateInfo | null = null;
  let provider = conn?.provider ?? "resend";
  let platform: { dailyLimit: number; monthlyLimit: number } | null = null;
  if (channel === "whatsapp") {
    const wa = await senderFor(c.env, db, orgId, conn);
    if (!wa.ok) return { error: wa.code, status: 409 as const };
    provider = wa.channel.provider;
    platform = wa.sender === "platform" ? wa.platform : null;
    const name = typeof body?.template?.name === "string" ? body.template.name : "";
    const language = typeof body?.template?.language === "string" ? body.template.language : "";
    if (!name) return { error: "template_required", status: 400 as const };
    const list = await wa.channel.listTemplates();
    if (!list.ok) return { error: "provider_unavailable", status: 502 as const };
    template = list.templates.find((t) => t.name === name && (!language || t.language === language)) ?? null;
    if (!template) return { error: "template_not_found", status: 400 as const };
    const check = platform ? checkPlatformTemplate(template) : checkTemplate(template);
    if (!check.ok) return { error: check.error, status: 400 as const };
  }
  return { ev, channel, template, provider, platform };
}

const idsOf = (v: unknown): string[] | null =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string"))] : null;

async function send(
  c: Parameters<typeof prepareSend>[0] & { json: (b: unknown, s?: number) => Response },
  eventId: string,
  body: SendBody | null,
  kind: MessageKind,
) {
  const ids = idsOf(body?.guestIds);
  if (kind === "invitation" && (!ids || !ids.length || ids.length > MAX_GUESTS)) return c.json({ error: "guests_invalid" }, 400);
  if (kind === "reminder" && ids && (!ids.length || ids.length > 2000)) return c.json({ error: "guests_invalid" }, 400);
  let runAt: number | null = null;
  if (body?.runAt !== undefined && body?.runAt !== null) {
    const r = checkRunAt(body.runAt, Date.now());
    if (!r.ok) return c.json({ error: r.error }, 400);
    runAt = r.runAt;
  }
  const p = await prepareSend(c, eventId, body);
  if ("error" in p) return c.json({ error: p.error }, p.status);
  if (p.platform && runAt === null && ids) {
    const room = limitRoom(
      { daily: p.platform.dailyLimit, monthly: p.platform.monthlyLimit },
      await platformUsed(c.var.db, c.var.orgId),
      ids.length,
    );
    if (!room.ok) return c.json({ error: room.code, left: room.left }, 409);
  }
  const spec: SendSpec = {
    orgId: c.var.orgId,
    eventId: p.ev.id,
    channel: p.channel,
    kind,
    guestIds: ids,
    template: p.template,
    provider: p.provider,
    userName: c.var.user.name,
    userId: c.var.user.id,
  };
  if (runAt !== null) {
    const later = await sendLater(c.var.db, spec, runAt);
    return "error" in later ? c.json({ error: later.error }, later.status) : c.json(later, 202);
  }
  const r = await sendNow(c.env, c.var.db, spec);
  if ("error" in r) return c.json({ error: r.error }, r.status);
  return c.json(r, 202);
}

invitations.post("/events/:eventId/invitations", allow("invite.send"), async (c) => {
  const body = await c.req.json<SendBody>().catch(() => null);
  return send(c, c.req.param("eventId"), body, "invitation");
});

invitations.post("/events/:eventId/reminders", allow("invite.send"), async (c) => {
  const body = await c.req.json<SendBody>().catch(() => null);
  return send(c, c.req.param("eventId"), body, "reminder");
});

invitations.get("/events/:eventId/sends", allow("message.read"), async (c) => {
  const { db, orgId } = c.var;
  const ev = await eventInOrg(db, orgId, c.req.param("eventId"));
  if (!ev) return c.json({ error: "not_found" }, 404);
  return c.json({ sends: await sendsOf(db, orgId, ev.id) });
});

invitations.post("/events/:eventId/sends/:id/cancel", allow("invite.send"), async (c) => {
  const { db, orgId } = c.var;
  const eventId = c.req.param("eventId");
  if (!(await eventInOrg(db, orgId, eventId))) return c.json({ error: "not_found" }, 404);
  const [row] = await db
    .update(s.sendBatch)
    .set({ state: "cancelled", template: null, doneAt: Date.now() })
    .where(
      and(
        eq(s.sendBatch.id, c.req.param("id")),
        eq(s.sendBatch.orgId, orgId),
        eq(s.sendBatch.eventId, eventId),
        eq(s.sendBatch.state, "scheduled"),
      ),
    )
    .returning({ id: s.sendBatch.id });
  return row ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

invitations.get("/events/:eventId/messages", allow("message.read"), async (c) => {
  const read = await messagesOf(c.env, c.var.db, c.var.orgId, c.req.param("eventId"), c.req.query("version"));
  return read ? c.json(read) : c.json({ error: "not_found" }, 404);
});

invitations.post("/guests/:id/answer-links/revoke", allow("invite.send"), async (c) => {
  const { db, orgId } = c.var;
  const { oldContactOnly } = await jsonBody(c);
  const [g] = await db
    .select({ id: s.guest.id, eventId: s.guest.eventId, phone: s.guest.phone, email: s.guest.email, version: s.guest.version })
    .from(s.guest)
    .where(and(eq(s.guest.id, c.req.param("id")), eq(s.guest.orgId, orgId)));
  if (!g || !inReach(c.var, g.eventId) || !(await eventInOrg(db, orgId, g.eventId))) return c.json({ error: "not_found" }, 404);
  const done = await stopLinks(db, orgId, g, oldContactOnly === true ? "links sent to an old contact" : "every link");
  return done === "stale" ? c.json({ error: "stale" }, 409) : c.json({ revoked: done.stopped });
});

invitations.post("/guests/:id/needs-call/clear", allow("guest.update"), async (c) => {
  const { db, orgId } = c.var;
  const [cur] = await db
    .select({ eventId: s.guest.eventId })
    .from(s.guest)
    .where(and(eq(s.guest.id, c.req.param("id")), eq(s.guest.orgId, orgId)));
  if (!cur || !inReach(c.var, cur.eventId)) return c.json({ error: "not_found" }, 404);
  await requireWritable(db, orgId, cur.eventId);
  const seen = versionIn((await jsonBody(c)).needsCallAt);
  if (seen === null) return c.json({ error: "call_required" }, 400);
  const written = await landOnEvent(db, orgId, cur.eventId, [
    db
      .update(s.guest)
      .set({ needsCallAt: null, updatedAt: sql`max(${Date.now()}, ${s.guest.needsCallAt})` })
      .where(
        and(eq(s.guest.id, c.req.param("id")), eq(s.guest.orgId, orgId), eq(s.guest.eventId, cur.eventId), eq(s.guest.needsCallAt, seen)),
      )
      .returning({ id: s.guest.id }),
  ]);
  const [[g]] = written as [{ id: string }[]];
  return g ? c.json({ ok: true }) : c.json({ error: "call_changed" }, 409);
});

invitations.get("/check/outbox", allow("channel.manage"), async (c) => {
  if (!fakeAllowed(c.env)) return c.json({ error: "not_found" }, 404);
  const rows = await c.var.db
    .select()
    .from(s.fakeOutbox)
    .where(eq(s.fakeOutbox.orgId, c.var.orgId))
    .orderBy(desc(s.fakeOutbox.at))
    .limit(100);
  return c.json({ outbox: rows.map((r) => ({ at: r.at, ...JSON.parse(r.payload) })) });
});
