import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { ALL_EVENTS } from "@protocol/domain";
import type { AppEnv, DB, SessionUser } from "../src/context.ts";

const CHECK_ADMIN: SessionUser = { id: "u1", name: "فحص", email: "check@check.example" };

export function adminApp(db: DB, orgId = "o1", user: SessionUser = CHECK_ADMIN): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use(
    "*",
    createMiddleware<AppEnv>(async (c, next) => {
      c.set("db", db);
      c.set("role", "admin");
      c.set("scope", ALL_EVENTS);
      c.set("orgId", orgId);
      c.set("user", user);
      await next();
    }),
  );
  return app;
}

type AnswerBody = {
  error?: string;
  hall?: { id: string; zones: { id: string }[] };
  zone?: { id: string };
  sessions?: unknown;
  [key: string]: unknown;
};
export type Answer = { status: number; body: AnswerBody };

export function jsonOrTextCaller(app: Hono<AppEnv>) {
  return async (method: string, path: string, body?: unknown): Promise<Answer> => {
    const r = await app.request(path, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    try {
      return { status: r.status, body: JSON.parse(text) as AnswerBody };
    } catch {
      return { status: r.status, body: { text } };
    }
  };
}

type SheetReply = {
  added: number;
  removed: number;
  restored: number;
  changed: number;
  detailsOff: number;
  skipped: unknown[];
  jobId: string;
  previewToken: string;
  report: { undoneAt: number | null };
  rows: [{ to: string }, ...{ to: string }[]];
  detail: { id: string; labelAr?: string };
  refs: string[];
  error: string;
  reason: string;
};

export const SHEET_ADMIN: SessionUser = { id: "u_admin", name: "منى (تجريبي)", email: "admin@check.example" };

export function sheetCaller(app: Hono<AppEnv>, betterAuthSecret: string) {
  return async (method: string, path: string, body?: unknown) => {
    const res = await app.request(
      path,
      { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
      { BETTER_AUTH_SECRET: betterAuthSecret },
    );
    return { status: res.status, data: (await res.json().catch(() => null)) as SheetReply };
  };
}
