import type { TemplateComponent, TemplateInfo } from "@protocol/domain";
import type { Brand, Letter } from "../mail.ts";

export type SendResult = { ok: true; providerMessageId: string } | { ok: false; retry: boolean; code: string };

export type WhatsAppOutbound =
  | { type: "template"; to: string; name: string; language: string; components: TemplateComponent[] }
  | { type: "buttons"; to: string; body: string; footer?: string; buttons: { id: string; title: string }[] }
  | { type: "text"; to: string; body: string };

export interface WhatsAppChannel {
  readonly provider: string;
  send(m: WhatsAppOutbound): Promise<SendResult>;
  listTemplates(): Promise<{ ok: true; templates: TemplateInfo[] } | { ok: false; code: string }>;
  setWebhook(url: string): Promise<{ ok: true } | { ok: false; code: string }>;
}

export type EmailOutbound = { to: string; brand: Brand; letter: Letter; headers?: Record<string, string> };

export interface EmailChannel {
  readonly provider: string;
  send(m: EmailOutbound): Promise<SendResult>;
}
