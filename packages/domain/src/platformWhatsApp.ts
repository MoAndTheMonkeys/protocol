import { buttonId, parseButtonId, type TemplateComponent, type TemplateInfo } from "./invitations.ts";
import { RIYADH_OFFSET_MS } from "./riyadhTime.ts";
import { platformDateText, platformTemplate, PLATFORM_TBA, type PlatformTemplate } from "./sends.ts";

export const PLATFORM_PROVIDERS = ["360dialog", "meta", "fake"] as const;
export type PlatformProvider = (typeof PLATFORM_PROVIDERS)[number];

export const PLATFORM_PREFIX = "platform:";
export const isPlatformProvider = (provider: string | null | undefined) => Boolean(provider?.startsWith(PLATFORM_PREFIX));

export type PlatformSecrets = {
  WHATSAPP_PLATFORM_PROVIDER?: string;
  WHATSAPP_PLATFORM_KEY?: string;
  WHATSAPP_PLATFORM_PHONE_ID?: string;
  WHATSAPP_PLATFORM_APP_SECRET?: string;
  WHATSAPP_PLATFORM_VERIFY_TOKEN?: string;
};

const MIN_SECRET_CHARS = 8;
const MIN_API_KEY_CHARS = 10;

export function platformConfigOf(
  env: PlatformSecrets,
  fakeOk: boolean,
): { ok: true; provider: PlatformProvider } | { ok: false; code: string } {
  const p = (env.WHATSAPP_PLATFORM_PROVIDER ?? "").trim().toLowerCase();
  if (!p) return { ok: false, code: "platform_not_configured" };
  const has = (v: string | undefined, min = MIN_SECRET_CHARS) => (v ?? "").trim().length >= min;
  if (p === "fake")
    return fakeOk && has(env.WHATSAPP_PLATFORM_VERIFY_TOKEN)
      ? { ok: true, provider: "fake" }
      : { ok: false, code: "platform_not_configured" };
  if (p === "360dialog") {
    return has(env.WHATSAPP_PLATFORM_KEY, MIN_API_KEY_CHARS) && has(env.WHATSAPP_PLATFORM_VERIFY_TOKEN)
      ? { ok: true, provider: "360dialog" }
      : { ok: false, code: "platform_not_configured" };
  }
  if (p === "meta") {
    return has(env.WHATSAPP_PLATFORM_KEY, MIN_API_KEY_CHARS) &&
      /^\d{5,30}$/.test((env.WHATSAPP_PLATFORM_PHONE_ID ?? "").trim()) &&
      has(env.WHATSAPP_PLATFORM_APP_SECRET) &&
      has(env.WHATSAPP_PLATFORM_VERIFY_TOKEN)
      ? { ok: true, provider: "meta" }
      : { ok: false, code: "platform_not_configured" };
  }
  return { ok: false, code: "platform_not_configured" };
}

export type SenderChoice = { kind: "own" } | { kind: "platform" } | { kind: "none"; code: string };

export function chooseSender(s: {
  ownConnected: boolean;
  platformEnabled: boolean;
  platformConfigured: boolean;
  platformHeld: boolean;
}): SenderChoice {
  if (s.ownConnected) return { kind: "own" };
  if (!s.platformEnabled) return { kind: "none", code: "channel_not_connected" };
  if (!s.platformConfigured) return { kind: "none", code: "platform_not_configured" };
  if (s.platformHeld) return { kind: "none", code: "platform_held" };
  return { kind: "platform" };
}

export const PLATFORM_DEFAULT_LIMITS = { daily: 500, monthly: 5000 } as const;
export const PLATFORM_LIMIT_MAX = 1_000_000;

export function cleanLimit(v: unknown, fallback: number): number | null {
  if (v === undefined || v === null || v === "") return fallback;
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 0 || n > PLATFORM_LIMIT_MAX) return null;
  return n;
}

export function riyadhDayStart(now: number): number {
  const d = new Date(now + RIYADH_OFFSET_MS);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - RIYADH_OFFSET_MS;
}
export function riyadhMonthStart(now: number): number {
  const d = new Date(now + RIYADH_OFFSET_MS);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - RIYADH_OFFSET_MS;
}
export function riyadhMonth(now: number): string {
  const d = new Date(now + RIYADH_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
export function monthRange(month: string): { from: number; to: number } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  return { from: Date.UTC(y, mo, 1) - RIYADH_OFFSET_MS, to: Date.UTC(y, mo + 1, 1) - RIYADH_OFFSET_MS };
}

export function limitRoom(
  l: { daily: number; monthly: number },
  used: { today: number; month: number },
  adding: number,
): { ok: true; left: number } | { ok: false; code: "platform_daily_limit" | "platform_monthly_limit"; left: number } {
  const dayLeft = Math.max(0, l.daily - used.today);
  const monthLeft = Math.max(0, l.monthly - used.month);
  const left = Math.min(dayLeft, monthLeft);
  if (adding <= left) return { ok: true, left };
  return { ok: false, code: dayLeft <= monthLeft ? "platform_daily_limit" : "platform_monthly_limit", left };
}

const MAX_TEMPLATE_PARAM_CHARS = 200;

export function templateParamText(v: string | null | undefined, fallback: string): string {
  const s = (v ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim()
    .slice(0, MAX_TEMPLATE_PARAM_CHARS)
    .trim();
  return s || fallback;
}

export type PlatformValues = {
  orgNameAr: string;
  orgNameEn: string | null;
  eventName: string;
  eventNameEn?: string | null;
  startsOn: string | null;
  venue: string | null;
  token: string;
};

export function platformBodyValues(t: Pick<PlatformTemplate, "language">, v: PlatformValues): [string, string, string, string] {
  const en = t.language === "en";
  const tba = PLATFORM_TBA[t.language];
  return [
    templateParamText(en ? v.orgNameEn || v.orgNameAr : v.orgNameAr, en ? "Protocol" : "بروتوكول"),
    templateParamText(en ? v.eventNameEn || v.eventName : v.eventName, tba),
    templateParamText(platformDateText(v.startsOn, t.language), tba),
    templateParamText(v.venue, tba),
  ];
}

export function platformTemplateComponents(t: PlatformTemplate, v: PlatformValues, ref: string): TemplateComponent[] {
  const out: TemplateComponent[] = [
    { type: "body", parameters: platformBodyValues(t, v).map((text) => ({ type: "text" as const, text })) },
  ];
  t.buttons.forEach((b, index) => {
    if (b.type === "QUICK_REPLY") {
      out.push({
        type: "button",
        sub_type: "quick_reply",
        index: String(index),
        parameters: [{ type: "payload", payload: buttonId(b.meaning, ref) }],
      });
    } else {
      out.push({ type: "button", sub_type: "url", index: String(index), parameters: [{ type: "text", text: v.token }] });
    }
  });
  return out;
}

export function platformTemplateInfo(t: PlatformTemplate, status = "APPROVED"): TemplateInfo {
  return {
    name: t.name,
    language: t.language,
    status,
    category: t.category,
    body: t.body,
    buttons: t.buttons.map((b) => (b.type === "URL" ? { type: "URL", text: b.text, url: b.url } : { type: "QUICK_REPLY", text: b.text })),
    namedParams: false,
  };
}

export function checkPlatformTemplate(
  t: Pick<TemplateInfo, "name" | "language" | "status">,
): { ok: true; template: PlatformTemplate } | { ok: false; error: string } {
  const ours = platformTemplate(t.name, t.language);
  if (!ours) return { ok: false, error: "template_not_platform" };
  if (ours.kind === "event_day") return { ok: false, error: "template_kind_unsupported" };
  if (t.status.toUpperCase() !== "APPROVED") return { ok: false, error: "template_not_approved" };
  return { ok: true, template: ours };
}

export type PlatformSent = { orgId: string; messageId: string; at: number };

export const PLATFORM_REPLY_HORIZON_MS = 30 * 24 * 60 * 60 * 1000;
export const PLATFORM_AMBIGUOUS_MS = 24 * 60 * 60 * 1000;

const CLOCK_SKEW_MS = 60_000;

export type Route = { ok: true; orgId: string; messageId: string } | { ok: false; reason: "unknown" | "ambiguous" };

export function routeByLatest(sent: readonly PlatformSent[], at: number): Route {
  const recent = sent.filter((m) => m.at <= at + CLOCK_SKEW_MS && at - m.at <= PLATFORM_REPLY_HORIZON_MS).sort((a, b) => b.at - a.at);
  const latest = recent[0];
  if (!latest) return { ok: false, reason: "unknown" };
  const rival = recent.find((m) => m.orgId !== latest.orgId && latest.at - m.at <= PLATFORM_AMBIGUOUS_MS);
  if (rival) return { ok: false, reason: "ambiguous" };
  return { ok: true, orgId: latest.orgId, messageId: latest.messageId };
}

export function buttonRef(payload: string | null | undefined): string | null {
  return parseButtonId(payload)?.ref ?? null;
}

export function stopTargets(sent: readonly Pick<PlatformSent, "orgId">[]): string[] {
  return [...new Set(sent.map((m) => m.orgId))].sort();
}

export type PlatformAlert = {
  kind: "quality_low" | "template_paused" | "template_disabled" | "account_restricted" | "quality_ok" | "template_back";
  holds: boolean;
  detail: string;
};

const word = (v: unknown) => (typeof v === "string" ? v.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 60) : "");
const objOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function parseAccountAlerts(body: unknown): PlatformAlert[] {
  const out: PlatformAlert[] = [];
  for (const e of listOf(objOf(body).entry)) {
    for (const ch of listOf(objOf(e).changes)) {
      const field = word(objOf(ch).field);
      const v = objOf(objOf(ch).value);
      if (field === "phone_number_quality_update") {
        const event = word(v.event).toUpperCase();
        const quality = word(v.current_quality ?? v.quality ?? v.new_quality_score).toUpperCase();
        const bad = event === "FLAGGED" || event === "DOWNGRADE" || quality === "RED" || quality === "LOW";
        out.push(
          bad
            ? { kind: "quality_low", holds: true, detail: [event, quality, word(v.current_limit)].filter(Boolean).join(" ") }
            : { kind: "quality_ok", holds: false, detail: [event, quality, word(v.current_limit)].filter(Boolean).join(" ") },
        );
      } else if (field === "message_template_status_update") {
        const event = word(v.event).toUpperCase();
        const name = `${word(v.message_template_name)} ${word(v.message_template_language)}`.trim();
        if (event === "PAUSED") out.push({ kind: "template_paused", holds: true, detail: `${event} ${name}`.trim() });
        else if (event === "DISABLED" || event === "REJECTED" || event === "PENDING_DELETION")
          out.push({ kind: "template_disabled", holds: true, detail: `${event} ${name}`.trim() });
        else if (event === "APPROVED" || event === "REINSTATED")
          out.push({ kind: "template_back", holds: false, detail: `${event} ${name}`.trim() });
      } else if (field === "message_template_quality_update") {
        const q = word(v.new_quality_score).toUpperCase();
        const name = `${word(v.message_template_name)} ${word(v.message_template_language)}`.trim();
        if (q === "RED") out.push({ kind: "quality_low", holds: true, detail: `TEMPLATE ${q} ${name}`.trim() });
      } else if (field === "account_update") {
        const event = word(v.event).toUpperCase();
        if (
          event === "DISABLED_UPDATE" ||
          event === "ACCOUNT_RESTRICTION" ||
          event === "ACCOUNT_VIOLATION" ||
          event === "ACCOUNT_DELETED"
        ) {
          out.push({ kind: "account_restricted", holds: true, detail: event });
        }
      }
    }
  }
  return out;
}
