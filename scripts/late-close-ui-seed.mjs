import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const RUN = runId();
const ORG = `org_late_${RUN}`;
const sql = localSql(BASE);

const admin = new Client(BASE);
const teammate = new Client(BASE);
const coordinator = new Client(BASE);
const emailOf = (key) => `late-${RUN}-${key}@check.example`;
const a = await signUp(admin, emailOf("admin"), "هند المسؤولة");
await signUp(teammate, emailOf("manager"), "سالم المدير");
await signUp(coordinator, emailOf("coordinator"), "منسق تجريبي");
await makeOrganisation(sql, {
  id: ORG,
  name: "جهة تجريبية",
  slug: `late-${RUN}`,
  members: [
    { email: emailOf("admin"), role: "admin", memberId: `mem_late_${RUN}_a` },
    { email: emailOf("manager"), role: "manager", memberId: `mem_late_${RUN}_m` },
    { email: emailOf("coordinator"), role: "coordinator", memberId: `mem_late_${RUN}_c` },
  ],
});
await sql(
  `INSERT INTO branding (org_id, name_ar, name_en, primary_color, secondary_color, updated_at, assistant_enabled, import_ai_enabled) VALUES ('${ORG}', 'جهة تجريبية', 'Demo Organisation', '#1F4E79', '#C9A227', ${Date.now()}, 1, 1);`,
);
await enrolAuthenticator(admin, a.password);
const me = await teammate.ok("GET", "/api/me");
if (me.role !== "manager") throw new Error(`teammate role: ${me.role}`);

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", dateStyle: "short" }).format(new Date());
const { id: source } = await admin.ok("POST", "/api/events", {
  nameAr: "فعالية سابقة للنسخ",
  nameEn: "Past event to copy",
  startsOn: today,
});
let personId = null;
for (const [i, name] of ["TEST-COPY-1", "TEST-COPY-2", "TEST-PERSON"].entries()) {
  const { person } = await admin.ok("POST", `/api/events/${source}/guests`, {
    name,
    status: "confirmed",
    phone: `05250000${String(i).padStart(2, "0")}`,
  });
  if (name === "TEST-PERSON") personId = person.id;
}
if (!personId) throw new Error("no person for the directory");

process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    today,
    sessions: { admin: admin.jar(), teammate: teammate.jar(), coordinator: coordinator.jar() },
    teammateIp: teammate.ip,
    source,
    personId,
  }),
);
