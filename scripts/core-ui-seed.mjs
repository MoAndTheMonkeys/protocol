import { randomBytes } from "node:crypto";
import { nameKey, normalizePhone } from "../packages/domain/src/index.ts";
import { SAMPLE_SESSIONS as SESSIONS, SAMPLE_TYPES as TYPES, makeSampleGuests as makeGuests } from "../packages/domain/src/sample.ts";
import { Client, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const RUN = runId();
const ORG = `org_ui_${RUN}`;
const EVENT = `ev_ui_${RUN}`;
const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

const accounts = [
  { role: "admin", name: "هند التجريبية" },
  { role: "manager", name: "بدر القصصي" },
  { role: "coordinator", name: "ريم النموذجي" },
  { role: "client", name: "مكتب العميل" },
].map((a) => ({ ...a, email: `ui-${a.role}-${RUN}@demo.example`, password: `Local-${randomBytes(9).toString("base64url")}` }));

for (const a of accounts) await signUp(new Client(BASE), a.email, a.name, a.password);
const sql = localSql(BASE);
await makeOrganisation(sql, {
  id: ORG,
  name: "جهة تجريبية",
  slug: `ui-${RUN}`,
  members: accounts.map((a) => ({ email: a.email, role: a.role, memberId: `mem_ui_${a.role}_${RUN}` })),
});

const now = Date.now();
const H = 3_600_000;
const lines = [
  `INSERT INTO branding (org_id, name_ar, name_en, primary_color, secondary_color, assistant_enabled, assistant_cap_micros, updated_at) VALUES (${q(ORG)}, 'بروتوكول', 'Protocol', '#1E3055', '#C8963A', 1, 20000000, ${now});`,
  `INSERT INTO event (id, org_id, name_ar, name_en, starts_on, venue, status, created_at, updated_at) VALUES (${q(EVENT)}, ${q(ORG)}, 'حفل زفاف (تجريبي)', 'Wedding (demo)', '2026-12-24', 'قاعة تجريبية، الرياض', 'active', ${now - 9 * 24 * H}, ${now});`,
  `INSERT INTO event (id, org_id, name_ar, starts_on, venue, status, created_at, updated_at) VALUES (${q(`${EVENT}_old`)}, ${q(ORG)}, 'ملتقى تجريبي 2025', '2025-11-12', 'مركز تجريبي', 'archived', ${now - 300 * 24 * H}, ${now - 200 * 24 * H});`,
];
const sessionIds = SESSIONS.map((_, i) => `ses_ui_${RUN}_${i}`);
SESSIONS.forEach((name, i) =>
  lines.push(
    `INSERT INTO event_session (id, org_id, event_id, name, sort) VALUES (${q(sessionIds[i])}, ${q(ORG)}, ${q(EVENT)}, ${q(name)}, ${i});`,
  ),
);
const typeIds = Object.fromEntries(TYPES.map((t) => [t.key, `typ_ui_${RUN}_${t.key}`]));
TYPES.forEach((t, i) =>
  lines.push(
    `INSERT INTO guest_type (id, org_id, event_id, name, color, sort) VALUES (${q(typeIds[t.key])}, ${q(ORG)}, ${q(EVENT)}, ${q(t.name)}, ${q(t.color)}, ${i});`,
  ),
);
const rows = makeGuests(7).map(
  (g, n) =>
    `(${[
      `gst_ui_${RUN}_${n}`,
      ORG,
      EVENT,
      g.honorific,
      g.name,
      nameKey(g.name),
      g.position,
      g.entity,
      normalizePhone(g.phone),
      typeIds[g.type],
      g.status,
      g.session === null ? null : sessionIds[g.session],
      g.seats,
      g.stars,
      1,
      now - 3 * 24 * H,
      now - 2 * H,
    ]
      .map(q)
      .join(", ")})`,
);
for (let i = 0; i < rows.length; i += 40) {
  lines.push(
    `INSERT INTO guest (id, org_id, event_id, honorific, name, name_key, position, entity, phone, type_id, status, session_id, seats, stars, version, created_at, updated_at) VALUES\n${rows.slice(i, i + 40).join(",\n")};`,
  );
}
const ASSISTANT_REQUESTS_THIS_MONTH = 17;
for (let i = 0; i < ASSISTANT_REQUESTS_THIS_MONTH; i++) {
  lines.push(
    `INSERT INTO assistant_request (id, org_id, user_id, kind, request, cost_micros, created_at) SELECT ${q(`ar_ui_${RUN}_${i}`)}, ${q(ORG)}, id, 'find_guests', 'طلب تجريبي', 200000, ${now - (i + 1) * 60_000} FROM "user" WHERE email = ${q(accounts[1].email)};`,
  );
}

await sql(lines.join("\n"));
process.stdout.write(JSON.stringify({ event: EVENT, archived: `${EVENT}_old`, accounts }) + "\n");
