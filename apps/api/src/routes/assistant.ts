import { Hono } from "hono";
import { and, eq, isNull } from "drizzle-orm";
import * as s from "@protocol/db";
import { microsToUsd, nameKey } from "@protocol/domain";
import { AiError, findGuests, monthBudget } from "../ai.ts";
import { allow, inReach, type AppEnv } from "../context.ts";
import { requireWritable } from "../eventWrites.ts";
import { jsonBody } from "./routeHelpers.ts";

export const assistant = new Hono<AppEnv>();

assistant.post("/find", allow("assistant.use"), async (c) => {
  const body = await jsonBody(c);
  const request = String(body.request ?? "").trim();
  if (request.length < 4) return c.json({ error: "request_required" }, 400);
  const eventId = body.eventId ? String(body.eventId) : null;
  if (eventId) {
    if (!inReach(c.var, eventId)) return c.json({ error: "not_found" }, 404);
    await requireWritable(c.var.db, c.var.orgId, eventId);
  }
  try {
    const r = await findGuests({
      db: c.var.db,
      apiKey: c.env.ANTHROPIC_API_KEY,
      orgId: c.var.orgId,
      userId: c.var.user.id,
      eventId,
      request,
    });
    return c.json(r);
  } catch (e) {
    if (e instanceof AiError) {
      const status =
        e.code === "daily_cap" || e.code === "monthly_cap"
          ? 429
          : e.code === "assistant_off"
            ? 403
            : e.code === "assistant_not_configured"
              ? 503
              : 502;
      return c.json({ error: e.code }, status);
    }
    throw e;
  }
});

assistant.get("/usage", allow("assistant.usage"), async (c) => {
  const [b] = await c.var.db.select({ on: s.branding.assistantEnabled }).from(s.branding).where(eq(s.branding.orgId, c.var.orgId));
  const m = await monthBudget(c.var.db, c.var.orgId);
  return c.json({
    enabled: Boolean(b?.on),
    configured: Boolean(c.env.ANTHROPIC_API_KEY),
    spentUsd: microsToUsd(m.spentMicros),
    capUsd: microsToUsd(m.capMicros),
    requests: m.requests,
    monthStart: m.from,
  });
});

assistant.post("/:id/accepted", allow("assistant.use"), async (c) => {
  const { db, orgId } = c.var;
  const body = await jsonBody(c);
  const names = Array.isArray(body.names) ? body.names.map(String).slice(0, 50) : [];
  const [req] = await db
    .select({ proposals: s.assistantRequest.proposals, accepted: s.assistantRequest.accepted, eventId: s.assistantRequest.eventId })
    .from(s.assistantRequest)
    .where(and(eq(s.assistantRequest.id, c.req.param("id")), eq(s.assistantRequest.orgId, orgId)));
  if (!req || (req.eventId && !inReach(c.var, req.eventId))) return c.json({ error: "not_found" }, 404);
  if (req.eventId) {
    await requireWritable(db, orgId, req.eventId);
  }
  let proposed = new Set<string>();
  try {
    const parsed = JSON.parse(req.proposals ?? "{}") as { proposals?: { name?: unknown }[] };
    proposed = new Set((parsed.proposals ?? []).map((p) => nameKey(String(p?.name ?? ""))));
  } catch {}
  const live = req.eventId
    ? await db
        .select({ name: s.guest.name })
        .from(s.guest)
        .where(and(eq(s.guest.eventId, req.eventId), eq(s.guest.orgId, orgId), isNull(s.guest.deletedAt)))
    : [];
  const onList = new Set(live.map((g) => nameKey(g.name)));
  let before: string[] = [];
  try {
    before = (JSON.parse(req.accepted ?? "[]") as unknown[]).map(String);
  } catch {}
  const fresh = names.filter((n) => proposed.has(nameKey(n)) && onList.has(nameKey(n)));
  const accepted = [...new Set([...before, ...fresh])];
  await db
    .update(s.assistantRequest)
    .set({ accepted: JSON.stringify(accepted) })
    .where(and(eq(s.assistantRequest.id, c.req.param("id")), eq(s.assistantRequest.orgId, orgId)));
  return c.json({ ok: true, accepted: accepted.length });
});
