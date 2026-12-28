import { createMiddleware } from "hono/factory";
import type { AppEnv } from "./context.ts";

export const MAX_INFLATED_REQUEST_BYTES = 8_000_000;

const GZIP_BODY_ROUTES = [
  /^\/api\/events\/[^/]+\/import$/,
  /^\/api\/events\/[^/]+\/answer-imports$/,
  /^\/api\/events\/[^/]+\/answer-imports\/preview$/,
];

const encodingOf = (req: Request) => req.headers.get("content-encoding")?.trim().toLowerCase() || "identity";

export const takesGzipBody = (method: string, path: string) => method === "POST" && GZIP_BODY_ROUTES.some((route) => route.test(path));

export const refuseUnexpectedEncoding = createMiddleware<AppEnv>(async (c, next) => {
  const encoding = encodingOf(c.req.raw);
  if (encoding === "identity" || (encoding === "gzip" && takesGzipBody(c.req.method, c.req.path))) return next();
  return c.json({ error: "encoding_not_accepted" }, 415);
});

async function inflated(req: Request): Promise<Uint8Array | { status: 400 | 413; error: string }> {
  if (!req.body) return new Uint8Array();
  const reader = req.body.pipeThrough(new DecompressionStream("gzip")).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_INFLATED_REQUEST_BYTES) {
        await reader.cancel();
        return { status: 413, error: "body_too_large" };
      }
      parts.push(value);
    }
  } catch {
    return { status: 400, error: "bad_encoding" };
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    body.set(p, at);
    at += p.byteLength;
  }
  return body;
}

export const inflateGzipBody = createMiddleware<AppEnv>(async (c, next) => {
  if (encodingOf(c.req.raw) !== "gzip") return next();
  const body = await inflated(c.req.raw);
  if (!(body instanceof Uint8Array)) return c.json({ error: body.error }, body.status);
  const headers = new Headers(c.req.raw.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  c.req.raw = new Request(c.req.raw, { headers, body });
  await next();
});
