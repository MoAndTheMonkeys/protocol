import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const RUN = runId();
const sql = localSql(BASE);
const q = (v) => `'${String(v).replace(/'/g, "''")}'`;

async function person(email, name) {
  const c = new Client(BASE);
  const { password } = await signUp(c, email, name);
  return { c, password, email };
}

const PLATFORM_OWNER = "owner@platform-ui.test";
const owner = await person(PLATFORM_OWNER, "سارة المالكة (تجريبي)");
await sql(`UPDATE "user" SET email_verified = 1 WHERE email = '${PLATFORM_OWNER}'`);
await enrolAuthenticator(owner.c, owner.password);
const ORG = { A: `org_pwui_${RUN}_a`, B: `org_pwui_${RUN}_b`, C: `org_pwui_${RUN}_c` };
const NAMES = {
  A: ["دار النموذج للمناسبات (تجريبي)", "Sample House Events (demo)"],
  B: ["مركز المثال (تجريبي)", "Sample Centre (demo)"],
  C: ["دار المثال التجريبية", "Demo House"],
};
const admins = {};
for (const k of ["A", "B", "C"]) admins[k] = await person(`pwui-${RUN}-admin-${k.toLowerCase()}@check.example`, `مسؤول ${k} (تجريبي)`);
for (const [k, id] of Object.entries(ORG))
  await makeOrganisation(sql, {
    id,
    name: NAMES[k][0],
    slug: `pwui-${RUN}-${k.toLowerCase()}`,
    members: [{ email: admins[k].email, role: "admin", memberId: `mem_pwui_${RUN}_${k}` }],
  });
const now = Date.now();
await sql(
  [
    ...Object.entries(ORG).map(
      ([k, id]) =>
        `INSERT INTO branding (org_id, name_ar, name_en, primary_color, secondary_color, updated_at) VALUES (${q(id)}, ${q(NAMES[k][0])}, ${q(NAMES[k][1])}, '#1F4E5A', '#B08D57', ${now});`,
    ),
    `INSERT INTO channel_connection (id, org_id, channel, provider, mode, display_number, created_at, updated_at) VALUES ('cc_pwui_${RUN}', ${q(ORG.C)}, 'whatsapp', '360dialog', 'production', '966520998777', ${now}, ${now});`,
    `INSERT INTO platform_whatsapp_org (org_id, enabled, daily_limit, monthly_limit, updated_at) VALUES (${q(ORG.C)}, 1, 500, 5000, ${now});`,
    `INSERT INTO platform_whatsapp_org (org_id, enabled, daily_limit, monthly_limit, updated_at) VALUES (${q(ORG.B)}, 0, 500, 5000, ${now});`,
    ...Array.from(
      { length: 15 },
      (_, i) =>
        `INSERT INTO platform_send (id, org_id, to_key, provider, category, kind, state, created_at, delivered_at) VALUES ('ps_pwui_${RUN}_a${i}', ${q(ORG.A)}, '966520998${String(100 + i)}', 'fake', '${i < 12 ? "marketing" : "service"}', 'invitation', '${i < 10 ? "delivered" : "sent"}', ${now - i * 60_000}, ${i < 10 ? now - i * 60_000 + 5000 : "NULL"});`,
    ),
    ...Array.from(
      { length: 5 },
      (_, i) =>
        `INSERT INTO platform_send (id, org_id, to_key, provider, category, kind, state, created_at, delivered_at) VALUES ('ps_pwui_${RUN}_b${i}', ${q(ORG.B)}, '966520998${String(200 + i)}', 'fake', 'marketing', 'reminder', 'delivered', ${now - i * 60_000}, ${now - i * 60_000 + 5000});`,
    ),
    `INSERT INTO platform_alert (id, kind, holds, detail, created_at) VALUES ('pa_pwui_${RUN}', 'template_paused', 1, 'PAUSED protocol_invitation ar', ${now});`,
  ].join(" "),
);
for (const k of ["A", "B", "C"]) await enrolAuthenticator(admins[k].c, admins[k].password);
const { id: event } = await admins.A.c.ok("POST", "/api/events", {
  nameAr: "حفل الافتتاح (تجريبي)",
  nameEn: "Opening night (demo)",
  startsOn: "2026-12-31",
  venue: "القاعة الكبرى",
  sessions: ["الاستقبال"],
  categories: [{ name: "كبار الشخصيات" }],
});
await admins.A.c.call("POST", `/api/events/${event}/guests`, { name: "ضيف تجريبي", phone: "0520998301" });
const pastFirstRun = (k) =>
  admins[k].c.ok("POST", "/api/events", {
    nameAr: "فعالية تجريبية",
    startsOn: "2026-12-31",
    venue: "قاعة",
    sessions: ["الاستقبال"],
    categories: [{ name: "ضيوف" }],
  });
for (const k of ["B", "C"]) await pastFirstRun(k);

process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    orgs: ORG,
    names: NAMES,
    event,
    sessions: { owner: owner.c.jar(), adminA: admins.A.c.jar(), adminB: admins.B.c.jar(), adminC: admins.C.c.jar() },
  }),
);
