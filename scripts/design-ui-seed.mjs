import { createHash, randomBytes } from "node:crypto";
import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const PLATFORM_OWNER = "design-owner@check.example";
const RUN = Date.now().toString(36);
const sql = localSql(BASE);

const ORGS = { main: `org_design_${RUN}`, fresh: `org_design_${RUN}_new` };
const accounts = {
  admin: ["main", "admin", "ريم المسؤولة (تجريبي)"],
  fresh: ["fresh", "admin", "مسؤول جهة جديدة (تجريبي)"],
  owner: [null, null, "مالك المنصة (تجريبي)"],
};
const email = (key) => (key === "owner" ? PLATFORM_OWNER : `design-${RUN}-${key}@check.example`.toLowerCase());
const c = {};
const pw = {};
await sql(`DELETE FROM "user" WHERE email = '${PLATFORM_OWNER}';`);
for (const [key, [, , name]] of Object.entries(accounts)) {
  c[key] = new Client(BASE);
  pw[key] = (await signUp(c[key], email(key), name)).password;
}
const now = Date.now();
await sql(`UPDATE "user" SET email_verified = 1 WHERE email = '${PLATFORM_OWNER}';`);
const membersOf = (org) =>
  Object.entries(accounts)
    .filter(([, [o]]) => o === org)
    .map(([key, [, role]]) => ({ email: email(key), role, memberId: `mem_design_${RUN}_${key}` }));
await makeOrganisation(sql, { id: ORGS.main, name: "دار المثال التجريبية", slug: `design-${RUN}`, members: membersOf("main") });
await makeOrganisation(sql, { id: ORGS.fresh, name: "جهة الاختبار الثانية", slug: `design-${RUN}-new`, members: membersOf("fresh") });
const longEnglishName = "Sample House for Events and Occasions";
await sql(
  `INSERT INTO branding (org_id, name_ar, name_en, primary_color, secondary_color, updated_at) VALUES ('${ORGS.main}', 'دار المثال التجريبية للاختبار', '${longEnglishName}', '#1E3055', '#C8963A', ${now});`,
);

for (const key of ["admin", "fresh", "owner"]) await enrolAuthenticator(c[key], pw[key]);
await c.admin.ok("POST", "/api/settings/setup", { wizard: "done" });
await c.admin.ok("POST", "/api/settings/setup", { step: "look", state: "done" });

const day = (d) => new Date(now + 3 * 3600_000 + d * 86_400_000).toISOString().slice(0, 10);
const { id: full } = await c.admin.ok("POST", "/api/events", {
  nameAr: "حفل الاختبار (تجريبي)",
  nameEn: "Test gala (sample)",
  startsOn: day(0),
  venue: "السينما التجريبية",
  sessions: ["الاستقبال", "الحفل الرئيسي"],
  categories: [{ name: "كبار الشخصيات" }, { name: "العائلة" }, { name: "الإعلام" }],
});
const { id: empty } = await c.admin.ok("POST", "/api/events", {
  nameAr: "فعالية فارغة للاختبار",
  nameEn: "Empty test event",
  startsOn: day(40),
  venue: "قاعة تجريبية",
});
const ev = (await c.admin.ok("GET", `/api/events/${full}`)).event;
const typeId = Object.fromEntries(ev.types.map((x) => [x.name, x.id]));
const CATEGORY_WITHOUT_ENGLISH_NAME = "العائلة";
const longPosition = "مدير إدارة العلاقات العامة والتواصل المؤسسي";
let n = 0;
const guestIds = [];
const add = async (type, status) => {
  n++;
  const { guest } = await c.admin.ok("POST", `/api/events/${full}/guests`, {
    honorific: "الأستاذ",
    name: `ضيف تجريبي ${n}`,
    phone: `05208${String(10000 + n).slice(-5)}`,
    position: longPosition,
    entity: "الدار التجريبية للفعاليات",
    status,
    seats: 1 + (n % 3),
    typeId: typeId[type],
    sessionId: ev.sessions[n % 2].id,
    stars: n % 6,
  });
  guestIds.push(guest.id);
};
for (let i = 0; i < 13; i++) await add(CATEGORY_WITHOUT_ENGLISH_NAME, ["confirmed", "no_answer", "not_called", "declined"][i % 4]);
for (let i = 0; i < 4; i++) await add("كبار الشخصيات", "confirmed");
for (let i = 0; i < 3; i++) await add("الإعلام", "not_called");

const { hall } = await c.admin.ok("POST", `/api/events/${full}/halls`, {
  name: "القاعة الكبرى (تجريبي)",
  nameEn: "Grand hall (sample)",
  seats: 60,
});
await c.admin.ok("POST", `/api/events/${full}/halls/${hall.id}/zones`, { name: "منطقة تجريبية", nameEn: "Test zone", seats: 40 });

const token = `design_${randomBytes(16).toString("hex")}`;
await sql(`
  INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, state, created_at, sent_at, delivered_at)
    VALUES ('design_msg_${RUN}', '${ORGS.main}', '${full}', '${guestIds[1]}', 'out', 'email', 'invitation', 'fake', 'delivered', ${now - 60_000}, ${now - 60_000}, ${now - 50_000});
  INSERT INTO answer_token (id, org_id, event_id, guest_id, message_id, token_hash, created_at)
    VALUES ('design_tok_${RUN}', '${ORGS.main}', '${full}', '${guestIds[1]}', 'design_msg_${RUN}', '${createHash("sha256").update(token).digest("hex")}', ${now - 60_000});
`);
await sql(`UPDATE guest_category SET name_en = NULL WHERE org_id = '${ORGS.main}';`);

const people = await c.admin.ok("GET", "/api/people");
process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    sessions: Object.fromEntries(Object.keys(accounts).map((k) => [k, c[k].jar()])),
    events: { full, empty },
    hall: hall.id,
    orgs: ORGS,
    token,
    person: people.people[0]?.id ?? null,
  }),
);
