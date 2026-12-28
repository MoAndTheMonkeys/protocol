import { and, eq, inArray, isNotNull, lt, notExists, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { AnySQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import * as s from "@protocol/db";
import { DAY_MS, purgeCutoff } from "@protocol/domain";
import type { DB } from "./context.ts";
import type { FileStore } from "./files.ts";

const EVENTS_PER_RUN = 20;
const PURGE_BUDGET_MS = 10_000;
const ROWS_PER_STATEMENT = 2_000;
const ORPHANS_PER_RUN = 20;
const CLEANUPS_PER_RUN = 100;
const READ_YIELD_MS = 10;
const PURGING = 1;

const yieldToReads = () => new Promise<void>((resolve) => setTimeout(resolve, READ_YIELD_MS));

export async function purgeDeletedEvents(db: DB, now = Date.now()): Promise<{ gone: number }> {
  const deadline = Date.now() + PURGE_BUDGET_MS;
  const cutoff = purgeCutoff(now);
  const due = await db
    .select({ id: s.event.id, orgId: s.event.orgId })
    .from(s.event)
    .where(and(isNotNull(s.event.deletedAt), lt(s.event.deletedAt, cutoff)))
    .limit(EVENTS_PER_RUN);
  let gone = 0;
  for (const ev of due) {
    const result = await purgeEvent(db, ev, cutoff, deadline);
    if (result === "paused") break;
    if (result === "gone") gone++;
  }
  return { gone };
}

type EventTable = SQLiteTable & { eventId: AnySQLiteColumn; orgId: AnySQLiteColumn };

async function purgeEvent(
  db: DB,
  ev: { id: string; orgId: string },
  cutoff: number,
  deadline: number,
): Promise<"gone" | "paused" | "skipped"> {
  const stillDue = sql`exists (select 1 from "event" e where e.id = ${ev.id} and e.org_id = ${ev.orgId} and e.deleted_at is not null and e.deleted_at < ${cutoff})`;
  const scope = (table: EventTable) => sql`${table.eventId} = ${ev.id} and ${table.orgId} = ${ev.orgId}`;
  const bounded = (table: SQLiteTable, where: SQL, limit = ROWS_PER_STATEMENT) =>
    sql`rowid in (select rowid from ${table} where ${stillDue} and ${where} limit ${limit})`;
  const eventRows = (table: EventTable) => bounded(table, scope(table));
  const imports = db.select({ id: s.answerImport.id }).from(s.answerImport).where(scope(s.answerImport));
  const messages = db.select({ id: s.message.id }).from(s.message).where(scope(s.message));
  const drained = async (stmts: readonly BatchItem<"sqlite">[]): Promise<boolean> => {
    for (const stmt of stmts) {
      while (true) {
        if (Date.now() >= deadline) return false;
        const [result] = (await db.batch([stmt])) as [D1Result];
        if (result.meta.changes < ROWS_PER_STATEMENT) break;
        await yieldToReads();
      }
    }
    return true;
  };

  if (Date.now() >= deadline) return "paused";
  const [marked] = await db.batch([
    db
      .update(s.event)
      .set({ deletedAt: PURGING })
      .where(and(eq(s.event.id, ev.id), eq(s.event.orgId, ev.orgId), isNotNull(s.event.deletedAt), lt(s.event.deletedAt, cutoff))),
  ]);
  if (marked.meta.changes !== 1) return "skipped";

  const deletes = [
    db.delete(s.activity).where(eventRows(s.activity)),
    db
      .delete(s.answerImportChange)
      .where(
        bounded(
          s.answerImportChange,
          sql`${s.answerImportChange.orgId} = ${ev.orgId} and ${inArray(s.answerImportChange.importId, imports)}`,
        ),
      ),
    db.delete(s.answerImport).where(eventRows(s.answerImport)),
    db.delete(s.answerToken).where(eventRows(s.answerToken)),
    db
      .update(s.platformSend)
      .set({ messageId: null, toKey: "" })
      .where(bounded(s.platformSend, sql`${s.platformSend.orgId} = ${ev.orgId} and ${inArray(s.platformSend.messageId, messages)}`)),
    db.delete(s.message).where(eventRows(s.message)),
    db.delete(s.sendBatch).where(eventRows(s.sendBatch)),
    db.delete(s.consent).where(eventRows(s.consent)),
    db.delete(s.importJob).where(eventRows(s.importJob)),
    db.delete(s.assistantRequest).where(eventRows(s.assistantRequest)),
    db.delete(s.eventDetail).where(eventRows(s.eventDetail)),
    db.delete(s.memberEvent).where(eventRows(s.memberEvent)),
    db.delete(s.autoMark).where(eventRows(s.autoMark)),
    db.delete(s.autoRule).where(eventRows(s.autoRule)),
    db.delete(s.arrival).where(eventRows(s.arrival)),
    db.delete(s.placement).where(eventRows(s.placement)),
    db.delete(s.zone).where(eventRows(s.zone)),
    db.delete(s.hall).where(eventRows(s.hall)),
  ];
  if (!(await drained(deletes))) return "paused";

  const guestLimit = ROWS_PER_STATEMENT / 2;
  const guests = bounded(s.guest, scope(s.guest), guestLimit);
  const exclusivePeople = db.select({ id: s.person.id }).from(s.person).where(sql`
    ${s.person.orgId} = ${ev.orgId} and ${stillDue} and ${s.person.id} in (
      select g.person_id from guest g where ${guests} and g.person_id is not null
      and not exists (select 1 from guest other where other.person_id = g.person_id and other.org_id = g.org_id and other.event_id <> g.event_id)
    )`);
  while (true) {
    if (Date.now() >= deadline) return "paused";
    const [, , result] = await db.batch([
      db
        .insert(s.personPhotoCleanup)
        .select(
          db
            .select({ r2Key: s.personPhoto.r2Key })
            .from(s.personPhoto)
            .where(and(eq(s.personPhoto.orgId, ev.orgId), inArray(s.personPhoto.personId, exclusivePeople))),
        )
        .onConflictDoNothing(),
      db.delete(s.person).where(inArray(s.person.id, exclusivePeople)),
      db.delete(s.guest).where(guests),
    ]);
    if (result.meta.changes < guestLimit) break;
    await yieldToReads();
  }

  if (!(await drained([db.delete(s.guestType).where(eventRows(s.guestType)), db.delete(s.eventSession).where(eventRows(s.eventSession))])))
    return "paused";

  if (Date.now() >= deadline) return "paused";
  const [, result] = await db.batch([
    db
      .insert(s.personPhotoCleanup)
      .select(
        db
          .select({ r2Key: sql<string>`${s.cardDesign.backgroundKey}`.as("r2_key") })
          .from(s.cardDesign)
          .where(and(scope(s.cardDesign), isNotNull(s.cardDesign.backgroundKey), stillDue)),
      )
      .onConflictDoNothing(),
    db.delete(s.event).where(and(eq(s.event.id, ev.id), eq(s.event.orgId, ev.orgId), stillDue)),
  ]);
  return result.meta.changes === 1 ? "gone" : "skipped";
}

export async function purgeOrphanedPeople(db: DB, now = Date.now()): Promise<void> {
  const cutoff = now - DAY_MS;
  const linked = db.select({ id: s.guest.id }).from(s.guest).where(eq(s.guest.personId, s.person.id));
  const orphans = db
    .select({ id: s.person.id })
    .from(s.person)
    .where(and(lt(s.person.createdAt, cutoff), lt(s.person.updatedAt, cutoff), notExists(linked)))
    .orderBy(s.person.id)
    .limit(ORPHANS_PER_RUN);
  await db.batch([
    db
      .insert(s.personPhotoCleanup)
      .select(db.select({ r2Key: s.personPhoto.r2Key }).from(s.personPhoto).where(inArray(s.personPhoto.personId, orphans)))
      .onConflictDoNothing(),
    db.delete(s.person).where(inArray(s.person.id, orphans)),
  ]);
}

export async function cleanPersonPhotos(db: DB, store: FileStore | null, key?: string): Promise<void> {
  if (!store) return;
  const photos = await db
    .select()
    .from(s.personPhotoCleanup)
    .where(key === undefined ? undefined : eq(s.personPhotoCleanup.r2Key, key))
    .limit(CLEANUPS_PER_RUN);
  if (photos.length === 0) return;
  await store.delete(photos.map((photo) => photo.r2Key));
  await db.delete(s.personPhotoCleanup).where(
    inArray(
      s.personPhotoCleanup.r2Key,
      photos.map((photo) => photo.r2Key),
    ),
  );
}
