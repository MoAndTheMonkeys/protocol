import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { DEFAULT_BRANDING, nameKey, normalizePhone } from "../../packages/domain/src/index.ts";
import {
  SAMPLE_EVENT,
  SAMPLE_NAMES,
  SAMPLE_SESSIONS as SESSIONS,
  SAMPLE_TYPES as TYPES,
  makeSampleGuests as makeGuests,
  sampleRng as rng,
} from "../../packages/domain/src/sample.ts";

const { ENTITIES, FAMILIES, FATHERS, MEN, WOMEN } = SAMPLE_NAMES;

const ORG = "org_demo";
export const DEMO_EVENT = "ev_demo_wedding";
const EVENT = DEMO_EVENT;
const USUAL_WEDDING_DATE = "2026-12-24";
const KEEP_MEMBER_PREFIX = "mem_keep_";
export const ACCOUNTS = [
  { key: "admin", email: "admin@demo.example", name: "هند التجريبية", role: "admin" },
  { key: "manager", email: "manager@demo.example", name: "لمى القصصي", role: "manager" },
  { key: "coordinator", email: "coordinator@demo.example", name: "ريم النموذجي", role: "coordinator" },
  {
    key: "coordinator2",
    email: "coordinator2@demo.example",
    name: "سلمان المثالي",
    role: "coordinator",
  },
  { key: "door", email: "door@demo.example", name: "مازن المختلق", role: "door" },
  { key: "client", email: "client@demo.example", name: "مكتب العميل", role: "client" },
];
export const sqlValue = (v) =>
  v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
const q = sqlValue;
export const hindi = (s) => String(s).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
export const inventedName = (pick, female) => `${pick(female ? WOMEN : MEN)} ${female ? "بنت" : "بن"} ${pick(FATHERS)} ${pick(FAMILIES)}`;

const userId = (key) => `(SELECT id FROM "user" WHERE email = ${q(ACCOUNTS.find((a) => a.key === key).email)})`;

export function demoSql({ invitations = false, weddingDate = USUAL_WEDDING_DATE } = {}) {
  const now = Date.now();
  const H = 3_600_000;
  const r = rng(11);
  const lines = [];
  const add = (s) => lines.push(s);

  for (const t of [
    "activity",
    "import_job",
    "assistant_request",
    "support_message",
    "support_thread",
    "guest",
    "person",
    "guest_type",
    "event_detail",
    "event_session",
    "event",
    "guest_category",
    "guest_detail",
    "event_kind",
    "org_settings",
  ])
    add(`DELETE FROM ${t} WHERE org_id = ${q(ORG)};`);
  add(`DELETE FROM invitation WHERE organization_id = ${q(ORG)};`);
  add(`DELETE FROM "user" WHERE email LIKE 'invitee-%@demo.example';`);
  add(`DELETE FROM member WHERE organization_id = ${q(ORG)} AND id NOT LIKE '${KEEP_MEMBER_PREFIX}%';`);
  add(
    `INSERT OR IGNORE INTO organization (id, name, slug, logo, created_at, metadata) VALUES (${q(ORG)}, 'جهة تجريبية', 'demo', NULL, ${now}, NULL);`,
  );
  add(
    `INSERT INTO org_settings (org_id, status_words, tentative_on, setup, updated_at) VALUES (${q(ORG)}, '{}', 1, '{"wizard":"done","steps":{},"hidden":true}', ${now});`,
  );
  add(
    `INSERT OR REPLACE INTO branding (org_id, name_ar, name_en, logo, primary_color, secondary_color, assistant_enabled, updated_at) VALUES (${q(ORG)}, 'بروتوكول', 'Protocol', NULL, ${q(DEFAULT_BRANDING.primary)}, ${q(DEFAULT_BRANDING.secondary)}, 1, ${now});`,
  );
  add(`UPDATE "user" SET email_verified = 1 WHERE email IN (${ACCOUNTS.map((a) => q(a.email)).join(", ")});`);
  for (const a of ACCOUNTS) {
    add(
      `INSERT INTO member (id, organization_id, user_id, role, created_at) SELECT ${q(`mem_demo_${a.key}`)}, ${q(ORG)}, id, ${q(a.role)}, ${now} FROM "user" WHERE email = ${q(a.email)};`,
    );
  }

  add(
    `INSERT INTO event (id, org_id, name_ar, name_en, starts_on, venue, status, is_sample, created_by, created_at, updated_at) VALUES (${q(EVENT)}, ${q(ORG)}, 'حفل زفاف (تجريبي)', 'Wedding (demo)', ${q(weddingDate)}, ${q(SAMPLE_EVENT.venue)}, 'active', 1, ${userId("admin")}, ${now - 9 * 24 * H}, ${now - 9 * 24 * H});`,
  );
  const sessionIds = SESSIONS.map((_, i) => `ses_demo_${i + 1}`);
  SESSIONS.forEach((name, i) =>
    add(
      `INSERT INTO event_session (id, org_id, event_id, name, starts_at, sort) VALUES (${q(sessionIds[i])}, ${q(ORG)}, ${q(EVENT)}, ${q(name)}, ${q(SAMPLE_EVENT.sessionTimes[i])}, ${i});`,
    ),
  );
  const typeIds = Object.fromEntries(TYPES.map((tp) => [tp.key, `typ_demo_${tp.key}`]));
  TYPES.forEach((tp, i) =>
    add(
      `INSERT INTO guest_category (id, org_id, name, color, sort, created_at, updated_at) VALUES (${q(`cat_demo_${tp.key}`)}, ${q(ORG)}, ${q(tp.name)}, ${q(tp.color)}, ${i}, ${now}, ${now});`,
    ),
  );
  TYPES.forEach((tp, i) =>
    add(
      `INSERT INTO guest_type (id, org_id, event_id, category_id, name, color, sort, enabled) VALUES (${q(typeIds[tp.key])}, ${q(ORG)}, ${q(EVENT)}, ${q(`cat_demo_${tp.key}`)}, ${q(tp.name)}, ${q(tp.color)}, ${i}, 1);`,
    ),
  );

  const coordinators = ACCOUNTS.filter((a) => a.role === "coordinator");
  const guestRows = [];
  const activityRows = [];
  let n = 0;
  const notesPool = ["يحضر مع مرافق", "يفضل التواصل مساء", "طلب موقفا قريبا", "يصل متأخرا", "مرافقه سائق خاص"];
  for (const g of makeGuests(7)) {
    n++;
    const id = `gst_demo_${String(n).padStart(3, "0")}`;
    const created = now - Math.round((4 + r() * 5) * 24 * H);
    let updated = created;
    let updatedBy = ACCOUNTS[0].name;
    let version = 1;
    const sessionId = g.session === null ? null : sessionIds[g.session];
    const notes = r() < 0.08 ? notesPool[Math.floor(r() * notesPool.length)] : null;
    if (g.status !== "not_called") {
      const by = coordinators[r() < 0.7 ? 0 : 1];
      const at = n % 23 === 0 ? now - Math.round(r() * 0.5 * H) : now - Math.round(r() * r() * 72 * H) - 30 * 60_000;
      activityRows.push([id, by, "status", "not_called", g.status, at]);
      version++;
      updated = at;
      updatedBy = by.name;
      if (g.status === "confirmed" && sessionId) {
        activityRows.push([id, by, "sessionId", null, sessionId, at + 20_000]);
        version++;
        updated = at + 20_000;
      }
      if (g.status === "confirmed" && g.seats > 2) {
        activityRows.push([id, by, "seats", "1", String(g.seats), at + 40_000]);
        version++;
        updated = at + 40_000;
      }
    }
    guestRows.push(
      `(${[id, ORG, EVENT, g.honorific, g.name, nameKey(g.name), g.position, g.entity, normalizePhone(g.phone), null, typeIds[g.type], g.status, sessionId, g.seats, g.stars, notes, g.status === "not_called" ? null : "phone", null, version, null, created, updated, updatedBy].map(q).join(", ")})`,
    );
  }
  const cols =
    "(id, org_id, event_id, honorific, name, name_key, position, entity, phone, email, type_id, status, session_id, seats, stars, notes, answer_via, import_job_id, version, deleted_at, created_at, updated_at, updated_by)";
  for (let i = 0; i < guestRows.length; i += 40) add(`INSERT INTO guest ${cols} VALUES\n${guestRows.slice(i, i + 40).join(",\n")};`);

  let k = 0;
  const actRows = activityRows.map(
    ([gid, by, field, oldV, newV, at]) =>
      `(${[`act_demo_${String(++k).padStart(4, "0")}`, ORG, EVENT, gid].map(q).join(", ")}, ${userId(by.key)}, ${[by.name, "update", field, oldV, newV, at].map(q).join(", ")})`,
  );
  for (let i = 0; i < actRows.length; i += 40) {
    add(
      `INSERT INTO activity (id, org_id, event_id, guest_id, user_id, user_name, action, field, old_value, new_value, at) VALUES\n${actRows.slice(i, i + 40).join(",\n")};`,
    );
  }

  const ISO = "org_iso_check";
  for (const t of [
    "guest",
    "person",
    "guest_type",
    "event_detail",
    "event_session",
    "event",
    "guest_category",
    "guest_detail",
    "event_kind",
    "org_settings",
  ])
    add(`DELETE FROM ${t} WHERE org_id = ${q(ISO)};`);
  add(
    `INSERT OR IGNORE INTO organization (id, name, slug, logo, created_at, metadata) VALUES (${q(ISO)}, 'جهة أخرى (فحص العزل)', 'iso-check', NULL, ${now}, NULL);`,
  );
  add(
    `INSERT INTO event (id, org_id, name_ar, status, created_at, updated_at) VALUES ('ev_iso_check', ${q(ISO)}, 'فعالية جهة أخرى (فحص)', 'active', ${now}, ${now});`,
  );
  add(
    `INSERT INTO guest (id, org_id, event_id, name, name_key, phone, status, seats, stars, version, created_at, updated_at) VALUES ('gst_iso_check', ${q(ISO)}, 'ev_iso_check', 'ضيف جهة أخرى', ${q(nameKey("ضيف جهة أخرى"))}, '0520999999', 'not_called', 1, 0, 1, ${now}, ${now});`,
  );

  if (invitations) {
    for (const t of ["message", "send_batch", "do_not_message", "channel_connection", "fake_outbox"])
      add(`DELETE FROM ${t} WHERE org_id IN (${q(ORG)}, ${q(ISO)});`);
    add(`DELETE FROM hit_counter;`);
    const isoToken = "isocheck-token-local-only-0001";
    const isoHash = createHash("sha256").update(isoToken).digest("hex");
    add(
      `INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, ref, dedupe_key, to_key, state, created_at, sent_at) VALUES ('msg_iso_check', ${q(ISO)}, 'ev_iso_check', 'gst_iso_check', 'out', 'whatsapp', 'invitation', 'fake', 'isocheckref0000000001', 'invitation:whatsapp:gst_iso_check', '966520999999', 'sent', ${now}, ${now});`,
    );
    add(
      `INSERT INTO answer_token (id, org_id, event_id, guest_id, message_id, token_hash, seats_max, created_at) VALUES ('tok_iso_check', ${q(ISO)}, 'ev_iso_check', 'gst_iso_check', 'msg_iso_check', ${q(isoHash)}, 1, ${now});`,
    );
    const closedToken = "closedcheck-token-local-only-0001";
    const closedHash = createHash("sha256").update(closedToken).digest("hex");
    add(
      `INSERT INTO event (id, org_id, name_ar, status, created_at, updated_at) VALUES ('ev_closed_check', ${q(ORG)}, 'فعالية مغلقة (فحص)', 'closed', ${now}, ${now});`,
    );
    add(
      `INSERT INTO guest (id, org_id, event_id, name, name_key, phone, status, seats, stars, version, created_at, updated_at) VALUES ('gst_closed_check', ${q(ORG)}, 'ev_closed_check', 'ضيف فعالية مغلقة', ${q(nameKey("ضيف فعالية مغلقة"))}, '0520999998', 'not_called', 2, 0, 1, ${now}, ${now});`,
    );
    add(
      `INSERT INTO answer_token (id, org_id, event_id, guest_id, token_hash, seats_max, created_at) VALUES ('tok_closed_check', ${q(ORG)}, 'ev_closed_check', 'gst_closed_check', ${q(closedHash)}, 2, ${now});`,
    );
  }

  const migration = readFileSync(new URL("../../packages/db/migrations/0007_people.sql", import.meta.url), "utf8");
  add(migration.slice(migration.indexOf("-- Backfill")).trim());

  return {
    sql: lines.join("\n") + "\n",
    summary: `${guestRows.length} guests, ${activityRows.length} history rows, ${lines.length} statements`,
  };
}

export function writeSql(out, invitations) {
  if (!out) throw new Error("out dir required");
  mkdirSync(out, { recursive: true });
  const { sql, summary } = demoSql({ invitations });
  writeFileSync(join(out, "seed.sql"), sql, "utf8");
  console.log(`seed.sql: ${summary}`);
}

export function writeSheet(out) {
  if (!out) throw new Error("out dir required");
  mkdirSync(out, { recursive: true });
  const require = createRequire(new URL("../../apps/web/package.json", import.meta.url));
  const XLSX = require("xlsx");
  const existing = makeGuests(7);
  const r = rng(23);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const usedKeys = new Set(existing.map((g) => nameKey(g.name)));
  const phoneStyles = [
    (p) => p,
    (p) => `+966 ${p.slice(1, 3)} ${p.slice(3, 6)} ${p.slice(6)}`,
    (p) => `966${p.slice(1)}`,
    hindi,
    (p) => `${p.slice(1, 3)} ${p.slice(3, 6)} ${p.slice(6)}`,
    (p) => `${p.slice(0, 4)}-${p.slice(4, 7)}-${p.slice(7)}`,
  ];
  const titles = ["د. ", "م/ ", "أ. ", "الدكتور ", "الأستاذ ", "", "", "", "المهندس ", "سعادة "];
  const counts = ["1", "2", "شخصان", "مقعدان", "3", "ثلاثة", "", "1", "4", "٢"];
  const answers = ["مؤكد", "تم التأكيد", "اعتذر", "لم يرد", "", "", "سيحضر", "مؤكد", "لم يتم التواصل"];
  const kinds = ["أهل العروس", "أهل العروس", "الأصدقاء والزملاء", "كبار الشخصيات", "أهل العريس", ""];
  const jobs = ["", "", "مدير مشاريع", "استشاري", "رجل أعمال", "معلم", "طبيب أسنان", "محامٍ"];
  const rows = [];
  let phone = 900;
  for (let i = 0; i < 34; i++) {
    const female = r() < 0.4;
    let name;
    do name = inventedName(pick, female);
    while (usedKeys.has(nameKey(name)));
    usedKeys.add(nameKey(name));
    const title = female ? pick(["د. ", "أ. ", "", "", "الدكتورة "]) : pick(titles);
    const p = `0520${String(100000 + phone++).slice(-6)}`;
    rows.push([
      title + name,
      pick(jobs),
      r() < 0.3 ? pick(ENTITIES) : "",
      pick(phoneStyles)(p),
      pick(kinds),
      pick(counts),
      pick(answers),
      r() < 0.15 ? "قريب العروس" : "",
    ]);
  }
  const respell = (s) =>
    s
      .replace(/ة(?=\s|$)/g, "ه")
      .replace(/إ/g, "ا")
      .replace(/أ/g, "ا")
      .replace(" بن ", " ابن ");
  for (const idx of [12, 31, 47, 66, 90, 121, 150]) {
    const g = existing[idx];
    const byPhone = idx % 2 === 0;
    rows.push([
      `${g.honorific ? g.honorific + " " : ""}${byPhone ? g.name : respell(g.name)}`,
      g.position ?? "",
      g.entity ?? "",
      byPhone ? phoneStyles[1](g.phone) : "",
      "",
      pick(counts),
      pick(answers),
      "",
    ]);
  }
  rows.splice(9, 0, [...rows[3]]);
  rows.push(["", "", "", "0520 777 123", "أهل العروس", "2", "", "بدون اسم"]);
  rows.push(["؟", "", "", "", "", "", "", ""]);
  rows.push([`أ. ${pick(MEN)} بن ${pick(FATHERS)} التعليمي`, "", "", "12345", "", "٧٥٠", "", "عدد غير منطقي"]);
  const sheet = [
    ["كشف مدعوي أهل العروس - النسخة الأخيرة (تجريبي)"],
    [],
    ["م", "الاسم الكامل", "المسمى الوظيفي", "جهة العمل", "رقم الجوال", "التصنيف", "عدد الحضور", "الرد", "ملاحظات"],
    ...rows.map((row, i) => [i + 1, ...row]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(sheet);
  ws["!cols"] = [5, 34, 18, 22, 18, 16, 10, 12, 16].map((w) => ({ wch: w }));
  ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 8 } }];
  const notes = XLSX.utils.aoa_to_sheet([["ملاحظات العائلة"], ["الرجاء مراجعة الأسماء قبل الإرسال"]]);
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, "المدعوين");
  XLSX.utils.book_append_sheet(wb, notes, "ملاحظات");
  XLSX.writeFile(wb, join(out, "messy-guest-list-demo.xlsx"));

  const logo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" rx="56" fill="#0F5C4D"/><circle cx="120" cy="104" r="52" fill="none" stroke="#E9C46A" stroke-width="10"/><path d="M92 104c0-18 12-30 28-30s28 12 28 30" fill="none" stroke="#E9C46A" stroke-width="10" stroke-linecap="round"/><circle cx="120" cy="104" r="10" fill="#E9C46A"/><text x="120" y="200" text-anchor="middle" font-family="Tahoma, sans-serif" font-size="30" font-weight="700" fill="#fff">دار النموذج</text></svg>\n`;
  writeFileSync(join(out, "demo-client-logo.svg"), logo, "utf8");
  console.log(
    `messy sheet: ${rows.length} rows (34 new, 7 already on the list, 1 twice in the file, 3 that cannot be imported); logo written`,
  );
}
