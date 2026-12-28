import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const RUN = runId();
const ORG = `org_settings_${RUN}`;
const sql = localSql(BASE);

const admin = new Client(BASE);
const teammate = new Client(BASE);
const a = await signUp(admin, `settings-${RUN}-admin@check.example`, "هند المسؤولة (تجريبي)");
const m = await signUp(teammate, `settings-${RUN}-manager@check.example`, "سالم المدير (تجريبي)");
await makeOrganisation(sql, {
  id: ORG,
  name: "جهة تجريبية",
  slug: `settings-${RUN}`,
  members: [
    { email: a.email, role: "admin", memberId: `mem_settings_${RUN}_a` },
    { email: m.email, role: "manager", memberId: `mem_settings_${RUN}_m` },
  ],
});
await sql(
  `INSERT INTO branding (org_id, name_ar, name_en, primary_color, secondary_color, updated_at, assistant_enabled, import_ai_enabled) VALUES ('${ORG}', 'جهة تجريبية', 'Demo Organisation', '#1F4E79', '#C9A227', ${Date.now()}, 0, 0);`,
);
await enrolAuthenticator(admin, a.password);
for (const [client, role] of [
  [teammate, "manager"],
  [admin, "admin"],
]) {
  const me = await client.call("GET", "/api/me");
  if (me.data?.role !== role) throw new Error(`${role} role: ${me.data?.role}`);
}

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", dateStyle: "short" }).format(new Date());
process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    org: ORG,
    today,
    sessions: { admin: admin.jar(), teammate: teammate.jar() },
    ips: { admin: admin.ip, teammate: teammate.ip },
  }),
);
