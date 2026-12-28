import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const RUN = runId();
const sql = localSql(BASE);

const ORG_SUFFIX_AND_NAME = {
  main: ["", "جهة تجريبية"],
  newA: ["a", "جهة جديدة أ"],
  newB: ["b", "جهة جديدة ب"],
  other: ["other", "الجهة الثانية"],
  sampleOnly: ["s", "جهة العرض"],
};
const ORGS = Object.fromEntries(Object.entries(ORG_SUFFIX_AND_NAME).map(([k, [s]]) => [k, `org_shui_${RUN}${s ? `_${s}` : ""}`]));
const accounts = {
  admin: ["main", "admin", "ريم المسؤولة (تجريبي)"],
  manager: ["main", "manager", "خالد مدير الفعاليات (تجريبي)"],
  mover: ["main", "manager", "سالم مدير الفعاليات (تجريبي)"],
  coordinator: ["main", "coordinator", "منى المنسقة (تجريبي)"],
  client: ["main", "client", "العميل (تجريبي)"],
  door: ["main", "door", "موظف الباب (تجريبي)"],
  newA: ["newA", "admin", "مسؤول جهة جديدة أ (تجريبي)"],
  newB: ["newB", "admin", "مسؤول جهة جديدة ب (تجريبي)"],
  switcher: ["main", "manager", "هند مديرة في جهتين (تجريبي)"],
  revoked: ["main", "manager", "فهد مدير الفعاليات (تجريبي)"],
  sampler: ["sampleOnly", "client", "عميل جهة العرض (تجريبي)"],
  shrinker: ["main", "manager", "نوف مديرة الفعاليات (تجريبي)"],
  leaver: ["main", "manager", "ماجد مدير الفعاليات (تجريبي)"],
  leaver2: ["main", "manager", "لمى مديرة الفعاليات (تجريبي)"],
  dropper: ["main", "manager", "عادل مدير الفعاليات (تجريبي)"],
  demoted: ["main", "manager", "سعد مدير الفعاليات (تجريبي)"],
  promoted: ["main", "coordinator", "هيا المنسقة (تجريبي)"],
  counter: ["main", "manager", "بدر مدير الفعاليات (تجريبي)"],
  uploader: ["main", "manager", "جود مديرة الفعاليات (تجريبي)"],
  uploader2: ["main", "manager", "ريان مدير الفعاليات (تجريبي)"],
  restorer: ["main", "manager", "تركي مدير الفعاليات (تجريبي)"],
  racer: ["main", "manager", "وليد مدير الفعاليات (تجريبي)"],
  shifter: ["main", "manager", "شهد مديرة الفعاليات (تجريبي)"],
};
const email = (key) => `shui-${RUN}-${key}@check.example`.toLowerCase();
const c = {};
const pw = {};
for (const [key, [, , name]] of Object.entries(accounts)) {
  c[key] = new Client(BASE);
  pw[key] = (await signUp(c[key], email(key), name)).password;
}
for (const [org, [s, name]] of Object.entries(ORG_SUFFIX_AND_NAME))
  await makeOrganisation(sql, {
    id: ORGS[org],
    name,
    slug: `shui-${RUN}${s ? `-${s}` : ""}`,
    members: [
      ...Object.entries(accounts)
        .filter(([, [o]]) => o === org)
        .map(([key, [, role]]) => ({ email: email(key), role, memberId: `mem_shui_${RUN}_${key}` })),
      ...(org === "other" ? [{ email: email("switcher"), role: "manager", memberId: `mem_shui_${RUN}_switcher_other` }] : []),
    ],
  });
const now = Date.now();
await sql(
  `INSERT INTO branding (org_id, name_ar, name_en, primary_color, secondary_color, updated_at) VALUES ('${ORGS.other}', 'الجهة الثانية (تجريبي)', 'Second organisation (sample)', '#1F6F5C', '#B8892B', ${now});`,
);

for (const key of ["admin", "newA", "newB"]) await enrolAuthenticator(c[key], pw[key]);
const admin = c.admin;
await admin.ok("POST", "/api/settings/setup", { wizard: "done" });
await admin.ok("POST", "/api/settings/setup", { step: "look", state: "done" });

const RIYADH_OFFSET_MS = 3 * 3600_000;
const day = (d) => new Date(now + RIYADH_OFFSET_MS + d * 86_400_000).toISOString().slice(0, 10);
const mk = async (nameAr, nameEn, startsOn) =>
  (
    await admin.ok("POST", "/api/events", {
      nameAr,
      nameEn,
      startsOn,
      venue: "قاعة تجريبية",
      sessions: ["الاستقبال", "الحفل"],
      categories: [{ name: "كبار الشخصيات" }, { name: "الإعلام" }],
    })
  ).id;
const E = {
  today: await mk("حفل تكريم الشركاء (تجريبي)", "Partners' honours night (sample)", day(0)),
  soon: await mk("عشاء الافتتاح (تجريبي)", "Opening dinner (sample)", day(5)),
  later: await mk("ملتقى الإعلام (تجريبي)", "Media forum (sample)", day(30)),
  undated: await mk("حفل التخرج (تجريبي)", "Graduation night (sample)", null),
  past: await mk("أمسية الشتاء (تجريبي)", "Winter evening (sample)", day(-10)),
  closed: await mk("مؤتمر الربيع (تجريبي)", "Spring conference (sample)", day(-40)),
};

const ORDER = ["confirmed", "tentative", "no_answer", "not_called", "declined"];
const GUESTS_IN_ORDER = {
  today: [18, 2, 4, 3, 3],
  soon: [12, 3, 8, 14, 3],
  later: [3, 0, 2, 18, 2],
  undated: [0, 0, 0, 8, 0],
  past: [14, 0, 2, 0, 4],
  closed: [11, 0, 0, 0, 4],
};
const guests = {};
let n = 0;
for (const [key, counts] of Object.entries(GUESTS_IN_ORDER)) {
  guests[key] = [];
  for (const [i, count] of counts.entries()) {
    for (let k = 0; k < count; k++) {
      n++;
      const g = (
        await admin.ok("POST", `/api/events/${E[key]}/guests`, {
          honorific: "الأستاذ",
          name: `ضيف تجريبي ${n}`,
          phone: `05209${String(10000 + n).slice(-5)}`,
          position: "منصب تجريبي",
          status: ORDER[i],
          seats: 1 + (n % 3),
        })
      ).guest;
      guests[key].push({ id: g.id, status: ORDER[i] });
    }
  }
}
await admin.ok("POST", `/api/events/${E.closed}/status`, { action: "close" });
E.sample = `ev_shui_${RUN}_sample`;
await sql(
  `INSERT INTO event (id, org_id, name_ar, name_en, starts_on, venue, is_sample, created_at, updated_at) VALUES ('${E.sample}', '${ORGS.main}', 'فعالية تجريبية للعرض', 'Sample event', '${day(12)}', 'قاعة تجريبية', 1, ${now}, ${now});`,
);

const RESULT_OF_STATUS = { confirmed: "answered", tentative: "read", no_answer: "delivered", not_called: "sent", declined: "answered" };
const rows = [];
for (const key of ["today", "soon"]) {
  guests[key].forEach((g, i) => {
    if (key === "soon" && g.status === "not_called" && i % 2) return;
    const state = i % 11 === 5 ? "failed" : RESULT_OF_STATUS[g.status];
    rows.push(
      `('msg_shui_${RUN}_${rows.length}', '${ORGS.main}', '${E[key]}', '${g.id}', 'out', 'whatsapp', 'invitation', '${state}', ${now - 3600_000})`,
    );
  });
}
await sql(`INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, state, created_at) VALUES ${rows.join(", ")};`);

await admin.ok("POST", `/api/events/${E.soon}/halls`, { name: "القاعة الرئيسية (تجريبي)", nameEn: "Main hall (sample)", seats: 200 });

for (const key of ["manager", "mover", "revoked", "shrinker", "dropper", "counter", "restorer"])
  await admin.ok("PUT", `/api/members/mem_shui_${RUN}_${key}/events`, { events: [E.soon, E.later] });

E.other = `ev_shui_${RUN}_other`;
E.sampleOnly = `ev_shui_${RUN}_sonly`;
E.samplePast = `ev_shui_${RUN}_spast`;
await sql(
  [
    `INSERT INTO event (id, org_id, name_ar, name_en, starts_on, venue, is_sample, created_at, updated_at) VALUES ('${E.other}', '${ORGS.other}', 'حفل الجهة الثانية (تجريبي)', 'Second organisation gala (sample)', '${day(8)}', 'قاعة تجريبية', 0, ${now}, ${now});`,
    `INSERT INTO event (id, org_id, name_ar, name_en, starts_on, venue, is_sample, created_at, updated_at) VALUES ('${E.sampleOnly}', '${ORGS.sampleOnly}', 'فعالية تجريبية للعرض', 'Sample event', '${day(9)}', 'قاعة تجريبية', 1, ${now}, ${now});`,
    `INSERT INTO event (id, org_id, name_ar, name_en, starts_on, venue, is_sample, created_at, updated_at) VALUES ('${E.samplePast}', '${ORGS.sampleOnly}', 'لقاء الخريف (تجريبي)', 'Autumn meeting (sample)', '${day(-20)}', 'قاعة تجريبية', 0, ${now}, ${now});`,
  ].join(" "),
);

process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    sessions: Object.fromEntries(Object.keys(accounts).map((k) => [k, c[k].jar()])),
    events: E,
    orgs: ORGS,
    emails: { switcher: email("switcher") },
    members: Object.fromEntries(Object.keys(accounts).map((k) => [k, `mem_shui_${RUN}_${k}`])),
    names: Object.fromEntries(Object.entries(accounts).map(([k, [, , name]]) => [k, name])),
  }),
);
