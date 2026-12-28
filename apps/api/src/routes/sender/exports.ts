import { Hono } from "hono";
import { and, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import {
  answersOpen,
  AUTO_RULES,
  HANDED_OFF,
  isSenderLang,
  OUTSIDE_CHANNEL,
  PREPARED,
  senderAudience,
  senderRow,
  waNumber,
} from "@protocol/domain";
import { allow, type AppEnv, type DB } from "../../context.ts";
import { newId } from "../../ids.ts";
import { chunks } from "../../invitations/plan.ts";
import { exportHandoffsOf } from "../../invitations/sends.ts";
import { eventInOrg } from "../../library.ts";
import { brandOfOrg } from "../../mail.ts";
import { tooFast } from "../../ratelimit.ts";
import { randomToken, sha256Hex } from "../../secrets.ts";
import { batchOf, exists, insertIf, lineBy } from "../../writes.ts";
import { answerTokenValues, ANSWER_TOKENS_PER_INSERT } from "../../invitations/tokens.ts";
import { jsonBody, omit } from "../routeHelpers.ts";
import { batchOnWritableEvent, requireWritable, landOnEvent } from "../../eventWrites.ts";
import { keysOf, stopListFor } from "../../invitations/stopList.ts";
import { MAX_SHEET_ROWS } from "./answerPlan.ts";

export const exports = new Hono<AppEnv>();

const GUESTS_PER_EXPORT_BATCH = 60;
const MESSAGES_PER_INSERT = 5;

exports.post("/events/:eventId/sender-export", allow("invite.send"), allow("guest.exportPhones"), async (c) => {
  const { db, orgId, user } = c.var;
  if (await tooFast(db, `sender-export:${user.id}`, 10)) return c.json({ error: "rate_limited" }, 429);
  const body = await jsonBody(c);
  const ids = Array.isArray(body.guestIds)
    ? [...new Set(body.guestIds.filter((x): x is string => typeof x === "string" && x.length <= 80))]
    : null;
  if (!ids || !ids.length || ids.length > MAX_SHEET_ROWS) return c.json({ error: "guests_invalid", max: MAX_SHEET_ROWS }, 400);
  const links = body.links !== false;
  const lang = isSenderLang(body.lang) ? body.lang : "ar";
  const eventId = c.req.param("eventId");
  const ev = await eventInOrg(db, orgId, eventId);
  if (!ev) return c.json({ error: "not_found" }, 404);
  if (!answersOpen(ev.status)) return c.json({ error: "event_closed" }, 409);

  const guests: (typeof s.guest.$inferSelect)[] = [];
  for (const part of chunks(ids)) {
    guests.push(
      ...(await db
        .select()
        .from(s.guest)
        .where(and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), isNull(s.guest.deletedAt), inArray(s.guest.id, part)))),
    );
  }
  const order = new Map(ids.map((id, i) => [id, i]));
  guests.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  const keys = guests.map((g) => ({ id: g.id, ...keysOf(g) }));
  const onStopList = await stopListFor(db, orgId, keys);
  const stopped = new Set(keys.filter(onStopList).map((k) => k.id));
  const aud = senderAudience(guests, stopped);
  if (!aud.rows.length) return c.json({ error: "nobody_to_export", skipped: countSkips(aud.skipped, ids.length - guests.length) }, 400);

  const [types, sessions, brand] = await Promise.all([
    db
      .select({ id: s.guestType.id, name: s.guestType.name, nameEn: s.guestType.nameEn })
      .from(s.guestType)
      .where(and(eq(s.guestType.eventId, eventId), eq(s.guestType.orgId, orgId))),
    db
      .select({ id: s.eventSession.id, name: s.eventSession.name })
      .from(s.eventSession)
      .where(and(eq(s.eventSession.eventId, eventId), eq(s.eventSession.orgId, orgId))),
    brandOfOrg(db, orgId),
  ]);
  const typeName = new Map(types.map((x) => [x.id, lang === "en" ? x.nameEn || x.name : x.name]));
  const sessionName = new Map(sessions.map((x) => [x.id, x.name]));
  const base = c.env.BETTER_AUTH_URL.replace(/\/$/, "");
  const t = Date.now();
  const exportId = newId();
  const skipped = countSkips(aud.skipped, ids.length - guests.length);

  const header: BatchItem<"sqlite">[] = [
    db.insert(s.sendBatch).values({
      id: exportId,
      orgId,
      eventId,
      channel: OUTSIDE_CHANNEL,
      kind: "invitation",
      state: "done",
      queued: aud.rows.length,
      skipped: aud.skipped.length + skipped.notFound,
      createdBy: user.name,
      createdById: user.id,
      createdAt: t,
      doneAt: t,
    }),
    db.insert(s.activity).values(
      lineBy(c.var, {
        eventId,
        action: "export",
        field: links ? "sender_with_links" : "sender_without_links",
        newValue: String(aud.rows.length),
        at: t,
      }),
    ),
  ];
  const rows = [];
  const parts = chunks(aud.rows, GUESTS_PER_EXPORT_BATCH);
  for (const [i, part] of parts.entries()) {
    const msgs: (typeof s.message.$inferInsert)[] = [];
    const tokens: ReturnType<typeof answerTokenValues>[] = [];
    for (const g of part) {
      const messageId = newId();
      msgs.push({
        id: messageId,
        orgId,
        eventId,
        guestId: g.id,
        direction: "out",
        channel: OUTSIDE_CHANNEL,
        kind: "invitation",
        provider: OUTSIDE_CHANNEL,
        ref: randomToken(18),
        dedupeKey: `outside:${exportId}:${g.id}`,
        toKey: waNumber(g.phone),
        state: PREPARED,
        attempts: 0,
        createdBy: user.name,
        batchId: exportId,
        createdAt: t,
      });
      let link: string | null = null;
      if (links) {
        const token = randomToken(24);
        tokens.push(
          answerTokenValues({ id: newId(), orgId, eventId, guestId: g.id, messageId, tokenHash: await sha256Hex(token), createdAt: t }),
        );
        link = `${base}/a/${token}`;
      }
      const row = senderRow(g, {
        orgName: brand.name,
        event: { nameAr: ev.nameAr, nameEn: ev.nameEn, startsOn: ev.startsOn, venue: ev.venue },
        typeName: (id) => typeName.get(id),
        sessionName: (id) => sessionName.get(id),
        link,
        lang,
      });
      rows.push(omit(row, "guestId"));
    }
    const automaticInvitationsStillQueued = and(
      eq(s.message.eventId, eventId),
      sql`${s.message.guestId} in (select value from json_each(${JSON.stringify(part.map((g) => g.id))}))`,
      sql`+${s.message.orgId} = ${orgId}`,
      sql`+${s.message.direction} = 'out'`,
      eq(s.message.kind, "invitation"),
      inArray(s.message.autoRule, [...AUTO_RULES]),
      eq(s.message.state, "queued"),
    )!;
    const written = await batchOnWritableEvent(db, orgId, eventId, [
      db
        .update(s.answerToken)
        .set({ revokedAt: t })
        .where(and(linksOf(orgId, automaticInvitationsStillQueued), isNull(s.answerToken.revokedAt))),
      db.delete(s.message).where(automaticInvitationsStillQueued),
      ...chunks(msgs, MESSAGES_PER_INSERT).map((m) => db.insert(s.message).values(m)),
      ...chunks(tokens, ANSWER_TOKENS_PER_INSERT).map((x) => db.insert(s.answerToken).values(x)),
      ...(i === parts.length - 1 ? header : []),
    ]);
    if (!written.ok) {
      if (i > 0) await takeBackExport(db, { orgId, eventId, exportId });
      return c.json({ error: written.error }, written.status);
    }
  }
  return c.json({ exportId, links, lang, rows, skipped }, 201);
});

type ExportScope = { orgId: string; eventId: string; exportId: string };

const invitationsOf = ({ orgId, eventId, exportId }: ExportScope) =>
  and(
    eq(s.message.eventId, eventId),
    sql`+${s.message.orgId} = ${orgId}`,
    eq(s.message.batchId, exportId),
    eq(s.message.channel, OUTSIDE_CHANNEL),
  )!;

const linksOf = (orgId: string, invitations: SQL) =>
  and(
    eq(s.answerToken.orgId, orgId),
    inArray(s.answerToken.messageId, sql`(select ${s.message.id} from ${s.message} where ${invitations})`),
  )!;

const exportRecord = ({ orgId, eventId, exportId }: ExportScope) =>
  and(
    eq(s.sendBatch.id, exportId),
    eq(s.sendBatch.orgId, orgId),
    eq(s.sendBatch.eventId, eventId),
    eq(s.sendBatch.channel, OUTSIDE_CHANNEL),
  )!;

const stillHoldsPreparedInvitations = (sc: ExportScope, prepared: SQL) =>
  and(
    exists(s.sendBatch, and(exportRecord(sc), eq(s.sendBatch.state, "done"), isNull(s.sendBatch.handedOffAt))),
    exists(s.message, prepared),
  )!;

const countOf = (invitations: SQL) => sql`cast((select count(*) from ${s.message} where ${invitations}) as text)`;

async function handoffOf(db: DB, sc: ExportScope) {
  const [record] = await db
    .select({
      id: s.sendBatch.id,
      state: s.sendBatch.state,
      handedOffAt: s.sendBatch.handedOffAt,
      handedOffBy: s.sendBatch.handedOffBy,
    })
    .from(s.sendBatch)
    .where(exportRecord(sc));
  return record ? (await exportHandoffsOf(db, sc.orgId, sc.eventId, [record])).get(record.id)! : null;
}

function exportStep(sc: ExportScope, user: { id: string; name: string }, action: "sender_handoff" | "sender_cancel", prepared: SQL) {
  const id = newId();
  const t = Date.now();
  return {
    t,
    mine: exists(s.activity, eq(s.activity.id, id)),
    line: {
      id,
      orgId: sc.orgId,
      eventId: sc.eventId,
      userId: user.id,
      userName: user.name,
      action,
      newValue: countOf(prepared),
      at: t,
    },
  };
}

exports.post("/events/:eventId/sender-exports/:id/handoff", allow("invite.send"), allow("guest.exportPhones"), async (c) => {
  const { db, orgId, user } = c.var;
  const sc: ExportScope = { orgId, eventId: c.req.param("eventId"), exportId: c.req.param("id") };
  await requireWritable(db, orgId, sc.eventId);
  const prepared = and(invitationsOf(sc), eq(s.message.state, PREPARED))!;
  const step = exportStep(sc, user, "sender_handoff", prepared);
  await landOnEvent(db, orgId, sc.eventId, [
    insertIf(db, s.activity, step.line, stillHoldsPreparedInvitations(sc, prepared)),
    db
      .update(s.sendBatch)
      .set({ handedOffAt: step.t, handedOffBy: user.name })
      .where(and(exportRecord(sc), step.mine)),
    db.update(s.message).set({ state: HANDED_OFF, sentAt: step.t }).where(and(prepared, step.mine)),
  ]);
  const handoff = await handoffOf(db, sc);
  if (!handoff) return c.json({ error: "not_found" }, 404);
  if (handoff.state === "cancelled") return c.json({ error: "export_cancelled" }, 409);
  return c.json({ handoff });
});

exports.post("/events/:eventId/sender-exports/:id/cancel", allow("invite.send"), allow("guest.exportPhones"), async (c) => {
  const { db, orgId, user } = c.var;
  const sc: ExportScope = { orgId, eventId: c.req.param("eventId"), exportId: c.req.param("id") };
  await requireWritable(db, orgId, sc.eventId);
  const prepared = and(invitationsOf(sc), eq(s.message.state, PREPARED))!;
  const proven = and(invitationsOf(sc), ne(s.message.state, PREPARED))!;
  const step = exportStep(sc, user, "sender_cancel", prepared);
  const written = await landOnEvent(db, orgId, sc.eventId, [
    insertIf(db, s.activity, { ...step.line, field: countOf(proven) }, stillHoldsPreparedInvitations(sc, prepared)),
    db
      .update(s.answerToken)
      .set({ revokedAt: step.t })
      .where(and(linksOf(orgId, prepared), isNull(s.answerToken.revokedAt), step.mine)),
    db.delete(s.message).where(and(prepared, step.mine)).returning({ id: s.message.id }),
    db
      .update(s.sendBatch)
      .set({ state: "cancelled", doneAt: step.t })
      .where(and(exportRecord(sc), step.mine)),
  ]);
  const [, , removed] = written as [unknown, unknown, { id: string }[]];
  const handoff = await handoffOf(db, sc);
  if (!handoff) return c.json({ error: "not_found" }, 404);
  if (handoff.state !== "cancelled") return c.json({ error: "export_handed_off" }, 409);
  return c.json({ handoff, removed: removed.length, kept: handoff.proven });
});

async function takeBackExport(db: DB, sc: ExportScope) {
  const ofThisExport = invitationsOf(sc);
  await batchOf(db, [db.delete(s.answerToken).where(linksOf(sc.orgId, ofThisExport)), db.delete(s.message).where(ofThisExport)]);
}

function countSkips(list: { reason: string }[], notFound: number) {
  return {
    noPhone: list.filter((x) => x.reason === "no_phone").length,
    stopped: list.filter((x) => x.reason === "do_not_message").length,
    notFound,
  };
}
