import { and, eq, gte, inArray, isNotNull, isNull, ne, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import {
  isAutoRule,
  OUTSIDE_CHANNEL,
  PREPARED,
  RETRY_RULE,
  SKIPPED_HELD_BY_A_SHEET,
  type Channel,
  type MessageKind,
  type TemplateInfo,
} from "@protocol/domain";
import type { DB } from "../context.ts";
import type { Env } from "../env.ts";
import { newId } from "../ids.ts";
import { randomToken } from "../secrets.ts";
import { stoppedRules, type QueuedBy } from "./auto.ts";
import { batchOf, insertIf } from "../writes.ts";
import { groupsOnWritableEvent, type EventWriteRefused } from "../eventWrites.ts";
import { chunks, enqueueSends, inASheetNotHandedOver, liveSendBy, utcDayStart } from "./plan.ts";
import type { GuestRow } from "../serialize.ts";
import type { MessageRow } from "./rows.ts";
import { keysOf, stopListFor } from "./stopList.ts";

const STATEMENTS_PER_TAKE_BACK = 50;

async function guestsHeldByASheet(db: DB, q: { orgId: string; eventId: string }, guestIds: readonly string[]): Promise<Set<string>> {
  const held = new Set<string>();
  for (const part of chunks(guestIds)) {
    if (!part.length) continue;
    const rows = await db
      .selectDistinct({ guestId: s.message.guestId })
      .from(s.message)
      .where(
        and(
          eq(s.message.eventId, q.eventId),
          inArray(s.message.guestId, part),
          sql`+${s.message.orgId} = ${q.orgId}`,
          eq(s.message.direction, "out"),
          eq(s.message.channel, OUTSIDE_CHANNEL),
          eq(s.message.kind, "invitation"),
          eq(s.message.state, PREPARED),
        ),
      );
    for (const r of rows) if (r.guestId) held.add(r.guestId);
  }
  return held;
}

export type QueueRequest = {
  orgId: string;
  eventId: string;
  channel: Channel;
  kind: MessageKind;
  guests: GuestRow[];
  template: TemplateInfo | null;
  provider: string;
  userName: string;
  batchId?: string | null;
};

export type SendCounts = { queued: SQL; skipped: SQL };

export async function queueMessages(
  env: Env,
  db: DB,
  q: QueueRequest,
  recordSend?: (counts: SendCounts) => BatchItem<"sqlite">,
): Promise<{ queued: number; skipped: { guestId: string; reason: string }[]; refused: EventWriteRefused | null }> {
  if (!env.SEND_QUEUE) throw new Error("queue_not_configured");
  const queuedAt = Date.now();
  const day = new Date(queuedAt).toISOString().slice(0, 10);
  const skipped: { guestId: string; reason: string }[] = [];
  const keys = new Map(q.guests.map((g) => [g.id, keysOf(g)]));
  const stopped = await stopListFor(db, q.orgId, [...keys.values()]);

  const heldByASheet = q.kind === "invitation" ? await guestsHeldByASheet(db, q, [...keys.keys()]) : new Set<string>();
  const wanted: { g: GuestRow; toKey: string; dedupeKey: string }[] = [];
  for (const g of q.guests) {
    const k = keys.get(g.id)!;
    const toKey = q.channel === "whatsapp" ? k.phone : k.email;
    if (heldByASheet.has(g.id)) skipped.push({ guestId: g.id, reason: SKIPPED_HELD_BY_A_SHEET });
    else if (!toKey) skipped.push({ guestId: g.id, reason: q.channel === "whatsapp" ? "no_phone" : "no_email" });
    else if (stopped(k)) skipped.push({ guestId: g.id, reason: "do_not_message" });
    else
      wanted.push({
        g,
        toKey,
        dedupeKey: q.kind === "invitation" ? `invitation:${q.channel}:${g.id}` : `reminder:${q.channel}:${g.id}:${day}`,
      });
  }

  const existing = new Map<string, MessageRow>();
  for (const part of chunks(wanted.map((w) => w.dedupeKey))) {
    const rows = await db
      .select()
      .from(s.message)
      .where(and(eq(s.message.orgId, q.orgId), inArray(s.message.dedupeKey, part)));
    for (const r of rows) if (r.dedupeKey) existing.set(r.dedupeKey, r);
  }
  const since = q.kind === "invitation" ? null : utcDayStart(queuedAt);
  const sentByTheRules = (guestId: string) =>
    liveSendBy("the rules", { orgId: q.orgId, eventId: q.eventId, guestId, channel: q.channel, kind: q.kind, since });
  const covered = new Set<string>();
  const queuedByTheRules = new Map<string, { id: string; rule: QueuedBy }[]>();
  for (const part of chunks(wanted.map((w) => w.g.id))) {
    if (!part.length) continue;
    const rows = await db
      .select({ id: s.message.id, guestId: s.message.guestId, state: s.message.state, rule: s.message.autoRule })
      .from(s.message)
      .where(
        and(
          eq(s.message.eventId, q.eventId),
          inArray(s.message.guestId, part),
          sql`+${s.message.orgId} = ${q.orgId}`,
          eq(s.message.direction, "out"),
          eq(s.message.channel, q.channel),
          eq(s.message.kind, q.kind),
          isNotNull(s.message.autoRule),
          ne(s.message.state, "failed"),
          isNull(s.message.linkStoppedAt),
          since === null ? undefined : gte(s.message.createdAt, since),
        ),
      );
    for (const r of rows) {
      if (!r.guestId) continue;
      if (r.state === "queued" && (isAutoRule(r.rule) || r.rule === RETRY_RULE))
        queuedByTheRules.set(r.guestId, [...(queuedByTheRules.get(r.guestId) ?? []), { id: r.id, rule: r.rule }]);
      else covered.add(r.guestId);
    }
  }
  const rulesStopped = queuedByTheRules.size ? await stoppedRules(db, q.orgId, q.eventId) : [];
  const stoppedByAPause = new Map<string, string[]>();
  for (const [guestId, queued] of queuedByTheRules) {
    if (queued.every((m) => rulesStopped.includes(m.rule)))
      stoppedByAPause.set(
        guestId,
        queued.map((m) => m.id),
      );
    else covered.add(guestId);
  }
  const withdrawStopped = (guestId: string): BatchItem<"sqlite">[] => {
    const stoppedIds = stoppedByAPause.get(guestId);
    if (!stoppedIds) return [];
    return [
      db.delete(s.message).where(and(eq(s.message.orgId, q.orgId), inArray(s.message.id, stoppedIds), eq(s.message.state, "queued"))),
    ];
  };

  const t = queuedAt;
  const template = q.template ? JSON.stringify(q.template) : null;
  const ids: string[] = [];
  const freshIds: string[] = [];
  const guestOf = new Map<string, string>();
  const inserts: BatchItem<"sqlite">[][] = [];
  const takeBack: BatchItem<"sqlite">[] = [];
  for (const w of wanted) {
    const old = existing.get(w.dedupeKey);
    if ((old && old.state !== "failed") || covered.has(w.g.id)) {
      skipped.push({ guestId: w.g.id, reason: "already_sent" });
      continue;
    }
    const noneByTheRules = sql`not ${sentByTheRules(w.g.id)}`;
    const noSheetHoldsTheGuest =
      q.kind === "invitation" ? sql`not ${inASheetNotHandedOver({ orgId: q.orgId, eventId: q.eventId, guestId: w.g.id })}` : undefined;
    if (old) {
      ids.push(old.id);
      guestOf.set(old.id, w.g.id);
      takeBack.push(
        db
          .update(s.message)
          .set({
            state: old.state,
            attempts: old.attempts,
            claimedAt: old.claimedAt,
            errorCode: old.errorCode,
            failedAt: old.failedAt,
            toKey: old.toKey,
            template: old.template,
            provider: old.provider,
            createdBy: old.createdBy,
            batchId: old.batchId,
          })
          .where(
            and(
              eq(s.message.id, old.id),
              eq(s.message.orgId, q.orgId),
              eq(s.message.state, "queued"),
              q.batchId ? eq(s.message.batchId, q.batchId) : isNull(s.message.batchId),
            ),
          ),
      );
      inserts.push([
        ...withdrawStopped(w.g.id),
        db
          .update(s.message)
          .set({
            state: "queued",
            attempts: 0,
            claimedAt: null,
            errorCode: null,
            failedAt: null,
            toKey: w.toKey,
            template,
            provider: q.provider,
            createdBy: q.userName,
            batchId: q.batchId ?? null,
          })
          .where(
            and(
              eq(s.message.id, old.id),
              eq(s.message.orgId, q.orgId),
              eq(s.message.state, "failed"),
              noneByTheRules,
              noSheetHoldsTheGuest,
            ),
          ),
      ]);
      continue;
    }
    const id = newId();
    ids.push(id);
    freshIds.push(id);
    guestOf.set(id, w.g.id);
    const values = {
      id,
      orgId: q.orgId,
      eventId: q.eventId,
      guestId: w.g.id,
      direction: "out",
      channel: q.channel,
      kind: q.kind,
      provider: q.provider,
      ref: randomToken(18),
      dedupeKey: w.dedupeKey,
      toKey: w.toKey,
      template,
      state: "queued",
      createdBy: q.userName,
      batchId: q.batchId ?? null,
      createdAt: t,
    };
    inserts.push([
      ...withdrawStopped(w.g.id),
      insertIf(
        db,
        s.message,
        values,
        and(
          noneByTheRules,
          noSheetHoldsTheGuest,
          sql`not exists (select 1 from message d where d.org_id = ${q.orgId} and d.dedupe_key = ${w.dedupeKey})`,
        )!,
      ),
    ]);
  }
  const queuedInThisSend = sql<number>`(select count(*) from ${s.message} where ${s.message.orgId} = ${q.orgId} and ${s.message.batchId} = ${q.batchId ?? ""} and ${s.message.state} = 'queued')`;
  const groups = [...inserts];
  if (recordSend)
    groups.push([recordSend({ queued: queuedInThisSend, skipped: sql<number>`${skipped.length + ids.length} - ${queuedInThisSend}` })]);
  const landed = groups.length ? await groupsOnWritableEvent(db, q.orgId, q.eventId, groups) : ({ ok: true } as const);
  if (!landed.ok) {
    const fresh = chunks(freshIds).map((part) =>
      db.delete(s.message).where(and(eq(s.message.orgId, q.orgId), inArray(s.message.id, part), eq(s.message.state, "queued"))),
    );
    for (const part of chunks([...fresh, ...takeBack], STATEMENTS_PER_TAKE_BACK)) if (part.length) await batchOf(db, part);
    return { queued: 0, skipped, refused: landed };
  }
  const queuedIds: string[] = [];
  for (const part of chunks(ids)) {
    const rows = await db
      .select({ id: s.message.id })
      .from(s.message)
      .where(and(eq(s.message.orgId, q.orgId), inArray(s.message.id, part), eq(s.message.state, "queued")));
    queuedIds.push(...rows.map((r) => r.id));
  }
  const taken = new Set(queuedIds);
  const notTaken = ids.filter((id) => !taken.has(id)).map((id) => guestOf.get(id) ?? "");
  const heldSinceTheRead = q.kind === "invitation" && notTaken.length ? await guestsHeldByASheet(db, q, notTaken) : new Set<string>();
  for (const guestId of notTaken)
    skipped.push({ guestId, reason: heldSinceTheRead.has(guestId) ? SKIPPED_HELD_BY_A_SHEET : "already_sent" });
  await enqueueSends(
    env.SEND_QUEUE,
    queuedIds.map((messageId) => ({ orgId: q.orgId, messageId })),
  );
  return { queued: queuedIds.length, skipped, refused: null };
}
