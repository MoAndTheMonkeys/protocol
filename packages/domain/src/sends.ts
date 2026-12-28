import {
  emailKey,
  waNumber,
  type Channel,
  type MessageState,
  type TemplateInfo,
  type TemplateValues,
  NAMED_PARAMS,
  POSITIONAL_PARAMS,
} from "./invitations.ts";
import { leftToRightIsolate } from "./normalize.ts";
import { PENDING_STATUSES, type Status } from "./status.ts";
import { OUTSIDE_CHANNEL, type ExportHandoff } from "./senderExport.ts";

export function answersOpen(eventStatus: string | null | undefined): boolean {
  return eventStatus !== "closed" && eventStatus !== "archived";
}

export const RUN_AT_MIN_MS = 60 * 1000;
export const RUN_AT_MAX_MS = 60 * 24 * 60 * 60 * 1000;

export function checkRunAt(
  input: unknown,
  now: number,
): { ok: true; runAt: number } | { ok: false; error: "run_at_invalid" | "run_at_past" | "run_at_too_far" } {
  const n = typeof input === "number" ? input : typeof input === "string" && /^\d+$/.test(input) ? Number(input) : NaN;
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return { ok: false, error: "run_at_invalid" };
  if (n < now + RUN_AT_MIN_MS) return { ok: false, error: "run_at_past" };
  if (n > now + RUN_AT_MAX_MS) return { ok: false, error: "run_at_too_far" };
  return { ok: true, runAt: n };
}

export const SEND_STATES = ["scheduled", "sending", "done", "cancelled", "failed"] as const;
export type SendState = (typeof SEND_STATES)[number];

export type MessageView = {
  id: string;
  guestId: string | null;
  channel: Channel | "outside";
  kind: "invitation" | "reminder" | "details";
  state: MessageState;
  errorCode: string | null;
  attempts: number;
  batchId?: string | null;
  auto?: string | null;
  autoStep?: string | null;
  retryOf?: string | null;
  heldRetry?: "due" | "queued" | "tried" | null;
  linkStopped?: boolean;
  createdAt: number;
  sentAt: number | null;
  deliveredAt: number | null;
  readAt: number | null;
  answeredAt: number | null;
  failedAt: number | null;
};

export function lastMoved(m: MessageView): number {
  return Math.max(m.createdAt, m.sentAt ?? 0, m.deliveredAt ?? 0, m.readAt ?? 0, m.answeredAt ?? 0, m.failedAt ?? 0);
}

const inASheetNotHandedOver = (m: Pick<MessageView, "state">) => m.state === "prepared";

function decidesBefore(m: MessageView, had: MessageView): boolean {
  if (inASheetNotHandedOver(m) !== inASheetNotHandedOver(had)) return inASheetNotHandedOver(had);
  return m.createdAt > had.createdAt || (m.createdAt === had.createdAt && lastMoved(m) > lastMoved(had));
}

export function latestByGuest(messages: readonly MessageView[]): Map<string, MessageView> {
  const out = new Map<string, MessageView>();
  for (const m of messages) {
    if (!m.guestId) continue;
    const had = out.get(m.guestId);
    if (!had || decidesBefore(m, had)) out.set(m.guestId, m);
  }
  return out;
}

export type InviteStage = "none" | "queued" | "waiting" | "answered" | "failed";

export function inviteStage(latest: Pick<MessageView, "state"> | undefined, guestStatus: Status): InviteStage {
  if (!latest || inASheetNotHandedOver(latest)) return "none";
  if (latest.state === "failed") return "failed";
  if (latest.state === "queued" || latest.state === "sending") return "queued";
  if (latest.state === "answered" || !PENDING_STATUSES.includes(guestStatus)) return "answered";
  return "waiting";
}

export function heldByASheet(messages: readonly Pick<MessageView, "guestId" | "channel" | "kind" | "state">[]): Set<string> {
  const held = new Set<string>();
  for (const m of messages)
    if (m.guestId && m.channel === OUTSIDE_CHANNEL && m.kind === "invitation" && inASheetNotHandedOver(m)) held.add(m.guestId);
  return held;
}

export const SKIPPED_HELD_BY_A_SHEET = "in_prepared_sheet";

export type FirstInvitation = "open" | "held_by_a_sheet";

export function firstInvitation(
  g: { id: string; status: Status },
  latest: ReadonlyMap<string, Pick<MessageView, "state">>,
  held: ReadonlySet<string>,
): FirstInvitation | null {
  if (!PENDING_STATUSES.includes(g.status) || inviteStage(latest.get(g.id), g.status) !== "none") return null;
  return held.has(g.id) ? "held_by_a_sheet" : "open";
}

export const SENT_STATES: readonly MessageState[] = ["sent", "delivered", "read", "answered"];
export const DELIVERED_STATES: readonly MessageState[] = ["delivered", "read", "answered"];

export type Funnel = {
  total: number;
  queued: number;
  sent: number;
  delivered: number;
  read: number;
  answered: number;
  noAnswer: number;
  failed: number;
};

export function funnel(latest: Iterable<MessageView>, statusOf: (guestId: string) => Status | undefined): Funnel {
  const f: Funnel = { total: 0, queued: 0, sent: 0, delivered: 0, read: 0, answered: 0, noAnswer: 0, failed: 0 };
  for (const m of latest) {
    const status = (m.guestId && statusOf(m.guestId)) || "not_called";
    const stage = inviteStage(m, status);
    if (stage === "none") continue;
    f.total++;
    if (stage === "queued") f.queued++;
    if (stage === "failed") f.failed++;
    if (SENT_STATES.includes(m.state)) f.sent++;
    if (DELIVERED_STATES.includes(m.state)) f.delivered++;
    if (["read", "answered"].includes(m.state)) f.read++;
    if (stage === "answered") f.answered++;
    if (stage === "waiting") f.noAnswer++;
  }
  return f;
}

export type ReachGuest = { id: string; phone: string | null; email: string | null };

export function reach<G extends ReachGuest>(
  guests: readonly G[],
  channel: Channel,
  opts: { stopped: ReadonlySet<string>; alreadySent?: ReadonlySet<string>; heldByASheet?: ReadonlySet<string> },
): { send: G[]; heldByASheet: G[]; noAddress: G[]; stopped: G[]; already: G[] } {
  const out = { send: [] as G[], heldByASheet: [] as G[], noAddress: [] as G[], stopped: [] as G[], already: [] as G[] };
  for (const g of guests) {
    const key = channel === "whatsapp" ? waNumber(g.phone) : emailKey(g.email);
    if (opts.heldByASheet?.has(g.id)) out.heldByASheet.push(g);
    else if (!key) out.noAddress.push(g);
    else if (opts.stopped.has(g.id)) out.stopped.push(g);
    else if (opts.alreadySent?.has(g.id)) out.already.push(g);
    else out.send.push(g);
  }
  return out;
}

export type EventFacts = { nameAr: string; startsOn: string | null; venue: string | null };

const placeholderRe = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

export function fillTemplate(t: Pick<TemplateInfo, "body" | "namedParams">, v: TemplateValues): string {
  return t.body.replace(placeholderRe, (whole, p: string) => {
    if (t.namedParams) {
      const k = NAMED_PARAMS[p as keyof typeof NAMED_PARAMS];
      return k ? v[k] : whole;
    }
    const k = POSITIONAL_PARAMS[Number(p) - 1];
    return k ? v[k] : whole;
  });
}

function dateAndPlace(ev: EventFacts): string {
  return [ev.startsOn ? `يوم ${ev.startsOn}` : "", ev.venue ? `في ${ev.venue}` : ""].filter(Boolean).join(" ");
}

export function whatsappText(orgName: string, guestName: string, ev: EventFacts, link: string, kind: "invitation" | "reminder"): string {
  const w = dateAndPlace(ev);
  const head =
    kind === "reminder"
      ? `تذكير من ${orgName}: يسعدنا حضور ${guestName} ${ev.nameAr}${w ? " " + w : ""}، ونرجو التكرم بالرد.`
      : `${orgName} تتشرف بدعوة ${guestName} لحضور ${ev.nameAr}${w ? " " + w : ""}.`;
  return `${head}\nللرد وتحديد عدد المقاعد: ${link}`;
}

export const WHATSAPP_FOOTER = "لإيقاف الرسائل أرسل: إيقاف";
export const BUTTON_ATTEND = "سأحضر";
export const BUTTON_DECLINE = "أعتذر";

const letterDate = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function mailWhen(date: string | null, time: string | null): string | null {
  const day = date ? new Date(`${date}T12:00:00Z`) : null;
  const written = day && Number.isFinite(day.getTime()) ? letterDate.format(day) : null;
  if (!time) return written;
  return written ? `${written} الساعة ${leftToRightIsolate(time)}` : `الساعة ${leftToRightIsolate(time)}`;
}

export function invitationLetter(
  orgName: string,
  guestName: string,
  ev: EventFacts & { time?: string | null },
  kind: "invitation" | "reminder",
) {
  const appointment = mailWhen(ev.startsOn, ev.time ?? null);
  return {
    subject: `${kind === "reminder" ? "تذكير: " : ""}دعوة لحضور ${ev.nameAr}`,
    lines: [
      `${guestName}،`,
      `${orgName} تتشرف بدعوتكم لحضور ${ev.nameAr}.`,
      ...(appointment ? [`الموعد: ${appointment}`] : []),
      ...(ev.venue ? [`المكان: ${ev.venue}`] : []),
      kind === "reminder" ? "لم يصلنا ردكم بعد؛ نرجو التكرم بالرد من الرابط." : "نرجو التكرم بالرد من الرابط.",
    ],
    buttonLabel: "الرد على الدعوة",
    after: ["هذا الرابط خاص بكم، فنرجو عدم مشاركته."],
    footerLabel: `إيقاف رسائل ${orgName}`,
  };
}

export type PlatformTemplateKind = "invitation" | "reminder" | "event_day";
export type PlatformButton =
  { type: "QUICK_REPLY"; text: string; meaning: "attend" | "decline" | "stop" } | { type: "URL"; text: string; url: string };
export type PlatformTemplate = {
  name: string;
  language: "ar" | "en";
  kind: PlatformTemplateKind;
  category: "MARKETING";
  body: string;
  footer: string;
  buttons: PlatformButton[];
};

export const PLATFORM_ANSWER_PATH = "/a/{{1}}";

export const PLATFORM_TEMPLATES: readonly PlatformTemplate[] = [
  {
    name: "protocol_invitation",
    language: "ar",
    kind: "invitation",
    category: "MARKETING",
    body: "تتشرف {{1}} بدعوتكم لحضور {{2}} يوم {{3}} في {{4}}. نرجو التكرم بالرد بأحد الأزرار أدناه أو من رابط الرد الخاص بكم.",
    footer: "رسالة عبر بروتوكول",
    buttons: [
      { type: "QUICK_REPLY", text: "سأحضر", meaning: "attend" },
      { type: "QUICK_REPLY", text: "أعتذر", meaning: "decline" },
      { type: "QUICK_REPLY", text: "إيقاف الرسائل", meaning: "stop" },
      { type: "URL", text: "الرد وتحديد المقاعد", url: PLATFORM_ANSWER_PATH },
    ],
  },
  {
    name: "protocol_invitation",
    language: "en",
    kind: "invitation",
    category: "MARKETING",
    body: "Greetings from {{1}}: you are warmly invited to {{2}} on {{3}} at {{4}}. Kindly reply with a button below or through your personal reply link.",
    footer: "Sent through Protocol",
    buttons: [
      { type: "QUICK_REPLY", text: "I will attend", meaning: "attend" },
      { type: "QUICK_REPLY", text: "Regrets", meaning: "decline" },
      { type: "QUICK_REPLY", text: "Stop messages", meaning: "stop" },
      { type: "URL", text: "Reply and seats", url: PLATFORM_ANSWER_PATH },
    ],
  },
  {
    name: "protocol_reminder",
    language: "ar",
    kind: "reminder",
    category: "MARKETING",
    body: "تذكير من {{1}}: يسعدنا حضوركم {{2}} يوم {{3}} في {{4}}، ولم يصلنا ردكم بعد. نرجو التكرم بالرد.",
    footer: "رسالة عبر بروتوكول",
    buttons: [
      { type: "QUICK_REPLY", text: "سأحضر", meaning: "attend" },
      { type: "QUICK_REPLY", text: "أعتذر", meaning: "decline" },
      { type: "QUICK_REPLY", text: "إيقاف الرسائل", meaning: "stop" },
      { type: "URL", text: "الرد وتحديد المقاعد", url: PLATFORM_ANSWER_PATH },
    ],
  },
  {
    name: "protocol_reminder",
    language: "en",
    kind: "reminder",
    category: "MARKETING",
    body: "A reminder from {{1}}: we would be delighted to see you at {{2}} on {{3}} at {{4}}, and we have not received your reply yet. Kindly reply.",
    footer: "Sent through Protocol",
    buttons: [
      { type: "QUICK_REPLY", text: "I will attend", meaning: "attend" },
      { type: "QUICK_REPLY", text: "Regrets", meaning: "decline" },
      { type: "QUICK_REPLY", text: "Stop messages", meaning: "stop" },
      { type: "URL", text: "Reply and seats", url: PLATFORM_ANSWER_PATH },
    ],
  },
  {
    name: "protocol_event_day",
    language: "ar",
    kind: "event_day",
    category: "MARKETING",
    body: "يسعد {{1}} استقبالكم اليوم في {{2}} يوم {{3}} في {{4}}. تجدون تفاصيل دعوتكم في الرابط أدناه.",
    footer: "رسالة عبر بروتوكول",
    buttons: [
      { type: "QUICK_REPLY", text: "أعتذر", meaning: "decline" },
      { type: "QUICK_REPLY", text: "إيقاف الرسائل", meaning: "stop" },
      { type: "URL", text: "تفاصيل الدعوة", url: PLATFORM_ANSWER_PATH },
    ],
  },
  {
    name: "protocol_event_day",
    language: "en",
    kind: "event_day",
    category: "MARKETING",
    body: "Greetings from {{1}}: we look forward to welcoming you today at {{2}} on {{3}} at {{4}}. Your invitation details are at the link below.",
    footer: "Sent through Protocol",
    buttons: [
      { type: "QUICK_REPLY", text: "Regrets", meaning: "decline" },
      { type: "QUICK_REPLY", text: "Stop messages", meaning: "stop" },
      { type: "URL", text: "Invitation details", url: PLATFORM_ANSWER_PATH },
    ],
  },
];

export function platformTemplate(name: string, language: string): PlatformTemplate | null {
  return PLATFORM_TEMPLATES.find((t) => t.name === name && t.language === language) ?? null;
}

export const PLATFORM_TBA = { ar: "يحدد لاحقا", en: "to be confirmed" } as const;
const MONTHS = {
  ar: ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
} as const;

export function platformDateText(startsOn: string | null | undefined, language: "ar" | "en"): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(startsOn ?? "");
  if (!m) return startsOn?.trim() || PLATFORM_TBA[language];
  const month = MONTHS[language][Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : startsOn!.trim();
}

export function fillPlatformTemplate(t: Pick<PlatformTemplate, "body">, values: readonly [string, string, string, string]): string {
  return t.body.replace(/\{\{([1-4])\}\}/g, (_w, n: string) => values[Number(n) - 1] ?? "");
}

export type SendView = {
  id: string;
  channel: string;
  kind: string;
  state: string;
  runAt: number | null;
  queued: number;
  skipped: number;
  guests: number | null;
  errorCode: string | null;
  createdBy: string | null;
  createdAt: number;
  doneAt: number | null;
  result: "sending" | "failed" | "partial" | "stopped" | "empty" | "processed" | null;
  failed: number;
  withdrawn: number;
  handoff: ExportHandoff | null;
};
