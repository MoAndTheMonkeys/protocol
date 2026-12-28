import { Hono } from "hono";
import { and, eq, inArray, isNull, like } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  answersOpen,
  cleanCardDesign,
  DEFAULT_CARD_DESIGN,
  guestStartTime,
  initialCardLayout,
  pictureKey,
  readCardLayout,
  type CardFont,
  CARD_FONTS,
} from "@protocol/domain";
import { allow, type AppEnv, type DB } from "../context.ts";
import { newId } from "../ids.ts";
import { batchOnWritableEvent, writableEvent, landOnEvent } from "../eventWrites.ts";
import { derivedToken, sha256Hex } from "../secrets.ts";
import { hit } from "../ratelimit.ts";
import { fileStore } from "../files.ts";
import { eventInOrg } from "../library.ts";
import { readPicture, servePicture, uploadAllowed } from "./photos.ts";
import { chunks } from "../invitations/plan.ts";
import { answerTokenValues, ANSWER_TOKENS_PER_INSERT } from "../invitations/tokens.ts";
import { jsonBody, versionIn } from "./routeHelpers.ts";

export const cards = new Hono<AppEnv>();

type CardRow = typeof s.cardDesign.$inferSelect;

async function cardOf(db: DB, orgId: string, eventId: string): Promise<CardRow | null> {
  const [row] = await db
    .select()
    .from(s.cardDesign)
    .where(and(eq(s.cardDesign.eventId, eventId), eq(s.cardDesign.orgId, orgId)));
  return row ?? null;
}

async function liveEvent(db: DB, orgId: string, eventId: string) {
  const [ev] = await db
    .select({ id: s.event.id, deletedAt: s.event.deletedAt })
    .from(s.event)
    .where(and(eq(s.event.id, eventId), eq(s.event.orgId, orgId)));
  return ev && ev.deletedAt === null ? ev : null;
}

const view = (row: CardRow | null, eventId: string) => ({
  font: (row && (CARD_FONTS as readonly string[]).includes(row.font) ? row.font : DEFAULT_CARD_DESIGN.font) as CardFont,
  layout: row ? readCardLayout(row.layout) : DEFAULT_CARD_DESIGN.layout,
  background: row?.backgroundKey
    ? { url: `/api/events/${eventId}/card/background?v=${row.backgroundAt}`, type: row.backgroundType, size: row.backgroundSize }
    : null,
  version: row?.version ?? 0,
});

async function defaultView(db: DB, ev: NonNullable<Awaited<ReturnType<typeof eventInOrg>>>) {
  const sessions = await db
    .select({ id: s.eventSession.id, startsAt: s.eventSession.startsAt })
    .from(s.eventSession)
    .where(and(eq(s.eventSession.orgId, ev.orgId), eq(s.eventSession.eventId, ev.id)));
  return { ...view(null, ev.id), layout: initialCardLayout({ ...ev, time: guestStartTime(sessions, null) }) };
}

cards.get("/events/:eventId/card", allow("card.read"), async (c) => {
  const { db, orgId } = c.var;
  const eventId = c.req.param("eventId");
  const ev = await eventInOrg(db, orgId, eventId);
  if (!ev) return c.json({ error: "not_found" }, 404);
  const row = await cardOf(db, orgId, eventId);
  return c.json({ card: row ? view(row, eventId) : await defaultView(db, ev) });
});

cards.put("/events/:eventId/card", allow("card.manage"), writableEvent, async (c) => {
  const { db, orgId, user, eventId, land } = c.var;
  const body = await jsonBody(c);
  const version = versionIn(body.version, 0);
  if (version === null) return c.json({ error: "version_required" }, 400);
  const res = cleanCardDesign({ font: body.font, layout: body.layout });
  if (!res.ok) return c.json({ error: res.error, field: res.field }, 400);
  const cur = await cardOf(db, orgId, eventId);
  if ((cur?.version ?? 0) !== version) return c.json({ error: "stale", current: view(cur, eventId) }, 409);
  if (res.design.layout.background === "upload" && !cur?.backgroundKey) return c.json({ error: "background_missing" }, 400);
  const t = Date.now();
  const values = { font: res.design.font, layout: JSON.stringify(res.design.layout), updatedAt: t, updatedBy: user.name };
  const [[row]] = (await land([
    cur
      ? db
          .update(s.cardDesign)
          .set({ ...values, version: version + 1 })
          .where(and(eq(s.cardDesign.eventId, eventId), eq(s.cardDesign.orgId, orgId), eq(s.cardDesign.version, version)))
          .returning()
      : db
          .insert(s.cardDesign)
          .values({ eventId, orgId, ...values, version: 1 })
          .onConflictDoNothing()
          .returning(),
  ])) as [CardRow[]];
  if (!row) return c.json({ error: "stale", current: view(await cardOf(db, orgId, eventId), eventId) }, 409);
  return c.json({ card: view(row, eventId) });
});

cards.get("/events/:eventId/card/background", allow("card.read"), async (c) => {
  const { db, orgId } = c.var;
  const eventId = c.req.param("eventId");
  if (!(await liveEvent(db, orgId, eventId))) return c.json({ error: "not_found" }, 404);
  const row = await cardOf(db, orgId, eventId);
  if (!row?.backgroundKey) return c.json({ error: "not_found" }, 404);
  const store = fileStore(c.env);
  if (!store) return c.json({ error: "storage_unavailable" }, 503);
  const file = await store.get(row.backgroundKey);
  if (!file) return c.json({ error: "not_found" }, 404);
  return servePicture({ ...file, type: row.backgroundType ?? file.type });
});

cards.put("/events/:eventId/card/background", allow("card.manage"), writableEvent, async (c) => {
  const { db, orgId, user, eventId } = c.var;
  const store = fileStore(c.env);
  if (!store) return c.json({ error: "storage_unavailable" }, 503);
  if (!(await uploadAllowed(db, user.id))) return c.json({ error: "rate_limited" }, 429);
  const pic = await readPicture(c);
  if (!pic.ok) return c.json({ error: pic.error }, pic.status);
  const cur = await cardOf(db, orgId, eventId);
  const ev = cur ? null : await eventInOrg(db, orgId, eventId);
  if (!cur && !ev) return c.json({ error: "not_found" }, 404);
  const layout = ev ? (await defaultView(db, ev)).layout : DEFAULT_CARD_DESIGN.layout;
  const key = pictureKey(orgId, "card", eventId, newId());
  await store.put(key, pic.bytes, pic.type);
  const t = Date.now();
  const bg = {
    backgroundKey: key,
    backgroundType: pic.type,
    backgroundSize: pic.size,
    backgroundAt: t,
    updatedAt: t,
    updatedBy: user.name,
  };
  const saved = await batchOnWritableEvent(db, orgId, eventId, [
    db
      .insert(s.cardDesign)
      .values({ eventId, orgId, font: DEFAULT_CARD_DESIGN.font, layout: JSON.stringify(layout), version: 1, ...bg })
      .onConflictDoUpdate({ target: s.cardDesign.eventId, set: bg, where: eq(s.cardDesign.orgId, orgId) })
      .returning(),
  ]).catch(() => null);
  const [row] = saved?.ok ? (saved.results[0] as CardRow[]) : [];
  if (!row) {
    await store.delete(key);
    return saved && !saved.ok ? c.json({ error: saved.error }, saved.status) : c.json({ error: "not_found" }, 404);
  }
  if (cur?.backgroundKey && cur.backgroundKey !== key) await store.delete(cur.backgroundKey);
  return c.json({ card: view(row, eventId) });
});

cards.delete("/events/:eventId/card/background", allow("card.manage"), writableEvent, async (c) => {
  const { db, orgId, user, eventId, land } = c.var;
  const store = fileStore(c.env);
  if (!store) return c.json({ error: "storage_unavailable" }, 503);
  const cur = await cardOf(db, orgId, eventId);
  if (!cur?.backgroundKey) return c.json({ error: "not_found" }, 404);
  const layout = readCardLayout(cur.layout);
  const back =
    layout.background === "upload" ? { layout: JSON.stringify({ ...layout, background: "brand" }), version: cur.version + 1 } : {};
  const [[row]] = (await land([
    db
      .update(s.cardDesign)
      .set({
        backgroundKey: null,
        backgroundType: null,
        backgroundSize: null,
        backgroundAt: null,
        ...back,
        updatedAt: Date.now(),
        updatedBy: user.name,
      })
      .where(and(eq(s.cardDesign.eventId, eventId), eq(s.cardDesign.orgId, orgId)))
      .returning(),
  ])) as [CardRow[]];
  await store.delete(cur.backgroundKey);
  return c.json({ card: view(row ?? null, eventId) });
});

const CARD_LINKS_MAX = 300;
const CARD_LINK_PREFIX = "card_";

const cardToken = (secret: string, id: string) => derivedToken(secret, `protocol-card-link:${id}`);

cards.post("/events/:eventId/card/links", allow("invite.send"), async (c) => {
  const { db, orgId, user } = c.var;
  const eventId = c.req.param("eventId");
  if (!(await hit(db, `card-links:${user.id}`, 20, 60_000))) return c.json({ error: "rate_limited" }, 429);
  const body = await jsonBody(c);
  const ids = Array.isArray(body.guestIds)
    ? [...new Set(body.guestIds.filter((x): x is string => typeof x === "string" && x.length <= 80))]
    : null;
  if (!ids || !ids.length || ids.length > CARD_LINKS_MAX) return c.json({ error: "guests_invalid", max: CARD_LINKS_MAX }, 400);
  const [ev] = await db
    .select({ id: s.event.id, status: s.event.status })
    .from(s.event)
    .where(and(eq(s.event.id, eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt)));
  if (!ev) return c.json({ error: "not_found" }, 404);
  if (!answersOpen(ev.status)) return c.json({ error: "event_closed" }, 409);
  const secret = c.env.BETTER_AUTH_SECRET;
  const base = c.env.BETTER_AUTH_URL.replace(/\/$/, "");
  const links: Record<string, string> = {};
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const [guests, live] = await Promise.all([
      db
        .select({ id: s.guest.id })
        .from(s.guest)
        .where(and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), isNull(s.guest.deletedAt), inArray(s.guest.id, part))),
      db
        .select({ id: s.answerToken.id, guestId: s.answerToken.guestId, hash: s.answerToken.tokenHash })
        .from(s.answerToken)
        .where(
          and(
            eq(s.answerToken.orgId, orgId),
            eq(s.answerToken.eventId, eventId),
            inArray(s.answerToken.guestId, part),
            isNull(s.answerToken.revokedAt),
            like(s.answerToken.id, `${CARD_LINK_PREFIX}%`),
          ),
        ),
    ]);
    const t = Date.now();
    const inserts: ReturnType<typeof answerTokenValues>[] = [];
    for (const g of guests) {
      let token: string | null = null;
      for (const row of live.filter((r) => r.guestId === g.id)) {
        const again = await cardToken(secret, row.id);
        if ((await sha256Hex(again)) === row.hash) {
          token = again;
          break;
        }
      }
      if (!token) {
        const id = `${CARD_LINK_PREFIX}${newId()}`;
        token = await cardToken(secret, id);
        inserts.push(
          answerTokenValues({ id, orgId, eventId, guestId: g.id, messageId: null, tokenHash: await sha256Hex(token), createdAt: t }),
        );
      }
      links[g.id] = `${base}/a/${token}`;
    }
    const writes = chunks(inserts, ANSWER_TOKENS_PER_INSERT).map((part) => db.insert(s.answerToken).values(part));
    if (writes.length) {
      await landOnEvent(db, orgId, eventId, writes);
    }
  }
  return c.json({ links, missing: ids.filter((id) => !links[id]) });
});
