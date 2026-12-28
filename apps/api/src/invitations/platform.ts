import * as Sentry from "@sentry/cloudflare";
import { and, desc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  buttonRef,
  checkPlatformTemplate,
  isPlatformProvider,
  limitRoom,
  parseAccountAlerts,
  parseButtonId,
  parseReply,
  parseWebhook,
  platformTemplateComponents,
  riyadhDayStart,
  riyadhMonthStart,
  routeByLatest,
  stopTargets,
  waNumber,
  type HookEvent,
  type MessageState,
  type PlatformAlert,
  type TemplateComponent,
  type TemplateInfo,
} from "@protocol/domain";
import type { DB } from "../context.ts";
import { newId } from "../ids.ts";
import type { PlatformOrg } from "../channels/platform.ts";
import type { SendResult } from "../channels/types.ts";
import { batchOf, insertIf } from "../writes.ts";
import { chunks } from "./plan.ts";
import { processHook } from "./replies.ts";
import { stopAll } from "./stopList.ts";

export async function platformStopped(db: DB, toKey: string): Promise<boolean> {
  const [row] = await db.select({ key: s.platformStop.key }).from(s.platformStop).where(eq(s.platformStop.key, toKey));
  return Boolean(row);
}

const counted = (orgId: string, from: number) =>
  sql`(select count(*) from ${s.platformSend} where ${s.platformSend.orgId} = ${orgId} and ${s.platformSend.state} != 'failed' and ${s.platformSend.createdAt} >= ${from})`;

export async function platformUsed(db: DB, orgId: string, now = Date.now()): Promise<{ today: number; month: number }> {
  const row = await db.get<{ today: number; month: number }>(
    sql`select ${counted(orgId, riyadhDayStart(now))} as today, ${counted(orgId, riyadhMonthStart(now))} as month`,
  );
  return { today: Number(row?.today ?? 0), month: Number(row?.month ?? 0) };
}

export async function reservePlatformSend(
  db: DB,
  r: {
    orgId: string;
    messageId: string;
    toKey: string;
    provider: string;
    category: "marketing" | "service";
    kind: string;
    limits: PlatformOrg;
  },
): Promise<{ ok: true; id: string } | { ok: false; code: string }> {
  const t = Date.now();
  const id = newId();
  const when = sql`${counted(r.orgId, riyadhDayStart(t))} < ${r.limits.dailyLimit} and ${counted(r.orgId, riyadhMonthStart(t))} < ${r.limits.monthlyLimit}`;
  await batchOf(db, [
    insertIf(
      db,
      s.platformSend,
      {
        id,
        orgId: r.orgId,
        messageId: r.messageId,
        toKey: r.toKey,
        provider: r.provider.replace(/^platform:/, ""),
        providerMessageId: null,
        category: r.category,
        kind: r.kind,
        state: "sending",
        createdAt: t,
        deliveredAt: null,
        failedAt: null,
      },
      when,
    ),
  ]);
  const [row] = await db.select({ id: s.platformSend.id }).from(s.platformSend).where(eq(s.platformSend.id, id));
  if (row) return { ok: true, id };
  const room = limitRoom({ daily: r.limits.dailyLimit, monthly: r.limits.monthlyLimit }, await platformUsed(db, r.orgId, t), 1);
  return { ok: false, code: room.ok ? "platform_busy" : room.code };
}

export async function settlePlatformSend(db: DB, id: string, result: SendResult): Promise<void> {
  await db
    .update(s.platformSend)
    .set(result.ok ? { state: "sent", providerMessageId: result.providerMessageId } : { state: "failed", failedAt: Date.now() })
    .where(eq(s.platformSend.id, id));
}

export async function platformComponents(
  db: DB,
  orgId: string,
  template: TemplateInfo,
  ev: { nameAr: string; nameEn: string | null; startsOn: string | null; venue: string | null },
  token: string,
  ref: string,
): Promise<TemplateComponent[] | null> {
  const check = checkPlatformTemplate(template);
  if (!check.ok) return null;
  const [b] = await db
    .select({ nameAr: s.branding.nameAr, nameEn: s.branding.nameEn, orgName: s.organization.name })
    .from(s.organization)
    .leftJoin(s.branding, eq(s.branding.orgId, s.organization.id))
    .where(eq(s.organization.id, orgId));
  return platformTemplateComponents(
    check.template,
    {
      orgNameAr: b?.nameAr || b?.orgName || "",
      orgNameEn: b?.nameEn ?? null,
      eventName: ev.nameAr,
      eventNameEn: ev.nameEn,
      startsOn: ev.startsOn,
      venue: ev.venue,
      token,
    },
    ref,
  );
}

class PlatformWhatsAppHold extends Error {
  override name = "PlatformWhatsAppHold";
}

async function recordAlerts(db: DB, alerts: PlatformAlert[]): Promise<number> {
  let holds = 0;
  for (const a of alerts) {
    await db
      .insert(s.platformAlert)
      .values({ id: newId(), kind: a.kind, holds: a.holds, detail: a.detail.slice(0, 200), createdAt: Date.now() });
    if (a.holds) {
      holds++;
      console.error("platform_whatsapp", "hold", a.kind);
      Sentry.captureException(new PlatformWhatsAppHold(a.kind), { level: "error", tags: { platform_whatsapp: a.kind } });
    }
  }
  return holds;
}

async function unrouted(
  db: DB,
  ev: Exclude<HookEvent, { kind: "status" }>,
  reason: "unknown" | "ambiguous" | "unknown_ref",
): Promise<void> {
  await db
    .insert(s.platformUnrouted)
    .values({ id: newId(), providerMessageId: ev.providerId, kind: ev.kind, reason, createdAt: Date.now() })
    .onConflictDoNothing();
}

async function handedOverTo(db: DB, toKey: string, which: "sent" | "sent or being sent") {
  return db
    .select({ orgId: s.platformSend.orgId, messageId: s.platformSend.messageId, at: s.platformSend.createdAt })
    .from(s.platformSend)
    .where(
      and(
        eq(s.platformSend.toKey, toKey),
        ne(s.platformSend.state, "failed"),
        which === "sent" ? ne(s.platformSend.state, "sending") : undefined,
      ),
    )
    .orderBy(desc(s.platformSend.createdAt))
    .limit(200);
}

async function stopEverywhere(
  db: DB,
  from: string,
  source: "whatsapp_button" | "whatsapp_text",
  ev: Exclude<HookEvent, { kind: "status" }>,
  home: string | null,
): Promise<string[]> {
  await db.insert(s.platformStop).values({ key: from, source, createdAt: Date.now() }).onConflictDoNothing();
  const orgs = stopTargets((await handedOverTo(db, from, "sent or being sent")).map((m) => ({ orgId: m.orgId })));
  for (const orgId of orgs) {
    if (orgId === home) await processHook(db, orgId, [ev]);
    else await stopAll(db, orgId, { phone: from, email: null }, source, null, "whatsapp");
  }
  return orgs;
}

export type PlatformHookResult = { statuses: number; replies: number; stops: number; unrouted: number; alerts: number; holds: number };

export async function processPlatformHook(db: DB, body: unknown): Promise<PlatformHookResult> {
  const out: PlatformHookResult = { statuses: 0, replies: 0, stops: 0, unrouted: 0, alerts: 0, holds: 0 };
  const alerts = parseAccountAlerts(body);
  out.alerts = alerts.length;
  out.holds = await recordAlerts(db, alerts);

  for (const ev of parseWebhook(body)) {
    if (ev.kind === "status") {
      const [p] = await db.select().from(s.platformSend).where(eq(s.platformSend.providerMessageId, ev.providerId));
      if (!p) continue;
      await db
        .update(s.platformSend)
        .set({
          state: platformState(p.state, ev.state),
          ...((ev.state === "delivered" || ev.state === "read") && !p.deliveredAt ? { deliveredAt: ev.at } : {}),
          ...(ev.state === "failed" && !p.deliveredAt ? { failedAt: ev.at } : {}),
        })
        .where(eq(s.platformSend.id, p.id));
      const r = await processHook(db, p.orgId, [ev]);
      out.statuses += r.statuses;
      continue;
    }

    const from = waNumber(ev.from);
    if (!from) {
      await unrouted(db, ev, "unknown");
      out.unrouted++;
      continue;
    }

    if (ev.kind === "button") {
      const ref = buttonRef(ev.payload);
      const [m] = ref
        ? await db
            .select({ orgId: s.message.orgId, provider: s.message.provider })
            .from(s.message)
            .where(and(eq(s.message.ref, ref), eq(s.message.direction, "out")))
        : [];
      const home = m && isPlatformProvider(m.provider) ? m.orgId : null;
      const meaning = parseButtonId(ev.payload)?.meaning ?? parseReply(ev.text);
      if (meaning === "stop") {
        await stopEverywhere(db, from, "whatsapp_button", ev, home);
        out.stops++;
        continue;
      }
      if (!home) {
        await unrouted(db, ev, "unknown_ref");
        out.unrouted++;
        continue;
      }
      out.replies += (await processHook(db, home, [ev])).replies;
      continue;
    }

    let home: string | null = null;
    let reason: "unknown" | "ambiguous" = "unknown";
    if (ev.contextId) {
      const [p] = await db
        .select({ orgId: s.platformSend.orgId })
        .from(s.platformSend)
        .where(eq(s.platformSend.providerMessageId, ev.contextId));
      home = p?.orgId ?? null;
    }
    if (!home) {
      const route = routeByLatest(
        (await handedOverTo(db, from, "sent")).map((m) => ({ orgId: m.orgId, messageId: m.messageId ?? "", at: m.at })),
        ev.at,
      );
      if (route.ok) home = route.orgId;
      else reason = route.reason;
    }
    if (ev.kind === "text" && parseReply(ev.text) === "stop") {
      await stopEverywhere(db, from, "whatsapp_text", ev, home);
      out.stops++;
      continue;
    }
    if (!home) {
      await unrouted(db, ev, reason);
      out.unrouted++;
      continue;
    }
    out.replies += (await processHook(db, home, [ev])).replies;
  }
  return out;
}

const RANK: Record<string, number> = { sending: 0, sent: 1, delivered: 2, read: 3 };
function platformState(current: string, reported: MessageState): string {
  if (reported === "failed") return current === "delivered" || current === "read" ? current : "failed";
  if (current === "failed") return reported;
  return (RANK[reported] ?? 0) > (RANK[current] ?? 0) ? reported : current;
}

export async function openAlerts(db: DB) {
  const rows = await db
    .select()
    .from(s.platformAlert)
    .where(isNull(s.platformAlert.resolvedAt))
    .orderBy(desc(s.platformAlert.createdAt))
    .limit(50);
  return {
    held: rows.some((r) => r.holds),
    alerts: rows.map((r) => ({ id: r.id, kind: r.kind, holds: r.holds, detail: r.detail, at: r.createdAt })),
  };
}

export async function releaseHold(db: DB, userId: string): Promise<number> {
  const rows = await db
    .update(s.platformAlert)
    .set({ resolvedAt: Date.now(), resolvedBy: userId })
    .where(isNull(s.platformAlert.resolvedAt))
    .returning({ id: s.platformAlert.id });
  return rows.length;
}

export async function usageFor(db: DB, range: { from: number; to: number }) {
  const rows = await db
    .select({
      orgId: s.platformSend.orgId,
      category: s.platformSend.category,
      sent: sql<number>`count(*)`,
      delivered: sql<number>`sum(case when ${s.platformSend.deliveredAt} is not null then 1 else 0 end)`,
    })
    .from(s.platformSend)
    .where(
      and(gte(s.platformSend.createdAt, range.from), sql`${s.platformSend.createdAt} < ${range.to}`, ne(s.platformSend.state, "failed")),
    )
    .groupBy(s.platformSend.orgId, s.platformSend.category);
  const byOrg = new Map<string, { marketing: number; utility: number; service: number; total: number; delivered: number }>();
  for (const r of rows) {
    const u = byOrg.get(r.orgId) ?? { marketing: 0, utility: 0, service: 0, total: 0, delivered: 0 };
    const n = Number(r.sent);
    if (r.category === "marketing" || r.category === "utility" || r.category === "service") u[r.category] += n;
    u.total += n;
    u.delivered += Number(r.delivered ?? 0);
    byOrg.set(r.orgId, u);
  }
  return byOrg;
}

export async function unroutedSince(db: DB, from: number): Promise<{ unknown: number; ambiguous: number; unknown_ref: number }> {
  const rows = await db
    .select({ reason: s.platformUnrouted.reason, n: sql<number>`count(*)` })
    .from(s.platformUnrouted)
    .where(gte(s.platformUnrouted.createdAt, from))
    .groupBy(s.platformUnrouted.reason);
  const out = { unknown: 0, ambiguous: 0, unknown_ref: 0 };
  for (const r of rows) if (r.reason in out) out[r.reason as keyof typeof out] = Number(r.n);
  return out;
}

export async function usedByOrg(db: DB, orgIds: string[], now = Date.now()): Promise<Map<string, { today: number; month: number }>> {
  const out = new Map<string, { today: number; month: number }>();
  const day = riyadhDayStart(now);
  for (const part of chunks(orgIds)) {
    if (!part.length) continue;
    const rows = await db
      .select({
        orgId: s.platformSend.orgId,
        today: sql<number>`sum(case when ${s.platformSend.createdAt} >= ${day} then 1 else 0 end)`,
        month: sql<number>`count(*)`,
      })
      .from(s.platformSend)
      .where(
        and(inArray(s.platformSend.orgId, part), gte(s.platformSend.createdAt, riyadhMonthStart(now)), ne(s.platformSend.state, "failed")),
      )
      .groupBy(s.platformSend.orgId);
    for (const r of rows) out.set(r.orgId, { today: Number(r.today ?? 0), month: Number(r.month ?? 0) });
  }
  return out;
}
