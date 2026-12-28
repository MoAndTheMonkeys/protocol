import { Hono } from "hono";
import type { AppEnv } from "../context.ts";
import { platformConfig } from "../channels/platform.ts";
import { metaChallenge, verifyMetaSignature } from "../channels/meta.ts";
import { sameSecret } from "../secrets.ts";
import { processPlatformHook } from "../invitations/platform.ts";

export const platformHookRoutes = new Hono<AppEnv>();

const META_MAX_PAYLOAD_BYTES = 3_000_000;

function tokenOk(c: { env: AppEnv["Bindings"]; req: { param: (k: string) => string } }): boolean {
  const cfg = platformConfig(c.env);
  const want = c.env.WHATSAPP_PLATFORM_VERIFY_TOKEN?.trim();
  return cfg.ok && Boolean(want) && sameSecret(c.req.param("token"), want!);
}

platformHookRoutes.get("/hooks/whatsapp/platform/:token", (c) => {
  if (!tokenOk(c)) return c.json({ error: "not_found" }, 404);
  const challenge = metaChallenge(
    { mode: c.req.query("hub.mode"), token: c.req.query("hub.verify_token"), challenge: c.req.query("hub.challenge") },
    c.env.WHATSAPP_PLATFORM_VERIFY_TOKEN?.trim(),
  );
  return challenge ? c.text(challenge, 200) : c.text("forbidden", 403);
});

platformHookRoutes.post("/hooks/whatsapp/platform/:token", async (c) => {
  if (!tokenOk(c)) return c.json({ error: "not_found" }, 404);
  const cfg = platformConfig(c.env);
  const raw = await c.req.text();
  if (raw.length > META_MAX_PAYLOAD_BYTES) return c.json({ error: "too_large" }, 413);
  if (cfg.ok && cfg.provider !== "360dialog") {
    const secret = c.env.WHATSAPP_PLATFORM_APP_SECRET?.trim() ?? "";
    if ((cfg.provider === "meta" || secret) && !(await verifyMetaSignature(secret, raw, c.req.header("x-hub-signature-256")))) {
      console.error("platform_hook", "bad_signature");
      return c.json({ error: "bad_signature" }, 403);
    }
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return c.json({ error: "bad_json" }, 400);
  }
  const done = await processPlatformHook(c.var.db, body);
  return c.json({ ok: true, ...done });
});
