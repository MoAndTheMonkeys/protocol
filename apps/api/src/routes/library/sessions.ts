import { Hono } from "hono";
import { and, asc, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import { cleanSession, MAX_SESSIONS, NO_SESSION_KEY, sameName, sessionRemoval, type SessionHolds } from "@protocol/domain";
import { allow, type AppEnv, type DB } from "../../context.ts";
import { newId } from "../../ids.ts";
import { writableEvent } from "../../eventWrites.ts";
import { exists } from "../../writes.ts";
import { idsIn, jsonBody } from "../routeHelpers.ts";

export const sessions = new Hono<AppEnv>();

const sessionsOf = (db: DB, orgId: string, eventId: string) =>
  db
    .select()
    .from(s.eventSession)
    .where(and(eq(s.eventSession.eventId, eventId), eq(s.eventSession.orgId, orgId)))
    .orderBy(asc(s.eventSession.sort));

async function sessionUse(db: DB, orgId: string, eventId: string): Promise<Map<string, number>> {
  const rows = await db
    .select({ id: s.guest.sessionId, n: sql<number>`count(*)` })
    .from(s.guest)
    .where(and(eq(s.guest.eventId, eventId), eq(s.guest.orgId, orgId), isNull(s.guest.deletedAt), isNotNull(s.guest.sessionId)))
    .groupBy(s.guest.sessionId);
  return new Map(rows.map((r) => [r.id!, r.n]));
}

const livePlacesIn = (orgId: string, eventId: string, sessionKey: string) =>
  and(
    eq(s.placement.orgId, orgId),
    eq(s.placement.eventId, eventId),
    eq(s.placement.sessionKey, sessionKey),
    isNull(s.placement.removedAt),
  );
const arrivalsIn = (orgId: string, eventId: string, sessionKey: string) =>
  and(
    eq(s.arrival.orgId, orgId),
    eq(s.arrival.eventId, eventId),
    eq(s.arrival.sessionKey, sessionKey),
    gt(s.arrival.seats, 0),
    sql`exists (select 1 from ${s.guest} where ${s.guest.id} = ${s.arrival.guestId} and ${s.guest.deletedAt} is null)`,
  );

async function sessionHolds(db: DB, orgId: string, eventId: string, sessionId: string): Promise<SessionHolds> {
  const [guests, places, arrivals] = await Promise.all([
    sessionUse(db, orgId, eventId),
    db.$count(s.placement, livePlacesIn(orgId, eventId, sessionId)),
    db.$count(s.arrival, arrivalsIn(orgId, eventId, sessionId)),
  ]);
  return { guests: guests.get(sessionId) ?? 0, places, arrivals };
}

export const sessionView = async (db: DB, orgId: string, eventId: string) => {
  const [rows, use] = await Promise.all([sessionsOf(db, orgId, eventId), sessionUse(db, orgId, eventId)]);
  return rows.map((x) => ({ id: x.id, name: x.name, startsAt: x.startsAt, sort: x.sort, guests: use.get(x.id) ?? 0 }));
};

sessions.post("/events/:eventId/sessions", allow("event.configure"), writableEvent, async (c) => {
  const { db, orgId, eventId, land } = c.var;
  const have = await sessionsOf(db, orgId, eventId);
  if (have.length >= MAX_SESSIONS) return c.json({ error: "too_many" }, 400);
  const res = cleanSession(
    await jsonBody(c),
    have.map((x) => x.name),
    sameName,
  );
  if (!res.ok) return c.json({ error: res.error }, res.error === "name_taken" ? 409 : 400);
  const sort = have.reduce((m, x) => Math.max(m, x.sort + 1), 0);
  const id = newId();
  const t = Date.now();
  await land([
    db.insert(s.eventSession).values({ id, orgId, eventId, name: res.session.name, startsAt: res.session.startsAt, sort }),
    db
      .update(s.placement)
      .set({ sessionKey: id, updatedAt: t })
      .where(and(eq(s.placement.orgId, orgId), eq(s.placement.eventId, eventId), eq(s.placement.sessionKey, NO_SESSION_KEY))),
    db
      .update(s.arrival)
      .set({ sessionKey: id, updatedAt: t })
      .where(and(eq(s.arrival.orgId, orgId), eq(s.arrival.eventId, eventId), eq(s.arrival.sessionKey, NO_SESSION_KEY))),
  ]);
  return c.json({ sessions: await sessionView(db, orgId, eventId) }, 201);
});

sessions.patch("/events/:eventId/sessions/:id", allow("event.configure"), writableEvent, async (c) => {
  const { db, orgId, eventId, land } = c.var;
  const have = await sessionsOf(db, orgId, eventId);
  const cur = have.find((x) => x.id === c.req.param("id"));
  if (!cur) return c.json({ error: "not_found" }, 404);
  const b = await jsonBody(c);
  const base = sessionBase(b.base);
  if (!base) return c.json({ error: "base_required" }, 400);
  const stale = async () => {
    const sessions = await sessionView(db, orgId, eventId);
    const current = sessions.find((x) => x.id === cur.id);
    return current ? c.json({ error: "stale", current, sessions }, 409) : c.json({ error: "not_found" }, 404);
  };
  if (cur.name !== base.name || cur.startsAt !== base.startsAt) return stale();
  const res = cleanSession(
    { name: b.name ?? cur.name, startsAt: "startsAt" in b ? b.startsAt : cur.startsAt },
    have.filter((x) => x.id !== cur.id).map((x) => x.name),
    sameName,
  );
  if (!res.ok) return c.json({ error: res.error }, res.error === "name_taken" ? 409 : 400);
  const written = await land([
    db
      .update(s.eventSession)
      .set({ name: res.session.name, startsAt: res.session.startsAt })
      .where(
        and(
          eq(s.eventSession.id, cur.id),
          eq(s.eventSession.orgId, orgId),
          eq(s.eventSession.eventId, eventId),
          eq(s.eventSession.name, base.name),
          base.startsAt === null ? isNull(s.eventSession.startsAt) : eq(s.eventSession.startsAt, base.startsAt),
        ),
      )
      .returning({ id: s.eventSession.id }),
  ]);
  const [[done]] = written as [{ id: string }[]];
  if (!done) return stale();
  return c.json({ sessions: await sessionView(db, orgId, eventId) });
});

function sessionBase(v: unknown): { name: string; startsAt: string | null } | null {
  if (!v || typeof v !== "object") return null;
  const { name, startsAt } = v as Record<string, unknown>;
  if (typeof name !== "string" || (startsAt !== null && typeof startsAt !== "string")) return null;
  return { name, startsAt };
}

sessions.put("/events/:eventId/sessions/order", allow("event.configure"), writableEvent, async (c) => {
  const { db, orgId, eventId, land } = c.var;
  const list = idsIn((await jsonBody(c)).ids, MAX_SESSIONS);
  const have = await sessionsOf(db, orgId, eventId);
  if (!list || list.length !== have.length || have.some((x) => !list.includes(x.id))) return c.json({ error: "ids_required" }, 400);
  await land(
    list.map((id, i) =>
      db
        .update(s.eventSession)
        .set({ sort: i })
        .where(and(eq(s.eventSession.id, id), eq(s.eventSession.orgId, orgId), eq(s.eventSession.eventId, eventId))),
    ),
  );
  return c.json({ sessions: await sessionView(db, orgId, eventId) });
});

sessions.delete("/events/:eventId/sessions/:id", allow("event.configure"), writableEvent, async (c) => {
  const { db, orgId, eventId, land } = c.var;
  const sessionId = c.req.param("id");
  const [cur] = await db
    .select({ id: s.eventSession.id })
    .from(s.eventSession)
    .where(and(eq(s.eventSession.id, sessionId), eq(s.eventSession.orgId, orgId), eq(s.eventSession.eventId, eventId)));
  if (!cur) return c.json({ error: "not_found" }, 404);
  const refusal = async () => {
    const ok = sessionRemoval(await sessionHolds(db, orgId, eventId, sessionId));
    return ok.ok ? null : c.json(ok, 409);
  };
  const holding = await refusal();
  if (holding) return holding;
  const sessionGone = sql`not exists (select 1 from ${s.eventSession} where ${s.eventSession.id} = ${sessionId})`;
  await land([
    db
      .update(s.guest)
      .set({ sessionId: null })
      .where(and(eq(s.guest.eventId, eventId), eq(s.guest.orgId, orgId), eq(s.guest.sessionId, sessionId), isNotNull(s.guest.deletedAt))),
    db
      .delete(s.eventSession)
      .where(
        and(
          eq(s.eventSession.id, sessionId),
          eq(s.eventSession.orgId, orgId),
          eq(s.eventSession.eventId, eventId),
          sql`not exists (select 1 from guest g where g.session_id = ${sessionId} and g.deleted_at is null)`,
          sql`not ${exists(s.placement, livePlacesIn(orgId, eventId, sessionId))}`,
          sql`not ${exists(s.arrival, arrivalsIn(orgId, eventId, sessionId))}`,
        ),
      ),
    db
      .delete(s.placement)
      .where(and(eq(s.placement.orgId, orgId), eq(s.placement.eventId, eventId), eq(s.placement.sessionKey, sessionId), sessionGone)),
    db
      .delete(s.arrival)
      .where(and(eq(s.arrival.orgId, orgId), eq(s.arrival.eventId, eventId), eq(s.arrival.sessionKey, sessionId), sessionGone)),
  ]);
  const left = await sessionView(db, orgId, eventId);
  if (left.some((x) => x.id === sessionId)) return (await refusal()) ?? c.json({ error: "stale", sessions: left }, 409);
  return c.json({ sessions: left });
});
