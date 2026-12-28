import { Hono } from "hono";
import { and, asc, eq, isNull } from "drizzle-orm";
import * as s from "@protocol/db";
import { answersOpen, cleanAnswerNote, DEFAULT_BRANDING, isStatus, parseWebhook } from "@protocol/domain";
import { type AppEnv, type DB } from "../context.ts";
import { newId } from "../ids.ts";
import { hit, networkOf } from "../ratelimit.ts";
import { sameSecret, sha256Hex } from "../secrets.ts";
import { exists, insertIf } from "../writes.ts";
import { applyAnswer } from "../invitations/answers.ts";
import { processHook } from "../invitations/replies.ts";
import { guestAnswerTokens } from "../invitations/tokens.ts";
import { keysOf, stopListFor, stopAll } from "../invitations/stopList.ts";
import { jsonBody } from "./routeHelpers.ts";

export const publicRoutes = new Hono<AppEnv>();

const ipOf = (c: { req: { header: (n: string) => string | undefined } }) => networkOf(c.req.header("cf-connecting-ip"));
const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;

const ANSWER_REQUESTS_PER_IP_MINUTE = 60;
const ANSWER_WRITES_PER_TOKEN_MINUTE = 10;
const MAX_WEBHOOK_BYTES = 512_000;

const ipAllowed = (db: DB, c: Parameters<typeof ipOf>[0]) => hit(db, `answer-ip:${ipOf(c)}`, ANSWER_REQUESTS_PER_IP_MINUTE, 60_000);

const answerWriteAllowed = async (db: DB, c: Parameters<typeof ipOf>[0], token: string) =>
  (await ipAllowed(db, c)) && (await hit(db, `answer-token:${await sha256Hex(token)}`, ANSWER_WRITES_PER_TOKEN_MINUTE, 60_000));

async function tokenRow(db: DB, token: string) {
  if (!TOKEN_RE.test(token)) return null;
  const [row] = await db
    .select({ token: s.answerToken, guest: s.guest, event: s.event })
    .from(s.answerToken)
    .innerJoin(s.guest, and(eq(s.guest.id, s.answerToken.guestId), eq(s.guest.orgId, s.answerToken.orgId)))
    .innerJoin(s.event, and(eq(s.event.id, s.answerToken.eventId), eq(s.event.orgId, s.answerToken.orgId)))
    .where(
      and(
        eq(s.answerToken.tokenHash, await sha256Hex(token)),
        isNull(s.answerToken.revokedAt),
        isNull(s.guest.deletedAt),
        isNull(s.event.deletedAt),
      ),
    );
  return row ?? null;
}

async function brandingFor(db: DB, orgId: string) {
  const [row] = await db
    .select({ orgName: s.organization.name, b: s.branding })
    .from(s.organization)
    .leftJoin(s.branding, eq(s.branding.orgId, s.organization.id))
    .where(eq(s.organization.id, orgId));
  const b = row?.b;
  return {
    nameAr: b?.nameAr || row?.orgName || DEFAULT_BRANDING.nameAr,
    nameEn: b?.nameEn ?? null,
    logo: b?.logo ?? null,
    primary: b?.primary ?? DEFAULT_BRANDING.primary,
    secondary: b?.secondary ?? DEFAULT_BRANDING.secondary,
  };
}

const answerOf = (status: string) => (status === "confirmed" ? "attend" : status === "declined" ? "decline" : null);

async function choosableSessions(db: DB, orgId: string, event: { id: string; answerSessions: boolean }) {
  if (!event.answerSessions) return [];
  return db
    .select({ id: s.eventSession.id, name: s.eventSession.name, startsAt: s.eventSession.startsAt })
    .from(s.eventSession)
    .where(and(eq(s.eventSession.eventId, event.id), eq(s.eventSession.orgId, orgId)))
    .orderBy(asc(s.eventSession.sort));
}

publicRoutes.get("/answer/:token", async (c) => {
  const db = c.var.db;
  if (!(await ipAllowed(db, c))) return c.json({ error: "rate_limited" }, 429);
  const row = await tokenRow(db, c.req.param("token"));
  if (!row) return c.json({ error: "not_found" }, 404);
  const { token, guest, event } = row;
  const contact = keysOf(guest);
  const stopped = await stopListFor(db, token.orgId, [contact]);
  const sessions = await choosableSessions(db, token.orgId, event);
  const [own] = guest.sessionId
    ? await db
        .select({ id: s.eventSession.id, name: s.eventSession.name, startsAt: s.eventSession.startsAt })
        .from(s.eventSession)
        .where(and(eq(s.eventSession.id, guest.sessionId), eq(s.eventSession.orgId, token.orgId), eq(s.eventSession.eventId, event.id)))
    : [];
  return c.json({
    organisation: await brandingFor(db, token.orgId),
    event: { name: event.nameAr, nameEn: event.nameEn, date: event.startsOn, venue: event.venue },
    guest: {
      honorific: guest.honorific,
      name: guest.name,
      seats: guest.seats,
      seatsMax: Math.max(1, token.seatsMax),
      answer: isStatus(guest.status) ? answerOf(guest.status) : null,
      session: own ?? null,
    },
    sessions,
    stopped: stopped(contact),
    closed: !answersOpen(event.status),
  });
});

publicRoutes.post("/answer/:token", async (c) => {
  const db = c.var.db;
  const tokenText = c.req.param("token");
  if (!(await answerWriteAllowed(db, c, tokenText))) return c.json({ error: "rate_limited" }, 429);
  const body = await jsonBody(c);
  const answer = body.answer;
  if (answer !== "attend" && answer !== "decline") return c.json({ error: "answer_invalid" }, 400);
  const seats = body.seats === undefined || body.seats === null ? null : Number(body.seats);
  if (body.sessionId !== undefined && body.sessionId !== null && typeof body.sessionId !== "string")
    return c.json({ error: "session_invalid" }, 400);
  const note = answer === "decline" ? cleanAnswerNote(body.note) : null;
  const row = await tokenRow(db, tokenText);
  if (!row) return c.json({ error: "not_found" }, 404);
  if (!answersOpen(row.event.status)) return c.json({ error: "event_closed" }, 409);
  const allowed = (await choosableSessions(db, row.token.orgId, row.event)).map((x) => x.id);
  const r = await applyAnswer(
    db,
    {
      orgId: row.token.orgId,
      guestId: row.guest.id,
      answer,
      seats,
      via: "link",
      tokenId: row.token.id,
      messageId: row.token.messageId,
      session: { id: typeof body.sessionId === "string" ? body.sessionId : null, allowed },
    },
    (when, t) => [
      db
        .update(s.answerToken)
        .set({ usedAt: t })
        .where(and(eq(s.answerToken.id, row.token.id), eq(s.answerToken.orgId, row.token.orgId), when)),
      ...(note
        ? [
            insertIf(
              db,
              s.message,
              {
                id: newId(),
                orgId: row.token.orgId,
                eventId: row.event.id,
                guestId: row.guest.id,
                direction: "in",
                channel: "link",
                kind: "reply",
                state: "received",
                body: note,
                meaning: "decline",
                createdAt: t,
              },
              when,
            ),
          ]
        : []),
    ],
  );
  if (!r.ok)
    return c.json(
      { error: r.error },
      r.error === "seats_out_of_range" || r.error === "session_invalid" ? 400 : r.error === "not_found" ? 404 : 409,
    );
  return c.json({
    ok: true,
    answer: answerOf(r.guest.status),
    seats: r.guest.seats,
    seatsMax: Math.max(1, r.seatsMax),
    sessionId: r.guest.sessionId,
    noted: Boolean(note),
  });
});

publicRoutes.post("/answer/:token/stop", async (c) => {
  const db = c.var.db;
  const tokenText = c.req.param("token");
  if (!(await answerWriteAllowed(db, c, tokenText))) return c.json({ error: "rate_limited" }, 429);
  const row = await tokenRow(db, tokenText);
  if (!row) return c.json({ error: "not_found" }, 404);
  const oneClick = (await c.req.text().catch(() => "")).includes("List-Unsubscribe=One-Click");
  const { orgId, id } = row.token;
  const stopped = await stopAll(
    db,
    orgId,
    keysOf(row.guest),
    oneClick ? "email_link" : "answer_page",
    row.guest,
    oneClick ? "email" : "link",
    exists(s.answerToken, and(eq(s.answerToken.id, id), guestAnswerTokens(orgId, row.guest.id), isNull(s.answerToken.revokedAt))),
  );
  return stopped ? c.json({ ok: true, stopped: true }) : c.json({ error: "not_found" }, 404);
});

publicRoutes.post("/hooks/whatsapp/:orgId/:hookSecret", async (c) => {
  const db = c.var.db;
  const orgId = c.req.param("orgId");
  const [conn] = await db
    .select({ hash: s.channelConnection.hookSecretHash })
    .from(s.channelConnection)
    .where(and(eq(s.channelConnection.orgId, orgId), eq(s.channelConnection.channel, "whatsapp")));
  const given = await sha256Hex(c.req.param("hookSecret"));
  if (!conn?.hash || !sameSecret(given, conn.hash)) return c.json({ error: "not_found" }, 404);
  const text = await c.req.text();
  if (text.length > MAX_WEBHOOK_BYTES) return c.json({ error: "too_large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return c.json({ error: "bad_json" }, 400);
  }
  const done = await processHook(db, orgId, parseWebhook(body));
  return c.json({ ok: true, ...done });
});
