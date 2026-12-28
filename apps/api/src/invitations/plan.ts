import { sql, type SQL } from "drizzle-orm";
import { DAY_MS, OUTSIDE_CHANNEL, PREPARED, type Channel, type MessageKind } from "@protocol/domain";
import type { SendJob } from "../env.ts";

const MAX_ATTEMPTS = 5;
const FIRST_RETRY_DELAY_S = 10;
const MAX_RETRY_DELAY_S = 300;
const D1_SAFE_BOUND_VALUES = 90;
const QUEUE_SEND_BATCH_MAX = 100;
export const WINDOW_MS = 24 * 60 * 60 * 1000;
export const CLAIM_MS = 5 * 60 * 1000;

export function retryPlan(retry: boolean, attempts: number): { again: true; delaySeconds: number } | { again: false } {
  if (!retry || attempts >= MAX_ATTEMPTS) return { again: false };
  return { again: true, delaySeconds: Math.min(MAX_RETRY_DELAY_S, FIRST_RETRY_DELAY_S * 2 ** Math.max(0, attempts - 1)) };
}

export function chunks<T>(list: readonly T[], size = D1_SAFE_BOUND_VALUES): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export const utcDayStart = (t: number) => t - (t % DAY_MS);

export const decidingMessageFirst = sql`(m.state = 'prepared'), m.created_at desc, max(m.created_at, coalesce(m.sent_at, 0), coalesce(m.delivered_at, 0), coalesce(m.read_at, 0), coalesce(m.answered_at, 0), coalesce(m.failed_at, 0)) desc`;

type SendOf = {
  orgId: string;
  eventId: string;
  guestId: string;
  channel: Channel;
  kind: MessageKind | "details";
  since: number | null;
};

export function liveSendBy(who: "the rules" | "a person", o: SendOf): SQL {
  return sql`exists (select 1 from message x where x.event_id = ${o.eventId} and x.guest_id = ${o.guestId} and +x.org_id = ${o.orgId}
    and +x.direction = 'out' and x.channel = ${o.channel} and x.kind = ${o.kind} and x.state != 'failed' and x.link_stopped_at is null
    and x.auto_rule is ${who === "the rules" ? sql`not null` : sql`null`}${o.since === null ? sql`` : sql` and x.created_at >= ${o.since}`})`;
}

type GuestOfEvent = { orgId: string; eventId: string; guestId: string };

function sheetInvitation(o: GuestOfEvent, which: SQL): SQL {
  return sql`exists (select 1 from message o where o.event_id = ${o.eventId} and o.guest_id = ${o.guestId} and +o.org_id = ${o.orgId}
    and +o.direction = 'out' and o.channel = ${OUTSIDE_CHANNEL} and o.kind = 'invitation'${which})`;
}

const NOT_HANDED_OVER = sql`o.state = ${PREPARED}`;

export const inAnySheet = (o: GuestOfEvent): SQL => sheetInvitation(o, sql``);

export const inASheetNotHandedOver = (o: GuestOfEvent): SQL => sheetInvitation(o, sql` and ${NOT_HANDED_OVER}`);

export function inASheetThatStopsAFallback(o: GuestOfEvent, fallback: { kind: MessageKind | "details"; answersSendOf: number }): SQL {
  const madeSinceTheFailedSend = sql`o.created_at >= ${fallback.answersSendOf}`;
  return sheetInvitation(
    o,
    fallback.kind === "invitation" ? sql` and (${NOT_HANDED_OVER} or ${madeSinceTheFailedSend})` : sql` and ${madeSinceTheFailedSend}`,
  );
}

export async function enqueueSends(queue: Queue<SendJob>, jobs: readonly SendJob[]): Promise<void> {
  for (const part of chunks(jobs, QUEUE_SEND_BATCH_MAX)) await queue.sendBatch(part.map((body) => ({ body })));
}

export { BUTTON_ATTEND, BUTTON_DECLINE, WHATSAPP_FOOTER, whatsappText, type EventFacts } from "@protocol/domain";
