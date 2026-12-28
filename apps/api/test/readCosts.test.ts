import { env as workerEnv } from "cloudflare:workers";
import { writeFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.ts";
import { migratedDb } from "./standInD1.ts";

vi.mock("@sentry/cloudflare", () => ({
  withSentry: (_options: unknown, handler: unknown) => handler,
  captureMessage: vi.fn(),
  captureException: vi.fn(),
}));

const GUESTS = Number(process.env.READ_COSTS_GUESTS ?? 200);
const RUNS = Number(process.env.READ_COSTS_RUNS ?? 1);
const REPORT = process.env.READ_COSTS_REPORT;
const WARM_UP_RUNS = Math.min(RUNS, 10);
const T = Date.now() - 60 * 60_000;
const PASSWORD = "check-password-0002";

const TEMPLATE = JSON.stringify({
  name: "protocol_invitation",
  language: "ar",
  status: "APPROVED",
  category: "MARKETING",
  body: "السلام عليكم {{1}}، يسرنا دعوتكم إلى {{2}} يوم {{3}} في {{4}}. نأمل تأكيد الحضور من الرابط أدناه.",
  buttons: [
    { type: "QUICK_REPLY", text: "سأحضر" },
    { type: "QUICK_REPLY", text: "أعتذر" },
  ],
  namedParams: false,
});

const spent = { calls: 0, roundTrips: 0, dbMs: 0 };

type Statement = { bind(...p: unknown[]): Statement; all(): unknown; run(): unknown; raw(): unknown; first(): unknown };
type Binding = { prepare(sql: string): Statement; batch(statements: unknown[]): Promise<unknown> };
const store = migratedDb();
const inner = store.binding as unknown as Binding;

let leaving: (() => void)[] = [];
function nextRoundTrip(): Promise<void> {
  spent.calls++;
  return new Promise((resolve) => {
    leaving.push(resolve);
    if (leaving.length > 1) return;
    setImmediate(() => {
      const together = leaving;
      leaving = [];
      spent.roundTrips++;
      together.forEach((go) => go());
    });
  });
}

async function counted<R>(work: () => R): Promise<Awaited<R>> {
  await nextRoundTrip();
  const started = performance.now();
  const out = await work();
  spent.dbMs += performance.now() - started;
  return out;
}

const uncounted = new WeakMap<object, Statement>();
function counting(st: Statement): Statement {
  const wrapped: Statement = {
    bind: (...p) => counting(st.bind(...p)),
    all: () => counted(() => st.all()),
    run: () => counted(() => st.run()),
    raw: () => counted(() => st.raw()),
    first: () => counted(() => st.first()),
  };
  uncounted.set(wrapped, st);
  return wrapped;
}
const binding = {
  prepare: (sql: string) => counting(inner.prepare(sql)),
  batch: (statements: object[]) => counted(() => inner.batch(statements.map((x) => uncounted.get(x)!))),
} as unknown as D1Database;

const env = workerEnv as unknown as Record<string, unknown>;
Object.assign(env, { DB: binding });
const { default: worker } = await import("../src/index.ts");
const { auth } = await import("../src/auth.ts");
const ORIGIN = String(env.BETTER_AUTH_URL);

const call = (path: string, cookie = "", init: RequestInit = {}) =>
  worker.fetch(
    new Request(ORIGIN + path, { ...init, headers: { origin: ORIGIN, "content-type": "application/json", cookie } }),
    { BETTER_AUTH_URL: ORIGIN, DB: binding } as Env,
    { waitUntil: () => undefined } as unknown as ExecutionContext,
  );

const upTo = (n: number) => `with recursive n(i) as (select 0 union all select i + 1 from n where i < ${n - 1}) select i from n`;

function seed(userId: string) {
  const phone = `'96652' || printf('%07d', i)`;
  store.raw.exec(`
    insert into organization (id, name, slug, created_at) values ('o1', 'جهة تجريبية', 'check-org', 0);
    insert into member (id, organization_id, user_id, role, created_at) values ('m1', 'o1', '${userId}', 'coordinator', 0);
    insert into event (id, org_id, name_ar, starts_on, venue, status, created_at, updated_at)
      select 'e' || i, 'o1', 'حفل تجريبي ' || i, date('now', '+30 days'), 'قاعة', 'active', ${T}, ${T} from (${upTo(5)});
    insert into person (id, org_id, name, name_key) select 'p' || i, 'o1', 'ضيف ' || i, 'ضيف ' || i from (${upTo(GUESTS)});
    insert into guest (id, org_id, event_id, name, name_key, person_id, phone, email, position, entity, status, seats, version, created_at, updated_at)
      select 'g' || i, 'o1', 'e0', 'ضيف ' || i, 'ضيف ' || i, 'p' || i, ${phone}, 'guest' || i || '@check.example', 'مدير', 'جهة',
        case i % 4 when 0 then 'confirmed' when 1 then 'declined' when 2 then 'no_answer' else 'not_called' end,
        1 + i % 3, 1, ${T}, ${T} from (${upTo(GUESTS)});
    insert into message (id, org_id, event_id, guest_id, direction, channel, kind, provider, ref, dedupe_key, to_key, template, state, created_at, sent_at)
      select 'mi' || i, 'o1', 'e0', 'g' || i, 'out', 'whatsapp', 'invitation', '360dialog', 'r' || i, 'invitation:whatsapp:g' || i, ${phone}, '${TEMPLATE}',
        case i % 5 when 0 then 'read' when 1 then 'failed' else 'delivered' end, ${T} + i, ${T} + i from (${upTo(GUESTS)});
    insert into message (id, org_id, event_id, guest_id, direction, channel, kind, to_key, state, body, meaning, created_at)
      select 'mr' || i, 'o1', 'e0', 'g' || i, 'in', 'whatsapp', 'reply', ${phone}, 'received', 'شكرا', 'unclear', ${T} + i
        from (${upTo(GUESTS / 10)});
    insert into hall (id, org_id, event_id, name, seats, sort, version, created_at, updated_at)
      values ('h1', 'o1', 'e0', 'القاعة', 6000, 0, 1, ${T}, ${T});
    insert into zone (id, org_id, event_id, hall_id, name, name_key, seats, sort, version, created_at, updated_at)
      select 'z' || i, 'o1', 'e0', 'h1', 'منطقة ' || i, 'منطقة ' || i, 60, i, 1, ${T}, ${T} from (${upTo(100)});
    insert into placement (id, org_id, event_id, guest_id, session_key, hall_id, zone_id, seat_nos, version, created_at, updated_at)
      select 'pl' || i, 'o1', 'e0', 'g' || (i * 4), '', 'h1', 'z' || (i % 100), '[]', 1, ${T}, ${T} from (${upTo(GUESTS / 4)});
    insert into activity (id, org_id, event_id, guest_id, user_name, action, field, old_value, new_value, at)
      select 'a' || i, 'o1', 'e0', 'g' || i, 'منسق', 'update', 'status', 'not_called', 'confirmed', ${T} + i from (${upTo(GUESTS)});
  `);
}

let cookie = "";
let messagesVersion = "";
beforeAll(async () => {
  const made = await auth.api.signUpEmail({ body: { email: "costs@check.example", password: PASSWORD, name: "منسق (تجريبي)" } });
  seed(made.user.id);
  const res = await call("/api/auth/sign-in/email", "", {
    method: "POST",
    body: JSON.stringify({ email: "costs@check.example", password: PASSWORD }),
  });
  cookie = res.headers
    .getSetCookie()
    .find((x) => /session_token=/.test(x))!
    .split(";")[0]!;
  messagesVersion = ((await (await call("/api/events/e0/messages", cookie)).json()) as { version: string }).version;
});

const READS: [name: string, path: () => string][] = [
  ["guests, full", () => "/api/events/e0/guests"],
  ["guests, nothing changed", () => `/api/events/e0/guests?since=${Date.now()}`],
  ["messages, full", () => "/api/events/e0/messages"],
  ["messages, nothing changed", () => `/api/events/e0/messages?version=${messagesVersion}`],
  ["overview", () => "/api/overview"],
  ["who am I", () => "/api/me"],
  ["seating board, full", () => "/api/events/e0/seating"],
  ["seating board, nothing changed", () => `/api/events/e0/seating?since=${Date.now()}`],
  ["activity", () => "/api/events/e0/activity?limit=40"],
  ["events list", () => "/api/events"],
];

const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

describe("what each read costs on a full event", () => {
  const report = ["read | worker ms | database ms | D1 calls | round trips | KB"];
  for (const [name, path] of READS) {
    it(name, async () => {
      const workerMs: number[] = [];
      const dbMs: number[] = [];
      let bytes = 0;
      for (let i = 0; i < WARM_UP_RUNS + RUNS; i++) {
        Object.assign(spent, { calls: 0, roundTrips: 0, dbMs: 0 });
        const started = performance.now();
        const res = await call(path(), cookie);
        const text = await res.text();
        const all = performance.now() - started;
        expect(res.status).toBe(200);
        if (i < WARM_UP_RUNS) continue;
        bytes = Buffer.byteLength(text);
        workerMs.push(all - spent.dbMs);
        dbMs.push(spent.dbMs);
      }
      const cells = [median(workerMs).toFixed(1), median(dbMs).toFixed(1), spent.calls, spent.roundTrips, (bytes / 1024).toFixed(1)];
      report.push([name, ...cells].join(" | "));
      if (REPORT) writeFileSync(REPORT, report.join("\n") + "\n");
    });
  }
});
