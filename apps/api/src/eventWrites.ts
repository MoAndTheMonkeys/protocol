import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import { READ_ONLY_EVENT_STATUSES } from "@protocol/domain";
import { eventWriteRefusal, type AppEnv, type DB, type EventWriteRefusal } from "./context.ts";

const READ_ONLY_EVENT_STOPPED_THE_BATCH = /NOT NULL constraint failed: event\.status/i;

function stoppedByReadOnlyEvent(e: unknown): boolean {
  for (let x: unknown = e, depth = 0; x && depth < 5; x = (x as { cause?: unknown }).cause, depth++)
    if (READ_ONLY_EVENT_STOPPED_THE_BATCH.test(String((x as { message?: unknown }).message ?? x))) return true;
  return false;
}

const failIfEventTakesNoWrites = (db: DB, orgId: string, eventId: string): BatchItem<"sqlite"> =>
  db
    .update(s.event)
    .set({ status: sql`null` })
    .where(
      and(
        eq(s.event.id, eventId),
        eq(s.event.orgId, orgId),
        or(isNotNull(s.event.deletedAt), inArray(s.event.status, [...READ_ONLY_EVENT_STATUSES])),
      ),
    ) as unknown as BatchItem<"sqlite">;

export type EventWriteRefused = { ok: false } & EventWriteRefusal;

export async function batchOnWritableEvent(
  db: DB,
  orgId: string,
  eventId: string,
  items: BatchItem<"sqlite">[],
): Promise<{ ok: true; results: unknown[] } | EventWriteRefused> {
  try {
    const [, ...results] = await db.batch([failIfEventTakesNoWrites(db, orgId, eventId), ...items]);
    return { ok: true, results };
  } catch (e) {
    if (!stoppedByReadOnlyEvent(e)) throw e;
    const refused = await eventWriteRefusal(db, orgId, eventId);
    return { ok: false, ...(refused ?? { error: "event_closed", status: 409 }) };
  }
}

const STATEMENTS_PER_BATCH_AFTER_THE_GUARD = 99;

export async function groupsOnWritableEvent(
  db: DB,
  orgId: string,
  eventId: string,
  groups: readonly BatchItem<"sqlite">[][],
): Promise<{ ok: true } | EventWriteRefused> {
  let batch: BatchItem<"sqlite">[] = [];
  const flush = async () => {
    const landed = batch.length ? await batchOnWritableEvent(db, orgId, eventId, batch) : ({ ok: true } as const);
    batch = [];
    return landed;
  };
  for (const group of groups) {
    if (batch.length && batch.length + group.length > STATEMENTS_PER_BATCH_AFTER_THE_GUARD) {
      const landed = await flush();
      if (!landed.ok) return landed;
    }
    batch.push(...group);
  }
  const landed = await flush();
  return landed.ok ? { ok: true } : landed;
}

const refusalOf = ({ error, status }: EventWriteRefusal) => new HTTPException(status, { res: Response.json({ error }, { status }) });

function refuseIf(refusal: EventWriteRefusal | null): void {
  if (refusal) throw refusalOf(refusal);
}

export const requireWritable = async (db: DB, orgId: string, eventId: string): Promise<void> =>
  refuseIf(await eventWriteRefusal(db, orgId, eventId));

export async function landOnEvent(db: DB, orgId: string, eventId: string, items: BatchItem<"sqlite">[]): Promise<unknown[]> {
  const landed = await batchOnWritableEvent(db, orgId, eventId, items);
  if (!landed.ok) throw refusalOf(landed);
  return landed.results;
}

type WritableEvent = { eventId: string; land: (items: BatchItem<"sqlite">[]) => Promise<unknown[]> };

export const writableEvent = createMiddleware<AppEnv & { Variables: WritableEvent }>(async (c, next) => {
  const { db, orgId } = c.var;
  const eventId = c.req.param("eventId")!;
  await requireWritable(db, orgId, eventId);
  c.set("eventId", eventId);
  c.set("land", (items) => landOnEvent(db, orgId, eventId, items));
  await next();
});
