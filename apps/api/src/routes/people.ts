import { Hono } from "hono";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  can,
  canWithin,
  cleanPatch,
  cleanPersonPatch,
  copiedFields,
  COPY_DEFAULTS,
  COPY_WHO,
  directoryOrder,
  emailKey,
  entityKey,
  guestChangesFromPersonEdit,
  historyCounts,
  isRankClass,
  isStatus,
  matchesDirectory,
  nameKey,
  openForPersonEdit,
  planCopy,
  riyadhToday,
  waNumber,
  type CopyCarry,
  type CopySourceRow,
  type CopyWho,
  type DirectoryEntry,
  type DirectoryFilter,
  type Person,
  type PersonFields,
  type Status,
} from "@protocol/domain";
import { allow, inReach, type AppEnv, type DB } from "../context.ts";
import { newId } from "../ids.ts";
import { requireWritable, landOnEvent } from "../eventWrites.ts";
import { guestsWithAnOldLink } from "../invitations/oldLinks.ts";
import { eventDetailsOf } from "../library.ts";
import { linkPeople, linkUnlinked, type PersonRow } from "../people.ts";
import { writeThroughItems, writtenThrough, type PlannedWriteThrough } from "../personEdit.ts";
import { toGuest } from "../serialize.ts";
import { errorSays } from "../transient.ts";
import { batchOf, DUPLICATE_GUEST, eventTakesWrites, exists, insertGuests, lineBy } from "../writes.ts";
import { asText, IMPORT_JOB_REFUSED, jsonBody, omit, versionIn } from "./routeHelpers.ts";

export const people = new Hono<AppEnv>();

const LIST_LIMIT = 300;
const COPY_TRIES = 3;
const personFields = (p: PersonRow): PersonFields => ({
  honorific: p.honorific,
  name: p.name,
  position: p.position,
  entity: p.entity,
  phone: p.phone,
  phone2: p.phone2,
  email: p.email,
  stars: p.stars,
  notes: p.notes,
});

async function personInOrg(db: DB, orgId: string, id: string): Promise<PersonRow | null> {
  const [p] = await db
    .select()
    .from(s.person)
    .where(and(eq(s.person.id, id), eq(s.person.orgId, orgId)));
  return p ?? null;
}

async function blocked(db: DB, orgId: string, p: PersonRow): Promise<boolean> {
  const phones = [waNumber(p.phone), waNumber(p.phone2)].filter(Boolean) as string[];
  const email = emailKey(p.email);
  if (!phones.length && !email) return false;
  const [row] = await db
    .select({ id: s.doNotMessage.id })
    .from(s.doNotMessage)
    .where(
      and(
        eq(s.doNotMessage.orgId, orgId),
        or(
          phones.length ? and(eq(s.doNotMessage.keyKind, "phone"), inArray(s.doNotMessage.key, phones)) : undefined,
          email ? and(eq(s.doNotMessage.keyKind, "email"), eq(s.doNotMessage.key, email)) : undefined,
        ),
      ),
    )
    .limit(1);
  return Boolean(row);
}

const toPerson = (p: PersonRow, doNotMessage: boolean): Person => ({
  id: p.id,
  ...personFields(p),
  version: p.version,
  doNotMessage,
  updatedAt: p.updatedAt,
});

const cameIn = sql<
  number | null
>`(select max(a.guest_id = ${s.guest.id}) from ${s.arrival} a where a.org_id = ${s.event.orgId} and a.event_id = ${s.event.id} and a.seats > 0)`;

async function historyOf(db: DB, orgId: string, personId: string) {
  return db
    .select({
      guestId: s.guest.id,
      eventId: s.event.id,
      eventName: s.event.nameAr,
      eventNameEn: s.event.nameEn,
      startsOn: s.event.startsOn,
      eventStatus: s.event.status,
      isSample: s.event.isSample,
      status: s.guest.status,
      seats: s.guest.seats,
      stars: s.guest.stars,
      typeName: s.guestType.name,
      typeNameEn: s.guestType.nameEn,
      typeColor: s.guestType.color,
      sessionName: s.eventSession.name,
      answerVia: s.guest.answerVia,
      honorific: s.guest.honorific,
      name: s.guest.name,
      position: s.guest.position,
      entity: s.guest.entity,
      phone: s.guest.phone,
      email: s.guest.email,
      version: s.guest.version,
      createdAt: s.event.createdAt,
      cameIn,
    })
    .from(s.guest)
    .innerJoin(s.event, and(eq(s.event.id, s.guest.eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt)))
    .leftJoin(s.guestType, and(eq(s.guestType.id, s.guest.typeId), eq(s.guestType.orgId, orgId)))
    .leftJoin(s.eventSession, and(eq(s.eventSession.id, s.guest.sessionId), eq(s.eventSession.orgId, orgId)))
    .where(and(eq(s.guest.orgId, orgId), eq(s.guest.personId, personId), isNull(s.guest.deletedAt)))
    .orderBy(sql`${s.event.startsOn} desc`, desc(s.event.createdAt));
}

people.get("/people/removed", allow("people.edit"), async (c) => {
  const { db, orgId } = c.var;
  const removed = await db
    .select({ id: s.person.id, name: s.person.name, version: s.person.version })
    .from(s.person)
    .where(
      and(
        eq(s.person.orgId, orgId),
        sql`
      exists (select 1 from guest g join event e on e.id = g.event_id and e.org_id = g.org_id
        where g.person_id = ${s.person.id} and g.org_id = ${orgId} and g.deleted_at is not null and e.deleted_at is null)
      and not exists (select 1 from guest g where g.person_id = ${s.person.id} and g.org_id = ${orgId} and g.deleted_at is null)
    `,
      ),
    )
    .orderBy(s.person.name, s.person.id)
    .limit(LIST_LIMIT);
  return c.json({ people: removed });
});

people.get("/people", allow("people.read"), async (c) => {
  const { db, orgId, user } = c.var;
  await linkUnlinked(db, orgId, user.name, c.var.scope);
  const [persons, rows] = await Promise.all([
    db
      .select({
        id: s.person.id,
        honorific: s.person.honorific,
        name: s.person.name,
        position: s.person.position,
        entity: s.person.entity,
        phone: s.person.phone,
        stars: s.person.stars,
      })
      .from(s.person)
      .where(eq(s.person.orgId, orgId)),
    db
      .select({ personId: s.guest.personId, eventId: s.guest.eventId, status: s.guest.status })
      .from(s.guest)
      .innerJoin(s.event, and(eq(s.event.id, s.guest.eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt)))
      .where(and(eq(s.guest.orgId, orgId), isNull(s.guest.deletedAt)))
      .orderBy(sql`${s.event.startsOn} asc`, s.event.createdAt),
  ]);
  const hist = new Map<string, { eventId: string; status: Status }[]>();
  for (const r of rows)
    if (r.personId && inReach(c.var, r.eventId))
      hist.set(r.personId, [...(hist.get(r.personId) ?? []), { eventId: r.eventId, status: isStatus(r.status) ? r.status : "not_called" }]);
  const all: DirectoryEntry[] = persons.filter((p) => hist.has(p.id)).map((p) => ({ ...p, history: hist.get(p.id)! }));
  const q = c.req.query();
  const f: DirectoryFilter = {
    q: q.q?.slice(0, 100),
    rank: isRankClass(q.rank) ? q.rank : null,
    minStars: Number(q.stars) >= 1 && Number(q.stars) <= 5 ? Number(q.stars) : null,
    entity: q.entity?.slice(0, 200) || null,
    eventId: q.event || null,
    answered: q.answered === "confirmed" || q.answered === "declined" ? q.answered : null,
  };
  const shown = all.filter((p) => matchesDirectory(p, f)).sort(directoryOrder);
  const ents = new Map<string, { entity: string; n: number }>();
  for (const p of all) {
    const k = entityKey(p.entity);
    if (!k) continue;
    const e = ents.get(k) ?? { entity: p.entity!, n: 0 };
    e.n++;
    ents.set(k, e);
  }
  return c.json({
    people: shown.slice(0, LIST_LIMIT).map((p) => ({ ...omit(p, "phone"), history: p.history.slice(-8) })),
    total: shown.length,
    all: all.length,
    entities: [...ents.values()]
      .sort((a, b) => b.n - a.n)
      .slice(0, 30)
      .map((e) => e.entity),
  });
});

people.get("/people/:id", allow("people.read"), async (c) => {
  const { db, orgId } = c.var;
  const p = await personInOrg(db, orgId, c.req.param("id"));
  if (!p) return c.json({ error: "not_found" }, 404);
  const [all, stop] = await Promise.all([historyOf(db, orgId, p.id), blocked(db, orgId, p)]);
  const rows = all.filter((r) => inReach(c.var, r.eventId));
  if (!rows.length) return c.json({ error: "not_found" }, 404);
  const today = riyadhToday();
  const openRows = rows.filter((r) => openForPersonEdit({ status: r.eventStatus, startsOn: r.startsOn }, today));
  const oldLinks = await guestsWithAnOldLink(
    db,
    orgId,
    openRows.map((r) => ({ id: r.guestId, phone: r.phone, email: r.email })),
  );
  const history = rows.map((r) => ({
    guestId: r.guestId,
    oldLink: oldLinks.has(r.guestId),
    eventId: r.eventId,
    eventName: r.eventName,
    eventNameEn: r.eventNameEn,
    startsOn: r.startsOn,
    eventStatus: r.eventStatus,
    isSample: r.isSample,
    status: (isStatus(r.status) ? r.status : "not_called") as Status,
    seats: r.seats,
    stars: r.stars,
    typeName: r.typeName,
    typeNameEn: r.typeNameEn,
    typeColor: r.typeColor,
    sessionName: r.sessionName,
    answerVia: r.answerVia,
    attended: r.cameIn === null ? null : r.cameIn === 1,
    open: openForPersonEdit({ status: r.eventStatus, startsOn: r.startsOn }, today),
  }));
  const [photo] = canWithin(c.var.role, c.var.scope, "photo.read")
    ? await db
        .select({ at: s.personPhoto.uploadedAt })
        .from(s.personPhoto)
        .where(and(eq(s.personPhoto.personId, p.id), eq(s.personPhoto.orgId, orgId)))
    : [];
  return c.json({
    person: toPerson(p, stop),
    photo: photo ? { url: `/api/people/${p.id}/photo?v=${photo.at}` } : null,
    history,
    counts: historyCounts(history),
    open: history.filter((h) => h.open).length,
    kept: history.filter((h) => !h.open).length,
  });
});

people.patch("/people/:id", allow("people.edit"), async (c) => {
  const { db, orgId, user } = c.var;
  const body = await jsonBody(c);
  const version = versionIn(body.version);
  if (version === null) return c.json({ error: "version_required" }, 400);
  const res = cleanPersonPatch(body.changes);
  if (!res.ok) return c.json({ error: res.error }, 400);
  const cur = await personInOrg(db, orgId, c.req.param("id"));
  if (!cur) return c.json({ error: "not_found" }, 404);
  const rows = await historyOf(db, orgId, cur.id);
  if (!rows.length) return c.json({ error: "not_found" }, 404);
  if (cur.version !== version) return c.json({ error: "stale", current: toPerson(cur, await blocked(db, orgId, cur)) }, 409);
  const before = personFields(cur);
  const after: PersonFields = { ...before, ...res.patch };
  const changed = (Object.keys(res.patch) as (keyof PersonFields)[]).filter((k) => before[k] !== after[k]);
  if (!changed.length) return c.json({ person: toPerson(cur, await blocked(db, orgId, cur)), applied: 0, kept: 0 });
  const t = Date.now();
  const personAt = and(eq(s.person.id, cur.id), eq(s.person.orgId, orgId), eq(s.person.version, version))!;
  const today = riyadhToday(t);
  const planned: PlannedWriteThrough[] = [];
  let kept = 0;
  for (const r of rows) {
    if (!openForPersonEdit({ status: r.eventStatus, startsOn: r.startsOn }, today)) {
      kept++;
      continue;
    }
    const ch = guestChangesFromPersonEdit(before, after, {
      honorific: r.honorific,
      name: r.name,
      position: r.position,
      entity: r.entity,
      phone: r.phone,
      email: r.email,
      stars: r.stars,
    });
    const fields = Object.entries(ch);
    if (!fields.length) continue;
    planned.push({
      id: r.guestId,
      version: r.version,
      eventId: r.eventId,
      ...ch,
      ...(ch.name ? { nameKey: nameKey(ch.name) } : {}),
      history: Object.fromEntries(fields.map(([field, value]) => [field, [asText((r as Record<string, unknown>)[field]), asText(value)]])),
    });
  }
  const results = await batchOf(db, [
    ...writeThroughItems(db, { orgId, user, t, personStillAsRead: exists(s.person, personAt) }, planned),
    db
      .update(s.person)
      .set({
        ...Object.fromEntries(changed.map((k) => [k, after[k]])),
        ...(changed.includes("name") ? { nameKey: nameKey(after.name) } : {}),
        version: cur.version + 1,
        updatedAt: t,
        updatedBy: user.name,
      })
      .where(personAt)
      .returning(),
  ]);
  const [updated] = results[results.length - 1] as PersonRow[];
  if (!updated) {
    const fresh = await personInOrg(db, orgId, cur.id);
    return c.json({ error: "stale", current: fresh ? toPerson(fresh, await blocked(db, orgId, fresh)) : null }, 409);
  }
  return c.json({ person: toPerson(updated, await blocked(db, orgId, updated)), applied: writtenThrough(results.slice(0, -1)), kept });
});

async function categoryMap(db: DB, orgId: string, sourceEventId: string, targetEventId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: s.guestType.id, eventId: s.guestType.eventId, categoryId: s.guestType.categoryId, enabled: s.guestType.enabled })
    .from(s.guestType)
    .where(and(eq(s.guestType.orgId, orgId), inArray(s.guestType.eventId, [sourceEventId, targetEventId])));
  const target = new Map(rows.filter((r) => r.eventId === targetEventId && r.enabled && r.categoryId).map((r) => [r.categoryId!, r.id]));
  const out = new Map<string, string>();
  for (const r of rows)
    if (r.eventId === sourceEventId && r.categoryId && target.has(r.categoryId)) out.set(r.id, target.get(r.categoryId)!);
  return out;
}

async function requiredDetails(db: DB, orgId: string, eventId: string) {
  const details = await eventDetailsOf(db, orgId, eventId);
  return { details, required: details.filter((d) => d.required && !d.archived).map((d) => d.labelAr) };
}

people.post("/people/:id/add", allow("guest.add"), async (c) => {
  const { db, orgId, role, user } = c.var;
  if (!can(role, "people.read")) return c.json({ error: "forbidden", needs: "people.read" }, 403);
  const body = await jsonBody(c);
  const eventId = typeof body.eventId === "string" ? body.eventId : "";
  const p = await personInOrg(db, orgId, c.req.param("id"));
  if (!p) return c.json({ error: "not_found" }, 404);
  if (!inReach(c.var, eventId)) return c.json({ error: "not_found" }, 404);
  const history = (await historyOf(db, orgId, p.id)).filter((r) => inReach(c.var, r.eventId));
  if (!history.length) return c.json({ error: "not_found" }, 404);
  await requireWritable(db, orgId, eventId);
  const [on] = await db
    .select({ id: s.guest.id })
    .from(s.guest)
    .where(and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), eq(s.guest.personId, p.id), isNull(s.guest.deletedAt)))
    .limit(1);
  if (on) return c.json({ error: "already_on_event" }, 409);
  const [last] = history;
  const [{ details }, latest] = await Promise.all([
    requiredDetails(db, orgId, eventId),
    last
      ? db
          .select({ id: s.guest.id, typeId: s.guest.typeId, seats: s.guest.seats, stars: s.guest.stars })
          .from(s.guest)
          .where(and(eq(s.guest.id, last.guestId), eq(s.guest.orgId, orgId)))
          .then((r) => r[0])
      : undefined,
  ]);
  const check = cleanPatch({ name: p.name }, { requireName: true, details });
  if (!check.ok) return c.json({ error: check.error }, 400);
  const map = last ? await categoryMap(db, orgId, last.eventId, eventId) : new Map<string, string>();
  const src: CopySourceRow = {
    id: latest?.id ?? p.id,
    personId: p.id,
    name: p.name,
    phone: p.phone,
    status: "not_called",
    typeId: latest?.typeId ?? null,
    seats: latest?.seats ?? 1,
    stars: latest?.stars ?? p.stars,
  };
  const f = copiedFields(src, COPY_DEFAULTS.carry, map);
  const id = newId();
  const t = Date.now();
  const row = {
    id,
    orgId,
    eventId,
    personId: p.id,
    honorific: p.honorific,
    name: p.name,
    nameKey: nameKey(p.name),
    position: p.position,
    entity: p.entity,
    phone: p.phone,
    email: p.email,
    typeId: f.typeId,
    status: f.status,
    sessionId: null,
    seats: f.seats,
    stars: f.stars || p.stars,
    notes: null,
    version: 1,
    createdAt: t,
    updatedAt: t,
    updatedBy: user.name,
  };
  await landOnEvent(db, orgId, eventId, [
    db.insert(s.guest).values(row),
    db.insert(s.activity).values(lineBy(c.var, { eventId, guestId: id, action: "add", newValue: p.name, at: t })),
  ]);
  const [saved] = await db
    .select()
    .from(s.guest)
    .where(and(eq(s.guest.id, id), eq(s.guest.orgId, orgId)));
  return c.json({ guest: toGuest(saved!, role) }, 201);
});

people.post("/events/:id/copy", allow("guest.import"), async (c) => {
  const { db, orgId, role, user } = c.var;
  if (!can(role, "people.read")) return c.json({ error: "forbidden", needs: "people.read" }, 403);
  const targetId = c.req.param("id");
  const body = await jsonBody(c);
  const sourceId = typeof body.sourceEventId === "string" ? body.sourceEventId : "";
  const who: CopyWho = (COPY_WHO as readonly unknown[]).includes(body.who) ? (body.who as CopyWho) : COPY_DEFAULTS.who;
  const rawCarry = (body.carry && typeof body.carry === "object" ? body.carry : {}) as Record<string, unknown>;
  const carry: CopyCarry = {
    category: rawCarry.category === undefined ? COPY_DEFAULTS.carry.category : rawCarry.category === true,
    seats: rawCarry.seats === undefined ? COPY_DEFAULTS.carry.seats : rawCarry.seats === true,
    stars: rawCarry.stars === undefined ? COPY_DEFAULTS.carry.stars : rawCarry.stars === true,
  };
  const categories = Array.isArray(body.categories) ? body.categories.filter((x): x is string => typeof x === "string").slice(0, 50) : null;
  await requireWritable(db, orgId, targetId);
  if (!sourceId || sourceId === targetId) return c.json({ error: "source_invalid" }, 400);
  if (!inReach(c.var, sourceId)) return c.json({ error: "not_found" }, 404);
  const [source] = await db
    .select({ id: s.event.id, nameAr: s.event.nameAr })
    .from(s.event)
    .where(and(eq(s.event.id, sourceId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt)));
  if (!source) return c.json({ error: "not_found" }, 404);

  await linkUnlinked(db, orgId, user.name, c.var.scope);
  for (let attempt = 0; attempt < COPY_TRIES; attempt++) {
    if (attempt > 0) {
      await requireWritable(db, orgId, targetId);
    }
    const [srcRows, tgtRows, map, req] = await Promise.all([
      db
        .select({
          guest: {
            id: s.guest.id,
            personId: s.guest.personId,
            name: s.guest.name,
            phone: s.guest.phone,
            status: s.guest.status,
            typeId: s.guest.typeId,
            seats: s.guest.seats,
            stars: s.guest.stars,
            honorific: s.guest.honorific,
            position: s.guest.position,
            entity: s.guest.entity,
            email: s.guest.email,
          },
          person: {
            id: s.person.id,
            name: s.person.name,
            phone: s.person.phone,
            honorific: s.person.honorific,
            position: s.person.position,
            entity: s.person.entity,
            email: s.person.email,
          },
        })
        .from(s.guest)
        .leftJoin(s.person, and(eq(s.person.id, s.guest.personId), eq(s.person.orgId, s.guest.orgId)))
        .where(and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, sourceId), isNull(s.guest.deletedAt))),
      db
        .select({ personId: s.guest.personId, name: s.guest.name, phone: s.guest.phone })
        .from(s.guest)
        .where(and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, targetId), isNull(s.guest.deletedAt))),
      categoryMap(db, orgId, sourceId, targetId),
      requiredDetails(db, orgId, targetId),
    ]);
    const candidates = srcRows.map(({ guest, person }) => {
      const details = person ?? guest;
      const status: Status = isStatus(guest.status) ? guest.status : "not_called";
      return {
        ...guest,
        personId: person?.id ?? null,
        name: details.name,
        phone: details.phone,
        honorific: details.honorific,
        position: details.position,
        entity: details.entity,
        email: details.email,
        status,
      };
    });
    const plan = planCopy(candidates, tgtRows, { who, categories });
    const picked = plan.add.length + plan.duplicates.length;
    const withoutCategory = carry.category ? plan.add.filter((g) => g.typeId && !map.has(g.typeId)).length : 0;
    const invalid = req.required.length ? plan.add.length : 0;
    const counts = {
      picked,
      add: plan.add.length - invalid,
      duplicates: plan.duplicates.length,
      withoutCategory,
      invalid,
      required: req.required,
      carry,
      who,
    };
    if (body.commit !== true) return c.json(counts);
    if (invalid) return c.json({ error: "detail_required", ...counts }, 400);
    if (!plan.add.length) return c.json({ jobId: null, added: 0, ...counts }, 201);

    const t = Date.now();
    const jobId = newId();
    const rows = plan.add.map((g) => ({
      id: newId(),
      orgId,
      eventId: targetId,
      personId: g.personId,
      honorific: g.honorific,
      name: g.name,
      nameKey: nameKey(g.name),
      position: g.position,
      entity: g.entity,
      phone: g.phone,
      email: g.email,
      ...copiedFields(g, carry, map),
      notes: null,
      importJobId: jobId,
      version: 1,
      createdAt: t,
      updatedAt: t,
      updatedBy: user.name,
    }));
    const loose = rows.filter((r) => !r.personId);
    const link = await linkPeople(db, orgId, c.var.scope, targetId, loose, user.name, t);
    loose.forEach((r, i) => {
      r.personId = link.personIds[i]!;
    });
    const summary = { copyFrom: sourceId, who, carry, added: rows.length, duplicates: plan.duplicates.length, withoutCategory };
    try {
      await batchOf(db, [
        db.insert(s.importJob).values({
          id: jobId,
          orgId,
          eventId: targetId,
          fileName: null,
          mapping: JSON.stringify({ copyFrom: sourceId }),
          summary: JSON.stringify(summary),
          createdBy: user.id,
          createdAt: sql`case when ${eventTakesWrites(orgId, targetId)} then ${t} end`,
        }),
        ...link.items,
        ...insertGuests(db, rows, true),
        db.insert(s.activity).values(
          lineBy(c.var, {
            eventId: targetId,
            action: "import",
            newValue: String(rows.length),
            at: t,
          }),
        ),
      ]);
      return c.json({ jobId, added: rows.length, ...counts }, 201);
    } catch (e) {
      if (!errorSays(e, DUPLICATE_GUEST) && !errorSays(e, IMPORT_JOB_REFUSED)) throw e;
    }
  }
  return c.json({ error: "import_conflict" }, 409);
});
