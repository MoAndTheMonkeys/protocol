import { DAY_MS, riyadhAt, WA_HELD, type HeldMessage } from "../src/index.ts";

export const NOON_IN_RIYADH_OUTSIDE_QUIET_HOURS = Date.UTC(2026, 11, 10, 9, 0);
export const EVENT_START = riyadhAt("2026-12-20", "19:00")!;

type Ids = Pick<HeldMessage, "id" | "orgId" | "eventId" | "guestId">;
export type HeldChanges = Partial<Omit<HeldMessage, "guest" | "event">> & {
  guest?: Partial<HeldMessage["guest"]>;
  event?: Partial<HeldMessage["event"]>;
};

export function heldMessage(ids: Ids, p: HeldChanges = {}): HeldMessage {
  const { guest, event, ...rest } = p;
  return {
    ...ids,
    channel: "whatsapp",
    kind: "invitation",
    state: "failed",
    errorCode: WA_HELD,
    failedAt: NOON_IN_RIYADH_OUTSIDE_QUIET_HOURS - DAY_MS,
    isRetry: false,
    retried: false,
    superseded: false,
    hasTemplate: true,
    platform: true,
    ...rest,
    guest: { status: "not_called", deleted: false, stopped: false, hasPhone: true, ...guest },
    event: { status: "active", deleted: false, startAt: EVENT_START, consent: true, paused: false, ...event },
  };
}
