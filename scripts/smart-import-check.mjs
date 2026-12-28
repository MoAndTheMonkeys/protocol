import * as D from "../packages/domain/src/index.ts";
import { Client, enrolAuthenticator, firstValue, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const BASE = localBase(process.argv[2]);
const RUN = Date.now().toString(36);
const { check, end } = proofs();
const brief = (r) => `${r.status} ${typeof r.data === "object" ? JSON.stringify(r.data).slice(0, 140) : String(r.data).slice(0, 80)}`;
const sql = localSql(BASE);
const one = (q) => firstValue(sql, q);

const applied = (await sql("SELECT name FROM d1_migrations"))[0].flat();
if (!applied.some((n) => String(n).includes("smart_import"))) {
  console.error(`the Worker at ${BASE} does not have the smart import migration: ${applied.join(", ")}`);
  process.exit(2);
}

const KEYS = [
  ["adminA", "A", "admin"],
  ["managerA", "A", "manager"],
  ["manager2A", "A", "manager"],
  ["coordA", "A", "coordinator"],
  ["clientA", "A", "client"],
  ["adminB", "B", "admin"],
];
const people = {};
for (const [key] of KEYS) {
  const c = new Client(BASE);
  const { email, password } = await signUp(c, `smart-${RUN}-${key}@check.example`.toLowerCase(), `فحص ${key}`);
  people[key] = { c, email, password };
}
const ORG_A = `org_smart_${RUN}_a`;
const ORG_B = `org_smart_${RUN}_b`;
const membersOf = (org) =>
  KEYS.filter(([, o]) => o === org).map(([k, , role]) => ({ email: people[k].email, role, memberId: `mem_${RUN}_${k}` }));
await makeOrganisation(sql, { id: ORG_A, name: "جهة فحص الاستيراد أ", slug: `smart-${RUN}-a`, members: membersOf("A") });
await makeOrganisation(sql, { id: ORG_B, name: "جهة فحص الاستيراد ب", slug: `smart-${RUN}-b`, members: membersOf("B") });
for (const key of ["adminA", "adminB"]) await enrolAuthenticator(people[key].c, people[key].password);
const C = Object.fromEntries(Object.entries(people).map(([k, v]) => [k, v.c]));

async function makeEvent(c, nameAr) {
  const r = await c.call("POST", "/api/events", {
    nameAr,
    startsOn: "2026-12-31",
    venue: "قاعة الفحص",
    sessions: ["الحفل", "العشاء"],
    categories: [{ name: "كبار الشخصيات" }, { name: "الوفود" }, { name: "الضيوف" }],
  });
  if (r.status !== 201 && r.status !== 200) throw new Error(`create event: ${brief(r)}`);
  return r.data.event?.id ?? r.data.id;
}
const EV_A = await makeEvent(C.adminA, `حفل فحص الاستيراد ${RUN}`);
const EV_A2 = await makeEvent(C.adminA, `فعالية مغلقة ${RUN}`);
const EV_B = await makeEvent(C.adminB, `حفل الجهة ب ${RUN}`);

const H = "٠١٢٣٤٥٦٧٨٩";
const hindi = (s) => String(s).replace(/\d/g, (d) => H[Number(d)]);
const grid = [
  ["قائمة فحص (تجريبية)", "", "", "", ""],
  [],
  ["م", "الاسم والمنصب", "الجهة", "الجوال", "البريد"],
  ["كبار الشخصيات", "", "", "", ""],
  ["١", "معالي الدكتور فهد بن سالم الافتراضي - نائب الرئيس", "هيئة تجريبية", hindi("0521239001"), "fahd@check.example"],
  ["٢", "سعادة الأستاذ ناصر بن علي التوضيحي وسعادة الأستاذ سلطان بن فهد التخيلي", "", "0521239002 / 0521239003", ""],
  [],
  ["الوفود", "", "", "", ""],
  ["٣", "أ. منيرة بنت علي الكرتوني", "بنك تجريبي", "0521239004 مكتب", ""],
  ["٤", "عادل بن حمد الوهمي", "", "+966 52 123 9005", ""],
];
const opts = { columnName: (i) => `عمود ${i}`, sectionHeader: "القسم" };
const sample = D.mapSample(grid);
const PHONES = ["0521239001", "521239001", "0521239002", "0521239004", "1239005"];
const leaks = (text) => PHONES.some((p) => D.latinDigits(text).replace(/\D/g, "").includes(p)) || /@check\.example/.test(text);

{
  const me = await C.managerA.call("GET", "/api/me");
  check(me.status === 200 && me.data.branding?.importAiEnabled === false, "switch: off by default in a new organisation", brief(me));
  const cfg = await C.managerA.call("GET", "/api/config");
  check(cfg.data?.importAiConfigured === true, "config: AI for imports can run here (the fake model, on a loopback address)", brief(cfg));
  const off = await C.managerA.call("POST", `/api/events/${EV_A}/smart-import/map`, sample);
  check(
    off.status === 403 &&
      off.data?.error === "import_ai_off" &&
      (await one(`SELECT count(*) FROM assistant_request WHERE org_id='${ORG_A}'`)) === 0,
    "map while off: 403 import_ai_off, nothing logged",
    brief(off),
  );
  const tidyOff = await C.managerA.call("POST", `/api/events/${EV_A}/smart-import/tidy`, { rows: [{ id: 5, cells: { الاسم: "فهد" } }] });
  check(tidyOff.status === 403 && tidyOff.data?.error === "import_ai_off", "tidy while off: 403 import_ai_off", brief(tidyOff));
  const brand = { ...me.data.branding };
  delete brand.importAiEnabled;
  const byManager = await C.managerA.call("PUT", "/api/branding", { ...brand, importAiEnabled: true });
  check(byManager.status === 403, "switch: a manager cannot turn it on (403)", brief(byManager));
  const byCoord = await C.coordA.call("PUT", "/api/branding", { ...brand, importAiEnabled: true });
  check(byCoord.status === 403, "switch: a coordinator cannot turn it on (403)", brief(byCoord));
  const byAdmin = await C.adminA.call("PUT", "/api/branding", { ...brand, importAiEnabled: true });
  check(byAdmin.status === 200 && byAdmin.data.branding?.importAiEnabled === true, "switch: the admin turns it on", brief(byAdmin));
  const keep = await C.adminA.call("PUT", "/api/branding", { ...brand, assistantEnabled: false });
  check(
    keep.status === 200 && keep.data.branding?.importAiEnabled === true,
    "switch: a save that does not name it (the first run's look step) leaves it on",
    brief(keep),
  );
  const me2 = await C.managerA.call("GET", "/api/me");
  check(me2.data.branding?.importAiEnabled === true, "switch: the screens see it on");
  const meB = await C.adminB.call("GET", "/api/me");
  check(meB.data.branding?.importAiEnabled === false, "two organisations: B's switch stays off", brief(meB));
}

for (const k of ["coordA", "clientA"]) {
  const r = await C[k].call("POST", `/api/events/${EV_A}/smart-import/map`, sample);
  check(r.status === 403, `permissions: ${k} cannot map (403)`, brief(r));
  const t = await C[k].call("POST", `/api/events/${EV_A}/smart-import/tidy`, { rows: [{ id: 5, cells: { الاسم: "فهد" } }] });
  check(t.status === 403, `permissions: ${k} cannot tidy (403)`, brief(t));
}
{
  const anon = new Client(BASE);
  const r = await anon.call("POST", `/api/events/${EV_A}/smart-import/map`, sample);
  check(r.status === 401, "permissions: signed out is refused (401)", brief(r));
}

let layout;
{
  const r = await C.managerA.call("POST", `/api/events/${EV_A}/smart-import/map`, sample);
  layout = r.data?.layout;
  check(
    r.status === 200 && Object.values(layout?.columns ?? {}).includes("name"),
    "map: 200 with a layout that has a name column",
    brief(r),
  );
  check(layout?.headerRow === 3 && layout?.sectionRows === true, "map: header row and section rows read", JSON.stringify(layout));
  check(typeof r.data?.costUsd === "number" && r.data.costUsd > 0, "map: the cost comes back for the screen", brief(r));
  const [row] = (
    await sql(
      `SELECT kind, request, proposals, cost_micros, event_id, user_id FROM assistant_request WHERE org_id='${ORG_A}' AND kind='import_map'`,
    )
  )[0];
  check(row?.[0] === "import_map" && row?.[3] > 0 && row?.[4] === EV_A, "map: logged with its kind, event and cost", JSON.stringify(row));
  check(
    row && !leaks(String(row[1]) + String(row[2])) && !String(row[1] + row[2]).includes("الافتراضي"),
    "map: the log holds no phone, email or name",
    `${row?.[1]} | ${String(row?.[2]).slice(0, 120)}`,
  );
}

let tidyRows;
const laid = D.applyLayout(grid, layout, opts);
{
  const alsoHeaders = Object.keys(layout.alsoHolds ?? {})
    .map((c) => laid.headers[Number(c)])
    .filter(Boolean);
  const sent = D.tidyInput(laid.rows, laid.mapping, alsoHeaders);
  check(
    !sent.some((r) => Object.values(r.cells).some(D.leaksContact)),
    "tidy: what the screen sends holds no phone or email",
    JSON.stringify(sent).slice(0, 160),
  );
  const r = await C.managerA.call("POST", `/api/events/${EV_A}/smart-import/tidy`, {
    rows: sent,
    columns: D.tidyColumns(sent, laid.mapping),
  });
  tidyRows = r.data?.rows ?? [];
  check(
    r.status === 200 && tidyRows.map((x) => x.id).join() === sent.map((x) => x.id).join(),
    "tidy: 200, one result per row sent, in order",
    brief(r),
  );
  const pair = tidyRows.find((x) => x.people?.length === 2);
  check(!!pair, "tidy: the pair is split into two people", JSON.stringify(tidyRows.map((x) => x.people?.length)));
  check(
    tidyRows.flatMap((x) => x.people).every((p) => ["", "كبار الشخصيات", "الوفود", "الضيوف"].includes(p.category)),
    "tidy: categories are the event's own",
  );
  check(!leaks(JSON.stringify(tidyRows)), "tidy: no phone or email comes back", JSON.stringify(tidyRows).slice(0, 200));
  const inv = await C.managerA.call("POST", `/api/events/${EV_A}/smart-import/tidy`, {
    rows: [{ id: 9, cells: { "الاسم والمنصب": "ماجد بن سعد التمثيلي FAKE_INVENT" } }],
  });
  check(
    inv.status === 200 && inv.data.rows?.[0]?.noAnswer === true && inv.data.rows[0].guards?.includes("invented_name"),
    "tidy: a name the row does not hold is refused; the row keeps the rules' read",
    brief(inv),
  );
  const logged = await one(`SELECT count(*) FROM assistant_request WHERE org_id='${ORG_A}' AND kind='import_tidy' AND cost_micros > 0`);
  check(logged === 2, "tidy: each call logged with its cost", String(logged));
  const tidyLog = (await sql(`SELECT request || ' ' || proposals FROM assistant_request WHERE org_id='${ORG_A}' AND kind='import_tidy'`))[0]
    .flat()
    .join(" ");
  check(!leaks(tidyLog) && !tidyLog.includes("التوضيحي"), "tidy: the log holds no phone, email or name", tidyLog.slice(0, 160));
}

for (const [word, status, code] of [
  ["FAKE_REFUSE", 502, "refused"],
  ["FAKE_SLOW", 504, "timeout"],
  ["FAKE_ERROR", 502, "upstream"],
]) {
  const s = { rows: [...sample.rows.slice(0, 3), { r: 99, cells: ["٥", `فهد ${word}`, "", "", ""] }] };
  const r = await C.managerA.call("POST", `/api/events/${EV_A}/smart-import/map`, s);
  check(r.status === status && r.data?.error === code, `fail-safe: map ${code} answers ${status} ${code}`, brief(r));
  const t = await C.managerA.call("POST", `/api/events/${EV_A}/smart-import/tidy`, { rows: [{ id: 4, cells: { الاسم: `فهد ${word}` } }] });
  check(t.status === status && t.data?.error === code, `fail-safe: tidy ${code} answers ${status} ${code}`, brief(t));
}
{
  const logged = await one(
    `SELECT count(*) FROM assistant_request WHERE org_id='${ORG_A}' AND proposals LIKE '%"error"%' AND cost_micros = 0`,
  );
  check(logged === 6, "fail-safe: failed calls are logged with their code and no cost", String(logged));
  const big = await C.managerA.call("POST", `/api/events/${EV_A}/smart-import/tidy`, {
    rows: Array.from({ length: 101 }, (_, i) => ({ id: i + 1, cells: { الاسم: "فهد" } })),
  });
  check(big.status === 400 && big.data?.error === "bad_request", "fail-safe: more than 100 rows is refused (400)", brief(big));
  const many = await C.managerA.call("POST", `/api/events/${EV_A}/smart-import/map`, {
    rows: Array.from({ length: 16 }, (_, i) => ({ r: i + 1, cells: ["x"] })),
  });
  check(many.status === 400, "fail-safe: a sample over 15 rows is refused (400)", brief(many));
  const junk = await C.managerA.call("POST", `/api/events/${EV_A}/smart-import/map`, { rows: "x" });
  check(junk.status === 400, "fail-safe: a malformed sample is refused (400)", brief(junk));
  await sql(`UPDATE event SET status='closed' WHERE id='${EV_A2}'`);
  const closed = await C.managerA.call("POST", `/api/events/${EV_A2}/smart-import/map`, sample);
  check(
    closed.status === 409 && closed.data?.error === "event_closed",
    "fail-safe: a closed event takes no import, AI or not (409)",
    brief(closed),
  );
  const rules = laid.rows.map((r) => D.mapRow(r.cells, laid.mapping, r.row, { types: [], sessions: [] }));
  const commit = await C.managerA.call("POST", `/api/events/${EV_A2}/import`, {
    fileName: "check.xlsx",
    mapping: laid.mapping,
    rows: rules.map((r) => ({ name: r.name })),
  });
  check(commit.status === 409, "fail-safe: (the closed event refuses the commit too)", brief(commit));
}

{
  const r = await C.adminB.call("POST", `/api/events/${EV_A}/smart-import/map`, sample);
  check(r.status === 404, "two organisations: B cannot map A's event (404)", brief(r));
  const t = await C.adminB.call("POST", `/api/events/${EV_A}/smart-import/tidy`, { rows: [{ id: 5, cells: { الاسم: "فهد" } }] });
  check(t.status === 404, "two organisations: B cannot tidy A's event (404)", brief(t));
  const own = await C.adminB.call("POST", `/api/events/${EV_B}/smart-import/map`, sample);
  check(
    own.status === 403 && own.data?.error === "import_ai_off",
    "two organisations: B's own event answers import_ai_off (B's switch is off)",
    brief(own),
  );
  const usageB = await C.adminB.call("GET", "/api/assistant/usage");
  check(
    usageB.status === 200 && usageB.data.requests === 0 && usageB.data.spentUsd === 0,
    "two organisations: B's usage meter shows none of A's calls",
    brief(usageB),
  );
}

{
  const ev = (await C.managerA.call("GET", `/api/events/${EV_A}`)).data.event;
  const ctx = { types: ev.types, sessions: ev.sessions, details: ev.details ?? [] };
  const byId = new Map(tidyRows.map((r) => [r.id, r]));
  const smart = laid.rows.map((r) =>
    D.proposeRow(D.mapRow(r.cells, laid.mapping, r.row, ctx), byId.get(r.row), r.cells, laid.mapping, ctx),
  );
  const chosen = D.chooseRows(smart, () => true);
  const rows = chosen
    .filter((r) => !r.problems.length)
    .map((r) => ({
      honorific: r.honorific || null,
      name: r.name,
      position: r.position || null,
      entity: r.entity || null,
      phone: r.phone || null,
      email: r.email || null,
      typeId: r.typeId,
      status: r.status,
      sessionId: r.sessionId,
      seats: r.seats,
      stars: r.stars,
      notes: r.notes || null,
    }));
  check(
    rows.length === 5 && rows.filter((r) => r.phone).length === 5,
    "import: the pair became two rows, each with its own phone",
    JSON.stringify(rows.map((r) => [r.name, r.phone])),
  );
  const r = await C.managerA.call("POST", `/api/events/${EV_A}/import`, {
    fileName: "check.xlsx",
    mapping: laid.mapping,
    rows,
    summary: { ai: { layout: "ai", tidied: laid.rows.length } },
  });
  check(r.status === 201 && r.data.added === 5, "import: commits (201) with every row", brief(r));
  const names = (await sql(`SELECT honorific, name, type_id FROM guest WHERE event_id='${EV_A}' AND deleted_at IS NULL ORDER BY name`))[0];
  check(
    names.every((n) => n[1] && !/معالي|سعادة|الأستاذ/.test(n[1]) && n[2]),
    "import: names without titles, titles kept apart, categories set",
    JSON.stringify(names),
  );
  const job = await one(`SELECT summary FROM import_job WHERE id='${r.data.jobId}'`);
  check(
    String(job).includes('"ai"') && !leaks(String(job)),
    "import: the job records that AI helped, in counts only",
    String(job).slice(0, 160),
  );
  const undo = await C.managerA.call("POST", `/api/imports/${r.data.jobId}/undo`, {});
  check(undo.status === 200 && undo.data.removed === 5, "undo: the whole import is removed", brief(undo));
  const left = await one(`SELECT count(*) FROM guest WHERE event_id='${EV_A}' AND deleted_at IS NULL`);
  check(left === 0, "undo: nothing of it is left on the list", String(left));
}

{
  let last;
  let n = 0;
  for (let i = 0; i < 45; i++) {
    last = await C.manager2A.call("POST", `/api/events/${EV_A}/smart-import/map`, sample);
    if (last.status !== 200) break;
    n++;
  }
  check(
    n === 40 && last.status === 429 && last.data?.error === "rate_limited",
    "rate limit: one user gets 40 calls in ten minutes, then 429 rate_limited",
    `${n} then ${brief(last)}`,
  );
  const other = await C.managerA.call("POST", `/api/events/${EV_A}/smart-import/map`, sample);
  check(other.status === 200, "rate limit: another user of the same organisation still gets through", brief(other));
}

{
  const usage = await C.adminA.call("GET", "/api/assistant/usage");
  check(
    usage.status === 200 && usage.data.spentUsd > 0 && usage.data.requests >= 40,
    "cap: the usage meter counts the import calls",
    brief(usage),
  );
  const spent = await one(`SELECT coalesce(sum(cost_micros),0) FROM assistant_request WHERE org_id='${ORG_A}'`);
  await sql(`UPDATE branding SET assistant_cap_micros=${Number(spent) + 100000} WHERE org_id='${ORG_A}'`);
  const before = await one(`SELECT count(*) FROM assistant_request WHERE org_id='${ORG_A}'`);
  const r = await C.managerA.call("POST", `/api/events/${EV_A}/smart-import/map`, sample);
  check(r.status === 429 && r.data?.error === "monthly_cap", "cap: at the cap, map answers 429 monthly_cap", brief(r));
  const t = await C.managerA.call("POST", `/api/events/${EV_A}/smart-import/tidy`, { rows: [{ id: 5, cells: { الاسم: "فهد" } }] });
  check(t.status === 429 && t.data?.error === "monthly_cap", "cap: at the cap, tidy answers 429 monthly_cap", brief(t));
  const after = await one(`SELECT count(*) FROM assistant_request WHERE org_id='${ORG_A}'`);
  check(after === before, "cap: a refused call leaves no log row behind", `${before} then ${after}`);
  const find = await C.adminA.call("POST", "/api/assistant/find", { request: "أعضاء مجلس تجريبي" });
  check(
    find.status === 403 || find.status === 429,
    "cap: the assistant shares the cap (its own switch answers first: off here)",
    brief(find),
  );
}

end();
