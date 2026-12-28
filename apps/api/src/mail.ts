import { eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { canReceiveMail, DEFAULT_BRANDING, isRole, textOn, type Role } from "@protocol/domain";
import type { DB } from "./context.ts";
import type { Env } from "./env.ts";

export type MailResult = "sent" | "skipped" | "failed";
export type Brand = { name: string; primary: string };

const ROLE_AR: Record<Role, string> = {
  admin: "مسؤول الجهة",
  manager: "مدير فعالية",
  coordinator: "منسق",
  door: "موظف الباب",
  client: "العميل",
};

const esc = (x: string) => x.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export const PROTOCOL_BRAND: Brand = { name: DEFAULT_BRANDING.nameAr, primary: DEFAULT_BRANDING.primary };

export async function brandOfOrg(db: DB, orgId: string | null): Promise<Brand> {
  if (!orgId) return PROTOCOL_BRAND;
  const [row] = await db
    .select({ nameAr: s.branding.nameAr, primary: s.branding.primary, orgName: s.organization.name })
    .from(s.organization)
    .leftJoin(s.branding, eq(s.branding.orgId, s.organization.id))
    .where(eq(s.organization.id, orgId));
  if (!row) return PROTOCOL_BRAND;
  const primary = row.primary && /^#[0-9a-f]{6}$/i.test(row.primary) ? row.primary : PROTOCOL_BRAND.primary;
  return { name: row.nameAr || row.orgName || PROTOCOL_BRAND.name, primary };
}

export async function brandOfUser(db: DB, userId: string): Promise<Brand> {
  const [m] = await db.select({ orgId: s.member.organizationId }).from(s.member).where(eq(s.member.userId, userId)).limit(1);
  return brandOfOrg(db, m?.orgId ?? null);
}

export type Letter = {
  subject: string;
  lines: string[];
  button: { label: string; url: string };
  after: string[];
  footer?: { label: string; url: string };
};

function render(brand: Brand, l: Letter): { html: string; text: string } {
  const fg = textOn(brand.primary);
  const p = (x: string) => `<p style="font-size:16px;line-height:1.8;margin:0 0 12px">${esc(x)}</p>`;
  const small = (x: string) => `<p style="font-size:13px;line-height:1.7;color:#6b7280;margin:0 0 6px">${esc(x)}</p>`;
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"></head>
<body style="margin:0;padding:24px 12px;background:#f4f4f5;font-family:Tahoma,Arial,sans-serif;color:#1f2937">
<div dir="rtl" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px;text-align:right">
<h1 style="font-size:20px;margin:0 0 18px;color:${brand.primary}">${esc(brand.name)}</h1>
${l.lines.map(p).join("\n")}
<p style="margin:24px 0"><a href="${esc(l.button.url)}" style="display:inline-block;background:${brand.primary};color:${fg};text-decoration:none;padding:12px 26px;border-radius:8px;font-size:16px;font-weight:bold">${esc(l.button.label)}</a></p>
${l.after.map(small).join("\n")}
${l.footer ? `<p style="font-size:12px;margin:18px 0 0"><a href="${esc(l.footer.url)}" style="color:#6b7280">${esc(l.footer.label)}</a></p>` : ""}
</div></body></html>`;
  const text = [
    brand.name,
    "",
    ...l.lines,
    "",
    `${l.button.label}: ${l.button.url}`,
    "",
    ...l.after,
    ...(l.footer ? ["", `${l.footer.label}: ${l.footer.url}`] : []),
  ].join("\n");
  return { html, text };
}

export const mailReady = (env: Pick<Env, "RESEND_API_KEY" | "MAIL_FROM">): boolean => Boolean(env.RESEND_API_KEY && env.MAIL_FROM);

const RESEND_TIMEOUT_MS = 10_000;

export type MailOutcome = { ok: true; id: string | null } | { ok: false; skipped: boolean; retry: boolean; code: string };

export async function deliverMail(
  env: Env,
  brand: Brand,
  to: string,
  letter: Letter,
  opts: { fromName?: string | null; headers?: Record<string, string> } = {},
): Promise<MailOutcome> {
  if (!mailReady(env)) return { ok: false, skipped: true, retry: false, code: "mail_not_configured" };
  if (!canReceiveMail(to)) return { ok: false, skipped: true, retry: false, code: "address_cannot_receive" };
  const { html, text } = render(brand, letter);
  const fromName = (opts.fromName || brand.name).replace(/["\\\r\n<>]/g, "").trim() || DEFAULT_BRANDING.nameAr;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: `"${fromName}" <${env.MAIL_FROM}>`,
        to: [to],
        ...(env.MAIL_REPLY_TO ? { reply_to: env.MAIL_REPLY_TO } : {}),
        subject: letter.subject,
        html,
        text,
        ...(opts.headers ? { headers: opts.headers } : {}),
      }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => null)) as { id?: unknown } | null;
    if (res.ok) return { ok: true, id: typeof json?.id === "string" ? json.id : null };
    console.error("mail", "failed", res.status);
    return { ok: false, skipped: false, retry: res.status >= 500 || res.status === 429, code: `http_${res.status}` };
  } catch (e) {
    const timeout = (e as Error)?.name === "TimeoutError";
    console.error("mail", "failed", timeout ? "timeout" : "network");
    return { ok: false, skipped: false, retry: true, code: timeout ? "timeout" : "network" };
  }
}

export async function sendMail(env: Env, brand: Brand, to: string, letter: Letter): Promise<MailResult> {
  const r = await deliverMail(env, brand, to, letter);
  return r.ok ? "sent" : r.skipped ? "skipped" : "failed";
}

export function invitationLetter(brand: Brand, inviter: string, role: string, url: string): Letter {
  const roleAr = isRole(role) ? ROLE_AR[role] : role;
  return {
    subject: `دعوة للانضمام إلى ${brand.name}`,
    lines: [
      "السلام عليكم،",
      `دعاك ${inviter} للانضمام إلى فريق ${brand.name} بصفة ${roleAr}.`,
      "افتح الرابط وأنشئ حسابك بهذا البريد، أو سجل الدخول إن كان لديك حساب.",
    ],
    button: { label: "قبول الدعوة", url },
    after: ["الدعوة صالحة سبعة أيام.", "إن لم تكن تتوقع هذه الدعوة فتجاهل هذه الرسالة."],
  };
}

export function confirmLetter(brand: Brand, url: string): Letter {
  return {
    subject: "أكد بريدك",
    lines: ["السلام عليكم،", "أنشئ حساب بهذا البريد. اضغط الزر لتأكيد أن البريد لك، ثم سجل الدخول بكلمة المرور التي اخترتها."],
    button: { label: "تأكيد البريد", url },
    after: ["الرابط صالح أربعا وعشرين ساعة.", "إن لم تنشئ هذا الحساب بنفسك فلا تضغط الزر، وتجاهل هذه الرسالة."],
  };
}

export function resetLetter(brand: Brand, url: string): Letter {
  return {
    subject: "إعادة تعيين كلمة المرور",
    lines: ["السلام عليكم،", "وصلنا طلب لإعادة تعيين كلمة المرور لحسابك. اضغط الزر لاختيار كلمة مرور جديدة."],
    button: { label: "تعيين كلمة مرور جديدة", url },
    after: ["الرابط صالح ساعة واحدة ولمرة واحدة.", "إن لم تطلب ذلك فتجاهل هذه الرسالة، وتبقى كلمة مرورك كما هي."],
  };
}

export function supportAlertLetter(orgName: string, page: string | null, at: number, url: string): Letter {
  const when = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Riyadh",
  }).format(new Date(at));
  return {
    subject: `رسالة دعم جديدة من ${orgName}`,
    lines: [
      `وصلت رسالة جديدة إلى فريق الدعم من مستخدم في ${orgName}.`,
      `الوقت: ${when} (بتوقيت الرياض).${page ? ` الصفحة: ${page}` : ""}`,
      "اقرأ الرسالة وارد عليها من صندوق الدعم.",
    ],
    button: { label: "افتح صندوق الدعم", url },
    after: ["لا تحمل هذه الرسالة نص المحادثة، فقد يكتب المستخدم فيها اسم ضيف."],
  };
}
