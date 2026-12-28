import { createRequire } from "node:module";
import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";

const XLSX = createRequire(import.meta.url)("../apps/web/node_modules/xlsx");
const BASE = localBase(process.argv[2]);
const RUN = Date.now().toString(36);
const ORG = `org_sndui_${RUN}`;
const sql = localSql(BASE);

const accounts = { admin: ["admin", "المسؤولة (تجريبي)"], manager: ["manager", "مدير الفعالية (تجريبي)"] };
const emailOf = (key) => `sndui-${RUN}-${key}@check.example`;
const c = {};
const pw = {};
for (const [key, [, name]] of Object.entries(accounts)) {
  c[key] = new Client(BASE);
  pw[key] = (await signUp(c[key], emailOf(key), name)).password;
}
await makeOrganisation(sql, {
  id: ORG,
  name: "جهة تجريبية",
  slug: `sndui-${RUN}`,
  members: Object.entries(accounts).map(([key, [role]]) => ({ email: emailOf(key), role, memberId: `mem_sndui_${RUN}_${key}` })),
});
await enrolAuthenticator(c.admin, pw.admin);
await c.admin.call("POST", "/api/settings/setup", { wizard: "done" }).catch(() => null);

const { id: E } = await c.admin.ok("POST", "/api/events", {
  nameAr: "العرض الأول (تجريبي)",
  nameEn: "Premiere night (sample)",
  startsOn: "2027-01-14",
  venue: "قاعة تجريبية",
  sessions: ["العرض الأول", "العرض الثاني"],
  categories: [{ name: "كبار الشخصيات" }, { name: "الضيوف" }],
});
const N = (i) => `0520997${String(i).padStart(3, "0")}`;
const W = (i) => `966520997${String(i).padStart(3, "0")}`;
const list = [
  ["g1", "الأستاذ", "سالم بن علي التجريبي", N(1), 2],
  ["g2", null, "نورة بنت سعد التجريبية", N(2), 1],
  ["g3", "الدكتور", "خالد بن فهد التجريبي", N(3), 1],
  ["g4", null, "ريم بنت ناصر التجريبية", N(4), 1],
  ["g5", null, "فهد بن عمر التجريبي", N(5), 1],
  ["g6", null, "منى بنت خالد التجريبية", null, 1],
  ["g7", null, "طلال بن سالم التجريبي", N(7), 1],
  ["g8", "المهندسة", "هند بنت محمد التجريبية", N(8), 3],
  ["g9", null, "بدر بن يوسف التجريبي", N(9), 1],
];
const guests = {};
for (const [k, honorific, name, phone, seats] of list) {
  guests[k] = (await c.admin.ok("POST", `/api/events/${E}/guests`, { honorific, name, phone, seats })).guest;
}
await sql(
  `INSERT INTO do_not_message (id, org_id, key_kind, key, source, created_at) VALUES ('dnm_sndui_${RUN}', '${ORG}', 'phone', '${W(7)}', 'team', ${Date.now()});`,
);

const titleRowAboveHeader = ["تقرير الردود (تجريبي)"];
const outsideSenderAoa = [
  titleRowAboveHeader,
  ["م", "رقم الجوال", "الاسم", "الرد", "حالة الإرسال"],
  [1, W(1), "سالم بن علي التجريبي", "مؤكد", "تم التسليم"],
  [2, W(2), "نورة بنت سعد التجريبية", "اعتذار", "تم التسليم"],
  [3, W(3), "خالد بن فهد التجريبي", "يعتذر", "تم التسليم"],
  [4, W(4), "ريم بنت ناصر التجريبية", "ربما", "تم التسليم"],
  [5, W(5), "فهد بن عمر التجريبي", "", "فشل الإرسال"],
  [6, "", "منى بنت خالد التجريبية", "نعم", ""],
  [7, W(9), "بدر بن يوسف التجريبي", "", "تم التسليم"],
  [8, "966520997777", "ضيف غير مدعو (تجريبي)", "نعم", "تم التسليم"],
];
const arWb = XLSX.utils.book_new();
arWb.Workbook = { Views: [{ RTL: true }] };
XLSX.utils.book_append_sheet(arWb, XLSX.utils.aoa_to_sheet(outsideSenderAoa), "الردود");
const arXlsx = XLSX.write(arWb, { type: "buffer", bookType: "xlsx" });

const enCsv = [
  "Mobile Number,Guest Name,Response,Delivery Status",
  `+966 52 099 7009,Badr,Yes,Delivered`,
  `0520997004,Reem,1,Delivered`,
  `00966520997008,Hind,No,Delivered`,
  `0520997005,Fahd,,Failed (invalid number)`,
].join("\n");

process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    sessions: { admin: c.admin.jar(), manager: c.manager.jar() },
    names: Object.fromEntries(Object.entries(accounts).map(([key, [, name]]) => [key, name])),
    event: E,
    guests: Object.fromEntries(Object.entries(guests).map(([k, g]) => [k, { id: g.id, name: g.name }])),
    sheets: { arXlsx: Buffer.from(arXlsx).toString("base64"), enCsv: Buffer.from(enCsv, "utf8").toString("base64") },
  }),
);
