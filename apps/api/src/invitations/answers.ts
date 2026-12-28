import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import { answerPatch, answersOpen, isStatus, type Answer } from "@protocol/domain";
import type { DB } from "../context.ts";
import { newId } from "../ids.ts";
import { batchOf, eventTakesWrites, exists, guestAt, insertIf } from "../writes.ts";
import { guestAnswerTokens } from "./tokens.ts";
import type { GuestRow } from "../serialize.ts";
import { guestDisplay } from "./rows.ts";

function markAnswered(db: DB, orgId: string, messageId: string | null | undefined, at: number, when?: SQL): BatchItem<"sqlite">[] {
  if (!messageId) return [];
  return [
    db
      .update(s.message)
      .set({ state: "answered", answeredAt: at })
      .where(and(eq(s.message.id, messageId), eq(s.message.orgId, orgId), eq(s.message.direction, "out"), when)),
  ];
}

export const messageStillSpeaks = (orgId: string, messageId: string, toKey?: string): SQL =>
  exists(
    s.message,
    and(
      eq(s.message.id, messageId),
      eq(s.message.orgId, orgId),
      eq(s.message.direction, "out"),
      isNull(s.message.linkStoppedAt),
      toKey === undefined ? undefined : eq(s.message.toKey, toKey),
    ),
  );

export async function applyAnswer(
  db: DB,
  a: {
    orgId: string;
    guestId: string;
    answer: Answer;
  } & (
    | { via: "whatsapp"; messageId: string; from: string }
    | {
        via: "link";
        messageId?: string | null;
        tokenId: string;
        seats: number | null;
        session: { id: string | null; allowed: readonly string[] };
      }
  ),
  also?: (when: SQL, at: number) => BatchItem<"sqlite">[],
): Promise<{ ok: true; guest: GuestRow; seatsMax: number; changed: boolean } | { ok: false; error: string }> {
  const tokenLive =
    a.via === "link"
      ? and(eq(s.answerToken.id, a.tokenId), guestAnswerTokens(a.orgId, a.guestId), isNull(s.answerToken.revokedAt))
      : undefined;
  const stillSpeaks = tokenLive
    ? exists(s.answerToken, tokenLive)
    : a.via === "whatsapp" && messageStillSpeaks(a.orgId, a.messageId, a.from);
  const limit = tokenLive ? sql<number | null>`(select ${s.answerToken.seatsMax} from ${s.answerToken} where ${tokenLive})` : s.guest.seats;
  for (let attempt = 0; attempt < 3; attempt++) {
    const [row] = await db
      .select({ guest: s.guest, seatsMax: limit })
      .from(s.guest)
      .where(and(eq(s.guest.id, a.guestId), eq(s.guest.orgId, a.orgId), isNull(s.guest.deletedAt)));
    if (!row || row.seatsMax === null) return { ok: false, error: "not_found" };
    const { guest: g, seatsMax } = row;
    const [ev] = await db
      .select({ status: s.event.status })
      .from(s.event)
      .where(and(eq(s.event.id, g.eventId), eq(s.event.orgId, a.orgId), isNull(s.event.deletedAt)));
    if (!ev || !answersOpen(ev.status)) return { ok: false, error: "event_closed" };
    const status = isStatus(g.status) ? g.status : "not_called";
    const r = answerPatch(
      { status, seats: g.seats, sessionId: g.sessionId },
      a.answer,
      a.via === "link" ? a.seats : null,
      seatsMax,
      a.via === "link" ? a.session : undefined,
    );
    if (!r.ok) return r;
    const t = Date.now();
    const changed = Object.entries(r.patch) as [string, unknown][];
    const who = guestDisplay(g);
    const at = and(guestAt(a.orgId, g.id, g.version, false), eventTakesWrites(a.orgId, g.eventId), stillSpeaks || undefined);
    const when = exists(s.guest, at);
    const results = await batchOf(db, [
      ...changed.map(([field, value]) =>
        insertIf(
          db,
          s.activity,
          {
            id: newId(),
            orgId: a.orgId,
            eventId: g.eventId,
            guestId: g.id,
            userId: null,
            userName: who,
            action: "update",
            field,
            oldValue: String((g as Record<string, unknown>)[field] ?? ""),
            newValue: String(value),
            via: a.via,
            at: t,
          },
          when,
        ),
      ),
      ...markAnswered(db, a.orgId, a.messageId, t, when),
      ...(also?.(when, t) ?? []),
      changed.length
        ? db
            .update(s.guest)
            .set({ ...r.patch, answerVia: a.via, version: g.version + 1, updatedAt: t, updatedBy: who })
            .where(at)
            .returning()
        : db.select().from(s.guest).where(at),
    ]);
    const [u] = results[results.length - 1] as GuestRow[];
    if (!u) continue;
    return { ok: true, guest: u, seatsMax, changed: changed.length > 0 };
  }
  return { ok: false, error: "busy" };
}
