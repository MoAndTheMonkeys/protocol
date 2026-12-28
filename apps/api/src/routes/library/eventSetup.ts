import { Hono } from "hono";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import { allow, type AppEnv } from "../../context.ts";
import { newId } from "../../ids.ts";
import { writableEvent } from "../../eventWrites.ts";
import { categoriesOf, detailsOf, eventInOrg } from "../../library.ts";
import { idsIn, jsonBody } from "../routeHelpers.ts";
import { sessionView } from "./sessions.ts";

export const eventSetup = new Hono<AppEnv>();

eventSetup.get("/events/:eventId/config", allow("event.configure"), async (c) => {
  const { db, orgId } = c.var;
  const eventId = c.req.param("eventId");
  if (!(await eventInOrg(db, orgId, eventId))) return c.json({ error: "not_found" }, 404);
  const [types, details, counts, sessions, [opts]] = await Promise.all([
    db
      .select()
      .from(s.guestType)
      .where(and(eq(s.guestType.eventId, eventId), eq(s.guestType.orgId, orgId)))
      .orderBy(asc(s.guestType.sort)),
    db
      .select()
      .from(s.eventDetail)
      .where(and(eq(s.eventDetail.eventId, eventId), eq(s.eventDetail.orgId, orgId)))
      .orderBy(asc(s.eventDetail.sort)),
    db
      .select({ typeId: s.guest.typeId, n: sql<number>`count(*)` })
      .from(s.guest)
      .where(and(eq(s.guest.eventId, eventId), eq(s.guest.orgId, orgId), isNull(s.guest.deletedAt)))
      .groupBy(s.guest.typeId),
    sessionView(db, orgId, eventId),
    db
      .select({ answerSessions: s.event.answerSessions })
      .from(s.event)
      .where(and(eq(s.event.id, eventId), eq(s.event.orgId, orgId))),
  ]);
  const count = new Map(counts.map((x) => [x.typeId, x.n]));
  return c.json({
    categories: types
      .filter((x) => x.categoryId)
      .map((x) => ({ categoryId: x.categoryId!, typeId: x.id, enabled: x.enabled, sort: x.sort, guests: count.get(x.id) ?? 0 })),
    details: details.map((x) => ({ detailId: x.detailId, enabled: x.enabled, sort: x.sort })),
    sessions,
    answerSessions: Boolean(opts?.answerSessions),
  });
});

eventSetup.put("/events/:eventId/categories", allow("event.configure"), writableEvent, async (c) => {
  const { db, orgId, eventId, land } = c.var;
  const b = await jsonBody(c);
  const want = idsIn(b.ids, 40);
  const base = switchBase(b.base, 40);
  if (!want || base === false) return c.json({ error: "ids_required" }, 400);
  const lib = new Map((await categoriesOf(db, orgId)).map((x) => [x.id, x]));
  const have = await db
    .select()
    .from(s.guestType)
    .where(and(eq(s.guestType.eventId, eventId), eq(s.guestType.orgId, orgId)));
  const onNow = new Set(have.filter((x) => x.enabled && x.categoryId).map((x) => x.categoryId!));
  const live = (id: string) => Boolean(lib.get(id) && !lib.get(id)!.archived);
  const delta = base && switchDelta(want, base);
  const on = delta ? delta.on.filter((id) => live(id) || !onNow.has(id)) : want;
  if (on.some((id) => !live(id))) return c.json({ error: "category_invalid" }, 400);
  const items: BatchItem<"sqlite">[] = [];
  const switchOn = (id: string, sort: number) => {
    const cat = lib.get(id)!;
    const row = have.find((x) => x.categoryId === id);
    const place = delta ? sql`case when ${s.guestType.enabled} then ${s.guestType.sort} else ${sort} end` : sort;
    if (row)
      items.push(
        db
          .update(s.guestType)
          .set({ enabled: true, sort: place, name: cat.name, nameEn: cat.nameEn, color: cat.color })
          .where(and(eq(s.guestType.id, row.id), eq(s.guestType.orgId, orgId))),
      );
    else
      items.push(
        db.insert(s.guestType).values({
          id: newId(),
          orgId,
          eventId,
          categoryId: id,
          name: cat.name,
          nameEn: cat.nameEn,
          color: cat.color,
          sort,
          enabled: true,
        }),
      );
  };
  const switchOff = (row: (typeof have)[number]) =>
    items.push(
      db
        .update(s.guestType)
        .set({ enabled: false })
        .where(and(eq(s.guestType.id, row.id), eq(s.guestType.orgId, orgId))),
    );
  if (delta) {
    const top = have.reduce((m, x) => Math.max(m, x.sort + 1), 0);
    on.forEach((id, i) => switchOn(id, top + i));
    for (const row of have) if (row.categoryId && delta.off.includes(row.categoryId)) switchOff(row);
  } else {
    want.forEach((id, i) => switchOn(id, i));
    for (const row of have) if (!row.categoryId || !want.includes(row.categoryId)) switchOff(row);
  }
  await land(items);
  return c.json({ ok: true });
});

function switchBase(v: unknown, max: number): string[] | null | false {
  if (v === undefined) return null;
  return idsIn(v, max) ?? false;
}
function switchDelta(want: string[], base: string[]) {
  return { on: want.filter((id) => !base.includes(id)), off: base.filter((id) => !want.includes(id)) };
}

eventSetup.put("/events/:eventId/details", allow("event.configure"), writableEvent, async (c) => {
  const { db, orgId, eventId, land } = c.var;
  const b = await jsonBody(c);
  const want = idsIn(b.ids);
  const base = switchBase(b.base, 60);
  if (!want || base === false) return c.json({ error: "ids_required" }, 400);
  const lib = new Map((await detailsOf(db, orgId)).map((x) => [x.id, x]));
  const have = await db
    .select()
    .from(s.eventDetail)
    .where(and(eq(s.eventDetail.eventId, eventId), eq(s.eventDetail.orgId, orgId)));
  const onNow = new Set(have.filter((x) => x.enabled).map((x) => x.detailId));
  const live = (id: string) => Boolean(lib.get(id) && !lib.get(id)!.archived);
  const delta = base && switchDelta(want, base);
  const on = delta ? delta.on.filter((id) => live(id) || !onNow.has(id)) : want;
  if (on.some((id) => !live(id))) return c.json({ error: "detail_invalid" }, 400);
  const t = Date.now();
  const top = delta ? have.reduce((m, x) => Math.max(m, x.sort + 1), 0) : 0;
  const items: BatchItem<"sqlite">[] = on.map((id, i) =>
    db
      .insert(s.eventDetail)
      .values({ orgId, eventId, detailId: id, enabled: true, sort: top + i, updatedAt: t })
      .onConflictDoUpdate({
        target: [s.eventDetail.eventId, s.eventDetail.detailId],
        set: {
          enabled: true,
          sort: delta ? sql`case when ${s.eventDetail.enabled} then ${s.eventDetail.sort} else ${top + i} end` : i,
          updatedAt: t,
        },
      }),
  );
  for (const row of have) {
    if (delta ? delta.off.includes(row.detailId) : !want.includes(row.detailId)) {
      items.push(
        db
          .update(s.eventDetail)
          .set({ enabled: false, updatedAt: t })
          .where(and(eq(s.eventDetail.eventId, eventId), eq(s.eventDetail.detailId, row.detailId), eq(s.eventDetail.orgId, orgId))),
      );
    }
  }
  await land(items);
  return c.json({ ok: true });
});

eventSetup.put("/events/:eventId/answer-options", allow("event.configure"), writableEvent, async (c) => {
  const { db, orgId, eventId, land } = c.var;
  const b = await jsonBody(c);
  if (typeof b.answerSessions !== "boolean") return c.json({ error: "answer_sessions_required" }, 400);
  await land([
    db
      .update(s.event)
      .set({ answerSessions: b.answerSessions, updatedAt: Date.now() })
      .where(and(eq(s.event.id, eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt))),
  ]);
  return c.json({ answerSessions: b.answerSessions });
});
