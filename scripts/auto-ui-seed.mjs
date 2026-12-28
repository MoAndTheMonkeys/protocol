import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const RUN = runId();
const ORG = `org_autoui_${RUN}`;
const sql = localSql(BASE);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const people = {};
for (const [key, role, name] of [
  ["admin", "admin", "هند المسؤولة"],
  ["manager", "manager", "سامي المدير"],
  ["coord", "coordinator", "ريم المتصلة"],
]) {
  const c = new Client(BASE);
  const { email, password } = await signUp(c, `autoui-${RUN}-${key}@check.example`, name);
  people[key] = { c, email, password, role };
}
await makeOrganisation(sql, {
  id: ORG,
  name: "جهة تجريبية",
  slug: `autoui-${RUN}`,
  members: Object.entries(people).map(([k, p]) => ({ email: p.email, role: p.role, memberId: `mem_autoui_${RUN}_${k}` })),
});
await sql(
  `INSERT INTO branding (org_id, name_ar, name_en, primary_color, secondary_color, updated_at) VALUES ('${ORG}', 'جهة تجريبية', 'Demo Organisation', '#1F4E79', '#C9A227', ${Date.now()});`,
);
const admin = people.admin.c;
await enrolAuthenticator(admin, people.admin.password);

await admin.call("PUT", "/api/channels/email", { provider: "fake", senderName: "جهة تجريبية" });
await admin.call("PUT", "/api/channels/whatsapp", { provider: "fake", displayNumber: "0520990000" });
await admin.ok("PUT", "/api/auto/settings", { quietStart: "00:00", quietEnd: "00:00" });

const RIYADH_OFFSET_MS = 3 * 3600 * 1000;
const day = new Date(Date.now() + 10 * 24 * 3600 * 1000 + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
const { id: E } = await admin.ok("POST", "/api/events", {
  nameAr: "حفل الافتتاح (تجريبي)",
  nameEn: "Opening night (demo)",
  startsOn: day,
  venue: "قاعة المؤتمرات",
  sessions: ["الاستقبال"],
  categories: [{ name: "كبار الشخصيات" }],
});
await sql(`UPDATE event_session SET starts_at = '19:00' WHERE event_id = '${E}'`);

const manager = people.manager.c;
await manager.ok("PUT", `/api/events/${E}/auto`, {
  base: null,
  consent: true,
  config: {
    invite: { on: true, channel: "whatsapp" },
    remind: {
      on: true,
      steps: [
        { kind: "hours_after", hours: 48 },
        { kind: "days_before", days: 2 },
      ],
    },
    fallback: { on: true, hours: 6 },
    details: { on: false, hours: 24, mapUrl: null },
    template: { name: "protocol_invitation_test", language: "ar" },
    detailsTemplate: null,
    eventLimit: null,
  },
});

const FAKE_WHATSAPP_FAILS_FOR_GOOD = "0520990599";
const DO_NOT_MESSAGE_PHONE = "0520997106";
const names = [
  ["الأستاذ", "فيصل التجريبي", "0520997101", null],
  ["الدكتورة", "نورة التجريبية", "0520997102", "nora-ui@check.example"],
  [null, "خالد بلا رقم", null, "khalid-ui@check.example"],
  [null, "سارة بلا وسيلة", null, null],
  ["المهندس", "عمر التجريبي", FAKE_WHATSAPP_FAILS_FOR_GOOD, null],
  [null, "ليلى أوقفت الرسائل", DO_NOT_MESSAGE_PHONE, null],
  ["الأستاذة", "هالة التجريبية", "0520997107", null],
];
const guests = {};
for (const [honorific, name, phone, email] of names) {
  const { guest } = await manager.ok("POST", `/api/events/${E}/guests`, {
    honorific,
    name,
    ...(phone ? { phone } : {}),
    ...(email ? { email } : {}),
  });
  guests[name] = guest.id;
}
await sql(
  `INSERT INTO do_not_message (id, org_id, key_kind, key, source, created_at) VALUES ('dnm_autoui_${RUN}', '${ORG}', 'phone', '966${DO_NOT_MESSAGE_PHONE.slice(1)}', 'team', ${Date.now()})`,
);

const runAutoSender = () => fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent("*/5 * * * *")}`);
const SETTLED_AFTER_FIRST_RUN = 5;
const before = Date.now();
await runAutoSender();
for (let i = 0; i < 60; i++) {
  const [[n]] = (
    await sql(`SELECT count(*) FROM message WHERE org_id = '${ORG}' AND auto_rule IS NOT NULL AND state NOT IN ('queued', 'sending')`)
  )[0];
  if (n >= SETTLED_AFTER_FIRST_RUN) break;
  await sleep(250);
}
await runAutoSender();
await sleep(2500);
const addedForNextBatch = await manager.call("POST", `/api/events/${E}/guests`, { name: "مازن أضيف الآن", phone: "0520997109" });
guests["مازن أضيف الآن"] = addedForNextBatch.data?.guest?.id;

process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    sessions: { admin: admin.jar(), manager: manager.jar(), coord: people.coord.c.jar() },
    event: E,
    guests,
    seededAt: before,
  }),
);
