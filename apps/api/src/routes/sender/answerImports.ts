import { Hono } from "hono";
import { and, count, desc, eq, isNull, ne, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import { commitPlan, OUTSIDE_CHANNEL, planGuestName, summarizeSender, UNDO_OF_A_RETURNED_SHEET } from "@protocol/domain";
import { allow, eventStatusOf, eventWriteRefusal, writeRefusalOf, type AppEnv, type DB } from "../../context.ts";
import { clearCallMark } from "../../callMark.ts";
import { newId } from "../../ids.ts";
import { eventInOrg } from "../../library.ts";
import { tooFast } from "../../ratelimit.ts";
import { sameSecret, sha256Hex } from "../../secrets.ts";
import { errorSays } from "../../transient.ts";
import { batchOf, eventTakesWrites, exists, insertFrom, insertIf, lineBy, sqlId } from "../../writes.ts";
import { inflateGzipBody } from "../../inflate.ts";
import { UUID_V4 } from "../routeHelpers.ts";
import { requireWritable } from "../../eventWrites.ts";
import { sheetRequest, planFor, previewToken } from "./answerPlan.ts";
import { type SaveScope, statusWrites, flagWrites, handoffProvenByThisSave } from "./answerWrites.ts";

export const answerImports = new Hono<AppEnv>();

const USED_JOB_ID = /UNIQUE constraint failed: answer_import\.id/;
const EVENT_NO_LONGER_OPEN = /NOT NULL constraint failed: answer_import\.created_at/;

answerImports.post("/events/:eventId/answer-imports/preview", allow("guest.import"), inflateGzipBody, async (c) => {
  const { db, orgId, user } = c.var;
  if (await tooFast(db, `answers-preview:${user.id}`, 30)) return c.json({ error: "rate_limited" }, 429);
  const eventId = c.req.param("eventId");
  await requireWritable(db, orgId, eventId);
  const { sheet } = await sheetRequest(c);
  if ("error" in sheet) return c.json({ error: sheet.error }, 400);
  const review = await planFor(db, orgId, eventId, sheet);
  const { plan, guests } = review;
  const byId = new Map(guests.map((g) => [g.id, g]));
  const [lastExport] = await db
    .select({ at: s.sendBatch.createdAt, by: s.sendBatch.createdBy })
    .from(s.sendBatch)
    .where(
      and(
        eq(s.sendBatch.orgId, orgId),
        eq(s.sendBatch.eventId, eventId),
        eq(s.sendBatch.channel, OUTSIDE_CHANNEL),
        ne(s.sendBatch.state, "cancelled"),
      ),
    )
    .orderBy(desc(s.sendBatch.createdAt))
    .limit(1);
  return c.json({
    previewToken: await previewToken(c.env.BETTER_AUTH_SECRET, [orgId, eventId, user.id], sheet, review),
    summary: summarizeSender(plan),
    lastExport: lastExport ?? null,
    rows: plan.map((p) => {
      const g = p.guestId ? byId.get(p.guestId) : undefined;
      return {
        ...p,
        guestName: g ? planGuestName(g) : null,
        needsCall: g?.needsCall ?? false,
        changedAt: p.group === "conflict" ? (g?.statusChangedAt ?? null) : null,
        changedBy: p.group === "conflict" ? (g?.statusChangedBy ?? null) : null,
        changedVia: p.group === "conflict" ? (g?.statusChangedVia ?? null) : null,
        exportedAt: g?.exportedAt ?? null,
      };
    }),
  });
});

type AnswerImport = Pick<typeof s.answerImport.$inferSelect, "id" | "summary" | "undoneAt">;
type ImportScope = { orgId: string; eventId: string; userId: string };
type AnswerSummary = Partial<
  ReturnType<typeof summarizeSender> & {
    requestHash: string;
    changed: number;
    flagged: number;
    staleSkipped: number;
    untickedConflicts: number;
  }
>;

function readAnswerSummary(summary: string | null): AnswerSummary {
  try {
    return JSON.parse(summary ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function answerReport(job: AnswerImport) {
  const { requestHash, ...summary } = readAnswerSummary(job.summary);
  return { requestHash, report: { importId: job.id, undoneAt: job.undoneAt, ...summary } };
}

async function findAnswerImport(db: DB, { orgId, eventId, userId }: ImportScope, jobId: string) {
  const [job] = await db
    .select({ id: s.answerImport.id, summary: s.answerImport.summary, undoneAt: s.answerImport.undoneAt })
    .from(s.answerImport)
    .where(
      and(
        eq(s.answerImport.id, jobId),
        eq(s.answerImport.orgId, orgId),
        eq(s.answerImport.eventId, eventId),
        eq(s.answerImport.createdBy, userId),
      ),
    )
    .limit(1);
  return job;
}

function countAnswerChanges(importId: string, kind: "status" | "needs_call") {
  return sql`(select count(*) from ${s.answerImportChange}
    where ${s.answerImportChange.importId} = ${importId} and ${s.answerImportChange.kind} = ${kind})`;
}

answerImports.post("/events/:eventId/answer-imports", allow("guest.import"), inflateGzipBody, async (c) => {
  const { db, orgId, user } = c.var;
  const eventId = c.req.param("eventId");
  const scope = { orgId, eventId, userId: user.id };
  const { body, sheet } = await sheetRequest(c);
  const jobId = body?.jobId;
  const validJobId = jobId === undefined || (typeof jobId === "string" && UUID_V4.test(jobId));
  const findSaved = () => (jobId && validJobId ? findAnswerImport(db, scope, jobId as string) : undefined);
  const [[event], savedEarly, limited] = await Promise.all([
    eventStatusOf(db, orgId, eventId),
    findSaved(),
    tooFast(db, `answers-commit:${user.id}`, 10),
  ]);
  if (!event) return c.json({ error: "not_found" }, 404);
  if (!validJobId) return c.json({ error: "invalid_import_id" }, 400);
  const requestHash =
    jobId && body && !("error" in sheet)
      ? await sha256Hex(JSON.stringify([body.fileName, body.mapping, body.rows, body.ticked, body.previewToken]))
      : undefined;
  const replay = (job: AnswerImport) => {
    const saved = answerReport(job);
    if (!requestHash || requestHash !== saved.requestHash) return c.json({ error: "import_payload_changed" }, 409);
    return c.json(saved.report);
  };
  if (savedEarly) return replay(savedEarly);
  const refused = writeRefusalOf(event);
  const sentToken = body?.previewToken;
  if (limited) return c.json({ error: "rate_limited" }, 429);
  if (refused) return c.json({ error: refused.error }, refused.status);
  if ("error" in sheet) return c.json({ error: sheet.error }, 400);
  if (typeof sentToken !== "string") return c.json({ error: "preview_changed" }, 409);
  const review = await planFor(db, orgId, eventId, sheet);
  const ticked = new Set(Array.isArray(body?.ticked) ? body.ticked.filter((x): x is number => Number.isInteger(x)) : []);
  const expected = await previewToken(c.env.BETTER_AUTH_SECRET, [orgId, eventId, user.id], sheet, review);
  if (!sameSecret(sentToken, expected)) {
    const saved = await findSaved();
    return saved ? replay(saved) : c.json({ error: "preview_changed" }, 409);
  }
  const { plan, guests } = review;
  const byId = new Map(guests.map((g) => [g.id, g]));
  const cp = commitPlan(plan, ticked);
  const flags = cp.flags.filter((f) => byId.get(f.guestId)!.needsCallAt === null);
  if (!cp.changes.length && !flags.length) return c.json({ error: "nothing_to_change", summary: summarizeSender(plan) }, 400);

  const importId = jobId ?? newId();
  const t = Date.now();
  const summary = summarizeSender(plan);
  const job = db.insert(s.answerImport).values({
    id: importId,
    orgId,
    eventId,
    fileName: typeof body?.fileName === "string" ? body.fileName.slice(0, 200) : null,
    mapping: JSON.stringify(sheet.mapping).slice(0, 5000),
    summary: JSON.stringify({ ...summary, requestHash }),
    createdBy: user.id,
    createdByName: user.name,
    createdAt: sql`case when ${eventTakesWrites(orgId, eventId)} then ${t} end`,
  });

  const sc: SaveScope = { orgId, eventId, importId, userId: user.id, userName: user.name, t };
  const reasonOf = new Map(plan.map((p) => [p.row, p.reason]));
  const writes: BatchItem<"sqlite">[] = [
    job,
    ...statusWrites(
      db,
      sc,
      cp.changes.map((ch) => {
        const g = byId.get(ch.guestId)!;
        return { id: g.id, v: g.version, from: ch.from, to: ch.to, via: g.answerVia };
      }),
    ),
    ...flagWrites(
      db,
      sc,
      flags.map((f) => ({ id: f.guestId, reason: reasonOf.get(f.row) ?? "unclear_answer" })),
    ),
    handoffProvenByThisSave(db, sc),
  ];
  const changed = countAnswerChanges(importId, "status");
  const flagged = countAnswerChanges(importId, "needs_call");
  const reportAt = writes.length;
  writes.push(
    db
      .update(s.answerImport)
      .set({
        summary: sql`json_set(${s.answerImport.summary}, '$.changed', ${changed}, '$.flagged', ${flagged},
      '$.staleSkipped', ${cp.changes.length} - ${changed}, '$.untickedConflicts', ${cp.untickedConflicts})`,
      })
      .where(eq(s.answerImport.id, importId))
      .returning({ id: s.answerImport.id, summary: s.answerImport.summary, undoneAt: s.answerImport.undoneAt }),
    db.insert(s.activity).values(
      lineBy(c.var, {
        eventId,
        action: "answers_import",
        field: sql`cast(${flagged} as text)`,
        newValue: sql`cast(${changed} as text)`,
        via: "sender",
        at: t,
      }),
    ),
  );
  let landed: unknown[];
  try {
    landed = await batchOf(db, writes);
  } catch (e) {
    const usedId = jobId && errorSays(e, USED_JOB_ID);
    if (!usedId && !errorSays(e, EVENT_NO_LONGER_OPEN)) throw e;
    const saved = await findSaved();
    if (saved) return replay(saved);
    if (usedId) return c.json({ error: "import_conflict" }, 409);
    const refused = await eventWriteRefusal(db, orgId, eventId);
    return refused ? c.json({ error: refused.error }, refused.status) : c.json({ error: "preview_changed" }, 409);
  }
  const [committed] = landed[reportAt] as AnswerImport[];
  if (!committed) return c.json({ error: "not_found" }, 404);
  return c.json(answerReport(committed).report, 201);
});

answerImports.post("/events/:eventId/answer-imports/:id/undo", allow("guest.import"), async (c) => {
  const { db, orgId, user } = c.var;
  if (await tooFast(db, `answers-undo:${user.id}`, 10)) return c.json({ error: "rate_limited" }, 429);
  const eventId = c.req.param("eventId");
  const importId = c.req.param("id");
  await requireWritable(db, orgId, eventId);
  const jobAt = and(eq(s.answerImport.id, importId), eq(s.answerImport.orgId, orgId), eq(s.answerImport.eventId, eventId));
  const [job] = await db.select({ id: s.answerImport.id }).from(s.answerImport).where(jobAt);
  if (!job) return c.json({ error: "not_found" }, 404);

  const { guest, answerImportChange: change } = s;
  const importChanges = and(eq(change.importId, importId), eq(change.orgId, orgId));
  const statusChanges = and(importChanges, eq(change.kind, "status"));
  const guestOfChange = and(eq(guest.id, change.guestId), eq(guest.orgId, orgId), eq(guest.eventId, eventId));
  const restoreStatus = and(
    statusChanges,
    guestOfChange,
    eq(guest.version, change.versionAfter),
    eq(guest.status, change.newStatus),
    ne(change.oldStatus, ""),
    isNull(guest.deletedAt),
  );
  const clearFlag = and(importChanges, guestOfChange, eq(change.kind, "needs_call"), eq(guest.needsCallAt, change.flaggedAt));
  const restorable = sql`${change} inner join ${guest} on ${restoreStatus}`;

  const t = Date.now();
  const claim = newId();
  const mine = exists(s.activity, eq(s.activity.id, claim));
  const [, claimed, , restored, unflagged, [total], [event]] = await db.batch([
    insertIf(
      db,
      s.activity,
      {
        id: claim,
        orgId,
        eventId,
        userId: user.id,
        userName: user.name,
        action: "answers_import_undo",
        at: t,
        newValue: sql`cast((select count(*) from ${restorable}) as text)`,
      },
      and(exists(s.answerImport, and(jobAt, isNull(s.answerImport.undoneAt))), eventTakesWrites(orgId, eventId))!,
    ),
    db.update(s.answerImport).set({ undoneAt: t }).where(and(jobAt, mine)).returning({ id: s.answerImport.id }),
    insertFrom(
      db,
      s.activity,
      {
        id: sqlId,
        orgId,
        eventId,
        guestId: sql`${change.guestId}`,
        userId: user.id,
        userName: user.name,
        action: "update",
        field: "status",
        oldValue: sql`${change.newStatus}`,
        newValue: sql`${change.oldStatus}`,
        via: UNDO_OF_A_RETURNED_SHEET,
        at: t,
      },
      sql`${restorable} where ${mine}`,
    ),
    db
      .update(guest)
      .set({
        status: sql`${change.oldStatus}`,
        answerVia: sql`${change.oldAnswerVia}`,
        version: sql`${change.versionAfter} + 1`,
        updatedAt: t,
        updatedBy: user.name,
      })
      .from(change)
      .where(and(restoreStatus, mine))
      .returning({ id: guest.id }),
    db.update(guest).set(clearCallMark(t)).from(change).where(and(clearFlag, mine)).returning({ id: guest.id }),
    db.select({ count: count() }).from(change).where(statusChanges),
    eventStatusOf(db, orgId, eventId),
  ]);
  if (!claimed.length) {
    const refused = writeRefusalOf(event);
    return refused ? c.json({ error: refused.error }, refused.status) : c.json({ error: "already_undone" }, 409);
  }
  return c.json({ restored: restored.length, unflagged: unflagged.length, kept: (total?.count ?? 0) - restored.length });
});

answerImports.get("/events/:eventId/answer-imports", allow("guest.import"), async (c) => {
  const { db, orgId, user } = c.var;
  const eventId = c.req.param("eventId");
  if (!(await eventInOrg(db, orgId, eventId))) return c.json({ error: "not_found" }, 404);
  const jobId = c.req.query("jobId");
  if (jobId !== undefined) {
    const job = await findAnswerImport(db, { orgId, eventId, userId: user.id }, jobId);
    return c.json({ report: job ? answerReport(job).report : null });
  }
  const rows = await db
    .select()
    .from(s.answerImport)
    .where(and(eq(s.answerImport.orgId, orgId), eq(s.answerImport.eventId, eventId)))
    .orderBy(desc(s.answerImport.createdAt))
    .limit(20);
  return c.json({
    imports: rows.map((r) => {
      const summary = readAnswerSummary(r.summary);
      return {
        id: r.id,
        fileName: r.fileName,
        createdBy: r.createdByName,
        createdAt: r.createdAt,
        undoneAt: r.undoneAt,
        changed: Number(summary.changed ?? 0),
        flagged: Number(summary.flagged ?? 0),
      };
    }),
  });
});
