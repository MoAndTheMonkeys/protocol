import { Hono } from "hono";
import { and, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import {
  canWithin,
  cleanImportSummary,
  cleanNamedDetails,
  cleanPatch,
  detailErrorKey,
  detailIdOf,
  mergeDetails,
  namedRefOf,
  nameKey,
  planNamedDetails,
  READ_ONLY_EVENT_STATUSES,
  readDetailRecord,
  sharedTarget,
  type DetailDef,
  type DetailRecord,
  type EventScope,
  type NamedDetailRequest,
} from "@protocol/domain";
import { allow, eventStatusOf, inReach, writeRefusalOf, type AppEnv, type DB, type SessionUser } from "../context.ts";
import { newId } from "../ids.ts";
import { errorSays } from "../transient.ts";
import { batchOf, exists, importNameConflict, insertGuests, insertIf, lineBy } from "../writes.ts";
import { inflateGzipBody } from "../inflate.ts";
import { detailsOf, eventDetailsOf } from "../library.ts";
import { linkPeople, readFilledBlanks, unfillBlanksItems } from "../people.ts";
import { sha256Hex } from "../secrets.ts";
import { detailColumns } from "./detailColumns.ts";
import { IMPORT_JOB_REFUSED, jsonBody, UUID_V4 } from "./routeHelpers.ts";
import { requireWritable } from "../eventWrites.ts";

export const imports = new Hono<AppEnv>();

const MAX_ROWS = 3000;
const PLAN_TRIES = 3;

const planStamp = (orgId: string, eventId: string) => sql<string>`json_array(
  (select json_group_array(json_array(id, label_ar, label_en, kind, choices, required, archived_at, sort, created_at))
    from (select * from ${s.guestDetail} where org_id = ${orgId} order by id)),
  (select json_group_array(json_array(detail_id, enabled))
    from (select * from ${s.eventDetail} where org_id = ${orgId} and event_id = ${eventId} order by detail_id)))`;
const eventOpen = (orgId: string, eventId: string) =>
  sql`exists (select 1 from ${s.event} where ${and(eq(s.event.id, eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt), notInArray(s.event.status, [...READ_ONLY_EVENT_STATUSES]))})`;
const USED_JOB_ID = /UNIQUE constraint failed: import_job\.id/;

type DetailLabel = { labelAr: string; labelEn: string | null };
type Skipped = { index: number; error: string; detail?: DetailLabel };
type ReportRecord = {
  added: number;
  skippedOnServer: number;
  skipped?: Skipped[];
  knownPeople: number;
  namedOn?: string[];
  namedLabels?: DetailLabel[];
  requestHash?: string;
};

type ImportJob = Pick<typeof s.importJob.$inferSelect, "id" | "summary" | "undoneAt">;

function readReportRecord(summary: string | null): Partial<ReportRecord> {
  try {
    return (JSON.parse(summary ?? "{}") as Partial<ReportRecord> | null) ?? {};
  } catch {
    return {};
  }
}

function reportOf(job: ImportJob, stored = readReportRecord(job.summary)) {
  const added = stored.added ?? 0;
  return {
    jobId: job.id,
    undoneAt: job.undoneAt,
    summary: { ...cleanImportSummary(stored), new: added },
    added,
    skipped: stored.skipped ?? [],
    skippedWithoutReason: stored.skipped ? 0 : (stored.skippedOnServer ?? 0),
    knownPeople: stored.knownPeople ?? 0,
    detailsOn: readDetailRecord(job.summary).on.length,
    namedOn: stored.namedOn ?? [],
    namedLabels: stored.namedLabels ?? [],
  };
}

async function findJob(db: DB, orgId: string, eventId: string, userId: string, jobId?: string) {
  const [job] = await db
    .select({ id: s.importJob.id, summary: s.importJob.summary, undoneAt: s.importJob.undoneAt })
    .from(s.importJob)
    .where(
      and(
        eq(s.importJob.orgId, orgId),
        eq(s.importJob.eventId, eventId),
        eq(s.importJob.createdBy, userId),
        jobId !== undefined ? eq(s.importJob.id, jobId) : undefined,
        sql`json_extract(case when json_valid(${s.importJob.summary}) then ${s.importJob.summary} else '{}' end, '$.copyFrom') is null`,
      ),
    )
    .orderBy(desc(s.importJob.createdAt), desc(sql`rowid`))
    .limit(1);
  return job;
}

imports.get("/events/:eventId/imports", allow("guest.import"), async (c) => {
  const { db, orgId, user } = c.var;
  const eventId = c.req.param("eventId");
  const [event] = await eventStatusOf(db, orgId, eventId);
  if (!event) return c.json({ error: "not_found" }, 404);
  const job = await findJob(db, orgId, eventId, user.id, c.req.query("jobId"));
  return c.json({ report: job ? reportOf(job) : null });
});

async function namedDetailsFor(db: DB, orgId: string, eventId: string, named: NamedDetailRequest[], onEvent: DetailDef[], t: number) {
  const [library, rows] = await Promise.all([
    detailsOf(db, orgId),
    db
      .select({ detailId: s.eventDetail.detailId, sort: s.eventDetail.sort })
      .from(s.eventDetail)
      .where(and(eq(s.eventDetail.eventId, eventId), eq(s.eventDetail.orgId, orgId))),
  ]);
  const res = planNamedDetails(named, library);
  if (!res.ok) return res;
  const created: DetailDef[] = res.plan.create.map((d, i) => ({ ...d, id: newId(), sort: library.length + i, archived: false }));
  const byId = new Map([...library, ...created].map((d) => [d.id, d]));
  const idOf = Object.fromEntries(
    named.map(namedRefOf).map((ref) => {
      const x = res.plan.target[ref]!;
      return [ref, "id" in x ? x.id : created[x.create]!.id];
    }),
  );
  const enabled = new Set(onEvent.map((d) => d.id));
  const switchedOn = [...new Set(Object.values(idOf))].filter((id) => !enabled.has(id));
  const firstSort = rows.reduce((m, r) => Math.max(m, r.sort + 1), 0);
  const items: BatchItem<"sqlite">[] = [
    ...created.map((d) =>
      db.insert(s.guestDetail).values({
        id: d.id,
        orgId,
        key: d.key,
        ...detailColumns(d),
        sort: d.sort,
        createdAt: t,
        updatedAt: t,
      }),
    ),
    ...switchedOn.map((id, i) =>
      db
        .insert(s.eventDetail)
        .values({ orgId, eventId, detailId: id, enabled: true, sort: firstSort + i, updatedAt: t })
        .onConflictDoUpdate({
          target: [s.eventDetail.eventId, s.eventDetail.detailId],
          set: { enabled: true, sort: firstSort + i, updatedAt: t },
        }),
    ),
  ];
  return { ok: true as const, idOf, details: [...onEvent, ...switchedOn.map((id) => byId.get(id)!)], items, switchedOn };
}

const renameRefs = (row: unknown, idOf: Record<string, string>): unknown => {
  if (!row || typeof row !== "object" || !("details" in row) || !row.details || typeof row.details !== "object") return row;
  const details = Object.fromEntries(Object.entries(row.details).map(([k, v]) => [idOf[k] ?? k, v]));
  return { ...row, details };
};
const renameTargets = (mapping: unknown, idOf: Record<string, string>): unknown => {
  if (!mapping || typeof mapping !== "object") return mapping;
  return Object.fromEntries(
    Object.entries(mapping).map(([h, v]) => [
      h,
      typeof v === "string" && v.startsWith("detail:") && idOf[v.slice(7)] ? `detail:${idOf[v.slice(7)]}` : v,
    ]),
  );
};
const mappedDetailKeys = (mapping: unknown): string[] =>
  mapping && typeof mapping === "object"
    ? Object.values(mapping)
        .map((v) => (typeof v === "string" ? detailIdOf(v) : null))
        .filter((k): k is string => k !== null)
    : [];
const rowDetailKeys = (row: unknown): string[] =>
  row && typeof row === "object" && "details" in row && row.details && typeof row.details === "object" ? Object.keys(row.details) : [];
function collisionOf(r: ImportRequest, idOf: Record<string, string>) {
  const mapped = mappedDetailKeys(r.mapping);
  const twice = mapped.find((k, i) => mapped.indexOf(k) !== i);
  if (twice) return { id: idOf[twice] ?? twice, refs: [twice] };
  const across = sharedTarget(mapped, idOf);
  if (across) return across;
  for (const x of r.rows) {
    const within = sharedTarget(rowDetailKeys(x), idOf);
    if (within) return within;
  }
  return null;
}

type ImportRequest = {
  db: DB;
  orgId: string;
  eventId: string;
  user: SessionUser;
  jobId: string;
  fileName: string | null;
  mapping: unknown;
  rows: unknown[];
  named: NamedDetailRequest[];
  summary: ReturnType<typeof cleanImportSummary>;
  requestHash: string | undefined;
  reach: EventScope;
};

async function planImport(r: ImportRequest) {
  const { db, orgId, eventId, user, jobId } = r;
  const stampBeforeReads = (await db.get<{ stamp: string }>(sql`select ${planStamp(orgId, eventId)} as stamp`)).stamp;
  const [types, sessions, onEvent, live] = await Promise.all([
    db
      .select({ id: s.guestType.id })
      .from(s.guestType)
      .where(and(eq(s.guestType.eventId, eventId), eq(s.guestType.orgId, orgId), eq(s.guestType.enabled, true))),
    db
      .select({ id: s.eventSession.id })
      .from(s.eventSession)
      .where(and(eq(s.eventSession.eventId, eventId), eq(s.eventSession.orgId, orgId))),
    eventDetailsOf(db, orgId, eventId),
    db
      .select({ nameKey: s.guest.nameKey, phone: s.guest.phone })
      .from(s.guest)
      .where(and(eq(s.guest.eventId, eventId), eq(s.guest.orgId, orgId), isNull(s.guest.deletedAt))),
  ]);
  const typeIds = new Set(types.map((t) => t.id));
  const sessionIds = new Set(sessions.map((x) => x.id));
  const t = Date.now();
  const extra = r.named.length ? await namedDetailsFor(db, orgId, eventId, r.named, onEvent, t) : null;
  if (extra && !extra.ok) return extra;
  const shared = collisionOf(r, extra?.idOf ?? {});
  if (shared) {
    const d = (extra?.details ?? onEvent).find((x) => x.id === shared.id);
    return {
      ok: false as const,
      error: "details_collide" as const,
      refs: shared.refs,
      detail: d ? { labelAr: d.labelAr, labelEn: d.labelEn } : null,
    };
  }
  const details = extra?.details ?? onEvent;
  const input = extra ? r.rows.map((x) => renameRefs(x, extra.idOf)) : r.rows;
  const rows = [];
  const skipped: Skipped[] = [];
  const seenKeys = new Set(live.map((g) => g.nameKey).filter(Boolean));
  const seenPhones = new Set(live.map((g) => g.phone).filter(Boolean) as string[]);
  const valued = new Set<string>();
  for (const [i, raw] of input.entries()) {
    const res = cleanPatch(raw, { requireName: true, rejectLongName: true, details });
    if (!res.ok) {
      const def = details.find((d) => d.key === detailErrorKey(res.error)?.key);
      skipped.push({ index: i, error: res.error, ...(def ? { detail: { labelAr: def.labelAr, labelEn: def.labelEn } } : {}) });
      continue;
    }
    const p = res.patch;
    const key = nameKey(p.name!);
    if ((key && seenKeys.has(key)) || (p.phone && seenPhones.has(p.phone))) {
      skipped.push({ index: i, error: "duplicate" });
      continue;
    }
    if (key) seenKeys.add(key);
    if (p.phone) seenPhones.add(p.phone);
    const values = p.details ? mergeDetails({}, p.details) : null;
    for (const id of Object.keys(values ?? {})) valued.add(id);
    rows.push({
      id: newId(),
      orgId,
      eventId,
      honorific: p.honorific ?? null,
      name: p.name!,
      nameKey: key,
      position: p.position ?? null,
      entity: p.entity ?? null,
      phone: p.phone ?? null,
      email: p.email ?? null,
      typeId: p.typeId && typeIds.has(p.typeId) ? p.typeId : null,
      status: p.status ?? "not_called",
      sessionId: p.sessionId && sessionIds.has(p.sessionId) ? p.sessionId : null,
      seats: p.seats ?? 1,
      stars: p.stars ?? 0,
      notes: p.notes ?? null,
      details: values ? JSON.stringify(values) : null,
      importJobId: jobId,
      version: 1,
      createdAt: t,
      updatedAt: t,
      updatedBy: user.name,
      personId: null as string | null,
    });
  }
  const link = await linkPeople(db, orgId, r.reach, eventId, rows, user.name, t);
  rows.forEach((x, i) => {
    x.personId = link.personIds[i]!;
  });
  const knownPeople = link.matched.filter(Boolean).length;
  const kept = extra && rows.length ? extra : null;
  const on = kept?.switchedOn ?? [];
  const record: DetailRecord | null = on.length || valued.size ? { on, used: [...new Set([...on, ...valued])] } : null;
  const namedOn = kept
    ? Object.entries(kept.idOf)
        .filter(([, id]) => on.includes(id))
        .map(([ref]) => ref)
    : [];
  const namedLabels = details.filter((d) => on.includes(d.id)).map(({ labelAr, labelEn }) => ({ labelAr, labelEn }));
  const skippedDuplicates = skipped.filter((x) => x.error === "duplicate").length;
  const duplicate = r.summary.duplicate + skippedDuplicates;
  const invalid = r.summary.invalid + skipped.length - skippedDuplicates;
  const summary = { ...r.summary, read: rows.length + duplicate + invalid, new: rows.length, duplicate, invalid };
  const stored = JSON.stringify({
    ...summary,
    added: rows.length,
    skippedOnServer: skipped.length,
    skipped,
    knownPeople,
    namedOn,
    namedLabels,
    requestHash: r.requestHash,
    ...(record ? { details: record } : {}),
    ...(link.filled.length ? { filled: link.filled } : {}),
  });
  const mapping = extra ? renameTargets(r.mapping, extra.idOf) : r.mapping;
  const nameKeys = rows.map((row) => row.nameKey).filter(Boolean);
  const items: BatchItem<"sqlite">[] = [
    insertIf(
      db,
      s.importJob,
      {
        id: jobId,
        orgId,
        eventId,
        fileName: r.fileName,
        mapping: JSON.stringify(mapping ?? null).slice(0, 5000),
        summary: stored,
        createdBy: user.id,
        undoneAt: null,
        createdAt: sql`case when ${planStamp(orgId, eventId)} = ${stampBeforeReads} and ${eventOpen(orgId, eventId)} and not ${importNameConflict(orgId, eventId, nameKeys)} then ${t} end`,
      },
      sql`1`,
    ),
    ...(kept?.items ?? []),
    ...link.items,
    ...insertGuests(db, rows),
    db.insert(s.activity).values(
      lineBy(r, {
        eventId,
        action: "import",
        newValue: String(rows.length),
        at: t,
      }),
    ),
  ];
  return {
    ok: true as const,
    items,
    answer: {
      jobId,
      added: rows.length,
      skipped,
      knownPeople,
      detailsOn: on.length,
      namedOn,
      namedLabels,
      summary,
      undoneAt: null,
      skippedWithoutReason: 0,
    },
  };
}

imports.post("/events/:eventId/import", allow("guest.import"), inflateGzipBody, async (c) => {
  const { db, orgId, user } = c.var;
  const eventId = c.req.param("eventId");
  const body = await jsonBody(c);
  const jobId = body.jobId;
  if (jobId !== undefined && (typeof jobId !== "string" || !UUID_V4.test(jobId))) return c.json({ error: "invalid_import_id" }, 400);
  const [[event], found] = await Promise.all([
    eventStatusOf(db, orgId, eventId),
    jobId ? findJob(db, orgId, eventId, user.id, jobId) : undefined,
  ]);
  const done = event ? found : undefined;
  const refused = writeRefusalOf(event);
  if (!done && refused) return c.json({ error: refused.error }, refused.status);
  if (!body || !Array.isArray(body.rows)) return c.json({ error: "rows_required" }, 400);
  if (body.rows.length > MAX_ROWS) return c.json({ error: "too_many_rows", max: MAX_ROWS }, 400);
  const requestHash = jobId
    ? await sha256Hex(JSON.stringify([body.fileName, body.mapping, body.rows, body.summary, body.namedDetails]))
    : undefined;
  const replay = (job: ImportJob) => {
    const stored = readReportRecord(job.summary);
    if (!requestHash || requestHash !== stored.requestHash) return c.json({ error: "import_payload_changed" }, 409);
    return c.json(reportOf(job, stored));
  };
  if (done) return replay(done);
  const named = cleanNamedDetails(body.namedDetails);
  if (!named.ok) return c.json({ error: "named_details_invalid", reason: named.error }, 400);
  if (named.named.length && !canWithin(c.var.role, c.var.scope, "library.manage"))
    return c.json({ error: "forbidden", needs: "library.manage" }, 403);
  const req: ImportRequest = {
    db,
    orgId,
    eventId,
    user,
    jobId: jobId ?? newId(),
    fileName: body.fileName ? String(body.fileName).slice(0, 200) : null,
    mapping: body.mapping,
    rows: body.rows,
    named: named.named,
    summary: cleanImportSummary(body.summary),
    requestHash,
    reach: c.var.scope,
  };
  for (let i = 0; ; i++) {
    if (i > 0) {
      await requireWritable(db, orgId, eventId);
      if (i === PLAN_TRIES) return c.json({ error: "import_conflict" }, 409);
      console.log("import planned again", i);
    }
    const plan = await planImport(req);
    if (!plan.ok) {
      if ("refs" in plan) return c.json({ error: plan.error, refs: plan.refs, detail: plan.detail }, 409);
      return plan.error === "too_many_details"
        ? c.json({ error: plan.error }, 400)
        : c.json({ error: "named_details_invalid", reason: plan.error }, 400);
    }
    try {
      await batchOf(db, plan.items);
      return c.json(plan.answer, 201);
    } catch (e) {
      const usedId = errorSays(e, USED_JOB_ID);
      if (!usedId && !errorSays(e, IMPORT_JOB_REFUSED)) throw e;
      if (jobId) {
        const done = await findJob(db, orgId, eventId, user.id, jobId);
        if (done) return replay(done);
      }
      if (usedId) return c.json({ error: "import_conflict" }, 409);
    }
  }
});

imports.post("/imports/:id/undo", allow("guest.import"), async (c) => {
  const { db, orgId, user } = c.var;
  const [job] = await db
    .select()
    .from(s.importJob)
    .where(and(eq(s.importJob.id, c.req.param("id")), eq(s.importJob.orgId, orgId)));
  if (!job || !inReach(c.var, job.eventId)) return c.json({ error: "not_found" }, 404);
  await requireWritable(db, orgId, job.eventId);
  if (job.undoneAt) return c.json({ error: "already_undone" }, 409);
  const t = Date.now();
  const claim = newId();
  const mine = exists(s.activity, eq(s.activity.id, claim));
  const removable = and(
    eq(s.guest.importJobId, job.id),
    eq(s.guest.orgId, orgId),
    eq(s.guest.eventId, job.eventId),
    isNull(s.guest.deletedAt),
    eq(s.guest.version, 1),
    sql`not exists (select 1 from answer_token a where a.org_id = ${orgId} and +a.event_id = ${job.eventId}
      and a.guest_id = guest.id and a.revoked_at is null)`,
    sql`not exists (select 1 from message m where +m.org_id = ${orgId} and m.event_id = ${job.eventId}
      and m.guest_id = guest.id and m.direction = 'out' and m.state <> 'failed')`,
  );
  const used = readDetailRecord(job.summary).used;
  const [, claimed, removed, kept, off, event] = await db.batch([
    insertIf(
      db,
      s.activity,
      {
        id: claim,
        orgId,
        eventId: job.eventId,
        userId: user.id,
        userName: user.name,
        action: "import_undo",
        at: t,
        newValue: sql`cast((select count(*) from ${s.guest} where ${removable}) as text)`,
      },
      and(
        exists(s.importJob, and(eq(s.importJob.id, job.id), eq(s.importJob.orgId, orgId), isNull(s.importJob.undoneAt))),
        eventOpen(orgId, job.eventId),
      )!,
    ),
    db
      .update(s.importJob)
      .set({ undoneAt: t })
      .where(and(eq(s.importJob.id, job.id), eq(s.importJob.orgId, orgId), mine))
      .returning({ id: s.importJob.id }),
    db
      .update(s.guest)
      .set({ deletedAt: t, updatedAt: t, updatedBy: user.name, version: sql`${s.guest.version} + 1` })
      .where(and(removable, mine))
      .returning({ id: s.guest.id }),
    db
      .select({ id: s.guest.id })
      .from(s.guest)
      .where(and(eq(s.guest.importJobId, job.id), eq(s.guest.orgId, orgId), isNull(s.guest.deletedAt))),
    db
      .update(s.eventDetail)
      .set({ enabled: false, updatedAt: t })
      .where(
        and(
          eq(s.eventDetail.orgId, orgId),
          eq(s.eventDetail.eventId, job.eventId),
          eq(s.eventDetail.enabled, true),
          used.length ? inArray(s.eventDetail.detailId, used) : sql`0`,
          mine,
          sql`not exists (select 1 from guest g where g.event_id = ${job.eventId} and g.org_id = ${orgId} and g.deleted_at is null
          and json_extract(g.details, '$."' || event_detail.detail_id || '"') is not null)`,
          sql`exists (select 1 from import_job k, json_each(case when json_valid(k.summary) then k.summary else '{}' end, '$.details.on') j
          where k.org_id = ${orgId} and k.event_id = ${job.eventId} and j.value = event_detail.detail_id and k.created_at = event_detail.updated_at)`,
        ),
      )
      .returning({ id: s.eventDetail.detailId }),
    eventStatusOf(db, orgId, job.eventId),
    ...unfillBlanksItems(db, orgId, readFilledBlanks(job.summary), mine, t),
  ]);
  if (!claimed.length) {
    const refused = writeRefusalOf(event[0]);
    return refused ? c.json({ error: refused.error }, refused.status) : c.json({ error: "already_undone" }, 409);
  }
  return c.json({ removed: removed.length, kept: kept.length, detailsOff: off.length });
});
