import { Client, enrolAuthenticator, firstValue, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const BASE = localBase(process.argv[2]);
const sql = localSql(BASE);
const one = (command) => firstValue(sql, command);
const { check, end } = proofs();
const RUN = Date.now().toString(36);
const DAY = 86_400_000;
const CRON_WORK_GRACE_MS = 15_000;
const brief = (r) => `${r.status} ${typeof r.data === "object" ? JSON.stringify(r.data).slice(0, 120) : String(r.data).slice(0, 80)}`;
const notFound = (r) => r.status === 404 && r.data?.error === "not_found";

const applied = (await sql("SELECT name FROM d1_migrations"))[0].flat();
if (!applied.some((n) => String(n).includes("event_access")))
  throw new Error(`the Worker at ${BASE} does not have the event access migration: ${applied.join(", ")}`);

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

const emailOf = (key) => `access-${RUN}-${key}@check.example`.toLowerCase();
async function newPerson(key) {
  const c = new Client(BASE);
  return { c, ...(await signUp(c, emailOf(key), `فحص ${key}`)) };
}

const KEYS = [
  ["adminA", "A", "admin"],
  ["managerN", "A", "manager"],
  ["managerAll", "A", "manager"],
  ["coordN", "A", "coordinator"],
  ["coordAll", "A", "coordinator"],
  ["clientN", "A", "client"],
  ["clientAll", "A", "client"],
  ["adminB", "B", "admin"],
  ["managerB", "B", "manager"],
];
const people = {};
for (const [key] of KEYS) people[key] = await newPerson(key);
const ORG_A = `org_acc_${RUN}_a`;
const ORG_B = `org_acc_${RUN}_b`;
const now = Date.now();
const MEM = (k) => `mem_acc_${RUN}_${k}`;
const membersOf = (org) => KEYS.filter(([, o]) => o === org).map(([k, , role]) => ({ email: people[k].email, role, memberId: MEM(k) }));
await makeOrganisation(sql, { id: ORG_A, name: "جهة فحص الصلاحيات أ", slug: `acc-${RUN}-a`, members: membersOf("A") });
await makeOrganisation(sql, { id: ORG_B, name: "جهة فحص الصلاحيات ب", slug: `acc-${RUN}-b`, members: membersOf("B") });
for (const key of ["adminA", "adminB"]) await enrolAuthenticator(people[key].c, people[key].password);
const C = Object.fromEntries(Object.entries(people).map(([k, v]) => [k, v.c]));
const { adminA, managerN, managerAll, coordN, coordAll, clientN, clientAll, adminB, managerB } = C;
const userIdOf = async (k) => one(`SELECT id FROM "user" WHERE email = '${people[k].email}'`);

async function newEvent(c, nameAr, extra = {}) {
  const r = await c.call("POST", "/api/events", {
    nameAr,
    startsOn: "2026-12-31",
    venue: "قاعة الفحص",
    sessions: ["الاستقبال", "الحفل"],
    categories: [{ name: "كبار الشخصيات" }],
    ...extra,
  });
  if (r.status !== 201) throw new Error(`create ${nameAr}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.id;
}
async function addGuest(c, eventId, body) {
  const r = await c.call("POST", `/api/events/${eventId}/guests`, body);
  if (r.status !== 201) throw new Error(`add guest: ${r.status} ${JSON.stringify(r.data)}`);
  return { ...r.data.guest, personId: r.data.person.id };
}
const listIds = async (c) => ((await c.call("GET", "/api/events")).data?.events ?? []).map((e) => e.id);

const E1 = await newEvent(adminA, "فحص الصلاحيات: فعالية أولى");
const E2 = await newEvent(adminA, "فحص الصلاحيات: فعالية ثانية");
const EB = await newEvent(adminB, "فحص الصلاحيات: فعالية جهة أخرى");
const G1 = await addGuest(adminA, E1, { name: "ضيف الفعالية الأولى", phone: "0520999101", email: emailOf("guest-1") });
const G12a = await addGuest(adminA, E1, { name: "ضيف الفعاليتين", phone: "0520999102" });
const G12b = await addGuest(adminA, E2, { name: "ضيف الفعاليتين", phone: "0520999102" });
const G2 = await addGuest(adminA, E2, { name: "ضيف الفعالية الثانية", phone: "0520999103" });
const GB = await addGuest(adminB, EB, { name: "ضيف جهة أخرى", phone: "0520999104" });
check(
  G12a.personId && G12a.personId === G12b.personId,
  "setup: the same person in two events is one person",
  `${G12a.personId} ${G12b.personId}`,
);
const imp2 = await adminA.call("POST", `/api/events/${E2}/import`, { fileName: "فحص.xlsx", rows: [{ name: "ضيف مستورد ثان" }] });
const imp1 = await adminA.call("POST", `/api/events/${E1}/import`, { fileName: "فحص.xlsx", rows: [{ name: "ضيف مستورد أول" }] });
const J1 = imp1.data?.jobId;
const J2 = imp2.data?.jobId;
check(Boolean(J1 && J2), "setup: one import in each event", `${brief(imp1)} ${brief(imp2)}`);
const sessionsOf = async (e) => (await adminA.call("GET", `/api/events/${e}`)).data?.event?.sessions ?? [];
const S1 = (await sessionsOf(E1))[0]?.id;
const S2 = (await sessionsOf(E2))[0]?.id;
for (const [e, tag] of [
  [E1, "1"],
  [E2, "2"],
]) {
  await sql(
    `INSERT INTO send_batch (id, org_id, event_id, channel, kind, state, run_at, created_at) VALUES ('sb_${RUN}_${tag}', '${ORG_A}', '${e}', 'email', 'reminder', 'scheduled', ${now + DAY}, ${now});` +
      ` INSERT INTO assistant_request (id, org_id, event_id, kind, request, proposals, created_at) VALUES ('ar_${RUN}_${tag}', '${ORG_A}', '${e}', 'find_guests', 'فحص', '{"proposals":[]}', ${now});`,
  );
}
await sql(`INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, state, created_at)
  VALUES ('prior_${RUN}', '${ORG_A}', '${E1}', '${G1.id}', 'out', 'outside', 'invitation', 'sent', ${now})`);

{
  let r = await adminA.call("GET", "/api/members");
  const before = r.data?.members ?? [];
  check(
    r.status === 200 && before.length === 7 && before.every((m) => m.events === "all"),
    "team: every member starts on every event (the default)",
    JSON.stringify(before.map((m) => m.events)),
  );
  for (const k of ["managerN", "coordN", "clientN"]) {
    r = await adminA.call("PUT", `/api/members/${MEM(k)}/events`, { events: [E1] });
    check(
      r.status === 200 && JSON.stringify(r.data?.events) === JSON.stringify([E1]),
      `team: the admin narrows ${k} to one event`,
      brief(r),
    );
  }
  r = await adminA.call("GET", "/api/members");
  const byId = new Map((r.data?.members ?? []).map((m) => [m.id, m.events]));
  check(
    ["managerN", "coordN", "clientN"].every((k) => JSON.stringify(byId.get(MEM(k))) === JSON.stringify([E1])) &&
      ["adminA", "managerAll", "coordAll", "clientAll"].every((k) => byId.get(MEM(k)) === "all"),
    "team: the list shows each narrowing, and everyone else on every event",
  );
  r = await adminA.call("PUT", `/api/members/${MEM("adminA")}/events`, { events: [E1] });
  check(r.status === 400 && r.data?.error === "role_not_narrowable", "team: an admin cannot be narrowed", brief(r));
  r = await adminA.call("PUT", `/api/members/${MEM("managerAll")}/events`, { events: [EB] });
  check(r.status === 400 && r.data?.error === "event_invalid", "team: another organisation's event cannot be given", brief(r));
  r = await adminA.call("PUT", `/api/members/${MEM("managerAll")}/events`, { events: "some" });
  check(r.status === 400 && r.data?.error === "events_invalid", "team: a malformed narrowing is refused", brief(r));
  r = await adminA.call("PUT", `/api/members/${MEM("managerAll")}/events`, {});
  check(r.status === 400 && r.data?.error === "events_invalid", "team: a narrowing must be stated", brief(r));
  r = await adminA.call("PUT", `/api/members/${MEM("managerB")}/events`, { events: [E1] });
  check(notFound(r), "team: another organisation's member cannot be narrowed (404)", brief(r));
  r = await adminB.call("PUT", `/api/members/${MEM("managerN")}/events`, { events: "all" });
  check(notFound(r), "team: the other organisation's admin cannot change ours (404)", brief(r));
  for (const [k, c] of [
    ["managerAll", managerAll],
    ["coordAll", coordAll],
    ["clientAll", clientAll],
    ["managerN", managerN],
  ]) {
    r = await c.call("PUT", `/api/members/${MEM("coordN")}/events`, { events: "all" });
    check(r.status === 403, `team: ${k} cannot change anyone's events`, brief(r));
  }
  r = await managerAll.call("GET", "/api/members");
  check(r.status === 403, "team: an event manager does not read the team");
  const limited = await one(`SELECT count(*) FROM member_event_limit WHERE org_id = '${ORG_A}'`);
  const assigned = await one(`SELECT count(*) FROM member_event WHERE org_id = '${ORG_A}'`);
  check(limited === 3 && assigned === 3, "team: three narrowed members, three assignments in the database", `${limited} ${assigned}`);
}

{
  for (const [k, c, narrowed] of [
    ["adminA", adminA, false],
    ["managerN", managerN, true],
    ["managerAll", managerAll, false],
    ["coordN", coordN, true],
    ["coordAll", coordAll, false],
    ["clientN", clientN, true],
    ["clientAll", clientAll, false],
  ]) {
    const ids = await listIds(c);
    const me = (await c.call("GET", "/api/me")).data;
    if (narrowed) {
      check(ids.length === 1 && ids[0] === E1, `${k}: the list holds only the assigned event`, JSON.stringify(ids));
      check(notFound(await c.call("GET", `/api/events/${E2}`)), `${k}: another event of the organisation answers 404`);
      check((await c.call("GET", `/api/events/${E1}`)).status === 200, `${k}: the assigned event opens`);
      check(
        me?.narrowed === true && me?.eventCount === 1,
        `${k}: /api/me says narrowed and counts one event`,
        JSON.stringify({ n: me?.narrowed, c: me?.eventCount }),
      );
    } else {
      check(ids.includes(E1) && ids.includes(E2), `${k}: the list holds both events`, JSON.stringify(ids));
      check(
        (await c.call("GET", `/api/events/${E2}`)).status === 200 && (await c.call("GET", `/api/events/${E1}`)).status === 200,
        `${k}: either event opens`,
      );
      check(
        me?.narrowed === false && me?.eventCount === 2,
        `${k}: /api/me says not narrowed`,
        JSON.stringify({ n: me?.narrowed, c: me?.eventCount }),
      );
    }
    check(notFound(await c.call("GET", `/api/events/${EB}`)), `${k}: the other organisation's event answers 404`);
  }
  const me = (await managerN.call("GET", "/api/me")).data;
  check(
    !me?.grants?.includes("people.edit") && me?.grants?.includes("people.read") && me?.grants?.includes("event.create"),
    "managerN: the screens lose the directory edit, and nothing else",
  );
  const adminId = await userIdOf("adminA");
  await sql(`INSERT INTO member_event_limit (org_id, user_id, updated_at) VALUES ('${ORG_A}', '${adminId}', ${now});`);
  const ids = await listIds(adminA);
  check(
    ids.includes(E1) && ids.includes(E2) && (await adminA.call("GET", `/api/events/${E2}`)).status === 200,
    "admin: a stored narrowing never narrows an admin",
  );
  await sql(`DELETE FROM member_event_limit WHERE org_id = '${ORG_A}' AND user_id = '${adminId}';`);
}

{
  const families = [
    ["event: read", "GET", (e) => `/api/events/${e}`, undefined, [200]],
    ["event: close or archive", "POST", (e) => `/api/events/${e}/status`, { action: "nope" }, [400]],
    ["event: delete (admins only)", "DELETE", (e) => `/api/events/${e}`, undefined, [403]],
    ["event: restore (admins only)", "POST", (e) => `/api/events/${e}/restore`, undefined, [403]],
    ["export", "POST", (e) => `/api/events/${e}/export`, { phones: true }, [200]],
    ["guests: the list", "GET", (e) => `/api/events/${e}/guests`, undefined, [200]],
    ["guests: live sync", "GET", (e) => `/api/events/${e}/guests?since=1`, undefined, [200]],
    ["guests: add", "POST", (e) => `/api/events/${e}/guests`, { name: "ضيف يضيفه المدير" }, [201]],
    ["activity (dashboard feed)", "GET", (e) => `/api/events/${e}/activity`, undefined, [200]],
    ["import", "POST", (e) => `/api/events/${e}/import`, { rows: [{ name: "ضيف مستورد من المدير" }] }, [201]],
    ["settings: the event's switches", "GET", (e) => `/api/events/${e}/config`, undefined, [200]],
    ["settings: categories", "PUT", (e) => `/api/events/${e}/categories`, { ids: "x" }, [400]],
    ["settings: details", "PUT", (e) => `/api/events/${e}/details`, { ids: "x" }, [400]],
    ["sessions: add", "POST", (e) => `/api/events/${e}/sessions`, { name: "" }, [400]],
    ["sessions: rename", "PATCH", (e) => `/api/events/${e}/sessions/${e === E1 ? S1 : S2}`, {}, [400]],
    ["sessions: order", "PUT", (e) => `/api/events/${e}/sessions/order`, { ids: "x" }, [400]],
    ["settings: answer options", "PUT", (e) => `/api/events/${e}/answer-options`, {}, [400]],
    ["save as kind (admins only)", "POST", (e) => `/api/events/${e}/save-as-kind`, { nameAr: "نوع" }, [403]],
    ["invitations: consent read", "GET", (e) => `/api/events/${e}/consent`, undefined, [200]],
    ["invitations: consent", "POST", (e) => `/api/events/${e}/consent`, { accepted: true }, [201]],
    ["sends: the list", "GET", (e) => `/api/events/${e}/sends`, undefined, [200]],
    ["messages", "GET", (e) => `/api/events/${e}/messages`, undefined, [200]],
    [
      "assistant: find for the event",
      "POST",
      () => "/api/assistant/find",
      (e) => ({ eventId: e, request: "أعضاء مجلس إدارة تجريبي" }),
      [403],
    ],
  ];
  for (const [name, method, path, body, mineOk] of families) {
    const b = (e) => (typeof body === "function" ? body(e) : body);
    const other = await managerN.call(method, path(E2), b(E2));
    check(notFound(other), `route ${name}: another event answers 404`, brief(other));
    const mine = await managerN.call(method, path(E1), b(E1));
    check(mineOk.includes(mine.status), `route ${name}: the assigned event passes`, brief(mine));
  }
  check(
    (await one(`SELECT count(*) FROM guest WHERE event_id = '${E2}' AND name IN ('ضيف يضيفه المدير', 'ضيف مستورد من المدير')`)) === 0,
    "route families: nothing was added to the other event",
  );
  check(
    (await one(`SELECT count(*) FROM consent WHERE event_id = '${E2}'`)) === 0,
    "route families: the consent was not recorded on the other event",
  );

  for (const [route, kind] of [
    ["invitations", "invitation"],
    ["reminders", "reminder"],
  ]) {
    const other = await managerN.call("POST", `/api/events/${E2}/${route}`, { channel: "email", guestIds: [G2.id] });
    check(notFound(other), `route ${route}: another event answers 404`, brief(other));
    const mine = await managerN.call("POST", `/api/events/${E1}/${route}`, { channel: "email", guestIds: [G1.id] });
    check(
      mine.status === 202 && mine.data?.queued === 1 && mine.data?.skipped?.length === 0 && Boolean(mine.data?.batchId),
      `route ${route}: the assigned event queues one email`,
      brief(mine),
    );
    const sends = await managerN.call("GET", `/api/events/${E1}/sends`);
    check(
      sends.status === 200 &&
        sends.data?.sends?.some(
          (row) => row.id === mine.data?.batchId && row.channel === "email" && row.kind === kind && row.queued === 1 && row.skipped === 0,
        ),
      `route ${route}: the send history records one queued email`,
    );
    check(
      (await one(`SELECT count(*) FROM send_batch
      WHERE event_id = '${E2}' AND kind = '${kind}' AND id != 'sb_${RUN}_2'`)) === 0,
      `route ${route}: no email send was added to the other event`,
    );
  }

  const freeIn = async (e) =>
    (await adminA.call("POST", `/api/events/${e}/sessions`, { name: `جلسة حرة ${e.slice(0, 4)}` })).data?.sessions?.find((x) =>
      x.name.startsWith("جلسة حرة"),
    )?.id;
  const f1 = await freeIn(E1);
  const f2 = await freeIn(E2);
  let r = await managerN.call("DELETE", `/api/events/${E2}/sessions/${f2}`);
  check(
    notFound(r) && (await one(`SELECT count(*) FROM event_session WHERE id = '${f2}'`)) === 1,
    "route sessions: remove in another event answers 404 and keeps it",
    brief(r),
  );
  r = await managerN.call("DELETE", `/api/events/${E1}/sessions/${f1}`);
  check(r.status === 200, "route sessions: remove in the assigned event", brief(r));

  r = await managerN.call("POST", `/api/events/${E2}/sends/sb_${RUN}_2/cancel`);
  check(
    notFound(r) && (await one(`SELECT state FROM send_batch WHERE id = 'sb_${RUN}_2'`)) === "scheduled",
    "route sends: cancel in another event answers 404 and the send stays",
    brief(r),
  );
  r = await managerN.call("POST", `/api/events/${E1}/sends/sb_${RUN}_1/cancel`);
  check(r.status === 200, "route sends: cancel in the assigned event", brief(r));
  r = await managerN.call("POST", `/api/events/${E1}/sends/sb_${RUN}_2/cancel`);
  check(
    notFound(r) && (await one(`SELECT state FROM send_batch WHERE id = 'sb_${RUN}_2'`)) === "scheduled",
    "route sends: the other event's send cannot be reached through the assigned event's address",
    brief(r),
  );

  r = await managerN.call("PATCH", `/api/guests/${G2.id}`, { version: G2.version, changes: { notes: "ليس لي" } });
  check(
    notFound(r) && (await one(`SELECT notes FROM guest WHERE id = '${G2.id}'`)) === null,
    "route guests: edit a guest of another event answers 404 and changes nothing",
    brief(r),
  );
  r = await managerN.call("PATCH", `/api/guests/${G1.id}`, { version: G1.version, changes: { notes: "ملاحظة المدير" } });
  check(r.status === 200 && r.data?.guest?.notes === "ملاحظة المدير", "route guests: edit a guest of the assigned event", brief(r));
  r = await managerN.call("DELETE", `/api/guests/${G2.id}`, { version: G2.version });
  check(
    notFound(r) && (await one(`SELECT deleted_at FROM guest WHERE id = '${G2.id}'`)) === null,
    "route guests: delete a guest of another event answers 404 and keeps the guest",
    brief(r),
  );
  const g1 = (await managerN.call("PATCH", `/api/guests/${G1.id}`, { version: G1.version + 1, changes: { seats: 2 } })).data?.guest;
  r = await managerN.call("DELETE", `/api/guests/${G1.id}`, { version: g1?.version });
  check(r.status === 200, "route guests: delete a guest of the assigned event", brief(r));
  r = await managerN.call("POST", `/api/guests/${G1.id}/restore`, { version: r.data?.guest?.version });
  check(r.status === 200, "route guests: restore a guest of the assigned event", brief(r));
  await adminA.call("DELETE", `/api/guests/${G2.id}`, { version: G2.version });
  r = await managerN.call("POST", `/api/guests/${G2.id}/restore`, { version: G2.version + 1 });
  check(
    notFound(r) && (await one(`SELECT deleted_at FROM guest WHERE id = '${G2.id}'`)) !== null,
    "route guests: restore a guest of another event answers 404 and leaves it deleted",
    brief(r),
  );
  await adminA.call("POST", `/api/guests/${G2.id}/restore`, { version: G2.version + 1 });

  r = await managerN.call("POST", `/api/guests/${G2.id}/answer-links/revoke`);
  check(notFound(r), "route invitations: revoke the answer links of another event's guest answers 404", brief(r));
  r = await managerN.call("POST", `/api/guests/${G1.id}/answer-links/revoke`);
  check(r.status === 200, "route invitations: revoke the answer links of an assigned event's guest", brief(r));
  await sql(`UPDATE guest SET needs_call_at = ${now} WHERE id IN ('${G1.id}', '${G2.id}');`);
  r = await managerN.call("POST", `/api/guests/${G2.id}/needs-call/clear`, { needsCallAt: now });
  check(
    notFound(r) && (await one(`SELECT needs_call_at FROM guest WHERE id = '${G2.id}'`)) !== null,
    "route messages: clear another event's guest's flag answers 404 and keeps it",
    brief(r),
  );
  r = await managerN.call("POST", `/api/guests/${G1.id}/needs-call/clear`, { needsCallAt: now });
  check(r.status === 200, "route messages: clear the flag on an assigned event's guest", brief(r));

  r = await managerN.call("POST", `/api/imports/${J2}/undo`);
  check(
    notFound(r) && (await one(`SELECT undone_at FROM import_job WHERE id = '${J2}'`)) === null,
    "route import undo: another event's import answers 404 and stays",
    brief(r),
  );
  r = await managerN.call("POST", `/api/imports/${J1}/undo`);
  check(r.status === 200 && r.data?.removed === 1, "route import undo: the assigned event's import", brief(r));

  r = await managerN.call("POST", `/api/assistant/ar_${RUN}_2/accepted`, { names: [] });
  check(notFound(r), "route assistant: another event's request answers 404", brief(r));
  r = await managerN.call("POST", `/api/assistant/ar_${RUN}_1/accepted`, { names: [] });
  check(r.status === 200, "route assistant: the assigned event's request", brief(r));

  r = await managerN.call("GET", "/api/library");
  const all = (await managerAll.call("GET", "/api/library")).data;
  check(
    r.status === 200 && r.data?.usage?.events === 1 && all?.usage?.events === 2,
    "route library: a narrowed manager's counts cover only their events",
    `${r.data?.usage?.events} ${all?.usage?.events}`,
  );
}

{
  const P1 = G1.personId;
  const P12 = G12a.personId;
  const P2 = G2.personId;
  let r = await managerN.call("GET", "/api/people");
  const ids = (r.data?.people ?? []).map((p) => p.id);
  check(
    r.status === 200 && ids.includes(P1) && ids.includes(P12),
    "people: a narrowed manager sees the people invited to their events",
    JSON.stringify(ids.length),
  );
  check(!ids.includes(P2), "people: and not a person invited only to another event");
  const p12 = r.data?.people?.find((p) => p.id === P12);
  check(
    p12?.history?.length === 1 && p12.history[0].eventId === E1,
    "people: a person in both events shows only the assigned event in the list",
    JSON.stringify(p12?.history),
  );
  r = await managerN.call("GET", `/api/people?event=${E2}`);
  check(r.status === 200 && r.data?.total === 0, "people: filtering by another event finds nobody", brief(r));
  r = await managerN.call("GET", `/api/people/${P2}`);
  check(notFound(r), "people: another event's person answers 404", brief(r));
  r = await managerN.call("GET", `/api/people/${P12}`);
  check(
    r.status === 200 && r.data?.history?.length === 1 && r.data.history[0].eventId === E1 && r.data?.counts !== undefined,
    "people: a shared person's page shows only the assigned event",
    brief(r),
  );
  r = await managerAll.call("GET", `/api/people/${P12}`);
  check(r.status === 200 && r.data?.history?.length === 2, "people: a manager on every event sees both events", brief(r));
  r = await managerN.call("PATCH", `/api/people/${P1}`, { version: 1, changes: { position: "منصب جديد" } });
  check(
    r.status === 403 && r.data?.needs === "people.edit",
    "people: a narrowed manager does not edit the directory (an edit reaches every open event)",
    brief(r),
  );
  r = await managerAll.call("PATCH", `/api/people/${P1}`, { version: 1, changes: { position: "منصب تجريبي" } });
  check(r.status === 200, "people: a manager on every event still edits it", brief(r));
  r = await managerN.call("POST", `/api/people/${P1}/add`, { eventId: E2 });
  check(
    notFound(r) && (await one(`SELECT count(*) FROM guest WHERE event_id = '${E2}' AND person_id = '${P1}'`)) === 0,
    "people: adding to another event answers 404",
    brief(r),
  );
  r = await managerN.call("POST", `/api/people/${P2}/add`, { eventId: E1 });
  check(notFound(r), "people: adding a person they cannot see answers 404", brief(r));
  r = await coordN.call("GET", "/api/people");
  check(r.status === 403, "people: coordinators still have no directory");

  r = await managerN.call("POST", `/api/events/${E1}/copy`, { sourceEventId: E2 });
  check(notFound(r), "copy: from another event answers 404", brief(r));
  r = await managerN.call("POST", `/api/events/${E2}/copy`, { sourceEventId: E1 });
  check(notFound(r), "copy: into another event answers 404", brief(r));
  r = await managerAll.call("POST", `/api/events/${E1}/copy`, { sourceEventId: E2, who: "all" });
  check(r.status === 200 && typeof r.data?.add === "number", "copy: a manager on every event previews a copy between them", brief(r));
}

{
  for (const [name, method, path, body] of [
    ["the list", "GET", (e) => `/api/events/${e}/guests`],
    ["live sync", "GET", (e) => `/api/events/${e}/guests?since=1`],
    ["the activity", "GET", (e) => `/api/events/${e}/activity`],
    ["the messages", "GET", (e) => `/api/events/${e}/messages`],
    ["add a guest", "POST", (e) => `/api/events/${e}/guests`, { name: "ضيف يضيفه المنسق" }],
  ]) {
    const other = await coordN.call(method, path(E2), body);
    const mine = await coordN.call(method, path(E1), body);
    check(
      notFound(other) && (mine.status === 200 || mine.status === 201),
      `coordinator: ${name} of another event answers 404; of the assigned event works`,
      `${brief(other)} | ${brief(mine)}`,
    );
  }
  const g2 = (await adminA.call("GET", `/api/events/${E2}/guests`)).data?.guests?.find((g) => g.id === G2.id);
  let r = await coordN.call("PATCH", `/api/guests/${G2.id}`, { version: g2?.version, changes: { status: "confirmed" } });
  check(
    notFound(r) && (await one(`SELECT status FROM guest WHERE id = '${G2.id}'`)) === "not_called",
    "coordinator: a status change on another event's guest answers 404",
    brief(r),
  );
  const g1 = (await adminA.call("GET", `/api/events/${E1}/guests`)).data?.guests?.find((g) => g.id === G1.id);
  r = await coordN.call("PATCH", `/api/guests/${G1.id}`, { version: g1?.version, changes: { status: "confirmed" } });
  check(r.status === 200 && r.data?.guest?.status === "confirmed", "coordinator: a status change on the assigned event's guest", brief(r));
  r = await coordAll.call("GET", `/api/events/${E2}/guests`);
  check(r.status === 200 && r.data?.guests?.some((g) => g.id === G2.id), "coordinator on every event: reads the other event's list");

  for (const [name, path] of [
    ["the event", (e) => `/api/events/${e}`],
    ["the report's list", (e) => `/api/events/${e}/guests`],
    ["the dashboard feed", (e) => `/api/events/${e}/activity`],
  ]) {
    const other = await clientN.call("GET", path(E2));
    const mine = await clientN.call("GET", path(E1));
    check(
      notFound(other) && mine.status === 200,
      `client: ${name} of another event answers 404; of the assigned event works`,
      `${brief(other)} | ${brief(mine)}`,
    );
  }
  r = await clientAll.call("GET", `/api/events/${E2}/activity`);
  check(r.status === 200, "client on every event: reads the other event's dashboard feed");
}

let E3;
{
  E3 = await newEvent(managerN, "فحص الصلاحيات: فعالية ينشئها المدير");
  let ids = await listIds(managerN);
  check(
    ids.includes(E3) && ids.includes(E1) && !ids.includes(E2),
    "owner: the narrowed manager's new event joins their list",
    JSON.stringify(ids),
  );
  check((await managerN.call("GET", `/api/events/${E3}`)).status === 200, "owner: and opens");
  const g = await managerN.call("POST", `/api/events/${E3}/guests`, { name: "ضيف في فعالية المدير", phone: "0520999105" });
  check(g.status === 201, "owner: they add guests to it", brief(g));
  let r = await adminA.call("GET", "/api/members");
  const ev = r.data?.members?.find((m) => m.id === MEM("managerN"))?.events;
  check(
    Array.isArray(ev) && ev.includes(E3) && ev.includes(E1) && ev.length === 2,
    "owner: the team screen shows the new event among theirs",
    JSON.stringify(ev),
  );
  check(
    !(await listIds(coordN)).includes(E3) && notFound(await coordN.call("GET", `/api/events/${E3}`)),
    "owner: another narrowed member does not get it",
  );
  const E4 = await newEvent(managerAll, "فحص الصلاحيات: فعالية مدير الكل");
  r = await adminA.call("GET", "/api/members");
  check(
    r.data?.members?.find((m) => m.id === MEM("managerAll"))?.events === "all" &&
      (await one(`SELECT count(*) FROM member_event WHERE event_id = '${E4}'`)) === 0,
    "owner: a manager on every event stays on every event (no assignment written)",
  );
  ids = await listIds(managerN);
  check(!ids.includes(E4), "owner: the other manager's new event is not in the narrowed list");
  r = await managerN.call("POST", `/api/people/${G1.personId}/add`, { eventId: E3 });
  check(r.status === 201, "people: a narrowed manager adds a person they see to another of their events", brief(r));
  r = await managerN.call("POST", `/api/events/${E3}/copy`, { sourceEventId: E1, who: "all" });
  check(r.status === 200 && typeof r.data?.add === "number", "copy: between two of their own events", brief(r));
}

{
  const inviteeN = await newPerson("inviteeN");
  const inviteeAll = await newPerson("inviteeAll");
  let r = await adminA.call("POST", "/api/invitations", { email: inviteeN.email, role: "coordinator", events: [E1] });
  const invN = r.data?.id;
  check(r.status === 201 && Boolean(invN), "invite: the admin invites a coordinator to one event", brief(r));
  r = await adminA.call("GET", "/api/members");
  const pending = r.data?.invitations?.find((i) => i.id === invN);
  check(
    JSON.stringify(pending?.events) === JSON.stringify([E1]),
    "invite: the pending invitation shows its event",
    JSON.stringify(pending),
  );
  r = await adminA.call("POST", "/api/invitations", { email: emailOf("x-admin"), role: "admin", events: [E1] });
  check(r.status === 400 && r.data?.error === "role_not_narrowable", "invite: an admin cannot be invited narrowed", brief(r));
  r = await adminA.call("POST", "/api/invitations", { email: emailOf("x-other"), role: "manager", events: [EB] });
  check(r.status === 400 && r.data?.error === "event_invalid", "invite: another organisation's event is refused", brief(r));
  r = await adminA.call("POST", "/api/invitations", { email: emailOf("x-bad"), role: "manager", events: 7 });
  check(r.status === 400 && r.data?.error === "events_invalid", "invite: a malformed narrowing is refused", brief(r));
  r = await inviteeN.c.call("POST", `/api/invitations/${invN}/accept`);
  check(r.status === 200 && r.data?.orgId === ORG_A, "invite: the coordinator accepts", brief(r));
  const ids = await listIds(inviteeN.c);
  check(
    ids.length === 1 && ids[0] === E1 && notFound(await inviteeN.c.call("GET", `/api/events/${E2}/guests`)),
    "invite: from the first request they reach only the chosen event",
    JSON.stringify(ids),
  );
  check((await inviteeN.c.call("GET", "/api/me")).data?.narrowed === true, "invite: /api/me says narrowed");

  r = await adminA.call("POST", "/api/invitations", { email: inviteeAll.email, role: "client" });
  check(r.status === 201, "invite: an invitation without a narrowing", brief(r));
  r = await inviteeAll.c.call("POST", `/api/invitations/${r.data?.id}/accept`);
  const all = await listIds(inviteeAll.c);
  check(
    r.status === 200 && all.includes(E1) && all.includes(E2) && all.includes(E3),
    "invite: is accepted onto every event (the default)",
    JSON.stringify(all),
  );

  const uid = await one(`SELECT id FROM "user" WHERE email = '${inviteeN.email}'`);
  const mem = await one(`SELECT id FROM member WHERE user_id = '${uid}' AND organization_id = '${ORG_A}'`);
  r = await adminA.call("DELETE", `/api/members/${mem}`);
  check(
    r.status === 200 &&
      (await one(`SELECT count(*) FROM member_event_limit WHERE user_id = '${uid}'`)) === 0 &&
      (await one(`SELECT count(*) FROM member_event WHERE user_id = '${uid}'`)) === 0,
    "team: removing a narrowed member clears their narrowing",
    brief(r),
  );
}

{
  let r = await adminA.call("PATCH", `/api/members/${MEM("clientN")}`, { role: "coordinator" });
  let ids = await listIds(clientN);
  check(
    r.status === 200 && ids.length === 1 && ids[0] === E1,
    "role: a narrowed client made coordinator stays narrowed",
    JSON.stringify(ids),
  );
  r = await adminA.call("PATCH", `/api/members/${MEM("clientN")}`, { role: "admin" });
  const uid = await userIdOf("clientN");
  check(
    r.status === 200 && (await one(`SELECT count(*) FROM member_event_limit WHERE user_id = '${uid}'`)) === 0,
    "role: a promotion to admin drops the narrowing",
    brief(r),
  );
  r = await adminA.call("PATCH", `/api/members/${MEM("clientN")}`, { role: "client" });
  ids = await listIds(clientN);
  check(
    r.status === 200 && ids.includes(E1) && ids.includes(E2),
    "role: back to client, they start again from every event",
    JSON.stringify(ids),
  );
  r = await adminA.call("PUT", `/api/members/${MEM("coordN")}/events`, { events: "all" });
  ids = await listIds(coordN);
  check(
    r.status === 200 &&
      r.data?.events === "all" &&
      ids.includes(E2) &&
      (await one(`SELECT count(*) FROM member_event WHERE user_id = '${await userIdOf("coordN")}'`)) === 0,
    "team: the admin puts a member back on every event",
    brief(r),
  );
  r = await adminA.call("PUT", `/api/members/${MEM("coordN")}/events`, { events: [] });
  ids = await listIds(coordN);
  check(
    r.status === 200 && ids.length === 0 && notFound(await coordN.call("GET", `/api/events/${E1}`)),
    "team: narrowed to no event, they reach none",
    JSON.stringify(ids),
  );
}

{
  const E5 = await newEvent(adminA, "فحص الصلاحيات: فعالية تحذف");
  let r = await adminA.call("PUT", `/api/members/${MEM("coordN")}/events`, { events: [E1, E5] });
  check(r.status === 200 && r.data?.events?.length === 2, "deleted: a member on two events", brief(r));
  await adminA.call("DELETE", `/api/events/${E5}`);
  let ids = await listIds(coordN);
  check(ids.length === 1 && ids[0] === E1, "deleted: a deleted event leaves their list", JSON.stringify(ids));
  r = await adminA.call("PUT", `/api/members/${MEM("coordN")}/events`, { events: [E1, E2] });
  check(
    r.status === 200 && [E1, E2, E5].every((x) => r.data?.events?.includes(x)) && r.data.events.length === 3,
    "deleted: a save from the screen (which lists only live events) keeps the deleted event's assignment",
    brief(r),
  );
  r = await adminA.call("PUT", `/api/members/${MEM("coordN")}/events`, { events: [E1, E5] });
  check(r.status === 400 && r.data?.error === "event_invalid", "deleted: a deleted event cannot be newly given", brief(r));
  await adminA.call("POST", `/api/events/${E5}/restore`);
  ids = await listIds(coordN);
  check(ids.includes(E5), "deleted: a restore brings it back to them", JSON.stringify(ids));
  await adminA.call("DELETE", `/api/events/${E5}`);
  await sql(`UPDATE event SET deleted_at = ${Date.now() - 31 * DAY} WHERE id = '${E5}' AND org_id = '${ORG_A}'`);
  check(
    (await one(`SELECT count(*) FROM event WHERE id = '${E5}' AND deleted_at IS NOT NULL`)) === 1 &&
      (await one(`SELECT count(*) FROM member_event WHERE event_id = '${E5}'`)) === 1,
    "purge: the expired event and assignment exist before cron",
  );
  const sched = await runCron();
  check(sched.status === 200 && sched.outcome === "ok", "purge: the local Worker's scheduled handler succeeds", String(sched.status));
  const purged = await cronWorkDone(
    async () =>
      (await one(`SELECT count(*) FROM event WHERE id = '${E5}'`)) === 0 &&
      (await one(`SELECT count(*) FROM member_event WHERE event_id = '${E5}'`)) === 0,
  );
  check(purged, "purge: an event removed for good takes its assignments with it");
  check(
    notFound(await adminA.call("GET", `/api/events/${E5}/answer-imports`)),
    "purge: answer import history answers 404 for an event removed for good",
  );
  ids = await listIds(coordN);
  check(ids.length === 2 && ids.includes(E1) && ids.includes(E2), "purge: the member keeps their other events", JSON.stringify(ids));
}

{
  let r = await adminB.call("GET", `/api/events/${E1}`);
  check(notFound(r), "isolation: the other organisation's admin cannot open our event");
  r = await managerB.call("GET", `/api/events/${E1}/guests`);
  check(notFound(r), "isolation: the other organisation's manager cannot read our list");
  r = await adminB.call("GET", "/api/members");
  check(
    r.status === 200 && r.data?.members?.length === 2 && r.data.members.every((m) => m.events === "all"),
    "isolation: the other organisation's team list shows none of our narrowings",
    JSON.stringify(r.data?.members?.map((m) => m.events)),
  );
  await adminB.call("PUT", `/api/members/${MEM("managerB")}/events`, { events: [EB] });
  const idsB = await listIds(managerB);
  check(
    idsB.length === 1 && idsB[0] === EB,
    "isolation: the other organisation narrows its own member to its own event",
    JSON.stringify(idsB),
  );
  r = await managerB.call("PATCH", `/api/guests/${GB.id}`, { version: GB.version, changes: { notes: "ملاحظة" } });
  check(r.status === 200, "isolation: and they work in it", brief(r));
  r = await managerN.call("PATCH", `/api/guests/${GB.id}`, { version: GB.version + 1, changes: { notes: "ليس لي" } });
  check(notFound(r), "isolation: our narrowed manager cannot reach the other organisation's guest", brief(r));
  check(
    (await one(`SELECT count(*) FROM member_event me JOIN event e ON e.id = me.event_id WHERE e.org_id <> me.org_id`)) === 0,
    "isolation: no assignment points across organisations",
  );
}

end();
