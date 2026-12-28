import type { BatchItem } from "drizzle-orm/batch";
import { Hono } from "hono";
import { and, eq, sql, type SQL } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  answersOpen,
  anyRuleOn,
  canWithin,
  checkPlatformTemplate,
  checkTemplate,
  cleanAutoConfig,
  cleanAutoOrg,
  consentWording,
  planAuto,
  planSummary,
  readAutoConfig,
  rulesOff,
  type AutoConfig,
  type TemplateInfo,
} from "@protocol/domain";
import { allow, type AppEnv } from "../context.ts";
import { newId } from "../ids.ts";
import { landOnEvent } from "../eventWrites.ts";
import { exists, insertIf } from "../writes.ts";
import { eventInOrg } from "../library.ts";
import { senderFor } from "../channels/index.ts";
import { brandOfOrg } from "../mail.ts";
import { autoLog, autoNow, autoOrgOf, autoRuleOf, autoTodayByRule, autoUsedToday, loadPlan } from "../invitations/auto.ts";
import { jsonBody } from "./routeHelpers.ts";

export const auto = new Hono<AppEnv>();

type Ctx = { env: AppEnv["Bindings"]; var: AppEnv["Variables"]; req: { header: (n: string) => string | undefined } };

const tplName = (t: TemplateInfo | null) => (t ? { name: t.name, language: t.language } : null);

async function cardOf(c: Ctx, ev: NonNullable<Awaited<ReturnType<typeof eventInOrg>>>) {
  const { db, orgId, role, scope } = c.var;
  const now = autoNow(c.env, c.req.header("x-auto-now"));
  const [rule, org, wa] = await Promise.all([autoRuleOf(db, orgId, ev.id), autoOrgOf(db, orgId), senderFor(c.env, db, orgId)]);
  const config = readAutoConfig(rule?.config);
  const [consent] = rule?.consentId
    ? await db
        .select()
        .from(s.consent)
        .where(and(eq(s.consent.id, rule.consentId), eq(s.consent.orgId, orgId)))
    : [];
  let preview = null;
  if (rule) {
    const loaded = await loadPlan(c.env, db, rule, ev, org, now);
    const plan = planAuto(loaded.input);
    preview = { blocked: plan.blocked, ...planSummary(plan), upcoming: plan.upcoming, resumeAt: plan.resumeAt };
  }
  const [orgToday, byRule, log] = await Promise.all([
    autoUsedToday(db, orgId, now),
    autoTodayByRule(db, orgId, ev.id, now),
    autoLog(db, orgId, ev.id),
  ]);
  return {
    config: { ...config, template: tplName(config.template), detailsTemplate: tplName(config.detailsTemplate) },
    paused: rule?.paused ?? false,
    consent: consent ? { userName: consent.userName, at: consent.at } : null,
    inviteSince: rule?.inviteSince ?? null,
    updatedBy: rule?.updatedByName ?? null,
    updatedAt: rule?.updatedAt ?? null,
    lastRunAt: rule?.lastRunAt ?? null,
    org,
    whatsapp: wa.ok,
    whatsappSender: wa.ok ? wa.sender : null,
    queueReady: Boolean(c.env.SEND_QUEUE),
    open: answersOpen(ev.status),
    canEdit: canWithin(role, scope, "invite.send"),
    canEditOrg: canWithin(role, scope, "channel.manage"),
    now,
    preview,
    today: { org: orgToday, byRule },
    log: {
      messages: log.messages.map((m) => ({
        id: m.id,
        guestId: m.guestId,
        guest: [m.honorific, m.name].filter(Boolean).join(" "),
        rule: m.rule,
        step: m.step,
        channel: m.channel,
        kind: m.kind,
        state: m.state,
        errorCode: m.errorCode,
        at: m.createdAt,
      })),
      calls: log.calls.map((x) => ({
        id: x.id,
        guestId: x.guestId,
        guest: [x.honorific, x.name].filter(Boolean).join(" "),
        rule: x.rule,
        reason: x.reason,
        at: x.at,
      })),
    },
  };
}

auto.get("/events/:eventId/auto", allow("message.read"), async (c) => {
  const ev = await eventInOrg(c.var.db, c.var.orgId, c.req.param("eventId"));
  if (!ev) return c.json({ error: "not_found" }, 404);
  return c.json(await cardOf(c, ev));
});

async function resolveTemplate(
  c: Ctx,
  want: TemplateInfo | null,
): Promise<{ ok: true; template: TemplateInfo | null } | { ok: false; error: string; status: 400 | 409 | 502 }> {
  if (!want) return { ok: true, template: null };
  const wa = await senderFor(c.env, c.var.db, c.var.orgId);
  if (!wa.ok) return { ok: false, error: wa.code, status: 409 };
  const list = await wa.channel.listTemplates();
  if (!list.ok) return { ok: false, error: "provider_unavailable", status: 502 };
  const found = list.templates.find((t) => t.name === want.name && (!want.language || t.language === want.language));
  if (!found) return { ok: false, error: "template_not_found", status: 400 };
  const check = wa.sender === "platform" ? checkPlatformTemplate(found) : checkTemplate(found);
  if (!check.ok) return { ok: false, error: check.error, status: 400 };
  return { ok: true, template: found };
}

type RuleBase = { savedAt: number | null };

function ruleBaseOf(body: { base?: unknown } | null): RuleBase | null {
  const v = body?.base;
  if (v === null) return { savedAt: null };
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? { savedAt: v } : null;
}

const nextSavedAt = (now: number, base: RuleBase) => Math.max(now, (base.savedAt ?? 0) + 1);

function ruleAtBase(orgId: string, eventId: string, base: RuleBase): SQL {
  const rule = and(eq(s.autoRule.orgId, orgId), eq(s.autoRule.eventId, eventId));
  return base.savedAt === null
    ? sql`not ${exists(s.autoRule, rule)}`
    : exists(s.autoRule, and(rule, eq(s.autoRule.updatedAt, base.savedAt)));
}

auto.put("/events/:eventId/auto", allow("invite.send"), async (c) => {
  const { db, orgId, user } = c.var;
  const ev = await eventInOrg(db, orgId, c.req.param("eventId"));
  if (!ev) return c.json({ error: "not_found" }, 404);
  if (!answersOpen(ev.status)) return c.json({ error: "event_closed" }, 409);
  const body = await jsonBody(c);
  const base = ruleBaseOf(body);
  if (!base) return c.json({ error: "base_required" }, 400);
  const stale = async () => c.json({ error: "stale", current: await cardOf(c, ev) }, 409);
  const cleaned = cleanAutoConfig(body.config);
  if (!cleaned.ok) return c.json({ error: cleaned.error }, 400);
  const config: AutoConfig = cleaned.config;
  for (const k of ["template", "detailsTemplate"] as const) {
    const r = await resolveTemplate(c, config[k]);
    if (!r.ok) return c.json({ error: r.error, field: k }, r.status);
    config[k] = r.template;
  }
  const existing = await autoRuleOf(db, orgId, ev.id);
  if ((existing?.updatedAt ?? null) !== base.savedAt) return stale();
  const before = readAutoConfig(existing?.config);
  const on = anyRuleOn(config);
  const t = Date.now();
  const atBase = ruleAtBase(orgId, ev.id, base);
  let consentId = existing?.consentId ?? null;
  let consentAt = existing?.consentAt ?? null;
  const consentItems: BatchItem<"sqlite">[] = [];
  if (on && consentAt === null) {
    if (body.consent !== true) return c.json({ error: "consent_required" }, 409);
    const brand = await brandOfOrg(db, orgId);
    consentId = newId();
    consentAt = t;
    consentItems.push(
      insertIf(
        db,
        s.consent,
        { id: consentId, orgId, eventId: ev.id, userId: user.id, userName: user.name, wording: consentWording(brand.name), at: t },
        atBase,
      ),
    );
  }
  let inviteSince: number | null = null;
  if (config.invite.on) {
    inviteSince =
      body.inviteExisting === true
        ? 0
        : before.invite.on && existing?.inviteSince !== null && existing?.inviteSince !== undefined
          ? existing.inviteSince
          : t;
  }
  const paused = typeof body.paused === "boolean" ? body.paused : (existing?.paused ?? false);
  const values = {
    config: JSON.stringify(config),
    paused,
    inviteSince,
    consentId,
    consentAt,
    updatedBy: user.id,
    updatedByName: user.name,
    updatedAt: nextSavedAt(t, base),
  };
  const write =
    base.savedAt === null
      ? db
          .insert(s.autoRule)
          .values({ id: newId(), orgId, eventId: ev.id, ...values, createdAt: t })
          .onConflictDoNothing({ target: [s.autoRule.orgId, s.autoRule.eventId] })
          .returning({ id: s.autoRule.id })
      : db
          .update(s.autoRule)
          .set(values)
          .where(and(eq(s.autoRule.orgId, orgId), eq(s.autoRule.eventId, ev.id), eq(s.autoRule.updatedAt, base.savedAt)))
          .returning({ id: s.autoRule.id });
  const written = await landOnEvent(db, orgId, ev.id, [...consentItems, write]);
  const landed = written.at(-1) as { id: string }[];
  if (!landed.length) return stale();
  return c.json(await cardOf(c, ev));
});

auto.post("/events/:eventId/auto/off", allow("invite.send"), async (c) => {
  const { db, orgId, user } = c.var;
  const ev = await eventInOrg(db, orgId, c.req.param("eventId"));
  if (!ev) return c.json({ error: "not_found" }, 404);
  const existing = await autoRuleOf(db, orgId, ev.id);
  const config = readAutoConfig(existing?.config);
  if (existing && anyRuleOn(config)) {
    await db
      .update(s.autoRule)
      .set({
        config: JSON.stringify(rulesOff(config)),
        inviteSince: null,
        updatedBy: user.id,
        updatedByName: user.name,
        updatedAt: sql`max(${Date.now()}, ${s.autoRule.updatedAt} + 1)`,
      })
      .where(and(eq(s.autoRule.orgId, orgId), eq(s.autoRule.eventId, ev.id)));
  }
  return c.json(await cardOf(c, ev));
});

auto.get("/auto/settings", allow("message.read"), async (c) => c.json({ settings: await autoOrgOf(c.var.db, c.var.orgId) }));

auto.put("/auto/settings", allow("channel.manage"), async (c) => {
  const { db, orgId } = c.var;
  const body = await c.req.json().catch(() => null);
  const r = cleanAutoOrg(body);
  if (!r.ok) return c.json({ error: r.error }, 400);
  const t = Date.now();
  await db
    .insert(s.orgSettings)
    .values({ orgId, auto: JSON.stringify(r.settings), updatedAt: t })
    .onConflictDoUpdate({ target: s.orgSettings.orgId, set: { auto: JSON.stringify(r.settings), updatedAt: t } });
  return c.json({ settings: r.settings });
});
