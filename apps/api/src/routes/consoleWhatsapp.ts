import type { Hono } from "hono";
import { eq, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import { cleanLimit, monthRange, PLATFORM_DEFAULT_LIMITS, riyadhMonth, riyadhMonthStart, waNumber } from "@protocol/domain";
import { allowPlatform, type AppEnv } from "../context.ts";
import { platformChannel, platformConfig } from "../channels/platform.ts";
import { openAlerts, releaseHold, unroutedSince, usageFor, usedByOrg } from "../invitations/platform.ts";
import { jsonBody } from "./routeHelpers.ts";

async function orgList(c: { var: AppEnv["Variables"] }) {
  return c.var.db
    .select({
      id: s.organization.id,
      name: s.organization.name,
      nameAr: s.branding.nameAr,
      nameEn: s.branding.nameEn,
      enabled: s.platformWhatsappOrg.enabled,
      dailyLimit: s.platformWhatsappOrg.dailyLimit,
      monthlyLimit: s.platformWhatsappOrg.monthlyLimit,
      ownSender: sql<number>`(select count(*) from channel_connection cc where cc.org_id = ${s.organization.id} and cc.channel = 'whatsapp')`,
    })
    .from(s.organization)
    .leftJoin(s.branding, eq(s.branding.orgId, s.organization.id))
    .leftJoin(s.platformWhatsappOrg, eq(s.platformWhatsappOrg.orgId, s.organization.id))
    .orderBy(s.organization.name);
}

export function mountConsoleWhatsapp(routes: Hono<AppEnv>) {
  routes.get("/whatsapp", allowPlatform("whatsapp.platform"), async (c) => {
    const cfg = platformConfig(c.env);
    const now = Date.now();
    const [orgs, alerts, unrouted] = await Promise.all([orgList(c), openAlerts(c.var.db), unroutedSince(c.var.db, riyadhMonthStart(now))]);
    const used = await usedByOrg(
      c.var.db,
      orgs.map((o) => o.id),
      now,
    );
    return c.json({
      provider: cfg.ok ? cfg.provider : null,
      configured: cfg.ok,
      displayNumber: waNumber(c.env.WHATSAPP_PLATFORM_DISPLAY_NUMBER ?? "") ?? null,
      held: alerts.held,
      alerts: alerts.alerts,
      unrouted,
      month: riyadhMonth(now),
      defaults: PLATFORM_DEFAULT_LIMITS,
      orgs: orgs.map((o) => ({
        id: o.id,
        nameAr: o.nameAr ?? o.name,
        nameEn: o.nameEn ?? null,
        enabled: Boolean(o.enabled),
        dailyLimit: o.dailyLimit ?? PLATFORM_DEFAULT_LIMITS.daily,
        monthlyLimit: o.monthlyLimit ?? PLATFORM_DEFAULT_LIMITS.monthly,
        ownSender: Number(o.ownSender) > 0,
        today: used.get(o.id)?.today ?? 0,
        thisMonth: used.get(o.id)?.month ?? 0,
      })),
    });
  });

  routes.put("/orgs/:id/whatsapp", allowPlatform("whatsapp.platform"), async (c) => {
    const body = await jsonBody(c);
    if (!body || typeof body.enabled !== "boolean") return c.json({ error: "enabled_invalid" }, 400);
    const [org] = await c.var.db
      .select({ id: s.organization.id })
      .from(s.organization)
      .where(eq(s.organization.id, c.req.param("id")));
    if (!org) return c.json({ error: "not_found" }, 404);
    const [had] = await c.var.db.select().from(s.platformWhatsappOrg).where(eq(s.platformWhatsappOrg.orgId, org.id));
    const dailyLimit = cleanLimit(body.dailyLimit, had?.dailyLimit ?? PLATFORM_DEFAULT_LIMITS.daily);
    const monthlyLimit = cleanLimit(body.monthlyLimit, had?.monthlyLimit ?? PLATFORM_DEFAULT_LIMITS.monthly);
    if (dailyLimit === null || monthlyLimit === null) return c.json({ error: "limit_invalid" }, 400);
    if (dailyLimit > monthlyLimit) return c.json({ error: "limit_daily_above_monthly" }, 400);
    const values = { enabled: body.enabled, dailyLimit, monthlyLimit, updatedBy: c.var.user.id, updatedAt: Date.now() };
    await c.var.db
      .insert(s.platformWhatsappOrg)
      .values({ orgId: org.id, ...values })
      .onConflictDoUpdate({ target: s.platformWhatsappOrg.orgId, set: values });
    return c.json({ orgId: org.id, enabled: values.enabled, dailyLimit, monthlyLimit });
  });

  routes.get("/whatsapp/usage", allowPlatform("whatsapp.platform"), async (c) => {
    const month = c.req.query("month") || riyadhMonth(Date.now());
    const range = monthRange(month);
    if (!range) return c.json({ error: "month_invalid" }, 400);
    const [orgs, usage] = await Promise.all([orgList(c), usageFor(c.var.db, range)]);
    const rows = orgs
      .filter((o) => usage.has(o.id))
      .map((o) => ({ orgId: o.id, nameAr: o.nameAr ?? o.name, nameEn: o.nameEn ?? null, ...usage.get(o.id)! }));
    const totals = rows.reduce(
      (t, r) => ({
        marketing: t.marketing + r.marketing,
        utility: t.utility + r.utility,
        service: t.service + r.service,
        total: t.total + r.total,
        delivered: t.delivered + r.delivered,
      }),
      { marketing: 0, utility: 0, service: 0, total: 0, delivered: 0 },
    );
    return c.json({ month, rows, totals });
  });

  routes.post("/whatsapp/release", allowPlatform("whatsapp.platform"), async (c) => {
    return c.json({ released: await releaseHold(c.var.db, c.var.user.id) });
  });

  routes.post("/whatsapp/webhook", allowPlatform("whatsapp.platform"), async (c) => {
    const cfg = platformConfig(c.env);
    if (!cfg.ok) return c.json({ error: cfg.code }, 409);
    if (cfg.provider === "meta") return c.json({ error: "set_in_meta_app" }, 409);
    const channel = platformChannel(c.env, c.var.db, "");
    if (!channel) return c.json({ error: "platform_not_configured" }, 409);
    const url = `${c.env.BETTER_AUTH_URL.replace(/\/$/, "")}/api/hooks/whatsapp/platform/${c.env.WHATSAPP_PLATFORM_VERIFY_TOKEN!.trim()}`;
    if (cfg.provider === "fake") return c.json({ webhook: "set" });
    const r = await channel.setWebhook(url);
    return r.ok ? c.json({ webhook: "set" }) : c.json({ error: r.code }, 502);
  });
}
