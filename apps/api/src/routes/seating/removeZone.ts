import { Hono } from "hono";
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import { MAX_SESSIONS, planMove, zoneRemoval, type MoveOver } from "@protocol/domain";
import { allow, type AppEnv, type DB } from "../../context.ts";
import { newId } from "../../ids.ts";
import { chunks } from "../../invitations/plan.ts";
import { writableEvent } from "../../eventWrites.ts";
import { exists, insertFrom, insertIf, sqlId } from "../../writes.ts";
import { jsonBody, versionIn } from "../routeHelpers.ts";
import { type ZoneRow, venueOf, zoneView, numberingOf } from "./venue.ts";
import { zoneLabel, placedIn, oneZone, unplaceZoneItems, settleHall } from "./zoneWrites.ts";

export const removeZone = new Hono<AppEnv>();

const MOVE_PLAN_CHUNK = 1000;

function moveItems(
  db: DB,
  a: { orgId: string; eventId: string; userId: string; userName: string; t: number },
  move: {
    from: ZoneRow;
    version: number;
    to: ZoneRow;
    targetText: string;
    moving: readonly { id: string; version: number; sessionKey: string; seats: number }[];
    seatNos: Record<string, string[]>;
    limits: Record<string, number>;
  },
) {
  const { orgId, eventId, t } = a;
  const { from, to } = move;
  const id = newId();
  const rows = move.moving.map((m) => [m.id, m.version, m.sessionKey, move.seatNos[m.id] ?? [], m.seats]);
  const liveAt = (zoneId: string) =>
    sql`p.org_id = ${orgId} and p.event_id = ${eventId} and p.zone_id = ${zoneId} and p.removed_at is null`;
  const sameSource = sql`(select count(*) from ${s.placement} p where ${liveAt(from.id)}) = (select count(*) from ${s.zoneMovePlace} m where m.move_id = ${id})
    and not exists (select 1 from ${s.placement} p join ${s.guest} g on g.id = p.guest_id and g.org_id = p.org_id
      where ${liveAt(from.id)} and not exists (select 1 from ${s.zoneMovePlace} m where m.move_id = ${id}
        and m.placement_id = p.id and m.version = p.version and m.seats = g.seats))`;
  const seatsFree = sql`not exists (select 1 from (
      select p.session_key as k, j.value as l, 1 as held, 0 as given from ${s.placement} p, json_each(p.seat_nos) j where ${liveAt(to.id)}
      union all
      select m.session_key, n.value, 0, 1 from ${s.zoneMovePlace} m, json_each(m.seat_nos) n where m.move_id = ${id}
    ) group by k, l having sum(held) > 0 and sum(given) > 0)`;
  const fits = sql`not exists (select 1 from (select p.session_key as k, sum(g.seats) as held from ${s.placement} p join ${s.guest} g on g.id = p.guest_id and g.org_id = ${orgId}
      where p.org_id = ${orgId} and p.event_id = ${eventId} and p.zone_id in (${from.id}, ${to.id}) and p.removed_at is null group by p.session_key) x
    join json_each(${JSON.stringify(move.limits)}) l on l.key = x.k where x.held > l.value)`;
  const holds = sql`${exists(s.zone, and(eq(s.zone.id, from.id), eq(s.zone.orgId, orgId), eq(s.zone.version, move.version)))}
    and ${exists(s.zone, and(eq(s.zone.id, to.id), eq(s.zone.orgId, orgId), eq(s.zone.version, to.version)))}
    and ${sameSource} and ${seatsFree} and ${fits}`;
  const claimed = exists(s.zoneMove, eq(s.zoneMove.id, id));
  const seatText = sql`coalesce((select ' (' || group_concat(n.value, ' ') || ')' from json_each(m.seat_nos) n), '')`;
  const inserts = chunks(rows, MOVE_PLAN_CHUNK).map(
    (ch) =>
      db.insert(s.zoneMovePlace).select(sql`select ${id}, ${orgId}, json_extract(j.value, '$[0]'), json_extract(j.value, '$[1]'),
    json_extract(j.value, '$[2]'), json_extract(j.value, '$[3]'), json_extract(j.value, '$[4]') from json_each(${JSON.stringify(ch)}) j`) as unknown as BatchItem<"sqlite">,
  );
  return {
    items: [
      ...inserts,
      insertIf(db, s.zoneMove, { id, orgId }, holds),
      insertFrom(
        db,
        s.activity,
        {
          id: sqlId,
          orgId,
          eventId,
          guestId: sql`${s.placement.guestId}`,
          userId: a.userId,
          userName: a.userName,
          action: "update",
          field: "placement",
          oldValue: zoneLabel(orgId)(sql`${s.placement.zoneId}`),
          newValue: sql`${move.targetText} || ${seatText}`,
          at: t,
        },
        sql`${s.placement} join ${s.zoneMovePlace} m on m.move_id = ${id} and m.placement_id = ${s.placement.id} where ${s.placement.orgId} = ${orgId} and ${claimed}`,
      ),
      db
        .update(s.placement)
        .set({
          zoneId: to.id,
          hallId: to.hallId,
          seatNos: sql`(select m.seat_nos from ${s.zoneMovePlace} m where m.move_id = ${id} and m.placement_id = ${s.placement.id})`,
          version: sql`${s.placement.version} + 1`,
          updatedAt: t,
          updatedBy: a.userName,
        })
        .where(
          and(
            eq(s.placement.orgId, orgId),
            sql`${s.placement.id} in (select m.placement_id from ${s.zoneMovePlace} m where m.move_id = ${id})`,
            claimed,
          ),
        )
        .returning({ id: s.placement.id }),
      db
        .delete(s.zone)
        .where(
          and(
            eq(s.zone.id, from.id),
            eq(s.zone.orgId, orgId),
            claimed,
            sql`not exists (select 1 from ${s.placement} p where ${liveAt(from.id)})`,
          ),
        )
        .returning({ id: s.zone.id }),
      db.delete(s.zoneMovePlace).where(eq(s.zoneMovePlace.moveId, id)),
      db.delete(s.zoneMove).where(eq(s.zoneMove.id, id)),
    ] as BatchItem<"sqlite">[],
    movedAt: inserts.length + 2,
    deletedAt: inserts.length + 3,
  };
}

function moveConfirmation(v: unknown, from: string, to: string | null): MoveOver[] | null {
  const r = (v && typeof v === "object" && !Array.isArray(v) ? v : null) as Record<string, unknown> | null;
  if (!r || r.from !== from || r.to !== to || !Array.isArray(r.sessions) || r.sessions.length > MAX_SESSIONS) return null;
  const out: MoveOver[] = [];
  for (const x of r.sessions) {
    const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const key = o.sessionId === null ? "" : o.sessionId;
    if (typeof key !== "string" || !Number.isInteger(o.free) || !Number.isInteger(o.need)) return null;
    out.push({ sessionKey: key, free: o.free as number, need: o.need as number });
  }
  return out;
}

removeZone.delete("/events/:eventId/zones/:zoneId", allow("venue.manage"), writableEvent, async (c) => {
  const { db, orgId, user, eventId, land } = c.var;
  const body = await jsonBody(c);
  const version = versionIn(body.version);
  if (version === null) return c.json({ error: "version_required" }, 400);
  const zoneId = c.req.param("zoneId");
  const wanted = typeof body.moveTo === "string" && body.moveTo ? body.moveTo : null;
  const check = async () => {
    const { halls, zones } = await venueOf(db, orgId, eventId);
    const cur = zones.find((z) => z.id === zoneId);
    if (!cur)
      return wanted ? { status: 409 as const, answer: { error: "source_gone" } } : { status: 404 as const, answer: { error: "not_found" } };
    if (cur.version !== version) return { status: 409 as const, answer: { error: "stale", current: zoneView(cur) } };
    const moveTo = wanted ? (zones.find((z) => z.id === wanted && z.id !== cur.id) ?? null) : null;
    if (wanted && !moveTo) return { status: 409 as const, answer: { error: "target_gone" } };
    const moving = await placedIn(db, orgId, oneZone(cur.id));
    const plan = zoneRemoval(moving.length, { moveTo: moveTo?.id ?? null, confirm: body.confirm === true });
    if (!plan.ok) return { status: 409 as const, answer: { error: plan.error, guests: plan.guests } };
    if (plan.action !== "move" || !moveTo) return { cur, halls, plan, move: null };
    const confirmed = moveConfirmation(body.allowOver, cur.id, moveTo.id);
    const mv = planMove({
      target: { seats: moveTo.seats, numbering: numberingOf(moveTo) },
      moving,
      there: await placedIn(db, orgId, oneZone(moveTo.id)),
      confirmed,
    });
    if (!mv.ok)
      return {
        status: 409 as const,
        answer: { error: mv.error, sessions: mv.sessions.map((x) => ({ sessionId: x.sessionKey || null, free: x.free, need: x.need })) },
      };
    return { cur, halls, plan, move: { to: moveTo, moving, seatNos: mv.seatNos, limits: mv.limits } };
  };
  const first = await check();
  if ("answer" in first) return c.json(first.answer, first.status);
  const { cur, halls, plan, move } = first;
  const t = Date.now();
  const at = and(eq(s.zone.id, cur.id), eq(s.zone.orgId, orgId), eq(s.zone.version, version))!;
  const a = { orgId, eventId, userId: user.id, userName: user.name, t };
  const items: BatchItem<"sqlite">[] = [];
  let doneAt = -1;
  let deletedAt: number;
  if (plan.action === "move" && move) {
    const targetText = `${halls.find((h) => h.id === move.to.hallId)?.name ?? ""} / ${move.to.name}`;
    const m = moveItems(db, a, { from: cur, version, targetText, ...move });
    items.push(...m.items);
    doneAt = m.movedAt;
    deletedAt = m.deletedAt;
  } else {
    const guard = exists(s.zone, at);
    if (plan.action === "unplace") {
      items.push(...unplaceZoneItems(db, a, oneZone(cur.id), guard));
      doneAt = 1;
    }
    deletedAt = items.length;
    items.push(
      db
        .delete(s.zone)
        .where(and(at, sql`not exists (select 1 from ${s.placement} p where p.zone_id = ${cur.id} and p.removed_at is null)`))
        .returning({ id: s.zone.id }),
    );
  }
  if (cur.tableNo !== null) items.push(settleHall(db, orgId, cur.hallId, t));
  const res = await land(items);
  if (!(res[deletedAt] as unknown[]).length) {
    const again = await check();
    return "answer" in again ? c.json(again.answer, again.status) : c.json({ error: "stale" }, 409);
  }
  const done = doneAt >= 0 ? (res[doneAt] as unknown[]).length : 0;
  return c.json({ ok: true, moved: plan.action === "move" ? done : 0, unplaced: plan.action === "unplace" ? done : 0 });
});
