import type { TemplateInfo } from "@protocol/domain";
import { sameSecret } from "../secrets.ts";
import { asTemplate, cloudApiBody, errorCode, MAX_TEMPLATE_PAGES, networkFailure, TEMPLATES_PER_PAGE } from "./dialog360.ts";
import type { SendResult, WhatsAppChannel, WhatsAppOutbound } from "./types.ts";

const META_GRAPH = "https://graph.facebook.com";
export const META_GRAPH_VERSION = "v27.0";

type Fetch = typeof fetch;

const META_RATE_LIMIT_CODES = new Set(["130429", "131056", "80007"]);
export type MetaConfig = { token: string; phoneId: string; wabaId?: string | null; version?: string };

export function metaCloud(cfg: MetaConfig, fetcher: Fetch = fetch, timeoutMs = 10_000): WhatsAppChannel {
  const v = cfg.version ?? META_GRAPH_VERSION;
  const call = (method: string, path: string, body?: unknown) =>
    fetcher(`${META_GRAPH}/${v}${path}`, {
      method,
      headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json", accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

  return {
    provider: "meta",

    async send(m: WhatsAppOutbound): Promise<SendResult> {
      let res: Response;
      try {
        res = await call("POST", `/${encodeURIComponent(cfg.phoneId)}/messages`, cloudApiBody(m));
      } catch (e) {
        return networkFailure(e);
      }
      const json = (await res.json().catch(() => null)) as { messages?: { id?: unknown }[] } | null;
      const id = json?.messages?.[0]?.id;
      if (res.ok && typeof id === "string") return { ok: true, providerMessageId: id };
      if (res.ok) return { ok: false, retry: false, code: "no_message_id" };
      const code = errorCode(res.status, json);
      const retry = res.status >= 500 || res.status === 429 || META_RATE_LIMIT_CODES.has(code);
      return { ok: false, retry, code };
    },

    async listTemplates() {
      if (!cfg.wabaId) return { ok: false as const, code: "waba_id_missing" };
      const out: TemplateInfo[] = [];
      const fields = "name,language,status,category,components,parameter_format";
      let path = `/${encodeURIComponent(cfg.wabaId)}/message_templates?fields=${fields}&limit=${TEMPLATES_PER_PAGE}`;
      for (let page = 0; page < MAX_TEMPLATE_PAGES && path; page++) {
        let res: Response;
        try {
          res = await call("GET", path);
        } catch (e) {
          return { ok: false as const, code: networkFailure(e).code };
        }
        const json = (await res.json().catch(() => null)) as {
          data?: unknown[];
          paging?: { cursors?: { after?: string }; next?: string };
        } | null;
        if (!res.ok) return { ok: false as const, code: errorCode(res.status, json) };
        for (const t of json?.data ?? []) {
          const x = asTemplate(t);
          if (x) out.push(x);
        }
        const after = json?.paging?.next ? json.paging.cursors?.after : undefined;
        path = after
          ? `/${encodeURIComponent(cfg.wabaId)}/message_templates?fields=${fields}&limit=${TEMPLATES_PER_PAGE}&after=${encodeURIComponent(after)}`
          : "";
      }
      return { ok: true as const, templates: out };
    },

    async setWebhook() {
      return { ok: false as const, code: "set_in_meta_app" };
    },
  };
}

const enc = new TextEncoder();

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function verifyMetaSignature(appSecret: string, rawBody: string, header: string | null | undefined): Promise<boolean> {
  const m = /^sha256=([0-9a-fA-F]{64})$/.exec((header ?? "").trim());
  if (!m || !appSecret) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = hex(await crypto.subtle.sign("HMAC", key, enc.encode(rawBody)));
  return sameSecret(mac, m[1]!.toLowerCase());
}

export async function metaSignature(appSecret: string, rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `sha256=${hex(await crypto.subtle.sign("HMAC", key, enc.encode(rawBody)))}`;
}

export function metaChallenge(
  query: { mode?: string | null; token?: string | null; challenge?: string | null },
  verifyToken: string | undefined,
): string | null {
  if (!verifyToken || query.mode !== "subscribe" || !query.token || !sameSecret(query.token, verifyToken)) return null;
  const c = query.challenge ?? "";
  return /^[!-~]{1,200}$/.test(c) ? c : null;
}
