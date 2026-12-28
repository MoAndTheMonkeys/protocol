import { scrubUrl } from "./privacy.ts";

export const SUPPORT_TOPICS = ["import", "invitations", "team", "other"] as const;
export type SupportTopic = (typeof SUPPORT_TOPICS)[number];

export const SUPPORT_BODY_MAX = 2000;
export const SUPPORT_SCREENSHOT_MAX = 1_400_000;
export const SUPPORT_ALERT_QUIET_MS = 10 * 60_000;

export type SupportMessageInput = {
  body: string;
  topic: SupportTopic | null;
  page: string | null;
  appVersion: string | null;
  screenshot: string | null;
};

export function isSupportTopic(value: unknown): value is SupportTopic {
  return typeof value === "string" && (SUPPORT_TOPICS as readonly string[]).includes(value);
}

const MAX_PAGE_CHARS = 200;
const SCREENSHOT = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export function cleanSupportMessage(raw: unknown): { ok: true; value: SupportMessageInput } | { ok: false; error: string } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const body = typeof r.body === "string" ? r.body.replace(/\r\n?/g, "\n").trim() : "";
  if (body.length > SUPPORT_BODY_MAX) return { ok: false, error: "body_too_long" };
  const topic = r.topic === undefined || r.topic === null ? null : isSupportTopic(r.topic) ? r.topic : undefined;
  if (topic === undefined) return { ok: false, error: "topic_invalid" };
  let screenshot: string | null = null;
  if (r.screenshot !== undefined && r.screenshot !== null && r.screenshot !== "") {
    if (typeof r.screenshot !== "string" || !SCREENSHOT.test(r.screenshot)) return { ok: false, error: "screenshot_invalid" };
    if (r.screenshot.length > SUPPORT_SCREENSHOT_MAX) return { ok: false, error: "screenshot_too_large" };
    screenshot = r.screenshot;
  }
  if (!body && !topic && !screenshot) return { ok: false, error: "empty" };
  const page = typeof r.page === "string" && r.page.startsWith("/") ? scrubUrl(r.page).slice(0, MAX_PAGE_CHARS) : null;
  const appVersion = typeof r.appVersion === "string" && /^[\w.+-]{1,40}$/.test(r.appVersion) ? r.appVersion : null;
  return { ok: true, value: { body, topic, page, appVersion, screenshot } };
}

export function screenshotParts(dataUrl: string): { type: string; base64: string } | null {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(dataUrl);
  return m ? { type: m[1]!, base64: m[2]! } : null;
}

const TWO_WORD_FIRST_NAME_STARTS = new Set(["عبد", "ابو", "أبو", "abdul", "abd", "abu"]);

export function firstName(full: string | null | undefined): string {
  const words = (full ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return "";
  if (words.length > 1 && TWO_WORD_FIRST_NAME_STARTS.has(words[0]!.toLowerCase())) return `${words[0]} ${words[1]}`;
  return words[0]!;
}

export function shouldAlertSupport(
  previousUserMessageAt: number | null | undefined,
  now: number,
  quietMs = SUPPORT_ALERT_QUIET_MS,
): boolean {
  if (previousUserMessageAt === null || previousUserMessageAt === undefined) return true;
  return now - previousUserMessageAt >= quietMs;
}

export function previewOf(body: string, max = 80): string {
  const one = body.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

export type OrgHealthInput = { members: number; pendingInvites: number; lastActivityAt: number | null };
export type OrgHealth = "waiting_admin" | "active" | "quiet";
export const ORG_QUIET_AFTER_MS = 14 * 24 * 60 * 60_000;

export function orgHealth(o: OrgHealthInput, now: number): OrgHealth {
  if (o.members === 0) return "waiting_admin";
  if (o.lastActivityAt !== null && now - o.lastActivityAt < ORG_QUIET_AFTER_MS) return "active";
  return "quiet";
}

export function orgSlug(nameEn: string | null | undefined, tail: string): string {
  const base = (nameEn ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const t =
    tail
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 8) || "org";
  return base ? `${base}-${t}` : `org-${t}`;
}

export function cleanOrgInput(
  raw: unknown,
): { ok: true; nameAr: string; nameEn: string | null; adminEmail: string } | { ok: false; error: string } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const one = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
  const nameAr = one(r.nameAr, 120);
  const nameEn = one(r.nameEn, 120) || null;
  const adminEmail = one(r.adminEmail, 200).toLowerCase();
  if (!nameAr) return { ok: false, error: "name_required" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) return { ok: false, error: "email_invalid" };
  return { ok: true, nameAr, nameEn, adminEmail };
}
