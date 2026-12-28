import { and, desc, eq, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import type { DB } from "../context.ts";
import { batchOnWritableEvent } from "../eventWrites.ts";
import { newId } from "../ids.ts";
import { randomToken, sha256Hex } from "../secrets.ts";

export const guestAnswerTokens = (orgId: string, guestId: string) =>
  and(eq(s.answerToken.orgId, orgId), eq(s.answerToken.guestId, guestId));

export function answerTokenValues(row: Omit<typeof s.answerToken.$inferInsert, "seatsMax">) {
  return {
    ...row,
    seatsMax: sql<number>`(select coalesce(
      (select ${s.answerToken.seatsMax} from ${s.answerToken}
        where ${s.answerToken.orgId} = ${s.guest.orgId} and ${s.answerToken.guestId} = ${s.guest.id}
        order by ${s.answerToken.createdAt} desc, ${s.answerToken.id} desc limit 1),
      ${s.guest.seats}
    ) from ${s.guest} where ${s.guest.orgId} = ${row.orgId} and ${s.guest.id} = ${row.guestId})`,
  };
}

export const ANSWER_TOKENS_PER_INSERT = 10;

export const guestAllotment = sql<number | null>`(select k.seats_max from answer_token k
  where k.org_id = "guest"."org_id" and k.guest_id = "guest"."id"
  order by k.created_at desc, k.id desc limit 1)`;

export async function allotmentOf(db: DB, orgId: string, guestId: string): Promise<number | null> {
  const [k] = await db
    .select({ seatsMax: s.answerToken.seatsMax })
    .from(s.answerToken)
    .where(guestAnswerTokens(orgId, guestId))
    .orderBy(desc(s.answerToken.createdAt), desc(s.answerToken.id))
    .limit(1);
  return k?.seatsMax ?? null;
}

export async function mintToken(
  db: DB,
  m: { orgId: string; eventId: string; guestId: string; messageId: string },
): Promise<{ id: string; token: string } | null> {
  const token = randomToken(24);
  const id = newId();
  const written = await batchOnWritableEvent(db, m.orgId, m.eventId, [
    db.insert(s.answerToken).values(answerTokenValues({ id, ...m, tokenHash: await sha256Hex(token), createdAt: Date.now() })),
  ]);
  return written.ok ? { id, token } : null;
}
