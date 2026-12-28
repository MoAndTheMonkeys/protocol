import { AsyncLocalStorage } from "node:async_hooks";
import type { ErrorEvent } from "@sentry/cloudflare";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.ts";
import worker from "../src/index.ts";
import { reportDbBusy, scrubEvent } from "../src/monitoring.ts";
import { migratedDb } from "./standInD1.ts";

const { auth, captureMessage } = vi.hoisted(() => ({
  auth: { api: { getSession: vi.fn() }, handler: vi.fn() },
  captureMessage: vi.fn(),
}));
vi.mock("@sentry/cloudflare", () => ({
  withSentry: (_options: unknown, handler: unknown) => handler,
  captureMessage,
  captureException: vi.fn(),
}));
vi.mock("../src/auth.ts", () => ({ auth, authRequest: new AsyncLocalStorage<{ transient: boolean }>(), googleEnabled: false }));
import { authRequest } from "../src/auth.ts";

const boom = new Error("D1 DB is overloaded: select * from guest where name = 'Private Fixture Value'");
const origin = "http://127.0.0.1";
const call = (path: string) => worker.fetch(new Request(origin + path), {} as Env, {} as ExecutionContext);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(Date, "now").mockReturnValue(60_000 * 30);
  auth.api.getSession.mockRejectedValue(boom);
});
afterEach(() => vi.restoreAllMocks());

describe("D1 overload warnings", () => {
  it("reports the API's busy response once for 100 errors on one route", async () => {
    const first = await call("/api/me?query=private-query");
    expect(first.status).toBe(503);
    expect(first.headers.get("Retry-After")).toBe("2");
    const body = await first.json();
    expect(body).toMatchObject({ error: "busy", ref: expect.stringMatching(/^[a-f0-9]{8}$/) });
    expect(captureMessage).toHaveBeenCalledWith("d1_busy", { level: "warning", tags: { route: "/api/me", ref: expect.any(String) } });
    expect(captureMessage.mock.calls[0]?.[1]?.tags?.ref).toEqual(body && typeof body === "object" && "ref" in body ? body.ref : undefined);
    for (let i = 0; i < 99; i++) expect((await call(`/api/me?guest=${i}`)).status).toBe(503);
    expect(captureMessage).toHaveBeenCalledTimes(1);
  });

  it("reports a Better Auth 503 and a separately throttled scheduled D1 failure", async () => {
    vi.mocked(Date.now).mockReturnValue(60_000 * 31);
    auth.handler.mockImplementation(() => {
      const active = authRequest.getStore();
      if (active) active.transient = true;
      return new Response(null, { status: 500 });
    });
    const result = await call("/api/auth/get-session?guest=private-query");
    expect(result.status).toBe(503);
    expect(captureMessage).toHaveBeenCalledWith("d1_busy", { level: "warning", tags: { route: "/api/auth/*", ref: expect.any(String) } });

    const { binding, hooks } = migratedDb();
    hooks.beforeRead = () => {
      throw boom;
    };
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
    const ctx = { waitUntil } as unknown as ExecutionContext;
    worker.scheduled({ scheduledTime: Date.now(), cron: "*/5 * * * *", noRetry() {} }, { DB: binding } as Env, ctx);
    await waitUntil.mock.calls[0]?.[0];
    expect(captureMessage).toHaveBeenCalledWith("d1_busy", { level: "warning", tags: { route: "scheduled", ref: expect.any(String) } });
    expect(captureMessage).toHaveBeenCalledTimes(2);
  });

  it("caps distinct routes over a rolling minute and allows reports after it expires", () => {
    const now = 60_000 * 32;
    vi.mocked(Date.now).mockReturnValue(now + 59_999);
    for (let route = 0; route < 20; route++) reportDbBusy(`/api/test/${route}`, "1234abcd");
    expect(captureMessage).toHaveBeenCalledTimes(5);
    vi.mocked(Date.now).mockReturnValue(now + 60_000);
    reportDbBusy("/api/test/20", "1234abcd");
    expect(captureMessage).toHaveBeenCalledTimes(5);
    vi.mocked(Date.now).mockReturnValue(now + 119_999);
    reportDbBusy("/api/test/0", "1234abcd");
    expect(captureMessage).toHaveBeenCalledTimes(6);
  });

  it("keeps just the warning and safe metadata if the SDK adds request context", () => {
    const event: ErrorEvent = {
      type: undefined,
      message: "d1_busy",
      level: "warning",
      tags: { route: "/api/me", ref: "1234abcd" },
      request: { url: `${origin}/api/me?query=private-query` },
      breadcrumbs: [{ message: "select * from guest where name = 'Private Fixture Value'" }],
      contexts: { custom: { guest: "Private Fixture Value" } },
      user: { email: "private@example.test" },
    };
    const sent = scrubEvent(event);
    expect(sent).toMatchObject({ message: "d1_busy", level: "warning", tags: { route: "/api/me", ref: "1234abcd" } });
    expect(JSON.stringify(sent)).not.toMatch(/private|select|query|guest/i);
  });
});
