import { Hono } from "hono";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import { catalogueDetail, cleanCategory, cleanDetailDef, cleanKind, MAX_DETAILS_PER_ORG, nextColor, sameName } from "@protocol/domain";
import { allow, inReach, runBatch, type AppEnv, type DB } from "../../context.ts";
import { newId } from "../../ids.ts";
import { eventTakesWrites } from "../../writes.ts";
import { categoriesOf, detailsOf, eventInOrg, kindsOf, toCategory, toDetail, toKind } from "../../library.ts";
import { detailColumns } from "../detailColumns.ts";
import { idsIn, jsonBody } from "../routeHelpers.ts";

export const shelf = new Hono<AppEnv>();

const archivedAtAfter = (body: Record<string, unknown>, was: number | null, now: number) =>
  "archived" in body ? (body.archived ? (was ?? now) : null) : was;

shelf.get("/library", allow("library.read"), async (c) => {
  const { db, orgId } = c.var;
  const [categories, details, kinds, catUse, detailUse, events] = await Promise.all([
    categoriesOf(db, orgId),
    detailsOf(db, orgId),
    kindsOf(db, orgId),
    db
      .select({ id: s.guestType.categoryId, eventId: s.guestType.eventId })
      .from(s.guestType)
      .where(and(eq(s.guestType.orgId, orgId), eq(s.guestType.enabled, true))),
    db
      .select({ id: s.eventDetail.detailId, eventId: s.eventDetail.eventId })
      .from(s.eventDetail)
      .where(and(eq(s.eventDetail.orgId, orgId), eq(s.eventDetail.enabled, true))),
    db
      .select({ id: s.event.id })
      .from(s.event)
      .where(and(eq(s.event.orgId, orgId), isNull(s.event.deletedAt))),
  ]);
  const per = (rows: { id: string | null; eventId: string }[]) => {
    const out = new Map<string, Set<string>>();
    for (const r of rows) if (r.id && inReach(c.var, r.eventId)) out.set(r.id, (out.get(r.id) ?? new Set()).add(r.eventId));
    return Object.fromEntries([...out].map(([id, evs]) => [id, evs.size]));
  };
  const usage = {
    events: events.filter((e) => inReach(c.var, e.id)).length,
    categories: per(catUse),
    details: per(detailUse),
  };
  return c.json({ categories, details, kinds, usage });
});

const MAX_CATEGORIES = 200;

shelf.post("/library/categories", allow("library.manage"), async (c) => {
  const { db, orgId } = c.var;
  const res = cleanCategory(await jsonBody(c));
  if (!res.ok) return c.json({ error: res.error }, 400);
  const all = await categoriesOf(db, orgId);
  const same = all.find((x) => sameName(x.name, res.name));
  if (same && !same.archived) return c.json({ error: "name_taken", category: same }, 409);
  const t = Date.now();
  if (same) {
    const [row] = await db
      .update(s.guestCategory)
      .set({ archivedAt: null, updatedAt: t })
      .where(and(eq(s.guestCategory.id, same.id), eq(s.guestCategory.orgId, orgId)))
      .returning();
    return c.json({ category: toCategory(row!) }, 200);
  }
  if (all.length >= MAX_CATEGORIES) return c.json({ error: "too_many" }, 400);
  const [row] = await db
    .insert(s.guestCategory)
    .values({
      id: newId(),
      orgId,
      name: res.name,
      nameEn: res.nameEn,
      color: res.color ?? nextColor(all.filter((x) => !x.archived).map((x) => x.color)),
      sort: all.length,
      createdAt: t,
      updatedAt: t,
    })
    .returning();
  return c.json({ category: toCategory(row!) }, 201);
});

shelf.patch("/library/categories/:id", allow("library.manage"), async (c) => {
  const { db, orgId } = c.var;
  const b = await jsonBody(c);
  const [cur] = await db
    .select()
    .from(s.guestCategory)
    .where(and(eq(s.guestCategory.id, c.req.param("id")), eq(s.guestCategory.orgId, orgId)));
  if (!cur) return c.json({ error: "not_found" }, 404);
  const res = cleanCategory({ name: b.name ?? cur.name, nameEn: "nameEn" in b ? b.nameEn : cur.nameEn, color: b.color ?? cur.color });
  if (!res.ok) return c.json({ error: res.error }, 400);
  if (!sameName(res.name, cur.name)) {
    const others = await categoriesOf(db, orgId);
    if (others.some((x) => x.id !== cur.id && !x.archived && sameName(x.name, res.name))) return c.json({ error: "name_taken" }, 409);
  }
  const t = Date.now();
  const archivedAt = archivedAtAfter(b, cur.archivedAt, t);
  const color = res.color ?? cur.color;
  const [[row]] = await db.batch([
    db
      .update(s.guestCategory)
      .set({ name: res.name, nameEn: res.nameEn, color, archivedAt, updatedAt: t })
      .where(and(eq(s.guestCategory.id, cur.id), eq(s.guestCategory.orgId, orgId)))
      .returning(),
    db
      .update(s.guestType)
      .set({ name: res.name, nameEn: res.nameEn, color })
      .where(and(eq(s.guestType.categoryId, cur.id), eq(s.guestType.orgId, orgId), eventTakesWrites(orgId, sql`${s.guestType.eventId}`))),
  ]);
  return c.json({ category: toCategory(row!) });
});

shelf.put("/library/categories/order", allow("library.manage"), async (c) => {
  const { db, orgId } = c.var;
  const list = idsIn((await jsonBody(c)).ids, MAX_CATEGORIES);
  if (!list) return c.json({ error: "ids_required" }, 400);
  await runBatch(
    db,
    list.map((id, i) =>
      db
        .update(s.guestCategory)
        .set({ sort: i })
        .where(and(eq(s.guestCategory.id, id), eq(s.guestCategory.orgId, orgId))),
    ),
  );
  return c.json({ categories: await categoriesOf(db, orgId) });
});

shelf.post("/library/details", allow("library.manage"), async (c) => {
  const { db, orgId } = c.var;
  const b = await jsonBody(c);
  const all = await detailsOf(db, orgId);
  if (all.length >= MAX_DETAILS_PER_ORG) return c.json({ error: "too_many" }, 400);
  const template = typeof b.templateKey === "string" ? catalogueDetail(b.templateKey) : null;
  if (typeof b.templateKey === "string" && !template) return c.json({ error: "template_unknown" }, 400);
  if (template) {
    const had = all.find((d) => d.key === template.key);
    if (had) {
      if (had.archived) {
        const [row] = await db
          .update(s.guestDetail)
          .set({ archivedAt: null, updatedAt: Date.now() })
          .where(and(eq(s.guestDetail.id, had.id), eq(s.guestDetail.orgId, orgId)))
          .returning();
        return c.json({ detail: toDetail(row!) });
      }
      return c.json({ detail: had });
    }
  }
  const res = cleanDetailDef(template ?? b, { takenKeys: all.map((d) => d.key), key: template?.key ?? null });
  if (!res.ok) return c.json({ error: res.error }, 400);
  const d = res.def;
  const t = Date.now();
  const [row] = await db
    .insert(s.guestDetail)
    .values({
      id: newId(),
      orgId,
      key: d.key,
      ...detailColumns(d),
      sort: all.length,
      createdAt: t,
      updatedAt: t,
    })
    .returning();
  return c.json({ detail: toDetail(row!) }, 201);
});

shelf.patch("/library/details/:id", allow("library.manage"), async (c) => {
  const { db, orgId } = c.var;
  const b = await jsonBody(c);
  const [cur] = await db
    .select()
    .from(s.guestDetail)
    .where(and(eq(s.guestDetail.id, c.req.param("id")), eq(s.guestDetail.orgId, orgId)));
  if (!cur) return c.json({ error: "not_found" }, 404);
  const was = toDetail(cur);
  const res = cleanDetailDef(
    { ...was, ...b, show: { ...was.show, ...((b.show && typeof b.show === "object" ? b.show : {}) as object) } },
    { key: cur.key },
  );
  if (!res.ok) return c.json({ error: res.error }, 400);
  const d = res.def;
  const t = Date.now();
  const archivedAt = archivedAtAfter(b, cur.archivedAt, t);
  const [row] = await db
    .update(s.guestDetail)
    .set({
      ...detailColumns(d),
      archivedAt,
      updatedAt: t,
    })
    .where(and(eq(s.guestDetail.id, cur.id), eq(s.guestDetail.orgId, orgId)))
    .returning();
  return c.json({ detail: toDetail(row!) });
});

shelf.put("/library/details/order", allow("library.manage"), async (c) => {
  const { db, orgId } = c.var;
  const list = idsIn((await jsonBody(c)).ids);
  if (!list) return c.json({ error: "ids_required" }, 400);
  await runBatch(
    db,
    list.map((id, i) =>
      db
        .update(s.guestDetail)
        .set({ sort: i })
        .where(and(eq(s.guestDetail.id, id), eq(s.guestDetail.orgId, orgId))),
    ),
  );
  return c.json({ details: await detailsOf(db, orgId) });
});

const MAX_KINDS = 60;

const kindColumns = (k: { nameAr: string; nameEn: string | null; sessions: unknown; categories: unknown; details: unknown }) => ({
  nameAr: k.nameAr,
  nameEn: k.nameEn,
  sessions: JSON.stringify(k.sessions),
  categories: JSON.stringify(k.categories),
  details: JSON.stringify(k.details),
});

async function insertKind(db: DB, orgId: string, kind: Parameters<typeof kindColumns>[0], sort: number) {
  const t = Date.now();
  const [row] = await db
    .insert(s.eventKind)
    .values({ id: newId(), orgId, key: null, ...kindColumns(kind), sort, createdAt: t, updatedAt: t })
    .returning();
  return toKind(row!);
}

shelf.post("/library/kinds", allow("library.manage"), async (c) => {
  const { db, orgId } = c.var;
  const res = cleanKind(await jsonBody(c));
  if (!res.ok) return c.json({ error: res.error }, 400);
  const all = await kindsOf(db, orgId);
  if (all.some((k) => !k.archived && sameName(k.nameAr, res.kind.nameAr))) return c.json({ error: "name_taken" }, 409);
  if (all.length >= MAX_KINDS) return c.json({ error: "too_many" }, 400);
  return c.json({ kind: await insertKind(db, orgId, res.kind, all.length) }, 201);
});

shelf.patch("/library/kinds/:id", allow("library.manage"), async (c) => {
  const { db, orgId } = c.var;
  const b = await jsonBody(c);
  const [cur] = await db
    .select()
    .from(s.eventKind)
    .where(and(eq(s.eventKind.id, c.req.param("id")), eq(s.eventKind.orgId, orgId)));
  if (!cur) return c.json({ error: "not_found" }, 404);
  const was = toKind(cur);
  const res = cleanKind({ ...was, ...b });
  if (!res.ok) return c.json({ error: res.error }, 400);
  const k = res.kind;
  const t = Date.now();
  const archivedAt = archivedAtAfter(b, cur.archivedAt, t);
  const [row] = await db
    .update(s.eventKind)
    .set({
      ...kindColumns(k),
      archivedAt,
      updatedAt: t,
    })
    .where(and(eq(s.eventKind.id, cur.id), eq(s.eventKind.orgId, orgId)))
    .returning();
  return c.json({ kind: toKind(row!) });
});

shelf.post("/events/:eventId/save-as-kind", allow("library.manage"), async (c) => {
  const { db, orgId } = c.var;
  const eventId = c.req.param("eventId");
  if (!(await eventInOrg(db, orgId, eventId))) return c.json({ error: "not_found" }, 404);
  const b = await jsonBody(c);
  const [sessions, types, details] = await Promise.all([
    db
      .select({ name: s.eventSession.name })
      .from(s.eventSession)
      .where(and(eq(s.eventSession.eventId, eventId), eq(s.eventSession.orgId, orgId)))
      .orderBy(asc(s.eventSession.sort)),
    db
      .select({ name: s.guestType.name })
      .from(s.guestType)
      .where(and(eq(s.guestType.eventId, eventId), eq(s.guestType.orgId, orgId), eq(s.guestType.enabled, true)))
      .orderBy(asc(s.guestType.sort)),
    db
      .select({ key: s.guestDetail.key })
      .from(s.eventDetail)
      .innerJoin(s.guestDetail, and(eq(s.guestDetail.id, s.eventDetail.detailId), eq(s.guestDetail.orgId, orgId)))
      .where(
        and(
          eq(s.eventDetail.eventId, eventId),
          eq(s.eventDetail.orgId, orgId),
          eq(s.eventDetail.enabled, true),
          isNull(s.guestDetail.archivedAt),
        ),
      )
      .orderBy(asc(s.eventDetail.sort)),
  ]);
  const res = cleanKind({
    nameAr: b.nameAr,
    nameEn: b.nameEn,
    sessions: sessions.map((x) => x.name),
    categories: types.map((x) => x.name),
    details: details.map((x) => x.key),
  });
  if (!res.ok) return c.json({ error: res.error }, 400);
  const all = await kindsOf(db, orgId);
  if (all.some((k) => !k.archived && sameName(k.nameAr, res.kind.nameAr))) return c.json({ error: "name_taken" }, 409);
  return c.json({ kind: await insertKind(db, orgId, res.kind, all.length) }, 201);
});
