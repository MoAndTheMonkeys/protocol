import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import { HANDED_OFF, OUTSIDE_CHANNEL, PREPARED } from "@protocol/domain";
import { newCallMark } from "../../callMark.ts";
import { type DB } from "../../context.ts";
import { chunks } from "../../invitations/plan.ts";
import { insertFrom, sqlId } from "../../writes.ts";

const ROWS_PER_STATEMENT = 1000;

const rowField = (key: string) => sql.raw(`json_extract(j.value, '$.${key}')`);

const jsonRows = (json: string) => sql`json_each(${json}) as j`;

const rowGuest = (orgId: string, eventId: string, more: SQL) =>
  and(
    eq(s.guest.id, rowField("id")),
    sql`+${s.guest.orgId} = ${orgId}`,
    sql`+${s.guest.eventId} = ${eventId}`,
    isNull(s.guest.deletedAt),
    more,
  )!;

const rowsWithGuest = (json: string, guard: SQL) => sql`${jsonRows(json)} cross join ${s.guest} where ${guard}`;

export type SaveScope = { orgId: string; eventId: string; importId: string; userId: string; userName: string; t: number };

export function statusWrites(
  db: DB,
  sc: SaveScope,
  rows: { id: string; v: number; from: string; to: string; via: string | null }[],
): BatchItem<"sqlite">[] {
  const { orgId, eventId, importId, userId, userName, t } = sc;
  const guard = rowGuest(orgId, eventId, eq(s.guest.version, rowField("v")));
  return chunks(rows, ROWS_PER_STATEMENT).flatMap((part) => {
    const json = JSON.stringify(part);
    return [
      insertFrom(
        db,
        s.activity,
        {
          id: sqlId,
          orgId,
          eventId,
          guestId: sql`${s.guest.id}`,
          userId,
          userName,
          action: "update",
          field: "status",
          oldValue: rowField("from"),
          newValue: rowField("to"),
          via: "sender",
          at: t,
        },
        rowsWithGuest(json, guard),
      ),
      insertFrom(
        db,
        s.answerImportChange,
        {
          id: sqlId,
          orgId,
          importId,
          guestId: sql`${s.guest.id}`,
          kind: "status",
          oldStatus: rowField("from"),
          newStatus: rowField("to"),
          oldAnswerVia: rowField("via"),
          versionAfter: sql`${rowField("v")} + 1`,
          createdAt: t,
        },
        rowsWithGuest(json, guard),
      ),
      db
        .update(s.guest)
        .set({ status: rowField("to"), answerVia: "sender", version: sql`${rowField("v")} + 1`, updatedAt: t, updatedBy: userName })
        .from(jsonRows(json))
        .where(guard),
    ];
  });
}

export function flagWrites(db: DB, sc: SaveScope, rows: { id: string; reason: string }[]): BatchItem<"sqlite">[] {
  const { orgId, eventId, importId, userId, userName, t } = sc;
  const guard = rowGuest(orgId, eventId, isNull(s.guest.needsCallAt));
  return chunks(rows, ROWS_PER_STATEMENT).flatMap((part) => {
    const json = JSON.stringify(part);
    return [
      insertFrom(
        db,
        s.answerImportChange,
        {
          id: sqlId,
          orgId,
          importId,
          guestId: sql`${s.guest.id}`,
          kind: "needs_call",
          flaggedAt: newCallMark(t),
          createdAt: t,
        },
        rowsWithGuest(json, guard),
      ),
      insertFrom(
        db,
        s.activity,
        {
          id: sqlId,
          orgId,
          eventId,
          guestId: sql`${s.guest.id}`,
          userId,
          userName,
          action: "needs_call",
          field: rowField("reason"),
          via: "sender",
          at: t,
        },
        rowsWithGuest(json, guard),
      ),
      db
        .update(s.guest)
        .set({ needsCallAt: newCallMark(t), updatedAt: t })
        .from(jsonRows(json))
        .where(guard),
    ];
  });
}

export function handoffProvenByThisSave(db: DB, sc: SaveScope): BatchItem<"sqlite"> {
  const anotherOutsideInvitationOfTheGuest = (which: SQL) =>
    sql`exists (select 1 from message o where o.event_id = "message"."event_id" and o.guest_id = "message"."guest_id"
      and +o.org_id = ${sc.orgId} and +o.direction = 'out' and o.channel = ${OUTSIDE_CHANNEL} and ${which})`;
  const alreadyHandedOff = anotherOutsideInvitationOfTheGuest(sql`o.state != ${PREPARED}`);
  const olderAndPrepared = anotherOutsideInvitationOfTheGuest(
    sql`o.state = ${PREPARED} and (o.created_at < "message"."created_at" or (o.created_at = "message"."created_at" and o.rowid < "message".rowid))`,
  );
  return db
    .update(s.message)
    .set({ state: HANDED_OFF, sentAt: sc.t })
    .where(
      and(
        eq(s.message.eventId, sc.eventId),
        sql`+${s.message.orgId} = ${sc.orgId}`,
        sql`+${s.message.direction} = 'out'`,
        eq(s.message.channel, OUTSIDE_CHANNEL),
        eq(s.message.state, PREPARED),
        sql`${s.message.guestId} in (select c.guest_id from answer_import_change c where c.import_id = ${sc.importId} and c.org_id = ${sc.orgId})`,
        sql`not ${alreadyHandedOff}`,
        sql`not ${olderAndPrepared}`,
      ),
    );
}
