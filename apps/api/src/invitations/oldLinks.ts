import { and, eq, exists as existsQuery, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import { SENT_STATES } from "@protocol/domain";
import type { DB } from "../context.ts";
import { batchOf, exists, guestAt, jsonField, jsonRows } from "../writes.ts";
import { keysOf, type ContactKeys } from "./stopList.ts";
import { guestAnswerTokens } from "./tokens.ts";

type SentMessage = Pick<typeof s.message.$inferSelect, "state" | "toKey" | "linkStoppedAt">;

function wentToAnOldContact(m: SentMessage, contact: ContactKeys): boolean {
  if (!m.toKey || m.linkStoppedAt !== null || !(SENT_STATES as readonly string[]).includes(m.state)) return false;
  const { phone, email } = keysOf(contact);
  return m.toKey !== phone && m.toKey !== email;
}

const liveLinkOfTheMessage = (db: DB) =>
  existsQuery(
    db
      .select({ one: sql`1` })
      .from(s.answerToken)
      .where(
        and(
          eq(s.answerToken.guestId, s.message.guestId),
          eq(s.answerToken.messageId, s.message.id),
          sql`+${s.answerToken.orgId} = ${s.message.orgId}`,
          isNull(s.answerToken.revokedAt),
        ),
      ),
  );

export async function guestsWithAnOldLink(db: DB, orgId: string, guests: readonly (ContactKeys & { id: string })[]): Promise<Set<string>> {
  const m = s.message;
  const contacts = guests.map((g) => ({ id: g.id, ...keysOf(g) }));
  const found = await Promise.all(
    jsonRows(contacts).map((from) =>
      db
        .selectDistinct({ guestId: sql<string>`${jsonField("id")}` })
        .from(from)
        .innerJoin(m, eq(m.guestId, jsonField("id")))
        .where(
          and(
            sql`+${m.orgId} = ${orgId}`,
            eq(m.direction, "out"),
            isNotNull(m.toKey),
            isNull(m.linkStoppedAt),
            inArray(m.state, [...SENT_STATES]),
            sql`${m.toKey} is not ${jsonField("phone")}`,
            sql`${m.toKey} is not ${jsonField("email")}`,
            liveLinkOfTheMessage(db),
          ),
        ),
    ),
  );
  return new Set(found.flat().map((x) => x.guestId));
}

export async function stopLinks(
  db: DB,
  orgId: string,
  guest: ContactKeys & { id: string; version: number },
  which: "every link" | "links sent to an old contact",
): Promise<{ stopped: number } | "stale"> {
  const sent = await db
    .select({ id: s.message.id, state: s.message.state, toKey: s.message.toKey, linkStoppedAt: s.message.linkStoppedAt })
    .from(s.message)
    .where(and(eq(s.message.guestId, guest.id), sql`+${s.message.orgId} = ${orgId}`, eq(s.message.direction, "out")));
  const old = JSON.stringify(sent.filter((m) => wentToAnOldContact(m, guest)).map((m) => m.id));
  const isOld = (id: typeof s.message.id | typeof s.answerToken.messageId) => sql`${id} in (select value from json_each(${old}))`;
  const t = Date.now();
  const unchanged = exists(s.guest, guestAt(orgId, guest.id, guest.version));
  const [still, stopped] = (await batchOf(db, [
    db
      .select({ id: s.guest.id })
      .from(s.guest)
      .where(guestAt(orgId, guest.id, guest.version)),
    db
      .update(s.answerToken)
      .set({ revokedAt: t })
      .where(
        and(
          guestAnswerTokens(orgId, guest.id),
          isNull(s.answerToken.revokedAt),
          which === "every link" ? undefined : isOld(s.answerToken.messageId),
          unchanged,
        ),
      )
      .returning({ id: s.answerToken.id }),
    db
      .update(s.message)
      .set({ linkStoppedAt: t, dedupeKey: sql`case when ${s.message.autoRule} is null then null else ${s.message.dedupeKey} end` })
      .where(and(eq(s.message.orgId, orgId), eq(s.message.guestId, guest.id), isOld(s.message.id), unchanged)),
  ])) as [{ id: string }[], { id: string }[], unknown];
  return still.length ? { stopped: stopped.length } : "stale";
}
