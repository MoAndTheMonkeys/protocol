import { sameAccess, type Access } from "@protocol/domain";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public body: Record<string, unknown>,
    public retryAfter?: number,
  ) {
    super(code);
  }
}

const holder = window as unknown as { __protocolEarly?: Map<string, Promise<Response>> };
const early = (holder.__protocolEarly ??= new Map<string, Promise<Response>>());

export type Early = Access | "whoAmI";

export const dropEarly = (): void => early.clear();

export type EarlyReads = "events" | "dashboard";

export function allowEarly(reads: EarlyReads | null): void {
  try {
    if (reads) localStorage.setItem("protocol:early", reads);
    else localStorage.removeItem("protocol:early");
  } catch {}
}

async function earlyAnswer(path: string, wanted: Early): Promise<Record<string, unknown> | undefined> {
  const started = early.get(path);
  if (!started) return undefined;
  early.delete(path);
  try {
    const res = await started;
    if (!res.ok) return undefined;
    const data = JSON.parse(await res.text()) as { access?: Access };
    return wanted === "whoAmI" || (data.access && sameAccess(data.access, wanted)) ? data : undefined;
  } catch {
    return undefined;
  }
}

type Failed = (call: { path: string; method: string; status: number; code: string; eventId?: string }) => void;
let failed: Failed = () => {};
export const hearFailures = (fn: Failed): void => void (failed = fn);

export const GZIP_JSON_FROM_BYTES = 64 * 1024;

async function jsonBody(body: unknown, compress: boolean): Promise<{ data: string | Blob; gzipped: boolean }> {
  const text = JSON.stringify(body);
  if (!compress || typeof CompressionStream !== "function") return { data: text, gzipped: false };
  const plain = new Blob([text]);
  if (plain.size < GZIP_JSON_FROM_BYTES) return { data: text, gzipped: false };
  const packed = await new Response(plain.stream().pipeThrough(new CompressionStream("gzip"))).blob();
  return { data: packed, gzipped: true };
}

export async function api<T = unknown>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal; eventId?: string; early?: Early; compress?: true } = {},
): Promise<T> {
  const method = init.method ?? "GET";
  const body = init.body;
  if (init.early && !init.method && body === undefined) {
    const answer = await earlyAnswer(path, init.early);
    if (answer) return answer as T;
  }
  const sent = body === undefined ? undefined : body instanceof Blob ? body : await jsonBody(body, init.compress === true);
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers:
      sent === undefined
        ? undefined
        : sent instanceof Blob
          ? { "content-type": sent.type || "application/octet-stream" }
          : { "content-type": "application/json", ...(sent.gzipped ? { "content-encoding": "gzip" } : {}) },
    body: sent instanceof Blob ? sent : sent?.data,
    signal: init.signal,
  });
  let data: Record<string, unknown> = {};
  let text = "";
  try {
    text = await res.text();
  } catch (e) {
    if (res.ok) throw e;
  }
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (res.ok) throw new ApiError(502, "bad_response", {});
    }
  }
  if (!res.ok) {
    const error = new ApiError(res.status, String(data.error ?? res.status), data, Number(res.headers.get("retry-after")) || undefined);
    failed({ path, method, status: error.status, code: error.code, eventId: init.eventId });
    throw error;
  }
  return data as T;
}
