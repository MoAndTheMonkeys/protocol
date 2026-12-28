import { and, count, desc, eq, inArray, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as s from "@protocol/db";
import {
  answersOpen,
  DAY_MS,
  exportHandoff,
  isChannel,
  OUTSIDE_CHANNEL,
  PENDING_STATUSES,
  type Channel,
  type ExportHandoff,
  type MessageKind,
  type SendView,
  type TemplateInfo,
} from "@protocol/domain";
import type { DB } from "../context.ts";
import type { Env } from "../env.ts";
import { newId } from "../ids.ts";
import { senderFor } from "../channels/index.ts";
import { chunks } from "./plan.ts";
import { clearOldFailures } from "../passwordThrottle.ts";
import { cleanPersonPhotos, purgeDeletedEvents, purgeOrphanedPeople } from "../purge.ts";
import { autoNow, runAuto } from "./auto.ts";
import { retryHeld } from "./heldRetry.ts";
import { fileStore } from "../files.ts";
import { reportScheduledDbBusy } from "../monitoring.ts";
import { batchOnWritableEvent } from "../eventWrites.ts";
import type { GuestRow } from "../serialize.ts";
import { queueMessages } from "./queueMessages.ts";

export const MAX_GUESTS = 500;
const MAX_REMINDERS = 2000;

async function liveGuestsIn(db: DB, orgId: string, eventId: string, ids: readonly string[], also?: SQL): Promise<GuestRow[]> {
  const rows: GuestRow[] = [];
  for (const part of chunks(ids)) {
    rows.push(
      ...(await db
        .select()
        .from(s.guest)
        .where(and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), isNull(s.guest.deletedAt), inArray(s.guest.id, part), also))),
    );
  }
  return rows;
}

const guestsForInvitation = (db: DB, orgId: string, eventId: string, ids: readonly string[]) =>
  liveGuestsIn(db, orgId, eventId, [...new Set(ids)]);

async function guestsForReminder(db: DB, orgId: string, eventId: string, only: readonly string[] | null): Promise<GuestRow[]> {
  const invited = await db
    .selectDistinct({ guestId: s.message.guestId })
    .from(s.message)
    .where(
      and(
        eq(s.message.orgId, orgId),
        eq(s.message.eventId, eventId),
        eq(s.message.direction, "out"),
        eq(s.message.kind, "invitation"),
        inArray(s.message.state, ["sent", "delivered", "read"]),
      ),
    );
  let ids = invited.map((r) => r.guestId).filter((x): x is string => Boolean(x));
  if (only) {
    const want = new Set(only);
    ids = ids.filter((id) => want.has(id));
  }
  const rows = await liveGuestsIn(db, orgId, eventId, ids, inArray(s.guest.status, [...PENDING_STATUSES]));
  return rows.slice(0, MAX_REMINDERS);
}

export type SendSpec = {
  orgId: string;
  eventId: string;
  channel: Channel;
  kind: MessageKind;
  guestIds: string[] | null;
  template: TemplateInfo | null;
  provider: string;
  userName: string;
  userId: string | null;
};

type SendRun = { id: string; record: "new" | "scheduled" };

async function runSend(
  env: Env,
  db: DB,
  spec: SendSpec,
  run: SendRun,
): Promise<{ queued: number; skipped: { guestId: string; reason: string }[] } | { error: string; status: 400 | 404 | 409 }> {
  const startedAt = Date.now();
  const guests =
    spec.kind === "reminder"
      ? await guestsForReminder(db, spec.orgId, spec.eventId, spec.guestIds)
      : await guestsForInvitation(db, spec.orgId, spec.eventId, spec.guestIds ?? []);
  if (spec.kind === "invitation" && !guests.length) return { error: "guests_invalid", status: 400 };
  const r = await queueMessages(
    env,
    db,
    {
      orgId: spec.orgId,
      eventId: spec.eventId,
      channel: spec.channel,
      kind: spec.kind,
      guests,
      template: spec.template,
      provider: spec.provider,
      userName: spec.userName,
      batchId: run.id,
    },
    ({ queued, skipped }) =>
      run.record === "scheduled"
        ? db
            .update(s.sendBatch)
            .set({ state: "done", queued, skipped, guestIds: null, doneAt: Date.now() })
            .where(and(eq(s.sendBatch.id, run.id), eq(s.sendBatch.orgId, spec.orgId)))
        : db.insert(s.sendBatch).values({
            id: run.id,
            orgId: spec.orgId,
            eventId: spec.eventId,
            channel: spec.channel,
            kind: spec.kind,
            state: "done",
            queued,
            skipped,
            createdBy: spec.userName,
            createdById: spec.userId,
            createdAt: startedAt,
            doneAt: Date.now(),
          }),
  );
  if (r.refused) return { error: r.refused.error, status: r.refused.status };
  return { queued: r.queued, skipped: r.skipped };
}

export async function sendNow(env: Env, db: DB, spec: SendSpec) {
  const id = newId();
  const r = await runSend(env, db, spec, { id, record: "new" });
  return { ...r, batchId: id };
}

export async function sendLater(db: DB, spec: SendSpec, runAt: number) {
  const id = newId();
  const written = await batchOnWritableEvent(db, spec.orgId, spec.eventId, [
    db.insert(s.sendBatch).values({
      id,
      orgId: spec.orgId,
      eventId: spec.eventId,
      channel: spec.channel,
      kind: spec.kind,
      state: "scheduled",
      runAt,
      guestIds: spec.guestIds ? JSON.stringify(spec.guestIds) : null,
      template: spec.template ? JSON.stringify(spec.template) : null,
      createdBy: spec.userName,
      createdById: spec.userId,
      createdAt: Date.now(),
    }),
  ]);
  if (!written.ok) return { error: written.error, status: written.status };
  return { scheduled: { id, runAt } };
}

type ExportRecord = Pick<typeof s.sendBatch.$inferSelect, "id" | "state" | "handedOffAt" | "handedOffBy">;

export async function exportHandoffsOf(
  db: DB,
  orgId: string,
  eventId: string,
  exports: readonly ExportRecord[],
): Promise<Map<string, ExportHandoff>> {
  const invitations = exports.length
    ? await db
        .select({
          batchId: s.message.batchId,
          prepared: sql<number>`count(*) filter (where ${s.message.state} = 'prepared')`,
          proven: sql<number>`count(*) filter (where ${s.message.state} != 'prepared')`,
        })
        .from(s.message)
        .where(
          and(
            eq(s.message.orgId, orgId),
            eq(s.message.eventId, eventId),
            eq(s.message.channel, OUTSIDE_CHANNEL),
            inArray(
              s.message.batchId,
              exports.map((x) => x.id),
            ),
          ),
        )
        .groupBy(s.message.batchId)
    : [];
  const byExport = new Map(invitations.map((i) => [i.batchId, i]));
  return new Map(
    exports.map((x) => [
      x.id,
      exportHandoff({
        ...x,
        invitationsPrepared: Number(byExport.get(x.id)?.prepared ?? 0),
        invitationsProven: Number(byExport.get(x.id)?.proven ?? 0),
      }),
    ]),
  );
}

export async function sendsOf(db: DB, orgId: string, eventId: string): Promise<SendView[]> {
  const rows = await db
    .select()
    .from(s.sendBatch)
    .where(and(eq(s.sendBatch.orgId, orgId), eq(s.sendBatch.eventId, eventId)))
    .orderBy(desc(s.sendBatch.createdAt))
    .limit(50);
  const sent = rows.filter((r) => r.state === "done" && r.channel !== "outside" && r.queued > 0);
  const delivery = sent.length
    ? await db
        .select({
          batchId: s.message.batchId,
          total: count(),
          failed: sql<number>`count(*) filter (where ${s.message.state} = 'failed')`,
          pending: sql<number>`count(*) filter (where ${s.message.state} in ('queued', 'sending'))`,
        })
        .from(s.message)
        .where(
          and(
            eq(s.message.orgId, orgId),
            eq(s.message.eventId, eventId),
            eq(s.message.direction, "out"),
            inArray(
              s.message.batchId,
              sent.map((r) => r.id),
            ),
          ),
        )
        .groupBy(s.message.batchId)
    : [];
  const byBatch = new Map(delivery.map((d) => [d.batchId, d]));
  const handoffs = await exportHandoffsOf(
    db,
    orgId,
    eventId,
    rows.filter((r) => r.channel === OUTSIDE_CHANNEL),
  );
  return rows.map((r) => {
    const d = byBatch.get(r.id);
    const failed = d?.failed ?? 0;
    const reached = (d?.total ?? 0) - failed - (d?.pending ?? 0);
    let result: SendView["result"] = null;
    if (r.state === "done" && r.channel !== "outside") {
      if (!r.queued) result = "empty";
      else if (d?.pending) result = "sending";
      else if (reached <= 0 && failed > 0) result = "failed";
      else if (reached <= 0 && r.withdrawn > 0) result = "stopped";
      else if (failed > 0 || r.withdrawn > 0) result = "partial";
      else if (!d || d.total < r.queued) result = "processed";
    }
    return {
      id: r.id,
      channel: r.channel,
      kind: r.kind,
      state: r.state,
      runAt: r.runAt,
      queued: r.queued,
      skipped: r.skipped,
      guests: r.guestIds ? (JSON.parse(r.guestIds) as string[]).length : null,
      errorCode: r.errorCode,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
      doneAt: r.doneAt,
      result,
      failed,
      withdrawn: r.withdrawn,
      handoff: handoffs.get(r.id) ?? null,
    };
  });
}

const SCHEDULED_CLAIM_MS = 30 * 60 * 1000;

export async function dispatchDue(env: Env, db: DB, now = Date.now()): Promise<number> {
  const claimable = or(
    eq(s.sendBatch.state, "scheduled"),
    and(
      eq(s.sendBatch.state, "sending"),
      isNull(s.sendBatch.doneAt),
      or(isNull(s.sendBatch.claimedAt), lt(s.sendBatch.claimedAt, now - SCHEDULED_CLAIM_MS)),
    ),
  );
  const due = await db
    .select()
    .from(s.sendBatch)
    .where(and(claimable, lte(s.sendBatch.runAt, now)))
    .limit(20);
  let done = 0;
  for (const b of due) {
    const [claimed] = await db
      .update(s.sendBatch)
      .set({ state: "sending", claimedAt: now })
      .where(and(eq(s.sendBatch.id, b.id), eq(s.sendBatch.orgId, b.orgId), claimable))
      .returning({ id: s.sendBatch.id });
    if (!claimed) continue;
    const fail = (code: string) =>
      db
        .update(s.sendBatch)
        .set({ state: "failed", errorCode: code, doneAt: Date.now() })
        .where(and(eq(s.sendBatch.id, b.id), eq(s.sendBatch.orgId, b.orgId)));
    try {
      if (!env.SEND_QUEUE) {
        await fail("queue_not_configured");
        continue;
      }
      const [ev] = await db
        .select({ status: s.event.status, deletedAt: s.event.deletedAt })
        .from(s.event)
        .where(and(eq(s.event.id, b.eventId), eq(s.event.orgId, b.orgId)));
      if (!ev || ev.deletedAt !== null) {
        await fail("event_removed");
        continue;
      }
      if (!answersOpen(ev.status)) {
        await fail("event_closed");
        continue;
      }
      if (!isChannel(b.channel) || (b.kind !== "invitation" && b.kind !== "reminder")) {
        await fail("send_invalid");
        continue;
      }
      const [conn] = await db
        .select({ provider: s.channelConnection.provider })
        .from(s.channelConnection)
        .where(and(eq(s.channelConnection.orgId, b.orgId), eq(s.channelConnection.channel, b.channel)));
      const wa = b.channel === "whatsapp" ? await senderFor(env, db, b.orgId) : null;
      if (wa && !wa.ok) {
        await fail(wa.code);
        continue;
      }
      const r = await runSend(
        env,
        db,
        {
          orgId: b.orgId,
          eventId: b.eventId,
          channel: b.channel,
          kind: b.kind,
          guestIds: b.guestIds ? (JSON.parse(b.guestIds) as string[]) : null,
          template: b.template ? (JSON.parse(b.template) as TemplateInfo) : null,
          provider: wa?.ok ? wa.channel.provider : (conn?.provider ?? "resend"),
          userName: b.createdBy ?? "",
          userId: b.createdById,
        },
        { id: b.id, record: "scheduled" },
      );
      if ("error" in r) await fail(r.error);
      else done++;
    } catch (e) {
      if (!reportScheduledDbBusy(e, "scheduled:dispatch")) console.error("dispatch", "error", (e as Error)?.name ?? "Error");
      await fail("server_error");
    }
  }
  return done;
}

async function clearOldCounters(db: DB, now = Date.now()): Promise<void> {
  await db.delete(s.hitCounter).where(lt(s.hitCounter.windowStart, now - DAY_MS));
}

async function clearEndedSessions(db: DB, now = Date.now()): Promise<void> {
  await db.delete(s.session).where(lt(s.session.expiresAt, new Date(now)));
}

export async function handleScheduled(env: Env, scheduledTime?: number): Promise<void> {
  const db = drizzle(env.DB, { schema: s });
  await dispatchDue(env, db);
  const now = autoNow(env, scheduledTime);
  try {
    await runAuto(env, db, now);
  } catch (e) {
    if (!reportScheduledDbBusy(e, "scheduled:auto")) console.error("auto", "error", (e as Error)?.name ?? "Error");
  }
  try {
    await retryHeld(env, db, now);
  } catch (e) {
    if (!reportScheduledDbBusy(e, "scheduled:held_retry")) console.error("held_retry", "error", (e as Error)?.name ?? "Error");
  }
  await clearOldCounters(db);
  await clearOldFailures(db);
  await clearEndedSessions(db);
  let purgeFailed: unknown = null;
  try {
    await purgeDeletedEvents(db);
  } catch (e) {
    if (!reportScheduledDbBusy(e, "scheduled:purge")) purgeFailed = e;
  }
  const store = fileStore(env);
  try {
    await purgeOrphanedPeople(db);
  } catch (error) {
    if (!reportScheduledDbBusy(error, "scheduled:purge_orphaned_people"))
      console.error("purge_orphaned_people", error instanceof Error ? error.name : "Error");
  }
  await cleanPersonPhotos(db, store);
  if (purgeFailed) throw purgeFailed;
}
