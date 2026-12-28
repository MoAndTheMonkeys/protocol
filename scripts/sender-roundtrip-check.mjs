import { createHash, randomBytes } from "node:crypto";
import { Client, enrolAuthenticator, firstValue, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const BASE = localBase(process.argv[2]);
const RUN = Date.now().toString(36);
const proof = proofs();
const maskNumbers = (s) => String(s).replace(/\d{7,}/g, (m) => `${"x".repeat(m.length - 4)}${m.slice(-4)}`);
const check = (ok, what, detail = "") => proof.check(ok, what, maskNumbers(detail));
const brief = (r) => `${r.status} ${typeof r.data === "object" ? JSON.stringify(r.data).slice(0, 160) : String(r.data).slice(0, 80)}`;
const sql = localSql(BASE);
const one = (q) => firstValue(sql, q);

const applied = (await sql("SELECT name FROM d1_migrations"))[0].flat();
if (!applied.some((n) => String(n).includes("sender_roundtrip"))) {
  console.error(`the Worker at ${BASE} does not have the sender round trip migration: ${applied.join(", ")}`);
  process.exit(2);
}

const KEYS = [
  ["adminA", "A", "admin"],
  ["manager", "A", "manager"],
  ["managerN", "A", "manager"],
  ["coord", "A", "coordinator"],
  ["client", "A", "client"],
  ["adminB", "B", "admin"],
];
const people = {};
for (const [key] of KEYS) {
  const c = new Client(BASE);
  const { email, password } = await signUp(c, `sender-${RUN}-${key}@check.example`.toLowerCase(), `فحص ${key}`);
  people[key] = { c, email, password };
}
const ORG_A = `org_snd_${RUN}_a`;
const ORG_B = `org_snd_${RUN}_b`;
const MEM = (k) => `mem_snd_${RUN}_${k}`;
const membersOf = (org) => KEYS.filter(([, o]) => o === org).map(([k, , role]) => ({ email: people[k].email, role, memberId: MEM(k) }));
await makeOrganisation(sql, { id: ORG_A, name: "جهة فحص جهة الإرسال أ", slug: `snd-${RUN}-a`, members: membersOf("A") });
await makeOrganisation(sql, { id: ORG_B, name: "جهة فحص جهة الإرسال ب", slug: `snd-${RUN}-b`, members: membersOf("B") });
for (const key of ["adminA", "adminB"]) await enrolAuthenticator(people[key].c, people[key].password);
const C = Object.fromEntries(Object.entries(people).map(([k, v]) => [k, v.c]));
const { adminA, manager, managerN, coord, client, adminB } = C;
const anon = new Client(BASE);

async function newEvent(c, nameAr) {
  const r = await c.call("POST", "/api/events", {
    nameAr,
    startsOn: "2026-12-31",
    venue: "قاعة الفحص",
    sessions: ["الاستقبال"],
    categories: [{ name: "كبار الشخصيات" }],
  });
  if (r.status !== 201) throw new Error(`create ${nameAr}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.id;
}
async function addGuest(c, eventId, body) {
  const r = await c.call("POST", `/api/events/${eventId}/guests`, body);
  if (r.status !== 201) throw new Error(`add guest: ${r.status} ${JSON.stringify(r.data).slice(0, 100)}`);
  return r.data.guest;
}
const guestRow = async (id) => {
  const [rows] = await sql(`SELECT status, answer_via, needs_call_at, version FROM guest WHERE id = '${id}'`);
  const [status, answerVia, needsCallAt, version] = rows[0] ?? [];
  return { status, answerVia, needsCallAt, version };
};

const E1 = await newEvent(adminA, "فحص جهة الإرسال: الحفل");
const E2 = await newEvent(adminA, "فحص جهة الإرسال: فعالية ثانية");
const EC = await newEvent(adminA, "فحص جهة الإرسال: فعالية ستغلق");
const EB = await newEvent(adminB, "فحص جهة الإرسال: جهة أخرى");
{
  const r = await adminA.call("PUT", `/api/members/${MEM("managerN")}/events`, { events: [E2] });
  check(r.status === 200, "setup: an admin narrows a manager to the second event only", brief(r));
}

const N = (i) => `0520998${String(i).padStart(3, "0")}`;
const W = (i) => `966520998${String(i).padStart(3, "0")}`;
const G = {};
G.g1 = await addGuest(adminA, E1, { honorific: "الأستاذ", name: "سالم التجريبي", phone: N(1), seats: 2 });
G.g2 = await addGuest(adminA, E1, { name: "نورة التجريبية", phone: N(2) });
G.g3 = await addGuest(adminA, E1, { name: "خالد التجريبي", phone: N(3) });
G.g4 = await addGuest(adminA, E1, { name: "ريم التجريبية", phone: N(4) });
G.g5 = await addGuest(adminA, E1, { name: "فهد التجريبي", phone: N(5) });
G.g6 = await addGuest(adminA, E1, { name: "منى التجريبية" });
G.g7 = await addGuest(adminA, E1, { name: "طلال التجريبي", phone: N(7) });
G.g8 = await addGuest(adminA, E1, { name: "هند التجريبية", phone: N(8), seats: 3 });
G.g9 = await addGuest(adminA, E1, { name: "بدر التجريبي", phone: N(9) });
G.g10 = await addGuest(adminA, E1, { name: "عمر التجريبي", phone: N(10) });
const ALL = Object.values(G).map((g) => g.id);
await sql(
  `INSERT INTO do_not_message (id, org_id, key_kind, key, source, created_at) VALUES ('dnm_${RUN}', '${ORG_A}', 'phone', '${W(7)}', 'team', ${Date.now()});`,
);
const GC = await addGuest(adminA, EC, { name: "ضيف الفعالية المغلقة", phone: N(50) });
const GB = await addGuest(adminB, EB, { name: "ضيف الجهة الأخرى", phone: N(60) });

const EXPORT = (ev) => `/api/events/${ev}/sender-export`;
const STEP = (ev, exportId, step) => `/api/events/${ev}/sender-exports/${exportId}/${step}`;
const EXPORT_STEPS = ["handoff", "cancel"];
const handoffOf = async (c, ev, exportId) =>
  (await c.call("GET", `/api/events/${ev}/sends`)).data?.sends?.find((x) => x.id === exportId)?.handoff;
const outsideOf = async (ev) =>
  ((await coord.call("GET", `/api/events/${ev}/messages`)).data?.messages ?? []).filter((m) => m.channel === "outside");
const pause = () => new Promise((r) => setTimeout(r, 20));
const PREVIEW = (ev) => `/api/events/${ev}/answer-imports/preview`;
const COMMIT = (ev) => `/api/events/${ev}/answer-imports`;
async function saveReviewed(client, ev, sheet, preview) {
  const reviewed = preview ?? (await client.call("POST", PREVIEW(ev), { rows: sheet.rows, mapping: sheet.mapping }));
  return client.call("POST", COMMIT(ev), { ...sheet, previewToken: reviewed.data?.previewToken });
}
const exportBody = { guestIds: [G.g1.id], links: true, lang: "ar" };
const arRows = (list) =>
  list.map(([phone, name, answer, delivery], i) => ({
    م: String(i + 1),
    "رقم الجوال": phone,
    الاسم: name,
    الرد: answer,
    "حالة الإرسال": delivery,
  }));
const AR_MAP = { م: "ignore", "رقم الجوال": "phone", الاسم: "name", الرد: "answer", "حالة الإرسال": "delivery" };
const tiny = { rows: arRows([[W(1), "سالم التجريبي", "نعم", ""]]), mapping: AR_MAP };
for (const [who, c] of [
  ["coordinator", coord],
  ["client", client],
]) {
  check((await c.call("POST", EXPORT(E1), exportBody)).status === 403, `${who}: may not export for the sender`);
  check((await c.call("POST", PREVIEW(E1), tiny)).status === 403, `${who}: may not preview the sender's answers`);
  check((await c.call("POST", COMMIT(E1), tiny)).status === 403, `${who}: may not commit the sender's answers`);
  check((await c.call("POST", `${COMMIT(E1)}/x1/undo`, {})).status === 403, `${who}: may not undo an answers import`);
  for (const step of EXPORT_STEPS)
    check((await c.call("POST", STEP(E1, "x1", step), {})).status === 403, `${who}: may not ${step} a sender export`);
  check((await c.call("GET", "/api/answer-words")).status === 403, `${who}: may not read the answer words`);
  check(
    (await c.call("PUT", "/api/answer-words", { words: { confirmed: ["x"] } })).status === 403,
    `${who}: may not change the answer words`,
  );
}
check((await anon.call("POST", EXPORT(E1), exportBody)).status === 401, "signed out: export refused");
check((await anon.call("POST", PREVIEW(E1), tiny)).status === 401, "signed out: preview refused");
check((await manager.call("GET", "/api/answer-words")).status === 200, "manager: reads the answer words");
check(
  (await manager.call("PUT", "/api/answer-words", { words: { confirmed: ["x"] } })).status === 403,
  "manager: may not change the answer words (admins only)",
);
{
  const r = await managerN.call("POST", EXPORT(E1), exportBody);
  check(r.status === 404, "a manager narrowed to another event: export of this event answers 404", brief(r));
  check((await managerN.call("POST", PREVIEW(E1), tiny)).status === 404, "a narrowed manager: preview answers 404");
  check((await managerN.call("POST", COMMIT(E1), tiny)).status === 404, "a narrowed manager: commit answers 404");
  check((await managerN.call("GET", COMMIT(E1))).status === 404, "a narrowed manager: the import list answers 404");
  for (const step of EXPORT_STEPS)
    check((await managerN.call("POST", STEP(E1, "x1", step), {})).status === 404, `a narrowed manager: ${step} of an export answers 404`);
  const g2 = await addGuest(adminA, E2, { name: "ضيف الفعالية الثانية", phone: N(20) });
  const ok = await managerN.call("POST", EXPORT(E2), { guestIds: [g2.id], links: false, lang: "ar" });
  check(ok.status === 201 && ok.data?.rows?.length === 1, "a narrowed manager: exports their own event", brief(ok));
}
check((await adminB.call("POST", EXPORT(E1), exportBody)).status === 404, "another organisation's admin: export of this event answers 404");
check((await adminB.call("POST", PREVIEW(E1), tiny)).status === 404, "another organisation's admin: preview answers 404");
{
  const r = await adminB.call("POST", EXPORT(EB), { guestIds: [G.g1.id, GB.id], links: false, lang: "ar" });
  check(
    r.status === 201 && r.data?.rows?.length === 1 && r.data?.skipped?.notFound === 1 && !r.text.includes("سالم"),
    "another organisation: its own export never carries this organisation's guest",
    brief(r),
  );
}

const exp = await manager.call("POST", EXPORT(E1), { guestIds: ALL, links: true, lang: "ar" });
check(exp.status === 201, "manager: export with links (201)", brief(exp));
const rows = exp.data?.rows ?? [];
check(
  rows.length === 8 && exp.data?.skipped?.noPhone === 1 && exp.data?.skipped?.stopped === 1,
  "the sheet leaves out the guest without a number and the 'do not message' guest",
  JSON.stringify(exp.data?.skipped),
);
check(!rows.some((r) => r.name === "طلال التجريبي") && !exp.text.includes(W(7)), "no 'do not message' guest in the sheet");
const r1 = rows.find((r) => r.name === "سالم التجريبي");
check(
  r1?.phone === W(1) && r1?.honorific === "الأستاذ" && r1?.seats === 2 && "category" in r1 && "session" in r1,
  "one row per guest: phone in 9665 form, honorific, name, category, session, seats",
);
check(
  rows.every(
    (r) => /\/a\/[A-Za-z0-9_-]{20,64}$/.test(r.link) && r.message.includes(r.link) && r.message.includes("فحص جهة الإرسال: الحفل"),
  ),
  "each row has the event's wording with the guest's own link",
);
check(new Set(rows.map((r) => r.link)).size === rows.length, "the links are all different");
check(!rows.some((r) => "guestId" in r), "no guest id in the sheet's rows");
const tokenOf = (name) => rows.find((r) => r.name === name)?.link.split("/a/")[1];
{
  const raw = rows.map((r) => r.link.split("/a/")[1]);
  const stored = (await sql(`SELECT token_hash FROM answer_token WHERE org_id = '${ORG_A}' AND event_id = '${E1}'`))[0].flat();
  check(
    stored.length === 8 && !stored.some((h) => raw.includes(h)) && stored.every((h) => /^[0-9a-f]{64}$/.test(h)),
    "links are stored only as their hash",
  );
}
const outside = await outsideOf(E1);
check(
  outside.length === 8 && outside.every((m) => m.state === "prepared" && m.sentAt === null && m.kind === "invitation"),
  "each exported guest's message reads prepared, not sent: making the sheet is not sending it (coordinators see it)",
  JSON.stringify(outside.map((m) => m.state)),
);
const sends = await manager.call("GET", `/api/events/${E1}/sends`);
check(
  sends.data?.sends?.some(
    (x) =>
      x.channel === "outside" &&
      x.queued === 8 &&
      x.state === "done" &&
      x.handoff?.state === "prepared" &&
      x.handoff?.prepared === 8 &&
      x.handoff?.proven === 0,
  ),
  "the export is listed with the event's sends, as prepared, all 8 invitations waiting",
);
for (const step of EXPORT_STEPS)
  check(
    (await adminB.call("POST", STEP(E1, exp.data?.exportId, step), {})).status === 404,
    `another organisation's admin: ${step} of this export answers 404`,
  );
{
  const [log] = await sql(
    `SELECT field, new_value, user_name FROM activity WHERE event_id = '${E1}' AND action = 'export' ORDER BY at DESC LIMIT 1`,
  );
  check(
    log[0]?.[0] === "sender_with_links" && log[0]?.[1] === "8" && String(log[0]?.[2]).includes("manager"),
    "the export is logged like a phone export (who, with links, how many)",
  );
  const digits = await one(
    `SELECT count(*) FROM activity WHERE org_id = '${ORG_A}' AND (coalesce(new_value,'') || coalesce(old_value,'') || coalesce(field,'')) GLOB '*[0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'`,
  );
  check(Number(digits) === 0, "no history line holds a number");
}
{
  const tok = tokenOf("هند التجريبية");
  const page = await anon.call("GET", `/api/answer/${tok}`);
  check(
    page.status === 200 && page.data?.guest?.name === "هند التجريبية" && page.data?.guest?.seatsMax === 3,
    "an exported link opens the guest's own answer page",
    brief(page),
  );
  const ans = await anon.call("POST", `/api/answer/${tok}`, { answer: "attend", seats: 2 });
  check(
    ans.status === 200 && (await guestRow(G.g8.id)).status === "confirmed" && (await guestRow(G.g8.id)).answerVia === "link",
    "the guest answers from the link: confirmed, by the link",
    brief(ans),
  );
  const m = (await coord.call("GET", `/api/events/${E1}/messages`)).data?.messages?.find(
    (x) => x.guestId === G.g8.id && x.channel === "outside",
  );
  check(m?.state === "answered", "the outside message is marked answered");
  const rev = await manager.call("POST", `/api/guests/${G.g10.id}/answer-links/revoke`, {});
  check(rev.status === 200 && rev.data?.revoked === 1, "the existing revoke withdraws an exported link", brief(rev));
  check((await anon.call("GET", `/api/answer/${tokenOf("عمر التجريبي")}`)).status === 404, "a withdrawn link no longer opens");
}
{
  const id = exp.data?.exportId;
  const proven = await handoffOf(manager, E1, id);
  check(
    proven?.state === "prepared" && proven?.proven === 1 && proven?.prepared === 7,
    "a guest's answer through the export's link proves that guest's invitation only: 1 proven, 7 still prepared",
    JSON.stringify(proven),
  );
  const handed = await manager.call("POST", STEP(E1, id, "handoff"), {});
  const h = handed.data?.handoff;
  check(
    handed.status === 200 && h?.state === "handed_off" && typeof h?.at === "number" && String(h?.by).includes("manager"),
    "manager: confirms the sheet was handed to the sender, recorded with who and when",
    brief(handed),
  );
  const after = await outsideOf(E1);
  check(
    after.filter((m) => m.state === "sent" && m.sentAt === h?.at).length === 7 && after.filter((m) => m.state === "answered").length === 1,
    "after the handoff the invitations read sent, from the handoff's time; the answered one stays answered",
    JSON.stringify(after.map((m) => m.state)),
  );
  const again = await adminA.call("POST", STEP(E1, id, "handoff"), {});
  check(
    again.status === 200 && again.data?.handoff?.at === h?.at && again.data?.handoff?.by === h?.by,
    "a second confirmation keeps the first one's person and time",
    brief(again),
  );
  const late = await manager.call("POST", STEP(E1, id, "cancel"), {});
  check(
    late.status === 409 && late.data?.error === "export_handed_off",
    "a handed off export is not cancelled (409, with the reason)",
    brief(late),
  );
  const [log] = await sql(`SELECT new_value, user_name FROM activity WHERE event_id = '${E1}' AND action = 'sender_handoff'`);
  check(
    log.length === 1 && log[0][0] === "7" && String(log[0][1]).includes("manager"),
    "the handoff is in the history once (who, how many)",
  );
}
let neverConfirmedExport;
{
  const r = await adminA.call("POST", EXPORT(E1), { guestIds: [G.g1.id, G.g2.id], links: false, lang: "en" });
  neverConfirmedExport = r.data?.exportId;
  check(
    r.status === 201 &&
      r.data.rows.every((x) => x.link === "" && !x.message.includes("http") && x.message.includes("is honoured to invite")),
    "an export without links and in English: no link, English wording",
    brief(r),
  );
  check(Number(await one(`SELECT count(*) FROM answer_token WHERE event_id = '${E1}'`)) === 8, "an export without links makes no new link");
  const none = await adminA.call("POST", EXPORT(E1), { guestIds: [G.g6.id, G.g7.id], links: true, lang: "ar" });
  check(
    none.status === 400 &&
      none.data?.error === "nobody_to_export" &&
      none.data?.skipped?.noPhone === 1 &&
      none.data?.skipped?.stopped === 1,
    "nobody usable: the export is refused with the reasons",
    brief(none),
  );
}

await new Promise((r) => setTimeout(r, 20));
{
  const cur = await guestRow(G.g3.id);
  const r = await coord.call("PATCH", `/api/guests/${G.g3.id}`, { version: cur.version, changes: { status: "confirmed" } });
  check(r.status === 200, "setup: a caller confirms g3 after the export", brief(r));
}

const AR_SHEET = arRows([
  [W(1), "سالم التجريبي", "مؤكد", "تم التسليم"],
  [W(2), "نورة التجريبية", "اعتذار", "تم التسليم"],
  [W(3), "خالد التجريبي", "يعتذر", "تم التسليم"],
  [W(4), "ريم التجريبية", "ربما", "تم التسليم"],
  [W(5), "فهد التجريبي", "", "فشل الإرسال"],
  ["", "منى التجريبية", "نعم", ""],
  [W(8), "هند التجريبية", "نعم", "تم التسليم"],
  [W(9), "بدر التجريبي", "", "تم التسليم"],
  ["966520777777", "شخص غير مدعو", "نعم", "تم التسليم"],
]);
const pv = await manager.call("POST", PREVIEW(E1), { rows: AR_SHEET, mapping: AR_MAP });
check(pv.status === 200, "preview of the Arabic sheet (200)", brief(pv));
const s1 = pv.data?.summary ?? {};
check(
  s1.change === 3 && s1.conflict === 1 && s1.unclear === 2 && s1.already === 1 && s1.no_answer === 1 && s1.not_found === 1,
  "preview groups: 3 will change, 1 conflict, 2 unclear, 1 already, 1 no answer, 1 not found",
  JSON.stringify(s1),
);
const byRow = (p, n) => p.data.rows.find((r) => r.row === n);
check(
  byRow(pv, 3)?.group === "conflict" &&
    byRow(pv, 3)?.reason === "changed_after_export" &&
    String(byRow(pv, 3)?.changedBy).includes("coord"),
  "the conflict names who changed it after the export",
);
check(byRow(pv, 6)?.group === "change" && byRow(pv, 6)?.by === "name", "a row without a number matches by name");
check(
  byRow(pv, 4)?.reason === "unclear_answer" &&
    byRow(pv, 5)?.reason === "delivery_failed" &&
    byRow(pv, 4)?.flag &&
    byRow(pv, 5)?.flag &&
    !byRow(pv, 4)?.to,
  "the unclear answer and the failed delivery are flagged, no status",
);
check(
  !pv.text.includes("500998") && !pv.text.includes("500777") && byRow(pv, 9)?.phoneTail === "7777",
  "the preview shows only a number's last 4 digits",
);
check(typeof pv.data?.lastExport?.at === "number", "the preview knows the last export");
{
  const bad = await manager.call("POST", PREVIEW(E1), { rows: AR_SHEET, mapping: { ...AR_MAP, الرد: "ignore", "حالة الإرسال": "ignore" } });
  check(bad.status === 400 && bad.data?.error === "answer_column_required", "no answer column: refused with a reason", brief(bad));
  const bad2 = await manager.call("POST", PREVIEW(E1), { rows: AR_SHEET, mapping: { ...AR_MAP, "رقم الجوال": "ignore", الاسم: "ignore" } });
  check(bad2.status === 400 && bad2.data?.error === "match_column_required", "no phone and no name column: refused");
  const bad3 = await manager.call("POST", PREVIEW(E1), { rows: AR_SHEET, mapping: { ...AR_MAP, الرد: "status" } });
  check(bad3.status === 400 && bad3.data?.error === "mapping_invalid", "an unknown target: refused");
  const before = await one(`SELECT count(*) FROM activity WHERE event_id = '${E1}'`);
  check(
    (await one(`SELECT count(*) FROM answer_import WHERE event_id = '${E1}'`)) === 0 &&
      before === (await one(`SELECT count(*) FROM activity WHERE event_id = '${E1}'`)),
    "a preview saves nothing",
  );
}
const c1 = await saveReviewed(manager, E1, { fileName: "outside-sender-returned.xlsx", rows: AR_SHEET, mapping: AR_MAP, ticked: [] }, pv);
check(
  c1.status === 201 && c1.data?.changed === 3 && c1.data?.flagged === 2 && c1.data?.untickedConflicts === 1,
  "commit without ticks (201): 3 changed, 2 flagged, the conflict left",
  brief(c1),
);
{
  const [a, b, c, d, e, f, h] = await Promise.all([G.g1, G.g2, G.g3, G.g4, G.g5, G.g6, G.g9].map((g) => guestRow(g.id)));
  check(
    a.status === "confirmed" && b.status === "declined" && f.status === "confirmed" && [a, b, f].every((x) => x.answerVia === "sender"),
    "statuses: g1 confirmed, g2 declined, g6 confirmed, by the outside sender",
  );
  check(c.status === "confirmed" && c.answerVia === "caller", "the conflict was not overwritten without a tick");
  check(
    d.status === "not_called" && e.status === "not_called" && d.needsCallAt !== null && e.needsCallAt !== null,
    "unclear and failed: status unchanged, «يحتاج اتصالا» set",
  );
  check(h.status === "not_called" && h.needsCallAt === null, "no answer: nothing changed");
  const lines = await one(
    `SELECT count(*) FROM activity WHERE event_id = '${E1}' AND action = 'update' AND field = 'status' AND via = 'sender'`,
  );
  check(Number(lines) === 3, "each change has a history line saying the answer came through the outside sender");
  const sum = await one(`SELECT new_value FROM activity WHERE event_id = '${E1}' AND action = 'answers_import'`);
  check(sum === "3", "the import itself is in the history");
  const notProvenByTheSheet = await handoffOf(manager, E1, neverConfirmedExport);
  check(
    notProvenByTheSheet?.state === "prepared" && notProvenByTheSheet?.prepared === 2 && notProvenByTheSheet?.proven === 0,
    "a returned sheet proves nothing for guests whose earlier invitation was already handed off: their later export stays prepared",
    JSON.stringify(notProvenByTheSheet),
  );
  const team = await coord.call("GET", `/api/events/${E1}/messages`);
  check(
    [G.g4.id, G.g5.id].every((id) => team.data?.needsCall?.includes(id)),
    "the call list shows the two flagged guests",
  );
}
{
  const again = await saveReviewed(manager, E1, { rows: AR_SHEET, mapping: AR_MAP, ticked: [] });
  check(again.status === 400 && again.data?.error === "nothing_to_change", "the same sheet again changes nothing", brief(again));
}
{
  const cur = await guestRow(G.g2.id);
  const r = await coord.call("PATCH", `/api/guests/${G.g2.id}`, { version: cur.version, changes: { notes: "اتصلت بها" } });
  check(r.status === 200, "setup: a caller edits g2 after the import", brief(r));
}
const c2 = await saveReviewed(manager, E1, { rows: AR_SHEET, mapping: AR_MAP, ticked: [3] });
check(
  c2.status === 201 && c2.data?.changed === 1 && (await guestRow(G.g3.id)).status === "declined",
  "commit with the conflict ticked: g3 takes the sender's answer",
  brief(c2),
);
{
  const u2 = await manager.call("POST", `${COMMIT(E1)}/${c2.data?.importId}/undo`, {});
  check(
    u2.status === 200 && u2.data?.restored === 1 && (await guestRow(G.g3.id)).status === "confirmed",
    "undo of the ticked import: g3 back to confirmed",
    brief(u2),
  );
  const u1 = await manager.call("POST", `${COMMIT(E1)}/${c1.data?.importId}/undo`, {});
  const [a, b, d, f] = await Promise.all([G.g1, G.g2, G.g4, G.g6].map((g) => guestRow(g.id)));
  check(
    u1.status === 200 && u1.data?.restored === 2 && u1.data?.kept === 1 && u1.data?.unflagged === 2,
    "undo of the first import: restored 2, kept the one a caller edited, flags lifted",
    brief(u1),
  );
  check(
    a.status === "not_called" && f.status === "not_called" && b.status === "declined" && d.needsCallAt === null,
    "after undo: g1 and g6 back to their old status, g2 kept as the team left it, g4's flag gone",
  );
  const twice = await manager.call("POST", `${COMMIT(E1)}/${c1.data?.importId}/undo`, {});
  check(twice.status === 409 && twice.data?.error === "already_undone", "undo twice: already undone (409)");
  check(
    (await adminB.call("POST", `${COMMIT(E1)}/${c1.data?.importId}/undo`, {})).status === 404,
    "another organisation cannot undo this import",
  );
  const list = await manager.call("GET", COMMIT(E1));
  check(
    list.status === 200 && list.data?.imports?.length === 2 && list.data.imports.every((x) => x.undoneAt),
    "the import list shows both imports as undone",
  );
}

const EN_MAP = { "Mobile Number": "phone", "Guest Name": "name", Response: "answer", "Delivery Status": "delivery" };
const EN_SHEET = [
  { "Mobile Number": "+966 52 099 8009", "Guest Name": "Badr", Response: "Yes", "Delivery Status": "Delivered" },
  { "Mobile Number": "00966520998004", "Guest Name": "Reem", Response: "Maybe later", "Delivery Status": "Delivered" },
  { "Mobile Number": "0520998005", "Guest Name": "Fahd", Response: "1", "Delivery Status": "Delivered" },
  { "Mobile Number": "0520998001", "Guest Name": "Salem", Response: "2", "Delivery Status": "Failed (invalid number)" },
];
{
  const p = await manager.call("POST", PREVIEW(E1), { rows: EN_SHEET, mapping: EN_MAP });
  check(
    p.status === 200 &&
      byRow(p, 1)?.group === "change" &&
      byRow(p, 2)?.group === "unclear" &&
      byRow(p, 3)?.reason === "unclear_answer" &&
      byRow(p, 4)?.reason === "delivery_failed",
    "English sheet: numbers in any form match; 'Yes' will change; '1' is unclear before the admin adds it",
    brief(p),
  );
  const w = await adminA.call("PUT", "/api/answer-words", { words: { confirmed: ["1"], declined: ["2"] } });
  check(w.status === 200 && w.data?.words?.confirmed?.[0] === "1", "admin: adds the sender's own words", brief(w));
  check(
    (await adminA.call("PUT", "/api/answer-words", { words: { confirmed: ["1"], declined: ["1"] } })).status === 400,
    "admin: a word in both lists is refused",
  );
  const p2 = await manager.call("POST", PREVIEW(E1), { rows: EN_SHEET, mapping: EN_MAP });
  check(byRow(p2, 3)?.group === "change" && byRow(p2, 3)?.to === "confirmed", "after the admin's words, '1' reads as confirmed");
  check(byRow(p2, 4)?.group === "unclear" && !byRow(p2, 4)?.to, "a failed delivery still never changes a status, even with a clear answer");
  check(
    (await adminB.call("GET", "/api/answer-words")).data?.words?.confirmed?.length === 0,
    "another organisation does not get these words",
  );
  const c3 = await saveReviewed(manager, E1, { rows: EN_SHEET, mapping: EN_MAP, ticked: [] }, p2);
  check(
    c3.status === 201 &&
      c3.data?.changed === 2 &&
      c3.data?.flagged === 2 &&
      (await guestRow(G.g9.id)).status === "confirmed" &&
      (await guestRow(G.g5.id)).status === "confirmed",
    "commit of the English sheet",
    brief(c3),
  );
}
{
  await sql(
    `INSERT INTO org_settings (org_id, status_words) VALUES ('${ORG_A}', '{"declined":"معتذر عن الحضور"}') ON CONFLICT(org_id) DO UPDATE SET status_words = excluded.status_words;`,
  );
  const p = await manager.call("POST", PREVIEW(E1), { rows: arRows([[W(10), "عمر التجريبي", "معتذر عن الحضور", ""]]), mapping: AR_MAP });
  check(byRow(p, 1)?.to === "declined", "the organisation's own status word reads as declined", brief(p));
}

{
  const pre = await saveReviewed(adminA, EC, { rows: arRows([[W(50), "ضيف الفعالية المغلقة", "نعم", ""]]), mapping: AR_MAP });
  check(pre.status === 201, "setup: an import on the event before it closes", brief(pre));
  const prepared = await adminA.call("POST", EXPORT(EC), { guestIds: [GC.id], links: true });
  check(prepared.status === 201, "setup: a prepared export on the event before it closes", brief(prepared));
  const requestId = `lifecycle_request_${RUN}`;
  await sql(`INSERT INTO assistant_request (id, org_id, event_id, kind, request, proposals, created_at)
    VALUES ('${requestId}', '${ORG_A}', '${EC}', 'find_guests', 'lifecycle check', '{}', ${Date.now()});`);
  const pending = async (tag) => {
    const sendId = `lifecycle_send_${tag}_${RUN}`;
    const token = `lc_${tag}_${randomBytes(16).toString("hex")}`;
    await sql(`
      UPDATE guest SET needs_call_at = ${Date.now()} WHERE id = '${GC.id}';
      INSERT INTO send_batch (id, org_id, event_id, channel, kind, state, run_at, guest_ids, created_at)
        VALUES ('${sendId}', '${ORG_A}', '${EC}', 'email', 'reminder', 'scheduled', ${Date.now() + 3_600_000}, '["${GC.id}"]', ${Date.now()});
      INSERT INTO answer_token (id, org_id, event_id, guest_id, token_hash, created_at)
        VALUES ('lifecycle_token_${tag}_${RUN}', '${ORG_A}', '${EC}', '${GC.id}', '${createHash("sha256").update(token).digest("hex")}', ${Date.now()});
    `);
    return { sendId, token };
  };
  const sendState = (sendId) => one(`SELECT state FROM send_batch WHERE id = '${sendId}'`);
  const refusedWrites = [
    ["record consent", `/api/events/${EC}/consent`, { accepted: true }],
    ["clear a call flag", `/api/guests/${GC.id}/needs-call/clear`],
    ["record accepted proposals", `/api/assistant/${requestId}/accepted`, { names: [] }],
  ];
  const checkRefused = async (label, status, error) => {
    for (const [action, path, body] of refusedWrites) {
      const r = await adminA.call("POST", path, body);
      check(r.status === status && r.data?.error === error, `${label} event: cannot ${action}`, String(r.status));
    }
  };

  for (const [label, action] of [
    ["closed", "close"],
    ["archived", "archive"],
  ]) {
    const { sendId, token } = await pending(label);
    const done = await adminA.call("POST", `/api/events/${EC}/status`, { action });
    check(done.status === 200 && done.data?.status === label, `setup: the event is ${label}`, brief(done));
    if (label === "closed") {
      check(
        (await adminA.call("POST", EXPORT(EC), { guestIds: [GC.id], links: true })).status === 409,
        "closed event: export refused (409)",
      );
      check((await adminA.call("POST", PREVIEW(EC), tiny)).status === 409, "closed event: preview refused (409)");
      check((await adminA.call("POST", COMMIT(EC), tiny)).status === 409, "closed event: commit refused (409)");
      for (const step of EXPORT_STEPS) {
        const r = await adminA.call("POST", STEP(EC, prepared.data?.exportId, step), {});
        check(r.status === 409 && r.data?.error === "event_closed", `closed event: ${step} of a prepared export refused (409)`, brief(r));
      }
      check((await handoffOf(adminA, EC, prepared.data?.exportId))?.state === "prepared", "closed event: the export stays prepared");
      const u = await adminA.call("POST", `${COMMIT(EC)}/${pre.data?.importId}/undo`, {});
      check(
        u.status === 409 && (await guestRow(GC.id)).status === "confirmed",
        "closed event: undo refused (409) and the status stays",
        brief(u),
      );
      const history = await adminA.call("GET", COMMIT(EC));
      check(
        history.status === 200 && history.data?.imports?.some((row) => row.id === pre.data?.importId),
        "closed event: the answer import history stays readable",
      );
    }
    await checkRefused(label, 409, "event_closed");
    check(
      (await anon.call("GET", `/api/answer/${token}`)).status === 200,
      `${label} event: the guest's answer link still opens before it is revoked`,
    );
    const cancelled = await adminA.call("POST", `/api/events/${EC}/sends/${sendId}/cancel`);
    check(
      cancelled.status === 200 && (await sendState(sendId)) === "cancelled",
      `${label} event: a scheduled send can be cancelled`,
      brief(cancelled),
    );
    const revoked = await adminA.call("POST", `/api/guests/${GC.id}/answer-links/revoke`);
    check(revoked.status === 200 && revoked.data?.revoked >= 1, `${label} event: the guest's answer links can be revoked`, brief(revoked));
    const reopened = await adminA.call("POST", `/api/events/${EC}/status`, { action: "reopen" });
    check(reopened.status === 200 && reopened.data?.status === "active", `setup: the ${label} event is opened again`, brief(reopened));
    check((await sendState(sendId)) === "cancelled", `opened again after ${label}: the cancelled send stays cancelled`);
    const sends = await adminA.call("GET", `/api/events/${EC}/sends`);
    check(
      sends.data?.sends?.find((x) => x.id === sendId)?.state === "cancelled",
      `opened again after ${label}: the send list shows it cancelled`,
      brief(sends),
    );
    const link = await anon.call("GET", `/api/answer/${token}`);
    check(link.status === 404, `opened again after ${label}: the revoked link answers 404`, String(link.status));
  }

  const { sendId, token } = await pending("deleted");
  const deleted = await adminA.call("DELETE", `/api/events/${EC}`);
  check(deleted.status === 200, "setup: the event is deleted");
  const hidden = await adminA.call("GET", COMMIT(EC));
  check(
    hidden.status === 404 && hidden.data?.error === "not_found",
    "deleted event: answer import history answers 404",
    String(hidden.status),
  );
  await checkRefused("deleted", 404, "not_found");
  const c = await adminA.call("POST", `/api/events/${EC}/sends/${sendId}/cancel`);
  check(
    c.status === 404 && c.data?.error === "not_found" && (await sendState(sendId)) === "scheduled",
    "deleted event: cannot cancel a send (404), and it stays scheduled",
    String(c.status),
  );
  const r = await adminA.call("POST", `/api/guests/${GC.id}/answer-links/revoke`);
  check(r.status === 404 && r.data?.error === "not_found", "deleted event: cannot revoke answer links (404)", String(r.status));
  const restored = await adminA.call("POST", `/api/events/${EC}/restore`);
  const back = await adminA.call("GET", COMMIT(EC));
  check(
    restored.status === 200 && back.status === 200 && back.data?.imports?.some((row) => row.id === pre.data?.importId),
    "restored event: answer import history comes back",
  );
  check((await anon.call("GET", `/api/answer/${token}`)).status === 200, "restored event: the link the deleted event kept is still live");
}

{
  const ER = await newEvent(adminA, "فحص جهة الإرسال: تصديران");
  const a = await addGuest(adminA, ER, { name: "جود التجريبية", phone: N(30) });
  const b = await addGuest(adminA, ER, { name: "ماجد التجريبي", phone: N(31) });
  const c = await addGuest(adminA, ER, { name: "لمى التجريبية", phone: N(32) });
  const first = await manager.call("POST", EXPORT(ER), { guestIds: [a.id, b.id], links: true, lang: "ar" });
  check(first.status === 201, "two rounds: export A", brief(first));
  await pause();
  const confirmed = await coord.call("PATCH", `/api/guests/${a.id}`, { version: a.version, changes: { status: "confirmed" } });
  check(confirmed.status === 200, "two rounds: a caller confirms a guest after export A", brief(confirmed));
  await pause();
  const second = await manager.call("POST", EXPORT(ER), { guestIds: [a.id, b.id, c.id], links: true, lang: "ar" });
  check(second.status === 201 && second.data?.rows?.length === 3, "two rounds: export B, a reminder round to every guest", brief(second));
  await pause();
  const lateReplyToA = {
    rows: arRows([
      [W(30), "جود التجريبية", "يعتذر", "تم التسليم"],
      [W(31), "ماجد التجريبي", "نعم", "تم التسليم"],
    ]),
    mapping: AR_MAP,
  };
  const p = await manager.call("POST", PREVIEW(ER), lateReplyToA);
  check(
    byRow(p, 1)?.group === "conflict" && byRow(p, 1)?.reason === "changed_after_export" && String(byRow(p, 1)?.changedBy).includes("coord"),
    "two rounds: A's late reply against the caller's newer decision is a conflict, though export B came after the decision",
    brief(p),
  );
  check(byRow(p, 2)?.group === "change", "two rounds: a guest nobody changed still takes the sender's answer");
  const saved = await saveReviewed(manager, ER, { ...lateReplyToA, ticked: [] }, p);
  const kept = await guestRow(a.id);
  check(
    saved.status === 201 &&
      saved.data?.changed === 1 &&
      saved.data?.untickedConflicts === 1 &&
      kept.status === "confirmed" &&
      kept.answerVia === "caller",
    "two rounds: saved without the tick, the caller's confirmation stays",
    brief(saved),
  );

  const draft = await manager.call("POST", EXPORT(ER), { guestIds: [c.id], links: true, lang: "ar" });
  const draftLink = draft.data?.rows?.[0]?.link.split("/a/")[1];
  check(
    draft.status === 201 && (await anon.call("GET", `/api/answer/${draftLink}`)).status === 200,
    "cancel: a third sheet is made, its link opens",
    brief(draft),
  );
  const agreed = await manager.call("POST", `/api/events/${ER}/consent`, { accepted: true });
  const byHand = await manager.call("POST", `/api/events/${ER}/invitations`, { channel: "email", guestIds: [c.id] });
  check(
    agreed.status === 201 &&
      byHand.status === 202 &&
      byHand.data?.queued === 0 &&
      byHand.data?.skipped?.[0]?.reason === "in_prepared_sheet" &&
      Number(await one(`SELECT count(*) FROM message WHERE guest_id = '${c.id}' AND channel != 'outside'`)) === 0,
    "a guest in a sheet not handed over is not invited by hand on another channel: skipped, with the sheet as the reason",
    brief(byHand),
  );
  const before = (await outsideOf(ER)).filter((m) => m.guestId === c.id).length;
  const cancelled = await manager.call("POST", STEP(ER, draft.data?.exportId, "cancel"), {});
  check(
    cancelled.status === 200 && cancelled.data?.handoff?.state === "cancelled",
    "cancel: a sheet that never left is cancelled",
    brief(cancelled),
  );
  const left = (await outsideOf(ER)).filter((m) => m.guestId === c.id);
  check(
    before === 2 && left.length === 1 && left[0].batchId === second.data?.exportId,
    "cancel: its invitation is gone; the guest's invitation from the other export stays",
    JSON.stringify(left.map((m) => m.state)),
  );
  check((await anon.call("GET", `/api/answer/${draftLink}`)).status === 404, "cancel: its answer link no longer opens");
  check(
    (await anon.call("GET", `/api/answer/${second.data?.rows?.find((r) => r.name === "لمى التجريبية")?.link.split("/a/")[1]}`)).status ===
      200,
    "cancel: the other export's link for the same guest still opens",
  );
  check((await handoffOf(manager, ER, draft.data?.exportId))?.state === "cancelled", "cancel: the send list shows the export cancelled");
  const twice = await manager.call("POST", STEP(ER, draft.data?.exportId, "cancel"), {});
  check(
    twice.status === 200 && twice.data?.handoff?.state === "cancelled",
    "cancel twice: still cancelled, once in the history",
    brief(twice),
  );
  check(
    Number(await one(`SELECT count(*) FROM activity WHERE event_id = '${ER}' AND action = 'sender_cancel' AND new_value = '1'`)) === 1,
    "the cancel is in the history once (how many)",
  );
  const tooLate = await manager.call("POST", STEP(ER, draft.data?.exportId, "handoff"), {});
  check(
    tooLate.status === 409 && tooLate.data?.error === "export_cancelled",
    "a cancelled export cannot be handed off (409)",
    brief(tooLate),
  );
  const afterCancel = await manager.call("POST", PREVIEW(ER), lateReplyToA);
  const madeAt = Number(await one(`SELECT created_at FROM send_batch WHERE id = '${second.data?.exportId}'`));
  check(afterCancel.data?.lastExport?.at === madeAt, "the preview's last export is export B, not the cancelled one", brief(afterCancel));
}

{
  await sql("DELETE FROM hit_counter");
  const EP = await newEvent(adminA, "فحص جهة الإرسال: ما يثبته الملف العائد");
  const P = {};
  for (const [k, name, i] of [
    ["a", "جود التجريبية", 71],
    ["b", "راكان التجريبي", 72],
    ["c", "وعد التجريبية", 73],
    ["d", "ليان التجريبية", 74],
  ])
    P[k] = await addGuest(adminA, EP, { name, phone: N(i) });
  const sheetOf = (answers) => ({ rows: arRows(answers.map(([i, name, answer]) => [W(i), name, answer, ""])), mapping: AR_MAP });
  const statesOf = async (guest) =>
    (await outsideOf(EP))
      .filter((m) => m.guestId === guest.id)
      .sort((x, y) => x.createdAt - y.createdAt)
      .map((m) => m.state)
      .join(",");
  const exportOf = async (guests) =>
    (await manager.call("POST", EXPORT(EP), { guestIds: guests.map((g) => g.id), links: true, lang: "ar" })).data;

  const handed = await exportOf([P.a, P.b]);
  await pause();
  await manager.call("POST", STEP(EP, handed.exportId, "handoff"), {});
  await pause();
  const waiting = await exportOf([P.b, P.c]);
  await pause();
  const reply = await saveReviewed(
    manager,
    EP,
    sheetOf([
      [71, "جود التجريبية", "مؤكد"],
      [72, "راكان التجريبي", ""],
    ]),
  );
  check(reply.status === 201 && reply.data?.changed === 1, "two exports: the handed export's sheet is saved", brief(reply));
  check(
    (await statesOf(P.b)) === "sent,prepared" && (await statesOf(P.c)) === "prepared",
    "two exports: a blank row proves nothing, and the other export's invitations stay prepared",
    `${await statesOf(P.b)} | ${await statesOf(P.c)}`,
  );
  const whole = await manager.call("POST", STEP(EP, waiting.exportId, "cancel"), {});
  check(
    whole.status === 200 && whole.data?.handoff?.state === "cancelled" && whole.data?.removed === 2 && whole.data?.kept === 0,
    "two exports: the export nobody handed over is still cancelled whole (2 removed, none kept)",
    brief(whole),
  );

  await pause();
  const older = await exportOf([P.b, P.c]);
  await pause();
  const newer = await exportOf([P.c]);
  await pause();
  const wrong = await saveReviewed(manager, EP, sheetOf([[73, "وعد التجريبية", "اعتذار"]]));
  check(wrong.status === 201 && wrong.data?.changed === 1, "a shared guest: a sheet that changes only her is saved", brief(wrong));
  check(
    (await statesOf(P.c)) === "sent,prepared",
    "a shared guest in two prepared exports: the sheet proves her older invitation only",
    await statesOf(P.c),
  );
  const partly = await handoffOf(manager, EP, older.exportId);
  check(
    partly?.state === "prepared" && partly?.prepared === 1 && partly?.proven === 1,
    "the older export reads prepared, with 1 proven and 1 still waiting",
    JSON.stringify(partly),
  );
  const rest = await manager.call("POST", STEP(EP, older.exportId, "cancel"), {});
  check(
    rest.status === 200 && rest.data?.removed === 1 && rest.data?.kept === 1 && rest.data?.handoff?.proven === 1,
    "a partly proven export is cancelled for its prepared rest: 1 removed, 1 kept",
    brief(rest),
  );
  check(
    (await statesOf(P.b)) === "sent" && (await statesOf(P.c)) === "sent,prepared",
    "the partial cancel removed only the prepared invitation of that export",
    `${await statesOf(P.b)} | ${await statesOf(P.c)}`,
  );
  const [line] = await sql(
    `SELECT new_value, field FROM activity WHERE event_id = '${EP}' AND action = 'sender_cancel' ORDER BY at DESC LIMIT 1`,
  );
  check(line[0]?.[0] === "1" && line[0]?.[1] === "1", "the history line of the partial cancel says 1 removed, 1 kept");
  const none = await manager.call("POST", STEP(EP, older.exportId, "cancel"), {});
  check(none.status === 200 && none.data?.removed === 0, "cancel twice: nothing more is removed", brief(none));
  const all = await manager.call("POST", STEP(EP, newer.exportId, "cancel"), {});
  check(all.status === 200 && all.data?.removed === 1 && all.data?.kept === 0, "the newer export is cancelled whole", brief(all));

  await pause();
  const undone = await manager.call("POST", `${COMMIT(EP)}/${wrong.data?.importId}/undo`, {});
  check(undone.status === 200 && undone.data?.restored === 1, "the wrong sheet is undone", brief(undone));
  await pause();
  const third = await exportOf([P.c]);
  await pause();
  const right = sheetOf([[73, "وعد التجريبية", "مؤكد"]]);
  const again = await manager.call("POST", PREVIEW(EP), right);
  check(
    again.data?.rows?.[0]?.group === "change",
    "export, the wrong sheet, undo, a second export, the right sheet: taken with no tick, the undo is not a decision",
    JSON.stringify(again.data?.rows?.map((r) => [r.group, r.reason])),
  );
  const saved = await saveReviewed(manager, EP, right, again);
  check(
    saved.status === 201 && saved.data?.changed === 1 && (await guestRow(P.c.id)).status === "confirmed",
    "the right sheet is saved",
    brief(saved),
  );
  const untouched = await handoffOf(manager, EP, third.exportId);
  check(
    untouched?.state === "prepared" && untouched?.prepared === 1 && untouched?.proven === 0,
    "her older invitation already reached the sender, so the right sheet proves nothing more: the second export stays prepared",
    JSON.stringify(untouched),
  );

  await pause();
  const alone = await exportOf([P.d]);
  await pause();
  const hers = await saveReviewed(manager, EP, sheetOf([[74, "ليان التجريبية", "مؤكد"]]));
  check(hers.status === 201 && hers.data?.changed === 1, "a guest with one export only: her sheet is saved", brief(hers));
  const proven = await handoffOf(manager, EP, alone.exportId);
  check(
    proven?.state === "handed_off" && proven?.at === null && proven?.prepared === 0 && proven?.proven === 1,
    "an export whose every guest is proven reads handed off, with no handoff time",
    JSON.stringify(proven),
  );
  const stale = await manager.call("POST", STEP(EP, alone.exportId, "handoff"), {});
  const handoffLines = Number(
    await one(`SELECT count(*) FROM activity WHERE event_id = '${EP}' AND action = 'sender_handoff' AND new_value = '0'`),
  );
  check(
    stale.status === 200 && stale.data?.handoff?.at === null && handoffLines === 0,
    "a handoff of an export with nothing left prepared writes no history line and no handoff time",
    brief(stale),
  );
  const nothing = await manager.call("POST", STEP(EP, alone.exportId, "cancel"), {});
  check(nothing.status === 409 && nothing.data?.error === "export_handed_off", "and it has nothing to cancel (409)", brief(nothing));
}

{
  let last = null;
  for (let i = 0; i < 12; i++) last = await adminB.call("POST", EXPORT(EB), { guestIds: [GB.id], links: false, lang: "ar" });
  check(last.status === 429, "exports are rate limited per person", brief(last));
}

proof.end();
