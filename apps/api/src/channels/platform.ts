import { and, eq, isNull } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  chooseSender,
  PLATFORM_DEFAULT_LIMITS,
  PLATFORM_PREFIX,
  PLATFORM_TEMPLATES,
  platformConfigOf,
  platformTemplateInfo,
  type PlatformProvider,
} from "@protocol/domain";
import type { DB } from "../context.ts";
import { runsOnLoopback, type Env } from "../env.ts";
import { newId } from "../ids.ts";
import { dialog360 } from "./dialog360.ts";
import { fakeFailure } from "./fake.ts";
import { metaCloud } from "./meta.ts";
import type { WhatsAppChannel, WhatsAppOutbound } from "./types.ts";

export function platformFakeAllowed(env: Pick<Env, "BETTER_AUTH_URL">): boolean {
  return runsOnLoopback(env);
}

export const platformConfig = (env: Env) => platformConfigOf(env, platformFakeAllowed(env));

export function platformChannel(env: Env, db: DB, orgId: string): WhatsAppChannel | null {
  const cfg = platformConfig(env);
  if (!cfg.ok) return null;
  const inner = providerChannel(env, db, orgId, cfg.provider);
  return { ...inner, provider: PLATFORM_PREFIX + cfg.provider };
}

function providerChannel(env: Env, db: DB, orgId: string, provider: PlatformProvider): WhatsAppChannel {
  if (provider === "meta") {
    return metaCloud({
      token: env.WHATSAPP_PLATFORM_KEY!.trim(),
      phoneId: env.WHATSAPP_PLATFORM_PHONE_ID!.trim(),
      wabaId: env.WHATSAPP_PLATFORM_WABA_ID?.trim() || null,
    });
  }
  if (provider === "360dialog") return dialog360(env.WHATSAPP_PLATFORM_KEY!.trim(), "production");
  return fakePlatform(db, orgId);
}

let counter = 0;
function fakePlatform(db: DB, orgId: string): WhatsAppChannel {
  return {
    provider: "fake",
    async send(m: WhatsAppOutbound) {
      const r = fakeFailure(m.to) ?? {
        ok: true as const,
        providerMessageId: `wamid.platform.${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      };
      await db
        .insert(s.fakeOutbox)
        .values({ id: newId(), orgId, payload: JSON.stringify({ channel: "whatsapp", platform: true, ...m, result: r }), at: Date.now() });
      return r;
    },
    async listTemplates() {
      return {
        ok: true as const,
        templates: PLATFORM_TEMPLATES.map((t) => platformTemplateInfo(t, t.kind === "event_day" ? "PENDING" : "APPROVED")),
      };
    },
    async setWebhook() {
      return { ok: true as const };
    },
  };
}

export type PlatformOrg = { enabled: boolean; dailyLimit: number; monthlyLimit: number };

export async function platformOrgOf(db: DB, orgId: string): Promise<PlatformOrg> {
  const [row] = await db.select().from(s.platformWhatsappOrg).where(eq(s.platformWhatsappOrg.orgId, orgId));
  return row
    ? { enabled: row.enabled, dailyLimit: row.dailyLimit, monthlyLimit: row.monthlyLimit }
    : { enabled: false, dailyLimit: PLATFORM_DEFAULT_LIMITS.daily, monthlyLimit: PLATFORM_DEFAULT_LIMITS.monthly };
}

export async function platformHeld(db: DB): Promise<boolean> {
  const [row] = await db
    .select({ id: s.platformAlert.id })
    .from(s.platformAlert)
    .where(and(isNull(s.platformAlert.resolvedAt), eq(s.platformAlert.holds, true)))
    .limit(1);
  return Boolean(row);
}

export type SenderFor =
  { ok: true; channel: WhatsAppChannel; sender: "own" | "platform"; platform: PlatformOrg | null } | { ok: false; code: string };

export async function resolveSender(
  env: Env,
  db: DB,
  orgId: string,
  own: { connected: boolean; resolve: () => Promise<{ ok: true; channel: WhatsAppChannel } | { ok: false; code: string }> },
): Promise<SenderFor> {
  if (own.connected) {
    const r = await own.resolve();
    return r.ok ? { ok: true, channel: r.channel, sender: "own", platform: null } : r;
  }
  const org = await platformOrgOf(db, orgId);
  const cfg = platformConfig(env);
  const choice = chooseSender({
    ownConnected: false,
    platformEnabled: org.enabled,
    platformConfigured: cfg.ok,
    platformHeld: org.enabled && cfg.ok ? await platformHeld(db) : false,
  });
  if (choice.kind !== "platform") return { ok: false, code: choice.kind === "none" ? choice.code : "channel_not_connected" };
  const channel = platformChannel(env, db, orgId);
  return channel ? { ok: true, channel, sender: "platform", platform: org } : { ok: false, code: "platform_not_configured" };
}
