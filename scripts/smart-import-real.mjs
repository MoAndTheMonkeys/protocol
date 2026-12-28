import * as D from "../packages/domain/src/index.ts";
import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";
import { hindi } from "./lib/demo.mjs";

const BASE = localBase(process.argv[2]);
const MODEL_CALL_TIMEOUT_MS = 180_000;
const RUN = runId();
const { check, end } = proofs();
const sql = localSql(BASE);
const brief = (r) => `${r.status} ${JSON.stringify(r.data).slice(0, 160)}`;

const c = new Client(BASE, { timeoutMs: MODEL_CALL_TIMEOUT_MS });
const cfg = await c.call("GET", "/api/config");
if (!cfg.data?.importAiConfigured) {
  console.error("this Worker has no key for AI in imports; start it with ANTHROPIC_API_KEY set (features/by-hand.md)");
  process.exit(2);
}

const email = `smart-real-${RUN}@check.example`;
const { password } = await signUp(c, email, "فحص حقيقي");
const ORG = `org_smart_real_${RUN}`;
await makeOrganisation(sql, {
  id: ORG,
  name: "جهة فحص حقيقي",
  slug: `smart-real-${RUN}`,
  members: [{ email, role: "admin", memberId: `mem_real_${RUN}` }],
});
await enrolAuthenticator(c, password);
const ev = await c.call("POST", "/api/events", {
  nameAr: `حفل فحص ${RUN}`,
  startsOn: "2026-12-31",
  venue: "قاعة الفحص",
  sessions: ["الحفل", "العشاء"],
  categories: [{ name: "كبار الشخصيات" }, { name: "الوفود" }, { name: "الضيوف" }],
});
const EV = ev.data.event?.id ?? ev.data.id;
const me = await c.call("GET", "/api/me");
const { importAiEnabled: _was, ...brand } = me.data.branding;
const on = await c.call("PUT", "/api/branding", { ...brand, importAiEnabled: true });
check(on.data.branding?.importAiEnabled === true, "the admin turns AI for imports on", brief(on));

const grid = [
  ["كشف المدعوين لحفل الفحص (تجريبي)", "", "", "", "", ""],
  [],
  ["م", "الاسم والمنصب", "الجهة", "الجوال", "العدد", "ملاحظات"],
  ["كبار الشخصيات", "", "", "", "", ""],
  ["١", "معالي الدكتور فهد بن سالم الافتراضي - نائب رئيس الهيئة", "هيئة النموذج للتطوير (تجريبية)", hindi("0521239001"), "2", ""],
  [
    "٢",
    "سعادة الأستاذ ناصر بن علي التوضيحي وسعادة الأستاذ سلطان بن فهد التخيلي",
    "هيئة المثال (تجريبية)",
    "0521239002 / 0521239003",
    "",
    "",
  ],
  [
    "٣",
    "معالي الأستاذة نورة بنت خالد التمثيلي، رئيسة مجلس الإدارة",
    "مجموعة النموذج (تجريبية)",
    "0521239004",
    "1",
    "تحتاج مقعدا قريبا من المنصة",
  ],
  [],
  ["الوفود", "", "", "", "", ""],
  ["٤", "أ. منيرة بنت علي الكرتوني", "بنك الفحص (تجريبي)", "0521239005 مكتب", "", ""],
  ["٥", "عادل بن حمد الوهمي / مدير العلاقات العامة", "شركة المثال (تجريبية)", "+966 52 123 9006", "3", "يصل متأخرا"],
  ["٦", "وفد شركة النموذج (تجريبية)", "شركة النموذج (تجريبية)", "", "4", ""],
  ["الضيوف", "", "", "", "", ""],
  ["٧", "الدكتور سامي بن عبدالله الشكلي", "", "0521239007", "", "ضيف المتحدث"],
  ["٨", "م. ريم بنت سعد التمثيلي مهندسة مشاريع", "هيئة النموذج للتطوير (تجريبية)", "", "1", ""],
];
const PHONES = ["0521239001", "521239001", "0521239002", "0521239004", "0521239005", "1239006", "0521239007"];
const leaks = (text) => PHONES.some((p) => D.latinDigits(text).replace(/\D/g, "").includes(p));

const sample = D.mapSample(grid);
let t0 = Date.now();
const map = await c.call("POST", `/api/events/${EV}/smart-import/map`, sample);
const mapSec = (Date.now() - t0) / 1000;
const layout = map.data?.layout;
check(map.status === 200 && layout, "map: 200 with a layout", brief(map));
if (!layout) end();
console.log(`map: ${mapSec.toFixed(1)} s, $${map.data.costUsd.toFixed(4)}, ${map.data.model}`);
console.log(
  `  header row ${layout.headerRow}; columns ${JSON.stringify(layout.columns)}; section rows ${layout.sectionRows}; confidence ${layout.confidence}`,
);
check(layout.headerRow === 3, "map: the header row is row 3");
check(layout.columns["1"] === "name" || layout.columns[1] === "name", "map: the combined column is the name");
check(
  ["entity", "phone", "seats", "notes"].every((f) => Object.values(layout.columns).includes(f)),
  "map: entity, phone, seats and notes found",
  JSON.stringify(layout.columns),
);
check(layout.sectionRows === true, "map: the section rows become the category");

const laid = D.applyLayout(grid, layout, { columnName: (i) => `عمود ${i}`, sectionHeader: "القسم" });
const alsoHeaders = Object.keys(layout.alsoHolds ?? {})
  .map((k) => laid.headers[Number(k)])
  .filter(Boolean);
const sent = D.tidyInput(laid.rows, laid.mapping, alsoHeaders);
check(!leaks(JSON.stringify(sent)), "tidy input: no phone leaves the app", `${sent.length} rows`);
t0 = Date.now();
const tidy = await c.call("POST", `/api/events/${EV}/smart-import/tidy`, { rows: sent, columns: D.tidyColumns(laid.rows, laid.mapping) });
const tidySec = (Date.now() - t0) / 1000;
check(tidy.status === 200 && tidy.data.rows?.length === sent.length, "tidy: 200 with one answer per row sent", brief(tidy));
if (tidy.status !== 200) end();
console.log(`tidy: ${tidySec.toFixed(1)} s, $${tidy.data.costUsd.toFixed(4)}, ${tidy.data.model}`);

const event = (await c.call("GET", `/api/events/${EV}`)).data.event;
const ctx = { types: event.types, sessions: event.sessions, details: event.details ?? [] };
const typeName = (id) => event.types.find((x) => x.id === id)?.name ?? "";
const byId = new Map(tidy.data.rows.map((r) => [r.id, r]));
const smart = laid.rows.map((row) =>
  D.proposeRow(D.mapRow(row.cells, laid.mapping, row.row, ctx), byId.get(row.row), row.cells, laid.mapping, ctx),
);
for (const r of smart) {
  const ppl = r.proposed ?? [];
  const line = ppl
    .map((p) =>
      [p.honorific, p.name, p.position && `(${p.position})`, p.typeId && `[${typeName(p.typeId)}]`, p.seats > 1 && `x${p.seats}`]
        .filter(Boolean)
        .join(" "),
    )
    .join(" + ");
  console.log(
    `  row ${r.base.row}: ${line || "(nothing)"}${r.unclear ? `  unclear: ${r.reason}` : ""}${r.guards.length ? `  guards: ${r.guards.join(",")}` : ""}`,
  );
}
const people = smart.flatMap((r) => r.proposed ?? []);
check(
  smart.every((r) => r.proposed?.length || !r.base.name),
  "tidy: no row lost (every named row has a proposal)",
  `${smart.length} rows`,
);
check(smart.find((r) => r.base.row === 6)?.proposed?.length === 2, "tidy: the pair is proposed as two");
check(
  people.every((p) => !/^(معالي|سعادة|الدكتور|الأستاذ|أ\.|م\.)/.test(p.name)),
  "tidy: names carry no titles",
  people.map((p) => p.name).join(" | "),
);
check(
  people.some((p) => /نائب رئيس الهيئة/.test(p.position ?? "")) && !people.some((p) => /نائب/.test(p.name)),
  "tidy: positions taken out of names",
);
check(
  /ة$/.test(people.find((p) => p.name.includes("نورة"))?.honorific ?? ""),
  "tidy: a feminine title for a woman",
  people.find((p) => p.name.includes("نورة"))?.honorific,
);
check(
  people.every((p) => typeName(p.typeId)),
  "tidy: each person has a category from the event's list",
  people.map((p) => typeName(p.typeId)).join(" | "),
);
const rowDigits = new Map(laid.rows.map((r) => [r.row, D.latinDigits(Object.values(r.cells).join(" ")).replace(/\D/g, "")]));
check(
  smart.every((r) => (r.proposed ?? []).every((p) => !p.phone || rowDigits.get(r.base.row).includes(p.phone.replace(/\D/g, "").slice(-7)))),
  "tidy: every phone comes from its own row",
  people.map((p) => p.phone).filter(Boolean).length + " phones",
);
const logged = (
  await sql(`SELECT kind, request, proposals, cost_micros FROM assistant_request WHERE org_id='${ORG}' ORDER BY created_at`)
)[0];
check(
  logged.length === 2 && logged.every((r) => r[3] > 0),
  "log: both calls logged with their cost",
  JSON.stringify(logged.map((r) => [r[0], r[1], r[3]])),
);
check(
  logged.every((r) => !leaks(String(r[1]) + String(r[2])) && !String(r[1] + r[2]).includes("الافتراضي")),
  "log: no phone or name in the log",
);
console.log(`total: ${(mapSec + tidySec).toFixed(1)} s, $${(map.data.costUsd + tidy.data.costUsd).toFixed(4)} for ${sent.length} rows`);
end();
