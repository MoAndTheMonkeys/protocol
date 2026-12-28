import { randomUUID } from "node:crypto";
import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const N = 3000;
const IMPORT_OF_N_TIMEOUT_MS = 5 * 60_000;
const RUN = Date.now().toString(36);
const ORG = `org_biglists_${RUN}`;
const sql = localSql(BASE);

const admin = new Client(BASE, { timeoutMs: IMPORT_OF_N_TIMEOUT_MS });
const adminEmail = `biglists-${RUN}-admin@check.example`;
const { password } = await signUp(admin, adminEmail, "المسؤولة (تجريبي)");
await makeOrganisation(sql, {
  id: ORG,
  name: "جهة تجريبية",
  slug: `biglists-${RUN}`,
  members: [{ email: adminEmail, role: "admin", memberId: `mem_biglists_${RUN}` }],
});
await enrolAuthenticator(admin, password);
await admin.call("POST", "/api/settings/setup", { wizard: "done" });

const { id: E } = await admin.ok("POST", "/api/events", {
  nameAr: `حفل كبير ${N} (تجريبي)`,
  nameEn: `Large gala ${N} (sample)`,
  startsOn: "2027-02-11",
  venue: "قاعة تجريبية",
});
const { id: EMPTY } = await admin.ok("POST", "/api/events", {
  nameAr: "حفل جديد (تجريبي)",
  nameEn: "New gala (sample)",
  startsOn: "2027-02-12",
});

const pad = (i) => String(i).padStart(4, "0");
const phone = (i) => `05209${String(i).padStart(5, "0")}`;
const intl = (i) => `9665209${String(i).padStart(5, "0")}`;
const name = (i) => `ضيف تحميل ${pad(i)} (تجريبي)`;
const rows = Array.from({ length: N }, (_, k) => ({ name: name(k + 1), phone: phone(k + 1), status: "not_called", seats: 1 }));
const imp = await admin.ok("POST", `/api/events/${E}/import`, { jobId: randomUUID(), fileName: "guests.csv", rows });
if (imp.added !== N) throw new Error(`import added ${imp.added} of ${N}`);

const guestsCsv = [
  "الاسم,الجوال",
  ...Array.from({ length: N }, (_, k) => `ضيف جديد ${pad(k + 1)} (تجريبي),05208${String(k + 1).padStart(5, "0")}`),
].join("\n");
const answersCsv = [
  "رقم الجوال,الاسم,الرد",
  ...Array.from({ length: N }, (_, k) => `${intl(k + 1)},${name(k + 1)},${(k + 1) % 3 === 0 ? "اعتذار" : "مؤكد"}`),
].join("\n");

process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    count: N,
    eventId: E,
    emptyEventId: EMPTY,
    cookies: admin.jar(),
    firstName: name(1),
    guestsCsv,
    answersCsv,
  }),
);
