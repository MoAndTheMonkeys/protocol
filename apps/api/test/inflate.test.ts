import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { inflateGzipBody, MAX_INFLATED_REQUEST_BYTES, refuseUnexpectedEncoding, takesGzipBody } from "../src/inflate.ts";
import type { AppEnv } from "../src/context.ts";
import { addGuests, answers, answersSetup, phone } from "./answersFixture.ts";

const gzip = async (bytes: Uint8Array | string) =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());

const SECRET = { BETTER_AUTH_SECRET: "local-answers-test-binding" };
const gzipped = (body: Uint8Array, method = "POST") => ({
  method,
  headers: { "content-type": "application/json", "content-encoding": "gzip", "content-length": String(body.byteLength) },
  body,
});

function shell() {
  const app = new Hono<AppEnv>();
  app.use("/api/*", refuseUnexpectedEncoding);
  app.post("/api/events/:eventId/import", inflateGzipBody, async (c) =>
    c.json({ got: await c.req.json(), encoding: c.req.header("content-encoding") ?? null }),
  );
  app.all("/api/*", async (c) => c.json({ reached: c.req.path }));
  return app;
}

describe("gzipped request bodies", () => {
  it("are accepted on the guest import and the answers preview and save, and nowhere else", () => {
    expect(takesGzipBody("POST", "/api/events/e1/import")).toBe(true);
    expect(takesGzipBody("POST", "/api/events/e1/answer-imports")).toBe(true);
    expect(takesGzipBody("POST", "/api/events/e1/answer-imports/preview")).toBe(true);
    expect(takesGzipBody("PATCH", "/api/guests/g1")).toBe(false);
    expect(takesGzipBody("POST", "/api/events/e1/guests")).toBe(false);
    expect(takesGzipBody("POST", "/api/events/e1/answer-imports/j1/undo")).toBe(false);
    expect(takesGzipBody("PUT", "/api/events/e1/import")).toBe(false);
  });

  it("reach the import inflated, without their encoding", async () => {
    const json = JSON.stringify({ rows: Array.from({ length: 3000 }, (_, k) => ({ name: `ضيف تجريبي ${k}` })) });
    const res = await shell().request("/api/events/e1/import", gzipped(await gzip(json)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ got: JSON.parse(json), encoding: null });
  });

  it("answer 415 on any other route, before it runs", async () => {
    for (const [path, method] of [
      ["/api/guests/g1", "PATCH"],
      ["/api/events/e1/guests", "POST"],
      ["/api/auth/sign-in/email", "POST"],
    ] as const) {
      const res = await shell().request(path, gzipped(await gzip("{}"), method));
      expect(res.status, `${method} ${path}`).toBe(415);
      expect(await res.json()).toEqual({ error: "encoding_not_accepted" });
    }
    const br = await shell().request("/api/events/e1/import", { method: "POST", headers: { "content-encoding": "br" }, body: "x" });
    expect(br.status).toBe(415);
  });

  it("refuse a body that is not gzip, or that inflates past the cap", async () => {
    const bad = await shell().request("/api/events/e1/import", gzipped(new TextEncoder().encode("not gzip at all")));
    expect(bad.status).toBe(400);
    const bomb = await shell().request("/api/events/e1/import", gzipped(await gzip(new Uint8Array(MAX_INFLATED_REQUEST_BYTES + 1))));
    expect(bomb.status).toBe(413);
  });

  it("save a sender's answers through the real routes as plain JSON does", async () => {
    const { raw, app } = answersSetup();
    addGuests(raw, 300);
    const rows = Array.from({ length: 300 }, (_, i) => ({ Phone: phone(i + 1), Response: "Confirmed" }));
    const mapping = { Phone: "phone", Response: "answer" };
    const send = async (path: string, body: unknown) => {
      const res = await app.request(path, gzipped(await gzip(JSON.stringify(body))), SECRET);
      return { status: res.status, data: (await res.json()) as Record<string, unknown> };
    };
    const preview = await send(`${answers}/preview`, { rows, mapping });
    expect(preview.status).toBe(200);
    const saved = await send(answers, { rows, mapping, ticked: [], previewToken: preview.data.previewToken, jobId: crypto.randomUUID() });
    expect(saved).toMatchObject({ status: 201, data: { changed: 300 } });
  });
});
