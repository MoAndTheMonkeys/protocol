import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import { emailKey, RETRY_RULE, waNumber } from "@protocol/domain";
import type { DB } from "../context.ts";
import { newId } from "../ids.ts";
import { batchOf, exists, insertIf } from "../writes.ts";
import { chunks } from "./plan.ts";
import type { GuestRow } from "../serialize.ts";
import { guestDisplay } from "./rows.ts";

export type ContactKeys = { phone: string | null; email: string | null };
export type StopList = (contact: ContactKeys) => boolean;

export const keysOf = (g: ContactKeys): ContactKeys => ({ phone: waNumber(g.phone), email: emailKey(g.email) });

const KEYS_PER_STATEMENT = 5000;

export async function stopListFor(db: DB, orgId: string, contacts: readonly ContactKeys[]): Promise<StopList> {
  const reads = (["phone", "email"] as const).flatMap((kind) => {
    const keys = [...new Set(contacts.map((k) => k[kind]).filter((x) => x !== null))];
    return chunks(keys, KEYS_PER_STATEMENT).map((part) =>
      db
        .select({ kind: s.doNotMessage.keyKind, key: s.doNotMessage.key })
        .from(s.doNotMessage)
        .where(
          and(
            eq(s.doNotMessage.orgId, orgId),
            eq(s.doNotMessage.keyKind, kind),
            sql`${s.doNotMessage.key} in (select value from json_each(${JSON.stringify(part)}))`,
          ),
        ),
    );
  });
  const [first, ...rest] = reads;
  const rows = first ? (await db.batch([first, ...rest])).flat() : [];
  const stopped = new Set(rows.map((r) => `${r.kind}:${r.key}`));
  return (k) => Boolean((k.phone && stopped.has(`phone:${k.phone}`)) || (k.email && stopped.has(`email:${k.email}`)));
}

export async function stopAll(
  db: DB,
  orgId: string,
  keys: { phone: string | null; email: string | null },
  source: string,
  guest: GuestRow | null,
  via: string | null,
  when: SQL = sql`true`,
): Promise<boolean> {
  const t = Date.now();
  const items: BatchItem<"sqlite">[] = [];
  for (const [keyKind, key] of [
    ["phone", keys.phone],
    ["email", keys.email],
  ] as const) {
    if (key) {
      const already = exists(
        s.doNotMessage,
        and(eq(s.doNotMessage.orgId, orgId), eq(s.doNotMessage.keyKind, keyKind), eq(s.doNotMessage.key, key)),
      );
      items.push(insertIf(db, s.doNotMessage, { id: newId(), orgId, keyKind, key, source, createdAt: t }, sql`${when} and not ${already}`));
    }
  }
  const targets = [keys.phone, keys.email].filter((x): x is string => Boolean(x));
  if (targets.length) {
    items.push(
      db
        .delete(s.message)
        .where(
          and(
            eq(s.message.orgId, orgId),
            eq(s.message.direction, "out"),
            eq(s.message.state, "queued"),
            eq(s.message.autoRule, RETRY_RULE),
            inArray(s.message.toKey, targets),
            when,
          ),
        ),
    );
    items.push(
      db
        .update(s.message)
        .set({ state: "failed", errorCode: "do_not_message", failedAt: t })
        .where(
          and(
            eq(s.message.orgId, orgId),
            eq(s.message.direction, "out"),
            eq(s.message.state, "queued"),
            inArray(s.message.toKey, targets),
            when,
          ),
        ),
    );
  }
  if (guest) {
    items.push(
      insertIf(
        db,
        s.activity,
        {
          id: newId(),
          orgId,
          eventId: guest.eventId,
          guestId: guest.id,
          userId: null,
          userName: guestDisplay(guest),
          action: "opt_out",
          via,
          at: t,
        },
        when,
      ),
    );
  }
  items.push(
    db
      .select({ id: s.organization.id })
      .from(s.organization)
      .where(and(eq(s.organization.id, orgId), when)),
  );
  const landed = (await batchOf(db, items)).at(-1) as { id: string }[];
  return landed.length > 0;
}
