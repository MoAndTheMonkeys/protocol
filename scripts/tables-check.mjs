import { Client, enrolAuthenticator, firstValue, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const BASE = localBase(process.argv[2]);
const sql = localSql(BASE);
const one = (command) => firstValue(sql, command);
const proof = proofs();
const hideNumbers = (s) => String(s).replace(/\d{7,}/g, (m) => `${"x".repeat(m.length - 4)}${m.slice(-4)}`);
const check = (ok, what, detail = "") => proof.check(ok, what, hideNumbers(detail));
const brief = (r) => `${r.status} ${typeof r.data === "object" ? JSON.stringify(r.data).slice(0, 200) : String(r.data).slice(0, 80)}`;
const RUN = Date.now().toString(36);

const applied = (await sql("SELECT name FROM d1_migrations"))[0].flat();
if (!applied.some((n) => String(n).includes("zone_move")))
  throw new Error(`the Worker at ${BASE} does not have migration 0016: ${applied.join(", ")}`);

const ROLES = {
  adminA: ["A", "admin"],
  manager: ["A", "manager"],
  coord: ["A", "coordinator"],
  client: ["A", "client"],
  adminB: ["B", "admin"],
};
const ORG_A = `org_tables_${RUN}_a`;
const ORG = { A: ORG_A, B: `org_tables_${RUN}_b` };
const accounts = {};
for (const key of Object.keys(ROLES)) {
  const c = new Client(BASE);
  accounts[key] = { c, ...(await signUp(c, `tables-${RUN}-${key}@check.example`.toLowerCase(), `فحص ${key}`)) };
}
for (const [org, name] of [
  ["A", "جهة فحص الطاولات أ"],
  ["B", "جهة فحص الطاولات ب"],
]) {
  const members = Object.entries(ROLES)
    .filter(([, [inOrg]]) => inOrg === org)
    .map(([key, [, role]]) => ({ email: accounts[key].email, role, memberId: `mem_tables_${RUN}_${key}` }));
  await makeOrganisation(sql, { id: ORG[org], name, slug: `tables-${RUN}-${org.toLowerCase()}`, members });
}
for (const key of ["adminA", "adminB"]) await enrolAuthenticator(accounts[key].c, accounts[key].password);
const { adminA, manager, coord, client, adminB } = Object.fromEntries(Object.entries(accounts).map(([k, v]) => [k, v.c]));

async function newEvent(c, nameAr, sessions = []) {
  const r = await c.call("POST", "/api/events", {
    nameAr,
    startsOn: "2027-01-20",
    venue: "قاعة الفحص",
    sessions,
    categories: [{ name: "كبار الشخصيات" }, { name: "الأهل" }],
  });
  if (r.status !== 201) throw new Error(`create ${nameAr}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.id;
}
const E1 = await newEvent(adminA, "فحص الطاولات: حفل عشاء");
const E2 = await newEvent(adminA, "فحص الطاولات: فعالية ثانية");
const EC = await newEvent(adminA, "فحص الطاولات: فعالية ستغلق");
const EB = await newEvent(adminB, "فحص الطاولات: جهة أخرى");
const types = async (ev) => (await sql(`SELECT id FROM guest_type WHERE event_id = '${ev}' ORDER BY sort`))[0].map(([id]) => id);
const [T_VIP] = await types(E1);
const [T_E2] = await types(E2);
let phone = 0;
async function addGuest(ev, name, seats = 1) {
  const r = await manager.call("POST", `/api/events/${ev}/guests`, {
    name,
    phone: `0520998${String(++phone).padStart(3, "0")}`,
    seats,
    status: "confirmed",
  });
  if (r.status !== 201) throw new Error(`add guest: ${r.status} ${JSON.stringify(r.data).slice(0, 100)}`);
  return r.data.guest;
}

const HALLS = (ev) => `/api/events/${ev}/halls`;
const TABLES = (ev, h) => `/api/events/${ev}/halls/${h}/tables`;
const ZONE = (ev, z) => `/api/events/${ev}/zones/${z}`;
const hallsOf = async (ev) => (await manager.call("GET", HALLS(ev))).data.halls;
const hallOf = async (ev, id) => (await hallsOf(ev)).find((h) => h.id === id);
const tableNo = (h, no) => h.zones.find((z) => z.tableNo === no);
const pageOf = (zones) => zones.map((z) => ({ id: z.id, no: z.tableNo, version: z.version }));
const seenOf = async (ev, hallId) => pageOf((await hallOf(ev, hallId))?.zones ?? []);
const run = async (ev, hallId, body, c = manager) => c.call("PATCH", TABLES(ev, hallId), { ...body, seen: await seenOf(ev, hallId) });
const itemsOf = (guests, version = 0) => guests.map((g) => ({ guestId: g.id, version }));
const placeAt = (ev, zoneId, items, extra = {}) => manager.call("POST", `/api/events/${ev}/seating/place`, { zoneId, items, ...extra });
const boardItems = async (eventId, guests) => {
  const { data } = await manager.call("GET", `/api/events/${eventId}/seating`);
  const versions = new Map(data.places.map((p) => [p.guestId, p.version]));
  return guests.map((g) => ({ guestId: g.id, version: versions.get(g.id) }));
};
const resizeParty = (g, seats) => manager.call("PATCH", `/api/guests/${g.id}`, { version: g.version, changes: { seats } });
const sumOk = async (hallId) =>
  Number(await one(`SELECT seats FROM hall WHERE id = '${hallId}'`)) ===
  Number(await one(`SELECT coalesce(sum(seats), 0) FROM zone WHERE hall_id = '${hallId}'`));

const SETUP = { name: "القاعة الكبرى", nameEn: "Grand Hall", tables: { count: 30, seats: 10, word: "طاولة", firstNo: 1, numbered: true } };
for (const [who, c] of [
  ["coordinator", coord],
  ["client", client],
]) {
  check((await c.call("POST", HALLS(E1), SETUP)).status === 403, `${who}: may not make a tables hall`);
}

const made = await manager.call("POST", HALLS(E1), SETUP);
check(made.status === 201, "a manager makes a hall of 30 tables of 10", brief(made));
const H1 = made.data.hall.id;
{
  const h = made.data.hall;
  check(
    h.tableWord === "طاولة" && h.seats === 300,
    "the hall keeps its word and has the tables' 300 seats",
    JSON.stringify({ w: h.tableWord, s: h.seats }),
  );
  check(
    h.zones.length === 30 && h.zones.every((z, i) => z.tableNo === i + 1 && z.name === `طاولة ${i + 1}` && z.seats === 10),
    "30 tables «طاولة 1» to «طاولة 30», numbered 1 to 30 in order",
    h.zones
      .slice(0, 2)
      .map((z) => z.name)
      .join(","),
  );
  check(
    h.zones.every((z) => z.numbering?.prefix === "" && z.numbering.from === 1 && z.numbering.to === 10),
    "each table's seats are numbered 1 to 10",
  );
  const read = await hallOf(E1, H1);
  check(
    read?.zones.length === 30 && read.tableWord === "طاولة" && read.zones[29].name === "طاولة 30",
    "the halls read gives the same 30 tables",
  );
}
for (const [label, body, error] of [
  ["no tables", { name: "قاعة 2", tables: { count: 0, seats: 10 } }, "count_invalid"],
  ["201 tables", { name: "قاعة 2", tables: { count: 201, seats: 10 } }, "count_invalid"],
  ["no seats", { name: "قاعة 2", tables: { count: 3, seats: 0 } }, "seats_invalid"],
  ["numbers past 9999", { name: "قاعة 2", tables: { count: 3, seats: 10, firstNo: 9998 } }, "first_invalid"],
  ["an empty word", { name: "قاعة 2", tables: { count: 3, seats: 10, word: "  " } }, "word_required"],
  ["more than 20,000 seats", { name: "قاعة 2", tables: { count: 200, seats: 101 } }, "hall_too_big"],
  ["a hall name already used", { name: "القاعه الكبرى", tables: { count: 3, seats: 10 } }, "name_taken"],
]) {
  const r = await manager.call("POST", HALLS(E1), body);
  check(r.status === 400 && r.data?.error === error, `refused: ${label}`, brief(r));
}

const open = await manager.call("POST", HALLS(E1), { name: "الشاشة", seats: 120 });
check(
  open.status === 201 && open.data.hall.tableWord === null && open.data.hall.seats === 120 && open.data.hall.zones.length === 0,
  "open seating still makes a hall with its own seats",
  brief(open),
);
const HO = open.data.hall.id;
const block = await manager.call("POST", `/api/events/${E1}/halls/${HO}/zones`, {
  name: "كبار الشخصيات",
  seats: 40,
  numbering: { prefix: "A-B", from: 1, to: 20 },
});
check(
  block.status === 201 && block.data.zone.tableNo === null && block.data.zone.label === null,
  "a zone in an open hall is a block: no table number, no label",
  brief(block),
);
const ZB = block.data.zone.id;
check(
  (await manager.call("POST", `/api/events/${E1}/halls/${H1}/zones`, { name: "منطقة", seats: 10 })).data?.error === "hall_has_tables",
  "a zone may not be added to a tables hall",
);
check(
  (await manager.call("POST", TABLES(E1, HO), { count: 2, seats: 10 })).data?.error === "hall_not_tables",
  "an open hall has no tables to add",
);
check(
  (await manager.call("PATCH", `${HALLS(E1)}/${HO}`, { version: 1, tableWord: "طاولة" })).data?.error === "hall_not_tables",
  "an open hall takes no word",
);
check(
  (await manager.call("PATCH", `${HALLS(E1)}/${HO}`, { version: 1, seats: 150 })).data?.hall?.seats === 150,
  "an open hall's seats still change",
);

check((await coord.call("POST", TABLES(E1, H1), { count: 2, seats: 12 })).status === 403, "a coordinator may not add tables");
const add = await manager.call("POST", TABLES(E1, H1), { count: 2, seats: 12 });
check(
  add.status === 201 && add.data.zones.map((z) => `${z.tableNo}:${z.name}:${z.seats}`).join(",") === "31:طاولة 31:12,32:طاولة 32:12",
  "adding 2 tables of 12 continues at «طاولة 31» and «طاولة 32»",
  brief(add),
);
check(
  add.data.zones?.every((z) => z.numbering?.to === 12),
  "added tables are numbered like the last table",
);
check((await hallOf(E1, H1)).seats === 324 && (await sumOk(H1)), "the hall's seats become 324");
check((await manager.call("POST", TABLES(E1, H1), { count: 0, seats: 10 })).data?.error === "count_invalid", "refused: adding 0 tables");

check((await client.call("PATCH", TABLES(E1, H1), { from: 1, to: 5, label: "x" })).status === 403, "a client may not label tables");
const lab = await run(E1, H1, { from: 1, to: 5, label: "كبار الشخصيات", typeId: T_VIP });
check(
  lab.status === 200 &&
    lab.data.updated.length === 5 &&
    lab.data.updated.every((z) => z.label === "كبار الشخصيات" && z.typeId === T_VIP) &&
    lab.data.stale.length === 0,
  "tables 1 to 5 get the label «كبار الشخصيات» and the VIP category at once",
  brief(lab),
);
{
  const h = await hallOf(E1, H1);
  check(tableNo(h, 6).label === null && tableNo(h, 6).typeId === null, "table 6 keeps no label");
  check(tableNo(h, 3).name === "طاولة 3", "the labelled tables keep their names");
}
for (const [label, body, error] of [
  ["a run with no tables", { from: 100, to: 110, label: "x" }, "range_empty"],
  ["a run backwards", { from: 5, to: 1, label: "x" }, "range_invalid"],
  ["a run with nothing to change", { from: 1, to: 5 }, "change_required"],
  ["another event's category", { from: 1, to: 5, typeId: T_E2 }, "type_invalid"],
]) {
  const r = await run(E1, H1, body);
  check(r.status === 400 && r.data?.error === error, `refused: ${label}`, brief(r));
}
const seats8 = await run(E1, H1, { from: 20, to: 30, seats: 8 });
check(
  seats8.status === 200 && seats8.data.updated.length === 11 && seats8.data.updated.every((z) => z.seats === 8 && z.numbering?.to === 8),
  "tables 20 to 30 go to 8 seats at once, numbering follows",
  brief(seats8),
);
check((await hallOf(E1, H1)).seats === 302 && (await sumOk(H1)), "the hall's seats follow (324 minus 22)");
const clear = await run(E1, H1, { from: 5, to: 5, label: "" });
check(clear.data?.updated?.[0]?.label === null && clear.data.updated[0].typeId === T_VIP, "an empty label clears it on table 5");

let t3 = tableNo(await hallOf(E1, H1), 3);
const ren = await manager.call("PATCH", ZONE(E1, t3.id), { version: t3.version, name: "طاولة العريس" });
check(
  ren.status === 200 && ren.data.zone.name === "طاولة العريس" && ren.data.zone.tableNo === 3 && ren.data.zone.label === "كبار الشخصيات",
  "table 3 renamed «طاولة العريس» keeps its number and label",
  brief(ren),
);
t3 = ren.data.zone;
check(
  (await manager.call("PATCH", ZONE(E1, t3.id), { version: t3.version, name: "طاولة 4" })).data?.error === "name_taken",
  "refused: a name another table has",
);
const grow = await manager.call("PATCH", ZONE(E1, t3.id), { version: t3.version, seats: 12 });
check(
  grow.status === 200 && grow.data.zone.seats === 12 && grow.data.zone.numbering?.to === 12,
  "table 3 grows to 12: seats numbered 1 to 12",
  brief(grow),
);
t3 = grow.data.zone;
check((await hallOf(E1, H1)).seats === 304 && (await sumOk(H1)), "the hall's seats follow one table (302 plus 2)");
const relabel = await manager.call("PATCH", ZONE(E1, t3.id), { version: t3.version, label: "العائلة" });
check(relabel.data?.zone?.label === "العائلة", "one table's label changes on its own");
t3 = relabel.data.zone;

const party4 = await addGuest(E1, "ضيف الطاولة الأول", 4);
const party3 = await addGuest(E1, "ضيف الطاولة الثاني", 3);
const p1 = await placeAt(E1, t3.id, itemsOf([party4]));
const p2 = await placeAt(E1, t3.id, itemsOf([party3]));
check(
  p1.status === 200 && JSON.stringify(p1.data.placed?.[0]?.seatNos) === '["1","2","3","4"]',
  "a party of 4 sits at table 3 on seats 1 to 4",
  brief(p1),
);
check(
  p2.status === 200 && JSON.stringify(p2.data.placed?.[0]?.seatNos) === '["5","6","7"]',
  "a party of 3 sits on seats 5 to 7",
  brief(p2),
);
const board = await manager.call("GET", `/api/events/${E1}/seating`);
{
  const bh = board.data.halls.find((h) => h.id === H1);
  const bz = bh?.zones.find((z) => z.id === t3.id);
  check(
    bh?.tableWord === "طاولة" && bz?.tableNo === 3 && bz.label === "العائلة" && bz.usage.held === 7 && bz.usage.free === 5,
    "the board gives each table its number, label and usage",
    JSON.stringify(bz?.usage),
  );
  check(bh?.usage.capacity === 304, "the board's hall capacity is the sum of the tables");
}
const doorList = await adminA.call("GET", `/api/events/${E1}/door?hallId=${H1}`);
{
  const e = doorList.data.entries?.find((x) => x.guestId === party4.id);
  check(
    e?.zoneName === "طاولة العريس" && JSON.stringify(e.seatNos) === '["1","2","3","4"]',
    "the door list gives the guest's table and seats",
    JSON.stringify(e && { z: e.zoneName, s: e.seatNos }),
  );
  check(
    doorList.data.zones?.find((z) => z.id === t3.id)?.tableNo === 3 && doorList.data.zones.find((z) => z.id === t3.id).label === "العائلة",
    "the door list's zones carry the table number and label",
  );
}

for (const [change, what] of [
  [{ seats: 6 }, "refused: table 3 down to 6 seats would drop seat 7 (numbered)"],
  [{ seats: 6, confirm: true }, "refused even with a confirm: the numbers are gone"],
  [{ numbered: false }, "refused: switching numbers off would drop the guests' seats"],
]) {
  const r = await manager.call("PATCH", ZONE(E1, t3.id), { version: t3.version, ...change });
  check(r.data?.error === "numbering_in_use", what);
}
const runShrink = await run(E1, H1, { from: 3, to: 4, seats: 5 });
check(
  runShrink.status === 409 && runShrink.data?.error === "numbering_in_use" && JSON.stringify(runShrink.data.tables) === "[3]",
  "refused: a run that shrinks table 3 under its guests names the table",
  brief(runShrink),
);
check(tableNo(await hallOf(E1, H1), 4).seats === 10, "nothing in the refused run changed");

const H2 = (
  await manager.call("POST", HALLS(E1), { name: "الحديقة", tables: { count: 4, seats: 8, word: "مجموعة", firstNo: 1, numbered: false } })
).data.hall.id;
let g1 = tableNo(await hallOf(E1, H2), 1);
check(g1.name === "مجموعة 1" && g1.numbering === null, "a hall of groups, seats not numbered");
const party6 = await addGuest(E1, "ضيف المجموعة", 6);
const pg = await placeAt(E1, g1.id, itemsOf([party6]));
check(pg.status === 200 && pg.data.placed?.[0]?.seatNos.length === 0, "a party of 6 in group 1, no seat numbers", brief(pg));
const ask = await manager.call("PATCH", ZONE(E1, g1.id), { version: g1.version, seats: 4 });
check(
  ask.status === 409 && ask.data?.error === "seats_below_held" && ask.data.held === 6 && ask.data.guests === 1,
  "group 1 down to 4 seats under 6 placed asks for a confirm",
  brief(ask),
);
const runAsk = await run(E1, H2, { from: 1, to: 2, seats: 5 });
check(
  runAsk.status === 409 && runAsk.data?.error === "seats_below_held" && JSON.stringify(runAsk.data.tables) === '[{"no":1,"held":6}]',
  "a run under its guests asks for a confirm and names the table",
  brief(runAsk),
);
const conf = await manager.call("PATCH", ZONE(E1, g1.id), { version: g1.version, seats: 4, confirm: true });
check(conf.status === 200 && conf.data.zone.seats === 4, "with the confirm it goes to 4: the guests stay", brief(conf));
{
  const b = await manager.call("GET", `/api/events/${E1}/seating`);
  const z = b.data.halls.find((h) => h.id === H2)?.zones.find((x) => x.id === g1.id);
  check(z?.usage.over === 2 && z.usage.guests === 1, "the board shows group 1 over by 2, never silent", JSON.stringify(z?.usage));
}

let t4 = tableNo(await hallOf(E1, H1), 4);
t3 = tableNo(await hallOf(E1, H1), 3);
const busy = await manager.call("DELETE", ZONE(E1, t3.id), { version: t3.version });
check(
  busy.status === 409 && busy.data?.error === "zone_in_use" && busy.data.guests === 2,
  "deleting a table with guests asks where they go",
  brief(busy),
);
const moved = await manager.call("DELETE", ZONE(E1, t3.id), { version: t3.version, moveTo: t4.id });
check(moved.status === 200 && moved.data.moved === 2, "with a table to move them to, they move and table 3 goes", brief(moved));
{
  const h = await hallOf(E1, H1);
  check(!tableNo(h, 3) && tableNo(h, 4) && tableNo(h, 2) && h.zones.length === 31, "table 3 is gone, the others keep their numbers");
  check(h.seats === 292 && (await sumOk(H1)), "the hall's seats drop by table 3's 12 (304 to 292)", String(h.seats));
}
const after = await manager.call("POST", TABLES(E1, H1), { count: 1, seats: 10 });
check(
  after.data?.zones?.[0]?.tableNo === 33 && after.data.zones[0].name === "طاولة 33",
  "a table added later takes number 33, never 3 again",
  brief(after),
);

let h1 = await hallOf(E1, H1);
const t2 = tableNo(h1, 2);
const custom = await manager.call("PATCH", ZONE(E1, t2.id), { version: t2.version, name: "طاولة المنصة" });
check(custom.data?.zone?.name === "طاولة المنصة", "table 2 renamed «طاولة المنصة»");
h1 = await hallOf(E1, H1);
check(
  (await manager.call("PATCH", `${HALLS(E1)}/${H1}`, { version: h1.version, seats: 999 })).data?.error === "seats_from_tables",
  "refused: a tables hall's seats are its tables'",
);
check(
  (await manager.call("PATCH", `${HALLS(E1)}/${H1}`, { version: h1.version, tableWord: " " })).data?.error === "word_required",
  "refused: an empty word",
);
const word = await manager.call("PATCH", `${HALLS(E1)}/${H1}`, { version: h1.version, tableWord: "مائدة" });
check(
  word.status === 200 && word.data.hall.tableWord === "مائدة" && word.data.hall.seats === h1.seats,
  "the word becomes «مائدة»",
  brief(word),
);
{
  const h = await hallOf(E1, H1);
  check(tableNo(h, 1).name === "مائدة 1" && tableNo(h, 33).name === "مائدة 33", "tables named from the old word take the new one");
  check(tableNo(h, 2).name === "طاولة المنصة", "a renamed table keeps its own name");
  const more = await manager.call("POST", TABLES(E1, H1), { count: 1, seats: 10 });
  check(more.data?.zones?.[0]?.name === "مائدة 34", "new tables use the new word");
}

const [a1, a2] = await Promise.all([
  manager.call("POST", TABLES(E1, H2), { count: 3, seats: 8 }),
  adminA.call("POST", TABLES(E1, H2), { count: 3, seats: 8 }),
]);
const codes = [a1.status, a2.status].sort().join(",");
check(codes === "201,201", "two adds at once: both land on different numbers (the second tries once more)", codes);
check(
  Number(await one(`SELECT count(*) - count(DISTINCT table_no) FROM zone WHERE hall_id = '${H2}'`)) === 0,
  "no table number twice in a hall",
);
{
  let refused = false;
  try {
    await sql(
      `INSERT INTO zone (id, org_id, event_id, hall_id, name, seats, table_no) SELECT 'dup_${RUN}', org_id, event_id, hall_id, 'نسخة', 8, table_no FROM zone WHERE hall_id = '${H2}' AND table_no = 1`,
    );
  } catch (e) {
    refused = /UNIQUE/i.test(String(e.message));
  }
  check(refused, "the database refuses a table number twice in one hall (what a second add at once meets)");
  const ORG_THE_READS_SKIP = "org_elsewhere";
  const next = Number(await one(`SELECT max(table_no) + 1 FROM zone WHERE hall_id = '${H2}'`));
  const seatsBefore = Number(await one(`SELECT seats FROM hall WHERE id = '${H2}'`));
  await sql(
    `INSERT INTO zone (id, org_id, event_id, hall_id, name, seats, table_no) SELECT 'race_${RUN}', '${ORG_THE_READS_SKIP}', event_id, id, 'سباق', 8, ${next} FROM hall WHERE id = '${H2}'`,
  );
  const clash = await manager.call("POST", TABLES(E1, H2), { count: 2, seats: 8 });
  check(
    clash.status === 409 &&
      clash.data?.error === "stale" &&
      Number(await one(`SELECT count(*) FROM zone WHERE hall_id = '${H2}' AND org_id = '${ORG_A}' AND table_no >= ${next}`)) === 0,
    "an add that meets a table number taken meanwhile, twice, answers stale and adds nothing",
    brief(clash),
  );
  await sql(`DELETE FROM zone WHERE id = 'race_${RUN}'`);
  check(Number(await one(`SELECT seats FROM hall WHERE id = '${H2}'`)) === seatsBefore, "the hall's seats did not move");
}
check(await sumOk(H2), "the hall's seats still match its tables");

check(
  (await adminB.call("POST", TABLES(E1, H1), { count: 1, seats: 10 })).status === 404,
  "another organisation cannot see the hall's tables",
);
check(
  [403, 404].includes((await adminB.call("PATCH", TABLES(E1, H1), { from: 1, to: 2, label: "x" })).status),
  "another organisation cannot label them",
);
const HC = (await adminA.call("POST", HALLS(EC), { name: "قاعة", tables: { count: 2, seats: 10 } })).data.hall.id;
await sql(`UPDATE event SET status = 'closed' WHERE id = '${EC}'`);
check((await adminA.call("POST", TABLES(EC, HC), { count: 1, seats: 10 })).status === 409, "a closed event takes no new tables");
check(
  (await adminA.call("PATCH", TABLES(EC, HC), { from: 1, to: 2, label: "x" })).status === 409,
  "a closed event's tables are not relabelled",
);

{
  const h = await hallOf(E1, HO);
  const z = h.zones.find((x) => x.id === ZB);
  check(
    h.tableWord === null && h.seats === 150 && z.tableNo === null && z.label === null && z.numbering?.prefix === "A-B",
    "the open hall and its block read as before",
  );
  const shrink = await manager.call("PATCH", ZONE(E1, ZB), { version: z.version, seats: 30 });
  check(shrink.status === 200 && shrink.data.zone.seats === 30, "a block still resizes freely while nobody sits there", brief(shrink));
  check((await hallOf(E1, HO)).seats === 150, "the open hall's seats do not follow its zones");
}
const big = async (name) => {
  const r = await manager.call("POST", HALLS(E2), { name, tables: { count: 200, seats: 5, numbered: true } });
  if (r.status !== 201) throw new Error(`200 tables: ${brief(r)}`);
  return r.data.hall;
};
{
  const h2 = await big("قاعة المئتي طاولة نقل");
  const gc = await addGuest(E2, "ضيف ينقل");
  await placeAt(E2, tableNo(h2, 200).id, itemsOf([gc]));
  const t200 = tableNo(await hallOf(E2, h2.id), 200);
  const mv = await manager.call("DELETE", ZONE(E2, t200.id), { version: t200.version, moveTo: tableNo(h2, 1).id });
  check(mv.status === 200 && mv.data.moved === 1, "a guest at table 200 moves to table 1 when table 200 goes", brief(mv));
  const del2 = await manager.call("DELETE", `${HALLS(E2)}/${h2.id}`, { version: (await hallOf(E2, h2.id)).version, confirm: true });
  check(del2.status === 200 && del2.data.unplaced === 1, "then the hall of 199 tables goes with its moved guest", brief(del2));
}

{
  const h = (await manager.call("POST", HALLS(E2), { name: "قاعة الأرقام", tables: { count: 2, seats: 5 } })).data.hall;
  const t2 = tableNo(h, 2);
  await manager.call("DELETE", ZONE(E2, t2.id), { version: t2.version });
  const t3 = (await manager.call("POST", TABLES(E2, h.id), { count: 1, seats: 5 })).data.zones[0];
  await manager.call("DELETE", ZONE(E2, t3.id), { version: t3.version });
  const t1 = tableNo(await hallOf(E2, h.id), 1);
  await manager.call("DELETE", ZONE(E2, t1.id), { version: t1.version });
  const hv = await hallOf(E2, h.id);
  check(hv.seats === 0 && hv.zones.length === 0, "a hall with no tables left has 0 seats");
  await manager.call("PATCH", `${HALLS(E2)}/${h.id}`, { version: hv.version, tableWord: "مجموعة" });
  const again = await manager.call("POST", TABLES(E2, h.id), { count: 1, seats: 5 });
  check(
    again.data?.zones?.[0]?.tableNo === 4 && again.data.zones[0].name === "مجموعة 4",
    "a table added after all were deleted takes number 4, named from the new word",
    brief(again),
  );
}

{
  const h = (await manager.call("POST", HALLS(E2), { name: "قاعة الصفحة القديمة", tables: { count: 3, seats: 5 } })).data.hall;
  check(
    (await manager.call("PATCH", TABLES(E2, h.id), { from: 1, to: 3, label: "x" })).data?.error === "version_required",
    "a run with no versions is refused",
  );
}

{
  const h = (await manager.call("POST", HALLS(E2), { name: "قاعة الأسماء", tables: { count: 3, seats: 5 } })).data.hall;
  const n1 = tableNo(h, 1);
  await manager.call("PATCH", ZONE(E2, n1.id), { version: n1.version, name: "طاولة 4" });
  await manager.call("POST", TABLES(E2, h.id), { count: 2, seats: 5 });
  check(
    Number(await one(`SELECT count(*) FROM zone WHERE hall_id = '${h.id}' AND name_key IS NULL`)) === 0,
    "every zone written now has its name key",
  );
}
{
  const h = (await manager.call("POST", HALLS(E2), { name: "قاعة النقل", tables: { count: 3, seats: 10, numbered: true } })).data.hall;
  const [m1, m2] = [tableNo(h, 1), tableNo(h, 2)];
  const six = await addGuest(E2, "ضيف بستة مقاعد", 6);
  const seven = await addGuest(E2, "ضيف بسبعة مقاعد", 7);
  await placeAt(E2, m1.id, itemsOf([six]));
  await placeAt(E2, m2.id, itemsOf([seven]));
  const ask = await manager.call("DELETE", ZONE(E2, m1.id), { version: m1.version, moveTo: m2.id });
  const bare = await manager.call("DELETE", ZONE(E2, m1.id), { version: m1.version, moveTo: m2.id, allowOver: true });
  check(bare.status === 409 && bare.data?.error === "over_capacity", "a bare «yes» is not a confirm: it asks again", brief(bare));
  await manager.call("DELETE", ZONE(E2, m1.id), {
    version: m1.version,
    moveTo: m2.id,
    allowOver: { from: m1.id, to: m2.id, sessions: ask.data.sessions },
  });
  const b = await manager.call("GET", `/api/events/${E2}/seating`);
  check(
    b.data.halls.find((x) => x.id === h.id)?.zones.find((z) => z.id === m2.id)?.usage.over === 3,
    "... and the board says table 2 holds 13, 3 over",
  );
}

check(
  Number(
    await one(
      "SELECT count(*) FROM hall h WHERE h.table_word IS NOT NULL AND h.seats <> (SELECT coalesce(sum(z.seats), 0) FROM zone z WHERE z.hall_id = h.id)",
    ),
  ) === 0,
  "every tables hall's seats are the sum of its tables",
);

{
  const {
    data: {
      hall: {
        zones: [table],
      },
    },
  } = await manager.call("POST", HALLS(E2), {
    name: "قاعة المقاعد المتاحة",
    tables: { count: 1, seats: 4, numbered: true },
  });
  const party = await addGuest(E2, "وفد تقل مقاعده", 3);
  const incoming = await addGuest(E2, "وفد يشغل المقاعد المتاحة", 2);
  const seated = await placeAt(E2, table.id, itemsOf([party]));
  const shrank = await resizeParty(party, 1);
  const board = await manager.call("GET", `/api/events/${E2}/seating`);
  const held = board.data.places.find((p) => p.guestId === party.id);
  const usage = board.data.halls.flatMap((h) => h.zones).find((z) => z.id === table.id)?.usage;
  const next = await placeAt(E2, table.id, itemsOf([incoming]));
  check(
    seated.status === 200 &&
      shrank.status === 200 &&
      usage?.free === 3 &&
      held?.seatNos.join(",") === "1" &&
      next.status === 200 &&
      next.data.placed[0].seatNos.join(",") === "2,3",
    "a guest edit frees numbered seats immediately and keeps the first number",
    brief(next),
  );
}

{
  const h = (await manager.call("POST", HALLS(E2), { name: "قاعة تغيير الوفود", tables: { count: 3, seats: 5, numbered: true } })).data
    .hall;
  const [source, first, second] = h.zones;
  const [a, b] = [await addGuest(E2, "الوفد الأول", 3), await addGuest(E2, "الوفد الثاني", 2)];
  const seatOf = (g) => one(`SELECT seat_nos FROM placement WHERE guest_id = '${g.id}' AND removed_at IS NULL`);
  const seated = await placeAt(E2, source.id, itemsOf([a, b]));
  const shrank = await resizeParty(a, 1);
  const grew = await resizeParty(b, 4);
  const reseated = await placeAt(E2, source.id, await boardItems(E2, [a, b]));
  check(
    seated.status === 200 &&
      shrank.status === 200 &&
      grew.status === 200 &&
      reseated.status === 200 &&
      (await seatOf(a)) === '["1"]' &&
      (await seatOf(b)) === '["2","3","4","5"]',
    "reseating after the parties swap sizes reuses the seats the first party freed",
    brief(reseated),
  );
  const move = (c, to) => c.call("DELETE", ZONE(E2, source.id), { version: source.version, moveTo: to.id });
  const [moveA, moveB] = await Promise.all([move(manager, first), move(adminA, second)]);
  const winningZone = moveA.status === 200 ? first : second;
  const [assigned] = await sql(`SELECT guest_id, seat_nos FROM placement
    WHERE zone_id = '${winningZone.id}' AND removed_at IS NULL`);
  const numbers = assigned.flatMap(([, nos]) => JSON.parse(nos)).sort();
  const winner = moveA.status === 200 ? moveA : moveB;
  const loser = moveA.status === 200 ? moveB : moveA;
  check(
    winner.status === 200 &&
      winner.data.moved === 2 &&
      loser.status === 409 &&
      loser.data.error === "source_gone" &&
      assigned.some(([id, nos]) => id === b.id && JSON.parse(nos).length === 4) &&
      JSON.stringify(numbers) === '["1","2","3","4","5"]',
    "two real moves to different tables produce a single winner and a 409 for the loser",
    `${brief(moveA)} / ${brief(moveB)}`,
  );
}
{
  const h = (await manager.call("POST", HALLS(E2), { name: "قاعة إعادة التسكين", tables: { count: 2, seats: 6, numbered: true } })).data
    .hall;
  const [groupTable] = h.zones;
  const guests = [];
  for (let i = 1; i <= 3; i++) guests.push(await addGuest(E2, `وفد التسكين ${i}`, 2));
  const seatsAt = (r, g) => r.data?.placed?.find((p) => p.guestId === g.id)?.seatNos?.join(",");
  for (const guest of guests) await placeAt(E2, groupTable.id, itemsOf([guest]));
  for (let i = 0; i < guests.length; i++) await resizeParty(guests[i], [1, 1, 4][i]);
  const group = await placeAt(E2, groupTable.id, await boardItems(E2, guests.toReversed()));
  check(
    group.status === 200 && guests.map((g) => seatsAt(group, g)).join("|") === "1|3|2,4,5,6",
    "three resized parties get every number when placed in reverse selection order",
    brief(group),
  );
}
{
  const eventId = await newEvent(
    adminA,
    "فحص الطاولات: مقاعد متفرقة",
    Array.from({ length: 10 }, (_, i) => `الجلسة ${i + 1}`),
  );
  const sessions = (await manager.call("GET", HALLS(eventId))).data.sessions.map((x) => x.id);
  const hall = (
    await manager.call("POST", HALLS(eventId), { name: "قاعة المقاعد المتفرقة", tables: { count: 2, seats: 5000, numbered: true } })
  ).data.hall;
  const [source, target] = hall.zones;
  const t = Date.now();
  const n = "WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i + 1 FROM n WHERE i < 37499)";
  await sql(`${n} INSERT INTO guest (id, org_id, event_id, name, name_key, seats, status, version, created_at, updated_at)
    SELECT 'fragment_${RUN}_g' || i, '${ORG_A}', '${eventId}', 'ضيف متفرق ' || i, 'ضيف متفرق ' || i,
      CASE WHEN i % 3750 < 2500 THEN 1 ELSE 2 END, 'confirmed', 1, ${t}, ${t} FROM n`);
  await sql(`${n} INSERT INTO placement (id, org_id, event_id, guest_id, session_key, hall_id, zone_id, seat_nos, version, created_at, updated_at)
    SELECT 'fragment_${RUN}_p' || i, '${ORG_A}', '${eventId}', 'fragment_${RUN}_g' || i, json_extract('${JSON.stringify(sessions)}', '$[' || (i / 3750) || ']'), '${hall.id}',
      CASE WHEN i % 3750 < 2500 THEN '${target.id}' ELSE '${source.id}' END,
      CASE WHEN i % 3750 < 2500 THEN json_array(cast(1 + (i % 3750) * 2 AS text)) ELSE '[]' END, 1, ${t}, ${t} FROM n`);
  const move = await manager.call("DELETE", ZONE(eventId, source.id), { version: source.version, moveTo: target.id });
  const wrong = await one(`SELECT count(*) FROM placement p JOIN guest g ON g.id = p.guest_id
    WHERE p.event_id = '${eventId}' AND g.seats = 2 AND (p.zone_id <> '${target.id}' OR json_array_length(p.seat_nos) <> 2
      OR cast(json_extract(p.seat_nos, '$[0]') as integer) % 2 <> 0 OR cast(json_extract(p.seat_nos, '$[1]') as integer) % 2 <> 0)`);
  const distinct = (
    await sql(`SELECT p.session_key, count(DISTINCT j.value) FROM placement p, json_each(p.seat_nos) j
    WHERE p.zone_id = '${target.id}' GROUP BY p.session_key`)
  )[0];
  check(
    move.status === 200 &&
      move.data.moved === 12500 &&
      Number(wrong) === 0 &&
      distinct.length === 10 &&
      distinct.every(([, count]) => Number(count) === 5000),
    "12,500 parties get every available fragmented seat across ten sessions, without duplicates",
    brief(move),
  );
  await sql(`DELETE FROM activity WHERE event_id = '${eventId}'; DELETE FROM event WHERE id = '${eventId}'`);
}

{
  const hall = (
    await manager.call("POST", HALLS(E2), { name: "قاعة نقل الوفود بين الطاولات", tables: { count: 2, seats: 5, numbered: true } })
  ).data.hall;
  const [source] = hall.zones;
  const party = await addGuest(E2, "وفد يحتفظ بمقعده", 3);
  await placeAt(E2, source.id, itemsOf([party]), { seatNos: ["3", "4", "5"] });
  await resizeParty(party, 1);
  const shrunk = await placeAt(E2, source.id, await boardItems(E2, [party]));
  check(
    shrunk.status === 200 && shrunk.data.placed?.[0]?.seatNos?.join(",") === "3",
    "shrinking a party on seats 3 to 5 keeps seat 3 even when lower seats are free",
    brief(shrunk),
  );
}

check(
  Number(await one("SELECT (SELECT count(*) FROM zone_move) + (SELECT count(*) FROM zone_move_place)")) === 0,
  "no move claim or plan row is left behind",
);

proof.end();
