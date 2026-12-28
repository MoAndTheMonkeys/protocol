import { Hono } from "hono";
import { allow, type AppEnv } from "../context.ts";
import { cleanSample, cleanTidyRows, SmartError, smartMap, smartTidy } from "../smartImport.ts";
import { writableEvent } from "../eventWrites.ts";

export const smartImport = new Hono<AppEnv>();

const STATUS: Record<SmartError["code"], 400 | 403 | 429 | 502 | 503 | 504> = {
  import_ai_off: 403,
  not_configured: 503,
  rate_limited: 429,
  monthly_cap: 429,
  timeout: 504,
  refused: 502,
  no_answer: 502,
  upstream: 502,
  bad_request: 400,
};

smartImport.post("/events/:eventId/smart-import/map", allow("guest.import"), writableEvent, async (c) => {
  const { db, orgId, user, eventId } = c.var;
  const sample = cleanSample(await c.req.json().catch(() => null));
  if (!sample) return c.json({ error: "bad_request" }, 400);
  try {
    return c.json(await smartMap({ db, env: c.env, orgId, userId: user.id, eventId }, sample));
  } catch (e) {
    if (e instanceof SmartError) return c.json({ error: e.code }, STATUS[e.code]);
    throw e;
  }
});

smartImport.post("/events/:eventId/smart-import/tidy", allow("guest.import"), writableEvent, async (c) => {
  const { db, orgId, user, eventId } = c.var;
  const body = await c.req.json().catch(() => null);
  const rows = cleanTidyRows(body);
  if (!rows) return c.json({ error: "bad_request" }, 400);
  try {
    return c.json(await smartTidy({ db, env: c.env, orgId, userId: user.id, eventId }, rows, body));
  } catch (e) {
    if (e instanceof SmartError) return c.json({ error: e.code }, STATUS[e.code]);
    throw e;
  }
});
