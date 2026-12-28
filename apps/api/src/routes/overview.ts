import { Hono } from "hono";
import { and, eq, isNull, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import { can, eventStats, withinReach, type EventSummary, type StatRow } from "@protocol/domain";
import { accessOf, allow, type AppEnv } from "../context.ts";
import { decidingMessageFirst } from "../invitations/plan.ts";

export const overview = new Hono<AppEnv>();

overview.get("/overview", allow("dashboard.read"), async (c) => {
  const { db, orgId, role, scope } = c.var;
  const events = await db
    .select({
      id: s.event.id,
      nameAr: s.event.nameAr,
      nameEn: s.event.nameEn,
      startsOn: s.event.startsOn,
      venue: s.event.venue,
      status: s.event.status,
      isSample: s.event.isSample,
    })
    .from(s.event)
    .where(and(eq(s.event.orgId, orgId), isNull(s.event.deletedAt)))
    .orderBy(sql`${s.event.startsOn} desc`, sql`${s.event.createdAt} desc`);
  const reached = withinReach(scope, events).map((e) => ({ ...e, status: e.status as EventSummary["status"] }));
  const withMessages = can(role, "message.read");
  const guests = sql`from json_each(${JSON.stringify(reached.map((e) => e.id))}) ev cross join guest g where g.event_id = ev.value and +g.org_id = ${orgId} and g.deleted_at is null`;
  const rows = !reached.length
    ? []
    : withMessages
      ? await db.all<StatRow>(sql`
      select eventId, status, state, count(*) as guests, sum(seats) as seats from (
        select g.event_id as eventId, g.status as status, g.seats as seats, (
          select m.state from message m
          where m.event_id = g.event_id and m.guest_id = g.id and m.org_id = g.org_id and m.direction = 'out'
          order by ${decidingMessageFirst} limit 1
        ) as state
        ${guests}
      ) group by eventId, status, state`)
      : await db.all<StatRow>(
          sql`select g.event_id as eventId, g.status as status, null as state, count(*) as guests, sum(g.seats) as seats ${guests} group by g.event_id, g.status`,
        );
  return c.json({
    access: await accessOf(
      orgId,
      role,
      scope,
      events.map((e) => e.id),
    ),
    events: eventStats(reached, rows, withMessages),
  });
});
