import { addressName, waNumber, type MessageState } from "./invitations.ts";
import type { EventFacts } from "./sends.ts";

export const OUTSIDE_CHANNEL = "outside";
export const PREPARED: MessageState = "prepared";
export const HANDED_OFF: MessageState = "sent";

export type ExportHandoff = {
  state: "prepared" | "handed_off" | "cancelled";
  at: number | null;
  by: string | null;
  prepared: number;
  proven: number;
};

export function exportHandoff(x: {
  state: string;
  handedOffAt: number | null;
  handedOffBy: string | null;
  invitationsPrepared: number;
  invitationsProven: number;
}): ExportHandoff {
  const invitations = { prepared: x.invitationsPrepared, proven: x.invitationsProven };
  if (x.state === "cancelled") return { state: "cancelled", at: null, by: null, ...invitations };
  if (x.handedOffAt !== null || x.invitationsPrepared === 0)
    return { state: "handed_off", at: x.handedOffAt, by: x.handedOffBy, ...invitations };
  return { state: "prepared", at: null, by: null, ...invitations };
}

export const SENDER_COLUMNS = ["phone", "honorific", "name", "category", "session", "seats", "message", "link"] as const;
export type SenderColumn = (typeof SENDER_COLUMNS)[number];

export type SenderGuest = {
  id: string;
  honorific: string | null;
  name: string;
  phone: string | null;
  typeId: string | null;
  sessionId: string | null;
  seats: number;
};

export type SenderRow = {
  guestId: string;
  phone: string;
  honorific: string;
  name: string;
  category: string;
  session: string;
  seats: number;
  message: string;
  link: string;
};

export type SenderSkip = "no_phone" | "do_not_message";

export function senderAudience<G extends SenderGuest>(
  guests: readonly G[],
  stopped: ReadonlySet<string>,
): { rows: G[]; skipped: { guestId: string; reason: SenderSkip }[] } {
  const rows: G[] = [];
  const skipped: { guestId: string; reason: SenderSkip }[] = [];
  for (const g of guests) {
    if (!waNumber(g.phone)) skipped.push({ guestId: g.id, reason: "no_phone" });
    else if (stopped.has(g.id)) skipped.push({ guestId: g.id, reason: "do_not_message" });
    else rows.push(g);
  }
  return { rows, skipped };
}

export type SenderLang = "ar" | "en";
export const isSenderLang = (v: unknown): v is SenderLang => v === "ar" || v === "en";

export function senderText(
  orgName: string,
  guestName: string,
  ev: EventFacts & { nameEn?: string | null },
  link: string | null,
  lang: SenderLang = "ar",
): string {
  if (lang === "en") {
    const when = [ev.startsOn ? `on ${ev.startsOn}` : "", ev.venue ? `at ${ev.venue}` : ""].filter(Boolean).join(" ");
    const head = `${orgName} is honoured to invite ${guestName} to ${ev.nameEn || ev.nameAr}${when ? " " + when : ""}.`;
    return link ? `${head}\nTo answer and choose your seats: ${link}` : `${head}\nPlease reply to this message to confirm or decline.`;
  }
  const when = [ev.startsOn ? `يوم ${ev.startsOn}` : "", ev.venue ? `في ${ev.venue}` : ""].filter(Boolean).join(" ");
  const head = `${orgName} تتشرف بدعوة ${guestName} لحضور ${ev.nameAr}${when ? " " + when : ""}.`;
  return link ? `${head}\nللرد وتحديد عدد المقاعد: ${link}` : `${head}\nنرجو التكرم بالرد على هذه الرسالة بالتأكيد أو الاعتذار.`;
}

export function senderRow(
  g: SenderGuest,
  o: {
    orgName: string;
    event: EventFacts & { nameEn?: string | null };
    typeName: (id: string) => string | undefined;
    sessionName: (id: string) => string | undefined;
    link: string | null;
    lang: SenderLang;
  },
): SenderRow {
  const who = addressName(g.honorific, g.name);
  return {
    guestId: g.id,
    phone: waNumber(g.phone) ?? "",
    honorific: g.honorific ?? "",
    name: g.name,
    category: g.typeId ? (o.typeName(g.typeId) ?? "") : "",
    session: g.sessionId ? (o.sessionName(g.sessionId) ?? "") : "",
    seats: g.seats,
    message: senderText(o.orgName, who, o.event, o.link, o.lang),
    link: o.link ?? "",
  };
}
