import type { TemplateInfo } from "./invitations.ts";
import { cleanTime } from "./sessions.ts";

export const AUTO_RULES = ["invite", "remind", "fallback", "details"] as const;
export type AutoRule = (typeof AUTO_RULES)[number];
export const isAutoRule = (v: unknown): v is AutoRule => typeof v === "string" && (AUTO_RULES as readonly string[]).includes(v);

export type ReminderStep = { kind: "days_before"; days: number } | { kind: "hours_after"; hours: number };
export const MAX_REMINDER_STEPS = 3;
export const REMINDER_HOUR = "10:00";

export type AutoConfig = {
  invite: { on: boolean; channel: "whatsapp" | "email" };
  remind: { on: boolean; steps: ReminderStep[] };
  fallback: { on: boolean; hours: number };
  details: { on: boolean; hours: number; mapUrl: string | null };
  template: TemplateInfo | null;
  detailsTemplate: TemplateInfo | null;
  eventLimit: number | null;
};

export const DEFAULT_AUTO_CONFIG: AutoConfig = {
  invite: { on: false, channel: "whatsapp" },
  remind: { on: false, steps: [{ kind: "days_before", days: 2 }] },
  fallback: { on: false, hours: 6 },
  details: { on: false, hours: 24, mapUrl: null },
  template: null,
  detailsTemplate: null,
  eventLimit: null,
};

export type AutoOrgSettings = { quietStart: string; quietEnd: string; dailyLimit: number; paused: boolean };
export const DEFAULT_AUTO_ORG: AutoOrgSettings = { quietStart: "22:00", quietEnd: "08:00", dailyLimit: 2000, paused: false };

export const anyRuleOn = (c: AutoConfig) => c.invite.on || c.remind.on || c.fallback.on || c.details.on;

export const rulesOff = (c: AutoConfig): AutoConfig => ({
  ...c,
  invite: { ...c.invite, on: false },
  remind: { ...c.remind, on: false },
  fallback: { ...c.fallback, on: false },
  details: { ...c.details, on: false },
});

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const intIn = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null;

export type AutoConfigError =
  "steps_invalid" | "steps_too_many" | "hours_invalid" | "map_url_invalid" | "limit_invalid" | "channel_invalid" | "template_invalid";

export const stepId = (s: ReminderStep): string => (s.kind === "days_before" ? `d${s.days}` : `h${s.hours}`);

function cleanTemplate(v: unknown): TemplateInfo | null | "bad" {
  if (v === null || v === undefined) return null;
  const t = obj(v);
  if (typeof t.name !== "string" || !t.name || t.name.length > 200 || typeof t.language !== "string" || t.language.length > 20)
    return "bad";
  return {
    name: t.name,
    language: t.language,
    status: String(t.status ?? ""),
    category: String(t.category ?? ""),
    body: String(t.body ?? "").slice(0, 2000),
    buttons: Array.isArray(t.buttons)
      ? (t.buttons as unknown[]).slice(0, 10).map((b) => ({
          type: String(obj(b).type ?? ""),
          ...(obj(b).text ? { text: String(obj(b).text) } : {}),
          ...(obj(b).url ? { url: String(obj(b).url) } : {}),
        }))
      : [],
    namedParams: Boolean(t.namedParams),
  };
}

export function cleanAutoConfig(input: unknown): { ok: true; config: AutoConfig } | { ok: false; error: AutoConfigError } {
  const r = obj(input);
  const d = DEFAULT_AUTO_CONFIG;
  const inv = obj(r.invite);
  const channel = inv.channel === undefined ? d.invite.channel : inv.channel;
  if (channel !== "whatsapp" && channel !== "email") return { ok: false, error: "channel_invalid" };

  const rem = obj(r.remind);
  const rawSteps = rem.steps === undefined ? d.remind.steps : rem.steps;
  if (!Array.isArray(rawSteps)) return { ok: false, error: "steps_invalid" };
  if (rawSteps.length > MAX_REMINDER_STEPS) return { ok: false, error: "steps_too_many" };
  const steps: ReminderStep[] = [];
  for (const raw of rawSteps) {
    const s = obj(raw);
    if (s.kind === "days_before") {
      const days = intIn(s.days, 1, 60);
      if (days === null) return { ok: false, error: "steps_invalid" };
      steps.push({ kind: "days_before", days });
    } else if (s.kind === "hours_after") {
      const hours = intIn(s.hours, 1, 336);
      if (hours === null) return { ok: false, error: "steps_invalid" };
      steps.push({ kind: "hours_after", hours });
    } else return { ok: false, error: "steps_invalid" };
  }
  const unique = steps.filter((s, i) => steps.findIndex((x) => stepId(x) === stepId(s)) === i);

  const fb = obj(r.fallback);
  const fbHours = fb.hours === undefined ? d.fallback.hours : intIn(fb.hours, 1, 72);
  const det = obj(r.details);
  const detHours = det.hours === undefined ? d.details.hours : intIn(det.hours, 1, 168);
  if (fbHours === null || detHours === null) return { ok: false, error: "hours_invalid" };
  let mapUrl: string | null = null;
  if (det.mapUrl !== undefined && det.mapUrl !== null && String(det.mapUrl).trim() !== "") {
    const u = String(det.mapUrl).trim();
    if (u.length > 500 || !/^https:\/\/[^\s<>"]+$/.test(u)) return { ok: false, error: "map_url_invalid" };
    mapUrl = u;
  }
  let eventLimit: number | null = null;
  if (r.eventLimit !== undefined && r.eventLimit !== null && r.eventLimit !== "") {
    eventLimit = intIn(r.eventLimit, 1, 20000);
    if (eventLimit === null) return { ok: false, error: "limit_invalid" };
  }
  const template = cleanTemplate(r.template);
  const detailsTemplate = cleanTemplate(r.detailsTemplate);
  if (template === "bad" || detailsTemplate === "bad") return { ok: false, error: "template_invalid" };
  return {
    ok: true,
    config: {
      invite: { on: inv.on === true, channel },
      remind: { on: rem.on === true && unique.length > 0, steps: unique },
      fallback: { on: fb.on === true, hours: fbHours },
      details: { on: det.on === true, hours: detHours, mapUrl },
      template,
      detailsTemplate,
      eventLimit,
    },
  };
}

export function readAutoConfig(json: string | null | undefined): AutoConfig {
  if (!json) return DEFAULT_AUTO_CONFIG;
  try {
    const r = cleanAutoConfig(JSON.parse(json));
    return r.ok ? r.config : DEFAULT_AUTO_CONFIG;
  } catch {
    return DEFAULT_AUTO_CONFIG;
  }
}

export function cleanAutoOrg(
  input: unknown,
): { ok: true; settings: AutoOrgSettings } | { ok: false; error: "quiet_invalid" | "limit_invalid" } {
  const r = obj(input);
  const d = DEFAULT_AUTO_ORG;
  const quietStart = r.quietStart === undefined ? d.quietStart : cleanTime(r.quietStart);
  const quietEnd = r.quietEnd === undefined ? d.quietEnd : cleanTime(r.quietEnd);
  if (!quietStart || !quietEnd) return { ok: false, error: "quiet_invalid" };
  const dailyLimit = r.dailyLimit === undefined ? d.dailyLimit : intIn(r.dailyLimit, 1, 100000);
  if (dailyLimit === null) return { ok: false, error: "limit_invalid" };
  return { ok: true, settings: { quietStart, quietEnd, dailyLimit, paused: r.paused === true } };
}

export function readAutoOrg(json: string | null | undefined): AutoOrgSettings {
  if (!json) return DEFAULT_AUTO_ORG;
  try {
    const r = cleanAutoOrg(JSON.parse(json));
    return r.ok ? r.settings : DEFAULT_AUTO_ORG;
  } catch {
    return DEFAULT_AUTO_ORG;
  }
}
