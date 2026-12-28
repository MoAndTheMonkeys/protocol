import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { isRole, reaches, type Role } from "@protocol/domain";
import { narrowingOf, scopeIn, type AppEnv, type DB } from "../src/context.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { sha256Hex } from "../src/secrets.ts";
import { migratedDb, type RawDb } from "./standInD1.ts";

export const T = 1_800_000_000_000;
const FAR_FROM_ANY_DOOR_DAY = "2031-03-03";
export const OWN_ORG = "o1";
export const OTHER_ORG = "o2x-org";

export const EVENT_WORDS = { e1: "زمرد", "nx-e2": "ياقوت", "o2x-e3": "مرجان" } as const;
export type EventId = keyof typeof EVENT_WORDS;
export const EVENTS = Object.keys(EVENT_WORDS) as EventId[];
export const ORG_OF: Record<EventId, string> = { e1: OWN_ORG, "nx-e2": OWN_ORG, "o2x-e3": OTHER_ORG };
export const PHONE_OF_EVENT: Record<EventId, string> = { e1: "0520990", "nx-e2": "0520991", "o2x-e3": "0520992" };

export const ACTORS = ["u-admin", "u-mgr", "u-coord", "u-client", "u-door", "o2x-u-admin"] as const;
export type Actor = (typeof ACTORS)[number];
export const NARROWED: readonly Actor[] = ["u-mgr", "u-coord", "u-client", "u-door"];
const ROLE_OF: Record<Actor, Role> = {
  "u-admin": "admin",
  "u-mgr": "manager",
  "u-coord": "coordinator",
  "u-client": "client",
  "u-door": "door",
  "o2x-u-admin": "admin",
};

export type World = { raw: RawDb; db: DB; app: Hono<AppEnv>; ownerOf: Map<string, EventId | "org:o1" | "org:o2"> };

function put(raw: RawDb, table: string, row: Record<string, unknown>) {
  const cols = Object.keys(row);
  raw
    .prepare(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`)
    .run(...cols.map((c) => row[c] as never));
}

export const TOKEN_OF: Record<EventId, string> = {
  e1: "answerlinkzumurrud0001",
  "nx-e2": "answerlinkyaqut000002",
  "o2x-e3": "answerlinkmarjan00003",
};
const tokenHashes = new Map<EventId, string>(await Promise.all(EVENTS.map(async (e) => [e, await sha256Hex(TOKEN_OF[e])] as const)));

function seedEvent(raw: RawDb, ev: EventId, personShared: string | null) {
  const org = ORG_OF[ev];
  const word = EVENT_WORDS[ev];
  const phone = PHONE_OF_EVENT[ev];
  const id = (suffix: string) => `${ev}-${suffix}`;
  put(raw, "event", {
    id: ev,
    org_id: org,
    name_ar: `حفل ${word}`,
    starts_on: FAR_FROM_ANY_DOOR_DAY,
    status: "active",
    created_at: T,
    updated_at: T,
  });
  put(raw, "event_session", { id: id("s"), org_id: org, event_id: ev, name: `جلسة ${word}`, sort: 0 });
  put(raw, "guest_type", { id: id("t"), org_id: org, event_id: ev, name: `فئة ${word}`, color: "#123456", sort: 0, enabled: 1 });
  put(raw, "person", {
    id: id("p"),
    org_id: org,
    name: `شخص ${word}`,
    name_key: `شخص ${word}`,
    phone: `${phone}001`,
    version: 1,
    created_at: T,
    updated_at: T,
  });
  put(raw, "import_job", { id: id("imp"), org_id: org, event_id: ev, file_name: `ملف ${word}.xlsx`, created_at: T });
  const guests = [
    { g: id("ga"), person: id("p"), importJob: id("imp"), phone: `${phone}002`, session: id("s") },
    { g: id("gb"), person: personShared, importJob: null, phone: `${phone}003`, session: null },
  ];
  for (const [i, x] of guests.entries()) {
    put(raw, "guest", {
      id: x.g,
      org_id: org,
      event_id: ev,
      name: `ضيف ${word} ${i + 1}`,
      name_key: `ضيف ${word} ${i + 1}`,
      phone: x.phone,
      email: `guest${i}@${ev}.example`,
      type_id: id("t"),
      session_id: x.session,
      status: "confirmed",
      seats: 2,
      notes: `ملاحظة ${word}`,
      import_job_id: x.importJob,
      person_id: x.person,
      version: 1,
      created_at: T,
      updated_at: T,
    });
  }
  put(raw, "hall", { id: id("h"), org_id: org, event_id: ev, name: `قاعة ${word}`, seats: 20, version: 1, created_at: T, updated_at: T });
  put(raw, "zone", {
    id: id("z"),
    org_id: org,
    event_id: ev,
    hall_id: id("h"),
    name: `منطقة ${word}`,
    name_key: `منطقة ${word}`,
    seats: 10,
    seat_prefix: "",
    seat_from: 1,
    seat_to: 10,
    version: 1,
    created_at: T,
    updated_at: T,
  });
  put(raw, "placement", {
    id: id("pl"),
    org_id: org,
    event_id: ev,
    guest_id: id("ga"),
    session_key: id("s"),
    hall_id: id("h"),
    zone_id: id("z"),
    seat_nos: '["1","2"]',
    version: 1,
    created_at: T,
    updated_at: T,
  });
  put(raw, "arrival", {
    id: id("ar"),
    org_id: org,
    event_id: ev,
    guest_id: id("ga"),
    session_key: id("s"),
    seats: 1,
    version: 1,
    updated_at: T,
  });
  put(raw, "answer_token", {
    id: id("tok"),
    org_id: org,
    event_id: ev,
    guest_id: id("ga"),
    token_hash: tokenHashes.get(ev)!,
    seats_max: 2,
    created_at: T,
  });
  put(raw, "message", {
    id: id("msg"),
    org_id: org,
    event_id: ev,
    guest_id: id("ga"),
    direction: "out",
    channel: "whatsapp",
    kind: "invitation",
    state: "sent",
    ref: id("ref"),
    provider_message_id: id("pmid"),
    to_key: `966${phone.slice(1)}002`,
    body: `رسالة ${word}`,
    created_at: T,
  });
  put(raw, "send_batch", {
    id: id("send"),
    org_id: org,
    event_id: ev,
    channel: "whatsapp",
    kind: "invitation",
    state: "queued",
    run_at: T,
    guest_ids: `["${id("gb")}"]`,
    created_at: T,
  });
  put(raw, "assistant_request", {
    id: id("ast"),
    org_id: org,
    event_id: ev,
    kind: "find",
    request: `طلب ${word}`,
    proposals: `{"proposals":[{"name":"ضيف ${word} 1"}]}`,
    created_at: T,
  });
  put(raw, "answer_import", { id: id("ans"), org_id: org, event_id: ev, file_name: `إجابات ${word}.xlsx`, created_at: T });
  put(raw, "card_design", { event_id: ev, org_id: org, layout: "{}", version: 1, updated_at: T });
  put(raw, "activity", {
    id: id("act"),
    org_id: org,
    event_id: ev,
    guest_id: id("ga"),
    user_name: `منسق ${word}`,
    action: "add",
    new_value: `ضيف ${word} 1`,
    at: T,
  });
  return [
    ev,
    id("s"),
    id("t"),
    id("p"),
    id("imp"),
    id("ga"),
    id("gb"),
    id("h"),
    id("z"),
    id("pl"),
    id("ar"),
    id("tok"),
    id("msg"),
    id("send"),
    id("ast"),
    id("ans"),
    id("act"),
  ];
}

function seedOrg(raw: RawDb, org: string, word: string, admin: string) {
  put(raw, "organization", { id: org, name: `جهة ${word}`, slug: org, created_at: T });
  put(raw, "user", {
    id: admin,
    name: `مدير ${word}`,
    email: `${admin}@check.example`,
    email_verified: 1,
    created_at: T,
    updated_at: T,
    two_factor_enabled: 1,
  });
  put(raw, "member", { id: `${admin}-m`, organization_id: org, user_id: admin, role: "admin", created_at: T });
  put(raw, "guest_category", {
    id: `${org}-cat`,
    org_id: org,
    name: `تصنيف ${word}`,
    color: "#654321",
    sort: 0,
    created_at: T,
    updated_at: T,
  });
  put(raw, "guest_detail", {
    id: `${org}-det`,
    org_id: org,
    key: `${org}-det`,
    label_ar: `تفصيل ${word}`,
    kind: "text",
    sort: 0,
    created_at: T,
    updated_at: T,
  });
  put(raw, "event_kind", {
    id: `${org}-kind`,
    org_id: org,
    key: `${org}-kind`,
    name_ar: `نوع ${word}`,
    sort: 0,
    created_at: T,
    updated_at: T,
  });
  put(raw, "support_thread", { id: `${org}-thread`, org_id: org, user_id: admin, created_at: T, updated_at: T });
  put(raw, "support_message", {
    id: `${org}-smsg`,
    thread_id: `${org}-thread`,
    org_id: org,
    sender: "user",
    author_id: admin,
    body: `دعم ${word}`,
    created_at: T,
  });
  put(raw, "invitation", {
    id: `${org}-inv`,
    organization_id: org,
    email: `invited@${org}.example`,
    role: "coordinator",
    status: "pending",
    expires_at: T + 1e9,
    created_at: T,
    inviter_id: admin,
  });
  return [`${org}-cat`, `${org}-det`, `${org}-kind`, `${org}-thread`, `${org}-smsg`, `${org}-inv`, `${admin}-m`, admin];
}

export function world(): World {
  const { raw, db } = migratedDb();
  const ownerOf = new Map<string, EventId | "org:o1" | "org:o2">();
  for (const id of seedOrg(raw, OWN_ORG, "أولى", "u-admin")) ownerOf.set(id, "org:o1");
  for (const id of seedOrg(raw, OTHER_ORG, "مرجان", "o2x-u-admin")) ownerOf.set(id, "org:o2");
  put(raw, "person", {
    id: "p-shared",
    org_id: OWN_ORG,
    name: "شخص مشترك",
    name_key: "شخص مشترك",
    version: 1,
    created_at: T,
    updated_at: T,
  });
  for (const ev of EVENTS) for (const id of seedEvent(raw, ev, ORG_OF[ev] === OWN_ORG ? "p-shared" : null)) ownerOf.set(id, ev);
  for (const actor of NARROWED) {
    put(raw, "user", { id: actor, name: `عضو ${actor}`, email: `${actor}@check.example`, email_verified: 1, created_at: T, updated_at: T });
    put(raw, "member", { id: `${actor}-m`, organization_id: OWN_ORG, user_id: actor, role: ROLE_OF[actor], created_at: T });
    put(raw, "member_event_limit", { org_id: OWN_ORG, user_id: actor, updated_at: T });
    put(raw, "member_event", { org_id: OWN_ORG, user_id: actor, event_id: "e1", created_at: T });
    ownerOf.set(`${actor}-m`, "org:o1");
  }
  const app = new Hono<AppEnv>();
  app.use(
    "*",
    createMiddleware<AppEnv>(async (c, next) => {
      const userId = c.req.header("x-actor") ?? "";
      const m = raw.prepare("SELECT organization_id AS org, role FROM member WHERE user_id = ?").get(userId) as
        { org: string; role: string } | undefined;
      if (!m || !isRole(m.role)) return c.json({ error: "no_organisation" }, 403);
      c.set("db", db);
      c.set("user", { id: userId, name: `عضو ${userId}`, email: `${userId}@check.example` });
      c.set("orgId", m.org);
      c.set("role", m.role);
      c.set("scope", scopeIn(m.org, m.role, await narrowingOf(db, userId)));
      await next();
    }),
  );
  app.onError((_e, c) => c.json({ error: "threw" }, 500));
  return { raw, db, app: mountMemberRoutes(app), ownerOf };
}

export async function reachOfActor(w: World, actor: Actor) {
  const m = w.raw.prepare("SELECT organization_id AS org, role FROM member WHERE user_id = ?").get(actor) as
    { org: string; role: string } | undefined;
  if (!m || !isRole(m.role)) return { org: null, reached: new Set<EventId>(), role: null };
  const scope = scopeIn(m.org, m.role, await narrowingOf(w.db, actor));
  return { org: m.org, reached: new Set(EVENTS.filter((e) => ORG_OF[e] === m.org && reaches(scope, e))), role: m.role };
}

export function hiddenIdsFor(w: World, org: string | null, reached: ReadonlySet<EventId>) {
  const hidden: string[] = [];
  for (const [id, owner] of w.ownerOf) {
    if (owner === "org:o1" || owner === "org:o2") {
      if ((owner === "org:o1" ? OWN_ORG : OTHER_ORG) !== org) hidden.push(id);
    } else if (!reached.has(owner)) hidden.push(id);
  }
  if (org !== OWN_ORG) hidden.push("p-shared");
  return hidden;
}

const UNWATCHED_TABLES = new Set(["rate_limit", "hit_counter", "_cf_KV", "d1_migrations"]);

const snapshotQueries = new WeakMap<RawDb, string>();

function snapshotQueryOf(raw: RawDb) {
  const known = snapshotQueries.get(raw);
  if (known) return known;
  const tables = raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((r) => String(r.name))
    .filter((t) => !UNWATCHED_TABLES.has(t))
    .sort();
  const perTable = tables.flatMap((t) => {
    const cols = raw
      .prepare(`PRAGMA table_info("${t}")`)
      .all()
      .map((c) => String(c.name));
    const row = `json_array(${cols.map((c) => `"${c}"`).join(", ")})`;
    const idColumns = cols.filter((c) => c === "id" || c.endsWith("_id") || c.endsWith("_key"));
    if (!idColumns.length) return [];
    const where = idColumns.map((c) => `"${c}" IN hidden`).join(" OR ");
    return `SELECT '${t}' AS t, json_group_array(${row}) AS rows FROM (SELECT * FROM "${t}" WHERE ${where} ORDER BY rowid)`;
  });
  const query = `WITH hidden(value) AS (SELECT value FROM json_each(?1)) ${perTable.join(" UNION ALL ")}`;
  snapshotQueries.set(raw, query);
  return query;
}

export function snapshotOf(raw: RawDb, hidden: readonly string[]) {
  return JSON.stringify(raw.prepare(snapshotQueryOf(raw)).all(JSON.stringify(hidden)));
}

function hiddenWordsFor(org: string | null, reached: ReadonlySet<EventId>) {
  return EVENTS.filter((e) => !reached.has(e))
    .flatMap((e) => [EVENT_WORDS[e], PHONE_OF_EVENT[e]])
    .concat(org === OTHER_ORG ? ["أولى"] : ["مرجان"]);
}

export const memberRoutes = (w: World) => [
  ...new Map(
    w.app.routes.filter((r) => r.method !== "ALL").map((r) => [`${r.method} ${r.path}`, { method: r.method, path: r.path }]),
  ).values(),
];

export type Call = { actor: Actor; route: number; eventId: string; ids: string[]; body: Record<string, unknown> | null };

export function fillPath(path: string, eventId: string, ids: readonly string[]) {
  let i = 0;
  return path.replace(/:[A-Za-z]+/g, (p) => encodeURIComponent(p === ":eventId" ? eventId : (ids[i++ % ids.length] ?? "x")));
}

export async function send(w: World, method: string, path: string, actor: Actor, body: unknown) {
  const res = await w.app.request(path, {
    method,
    headers: { "content-type": "application/json", "x-actor": actor },
    body: method === "GET" || method === "HEAD" ? undefined : JSON.stringify(body ?? {}),
  });
  return { status: res.status, text: await res.text() };
}

export type Verdict = {
  leakedIds: string[];
  leakedWords: string[];
  changedBeyondReach: boolean;
  fullPhones: string[];
  offDayGuestNames: boolean;
};

export async function judgedCall(
  w: World,
  method: string,
  path: string,
  actor: Actor,
  body: unknown,
): Promise<{ status: number; verdict: Verdict }> {
  const { org, reached, role } = await reachOfActor(w, actor);
  const hidden = hiddenIdsFor(w, org, reached);
  const before = snapshotOf(w.raw, hidden);
  const asked = `${path} ${JSON.stringify(body ?? {})}`;
  const res = await send(w, method, path, actor, body);
  const after = snapshotOf(w.raw, hidden);
  const shown = res.text;
  const phones = shown.match(/052099\d{4}/g) ?? [];
  return {
    status: res.status,
    verdict: {
      leakedIds: hidden.filter((id) => shown.includes(`"${id}"`) && !asked.includes(id)),
      leakedWords: hiddenWordsFor(org, reached).filter((word) => shown.includes(word) && !asked.includes(word)),
      changedBeyondReach: before !== after,
      fullPhones: role === "client" || role === "door" ? phones.filter((p) => !asked.includes(p)) : [],
      offDayGuestNames: role === "door" && [...reached].some((e) => shown.includes(`ضيف ${EVENT_WORDS[e]}`)),
    },
  };
}

export const CLEAN: Verdict = { leakedIds: [], leakedWords: [], changedBeyondReach: false, fullPhones: [], offDayGuestNames: false };

export function poolFor(w: World) {
  return [...w.ownerOf.keys(), "p-shared", "e1"];
}
