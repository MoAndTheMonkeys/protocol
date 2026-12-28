import { Client, enrolAuthenticator, firstValue, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const BASE = localBase(process.argv[2]);
const RUN = Date.now().toString(36);
const { check, end } = proofs();
const sql = localSql(BASE);
const one = (command) => firstValue(sql, command);

const applied = (await sql("SELECT name FROM d1_migrations"))[0].flat();
if (!applied.some((n) => String(n).includes("0007_people"))) {
  console.error(`the Worker at ${BASE} does not have migration 0007_people: ${applied.join(", ")}`);
  process.exit(2);
}

const accounts = {};
for (const key of ["adminA", "managerA", "coordA", "clientA", "adminB"]) {
  const c = new Client(BASE);
  const { email, password } = await signUp(c, `people-${RUN}-${key}@check.example`.toLowerCase(), `فحص ${key}`);
  accounts[key] = { c, email, password };
}
const ORG_A = `org_ppl_${RUN}_a`;
const ORG_B = `org_ppl_${RUN}_b`;
const member = (key, role) => ({ email: accounts[key].email, role, memberId: `mem_${RUN}_${key}` });
await makeOrganisation(sql, {
  id: ORG_A,
  name: "جهة فحص أ",
  slug: `ppl-${RUN}-a`,
  members: [member("adminA", "admin"), member("managerA", "manager"), member("coordA", "coordinator"), member("clientA", "client")],
});
await makeOrganisation(sql, { id: ORG_B, name: "جهة فحص ب", slug: `ppl-${RUN}-b`, members: [member("adminB", "admin")] });
for (const key of ["adminA", "adminB"]) await enrolAuthenticator(accounts[key].c, accounts[key].password);
const { adminA, managerA, coordA, clientA, adminB } = Object.fromEntries(Object.entries(accounts).map(([k, v]) => [k, v.c]));

const day = (offset) => new Date(Date.now() + 3 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
async function makeEvent(client, nameAr, startsOn) {
  const r = await client.call("POST", "/api/events", { nameAr, startsOn, categories: [{ name: "كبار الشخصيات" }, { name: "الضيوف" }] });
  if (r.status !== 201) throw new Error(`event ${nameAr}: ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
  const ev = (await client.call("GET", `/api/events/${r.data.id}`)).data.event;
  return { id: r.data.id, types: Object.fromEntries(ev.types.map((t) => [t.name, t.id])) };
}
async function addGuest(client, ev, g) {
  const r = await client.call("POST", `/api/events/${ev.id}/guests`, g);
  if (r.status !== 201) throw new Error(`add ${g.name}: ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
  return r.data;
}

const PAST = await makeEvent(adminA, "منتدى فحص سابق (تجريبي)", day(-30));
const CLOSED = await makeEvent(adminA, "حفل فحص يغلق (تجريبي)", day(20));
const OPEN = await makeEvent(adminA, "عشاء فحص مفتوح (تجريبي)", day(10));
const TARGET = await makeEvent(managerA, "ملتقى فحص جديد (تجريبي)", day(40));
const B_EVENT = await makeEvent(adminB, "فعالية جهة ب (تجريبي)", day(15));

const vip = PAST.types["كبار الشخصيات"];
const g1 = await addGuest(adminA, PAST, {
  honorific: "معالي",
  name: "خالد بن تجريب الافتراضي",
  phone: "0520999101",
  entity: "هيئة فحص",
  position: "رئيس",
  status: "confirmed",
  seats: 3,
  stars: 4,
  typeId: vip,
});
const g2 = await addGuest(adminA, PAST, { name: "فهد بن ناصر القصصي", entity: "شركة فحص للتقنية", status: "declined", seats: 2, stars: 2 });
const g3 = await addGuest(adminA, PAST, {
  name: "ريم بنت حمد النموذجي",
  phone: "0520999103",
  status: "confirmed",
  seats: 1,
  stars: 3,
  typeId: PAST.types["الضيوف"],
});
const g4 = await addGuest(adminA, PAST, { name: "سلطان بن فهد التدريبي", phone: "0520999101", status: "confirmed", seats: 1 });
const g5 = await addGuest(adminA, PAST, { name: "سارة بنت علي الوهمي", phone: "0520999106", status: "no_answer" });
check(
  g1.person?.id &&
    g1.person.matched === null &&
    (await adminA.call("GET", `/api/guests/${g1.guest.id}/person`)).data?.personId === g1.person.id,
  "a guest added by hand gets a new person, which the guest's card reads",
  JSON.stringify(g1.person),
);
check(g4.person?.id && g4.person.id !== g1.person.id, "a shared office number under another name is a different person");

const o1 = await addGuest(adminA, OPEN, {
  honorific: "معالي",
  name: "خالد بن تجريب الافتراضى",
  phone: "+966 520 999 101",
  entity: "جهة أخرى",
  stars: 4,
});
check(
  o1.person?.id === g1.person.id && o1.person.matched === "phone",
  "the same phone and name key (a spelling variant) links to the known person",
  JSON.stringify(o1.person),
);
const o2 = await addGuest(managerA, OPEN, { name: "فهد ابن ناصر القصصى", entity: "شركة  فحص للتقنيه" });
check(
  o2.person?.id === g2.person.id && o2.person.matched === "name",
  "the same name key and entity links to the known person (name match)",
  JSON.stringify(o2.person),
);
const o3 = await addGuest(adminA, OPEN, { name: "ريم بنت حمد النموذجي" });
check(
  o3.person?.id && o3.person.id !== g3.person.id && o3.person.matched === null,
  "a name alone, with no phone and no entity, does not link (ambiguous)",
);
const o1Dup = await addGuest(adminA, OPEN, { name: "خالد بن تجريب الافتراضي", phone: "0520999101" });
check(o1Dup.person?.id !== g1.person.id, "the known person already on this event's list is not linked twice");
let r = await adminA.call("DELETE", `/api/guests/${o1Dup.guest.id}`, { version: o1Dup.guest.version });
check(r.status === 200, "(the duplicate is deleted again)");
const again = await addGuest(adminA, CLOSED, { name: "خالد بن تجريب الافتراضي", phone: "0520999101" });
check(
  again.person?.id === g1.person.id && again.person.matched === "phone",
  "a person left with no live invitation does not make a later match ambiguous",
  JSON.stringify(again.person),
);
await adminA.call("DELETE", `/api/guests/${again.guest.id}`, { version: again.guest.version });

r = await adminA.call("POST", `/api/events/${OPEN.id}/import`, {
  fileName: "people-check.xlsx",
  mapping: {},
  rows: [
    { name: "سارة بنت علي الوهمى", phone: "00966520999106" },
    { name: "نايف بن خالد الحكائي", phone: "0520999107", entity: "جامعة فحص" },
    { name: "نايف بن خالد الحكائي", phone: "0520999107" },
  ],
});
check(
  r.status === 201 && r.data?.added === 2 && r.data?.knownPeople === 1,
  "an import links known people and makes new ones",
  JSON.stringify(r.data),
);
const saraOpen = await one(
  `SELECT person_id FROM guest WHERE org_id = '${ORG_A}' AND event_id = '${OPEN.id}' AND phone = '0520999106' AND deleted_at IS NULL`,
);
check(saraOpen === g5.person.id, "the imported row is the same person as in the past event");
const unlinked = await one(`SELECT count(*) FROM guest WHERE org_id = '${ORG_A}' AND person_id IS NULL`);
check(unlinked === 0, "every guest made through the app has its person at once", `${unlinked} unlinked`);
const crossOrg = await one(`SELECT count(*) FROM guest g JOIN person p ON p.id = g.person_id WHERE p.org_id <> g.org_id`);
check(crossOrg === 0, "no guest points at another organisation's person");

const big = Array.from({ length: 150 }, (_, i) => ({
  name: `ضيف فحص رقم ${i + 1}`,
  phone: `0520998${String(i).padStart(3, "0")}`,
  entity: "جهة فحص كبيرة",
}));
r = await adminA.call("POST", `/api/events/${TARGET.id}/import`, { fileName: "big.xlsx", mapping: {}, rows: big });
check(
  r.status === 201 && r.data?.added === 150 && r.data?.knownPeople === 0,
  "an import of 150 rows with numbers links every row",
  `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`,
);
r = await adminA.call("POST", `/api/events/${OPEN.id}/import`, { fileName: "big-again.xlsx", mapping: {}, rows: big });
check(
  r.status === 201 && r.data?.added === 150 && r.data?.knownPeople === 150,
  "the same 150 in another event are the same 150 people",
  `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`,
);
const bigJobs = [r.data?.jobId];
r = await adminA.call("GET", `/api/people?entity=${encodeURIComponent("جهة فحص كبيرة")}`);
check(
  r.data?.total === 150 && r.data.people.every((p) => p.history.length === 2),
  "the directory shows them once each, in both events",
  `${r.data?.total}`,
);
for (const job of [...bigJobs, await one(`SELECT id FROM import_job WHERE event_id = '${TARGET.id}' AND file_name = 'big.xlsx'`)])
  await adminA.call("POST", `/api/imports/${job}/undo`);
r = await adminA.call("GET", `/api/people?entity=${encodeURIComponent("جهة فحص كبيرة")}`);
check(r.data?.total === 0, "after both imports are undone, those people leave the directory", `${r.data?.total}`);

r = await adminA.call("POST", `/api/people/${g1.person.id}/add`, { eventId: CLOSED.id });
check(
  r.status === 201 &&
    (await adminA.call("GET", `/api/guests/${r.data.guest.id}/person`)).data?.personId === g1.person.id &&
    r.data.guest.status === "not_called",
  "a person is added to an event from the directory",
  JSON.stringify(r.data).slice(0, 160),
);
check(
  r.data?.guest?.seats === 1 && r.data.guest.stars === 4,
  "their category, seats and stars come from the latest invitation",
  `seats ${r.data?.guest?.seats}, stars ${r.data?.guest?.stars}`,
);
r = await adminA.call("POST", `/api/people/${g1.person.id}/add`, { eventId: CLOSED.id });
check(r.status === 409 && r.data?.error === "already_on_event", "adding someone already on that list is refused");
r = await adminA.call("POST", `/api/events/${CLOSED.id}/status`, { action: "close" });
check(r.status === 200, "(the second event is closed)", String(r.status));
r = await adminA.call("POST", `/api/people/${g2.person.id}/add`, { eventId: CLOSED.id });
check(r.status === 409 && r.data?.error === "event_closed", "nobody is added to a closed event");

r = await adminA.call("GET", "/api/people");
const listA = r.data?.people ?? [];
const khalid = listA.find((p) => p.id === g1.person.id);
check(
  r.status === 200 && listA.length === r.data.total && new Set(listA.map((p) => p.id)).size === listA.length,
  "the directory lists the organisation's people, each once",
  `${listA.length} people`,
);
check(
  khalid?.history?.length === 3 && khalid.history[0].eventId === PAST.id,
  "a person's bars show every live invitation, oldest first",
  JSON.stringify(khalid?.history),
);
check(
  listA.every((p) => !("phone" in p)),
  "the directory list carries no phone numbers",
);
r = await adminA.call("GET", `/api/people?q=${encodeURIComponent("الافتراضى")}`);
check(
  r.data?.people?.some((p) => p.id === g1.person.id),
  "search finds spelling variants",
);
r = await adminA.call("GET", "/api/people?q=999101");
check(r.data?.people?.length === 2, "search finds a phone number's digits", `${r.data?.people?.length}`);
r = await adminA.call("GET", "/api/people?rank=minister");
check(
  r.data?.people?.length >= 1 && r.data.people.every((p) => /معالي|سعادة/.test(p.honorific ?? "")),
  "the rank class filter keeps excellencies",
);
r = await adminA.call("GET", "/api/people?stars=4");
check(r.data?.people?.every((p) => p.stars >= 4) && r.data.people.length >= 1, "the stars filter keeps 4 and up");
r = await adminA.call("GET", `/api/people?entity=${encodeURIComponent("شركه فحص للتقنية")}`);
check(r.data?.people?.length === 1 && r.data.people[0].id === g2.person.id, "the entity filter matches on the normalised entity");
r = await adminA.call("GET", `/api/people?event=${OPEN.id}`);
check(
  r.data?.people?.every((p) => p.history.some((h) => h.eventId === OPEN.id)) && r.data.people.length === 5,
  "the event filter keeps the people on that list",
  `${r.data?.people?.length}`,
);
r = await adminA.call("GET", "/api/people?answered=declined");
check(r.data?.people?.length === 1 && r.data.people[0].id === g2.person.id, "the answer filter keeps who declined before");

r = await adminA.call("GET", `/api/people/${g1.person.id}`);
const page = r.data;
check(
  r.status === 200 && page?.person?.name === "خالد بن تجريب الافتراضي" && page.history.length === 3,
  "the person page shows the record and the history across events",
);
check(
  page?.counts?.invited === 3 && page.counts.confirmed === 1 && page.counts.declined === 0 && page.counts.attended === null,
  "the history counts invited, confirmed and declined",
  JSON.stringify(page?.counts),
);
check(
  page?.open === 1 && page.kept === 2,
  "the page says how many open events an edit reaches and how many keep their record",
  `open ${page?.open}, kept ${page?.kept}`,
);
check(
  page?.history?.[2]?.eventId === PAST.id && page.history.some((h) => h.eventId === CLOSED.id && h.eventStatus === "closed" && !h.open),
  "the history is newest first, with each event's state",
);
await sql(
  `INSERT INTO do_not_message (id, org_id, key_kind, key, source, created_at) VALUES ('dnm_${RUN}', '${ORG_A}', 'phone', '966520999103', 'team', ${Date.now()});`,
);
r = await adminA.call("GET", `/api/people/${g3.person.id}`);
check(r.data?.person?.doNotMessage === true, "a person whose number asked to stop shows «do not message»");
r = await adminA.call("GET", `/api/people/${g2.person.id}`);
check(r.data?.person?.doNotMessage === false, "and one who did not, does not");

const before = await sql(`SELECT event_id, position, version, stars FROM guest WHERE person_id = '${g1.person.id}' AND deleted_at IS NULL`);
const ver = page.person.version;
r = await adminA.call("PATCH", `/api/people/${g1.person.id}`, {
  version: ver,
  changes: { position: "رئيس مجلس الفحص", stars: 5, phone2: "0520999199" },
});
check(
  r.status === 200 &&
    r.data?.person?.position === "رئيس مجلس الفحص" &&
    r.data.person.version === ver + 1 &&
    r.data.person.phone2 === "0520999199",
  "an admin edits a person",
);
check(
  r.data?.applied === 1 && r.data?.kept === 2,
  "the edit reports 1 open event changed and 2 kept",
  `applied ${r.data?.applied}, kept ${r.data?.kept}`,
);
const after = Object.fromEntries(
  (await sql(`SELECT event_id, position, version, stars FROM guest WHERE person_id = '${g1.person.id}' AND deleted_at IS NULL`))[0].map(
    (x) => [x[0], x],
  ),
);
const was = Object.fromEntries(before[0].map((x) => [x[0], x]));
check(
  after[OPEN.id]?.[1] === "رئيس مجلس الفحص" && after[OPEN.id]?.[3] === 5 && after[OPEN.id]?.[2] === was[OPEN.id]?.[2] + 1,
  "the open event's row took the new position and stars, one version on",
  JSON.stringify(after[OPEN.id]),
);
check(
  after[PAST.id]?.[1] === "رئيس" && after[PAST.id]?.[2] === was[PAST.id]?.[2] && after[PAST.id]?.[3] === 4,
  "the past event keeps its record",
);
check(after[CLOSED.id]?.[1] === was[CLOSED.id]?.[1] && after[CLOSED.id]?.[2] === was[CLOSED.id]?.[2], "the closed event keeps its record");
const lines = await one(
  `SELECT count(*) FROM activity WHERE org_id = '${ORG_A}' AND guest_id IN (SELECT id FROM guest WHERE person_id = '${g1.person.id}') AND field IN ('position', 'stars') AND action = 'update'`,
);
check(lines === 2, "each field changed on a row has its history line", `${lines}`);
r = await adminA.call("PATCH", `/api/people/${g1.person.id}`, { version: ver, changes: { position: "قيمة قديمة" } });
check(
  r.status === 409 && r.data?.current?.position === "رئيس مجلس الفحص",
  "a change based on an old version gets 409 with the current person",
);
r = await managerA.call("PATCH", `/api/people/${g2.person.id}`, { version: 1, changes: { phone: "12" } });
check(r.status === 400 && r.data?.error === "phone_invalid", "a bad phone number is refused");
r = await managerA.call("PATCH", `/api/people/${g2.person.id}`, { version: 1, changes: { status: "confirmed" } });
check(r.status === 400, "a guest's answer is not a person's field");
r = await managerA.call("PATCH", `/api/people/${g2.person.id}`, { version: 1, changes: { honorific: "سعادة" } });
check(
  r.status === 200 && r.data?.applied === 1 && r.data?.kept === 1,
  "an event manager edits a person",
  JSON.stringify({ a: r.data?.applied, k: r.data?.kept }),
);

await addGuest(managerA, TARGET, { name: "ريم بنت حمد النموذجى", phone: "0520999103" });
r = await managerA.call("POST", `/api/events/${TARGET.id}/copy`, { sourceEventId: PAST.id });
check(
  r.status === 200 && r.data?.picked === 3 && r.data.add === 2 && r.data.duplicates === 1 && r.data.who === "confirmed",
  "the copy preview counts confirmed guests only by default, and skips who is already there",
  JSON.stringify(r.data),
);
check(
  r.data?.carry?.category === true && r.data.carry.seats === true && r.data.carry.stars === true,
  "by default category, seats and stars carry over",
);
r = await managerA.call("POST", `/api/events/${TARGET.id}/copy`, { sourceEventId: PAST.id, who: "all" });
check(r.data?.picked === 5 && r.data.add === 4 && r.data.duplicates === 1, "everyone invited, when asked", JSON.stringify(r.data));
r = await managerA.call("POST", `/api/events/${TARGET.id}/copy`, { sourceEventId: PAST.id, categories: [vip] });
check(r.data?.picked === 1 && r.data.add === 1, "only the chosen categories, when asked");
const peopleBefore = await one(`SELECT count(*) FROM person WHERE org_id = '${ORG_A}'`);
r = await managerA.call("POST", `/api/events/${TARGET.id}/copy`, { sourceEventId: PAST.id, commit: true });
const copyJob = r.data?.jobId;
check(r.status === 201 && r.data?.added === 2 && !!copyJob, "the copy adds the confirmed guests", JSON.stringify(r.data));
const copied = (
  await sql(
    `SELECT person_id, status, session_id, seats, stars, type_id, position FROM guest WHERE event_id = '${TARGET.id}' AND import_job_id = '${copyJob}' AND deleted_at IS NULL`,
  )
)[0];
const ck = copied.find((x) => x[0] === g1.person.id);
check(ck && ck[1] === "not_called" && ck[2] === null, "a copied guest is the same person, with the answer reset and no session");
check(
  ck?.[3] === 3 && ck?.[4] === 4 && ck?.[5] === TARGET.types["كبار الشخصيات"],
  "seats and stars carried, the category mapped to this event's own",
  JSON.stringify(ck),
);
check(ck?.[6] === "رئيس مجلس الفحص", "the copy takes the directory's current record (the edited position)");
check((await one(`SELECT count(*) FROM person WHERE org_id = '${ORG_A}'`)) === peopleBefore, "a copy makes no new people");
r = await managerA.call("POST", `/api/events/${TARGET.id}/copy`, { sourceEventId: PAST.id });
check(r.data?.add === 0 && r.data?.duplicates === 3, "copying again finds everyone already there", JSON.stringify(r.data));
r = await managerA.call("POST", `/api/imports/${copyJob}/undo`);
check(r.status === 200 && r.data?.removed === 2, "the copy is undone in one step, like an import", JSON.stringify(r.data));
r = await managerA.call("POST", `/api/events/${TARGET.id}/copy`, { sourceEventId: PAST.id });
check(r.data?.add === 2, "after the undo the same guests can be copied again");
r = await adminA.call("POST", `/api/events/${CLOSED.id}/copy`, { sourceEventId: PAST.id });
check(r.status === 409 && r.data?.error === "event_closed", "nothing is copied into a closed event");
r = await adminA.call("POST", `/api/events/${TARGET.id}/copy`, { sourceEventId: TARGET.id });
check(r.status === 400, "an event is not copied into itself");

await sql(
  `INSERT INTO guest (id, org_id, event_id, name, name_key, phone, status, seats, stars, version, created_at, updated_at) VALUES ('gst_ppl_${RUN}', '${ORG_A}', '${OPEN.id}', 'ضيف بلا شخص', 'ضيف بلا شخص', NULL, 'not_called', 1, 0, 1, ${Date.now()}, ${Date.now()});`,
);
await adminA.call("GET", "/api/people");
check(
  (await one(`SELECT count(*) FROM guest WHERE id = 'gst_ppl_${RUN}' AND person_id IS NOT NULL`)) === 1,
  "a guest with no person gets one on the next directory read",
);

r = await managerA.call("GET", "/api/people");
check(r.status === 200 && r.data?.people?.length > 0, "an event manager sees the directory");
for (const [who, c] of [
  ["a coordinator", coordA],
  ["a client", clientA],
]) {
  r = await c.call("GET", "/api/people");
  check(r.status === 403, `${who} does not see the directory`);
  r = await c.call("GET", `/api/people/${g1.person.id}`);
  check(r.status === 403, `${who} does not open a person`);
  r = await c.call("PATCH", `/api/people/${g1.person.id}`, { version: 1, changes: { position: "x" } });
  check(r.status === 403, `${who} does not edit a person`);
  r = await c.call("POST", `/api/people/${g1.person.id}/add`, { eventId: OPEN.id });
  check(r.status === 403, `${who} does not add from the directory`);
  r = await c.call("POST", `/api/events/${TARGET.id}/copy`, { sourceEventId: PAST.id });
  check(r.status === 403, `${who} does not copy a list`);
}
r = await coordA.call("GET", `/api/events/${OPEN.id}/guests`);
check(
  r.status === 200 && r.data?.guests?.some((g) => g.name.includes("الافتراضي") || g.name.includes("الافتراضى")),
  "a coordinator still sees people through the event's list",
);
r = await clientA.call("GET", `/api/events/${OPEN.id}/guests`);
check(
  r.status === 200 && r.data?.guests?.every((g) => g.phone === null && !g.personId),
  "a client sees no phones and no person links on a list",
);
const clientSees = r.data?.guests?.[0]?.id;
r = await clientA.call("GET", `/api/guests/${clientSees}/person`);
check(clientSees && r.status === 403, "a client is refused a guest's directory record", `${r.status}`);

r = await adminB.call("GET", "/api/people");
check(
  r.status === 200 && !(r.data?.people ?? []).some((p) => [g1, g2, g3, g4, g5].some((g) => g.person.id === p.id)),
  "another organisation's directory holds none of A's people",
  `${r.data?.people?.length} people`,
);
r = await adminB.call("GET", `/api/people?q=${encodeURIComponent("الافتراضي")}`);
check(r.data?.people?.length === 0, "searching for A's person from B finds nobody");
r = await adminB.call("GET", `/api/people/${g1.person.id}`);
check(r.status === 404, "B cannot open A's person");
r = await adminB.call("PATCH", `/api/people/${g1.person.id}`, { version: 2, changes: { position: "اختراق" } });
check(r.status === 404, "B cannot edit A's person");
r = await adminB.call("POST", `/api/people/${g1.person.id}/add`, { eventId: B_EVENT.id });
check(r.status === 404, "B cannot add A's person to its own event");
r = await adminB.call("POST", `/api/events/${B_EVENT.id}/copy`, { sourceEventId: PAST.id });
check(r.status === 404, "B cannot copy A's event's list");
r = await adminA.call("POST", `/api/events/${B_EVENT.id}/copy`, { sourceEventId: PAST.id });
check(r.status === 404, "A cannot copy into B's event");
const b1 = await addGuest(adminB, B_EVENT, {
  honorific: "معالي",
  name: "خالد بن تجريب الافتراضي",
  phone: "0520999101",
  entity: "هيئة فحص",
});
check(
  b1.person?.id && b1.person.id !== g1.person.id && b1.person.matched === null,
  "the same name and number in another organisation is a different person",
);
check(
  (await one(`SELECT position FROM person WHERE id = '${g1.person.id}'`)) === "رئيس مجلس الفحص",
  "A's person is unchanged by all of B's tries",
);

end();
