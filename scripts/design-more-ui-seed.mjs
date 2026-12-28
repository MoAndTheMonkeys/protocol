import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const RUN = runId();
const ORG = `org_designmore_${RUN}`;
const sql = localSql(BASE);

const accounts = {
  admin: ["admin", "ريم المسؤولة (تجريبي)"],
  manager: ["manager", "خالد مدير الفعاليات (تجريبي)"],
  door: ["door", "فهد موظف الباب (تجريبي)"],
};
const c = {};
const pw = {};
const emailOf = (key) => `designmore-${RUN}-${key}@check.example`.toLowerCase();
for (const [key, [, name]] of Object.entries(accounts)) {
  c[key] = new Client(BASE);
  pw[key] = (await signUp(c[key], emailOf(key), name)).password;
}
await makeOrganisation(sql, {
  id: ORG,
  name: "دار المثال التجريبية",
  slug: `designmore-${RUN}`,
  members: Object.entries(accounts).map(([key, [role]]) => ({ email: emailOf(key), role, memberId: `mem_designmore_${RUN}_${key}` })),
});
const now = Date.now();
await enrolAuthenticator(c.admin, pw.admin);
const A = c.admin;
const M = c.manager;
await A.ok("POST", "/api/settings/setup", { wizard: "done" });
await A.ok("POST", "/api/settings/setup", { step: "look", state: "done" });
await A.ok("PUT", "/api/branding", {
  nameAr: "دار المثال التجريبية",
  nameEn: "Sample House",
  logo: null,
  primary: "#23395B",
  secondary: "#C9A14A",
});

const RIYADH_OFFSET_MS = 3 * 3600_000;
const day = (d) => new Date(now + RIYADH_OFFSET_MS + d * 86_400_000).toISOString().slice(0, 10);
let phoneNo = 100;
const phone = () => `0520997${String(phoneNo++).padStart(3, "0")}`;

const full = (
  await A.ok("POST", "/api/events", {
    nameAr: "العرض الأول لفيلم «العنوان التجريبي» (تجريبي)",
    nameEn: 'Premiere of "The Sample Title" (sample)',
    startsOn: day(0),
    venue: "السينما التجريبية",
    sessions: [],
    categories: [{ name: "كبار الشخصيات" }, { name: "الضيوف" }],
  })
).id;
const hall = (
  await M.ok("POST", `/api/events/${full}/halls`, {
    name: "القاعة الرئيسية",
    nameEn: "Main hall",
    tables: { count: 6, seats: 8, numbered: true },
  })
).hall;
const ONE_PARTY_TABLE = 4;
const TWO_PARTIES_TABLE = 5;
const table = (no) => hall.zones.find((z) => z.tableNo === no).id;
const add = async (name, seats, status = "confirmed") =>
  (await M.ok("POST", `/api/events/${full}/guests`, { name, phone: phone(), seats, status })).guest;
const place = (zoneId, g) =>
  M.ok("POST", `/api/events/${full}/seating/place`, { sessionId: null, zoneId, items: [{ guestId: g.id, version: 0 }] });
await place(table(ONE_PARTY_TABLE), await add("ضيف الطاولة الرابعة (تجريبي)", 2));
await place(table(TWO_PARTIES_TABLE), await add("ضيف أول (تجريبي)", 1));
await place(table(TWO_PARTIES_TABLE), await add("ضيف ثان (تجريبي)", 1));
for (let i = 0; i < 6; i++) await add(`ضيف تجريبي ${i + 1}`, 1 + (i % 2), ["confirmed", "not_called", "no_answer"][i % 3]);

const future = (
  await A.ok("POST", "/api/events", {
    nameAr: "حفل الشهر القادم (تجريبي)",
    nameEn: "Next month's gala (sample)",
    startsOn: day(33),
    venue: "قاعة تجريبية",
    sessions: [],
  })
).id;
await M.ok("POST", `/api/events/${future}/guests`, { name: "ضيف الشهر القادم (تجريبي)", phone: phone(), seats: 1, status: "confirmed" });
const empty = (
  await A.ok("POST", "/api/events", {
    nameAr: "فعالية فارغة للاختبار",
    nameEn: "Empty test event",
    startsOn: day(40),
    venue: "قاعة تجريبية",
  })
).id;

process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    sessions: Object.fromEntries(Object.keys(accounts).map((k) => [k, c[k].jar()])),
    events: { full, future, empty },
    hall: hall.id,
    tables: { one: table(ONE_PARTY_TABLE), two: table(TWO_PARTIES_TABLE) },
  }),
);
