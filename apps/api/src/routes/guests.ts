import { Hono, type Context } from "hono";
import { createMiddleware } from "hono/factory";
import { and, desc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  can,
  cleanPatch,
  editableFields,
  isReadOnlyEvent,
  mergeDetails,
  nameKey,
  readDetails,
  type GuestPatch,
  type Role,
} from "@protocol/domain";
import { accessOf, allow, inReach, type AppEnv, type DB } from "../context.ts";
import { newId } from "../ids.ts";
import { exists, guestAt, insertIf, lineBy } from "../writes.ts";
import { writableEvent, landOnEvent } from "../eventWrites.ts";
import { allotmentOf, guestAllotment, guestAnswerTokens } from "../invitations/tokens.ts";
import { eventDetailsOf, reportDetailIds } from "../library.ts";
import { toGuest, type GuestRow } from "../serialize.ts";
import { linkPeople } from "../people.ts";
import { asText, versionIn, jsonBody } from "./routeHelpers.ts";

export const guests = new Hono<AppEnv>();

const eventRead = (db: DB, orgId: string, eventId: string) =>
  db
    .select({ id: s.event.id, status: s.event.status })
    .from(s.event)
    .where(and(eq(s.event.id, eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt)));

const liveEvents = (db: DB, orgId: string) =>
  db
    .select({ id: s.event.id, status: s.event.status })
    .from(s.event)
    .where(and(eq(s.event.orgId, orgId), isNull(s.event.deletedAt)));

async function guestInOrg(db: DB, orgId: string, id: string): Promise<GuestRow | null> {
  return (await guestForWrite(db, orgId, id))?.g ?? null;
}

async function guestForWrite(db: DB, orgId: string, id: string): Promise<{ g: GuestRow; closed: boolean } | null> {
  const [row] = await db
    .select({ g: s.guest, status: s.event.status })
    .from(s.guest)
    .innerJoin(s.event, and(eq(s.event.id, s.guest.eventId), eq(s.event.orgId, orgId)))
    .where(and(eq(s.guest.id, id), eq(s.guest.orgId, orgId), isNull(s.event.deletedAt)));
  return row ? { g: row.g, closed: isReadOnlyEvent(row.status) } : null;
}

async function answerRow(db: DB, orgId: string, row: GuestRow | null, role: Role) {
  if (!row) return null;
  return toGuest(row, role, undefined, can(role, "guest.readPhones") ? await allotmentOf(db, orgId, row.id) : undefined);
}

async function staleGuest(c: Context<AppEnv>, id: string) {
  const { db, orgId, role } = c.var;
  return c.json({ error: "stale", current: await answerRow(db, orgId, await guestInOrg(db, orgId, id), role) }, 409);
}

async function badReference(db: DB, orgId: string, eventId: string, p: GuestPatch): Promise<string | null> {
  if (p.sessionId) {
    const [x] = await db
      .select({ id: s.eventSession.id })
      .from(s.eventSession)
      .where(and(eq(s.eventSession.id, p.sessionId), eq(s.eventSession.eventId, eventId), eq(s.eventSession.orgId, orgId)));
    if (!x) return "session_invalid";
  }
  if (p.typeId) {
    const [x] = await db
      .select({ id: s.guestType.id })
      .from(s.guestType)
      .where(
        and(eq(s.guestType.id, p.typeId), eq(s.guestType.eventId, eventId), eq(s.guestType.orgId, orgId), eq(s.guestType.enabled, true)),
      );
    if (!x) return "type_invalid";
  }
  return null;
}

guests.get("/events/:eventId/guests", allow("report.read"), async (c) => {
  const { db, orgId, role, scope } = c.var;
  const eventId = c.req.param("eventId");
  const since = Number(c.req.query("since") ?? 0) || 0;
  const serverTime = Date.now();
  const where = since
    ? and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), gt(s.guest.updatedAt, since))
    : and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), isNull(s.guest.deletedAt));
  const team = can(role, "guest.readPhones");
  const [live, rows, shown] = await Promise.all([
    since ? eventRead(db, orgId, eventId) : liveEvents(db, orgId),
    (async () =>
      db
        .select({ row: s.guest, allotment: team ? guestAllotment : sql<null>`null` })
        .from(s.guest)
        .where(where))(),
    team ? Promise.resolve(undefined) : reportDetailIds(db, orgId),
  ]);
  const found = live.find((e) => e.id === eventId);
  if (!found) return c.json({ error: "not_found" }, 404);
  const access = since
    ? undefined
    : await accessOf(
        orgId,
        role,
        scope,
        live.map((e) => e.id),
      );
  return c.json({
    access,
    guests: rows.map((r) => toGuest(r.row, role, shown, team ? r.allotment : undefined)),
    serverTime,
    full: !since,
    eventStatus: found.status,
  });
});

guests.get("/guests/:id/person", allow("people.read"), async (c) => {
  const row = await guestInOrg(c.var.db, c.var.orgId, c.req.param("id"));
  if (!row || row.deletedAt !== null || !inReach(c.var, row.eventId)) return c.json({ error: "not_found" }, 404);
  return c.json({ personId: row.personId });
});

guests.post("/events/:eventId/guests", allow("guest.add"), writableEvent, async (c) => {
  const { db, orgId, role, user, eventId, land } = c.var;
  const body = await c.req.json().catch(() => null);
  const res = cleanPatch(body, { requireName: true, details: await eventDetailsOf(db, orgId, eventId) });
  if (!res.ok) return c.json({ error: res.error }, 400);
  const p = res.patch;
  if (!editableFields(role).includes("stars")) delete p.stars;
  const bad = await badReference(db, orgId, eventId, p);
  if (bad) return c.json({ error: bad }, 400);
  const id = newId();
  const t = Date.now();
  const link = await linkPeople(db, orgId, c.var.scope, eventId, [{ ...p, name: p.name! }], user.name, t);
  const row = {
    id,
    orgId,
    eventId,
    personId: link.personIds[0]!,
    honorific: p.honorific ?? null,
    name: p.name!,
    nameKey: nameKey(p.name!),
    position: p.position ?? null,
    entity: p.entity ?? null,
    phone: p.phone ?? null,
    email: p.email ?? null,
    typeId: p.typeId ?? null,
    status: p.status ?? "not_called",
    sessionId: p.sessionId ?? null,
    seats: p.seats ?? 1,
    stars: p.stars ?? 0,
    notes: p.notes ?? null,
    details: p.details ? JSON.stringify(mergeDetails({}, p.details)) : null,
    answerVia: p.status && p.status !== "not_called" ? "caller" : null,
    version: 1,
    createdAt: t,
    updatedAt: t,
    updatedBy: user.name,
  };
  await land([
    ...link.items,
    db.insert(s.guest).values(row),
    db.insert(s.activity).values(lineBy(c.var, { eventId, guestId: id, action: "add", newValue: p.name!, at: t })),
  ]);
  const saved = await guestInOrg(db, orgId, id);
  return c.json({ guest: toGuest(saved!, role), person: { id: row.personId, matched: link.matched[0] ?? null } }, 201);
});

guests.patch("/guests/:id", allow("guest.update"), async (c) => {
  const { db, orgId, role, user } = c.var;
  const body = await jsonBody(c);
  const version = versionIn(body.version);
  if (version === null) return c.json({ error: "version_required" }, 400);
  const changes = body.changes;
  const found = await guestForWrite(db, orgId, c.req.param("id"));
  const cur = found?.g;
  if (!found || !cur || cur.deletedAt !== null || !inReach(c.var, cur.eventId)) return c.json({ error: "not_found" }, 404);
  const wantsDetails = !!changes && typeof changes === "object" && "details" in changes;
  const res = cleanPatch(changes, { details: wantsDetails ? await eventDetailsOf(db, orgId, cur.eventId) : [] });
  if (!res.ok) return c.json({ error: res.error }, 400);
  const allowed = editableFields(role);
  const notAllowed = Object.keys(res.patch).filter((k) => !allowed.includes(k));
  if (notAllowed.length) return c.json({ error: "forbidden_fields", fields: notAllowed }, 403);
  if (found.closed) return c.json({ error: "event_closed" }, 409);
  if (cur.version !== version) return c.json({ error: "stale", current: await answerRow(db, orgId, cur, role) }, 409);
  const bad = await badReference(db, orgId, cur.eventId, res.patch);
  if (bad) return c.json({ error: bad }, 400);

  const { details: detailPatch, ...fixed } = res.patch;
  const before = readDetails(cur.details);
  const detailChanges = Object.entries(detailPatch ?? {}).filter(([id, v]) => (before[id] ?? null) !== v);
  const changed = (Object.entries(fixed) as [keyof GuestPatch, unknown][]).filter(([k, v]) => (cur as Record<string, unknown>)[k] !== v);
  if (!changed.length && !detailChanges.length) return c.json({ guest: await answerRow(db, orgId, cur, role) });

  const t = Date.now();
  const set: Record<string, unknown> = Object.fromEntries(changed);
  if (detailChanges.length) set.details = JSON.stringify(mergeDetails(before, Object.fromEntries(detailChanges)));
  if ("name" in set) set.nameKey = nameKey(String(set.name));
  if ("status" in set) set.answerVia = "caller";
  const at = guestAt(orgId, cur.id, version);
  const seats = fixed.seats;
  const team = can(role, "guest.readPhones");
  const line = (field: string, oldValue: unknown, newValue: unknown) =>
    insertIf(
      db,
      s.activity,
      lineBy(c.var, {
        eventId: cur.eventId,
        guestId: cur.id,
        action: "update",
        field,
        oldValue: asText(oldValue),
        newValue: asText(newValue),
        at: t,
      }),
      exists(s.guest, at),
    );
  const results = await landOnEvent(db, orgId, cur.eventId, [
    ...changed.map(([field, value]) => line(field, (cur as Record<string, unknown>)[field], value)),
    ...detailChanges.map(([id, value]) => line("detail:" + id, before[id], value)),
    ...(seats !== undefined && seats !== cur.seats
      ? [
          db
            .update(s.answerToken)
            .set({ seatsMax: seats })
            .where(and(guestAnswerTokens(orgId, cur.id), exists(s.guest, at))),
        ]
      : []),
    db
      .update(s.guest)
      .set({ ...set, version: cur.version + 1, updatedAt: t, updatedBy: user.name })
      .where(at)
      .returning(),
    ...(team
      ? [
          db
            .select({ allotment: guestAllotment })
            .from(s.guest)
            .where(and(eq(s.guest.id, cur.id), eq(s.guest.orgId, orgId))),
        ]
      : []),
  ]);
  const [updated] = results[results.length - (team ? 2 : 1)] as GuestRow[];
  if (!updated) return staleGuest(c, cur.id);
  const allotment = team ? ((results[results.length - 1] as { allotment: number | null }[])[0]?.allotment ?? null) : undefined;
  return c.json({ guest: toGuest(updated, role, undefined, allotment) });
});

const moveGuest = (to: "deleted" | "live") =>
  createMiddleware<AppEnv>(async (c) => {
    const { db, orgId, role, user } = c.var;
    const version = versionIn((await jsonBody(c)).version);
    if (version === null) return c.json({ error: "version_required" }, 400);
    const found = await guestForWrite(db, orgId, c.req.param("id")!);
    if (!found || !inReach(c.var, found.g.eventId)) return c.json({ error: "not_found" }, 404);
    if (found.closed) return c.json({ error: "event_closed" }, 409);
    const cur = found.g;
    if (cur.version !== version) return c.json({ error: "stale", current: await answerRow(db, orgId, cur, role) }, 409);
    const deleting = to === "deleted";
    if ((cur.deletedAt === null) !== deleting) return c.json({ error: "not_found" }, 404);
    const t = Date.now();
    const at = guestAt(orgId, cur.id, version, !deleting);
    const line = deleting ? { action: "delete", oldValue: cur.name } : { action: "restore", newValue: cur.name };
    const [, [updated]] = (await landOnEvent(db, orgId, cur.eventId, [
      insertIf(db, s.activity, lineBy(c.var, { eventId: cur.eventId, guestId: cur.id, ...line, at: t }), exists(s.guest, at)),
      db
        .update(s.guest)
        .set({ deletedAt: deleting ? t : null, version: cur.version + 1, updatedAt: t, updatedBy: user.name })
        .where(at)
        .returning(),
    ])) as [unknown, GuestRow[]];
    if (!updated) return staleGuest(c, cur.id);
    return c.json({ guest: deleting ? toGuest(updated, role) : await answerRow(db, orgId, updated, role) });
  });

guests.delete("/guests/:id", allow("guest.delete"), moveGuest("deleted"));
guests.post("/guests/:id/restore", allow("guest.delete"), moveGuest("live"));

const CLIENT_ACTIVITY_FIELDS = ["status", "seats", "sessionId"];

guests.get("/events/:eventId/activity", allow("dashboard.read"), async (c) => {
  const { db, orgId, role } = c.var;
  const eventId = c.req.param("eventId");
  const limit = Math.max(1, Math.min(100, Math.floor(Number(c.req.query("limit") ?? 40)) || 40));
  const team = can(role, "guest.readPhones");
  const guestId = c.req.query("guest") || undefined;
  const field = c.req.query("field") || undefined;
  const narrow = and(guestId ? eq(s.activity.guestId, guestId) : undefined, field ? eq(s.activity.field, field) : undefined);
  const scope = team
    ? and(eq(s.activity.orgId, orgId), eq(s.activity.eventId, eventId), narrow)
    : and(
        eq(s.activity.orgId, orgId),
        eq(s.activity.eventId, eventId),
        eq(s.activity.action, "update"),
        inArray(s.activity.field, CLIENT_ACTIVITY_FIELDS),
        isNotNull(s.guest.id),
        isNull(s.guest.deletedAt),
        narrow,
      );
  const activityRead = db
    .select({
      id: s.activity.id,
      at: s.activity.at,
      action: s.activity.action,
      field: s.activity.field,
      oldValue: s.activity.oldValue,
      newValue: s.activity.newValue,
      userName: s.activity.userName,
      via: s.activity.via,
      guestId: s.activity.guestId,
      guestName: s.guest.name,
      guestHonorific: s.guest.honorific,
    })
    .from(s.activity)
    .leftJoin(s.guest, eq(s.guest.id, s.activity.guestId))
    .where(scope)
    .orderBy(desc(s.activity.at))
    .limit(limit);
  const [[ev], rows] = await db.batch([eventRead(db, orgId, eventId), activityRead]);
  if (!ev) return c.json({ error: "not_found" }, 404);
  return c.json({
    activity: rows.map((r) => {
      const valuesShown = team || CLIENT_ACTIVITY_FIELDS.includes(r.field ?? "");
      return {
        ...r,
        userName: team ? r.userName : null,
        oldValue: valuesShown ? r.oldValue : null,
        newValue: valuesShown ? r.newValue : null,
      };
    }),
  });
});
