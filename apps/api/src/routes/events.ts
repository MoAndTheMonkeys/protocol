import { Hono } from "hono";
import { and, asc, desc, eq, gt, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import {
  assignsCreator,
  can,
  catalogueDetail,
  cleanCategory,
  cleanDetailDef,
  cleanNames,
  DELETED_EVENT_RETENTION_DAYS,
  eventActionNeeds,
  exportRows,
  GENERAL_CATEGORIES,
  isEventStatusAction,
  categoryName,
  knownCategoryEn,
  nextColor,
  nextEventStatus,
  purgeAt,
  purgeCutoff,
  READ_ONLY_EVENT_STATUSES,
  readDetails,
  sameName,
  withinReach,
  type EventDetail,
  type EventInfo,
  type EventSummary,
} from "@protocol/domain";
import { accessOf, allow, allowAny, runBatch, writeRefusalOf, type AppEnv } from "../context.ts";
import { newId } from "../ids.ts";
import { exists, insertIf, lineBy } from "../writes.ts";
import { assignCreatorItem } from "../eventAccess.ts";
import { categoriesOf, detailsOf, eventDetailsOf, kindsOf } from "../library.ts";
import { jsonBody, omit, versionIn } from "./routeHelpers.ts";
import { detailColumns } from "./detailColumns.ts";

export const events = new Hono<AppEnv>();

const clean = (v: unknown, max = 200) =>
  v === null || v === undefined ? null : String(v).replace(/\s+/g, " ").trim().slice(0, max) || null;

async function summaries(
  c: { var: AppEnv["Variables"] },
  eventId?: string,
): Promise<(EventSummary & { kindId: string | null; version: number })[]> {
  const db = c.var.db;
  const rows = await db
    .select({
      id: s.event.id,
      nameAr: s.event.nameAr,
      nameEn: s.event.nameEn,
      startsOn: s.event.startsOn,
      venue: s.event.venue,
      version: s.event.version,
      status: s.event.status,
      isSample: s.event.isSample,
      kindId: s.event.kindId,
      guestCount: sql<number>`(select count(*) from guest g where g.event_id = "event"."id" and g.deleted_at is null)`,
      confirmedCount: sql<number>`(select count(*) from guest g where g.event_id = "event"."id" and g.deleted_at is null and g.status = 'confirmed')`,
    })
    .from(s.event)
    .where(and(eq(s.event.orgId, c.var.orgId), isNull(s.event.deletedAt), eventId ? eq(s.event.id, eventId) : undefined))
    .orderBy(sql`${s.event.startsOn} desc`, sql`${s.event.createdAt} desc`);
  return withinReach(c.var.scope, rows).map((r) => ({ ...r, status: r.status as EventSummary["status"] }));
}

events.get("/", allowAny("dashboard.read", "door.read"), async (c) => {
  const list = await summaries(c);
  return c.json({
    access: await accessOf(
      c.var.orgId,
      c.var.role,
      c.var.scope,
      list.map((e) => e.id),
    ),
    events: list.map((e) => omit(e, "kindId", "version")),
  });
});

events.get("/deleted", allow("event.delete"), async (c) => {
  const { db, orgId } = c.var;
  const now = Date.now();
  const rows = await db
    .select({
      id: s.event.id,
      nameAr: s.event.nameAr,
      nameEn: s.event.nameEn,
      startsOn: s.event.startsOn,
      isSample: s.event.isSample,
      deletedAt: s.event.deletedAt,
      guestCount: sql<number>`(select count(*) from guest g where g.event_id = "event"."id" and g.deleted_at is null)`,
    })
    .from(s.event)
    .where(and(eq(s.event.orgId, orgId), isNotNull(s.event.deletedAt), gt(s.event.deletedAt, purgeCutoff(now))))
    .orderBy(desc(s.event.deletedAt));
  return c.json({
    retentionDays: DELETED_EVENT_RETENTION_DAYS,
    events: withinReach(c.var.scope, rows).map((r) => ({ ...r, deletedAt: r.deletedAt!, purgeAt: purgeAt(r.deletedAt!) })),
  });
});

events.get("/:id", allow("dashboard.read"), async (c) => {
  const { db, orgId, role, scope } = c.var;
  const id = c.req.param("id");
  const [[ev], live, sessions, types, details] = await Promise.all([
    summaries(c, id),
    (async () =>
      db
        .select({ id: s.event.id, answerSessions: s.event.answerSessions })
        .from(s.event)
        .where(and(eq(s.event.orgId, orgId), isNull(s.event.deletedAt))))(),
    (async () =>
      db
        .select()
        .from(s.eventSession)
        .where(and(eq(s.eventSession.eventId, id), eq(s.eventSession.orgId, orgId)))
        .orderBy(asc(s.eventSession.sort)))(),
    (async () =>
      db
        .select()
        .from(s.guestType)
        .where(and(eq(s.guestType.eventId, id), eq(s.guestType.orgId, orgId), eq(s.guestType.enabled, true)))
        .orderBy(asc(s.guestType.sort)))(),
    eventDetailsOf(db, orgId, id),
  ]);
  if (!ev) return c.json({ error: "not_found" }, 404);
  const detail: EventDetail = {
    ...ev,
    sessions: sessions.map((x) => ({ id: x.id, name: x.name, startsAt: x.startsAt, sort: x.sort })),
    types: types.map((x) => ({ id: x.id, name: x.name, nameEn: x.nameEn, color: x.color, sort: x.sort })),
    details: can(role, "guest.readPhones") ? details : details.filter((d) => d.show.report),
    answerSessions: Boolean(live.find((e) => e.id === id)?.answerSessions),
  };
  const access = await accessOf(
    orgId,
    role,
    scope,
    live.map((e) => e.id),
  );
  return c.json({ access, event: detail });
});

events.post("/", allow("event.create"), async (c) => {
  const body = await jsonBody(c);
  const nameAr = clean(body.nameAr, 160);
  if (!nameAr) return c.json({ error: "name_required" }, 400);
  const startsOn = clean(body.startsOn, 10);
  if (startsOn && !/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) return c.json({ error: "date_invalid" }, 400);
  const sessionNames = cleanNames(body.sessions, 12);
  const { db, orgId, role } = c.var;
  const t = Date.now();

  const kindId = typeof body.kindId === "string" ? body.kindId : null;
  if (kindId && !(await kindsOf(db, orgId)).some((k) => k.id === kindId)) return c.json({ error: "kind_invalid" }, 400);

  const lib = await categoriesOf(db, orgId);
  const rawCats = Array.isArray(body.categories)
    ? body.categories
    : Array.isArray(body.types)
      ? body.types
      : GENERAL_CATEGORIES.map((name) => ({ name }));
  const items: BatchItem<"sqlite">[] = [];
  const cats: { id: string; name: string; nameEn: string | null; color: string }[] = [];
  for (const raw of (rawCats as unknown[]).slice(0, 20)) {
    const r = (typeof raw === "string" ? { name: raw } : raw) as Record<string, unknown> | null;
    const byId = typeof r?.id === "string" ? lib.find((x) => x.id === r.id && !x.archived) : undefined;
    if (r?.id && !byId) return c.json({ error: "category_invalid" }, 400);
    let cat = byId;
    if (!cat) {
      const res = cleanCategory(r);
      if (!res.ok) continue;
      cat = lib.find((x) => sameName(x.name, res.name));
      if (cat?.archived) {
        items.push(
          db
            .update(s.guestCategory)
            .set({ archivedAt: null, updatedAt: t })
            .where(and(eq(s.guestCategory.id, cat.id), eq(s.guestCategory.orgId, orgId))),
        );
      } else if (!cat) {
        cat = {
          id: newId(),
          name: res.name,
          nameEn: res.nameEn,
          color: res.color ?? nextColor([...lib, ...cats].map((x) => x.color)),
          sort: lib.length,
          archived: false,
        };
        lib.push(cat);
        items.push(
          db.insert(s.guestCategory).values({
            id: cat.id,
            orgId,
            name: cat.name,
            nameEn: cat.nameEn,
            color: cat.color,
            sort: cat.sort,
            createdAt: t,
            updatedAt: t,
          }),
        );
      }
    }
    if (!cats.some((x) => x.id === cat!.id))
      cats.push({ id: cat.id, name: cat.name, nameEn: cat.nameEn ?? knownCategoryEn(cat.name), color: cat.color });
  }

  const defs = await detailsOf(db, orgId);
  const detailIds: string[] = [];
  for (const raw of (Array.isArray(body.details) ? body.details : []).slice(0, 40) as unknown[]) {
    if (typeof raw === "string") {
      const d = defs.find((x) => x.id === raw && !x.archived);
      if (!d) return c.json({ error: "detail_invalid" }, 400);
      if (!detailIds.includes(d.id)) detailIds.push(d.id);
      continue;
    }
    const key = typeof (raw as { key?: unknown })?.key === "string" ? (raw as { key: string }).key : "";
    const have = defs.find((x) => x.key === key);
    if (have) {
      if (have.archived) continue;
      if (!detailIds.includes(have.id)) detailIds.push(have.id);
      continue;
    }
    const template = catalogueDetail(key);
    if (!template || !can(role, "library.manage")) continue;
    const res = cleanDetailDef(template, { key: template.key });
    if (!res.ok) continue;
    const d = res.def;
    const id = newId();
    defs.push({ ...d, id, sort: defs.length, archived: false });
    detailIds.push(id);
    items.push(
      db.insert(s.guestDetail).values({
        id,
        orgId,
        key: d.key,
        ...detailColumns(d),
        sort: defs.length,
        createdAt: t,
        updatedAt: t,
      }),
    );
  }

  const id = newId();
  await runBatch(db, [
    db.insert(s.event).values({
      id,
      orgId,
      nameAr,
      nameEn: clean(body.nameEn, 160),
      startsOn,
      venue: clean(body.venue, 160),
      status: "active",
      kindId,
      createdBy: c.var.user.id,
      createdAt: t,
      updatedAt: t,
    }),
    ...(assignsCreator(c.var.scope) ? [assignCreatorItem(db, orgId, c.var.user.id, id, c.var.user.name, t)] : []),
    ...items,
    ...sessionNames.map((name, i) => db.insert(s.eventSession).values({ id: newId(), orgId, eventId: id, name, sort: i })),
    ...cats.map((cat, i) =>
      db.insert(s.guestType).values({
        id: newId(),
        orgId,
        eventId: id,
        categoryId: cat.id,
        name: cat.name,
        nameEn: cat.nameEn,
        color: cat.color,
        sort: i,
        enabled: true,
      }),
    ),
    ...detailIds.map((detailId, i) =>
      db.insert(s.eventDetail).values({ orgId, eventId: id, detailId, enabled: true, sort: i, updatedAt: t }),
    ),
  ]);
  return c.json({ id }, 201);
});

const infoColumns = {
  nameAr: s.event.nameAr,
  nameEn: s.event.nameEn,
  venue: s.event.venue,
  startsOn: s.event.startsOn,
  version: s.event.version,
};
events.patch("/:id", allow("event.edit"), async (c) => {
  const { db, orgId } = c.var;
  const eventId = c.req.param("id");
  const body = await jsonBody(c);
  const version = versionIn(body.version);
  if (version === null) return c.json({ error: "version_required" }, 400);
  const nameAr = typeof body.nameAr === "string" ? clean(body.nameAr, 160) : null;
  if (!nameAr) return c.json({ error: "name_required" }, 400);
  if ((body.nameEn != null && typeof body.nameEn !== "string") || (body.venue != null && typeof body.venue !== "string"))
    return c.json({ error: "details_invalid" }, 400);
  const startsOn = body.startsOn === "" ? null : (body.startsOn ?? null);
  if (startsOn !== null) {
    if (typeof startsOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) return c.json({ error: "date_invalid" }, 400);
    const date = new Date(`${startsOn}T00:00:00Z`);
    if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== startsOn) return c.json({ error: "date_invalid" }, 400);
  }
  const attempted: EventInfo = { nameAr, nameEn: clean(body.nameEn, 160), startsOn, venue: clean(body.venue, 160), version };
  const live = and(eq(s.event.id, eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt));
  const read = () =>
    db
      .select({ ...infoColumns, status: s.event.status })
      .from(s.event)
      .where(live);
  const [cur] = await read();
  if (!cur) return c.json({ error: "not_found" }, 404);
  const refused = writeRefusalOf(cur);
  if (refused) return c.json({ error: refused.error }, refused.status);
  const stale = (current: typeof cur) => c.json({ error: "stale", current: omit(current, "status"), attempted }, 409);
  if (cur.version !== version) return stale(cur);

  const at = Date.now();
  const writable = and(live, eq(s.event.version, version), notInArray(s.event.status, [...READ_ONLY_EVENT_STATUSES]));
  const info = ({ nameAr, nameEn, startsOn, venue }: EventInfo) => JSON.stringify({ nameAr, nameEn, startsOn, venue });
  const [, [updated]] = await db.batch([
    insertIf(
      db,
      s.activity,
      lineBy(c.var, {
        eventId,
        action: "event_edit",
        oldValue: info(cur),
        newValue: info(attempted),
        at,
      }),
      exists(s.event, writable),
    ),
    db
      .update(s.event)
      .set({ ...attempted, version: version + 1, updatedAt: at })
      .where(writable)
      .returning(infoColumns),
  ]);
  if (updated) return c.json({ event: updated });
  const [fresh] = await read();
  if (!fresh) return c.json({ error: "not_found" }, 404);
  const laterRefusal = writeRefusalOf(fresh);
  return laterRefusal ? c.json({ error: laterRefusal.error }, laterRefusal.status) : stale(fresh);
});

events.delete("/:id", allow("event.delete"), async (c) => {
  const { db, orgId } = c.var;
  const t = Date.now();
  const id = c.req.param("id");
  const live = and(eq(s.event.id, id), eq(s.event.orgId, orgId), isNull(s.event.deletedAt));
  const [, [ev]] = await db.batch([
    insertIf(db, s.activity, lineBy(c.var, { eventId: id, action: "event_delete", at: t }), exists(s.event, live)),
    db.update(s.event).set({ deletedAt: t, updatedAt: t }).where(live).returning({ id: s.event.id }),
  ]);
  if (!ev) return c.json({ error: "not_found" }, 404);
  return c.json({ ok: true, id: ev.id });
});

events.post("/:id/restore", allow("event.delete"), async (c) => {
  const { db, orgId } = c.var;
  const t = Date.now();
  const id = c.req.param("id");
  const gone = and(eq(s.event.id, id), eq(s.event.orgId, orgId), isNotNull(s.event.deletedAt), gt(s.event.deletedAt, purgeCutoff(t)));
  const [, [ev]] = await db.batch([
    insertIf(db, s.activity, lineBy(c.var, { eventId: id, action: "event_restore", at: t }), exists(s.event, gone)),
    db.update(s.event).set({ deletedAt: null, updatedAt: t }).where(gone).returning({ id: s.event.id }),
  ]);
  if (!ev) return c.json({ error: "not_found" }, 404);
  return c.json({ ok: true, id: ev.id });
});

events.post("/:id/status", allow("dashboard.read"), async (c) => {
  const { db, orgId, role } = c.var;
  const body = await jsonBody(c);
  const action = body.action;
  if (!isEventStatusAction(action)) return c.json({ error: "action_invalid" }, 400);
  const needs = eventActionNeeds(action);
  if (!can(role, needs)) return c.json({ error: "forbidden", needs }, 403);
  const [ev] = await db
    .select({ id: s.event.id, status: s.event.status })
    .from(s.event)
    .where(and(eq(s.event.id, c.req.param("id")), eq(s.event.orgId, orgId), isNull(s.event.deletedAt)));
  if (!ev) return c.json({ error: "not_found" }, 404);
  const next = nextEventStatus(ev.status, action);
  if (!next) return c.json({ error: "status_unchanged", status: ev.status }, 409);
  const t = Date.now();
  const was = and(eq(s.event.id, ev.id), eq(s.event.orgId, orgId), eq(s.event.status, ev.status), isNull(s.event.deletedAt));
  const [, [updated]] = await db.batch([
    insertIf(
      db,
      s.activity,
      lineBy(c.var, {
        eventId: ev.id,
        action: "event_status",
        field: "status",
        oldValue: ev.status,
        newValue: next,
        at: t,
      }),
      exists(s.event, was),
    ),
    db.update(s.event).set({ status: next, updatedAt: t }).where(was).returning({ status: s.event.status }),
  ]);
  if (!updated) {
    const [still] = await db
      .select({ id: s.event.id })
      .from(s.event)
      .where(and(eq(s.event.id, ev.id), eq(s.event.orgId, orgId), isNull(s.event.deletedAt)));
    return still ? c.json({ error: "stale" }, 409) : c.json({ error: "not_found" }, 404);
  }
  return c.json({ status: next });
});

events.post("/:id/export", allow("guest.export"), async (c) => {
  const { db, orgId, role } = c.var;
  const body = await jsonBody(c);
  const withPhones = body.phones === true;
  const en = body.lang === "en";
  if (withPhones && !can(role, "guest.exportPhones")) return c.json({ error: "forbidden", needs: "guest.exportPhones" }, 403);
  const eventId = c.req.param("id");
  const [ev] = await db
    .select({ id: s.event.id })
    .from(s.event)
    .where(and(eq(s.event.id, eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt)));
  if (!ev) return c.json({ error: "not_found" }, 404);
  const [guestRows, sessions, types, details] = await Promise.all([
    db
      .select()
      .from(s.guest)
      .where(and(eq(s.guest.eventId, eventId), eq(s.guest.orgId, orgId), isNull(s.guest.deletedAt))),
    db
      .select()
      .from(s.eventSession)
      .where(and(eq(s.eventSession.eventId, eventId), eq(s.eventSession.orgId, orgId))),
    db
      .select()
      .from(s.guestType)
      .where(and(eq(s.guestType.eventId, eventId), eq(s.guestType.orgId, orgId), eq(s.guestType.enabled, true))),
    eventDetailsOf(db, orgId, eventId),
  ]);
  const typeName = new Map(types.map((x) => [x.id, categoryName(x, en)]));
  const typeSort = new Map(types.map((x) => [x.id, x.sort]));
  const sessionName = new Map(sessions.map((x) => [x.id, x.name]));
  guestRows.sort(
    (a, b) =>
      (typeSort.get(a.typeId ?? "") ?? 99) - (typeSort.get(b.typeId ?? "") ?? 99) ||
      b.stars - a.stars ||
      a.name.localeCompare(b.name, "ar"),
  );
  const out = exportRows(
    guestRows.map((g) => ({ ...g, details: readDetails(g.details) })),
    {
      withPhones,
      typeName: (id) => typeName.get(id),
      sessionName: (id) => sessionName.get(id),
      statusName: (x) => x,
      details,
    },
  );
  await db.insert(s.activity).values(
    lineBy(c.var, {
      eventId,
      action: "export",
      field: withPhones ? "with_phones" : "without_phones",
      newValue: String(out.rows.length),
      at: Date.now(),
    }),
  );
  return c.json({ withPhones, ...out });
});
