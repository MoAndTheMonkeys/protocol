import { createHash, randomBytes } from "node:crypto";
import { Client, enrolAuthenticator, firstValue, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const BASE = localBase(process.argv[2]);
const sql = localSql(BASE);
const one = (command) => firstValue(sql, command);
const { check, end } = proofs();
const RUN = Date.now().toString(36);
const DAY = 86_400_000;
const CRON_WORK_GRACE_MS = 15_000;

const applied = (await sql("SELECT name FROM d1_migrations"))[0].flat();
if (!applied.some((n) => String(n).includes("v1_polish")))
  throw new Error(`the Worker at ${BASE} does not have the polish migration: ${applied.join(", ")}`);

async function runCron() {
  const res = await fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent("*/5 * * * *")}`, {
    signal: AbortSignal.timeout(20_000),
  });
  return { ok: res.ok, status: res.status, outcome: await res.text() };
}
async function cronWorkDone(done) {
  const deadline = Date.now() + CRON_WORK_GRACE_MS;
  for (;;) {
    if (await done()) return true;
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const people = {};
for (const key of ["adminA", "managerA", "coordA", "clientA", "adminB"]) {
  const c = new Client(BASE);
  people[key] = { c, ...(await signUp(c, `polish-${RUN}-${key}@check.example`.toLowerCase(), `فحص ${key}`)) };
}
const ORG_A = `org_pol_${RUN}_a`;
const ORG_B = `org_pol_${RUN}_b`;
const member = (key, role) => ({ email: people[key].email, role, memberId: `mem_${RUN}_${key}` });
await makeOrganisation(sql, {
  id: ORG_A,
  name: "جهة فحص التحسينات أ",
  slug: `pol-${RUN}-a`,
  members: [member("adminA", "admin"), member("managerA", "manager"), member("coordA", "coordinator"), member("clientA", "client")],
});
await makeOrganisation(sql, { id: ORG_B, name: "جهة فحص التحسينات ب", slug: `pol-${RUN}-b`, members: [member("adminB", "admin")] });
for (const key of ["adminA", "adminB"]) await enrolAuthenticator(people[key].c, people[key].password);
const { adminA, managerA, coordA, clientA, adminB } = Object.fromEntries(Object.entries(people).map(([k, v]) => [k, v.c]));

async function newEvent(c, nameAr, extra = {}) {
  const r = await c.call("POST", "/api/events", {
    nameAr,
    startsOn: "2026-12-31",
    venue: "قاعة الفحص",
    sessions: ["الاستقبال", "الحفل", "العشاء"],
    categories: [{ name: "كبار الشخصيات" }, { name: "ضيوف الشرف" }],
    ...extra,
  });
  if (r.status !== 201) throw new Error(`create ${nameAr}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.id;
}
const eventOf = async (c, id) => (await c.call("GET", `/api/events/${id}`)).data?.event;

{
  let r = await adminA.call("POST", "/api/library/categories", { name: "الرعاة" });
  check(
    r.status === 201 && r.data?.category?.nameEn === "Sponsors",
    "en: a built-in category name gets its English name",
    JSON.stringify(r.data?.category?.nameEn),
  );
  r = await adminA.call("POST", "/api/library/categories", { name: "أصدقاء الجهة", nameEn: "Friends of the house" });
  const own = r.data?.category;
  check(r.status === 201 && own?.nameEn === "Friends of the house", "en: an admin gives a category its English name");
  r = await managerA.call("POST", "/api/library/categories", { name: "س", nameEn: "X" });
  check(r.status === 403, "en: an event manager cannot add to the library");
  const ev = await newEvent(adminA, "فحص الأسماء", { categories: [{ id: own.id }, { name: "كبار الشخصيات" }] });
  let e = await eventOf(managerA, ev);
  check(
    e?.types?.find((x) => x.name === "أصدقاء الجهة")?.nameEn === "Friends of the house" &&
      e?.types?.find((x) => x.name === "كبار الشخصيات")?.nameEn === "VIPs",
    "en: an event's categories carry the English names",
    JSON.stringify(e?.types?.map((x) => x.nameEn)),
  );
  r = await adminA.call("PATCH", `/api/library/categories/${own.id}`, { nameEn: "House friends" });
  e = await eventOf(managerA, ev);
  check(
    r.status === 200 && e?.types?.find((x) => x.name === "أصدقاء الجهة")?.nameEn === "House friends",
    "en: a new English name follows into the event",
  );
  r = await adminA.call("PATCH", `/api/library/categories/${own.id}`, { name: "أصدقاء الدار" });
  check(
    r.data?.category?.nameEn === "House friends" && r.data?.category?.name === "أصدقاء الدار",
    "en: renaming in Arabic keeps the English name",
  );
  r = await adminB.call("PATCH", `/api/library/categories/${own.id}`, { nameEn: "Stolen" });
  check(r.status === 404, "en: another organisation cannot rename it", String(r.status));
  const lib = (await adminA.call("GET", "/api/library")).data;
  check(lib?.kinds?.find((k) => k.key === "wedding")?.nameEn === "Wedding", "en: kinds and details carry their English names");
}

{
  const e1 = await newEvent(adminA, "فحص الحذف 1");
  await adminA.call("POST", `/api/events/${e1}/guests`, { name: "ضيف فحص الحذف" });
  let r = await managerA.call("GET", "/api/events/deleted");
  check(r.status === 403, "deleted: an event manager does not see deleted events", String(r.status));
  r = await adminA.call("DELETE", `/api/events/${e1}`);
  check(r.status === 200, "deleted: the admin deletes an event");
  r = await adminA.call("GET", "/api/events/deleted");
  const row = r.data?.events?.find((x) => x.id === e1);
  check(
    r.status === 200 && r.data?.retentionDays === 30 && row && row.purgeAt - row.deletedAt === 30 * DAY && row.guestCount === 1,
    "deleted: it is listed with the 30 days",
    JSON.stringify(row ?? r.data).slice(0, 160),
  );
  r = await adminB.call("GET", "/api/events/deleted");
  check(!r.data?.events?.some((x) => x.id === e1), "deleted: another organisation does not see it");
  r = await adminB.call("POST", `/api/events/${e1}/restore`);
  check(r.status === 404, "deleted: another organisation cannot restore it", String(r.status));
  r = await adminA.call("POST", `/api/events/${e1}/restore`);
  const back = (await adminA.call("GET", "/api/events")).data?.events?.find((x) => x.id === e1);
  check(r.status === 200 && back?.guestCount === 1, "deleted: the admin restores it from the list, with its guest");
  check(
    !(await adminA.call("GET", "/api/events/deleted")).data?.events?.some((x) => x.id === e1),
    "deleted: a restored event leaves the list",
  );

  const e2 = await newEvent(adminA, "فحص الحذف 2");
  const g2 = (await adminA.call("POST", `/api/events/${e2}/guests`, { name: "ضيف قديم" })).data?.guest?.id;
  const e3 = await newEvent(adminA, "فحص الحذف 3");
  await adminA.call("DELETE", `/api/events/${e2}`);
  await adminA.call("DELETE", `/api/events/${e3}`);
  await sql(`UPDATE event SET deleted_at = ${Date.now() - 31 * DAY} WHERE id = '${e2}' AND org_id = '${ORG_A}'`);
  await sql(`UPDATE event SET deleted_at = ${Date.now() - 29 * DAY} WHERE id = '${e3}' AND org_id = '${ORG_A}'`);
  r = await adminA.call("GET", "/api/events/deleted");
  check(
    !r.data?.events?.some((x) => x.id === e2) && r.data?.events?.some((x) => x.id === e3),
    "deleted: an event deleted 31 days ago is not listed; 29 days ago is",
  );
  r = await adminA.call("POST", `/api/events/${e2}/restore`);
  check(r.status === 404, "deleted: past 30 days it cannot be restored", String(r.status));
  const sched = await runCron();
  check(sched.ok && sched.outcome === "ok", "deleted: the scheduled job runs", `${sched.status} ${sched.outcome}`);
  await cronWorkDone(async () => (await one(`SELECT count(*) FROM event WHERE id = '${e2}'`)) === 0);
  const n = [];
  for (const q of [
    `SELECT count(*) FROM event WHERE id = '${e2}'`,
    `SELECT count(*) FROM guest WHERE event_id = '${e2}'`,
    `SELECT count(*) FROM event_session WHERE event_id = '${e2}'`,
    `SELECT count(*) FROM guest_type WHERE event_id = '${e2}'`,
    `SELECT count(*) FROM activity WHERE event_id = '${e2}'`,
    `SELECT count(*) FROM event WHERE id = '${e3}'`,
  ])
    n.push(await one(q));
  check(
    n[0] === 0 && n[1] === 0 && n[2] === 0 && n[3] === 0 && n[4] === 0 && Boolean(g2),
    "deleted: the job removed the old event with its guests, sessions, categories and history",
    n.join(","),
  );
  check(n[5] === 1, "deleted: the event within its 30 days is kept");
  r = await adminA.call("POST", `/api/events/${e3}/restore`);
  check(r.status === 200, "deleted: and is still restorable");
}

let detailEvent, sideId;
{
  const mk = async (body) => (await adminA.call("POST", "/api/library/details", body)).data?.detail;
  const side = await mk({ labelAr: "الطرف", labelEn: "Side", kind: "choice", choices: ["أهل العريس", "أهل العروس"] });
  const comp = await mk({ labelAr: "أسماء المرافقين", labelEn: "Companions", kind: "text" });
  const park = await mk({ labelAr: "موقف خاص", labelEn: "Parking", kind: "yesno" });
  sideId = side.id;
  detailEvent = await newEvent(adminA, "فحص التصدير", { details: [side.id, comp.id, park.id] });
  await adminA.call("POST", `/api/events/${detailEvent}/guests`, {
    name: "ضيف أول",
    phone: "0520000101",
    details: { [side.id]: "أهل العروس", [comp.id]: "مرافق، جواله 0521112223", [park.id]: true },
  });
  await adminA.call("POST", `/api/events/${detailEvent}/guests`, { name: "ضيف ثان" });
  let r = await managerA.call("POST", `/api/events/${detailEvent}/export`, { phones: false });
  const cols = r.data?.detailColumns ?? [];
  check(
    r.status === 200 &&
      cols.map((x) => x.id).join() === [side.id, comp.id, park.id].join() &&
      cols[0]?.labelAr === "الطرف" &&
      cols[0]?.labelEn === "Side",
    "export: one column per detail switched on, in the event's order",
    JSON.stringify(cols).slice(0, 160),
  );
  const first = r.data?.rows?.find((x) => x.name === "ضيف أول");
  check(
    first?.details?.[0] === "أهل العروس" &&
      first?.details?.[1] === "مرافق، جواله [phone]" &&
      first?.details?.[2] === true &&
      !("phone" in first),
    "export: typed values, and a number typed into a detail hidden without phones",
    JSON.stringify(first?.details),
  );
  check(r.data?.rows?.find((x) => x.name === "ضيف ثان")?.details?.join("|") === "||", "export: a guest without values has empty cells");
  r = await adminA.call("POST", `/api/events/${detailEvent}/export`, { phones: true });
  const withPhones = r.data?.rows?.find((x) => x.name === "ضيف أول");
  check(
    withPhones?.details?.[1] === "مرافق، جواله 0521112223" && withPhones?.phone === "0520000101",
    "export: with phones, the detail keeps the number (phones rule unchanged)",
  );
  r = await coordA.call("POST", `/api/events/${detailEvent}/export`, { phones: false });
  check(r.status === 403, "export: a coordinator still cannot export", String(r.status));
  await managerA.call("PUT", `/api/events/${detailEvent}/details`, { ids: [side.id, park.id] });
  r = await managerA.call("POST", `/api/events/${detailEvent}/export`, { phones: false });
  check(
    r.data?.detailColumns?.map((x) => x.id).join() === [side.id, park.id].join(),
    "export: a detail switched off for the event is not exported",
  );
}

{
  await adminA.call("PATCH", `/api/library/details/${sideId}`, { required: true });
  let r = await managerA.call("POST", `/api/events/${detailEvent}/guests`, {
    name: "اسم من المساعد",
    notes: "المصدر: https://example.org",
  });
  check(
    r.status === 400 && /^detail_required:/.test(r.data?.error ?? ""),
    "required: an add without the required detail is refused and names it",
    String(r.data?.error),
  );
  r = await managerA.call("POST", `/api/events/${detailEvent}/guests`, {
    name: "اسم من المساعد",
    notes: "المصدر: https://example.org",
    details: { [sideId]: "أهل العريس" },
  });
  check(
    r.status === 201 && r.data?.guest?.details?.[sideId] === "أهل العريس",
    "required: with the value the screen now asks for, the add goes through",
    String(r.status),
  );
  r = await managerA.call("POST", `/api/events/${detailEvent}/guests`, { name: "اسم آخر", details: { [sideId]: "قيمة غريبة" } });
  check(
    r.status === 400 && /^detail_invalid:/.test(r.data?.error ?? ""),
    "required: a value outside the choices is refused and named",
    String(r.data?.error),
  );
  await adminA.call("PATCH", `/api/library/details/${sideId}`, { required: false });
}

let sessEvent,
  sessIds = [];
{
  sessEvent = await newEvent(adminA, "فحص الجلسات");
  let r = await managerA.call("GET", `/api/events/${sessEvent}/config`);
  sessIds = (r.data?.sessions ?? []).map((x) => x.id);
  check(
    r.status === 200 && r.data?.sessions?.map((x) => x.name).join() === "الاستقبال,الحفل,العشاء" && r.data?.answerSessions === false,
    "sessions: the event's config lists its sessions with guest counts; choosing is off",
  );
  r = await coordA.call("POST", `/api/events/${sessEvent}/sessions`, { name: "س" });
  check(r.status === 403, "sessions: a coordinator cannot add one");
  r = await clientA.call("GET", `/api/events/${sessEvent}/config`);
  check(r.status === 403, "sessions: the client cannot read the settings");
  r = await managerA.call("POST", `/api/events/${sessEvent}/sessions`, { name: "الحفل اللاحق", startsAt: "23:00" });
  const added = r.data?.sessions?.find((x) => x.name === "الحفل اللاحق");
  check(
    r.status === 201 && added?.startsAt === "23:00" && r.data.sessions.at(-1)?.id === added?.id,
    "sessions: an event manager adds one, with a time, at the end",
  );
  r = await managerA.call("POST", `/api/events/${sessEvent}/sessions`, { name: "الأستقبال" });
  check(r.status === 409 && r.data?.error === "name_taken", "sessions: a name the event has (spelling variants too) is refused");
  r = await managerA.call("POST", `/api/events/${sessEvent}/sessions`, { name: "س", startsAt: "26:00" });
  check(r.status === 400 && r.data?.error === "time_invalid", "sessions: a bad time is refused");
  const was = (await managerA.call("GET", `/api/events/${sessEvent}/config`)).data?.sessions?.find((x) => x.id === sessIds[1]);
  r = await managerA.call("PATCH", `/api/events/${sessEvent}/sessions/${sessIds[1]}`, {
    name: "الحفل الرئيسي",
    startsAt: "20:00",
    base: { name: was?.name, startsAt: was?.startsAt ?? null },
  });
  check(r.status === 200 && r.data?.sessions?.find((x) => x.id === sessIds[1])?.name === "الحفل الرئيسي", "sessions: renamed with a time");
  const e = await eventOf(coordA, sessEvent);
  check(
    e?.sessions?.find((x) => x.id === sessIds[1])?.name === "الحفل الرئيسي" &&
      e?.sessions?.find((x) => x.id === sessIds[1])?.startsAt === "20:00",
    "sessions: the team sees the new name",
  );
  const all = [...sessIds, added.id];
  r = await managerA.call("PUT", `/api/events/${sessEvent}/sessions/order`, { ids: [...all].reverse() });
  check(r.status === 200 && r.data?.sessions?.map((x) => x.id).join() === [...all].reverse().join(), "sessions: put in a new order");
  r = await managerA.call("PUT", `/api/events/${sessEvent}/sessions/order`, { ids: all.slice(1) });
  check(r.status === 400, "sessions: an order that leaves one out is refused");
  const g = (await managerA.call("POST", `/api/events/${sessEvent}/guests`, { name: "ضيف في الجلسة", sessionId: sessIds[0] })).data?.guest;
  r = await managerA.call("DELETE", `/api/events/${sessEvent}/sessions/${sessIds[0]}`);
  check(
    r.status === 409 && r.data?.error === "session_in_use" && r.data?.guests === 1,
    "sessions: one with a guest cannot be removed",
    JSON.stringify(r.data),
  );
  r = await managerA.call("DELETE", `/api/events/${sessEvent}/sessions/${added.id}`);
  check(r.status === 200 && !r.data?.sessions?.some((x) => x.id === added.id), "sessions: an empty one is removed");
  await managerA.call("DELETE", `/api/guests/${g.id}`, { version: g.version });
  r = await managerA.call("DELETE", `/api/events/${sessEvent}/sessions/${sessIds[0]}`);
  const kept = await one(`SELECT session_id FROM guest WHERE id = '${g.id}'`);
  check(
    r.status === 200 && kept === null,
    "sessions: removable once its only guest is deleted; the deleted guest's session is cleared",
    `${r.status} ${kept}`,
  );
  sessIds = sessIds.slice(1);
  r = await adminB.call("PATCH", `/api/events/${sessEvent}/sessions/${sessIds[0]}`, { name: "x" });
  check(r.status === 404, "sessions: another organisation cannot touch them", String(r.status));
  const closed = await newEvent(adminA, "فحص الجلسات المغلقة");
  await adminA.call("POST", `/api/events/${closed}/status`, { action: "close" });
  r = await managerA.call("POST", `/api/events/${closed}/sessions`, { name: "س" });
  check(r.status === 409 && r.data?.error === "event_closed", "sessions: a closed event's sessions are read only");
}

{
  const guest = (await managerA.call("POST", `/api/events/${sessEvent}/guests`, { name: "ضيف صفحة الرد", seats: 3, sessionId: sessIds[0] }))
    .data?.guest;
  const other = await newEvent(adminA, "فحص فعالية أخرى");
  const otherSession = (await managerA.call("GET", `/api/events/${other}/config`)).data?.sessions?.[0]?.id;
  const mint = async (seats) => {
    const token = randomBytes(24).toString("base64url");
    const hash = createHash("sha256").update(token).digest("hex");
    await sql(
      `INSERT INTO answer_token (id, org_id, event_id, guest_id, token_hash, seats_max, created_at) VALUES ('tok_${RUN}_${randomBytes(4).toString("hex")}', '${ORG_A}', '${sessEvent}', '${guest.id}', '${hash}', ${seats}, ${Date.now()});`,
    );
    return token;
  };
  const guestPage = new Client(BASE);
  let token = await mint(3);
  let r = await guestPage.call("GET", `/api/answer/${token}`);
  check(
    r.status === 200 && Array.isArray(r.data?.sessions) && r.data.sessions.length === 0 && r.data?.guest?.session?.id === sessIds[0],
    "answer: choosing a session is off by default; the guest's own session is shown",
    JSON.stringify(r.data?.guest?.session),
  );
  r = await guestPage.call("POST", `/api/answer/${token}`, { answer: "attend", seats: 2, sessionId: sessIds[1] });
  check(r.status === 400 && r.data?.error === "session_invalid", "answer: a session sent while choosing is off is refused");
  r = await coordA.call("PUT", `/api/events/${sessEvent}/answer-options`, { answerSessions: true });
  check(r.status === 403, "answer: a coordinator cannot switch it on");
  r = await managerA.call("PUT", `/api/events/${sessEvent}/answer-options`, { answerSessions: true });
  check(
    r.status === 200 && r.data?.answerSessions === true && (await eventOf(managerA, sessEvent))?.answerSessions === true,
    "answer: an event manager switches it on",
  );
  r = await guestPage.call("GET", `/api/answer/${token}`);
  check(
    r.data?.sessions?.map((x) => x.id).join() === [...sessIds].reverse().join() && r.data.sessions.some((x) => x.startsAt === "20:00"),
    "answer: the page offers the event's sessions in order, with times",
    JSON.stringify(r.data?.sessions?.map((x) => x.name)),
  );
  r = await guestPage.call("POST", `/api/answer/${token}`, { answer: "attend", seats: 2, sessionId: otherSession });
  check(r.status === 400 && r.data?.error === "session_invalid", "answer: another event's session is refused");
  r = await guestPage.call("POST", `/api/answer/${token}`, { answer: "attend", seats: 2, sessionId: sessIds[1] });
  const row = (await sql(`SELECT status, seats, session_id, answer_via FROM guest WHERE id = '${guest.id}'`))[0][0];
  check(
    r.status === 200 &&
      r.data?.sessionId === sessIds[1] &&
      row[0] === "confirmed" &&
      row[1] === 2 &&
      row[2] === sessIds[1] &&
      row[3] === "link",
    "answer: attending with a chosen session sets status, seats and session",
    JSON.stringify(row),
  );
  r = await guestPage.call("POST", `/api/answer/${token}`, { answer: "attend", seats: 2 });
  check(r.status === 200 && r.data?.sessionId === sessIds[1], "answer: attending again without a session keeps the chosen one");
  const note = "أعتذر لسفري، وأتمنى لكم حفلا سعيدا (فحص)";
  r = await guestPage.call("POST", `/api/answer/${token}`, { answer: "decline", note });
  check(r.status === 200 && r.data?.answer === "decline" && r.data?.noted === true, "answer: a decline with a note");
  const msgs = (await managerA.call("GET", `/api/events/${sessEvent}/messages`)).data;
  const reply = msgs?.replies?.find((x) => x.guestId === guest.id);
  check(
    reply?.body === note && reply?.meaning === "decline" && reply?.channel === "link",
    "answer: the team reads the note in the guest's messages",
    JSON.stringify(reply),
  );
  check(
    (await one(`SELECT session_id FROM guest WHERE id = '${guest.id}'`)) === sessIds[1],
    "answer: the decline left the session as it was",
  );
  token = await mint(3);
  r = await guestPage.call("POST", `/api/answer/${token}`, { answer: "decline", note: "x".repeat(800) });
  const longest = await one(`SELECT max(length(body)) FROM message WHERE guest_id = '${guest.id}' AND direction = 'in'`);
  check(r.status === 200 && longest === 500, "answer: a long note is cut at 500 characters", String(longest));
  r = await guestPage.call("POST", `/api/answer/${token}`, { answer: "attend", seats: 1, sessionId: sessIds[0], note: "لا تحفظ" });
  const notes = await one(`SELECT count(*) FROM message WHERE guest_id = '${guest.id}' AND direction = 'in'`);
  check(r.status === 200 && r.data?.noted === false && notes === 2, "answer: a note sent with attending is not kept", String(notes));
  r = await guestPage.call("POST", `/api/answer/${token}`, { answer: "decline", note: "   " });
  check(r.status === 200 && r.data?.noted === false, "answer: an empty note is no note");
  r = await adminB.call("GET", `/api/events/${sessEvent}/messages`);
  check(r.status === 404 || r.status === 403, "answer: another organisation cannot read the note", String(r.status));
}

end();
