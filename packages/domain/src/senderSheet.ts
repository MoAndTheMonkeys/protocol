import { cleanReply } from "./invitations.ts";
import { collapseSpaces as cellText, nameKey, normalizeArabic, normalizePhone, isValidPhone } from "./normalize.ts";
import type { Status } from "./status.ts";

export const SENDER_FIELDS = ["phone", "name", "answer", "delivery"] as const;
export type SenderField = (typeof SENDER_FIELDS)[number];
export type SenderTarget = SenderField | "ignore";
export type SenderMapping = Record<string, SenderTarget>;
export const isSenderTarget = (v: unknown): v is SenderTarget => v === "ignore" || (SENDER_FIELDS as readonly unknown[]).includes(v);

const FIELD_WORDS: Record<SenderField, string[]> = {
  phone: [
    "رقم الجوال",
    "الجوال",
    "جوال",
    "رقم الهاتف",
    "الهاتف",
    "هاتف",
    "موبايل",
    "رقم المستلم",
    "المستلم",
    "phone",
    "mobile",
    "phone number",
    "mobile number",
    "msisdn",
    "recipient",
    "number",
  ],
  name: [
    "الاسم",
    "اسم الضيف",
    "اسم المدعو",
    "المدعو",
    "الاسم الكامل",
    "اسم المستلم",
    "name",
    "guest name",
    "full name",
    "recipient name",
    "guest",
  ],
  answer: [
    "الرد",
    "رد الضيف",
    "الإجابة",
    "الاجابة",
    "التأكيد",
    "حالة التأكيد",
    "حالة الرد",
    "الحضور",
    "الحالة",
    "answer",
    "reply",
    "response",
    "rsvp",
    "status",
    "attendance",
  ],
  delivery: [
    "حالة الإرسال",
    "حالة الارسال",
    "حالة التسليم",
    "التسليم",
    "الإرسال",
    "الارسال",
    "حالة الرسالة",
    "delivery",
    "delivery status",
    "sms status",
    "message status",
    "sent status",
    "dlr",
  ],
};
const LOOSE_ORDER: SenderField[] = ["delivery", "phone", "name", "answer"];
const IGNORE_WORDS = [
  "م",
  "#",
  "رقم",
  "الرقم",
  "تسلسل",
  "no",
  "no.",
  "sn",
  "serial",
  "رابط الرد",
  "الرابط",
  "نص الرسالة",
  "الرسالة",
  "answer link",
  "link",
  "message",
  "اللقب",
  "honorific",
  "title",
  "الفئة",
  "category",
  "الجلسة",
  "session",
  "المقاعد",
  "seats",
];

export function proposeSenderMapping(headers: readonly string[]): SenderMapping {
  const mapping: SenderMapping = {};
  const used = new Set<SenderField>();
  const norm = headers.map((h) => normalizeArabic(String(h ?? "")));
  const ignore = new Set(IGNORE_WORDS.map(normalizeArabic));
  headers.forEach((h, i) => {
    const n = norm[i]!;
    if (!n || ignore.has(n)) {
      mapping[h] = "ignore";
      return;
    }
    for (const f of SENDER_FIELDS) {
      if (used.has(f)) continue;
      if (FIELD_WORDS[f].some((w) => normalizeArabic(w) === n)) {
        mapping[h] = f;
        used.add(f);
        return;
      }
    }
  });
  headers.forEach((h, i) => {
    if (mapping[h]) return;
    const n = norm[i]!;
    for (const f of LOOSE_ORDER) {
      if (used.has(f)) continue;
      if (
        FIELD_WORDS[f].some((w) => {
          const x = normalizeArabic(w);
          return x.length > 2 && n.includes(x);
        })
      ) {
        mapping[h] = f;
        used.add(f);
        return;
      }
    }
    mapping[h] = "ignore";
  });
  return mapping;
}

export type AnswerReading = "confirmed" | "declined" | "none" | "unclear";

export type AnswerWords = { confirmed: string[]; declined: string[] };
export const EMPTY_ANSWER_WORDS: AnswerWords = { confirmed: [], declined: [] };
export const ANSWER_WORDS_MAX = 30;

const cleanCell = (v: unknown) => cleanReply(String(v ?? ""));

const CONFIRM = [
  "مؤكد",
  "مؤكدة",
  "مؤكد الحضور",
  "تم التأكيد",
  "تم تأكيد الحضور",
  "تأكيد",
  "تأكيد الحضور",
  "نعم",
  "حضور",
  "سيحضر",
  "سأحضر",
  "سوف احضر",
  "حاضر",
  "موافق",
  "أكيد",
  "confirmed",
  "confirm",
  "yes",
  "y",
  "attending",
  "attend",
  "will attend",
  "accepted",
  "accept",
];
const DECLINE = [
  "يعتذر",
  "اعتذار",
  "اعتذر",
  "أعتذر",
  "معتذر",
  "يعتذر عن الحضور",
  "اعتذار عن الحضور",
  "لا",
  "لن يحضر",
  "لن أحضر",
  "رفض",
  "مرفوض",
  "declined",
  "decline",
  "no",
  "n",
  "regrets",
  "not attending",
  "will not attend",
  "rejected",
  "reject",
];
const NONE = [
  "لم يرد",
  "لم يتم الرد",
  "لا يوجد رد",
  "لا رد",
  "بدون رد",
  "بانتظار الرد",
  "في انتظار الرد",
  "لم يجب",
  "no reply",
  "no answer",
  "no response",
  "pending",
  "waiting",
  "n a",
  "na",
  "none",
];
const DELIVERY_FAILED = [
  "فشل",
  "فشل الإرسال",
  "فشل الارسال",
  "فشل التسليم",
  "لم يتم الإرسال",
  "لم يتم الارسال",
  "لم يتم التسليم",
  "لم يصل",
  "لم تصل",
  "غير مستلم",
  "لم تسلم",
  "رقم خاطئ",
  "رقم غير صحيح",
  "خطأ",
  "مرفوض",
  "محظور",
  "failed",
  "fail",
  "undelivered",
  "not delivered",
  "rejected",
  "error",
  "invalid number",
  "invalid",
  "expired",
  "blocked",
  "bounced",
];
const DELIVERY_OK = [
  "تم الإرسال",
  "تم الارسال",
  "تم التسليم",
  "مستلم",
  "وصلت",
  "وصل",
  "ناجح",
  "مرسل",
  "delivered",
  "sent",
  "success",
  "ok",
  "done",
];

const wordSet = (words: readonly string[]) => new Set(words.map(cleanCell).filter(Boolean));
const CONFIRM_SET = wordSet(CONFIRM);
const DECLINE_SET = wordSet(DECLINE);
const NONE_SET = wordSet(NONE);
const FAILED_SET = wordSet(DELIVERY_FAILED);
const OK_SET = wordSet(DELIVERY_OK);
const FAILED_WORDS_FOUND_INSIDE = [...FAILED_SET].filter((w) => w.length >= 4 && !OK_SET.has(w));

export function readAnswer(
  input: unknown,
  own: { words?: AnswerWords | null; statusWords?: Partial<Record<Status, string>> | null } = {},
): AnswerReading {
  const s = cleanCell(input);
  if (!s) return "none";
  const w = own.words;
  if (w?.confirmed.some((x) => cleanCell(x) === s)) return "confirmed";
  if (w?.declined.some((x) => cleanCell(x) === s)) return "declined";
  const sw = own.statusWords ?? {};
  if (sw.confirmed && cleanCell(sw.confirmed) === s) return "confirmed";
  if (sw.declined && cleanCell(sw.declined) === s) return "declined";
  if (sw.no_answer && cleanCell(sw.no_answer) === s) return "none";
  if (CONFIRM_SET.has(s)) return "confirmed";
  if (DECLINE_SET.has(s)) return "declined";
  if (NONE_SET.has(s)) return "none";
  return "unclear";
}

export type DeliveryReading = "failed" | "ok" | "unknown";

export function readDelivery(input: unknown): DeliveryReading {
  const s = cleanCell(input);
  if (!s) return "unknown";
  if (FAILED_SET.has(s)) return "failed";
  if (OK_SET.has(s)) return "ok";
  if (FAILED_WORDS_FOUND_INSIDE.some((w) => s.includes(w))) return "failed";
  return "unknown";
}

export function cleanAnswerWords(input: unknown): { ok: true; words: AnswerWords } | { ok: false; error: string } {
  if (input === null || input === undefined) return { ok: true, words: { confirmed: [], declined: [] } };
  if (typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "words_not_object" };
  const src = input as Record<string, unknown>;
  const list = (v: unknown): string[] | null => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) return null;
    const out: string[] = [];
    const seen = new Set<string>();
    for (const x of v) {
      if (typeof x !== "string") return null;
      const w = x.replace(/\s+/g, " ").trim().slice(0, 40);
      const k = cleanCell(w);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(w);
    }
    return out;
  };
  const confirmed = list(src.confirmed);
  const declined = list(src.declined);
  if (!confirmed || !declined) return { ok: false, error: "words_not_list" };
  if (confirmed.length > ANSWER_WORDS_MAX || declined.length > ANSWER_WORDS_MAX) return { ok: false, error: "words_too_many" };
  const c = new Set(confirmed.map(cleanCell));
  if (declined.some((w) => c.has(cleanCell(w)))) return { ok: false, error: "words_in_both" };
  return { ok: true, words: { confirmed, declined } };
}

export function readAnswerWords(raw: unknown): AnswerWords {
  let v = raw;
  if (typeof raw === "string") {
    try {
      v = JSON.parse(raw);
    } catch {
      v = null;
    }
  }
  const r = cleanAnswerWords(v);
  return r.ok ? r.words : { confirmed: [], declined: [] };
}

export type SenderSheetRow = {
  row: number;
  phone: string;
  name: string;
  nameKey: string;
  answerText: string;
  answer: AnswerReading;
  delivery: DeliveryReading;
};

const MAX_CELL_CHARS = 200;

export function readSenderRow(
  cells: Record<string, unknown>,
  mapping: SenderMapping,
  row: number,
  own: { words?: AnswerWords | null; statusWords?: Partial<Record<Status, string>> | null } = {},
): SenderSheetRow {
  const get = (f: SenderField) => {
    const col = Object.keys(mapping).find((h) => mapping[h] === f);
    return col === undefined ? undefined : cells[col];
  };
  const p = normalizePhone(cellText(get("phone")));
  const name = cellText(get("name")).slice(0, MAX_CELL_CHARS);
  const answerText = cellText(get("answer")).slice(0, MAX_CELL_CHARS);
  return {
    row,
    phone: isValidPhone(p) ? p : "",
    name,
    nameKey: nameKey(name),
    answerText,
    answer: readAnswer(answerText, own),
    delivery: readDelivery(get("delivery")),
  };
}
