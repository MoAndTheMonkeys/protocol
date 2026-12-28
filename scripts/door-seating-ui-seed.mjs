import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const RUN = runId();
const ORG = `org_doorseat_${RUN}`;
const sql = localSql(BASE);

const accounts = {
  admin: ["admin", "ريم المسؤولة (تجريبي)"],
  manager: ["manager", "خالد مدير الفعاليات (تجريبي)"],
  door: ["door", "فهد موظف الباب (تجريبي)"],
};
const c = {};
const pw = {};
const emailOf = (key) => `doorseat-${RUN}-${key}@check.example`.toLowerCase();
for (const [key, [, name]] of Object.entries(accounts)) {
  c[key] = new Client(BASE);
  pw[key] = (await signUp(c[key], emailOf(key), name)).password;
}
await makeOrganisation(sql, {
  id: ORG,
  name: "دار المثال التجريبية",
  slug: `doorseat-${RUN}`,
  members: Object.entries(accounts).map(([key, [role]]) => ({ email: emailOf(key), role, memberId: `mem_doorseat_${RUN}_${key}` })),
});
await enrolAuthenticator(c.admin, pw.admin);
const A = c.admin;
const M = c.manager;
await A.ok("POST", "/api/settings/setup", { wizard: "done" }).catch(() => null);
await A.ok("PUT", "/api/branding", {
  nameAr: "دار المثال التجريبية",
  nameEn: "Sample House",
  logo: null,
  primary: "#23395B",
  secondary: "#C9A14A",
});

const RIYADH_OFFSET_MS = 3 * 3600_000;
const today = new Date(Date.now() + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
let phoneNo = 100;
const phone = () => `0520998${String(phoneNo++).padStart(3, "0")}`;

async function eventFor(tag) {
  const e = (
    await A.ok("POST", "/api/events", {
      nameAr: `حفل الفحص التجريبي ${tag}`,
      nameEn: `Sample check dinner ${tag}`,
      startsOn: today,
      venue: "قاعة تجريبية، الرياض",
      sessions: [],
      categories: [{ name: "كبار الشخصيات" }, { name: "الضيوف" }],
    })
  ).id;
  const tablesHall = async (name, nameEn, count, seats) =>
    (await M.ok("POST", `/api/events/${e}/halls`, { name, nameEn, tables: { count, seats, numbered: true } })).hall;
  const openHall = async (name, nameEn, seats) => (await M.ok("POST", `/api/events/${e}/halls`, { name, nameEn, seats })).hall;
  const T = await tablesHall("القاعة الرئيسية", "Main hall", 6, 8);
  const B = await tablesHall("القاعة الكبرى", "Grand hall", 30, 10);
  const D = await tablesHall("قاعة للحذف", "Hall to delete", 12, 10);
  const O = await openHall("طاولة الشرف", "Head table", 10);
  const oZone = (await M.ok("POST", `/api/events/${e}/halls/${O.id}/zones`, { name: "الصف الأول", nameEn: "First row", seats: 10 })).zone;
  const K = await openHall("قاعة الاستقبال", "Reception hall", 100);
  const table = (no) => T.zones.find((z) => z.tableNo === no);
  const add = async (name, seats, status = "confirmed", honorific = null) =>
    (await M.ok("POST", `/api/events/${e}/guests`, { ...(honorific ? { honorific } : {}), name, phone: phone(), seats, status })).guest;
  const place = (zoneId, g) =>
    M.ok("POST", `/api/events/${e}/seating/place`, { sessionId: null, zoneId, items: [{ guestId: g.id, version: 0 }] });
  const party = await add("هند الإعلامية", 4, "confirmed", "الأستاذة");
  await place(table(1).id, party);
  const amal = await add("أمل التجريبية", 1, "confirmed", "الأستاذة");
  const late = await add("ريم المتأخرة", 1);
  const moved = await add("سلمان المنقول", 1, "confirmed", "الأستاذ");
  await place(table(3).id, moved);
  const atFour = await add("ضيف الطاولة الرابعة", 2);
  await place(table(4).id, atFour);
  const gap = await add("نايف المعتذر", 1);
  await place(table(5).id, gap);
  await M.ok("PATCH", `/api/guests/${gap.id}`, { version: gap.version, changes: { status: "declined" } });
  const honour = await add("بدر الضيف", 1, "confirmed", "معالي");
  await place(oZone.id, honour);
  const pick1 = await add("دانة المنتظرة", 3);
  const pick2 = await add("يزيد المنتظر", 2);
  for (const [i, name] of ["سالم التجريبي", "نورة التجريبية", "خالد التجريبي"].entries())
    await place(table(2).id, await add(name, 1 + (i % 2)));
  return {
    id: e,
    halls: { T: T.id, B: B.id, D: D.id, O: O.id, K: K.id },
    tables: Object.fromEntries(T.zones.map((z) => [z.tableNo, z.id])),
    dTable1: D.zones.find((z) => z.tableNo === 1).id,
    guests: Object.fromEntries(
      Object.entries({ party, amal, late, moved, atFour, gap, honour, pick1, pick2 }).map(([k, g]) => [
        k,
        { id: g.id, name: g.name, honorific: g.honorific ?? null },
      ]),
    ),
  };
}

const events = {};
for (const tag of ["chromium-ar", "chromium-en", "webkit-ar", "webkit-en"]) events[tag] = await eventFor(tag);

process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    today,
    sessions: Object.fromEntries(Object.keys(accounts).map((k) => [k, c[k].jar()])),
    events,
  }),
);
