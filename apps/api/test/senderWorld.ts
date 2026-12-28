import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { vi } from "vitest";
import { ALL_EVENTS, DAY_MS, riyadhDay, type AutoConfig, type ExportHandoff, type Role } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import type { Env, SendJob } from "../src/env.ts";
import { runAuto } from "../src/invitations/auto.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { publicRoutes } from "../src/routes/public.ts";
import { migratedDb } from "./standInD1.ts";
import { processSend } from "../src/invitations/deliver.ts";

export const START = Date.UTC(2026, 11, 1, 9);
export const MINUTE = 60_000;
const NO_QUIET_HOURS = { quietStart: "00:00", quietEnd: "00:00", dailyLimit: 2000, paused: false };
export const GUESTS = [
  ["g1", "ضيف أول تجريبي", "0520996001"],
  ["g2", "ضيف ثان تجريبي", "0520996002"],
  ["g3", "ضيف ثالث تجريبي", "0520996003"],
] as const;

type Reply = {
  error?: string;
  exportId: string;
  rows: {
    link: string;
    name: string;
    row: number;
    group: string;
    reason: string | null;
    guestId: string | null;
    changedAt: number | null;
    changedBy: string | null;
  }[];
  restored: number;
  summary: Record<string, number>;
  previewToken: string;
  importId: string;
  changed: number;
  flagged: number;
  untickedConflicts: number;
  removed: number;
  kept: number;
  queued: number;
  skipped: { guestId: string; reason: string }[];
  sends: { id: string; channel: string; state: string; queued: number; handoff: ExportHandoff | null }[];
  messages: { guestId: string; channel: string; kind: string; state: string; sentAt: number | null }[];
  handoff: ExportHandoff;
};

export function senderWorld() {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  const { raw, db, hooks } = migratedDb();
  const jobs: SendJob[] = [];
  const env = {
    BETTER_AUTH_URL: "http://127.0.0.1:8787",
    BETTER_AUTH_SECRET: "a-check-secret-that-signs-nothing-real-0002",
    SEND_QUEUE: {
      sendBatch: async (b: { body: SendJob }[]) => void jobs.push(...b.map((x) => x.body)),
      send: async (x: SendJob) => void jobs.push(x),
    },
  } as unknown as Env;
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'جهة تجريبية', 'o1', ${START})`);
  raw.exec(`INSERT INTO org_settings (org_id, auto) VALUES ('o1', '${JSON.stringify(NO_QUIET_HOURS)}')`);
  raw.exec(
    `INSERT INTO event (id, org_id, name_ar, status, starts_on, created_at, updated_at) VALUES ('e1', 'o1', 'حفل تجريبي', 'active', '${riyadhDay(START + 30 * DAY_MS)}', ${START}, ${START})`,
  );
  for (const [id, name, phone] of GUESTS)
    raw.exec(
      `INSERT INTO guest (id, org_id, event_id, name, name_key, phone, email, seats, status, version, created_at, updated_at) VALUES ('${id}', 'o1', 'e1', '${name}', '${name}', '${phone}', '${id}@check.example', 1, 'not_called', 1, ${START}, ${START})`,
    );
  raw.exec(
    `INSERT INTO consent (id, org_id, event_id, user_id, user_name, wording, at) VALUES ('k1', 'o1', 'e1', 'u1', 'فحص', 'موافقة', ${START})`,
  );

  const who = { role: "admin" as Role, name: "مديرة التجربة" };
  const app = new Hono<AppEnv>();
  app.use(
    "*",
    createMiddleware<AppEnv>(async (c, next) => {
      c.set("db", db);
      c.set("role", who.role);
      c.set("scope", ALL_EVENTS);
      c.set("orgId", "o1");
      c.set("user", { id: "u1", name: who.name, email: "check@check.example" });
      await next();
    }),
  );
  app.route("/", publicRoutes);
  mountMemberRoutes(app);

  const call = async (method: string, path: string, body?: unknown) => {
    const r = await app.request(
      path,
      { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
      env,
    );
    return { status: r.status, data: (await r.json().catch(() => null)) as Reply };
  };
  const one = <T>(q: string) => raw.prepare(q).get() as T;
  const count = (q: string) => one<{ n: number }>(`SELECT count(*) AS n FROM ${q}`).n;
  const statusOf = (id: string) => one<{ status: string }>(`SELECT status FROM guest WHERE id = '${id}'`).status;
  const outsideOf = (id: string) =>
    raw
      .prepare(
        `SELECT state, sent_at AS sentAt, batch_id AS batchId FROM message WHERE guest_id = '${id}' AND channel = 'outside' ORDER BY rowid`,
      )
      .all() as {
      state: string;
      sentAt: number | null;
      batchId: string;
    }[];

  return {
    raw,
    db,
    hooks,
    env,
    jobs,
    call,
    count,
    statusOf,
    outsideOf,
    as: (role: Role, name = who.name) => Object.assign(who, { role, name }),
    at: (ms: number) => vi.setSystemTime(ms),
    exportSheet: (guestIds: readonly string[]) => call("POST", "/events/e1/sender-export", { guestIds, links: true, lang: "ar" }),
    handOff: (exportId: string) => call("POST", `/events/e1/sender-exports/${exportId}/handoff`, {}),
    cancelExport: (exportId: string) => call("POST", `/events/e1/sender-exports/${exportId}/cancel`, {}),
    callerSets: (id: string, status: string) =>
      call("PATCH", `/guests/${id}`, {
        version: one<{ version: number }>(`SELECT version FROM guest WHERE id = '${id}'`).version,
        changes: { status },
      }),
    returnedSheet: (answers: readonly (readonly [guest: (typeof GUESTS)[number][0], answer: string])[]) => ({
      rows: answers.map(([id, answer]) => ({ Phone: GUESTS.find((g) => g[0] === id)![2], Response: answer })),
      mapping: { Phone: "phone", Response: "answer" },
    }),
    preview: (sheet: unknown) => call("POST", "/events/e1/answer-imports/preview", sheet),
    save: async (sheet: object, ticked: number[] = []) => {
      const reviewed = await call("POST", "/events/e1/answer-imports/preview", sheet);
      return call("POST", "/events/e1/answer-imports", { ...sheet, ticked, previewToken: reviewed.data.previewToken });
    },
    undo: (importId: string) => call("POST", `/events/e1/answer-imports/${importId}/undo`, {}),
    automaticRules: (config: AutoConfig) =>
      raw.exec(
        `INSERT INTO auto_rule (id, org_id, event_id, config, invite_since, consent_id, consent_at, created_at, updated_at) VALUES ('r1', 'o1', 'e1', '${JSON.stringify(config)}', ${START}, 'k1', ${START}, ${START}, ${START})`,
      ),
    cron: (now: number) => {
      vi.setSystemTime(now);
      return runAuto(env, db, now);
    },
    workTheQueue: async () => {
      while (jobs.length) await processSend(env, db, jobs.shift()!);
    },
    answerLinkOf: (exported: { data: Reply }, name: string) => exported.data.rows.find((r) => r.name === name)!.link.split("/a/")[1]!,
    exportsListed: async () => (await call("GET", "/events/e1/sends")).data.sends.filter((x) => x.channel === "outside"),
    close: (status: "closed" | "archived") => raw.exec(`UPDATE event SET status = '${status}' WHERE id = 'e1'`),
  };
}
