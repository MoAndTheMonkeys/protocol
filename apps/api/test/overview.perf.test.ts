import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "@protocol/db";
import { ALL_EVENTS, eventScopeOf, type EventScope, type EventStats, type Role } from "@protocol/domain";
import type { AppEnv, DB } from "../src/context.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";

const EVENTS = Number(process.env.OVERVIEW_PERF_EVENTS ?? 50);
const GUESTS = Number(process.env.OVERVIEW_PERF_GUESTS ?? 2000);
const ALL = EVENTS * GUESTS;
const T = 1_800_000_000_000;

type Statement = { sql: string; params: unknown[] };
type D1 = { prepare(q: string): D1Stmt; batch(s: D1Stmt[]): Promise<unknown>; exec(q: string): Promise<unknown> };
type D1Stmt = {
  bind(...p: unknown[]): D1Stmt;
  all(): Promise<{ results: Record<string, unknown>[]; meta: { rows_read: number; timings?: { sql_duration_ms: number } } }>;
  run(): Promise<unknown>;
  raw(): Promise<unknown>;
  first(): Promise<unknown>;
};

function recording(d1: D1, seen: Statement[]) {
  const wrap = (st: D1Stmt, sql: string, params: unknown[]): D1Stmt => ({
    bind: (...p) => wrap(st.bind(...p), sql, p),
    all: () => (seen.push({ sql, params }), st.all()),
    run: () => (seen.push({ sql, params }), st.run()),
    raw: () => (seen.push({ sql, params }), st.raw()),
    first: () => (seen.push({ sql, params }), st.first()),
  });
  return { prepare: (q: string) => wrap(d1.prepare(q), q, []), batch: d1.batch.bind(d1), exec: d1.exec.bind(d1) };
}

async function seed(d1: D1) {
  const dir = new URL("../../../packages/db/migrations/", import.meta.url);
  for (const f of readdirSync(dir)
    .filter((x) => x.endsWith(".sql"))
    .sort()) {
    for (const stmt of readFileSync(new URL(f, dir), "utf8").split("--> statement-breakpoint"))
      if (stmt.trim()) await d1.prepare(stmt).run();
  }
  const n = (count: number) => `with recursive n(i) as (select 0 union all select i + 1 from n where i < ${count - 1}) select i from n`;
  const run = (q: string) => d1.prepare(q).run();
  await run(`insert into organization (id, name, slug, created_at) values ('o1', 'جهة', 'o1', ${T}), ('o2', 'جهة ثانية', 'o2', ${T})`);
  await run(`insert into event (id, org_id, name_ar, starts_on, created_at, updated_at)
    select 'e' || i, 'o1', 'فعالية ' || i, date('2027-01-01', '+' || i || ' days'), ${T}, ${T} from (${n(EVENTS)})`);
  await run(
    `insert into event (id, org_id, name_ar, starts_on, created_at, updated_at) values ('x0', 'o2', 'جهة أخرى', '2027-01-01', ${T}, ${T})`,
  );
  await run(`insert into guest (id, org_id, event_id, name, name_key, status, seats, created_at, updated_at)
    select 'g' || i, 'o1', 'e' || (i / ${GUESTS}), 'ضيف ' || i, 'ضيف ' || i,
      case i % 5 when 0 then 'confirmed' when 1 then 'declined' when 2 then 'no_answer' when 3 then 'tentative' else 'not_called' end,
      1 + i % 3, ${T}, ${T} from (${n(ALL)})`);
  await run(`insert into message (id, org_id, event_id, guest_id, direction, channel, kind, state, created_at)
    select 'mi' || i, 'o1', 'e' || (i / ${GUESTS}), 'g' || i, 'out', 'whatsapp', 'invitation',
      case i % 6 when 0 then 'queued' when 1 then 'sent' when 2 then 'delivered' when 3 then 'read' when 4 then 'answered' else 'failed' end,
      ${T} + i from (${n(ALL)})`);
  await run(`insert into message (id, org_id, event_id, guest_id, direction, channel, kind, state, created_at)
    select 'mr' || i, 'o1', 'e' || (i / ${GUESTS}), 'g' || i, 'out', 'email', 'reminder', 'delivered', ${T} + 10000000 + i from (${n(ALL)}) where i % 3 != 0`);
  await run(`insert into message (id, org_id, event_id, guest_id, direction, channel, kind, state, created_at)
    select 'mx' || i, 'o1', 'e' || (i / ${GUESTS}), 'g' || i, 'in', 'whatsapp', 'reply', 'received', ${T} + 20000000 + i from (${n(ALL)}) where i % 3 = 0`);
  await run(`insert into guest (id, org_id, event_id, name, name_key, status, seats, created_at, updated_at)
    select 'h' || i, 'o2', 'x0', 'ضيف ' || i, 'ضيف ' || i, 'confirmed', 1, ${T}, ${T} from (${n(GUESTS)})`);
  await run(`insert into message (id, org_id, event_id, guest_id, direction, channel, kind, state, created_at)
    select 'hm' || i, 'o2', 'x0', 'h' || i, 'out', 'whatsapp', 'invitation', 'answered', ${T} + i from (${n(GUESTS)})`);
  const count = async (q: string) => Number((await d1.prepare(q).all()).results[0]!.c);
  return { guests: await count("select count(*) c from guest"), messages: await count("select count(*) c from message") };
}

const CASES: { name: string; role: Role; scope: EventScope; events: number; rowsReadPerGuestCeiling: number }[] = [
  { name: "admin", role: "admin", scope: ALL_EVENTS, events: EVENTS, rowsReadPerGuestCeiling: 12 },
  { name: "client", role: "client", scope: ALL_EVENTS, events: EVENTS, rowsReadPerGuestCeiling: 3 },
  {
    name: "manager narrowed to one event",
    role: "manager",
    scope: eventScopeOf("manager", { narrowed: true, eventIds: ["e0"] }),
    events: 1,
    rowsReadPerGuestCeiling: 12,
  },
];

describe.skipIf(!process.env.OVERVIEW_PERF)(`GET /overview with ${EVENTS} events of ${GUESTS} guests`, () => {
  it("answers each role from index lookups, in rows read that grow with the data, not its square", async () => {
    const { getPlatformProxy } = await import("wrangler");
    const dir = mkdtempSync(join(tmpdir(), "overview-perf-"));
    writeFileSync(
      join(dir, "wrangler.json"),
      JSON.stringify({
        name: "overview-perf",
        compatibility_date: "2026-12-01",
        d1_databases: [{ binding: "DB", database_name: "perf", database_id: "perf" }],
      }),
    );
    const report: string[] = [];
    const proxy = await getPlatformProxy<{ DB: D1 }>({ configPath: join(dir, "wrangler.json"), persist: { path: join(dir, "state") } });
    try {
      const d1 = proxy.env.DB;
      const sizes = await seed(d1);
      report.push(`seeded ${sizes.guests} guests, ${sizes.messages} messages`);
      for (const k of CASES) {
        const seen: Statement[] = [];
        const db = drizzle(recording(d1, seen) as unknown as D1Database, { schema }) as unknown as DB;
        const app = new Hono<AppEnv>();
        app.use(
          "*",
          createMiddleware<AppEnv>(async (c, next) => {
            c.set("db", db);
            c.set("role", k.role);
            c.set("scope", k.scope);
            c.set("orgId", "o1");
            c.set("user", { id: "u1", name: "فحص", email: "check@check.example" });
            await next();
          }),
        );
        mountMemberRoutes(app);
        const started = performance.now();
        const res = await app.request("/overview");
        const ms = performance.now() - started;
        const body = (await res.json()) as { events: EventStats[] };
        expect(res.status).toBe(200);
        expect(body.events).toHaveLength(k.events);
        expect(body.events.reduce((n, e) => n + e.guestCount, 0)).toBe(k.events * GUESTS);
        expect(body.events.every((e) => (k.role === "client" ? e.invites === null : e.invites?.messaged === GUESTS))).toBe(true);
        let rowsRead = 0;
        const scans: string[] = [];
        report.push(`${k.name}: route ${ms.toFixed(0)} ms, ${seen.length} statements`);
        for (const st of seen) {
          const again = await d1
            .prepare(st.sql)
            .bind(...st.params)
            .all();
          const plan = (
            await d1
              .prepare(`explain query plan ${st.sql}`)
              .bind(...st.params)
              .all()
          ).results.map((r) => String(r.detail));
          rowsRead += again.meta.rows_read;
          scans.push(...plan.filter((p) => /^SCAN (message|m)\b/.test(p)));
          report.push(`  ${again.meta.rows_read} rows read, ${again.meta.timings?.sql_duration_ms ?? "?"} ms in SQL: ${plan.join(" | ")}`);
        }
        expect(scans).toEqual([]);
        expect(rowsRead).toBeLessThan(k.rowsReadPerGuestCeiling * k.events * GUESTS + 2 * EVENTS + 10);
      }
    } finally {
      process.stdout.write(`${report.join("\n")}\n`);
      await proxy.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 900_000);
});
