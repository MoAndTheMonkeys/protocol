import { Hono, type Context } from "hono";
import { and, eq, isNull, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import { checkPicture, declaredTooLarge, doorOpenFor, pictureKey, type PictureError } from "@protocol/domain";
import { allow, type AppEnv, type DB } from "../context.ts";
import { newId } from "../ids.ts";
import { fileStore, type FileStore } from "../files.ts";
import { cleanPersonPhotos } from "../purge.ts";
import { hit } from "../ratelimit.ts";
import { exists } from "../writes.ts";
import { jsonBody } from "./routeHelpers.ts";

export const photos = new Hono<AppEnv>();

const UPLOADS_PER_WINDOW = 30;
const UPLOAD_WINDOW_MS = 10 * 60_000;

const PICTURE_STATUS: Record<PictureError, 400 | 413 | 415> = { picture_empty: 400, picture_too_large: 413, picture_type: 415 };

export async function readPicture(
  c: Pick<Context<AppEnv>, "req">,
): Promise<{ ok: true; bytes: Uint8Array; type: string; size: number } | { ok: false; error: PictureError; status: 400 | 413 | 415 }> {
  if (declaredTooLarge(c.req.header("content-length"))) return { ok: false, error: "picture_too_large", status: 413 };
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  const res = checkPicture(bytes);
  return res.ok ? { ok: true, bytes, type: res.type, size: res.size } : { ok: false, error: res.error, status: PICTURE_STATUS[res.error] };
}

export function servePicture(file: { body: ReadableStream; type: string; size: number }): Response {
  return new Response(file.body, {
    headers: {
      "content-type": file.type,
      "content-length": String(file.size),
      "content-disposition": "inline",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}

export const uploadAllowed = (db: DB, userId: string) => hit(db, `upload:${userId}`, UPLOADS_PER_WINDOW, UPLOAD_WINDOW_MS);

async function personFor(c: Context<AppEnv>, id: string) {
  const { db, orgId, scope } = c.var;
  const [p] = await db
    .select({ id: s.person.id })
    .from(s.person)
    .where(and(eq(s.person.id, id), eq(s.person.orgId, orgId)));
  if (!p) return null;
  const rows = await db
    .select({ eventId: s.guest.eventId, startsOn: s.event.startsOn })
    .from(s.guest)
    .innerJoin(s.event, and(eq(s.event.id, s.guest.eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt)))
    .where(and(eq(s.guest.orgId, orgId), eq(s.guest.personId, p.id), isNull(s.guest.deletedAt)));
  const now = Date.now();
  const events = rows.filter((e) => doorOpenFor(c.var.role, e.startsOn, now));
  const reach = scope.all ? events.length > 0 : events.some((e) => scope.events.has(e.eventId));
  return reach ? p : null;
}

function storeOr503(c: Context<AppEnv>): FileStore | Response {
  const store = fileStore(c.env);
  return store ?? c.json({ error: "storage_unavailable" }, 503);
}

photos.get("/people/:id/photo", allow("photo.read"), async (c) => {
  const { db, orgId } = c.var;
  const p = await personFor(c, c.req.param("id"));
  if (!p) return c.json({ error: "not_found" }, 404);
  const [meta] = await db
    .select()
    .from(s.personPhoto)
    .where(and(eq(s.personPhoto.personId, p.id), eq(s.personPhoto.orgId, orgId)));
  if (!meta) return c.json({ error: "not_found" }, 404);
  const store = storeOr503(c);
  if (store instanceof Response) return store;
  const file = await store.get(meta.r2Key);
  if (!file) return c.json({ error: "not_found" }, 404);
  return servePicture({ ...file, type: meta.contentType });
});

photos.put("/people/:id/photo", allow("photo.manage"), async (c) => {
  const { db, orgId, user } = c.var;
  const p = await personFor(c, c.req.param("id"));
  if (!p) return c.json({ error: "not_found" }, 404);
  const store = storeOr503(c);
  if (store instanceof Response) return store;
  if (!(await uploadAllowed(db, user.id))) return c.json({ error: "rate_limited" }, 429);
  const pic = await readPicture(c);
  if (!pic.ok) return c.json({ error: pic.error }, pic.status);
  const [old] = await db
    .select({ key: s.personPhoto.r2Key })
    .from(s.personPhoto)
    .where(and(eq(s.personPhoto.personId, p.id), eq(s.personPhoto.orgId, orgId)));
  const key = pictureKey(orgId, "person", p.id, newId());
  await store.put(key, pic.bytes, pic.type);
  const t = Date.now();
  const values = { r2Key: key, contentType: pic.type, size: pic.size, uploadedBy: user.id, uploadedAt: t };
  const [row] = await db
    .insert(s.personPhoto)
    .values({ personId: p.id, orgId, ...values })
    .onConflictDoUpdate({ target: s.personPhoto.personId, set: values, where: eq(s.personPhoto.orgId, orgId) })
    .returning()
    .catch(() => []);
  if (!row) {
    await store.delete(key);
    return c.json({ error: "not_found" }, 404);
  }
  if (old && old.key !== key) await store.delete(old.key);
  return c.json({ photo: { url: `/api/people/${p.id}/photo?v=${t}`, type: pic.type, size: pic.size, uploadedAt: t } });
});

photos.delete("/people/:id/photo", allow("photo.manage"), async (c) => {
  const { db, orgId } = c.var;
  const p = await personFor(c, c.req.param("id"));
  if (!p) return c.json({ error: "not_found" }, 404);
  const store = storeOr503(c);
  if (store instanceof Response) return store;
  const [old] = await db
    .delete(s.personPhoto)
    .where(and(eq(s.personPhoto.personId, p.id), eq(s.personPhoto.orgId, orgId)))
    .returning({ key: s.personPhoto.r2Key });
  if (!old) return c.json({ error: "not_found" }, 404);
  await store.delete(old.key);
  return c.json({ ok: true });
});

photos.delete("/people/:id", allow("people.edit"), async (c) => {
  const { db, orgId } = c.var;
  const body = await jsonBody(c);
  const version = body.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return c.json({ error: "version_required" }, 400);
  const [cur] = await db
    .select({ id: s.person.id, version: s.person.version })
    .from(s.person)
    .where(and(eq(s.person.id, c.req.param("id")), eq(s.person.orgId, orgId)));
  if (!cur) return c.json({ error: "not_found" }, 404);
  if (cur.version !== version) return c.json({ error: "stale", version: cur.version }, 409);
  const liveIn = sql`exists (select 1 from ${s.guest} g join ${s.event} e on e.id = g.event_id and e.org_id = ${orgId} and e.deleted_at is null
    where g.org_id = ${orgId} and g.person_id = ${cur.id} and g.deleted_at is null)`;
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)` })
    .from(s.guest)
    .innerJoin(s.event, and(eq(s.event.id, s.guest.eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt)))
    .where(and(eq(s.guest.orgId, orgId), eq(s.guest.personId, cur.id), isNull(s.guest.deletedAt)));
  if (Number(n) > 0) return c.json({ error: "person_in_events", events: Number(n) }, 409);
  const at = and(eq(s.person.id, cur.id), eq(s.person.orgId, orgId), eq(s.person.version, version))!;
  const guard = sql`${exists(s.person, at)} and not ${liveIn}`;
  const [[photo], , [deleted]] = await db.batch([
    db
      .insert(s.personPhotoCleanup)
      .select(
        db
          .select({ r2Key: s.personPhoto.r2Key })
          .from(s.personPhoto)
          .where(and(eq(s.personPhoto.personId, cur.id), eq(s.personPhoto.orgId, orgId), guard)),
      )
      .onConflictDoNothing()
      .returning(),
    db
      .update(s.guest)
      .set({ personId: null })
      .where(and(eq(s.guest.orgId, orgId), eq(s.guest.personId, cur.id), guard)),
    db
      .delete(s.person)
      .where(and(at, sql`not ${liveIn}`))
      .returning({ id: s.person.id }),
  ]);
  if (!deleted) {
    const [still] = await db
      .select({ id: s.person.id })
      .from(s.person)
      .where(and(eq(s.person.id, cur.id), eq(s.person.orgId, orgId)));
    if (still) return c.json({ error: "stale" }, 409);
  }
  if (photo) {
    try {
      await cleanPersonPhotos(db, fileStore(c.env), photo.r2Key);
    } catch (error) {
      console.error("person_photo_cleanup", error instanceof Error ? error.name : "Error");
    }
  }
  return c.json({ ok: true });
});
