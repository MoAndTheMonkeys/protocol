import type { TemplateButton, TemplateInfo } from "@protocol/domain";
import type { SendResult, WhatsAppChannel, WhatsAppOutbound } from "./types.ts";

export type Dialog360Mode = "production" | "sandbox";
export const DIALOG360 = {
  production: {
    base: "https://waba-v2.360dialog.io",
    messages: "/messages",
    templates: "/message_templates",
    webhook: "/v1/configs/webhook",
  },
  sandbox: {
    base: "https://waba-sandbox.360dialog.io/v1",
    messages: "/messages",
    templates: "/configs/templates",
    webhook: "/configs/webhook",
  },
} as const;

type Fetch = typeof fetch;

const MAX_REPLY_BUTTONS = 3;
const MAX_REPLY_BUTTON_ID = 256;
const MAX_REPLY_BUTTON_TITLE = 20;
const MAX_INTERACTIVE_BODY = 1024;
const MAX_INTERACTIVE_FOOTER = 60;
const MAX_TEXT_BODY = 4096;
export const MAX_TEMPLATE_PAGES = 5;
export const TEMPLATES_PER_PAGE = 100;

export const networkFailure = (e: unknown) => ({
  ok: false as const,
  retry: true,
  code: (e as Error)?.name === "TimeoutError" ? "timeout" : "network",
});

export function cloudApiBody(m: WhatsAppOutbound): Record<string, unknown> {
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to: m.to };
  if (m.type === "template") {
    return {
      ...base,
      type: "template",
      template: { name: m.name, language: { code: m.language }, ...(m.components.length ? { components: m.components } : {}) },
    };
  }
  if (m.type === "buttons") {
    return {
      ...base,
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: m.body.slice(0, MAX_INTERACTIVE_BODY) },
        ...(m.footer ? { footer: { text: m.footer.slice(0, MAX_INTERACTIVE_FOOTER) } } : {}),
        action: {
          buttons: m.buttons.slice(0, MAX_REPLY_BUTTONS).map((b) => ({
            type: "reply",
            reply: { id: b.id.slice(0, MAX_REPLY_BUTTON_ID), title: b.title.slice(0, MAX_REPLY_BUTTON_TITLE) },
          })),
        },
      },
    };
  }
  return { ...base, type: "text", text: { body: m.body.slice(0, MAX_TEXT_BODY), preview_url: true } };
}

export function errorCode(status: number, json: unknown): string {
  const j = (json ?? {}) as { error?: unknown; errors?: unknown; meta?: { developer_message?: unknown } };
  const e = j.error;
  if (e && typeof e === "object" && "code" in e && (typeof e.code === "number" || typeof e.code === "string")) return String(e.code);
  const first = Array.isArray(j.errors) ? (j.errors[0] as { code?: unknown } | undefined) : undefined;
  if (first && (typeof first.code === "number" || typeof first.code === "string")) return String(first.code);
  return `http_${status}`;
}

export const asTemplate = (raw: unknown): TemplateInfo | null => {
  const t = (raw ?? {}) as Record<string, unknown>;
  if (typeof t.name !== "string") return null;
  const components = Array.isArray(t.components) ? (t.components as Record<string, unknown>[]) : [];
  const body = components.find((c) => String(c.type).toUpperCase() === "BODY");
  const buttons = components.find((c) => String(c.type).toUpperCase() === "BUTTONS");
  return {
    name: t.name,
    language: typeof t.language === "string" ? t.language : "",
    status: typeof t.status === "string" ? t.status : "",
    category: typeof t.category === "string" ? t.category : "",
    body: typeof body?.text === "string" ? body.text : "",
    buttons: (Array.isArray(buttons?.buttons) ? (buttons.buttons as Record<string, unknown>[]) : []).map((b): TemplateButton => ({
      type: String(b.type ?? ""),
      text: typeof b.text === "string" ? b.text : undefined,
      url: typeof b.url === "string" ? b.url : undefined,
    })),
    namedParams: String(t.parameter_format ?? "").toUpperCase() === "NAMED",
  };
};

export function dialog360(apiKey: string, mode: Dialog360Mode, fetcher: Fetch = fetch, timeoutMs = 10_000): WhatsAppChannel {
  const cfg = DIALOG360[mode];
  const call = (method: string, path: string, body?: unknown) =>
    fetcher(cfg.base + path, {
      method,
      headers: { "D360-API-KEY": apiKey, "content-type": "application/json", accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

  return {
    provider: "360dialog",

    async send(m: WhatsAppOutbound): Promise<SendResult> {
      let res: Response;
      try {
        res = await call("POST", cfg.messages, cloudApiBody(m));
      } catch (e) {
        return networkFailure(e);
      }
      const json = (await res.json().catch(() => null)) as { messages?: { id?: unknown }[] } | null;
      const id = json?.messages?.[0]?.id;
      if (res.ok && typeof id === "string") return { ok: true, providerMessageId: id };
      if (res.ok) return { ok: false, retry: false, code: "no_message_id" };
      const sandboxQuotaSpent = res.status === 429 && mode === "sandbox";
      const retry = res.status >= 500 || (res.status === 429 && !sandboxQuotaSpent);
      return { ok: false, retry, code: errorCode(res.status, json) };
    },

    async listTemplates() {
      const out: TemplateInfo[] = [];
      let path: string = mode === "production" ? `${cfg.templates}?limit=${TEMPLATES_PER_PAGE}` : cfg.templates;
      for (let page = 0; page < MAX_TEMPLATE_PAGES && path; page++) {
        let res: Response;
        try {
          res = await call("GET", path);
        } catch (e) {
          return { ok: false as const, code: networkFailure(e).code };
        }
        const json = (await res.json().catch(() => null)) as {
          data?: unknown[];
          waba_templates?: unknown[];
          paging?: { cursors?: { after?: string }; next?: string };
        } | null;
        if (!res.ok) return { ok: false as const, code: errorCode(res.status, json) };
        for (const t of json?.data ?? json?.waba_templates ?? []) {
          const x = asTemplate(t);
          if (x) out.push(x);
        }
        const after = json?.paging?.next ? json.paging.cursors?.after : undefined;
        path = mode === "production" && after ? `${cfg.templates}?limit=${TEMPLATES_PER_PAGE}&after=${encodeURIComponent(after)}` : "";
      }
      return { ok: true as const, templates: out };
    },

    async setWebhook(url: string) {
      let res: Response;
      try {
        res = await call("POST", cfg.webhook, { url });
      } catch (e) {
        return { ok: false as const, code: networkFailure(e).code };
      }
      if (res.ok) return { ok: true as const };
      const json = await res.json().catch(() => null);
      return { ok: false as const, code: errorCode(res.status, json) };
    },
  };
}
