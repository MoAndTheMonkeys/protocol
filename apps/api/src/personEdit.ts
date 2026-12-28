import { and, eq, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import type { DB } from "./context.ts";
import { eventTakesWrites, insertFrom, jsonField, jsonRows, sqlId } from "./writes.ts";

export type PlannedWriteThrough = {
  id: string;
  version: number;
  eventId: string;
  history: Record<string, [string | null, string | null]>;
  [field: string]: unknown;
};

const valueOrKeep = (field: "name" | "nameKey" | "honorific" | "position" | "entity" | "phone" | "email" | "stars") =>
  sql`case when json_type(j.value, ${`$.${field}`}) is null then ${s.guest[field]} else ${jsonField(field)} end`;

export function writeThroughItems(
  db: DB,
  a: { orgId: string; user: { id: string; name: string }; t: number; personStillAsRead: SQL },
  planned: readonly PlannedWriteThrough[],
): BatchItem<"sqlite">[] {
  const guestAsRead = and(
    eq(s.guest.id, jsonField("id")),
    sql`+${s.guest.orgId} = ${a.orgId}`,
    eq(s.guest.version, jsonField("version")),
    eventTakesWrites(a.orgId, jsonField("eventId")),
  );
  return jsonRows(planned).flatMap((from) => [
    insertFrom(
      db,
      s.activity,
      {
        id: sqlId,
        orgId: a.orgId,
        eventId: jsonField("eventId"),
        guestId: jsonField("id"),
        userId: a.user.id,
        userName: a.user.name,
        action: "update",
        field: sql`h.key`,
        oldValue: sql`json_extract(h.value, '$[0]')`,
        newValue: sql`json_extract(h.value, '$[1]')`,
        at: a.t,
      },
      sql`${from} cross join json_each(j.value, '$.history') h where ${a.personStillAsRead} and exists (select 1 from ${s.guest} where ${guestAsRead})`,
    ),
    db
      .update(s.guest)
      .set({
        name: valueOrKeep("name"),
        nameKey: valueOrKeep("nameKey"),
        honorific: valueOrKeep("honorific"),
        position: valueOrKeep("position"),
        entity: valueOrKeep("entity"),
        phone: valueOrKeep("phone"),
        email: valueOrKeep("email"),
        stars: valueOrKeep("stars"),
        version: sql`${s.guest.version} + 1`,
        updatedAt: a.t,
        updatedBy: a.user.name,
      })
      .from(from)
      .where(and(guestAsRead, a.personStillAsRead))
      .returning({ id: s.guest.id }) as unknown as BatchItem<"sqlite">,
  ]);
}

export const writtenThrough = (results: readonly unknown[]) => results.reduce<number>((n, r) => n + (Array.isArray(r) ? r.length : 0), 0);
