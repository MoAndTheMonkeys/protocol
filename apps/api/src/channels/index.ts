import { and, eq } from "drizzle-orm";
import * as s from "@protocol/db";
import type { DB } from "../context.ts";
import type { Env } from "../env.ts";
import { deliverMail } from "../mail.ts";
import { newId } from "../ids.ts";
import { unseal } from "../secrets.ts";
import { dialog360, type Dialog360Mode } from "./dialog360.ts";
import { fakeEmail, fakeWhatsApp } from "./fake.ts";
import { resolveSender, type SenderFor } from "./platform.ts";
import type { EmailChannel, EmailOutbound, SendResult, WhatsAppChannel } from "./types.ts";

export type { EmailChannel, WhatsAppChannel } from "./types.ts";
export type Connection = typeof s.channelConnection.$inferSelect;

export const fakeAllowed = (env: Env) => env.ENVIRONMENT === "staging";

export async function connectionOf(db: DB, orgId: string, channel: "whatsapp" | "email"): Promise<Connection | null> {
  const [c] = await db
    .select()
    .from(s.channelConnection)
    .where(and(eq(s.channelConnection.orgId, orgId), eq(s.channelConnection.channel, channel)));
  return c ?? null;
}

const outboxOf = (db: DB, orgId: string) => async (payload: unknown) => {
  await db.insert(s.fakeOutbox).values({ id: newId(), orgId, payload: JSON.stringify(payload), at: Date.now() });
};

export async function whatsappOf(
  env: Env,
  db: DB,
  conn: Connection | null,
): Promise<{ ok: true; channel: WhatsAppChannel } | { ok: false; code: string }> {
  if (!conn) return { ok: false, code: "channel_not_connected" };
  if (conn.provider === "fake")
    return fakeAllowed(env) ? { ok: true, channel: fakeWhatsApp(outboxOf(db, conn.orgId)) } : { ok: false, code: "channel_not_connected" };
  if (conn.provider !== "360dialog" || !conn.apiKeyEnc) return { ok: false, code: "channel_not_connected" };
  if (!env.CHANNEL_KEYS_SECRET) return { ok: false, code: "channel_secret_missing" };
  try {
    const key = await unseal(env.CHANNEL_KEYS_SECRET, conn.apiKeyEnc, conn.orgId);
    return { ok: true, channel: dialog360(key, (conn.mode === "sandbox" ? "sandbox" : "production") as Dialog360Mode) };
  } catch {
    return { ok: false, code: "channel_key_unreadable" };
  }
}

export async function senderFor(env: Env, db: DB, orgId: string, conn?: Connection | null): Promise<SenderFor> {
  const own = conn === undefined ? await connectionOf(db, orgId, "whatsapp") : conn;
  return resolveSender(env, db, orgId, { connected: Boolean(own), resolve: () => whatsappOf(env, db, own) });
}

export function mailAllowed(env: Env, to: string): boolean {
  const rule = env.GUEST_MAIL_ONLY_TO?.trim();
  if (!rule) return true;
  return rule.split(",").some((pattern) => {
    const re = new RegExp(
      "^" +
        pattern
          .trim()
          .toLowerCase()
          .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
          .replace(/\*/g, "[^@]*") +
        "$",
    );
    return re.test(to.trim().toLowerCase());
  });
}

export function emailOf(env: Env, db: DB, orgId: string, conn: Connection | null): EmailChannel {
  if (conn?.provider === "fake" && fakeAllowed(env)) return fakeEmail(outboxOf(db, orgId));
  return {
    provider: "resend",
    async send(m: EmailOutbound): Promise<SendResult> {
      if (!mailAllowed(env, m.to)) return { ok: false, retry: false, code: "address_not_allowed_here" };
      const r = await deliverMail(env, m.brand, m.to, m.letter, { fromName: conn?.senderName, headers: m.headers });
      if (r.ok) return { ok: true, providerMessageId: r.id ?? `resend.${newId()}` };
      return { ok: false, retry: r.retry, code: r.code };
    },
  };
}
