import { GUEST_SEATS_LIMIT, latinDigits, normalizeArabic, normalizePhone, isValidPhone } from "./normalize.ts";
import type { Status } from "./status.ts";

export const CHANNELS = ["whatsapp", "email"] as const;
export type Channel = (typeof CHANNELS)[number];
export const isChannel = (v: unknown): v is Channel => typeof v === "string" && (CHANNELS as readonly string[]).includes(v);

export const MESSAGE_KINDS = ["invitation", "reminder"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const MESSAGE_STATES = ["prepared", "queued", "sending", "sent", "delivered", "read", "answered", "failed"] as const;
export type MessageState = (typeof MESSAGE_STATES)[number];
const FORWARD_ORDER: Record<MessageState, number> = {
  prepared: 0,
  queued: 0,
  sending: 1,
  sent: 2,
  delivered: 3,
  read: 4,
  answered: 5,
  failed: -1,
};

export function nextState(current: MessageState, reported: MessageState): MessageState {
  if (reported === "failed") return current === "delivered" || current === "read" || current === "answered" ? current : "failed";
  if (current === "failed") return reported === "queued" || reported === "sending" ? current : reported;
  return FORWARD_ORDER[reported] > FORWARD_ORDER[current] ? reported : current;
}

export function waNumber(input: string | null | undefined): string | null {
  if (!input) return null;
  const raw = latinDigits(String(input)).trim();
  const bareWhatsAppId = /^\d{10,15}$/.test(raw) && !raw.startsWith("0");
  if (bareWhatsAppId) {
    if (raw.startsWith("966")) return waNumber("+" + raw);
    return raw;
  }
  const p = normalizePhone(raw);
  if (!isValidPhone(p)) return null;
  if (p.startsWith("+")) return p.slice(1);
  if (p.startsWith("0")) return "966" + p.slice(1);
  return null;
}

export function emailKey(input: string | null | undefined): string | null {
  const e = (input ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

export type Answer = "attend" | "decline";
export type ReplyMeaning = Answer | "stop" | "unclear";

const PUNCTUATION_SYMBOLS_AND_EMOJI_PARTS = /[\p{P}\p{S}\p{Extended_Pictographic}]|\u200D|\uFE0F/gu;

export const cleanReply = (text: string) =>
  normalizeArabic(text).replace(PUNCTUATION_SYMBOLS_AND_EMOJI_PARTS, " ").replace(/\s+/g, " ").trim();

const ATTEND = ["سأحضر", "سوف احضر", "ساحضر", "احضر", "حاضر", "سنحضر", "نعم ساحضر", "attend", "i will attend", "yes i will attend"];
const DECLINE = ["أعتذر", "اعتذر", "معتذر", "اعتذر عن الحضور", "لن احضر", "لا استطيع الحضور", "decline", "i decline", "regrets"];
const STOP = [
  "إيقاف",
  "ايقاف",
  "إيقاف الرسائل",
  "ايقاف الرسائل",
  "أوقف",
  "اوقف",
  "اوقف الرسائل",
  "توقف",
  "الغاء الاشتراك",
  "إلغاء الاشتراك",
  "stop",
  "unsubscribe",
  "stop messages",
];
const set = (words: string[]) => new Set(words.map(cleanReply));
const ATTEND_SET = set(ATTEND);
const DECLINE_SET = set(DECLINE);
const STOP_SET = set(STOP);

export function isStopWord(text: string): boolean {
  return STOP_SET.has(cleanReply(text));
}

export function parseReply(text: string | null | undefined): ReplyMeaning {
  const t = cleanReply(text ?? "");
  if (!t) return "unclear";
  if (STOP_SET.has(t)) return "stop";
  if (ATTEND_SET.has(t)) return "attend";
  if (DECLINE_SET.has(t)) return "decline";
  return "unclear";
}

const BUTTON_MEANING_CODE: Record<ReplyMeaning & string, string> = { attend: "a", decline: "d", stop: "s", unclear: "" };
const REF_RE = /^[A-Za-z0-9_-]{16,64}$/;

export function isMessageRef(ref: unknown): ref is string {
  return typeof ref === "string" && REF_RE.test(ref);
}

export function buttonId(meaning: Answer | "stop", ref: string): string {
  if (!isMessageRef(ref)) throw new Error("bad_ref");
  return `p1:${BUTTON_MEANING_CODE[meaning]}:${ref}`;
}

export function parseButtonId(id: string | null | undefined): { meaning: Answer | "stop"; ref: string } | null {
  const m = /^p1:([ads]):([A-Za-z0-9_-]{16,64})$/.exec(id ?? "");
  if (!m) return null;
  const meaning = m[1] === "a" ? "attend" : m[1] === "d" ? "decline" : "stop";
  return { meaning, ref: m[2]! };
}

export type AnswerGuest = { status: Status; seats: number; sessionId?: string | null };
export type AnswerPatch = { status?: Status; seats?: number; sessionId?: string };

export function answerPatch(
  guest: AnswerGuest,
  answer: Answer,
  seats: number | null | undefined,
  seatsMax: number,
  session?: { id: string | null | undefined; allowed: readonly string[] },
): { ok: true; patch: AnswerPatch } | { ok: false; error: "seats_out_of_range" | "session_invalid" } {
  const patch: AnswerPatch = {};
  if (answer === "decline") {
    if (guest.status !== "declined") patch.status = "declined";
    return { ok: true, patch };
  }
  if (seats !== null && seats !== undefined) {
    const max = Math.max(1, Math.min(GUEST_SEATS_LIMIT, seatsMax));
    if (!Number.isInteger(seats) || seats < 1 || seats > max) return { ok: false, error: "seats_out_of_range" };
    if (seats !== guest.seats) patch.seats = seats;
  }
  const sid = session?.id;
  if (sid !== null && sid !== undefined) {
    if (!session!.allowed.includes(sid)) return { ok: false, error: "session_invalid" };
    if (sid !== guest.sessionId) patch.sessionId = sid;
  }
  if (guest.status !== "confirmed") patch.status = "confirmed";
  return { ok: true, patch };
}

export const ANSWER_NOTE_MAX = 500;
const CONTROLS_EXCEPT_TAB_AND_LINE_FEED = /[^\P{Cc}\t\n\u0080-\u009F]/gu;

export function cleanAnswerNote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw
    .replace(CONTROLS_EXCEPT_TAB_AND_LINE_FEED, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return s ? s.slice(0, ANSWER_NOTE_MAX).trim() : null;
}

export type TemplateValues = { guestName: string; eventName: string; answerUrl: string; token: string };
export const NAMED_PARAMS = { guest_name: "guestName", event_name: "eventName", answer_link: "answerUrl" } as const;
export const POSITIONAL_PARAMS: readonly (keyof TemplateValues)[] = ["guestName", "eventName", "answerUrl"];

export type TemplateButton = { type: string; text?: string; url?: string };
export type TemplateInfo = {
  name: string;
  language: string;
  status: string;
  category: string;
  body: string;
  buttons: TemplateButton[];
  namedParams: boolean;
};

export type TemplateCheck = { ok: true } | { ok: false; error: string };

const placeholders = (text: string) => [...text.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)].map((m) => m[1]!);

export function checkTemplate(t: TemplateInfo): TemplateCheck {
  if (t.status.toUpperCase() !== "APPROVED") return { ok: false, error: "template_not_approved" };
  const ph = placeholders(t.body);
  if (t.namedParams) {
    if (ph.some((p) => !(p in NAMED_PARAMS))) return { ok: false, error: "template_params_unsupported" };
  } else {
    const nums = ph.map(Number);
    if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > POSITIONAL_PARAMS.length))
      return { ok: false, error: "template_params_unsupported" };
  }
  for (const b of t.buttons) {
    if (b.type.toUpperCase() === "URL" && b.url && placeholders(b.url).length > 1)
      return { ok: false, error: "template_params_unsupported" };
  }
  return { ok: true };
}

type Param = { type: "text"; text: string; parameter_name?: string } | { type: "payload"; payload: string };
export type TemplateComponent =
  { type: "body"; parameters: Param[] } | { type: "button"; sub_type: "quick_reply" | "url"; index: string; parameters: Param[] };

export function templateComponents(t: TemplateInfo, v: TemplateValues, ref: string): TemplateComponent[] {
  const out: TemplateComponent[] = [];
  const ph = placeholders(t.body);
  if (ph.length) {
    const parameters: Param[] = t.namedParams
      ? [...new Set(ph)].map((name) => ({
          type: "text" as const,
          parameter_name: name,
          text: v[NAMED_PARAMS[name as keyof typeof NAMED_PARAMS]],
        }))
      : ph.map((p) => ({ type: "text" as const, text: v[POSITIONAL_PARAMS[Number(p) - 1]!] }));
    out.push({ type: "body", parameters });
  }
  t.buttons.forEach((b, index) => {
    const type = b.type.toUpperCase();
    if (type === "QUICK_REPLY") {
      const meaning = parseReply(b.text);
      if (meaning === "unclear") return;
      out.push({
        type: "button",
        sub_type: "quick_reply",
        index: String(index),
        parameters: [{ type: "payload", payload: buttonId(meaning, ref) }],
      });
    } else if (type === "URL" && b.url && placeholders(b.url).length === 1) {
      out.push({ type: "button", sub_type: "url", index: String(index), parameters: [{ type: "text", text: v.token }] });
    }
  });
  return out;
}

export function addressName(honorific: string | null | undefined, name: string): string {
  return [honorific?.trim(), name.trim()].filter(Boolean).join(" ");
}

export type HookEvent =
  | { kind: "status"; providerId: string; state: MessageState; at: number; errorCode: string | null }
  | { kind: "button"; providerId: string; from: string; payload: string | null; text: string; contextId: string | null; at: number }
  | { kind: "text"; providerId: string; from: string; text: string; contextId: string | null; at: number }
  | { kind: "other"; providerId: string; from: string; contextId: string | null; at: number };

const STATUS_MAP: Record<string, MessageState> = { sent: "sent", delivered: "delivered", read: "read", failed: "failed" };
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" ? v : typeof v === "number" ? String(v) : null);
const MAX_TEXT_REPLY_CHARS = 1000;
const unixSecondsToMs = (v: unknown, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n * 1000 : fallback;
};

export function parseWebhook(body: unknown, now = Date.now()): HookEvent[] {
  const values: Record<string, unknown>[] = [];
  const root = obj(body);
  for (const e of arr(root.entry)) for (const ch of arr(obj(e).changes)) values.push(obj(obj(ch).value));
  if (!values.length && (root.messages || root.statuses)) values.push(root);
  const out: HookEvent[] = [];
  for (const v of values) {
    for (const st of arr(v.statuses)) {
      const s = obj(st);
      const providerId = str(s.id);
      const state = STATUS_MAP[str(s.status) ?? ""];
      if (!providerId || !state) continue;
      const code = str(obj(arr(s.errors)[0]).code);
      out.push({ kind: "status", providerId, state, at: unixSecondsToMs(s.timestamp, now), errorCode: code });
    }
    for (const mm of arr(v.messages)) {
      const m = obj(mm);
      const providerId = str(m.id);
      const from = str(m.from);
      if (!providerId || !from) continue;
      const at = unixSecondsToMs(m.timestamp, now);
      const contextId = str(obj(m.context).id);
      const type = str(m.type);
      if (type === "interactive") {
        const i = obj(m.interactive);
        const br = obj(i.button_reply);
        if (str(i.type) === "button_reply" && str(br.id)) {
          out.push({ kind: "button", providerId, from, payload: str(br.id), text: str(br.title) ?? "", contextId, at });
          continue;
        }
      } else if (type === "button") {
        const b = obj(m.button);
        out.push({ kind: "button", providerId, from, payload: str(b.payload), text: str(b.text) ?? "", contextId, at });
        continue;
      } else if (type === "text") {
        out.push({ kind: "text", providerId, from, text: (str(obj(m.text).body) ?? "").slice(0, MAX_TEXT_REPLY_CHARS), contextId, at });
        continue;
      }
      out.push({ kind: "other", providerId, from, contextId, at });
    }
  }
  return out;
}

export function consentWording(orgName: string): string {
  return `أؤكد أن ${orgName} حصلت على أرقام هؤلاء الضيوف وعناوينهم بطريقة نظامية، وأنهم يتوقعون التواصل منها بخصوص مناسباتها، ولهم طلب إيقاف الرسائل في أي وقت.`;
}
