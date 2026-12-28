import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import { assignmentsToSave, canBeNarrowed, isRole, type EventLimit } from "@protocol/domain";
import { runBatch, type DB } from "./context.ts";

const D1_SAFE_BOUND_VALUES = 90;
const ASSIGNMENT_ROW_BOUND_VALUES = 5;
const IN_CHUNK = D1_SAFE_BOUND_VALUES;
const ROWS_PER_INSERT = Math.floor(D1_SAFE_BOUND_VALUES / ASSIGNMENT_ROW_BOUND_VALUES);

export async function limitsOf(db: DB, orgId: string): Promise<Map<string, string[]>> {
  const rows = await db
    .select({ userId: s.memberEventLimit.userId, eventId: s.memberEvent.eventId })
    .from(s.memberEventLimit)
    .leftJoin(s.memberEvent, and(eq(s.memberEvent.orgId, s.memberEventLimit.orgId), eq(s.memberEvent.userId, s.memberEventLimit.userId)))
    .where(eq(s.memberEventLimit.orgId, orgId));
  const out = new Map<string, string[]>();
  for (const r of rows) {
    const list = out.get(r.userId) ?? [];
    if (r.eventId) list.push(r.eventId);
    out.set(r.userId, list);
  }
  return out;
}

export async function liveEventIds(db: DB, orgId: string, ids: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const rows = await db
      .select({ id: s.event.id })
      .from(s.event)
      .where(and(eq(s.event.orgId, orgId), isNull(s.event.deletedAt), inArray(s.event.id, ids.slice(i, i + IN_CHUNK))));
    for (const r of rows) found.add(r.id);
  }
  return found;
}

async function notPurgedEventIds(db: DB, orgId: string, ids: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const rows = await db
      .select({ id: s.event.id })
      .from(s.event)
      .where(and(eq(s.event.orgId, orgId), inArray(s.event.id, ids.slice(i, i + IN_CHUNK))));
    for (const r of rows) found.add(r.id);
  }
  return found;
}

async function deletedAssignments(db: DB, orgId: string, userId: string): Promise<string[]> {
  const rows = await db
    .select({ id: s.memberEvent.eventId })
    .from(s.memberEvent)
    .innerJoin(s.event, and(eq(s.event.id, s.memberEvent.eventId), eq(s.event.orgId, orgId), isNotNull(s.event.deletedAt)))
    .where(and(eq(s.memberEvent.orgId, orgId), eq(s.memberEvent.userId, userId)));
  return rows.map((r) => r.id);
}

const insertAssignments = (
  db: DB,
  orgId: string,
  userId: string,
  eventIds: readonly string[],
  by: string | null,
  t: number,
): BatchItem<"sqlite">[] => {
  const items: BatchItem<"sqlite">[] = [];
  for (let i = 0; i < eventIds.length; i += ROWS_PER_INSERT) {
    items.push(
      db
        .insert(s.memberEvent)
        .values(eventIds.slice(i, i + ROWS_PER_INSERT).map((eventId) => ({ orgId, userId, eventId, createdAt: t, createdBy: by }))),
    );
  }
  return items;
};

export const clearLimitItems = (db: DB, orgId: string, userId: string): BatchItem<"sqlite">[] => [
  db.delete(s.memberEvent).where(and(eq(s.memberEvent.orgId, orgId), eq(s.memberEvent.userId, userId))),
  db.delete(s.memberEventLimit).where(and(eq(s.memberEventLimit.orgId, orgId), eq(s.memberEventLimit.userId, userId))),
];

export async function saveLimit(
  db: DB,
  orgId: string,
  userId: string,
  limit: EventLimit,
  by: string | null,
  opts: { keepDeleted?: boolean } = {},
): Promise<"all" | string[]> {
  if (limit.all) {
    await runBatch(db, clearLimitItems(db, orgId, userId));
    return "all";
  }
  const live = await liveEventIds(db, orgId, limit.eventIds);
  const ids = assignmentsToSave(limit.eventIds, live, opts.keepDeleted === false ? [] : await deletedAssignments(db, orgId, userId));
  const t = Date.now();
  await runBatch(db, [
    db.delete(s.memberEvent).where(and(eq(s.memberEvent.orgId, orgId), eq(s.memberEvent.userId, userId))),
    db
      .insert(s.memberEventLimit)
      .values({ orgId, userId, updatedAt: t, updatedBy: by })
      .onConflictDoUpdate({ target: [s.memberEventLimit.orgId, s.memberEventLimit.userId], set: { updatedAt: t, updatedBy: by } }),
    ...insertAssignments(db, orgId, userId, ids, by, t),
  ]);
  return ids;
}

export const assignCreatorItem = (db: DB, orgId: string, userId: string, eventId: string, by: string, t: number): BatchItem<"sqlite"> =>
  db.insert(s.memberEvent).values({ orgId, userId, eventId, createdAt: t, createdBy: by }).onConflictDoNothing();

async function invitationLimitOf(db: DB, orgId: string, invitationId: string): Promise<string[] | null> {
  const [row] = await db
    .select({ eventIds: s.invitationEventLimit.eventIds })
    .from(s.invitationEventLimit)
    .where(and(eq(s.invitationEventLimit.invitationId, invitationId), eq(s.invitationEventLimit.orgId, orgId)));
  return row ? readIds(row.eventIds) : null;
}

export async function invitationLimitsOf(db: DB, orgId: string): Promise<Map<string, string[]>> {
  const rows = await db.select().from(s.invitationEventLimit).where(eq(s.invitationEventLimit.orgId, orgId));
  return new Map(rows.map((r) => [r.invitationId, readIds(r.eventIds)]));
}

const readIds = (text: string): string[] => {
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export async function saveInvitationLimit(db: DB, orgId: string, invitationId: string, limit: EventLimit): Promise<void> {
  if (limit.all) {
    await db
      .delete(s.invitationEventLimit)
      .where(and(eq(s.invitationEventLimit.invitationId, invitationId), eq(s.invitationEventLimit.orgId, orgId)));
    return;
  }
  const t = Date.now();
  const eventIds = JSON.stringify(limit.eventIds);
  await db
    .insert(s.invitationEventLimit)
    .values({ invitationId, orgId, eventIds, createdAt: t })
    .onConflictDoUpdate({ target: s.invitationEventLimit.invitationId, set: { eventIds, createdAt: t } });
}

export async function applyInvitationLimit(db: DB, invitationId: string, u: { id: string; email: string; name: string }): Promise<void> {
  const [inv] = await db
    .select({
      orgId: s.invitation.organizationId,
      email: s.invitation.email,
      role: s.invitation.role,
      status: s.invitation.status,
      expiresAt: s.invitation.expiresAt,
    })
    .from(s.invitation)
    .where(eq(s.invitation.id, invitationId));
  if (!inv || inv.status !== "pending" || inv.expiresAt.getTime() < Date.now() || inv.email.toLowerCase() !== u.email.toLowerCase()) return;
  const [already] = await db
    .select({ id: s.member.id })
    .from(s.member)
    .where(and(eq(s.member.organizationId, inv.orgId), eq(s.member.userId, u.id)));
  if (already) return;
  const ids = await invitationLimitOf(db, inv.orgId, invitationId);
  if (ids === null || !isRole(inv.role) || !canBeNarrowed(inv.role)) {
    await runBatch(db, clearLimitItems(db, inv.orgId, u.id));
    return;
  }
  const notPurged = await notPurgedEventIds(db, inv.orgId, ids);
  const keep = ids.filter((id) => notPurged.has(id));
  const t = Date.now();
  await runBatch(db, [
    db.delete(s.memberEvent).where(and(eq(s.memberEvent.orgId, inv.orgId), eq(s.memberEvent.userId, u.id))),
    db
      .insert(s.memberEventLimit)
      .values({ orgId: inv.orgId, userId: u.id, updatedAt: t, updatedBy: u.name })
      .onConflictDoUpdate({ target: [s.memberEventLimit.orgId, s.memberEventLimit.userId], set: { updatedAt: t, updatedBy: u.name } }),
    ...insertAssignments(db, inv.orgId, u.id, keep, u.name, t),
  ]);
}
