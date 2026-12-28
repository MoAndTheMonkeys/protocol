import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(function libApiKeepsTheEarlyReadsOnWindow() {
  (globalThis as { window?: unknown }).window ??= globalThis;
});
const { api, GZIP_JSON_FROM_BYTES } = await import("../src/lib/api.ts");

const rows = (n: number) =>
  Array.from({ length: n }, (_, k) => ({ name: `ضيف تجريبي ${k}`, phone: `052099${String(k).padStart(4, "0")}` }));

async function sentOf(body: unknown, asked: { compress?: true } = { compress: true }) {
  let seen: { headers: Record<string, string>; body: unknown } | undefined;
  vi.stubGlobal("fetch", async (_path: string, init: RequestInit) => {
    seen = { headers: (init.headers ?? {}) as Record<string, string>, body: init.body };
    return new Response("{}", { status: 201 });
  });
  await api("/api/events/e/import", { method: "POST", body, ...asked });
  return seen!;
}

afterEach(() => vi.unstubAllGlobals());

describe("a large JSON body goes up gzipped where the route asks for it", () => {
  it("sends a body of 3,000 rows gzipped, and it inflates to the same JSON", async () => {
    const body = { rows: rows(3000) };
    const sent = await sentOf(body);
    expect(sent.headers).toEqual({ "content-type": "application/json", "content-encoding": "gzip" });
    const packed = sent.body as Blob;
    const text = await new Response(packed.stream().pipeThrough(new DecompressionStream("gzip"))).text();
    expect(JSON.parse(text)).toEqual(body);
    expect(packed.size).toBeLessThan(text.length / 4);
  });

  it("sends a body under the threshold as plain JSON", async () => {
    const body = { rows: rows(10) };
    expect(JSON.stringify(body).length).toBeLessThan(GZIP_JSON_FROM_BYTES);
    const sent = await sentOf(body);
    expect(sent.headers).toEqual({ "content-type": "application/json" });
    expect(sent.body).toBe(JSON.stringify(body));
  });

  it("measures the threshold in bytes, so Arabic text under the threshold in characters is still gzipped", async () => {
    const body = { note: "ض".repeat(GZIP_JSON_FROM_BYTES / 2 + 10) };
    const text = JSON.stringify(body);
    expect(text.length).toBeLessThan(GZIP_JSON_FROM_BYTES);
    expect(new Blob([text]).size).toBeGreaterThanOrEqual(GZIP_JSON_FROM_BYTES);
    expect((await sentOf(body)).headers).toEqual({ "content-type": "application/json", "content-encoding": "gzip" });
  });

  it("sends a large body as plain JSON when the call does not ask for gzip", async () => {
    const body = { rows: rows(3000) };
    const sent = await sentOf(body, {});
    expect(sent.headers).toEqual({ "content-type": "application/json" });
    expect(sent.body).toBe(JSON.stringify(body));
  });

  it("sends plain JSON from a browser without CompressionStream", async () => {
    vi.stubGlobal("CompressionStream", undefined);
    const body = { rows: rows(3000) };
    const sent = await sentOf(body);
    expect(sent.headers).toEqual({ "content-type": "application/json" });
    expect(sent.body).toBe(JSON.stringify(body));
  });
});
