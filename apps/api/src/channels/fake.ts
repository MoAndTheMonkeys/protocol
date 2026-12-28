import { WA_HELD, WA_MARKETING_OFF, type TemplateInfo } from "@protocol/domain";
import type { EmailChannel, EmailOutbound, SendResult, WhatsAppChannel, WhatsAppOutbound } from "./types.ts";

export type Record = (payload: unknown) => Promise<void> | void;

export const FAKE_TEMPLATES: TemplateInfo[] = [
  {
    name: "protocol_invitation_test",
    language: "ar",
    status: "APPROVED",
    category: "MARKETING",
    body: "تتشرف الجهة بدعوة {{1}} لحضور {{2}}. للرد وتحديد عدد المقاعد: {{3}}",
    buttons: [
      { type: "QUICK_REPLY", text: "سأحضر" },
      { type: "QUICK_REPLY", text: "أعتذر" },
      { type: "QUICK_REPLY", text: "إيقاف الرسائل" },
    ],
    namedParams: false,
  },
  {
    name: "protocol_pending_test",
    language: "ar",
    status: "PENDING",
    category: "MARKETING",
    body: "{{1}}",
    buttons: [],
    namedParams: false,
  },
];

const WA_UNDELIVERABLE = "131026";

let counter = 0;
const fakeId = (prefix: string) =>
  `${prefix}.fake.${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export function fakeFailure(to: string): { ok: false; retry: boolean; code: string } | null {
  if (to.endsWith("0599")) return { ok: false, retry: false, code: WA_UNDELIVERABLE };
  if (to.endsWith("0598")) return { ok: false, retry: true, code: "http_503" };
  if (to.endsWith("0597")) return { ok: false, retry: false, code: WA_HELD };
  if (to.endsWith("0596")) return { ok: false, retry: false, code: WA_MARKETING_OFF };
  return null;
}

function outcome(to: string, prefix: string): SendResult {
  return fakeFailure(to) ?? { ok: true, providerMessageId: fakeId(prefix) };
}

export function fakeWhatsApp(record: Record): WhatsAppChannel {
  return {
    provider: "fake",
    async send(m: WhatsAppOutbound) {
      const r = outcome(m.to, "wamid");
      await record({ channel: "whatsapp", ...m, result: r });
      return r;
    },
    async listTemplates() {
      return { ok: true as const, templates: FAKE_TEMPLATES };
    },
    async setWebhook(url: string) {
      await record({ channel: "whatsapp", setWebhook: url });
      return { ok: true as const };
    },
  };
}

export function fakeEmail(record: Record): EmailChannel {
  return {
    provider: "fake",
    async send(m: EmailOutbound) {
      const r = outcome(m.to.split("@")[0] ?? "", "mail");
      await record({
        channel: "email",
        to: m.to,
        subject: m.letter.subject,
        lines: m.letter.lines,
        button: m.letter.button,
        footer: m.letter.footer,
        headers: m.headers,
        result: r,
      });
      return r;
    },
  };
}
