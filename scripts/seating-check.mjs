import { Client, enrolAuthenticator, firstValue, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const RATE_WINDOW_MS = 600_000;
async function waitForAFreshRateWindowIfTheCurrentEndsWithin(marginMs) {
  const left = RATE_WINDOW_MS - (Date.now() % RATE_WINDOW_MS);
  if (left < marginMs) await new Promise((resolve) => setTimeout(resolve, left + 1_000));
}

const BASE = localBase(process.argv[2]);
const sql = localSql(BASE);
const one = (command) => firstValue(sql, command);
const proof = proofs();
const hideNumbers = (s) => String(s).replace(/\d{7,}/g, (m) => `${"x".repeat(m.length - 4)}${m.slice(-4)}`);
const check = (ok, what, detail = "") => proof.check(ok, what, hideNumbers(detail));
const brief = (r) => `${r.status} ${typeof r.data === "object" ? JSON.stringify(r.data).slice(0, 180) : String(r.data).slice(0, 80)}`;
const RUN = Date.now().toString(36);

async function r2Keys(prefix) {
  const res = await (
    await fetch(`${BASE}/cdn-cgi/local/explorer/api/r2/buckets/protocol-files/objects?prefix=${encodeURIComponent(prefix)}`)
  ).json();
  const list = res?.result?.objects ?? res?.result ?? [];
  return (Array.isArray(list) ? list : []).map((o) => o.key ?? o.name).filter(Boolean);
}

const applied = (await sql("SELECT name FROM d1_migrations"))[0].flat();
if (!applied.some((n) => String(n).includes("seating")))
  throw new Error(`the Worker at ${BASE} does not have the seating migration: ${applied.join(", ")}`);

const ROLES = {
  adminA: ["A", "admin"],
  manager: ["A", "manager"],
  managerN: ["A", "manager"],
  coord: ["A", "coordinator"],
  door: ["A", "door"],
  doorN: ["A", "door"],
  client: ["A", "client"],
  adminB: ["B", "admin"],
};
const ORG_A = `org_seat_${RUN}_a`;
const ORG_B = `org_seat_${RUN}_b`;
const ORG = { A: ORG_A, B: ORG_B };
const MEM = (k) => `mem_seat_${RUN}_${k}`;
const accounts = {};
for (const key of Object.keys(ROLES)) {
  const c = new Client(BASE);
  accounts[key] = { c, ...(await signUp(c, `seating-${RUN}-${key}@check.example`.toLowerCase(), `فحص ${key}`)) };
}
for (const [org, name] of [
  ["A", "جهة فحص المقاعد أ"],
  ["B", "جهة فحص المقاعد ب"],
]) {
  const members = Object.entries(ROLES)
    .filter(([, [inOrg]]) => inOrg === org)
    .map(([key, [, role]]) => ({ email: accounts[key].email, role, memberId: MEM(key) }));
  await makeOrganisation(sql, { id: ORG[org], name, slug: `seat-${RUN}-${org.toLowerCase()}`, members });
}
for (const key of ["adminA", "adminB"]) await enrolAuthenticator(accounts[key].c, accounts[key].password);
const { adminA, manager, managerN, coord, door, doorN, client, adminB } = Object.fromEntries(
  Object.entries(accounts).map(([k, v]) => [k, v.c]),
);
const anon = new Client(BASE);

const TODAY_IN_RIYADH = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
async function newEvent(c, nameAr, sessions = ["العرض الأول", "العرض الثاني"], startsOn = TODAY_IN_RIYADH) {
  const r = await c.call("POST", "/api/events", {
    nameAr,
    startsOn,
    venue: "قاعة الفحص",
    sessions,
    categories: [{ name: "كبار الشخصيات" }, { name: "الإعلام" }],
  });
  if (r.status !== 201) throw new Error(`create ${nameAr}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.id;
}
async function eventParts(c, eventId) {
  const r = await c.call("GET", `/api/events/${eventId}/halls`);
  const sessions = r.data?.sessions ?? [];
  const types = (await sql(`SELECT id, name FROM guest_type WHERE event_id = '${eventId}' ORDER BY sort`))[0];
  return { sessions, types: types.map(([id, name]) => ({ id, name })) };
}
async function statusesAre(send, cases) {
  for (const [c, status, what] of cases) check((await send(c)).status === status, what);
}
async function addGuest(c, eventId, body) {
  const r = await c.call("POST", `/api/events/${eventId}/guests`, body);
  if (r.status !== 201) throw new Error(`add guest: ${r.status} ${JSON.stringify(r.data).slice(0, 100)}`);
  return { ...r.data.guest, personId: r.data.person.id };
}

const E1 = await newEvent(adminA, "فحص المقاعد: العرض الأول للفيلم");
const E2 = await newEvent(adminA, "فحص المقاعد: فعالية ثانية");
const E3 = await newEvent(adminA, "فحص المقاعد: بلا عروض", []);
const EC = await newEvent(adminA, "فحص المقاعد: فعالية ستغلق");
const EB = await newEvent(adminB, "فحص المقاعد: جهة أخرى");
for (const [who, ev] of [
  ["managerN", E2],
  ["doorN", E2],
]) {
  const r = await adminA.call("PUT", `/api/members/${MEM(who)}/events`, { events: [ev] });
  check(r.status === 200, `setup: an admin narrows ${who === "managerN" ? "a manager" : "door staff"} to the second event only`, brief(r));
}
const P1 = await eventParts(adminA, E1);
const [S1, S2] = P1.sessions.map((x) => x.id);
const [T_VIP, T_MEDIA] = P1.types.map((x) => x.id);
const PB = await eventParts(adminB, EB);

const N = (i) => `0520997${String(i).padStart(3, "0")}`;
const NUMBERS = Array.from({ length: 80 }, (_, i) => N(i));
const fullPhones = NUMBERS.flatMap((n) => [n, `966${n.slice(1)}`]);
const G = {};
const confirmed = { status: "confirmed", sessionId: S1 };
G.salem = await addGuest(manager, E1, { honorific: "الأستاذ", name: "سالم التجريبي", phone: N(1), seats: 2, typeId: T_VIP, ...confirmed });
G.noura = await addGuest(manager, E1, { name: "نورة التجريبية", phone: N(2), typeId: T_MEDIA, ...confirmed });
G.khaled = await addGuest(manager, E1, { name: "خالد التجريبي", phone: N(3), typeId: T_MEDIA, ...confirmed });
G.reem = await addGuest(manager, E1, { honorific: "الدكتورة", name: "ريم التجريبية", phone: N(4), ...confirmed });
G.delegation = await addGuest(manager, E1, {
  honorific: "معالي",
  name: "بدر التجريبي",
  phone: N(5),
  seats: 12,
  typeId: T_VIP,
  ...confirmed,
});
G.fahad = await addGuest(manager, E1, { name: "فهد التجريبي", phone: N(6), ...confirmed });
G.waiting = await addGuest(manager, E1, { name: "أمل التجريبية", phone: N(7), status: "confirmed" });
G.pending = await addGuest(manager, E1, { name: "طلال التجريبي", phone: N(8) });
G.declined = await addGuest(manager, E1, { name: "هند التجريبية", phone: N(9), status: "declined", sessionId: S1 });
G.race = await addGuest(manager, E1, { name: "عمر التجريبي", phone: N(10), ...confirmed });
G.short = await addGuest(manager, E1, { name: "رقم قصير", ...confirmed });
await sql(`UPDATE guest SET phone = '12345' WHERE id = '${G.short.id}'`);
const E2_GUEST = await addGuest(adminA, E2, {
  name: "ضيف الفعالية الثانية",
  phone: N(20),
  status: "confirmed",
  sessionId: (await eventParts(adminA, E2)).sessions[0].id,
});
const E3_GUEST = await addGuest(adminA, E3, { name: "ضيف بلا عروض", phone: N(30), status: "confirmed" });
const GC = await addGuest(adminA, EC, { name: "ضيف الفعالية المغلقة", phone: N(40), status: "confirmed" });
const GB = await addGuest(adminB, EB, { name: "ضيف الجهة الأخرى", phone: N(50), status: "confirmed", sessionId: PB.sessions[0].id });

const HALLS = (ev) => `/api/events/${ev}/halls`;
await statusesAre(
  (c) => c.call("POST", HALLS(E1), { name: "قاعة", seats: 10 }),
  [
    [coord, 403, "coordinator: may not add a hall"],
    [door, 403, "door staff: may not add a hall"],
    [client, 403, "client: may not add a hall"],
    [anon, 401, "signed out: adding a hall refused"],
    [managerN, 404, "a manager narrowed to another event: adding a hall here answers 404"],
    [adminB, 404, "another organisation's admin: adding a hall here answers 404"],
  ],
);
const h1 = await manager.call("POST", HALLS(E1), { name: "الشاشة 1", nameEn: "Screen 1", seats: 30 });
check(h1.status === 201 && h1.data?.hall?.seats === 30, "manager: adds a hall", brief(h1));
const H1 = h1.data.hall.id;
const H2 = (await adminA.call("POST", HALLS(E1), { name: "الشاشة 2", seats: 50 })).data.hall.id;
check(
  (await manager.call("POST", HALLS(E1), { name: "الشاشه 1", seats: 5 })).data?.error === "name_taken",
  "a second hall with the same name (another spelling) is refused",
);
check(
  (await manager.call("POST", HALLS(E1), { name: "قاعة", seats: 0 })).data?.error === "seats_invalid",
  "a hall without seats is refused",
);
const ZONES = (hall) => `/api/events/${E1}/halls/${hall}/zones`;
const zVip = await manager.call("POST", ZONES(H1), {
  name: "كبار الشخصيات",
  nameEn: "VIP",
  seats: 6,
  numbering: { prefix: "A-B", from: 1, to: 3 },
  typeId: T_VIP,
});
check(
  zVip.status === 201 && zVip.data?.zone?.numbering?.prefix === "A-B",
  "manager: adds a numbered zone (rows A and B, 1 to 3) for a category",
  brief(zVip),
);
const Z_VIP = zVip.data.zone.id;
const Z_MEDIA = (await manager.call("POST", ZONES(H1), { name: "الإعلام", seats: 10, typeId: T_MEDIA })).data.zone.id;
const Z_SPARE = (await manager.call("POST", ZONES(H1), { name: "احتياطي", seats: 8 })).data.zone.id;
const Z_H2 = (await manager.call("POST", ZONES(H2), { name: "الضيوف", seats: 40 })).data.zone.id;
check(
  (await manager.call("POST", ZONES(H1), { name: "ناقصة", seats: 10, numbering: { prefix: "C", from: 1, to: 5 } })).data?.error ===
    "numbering_short",
  "numbering that gives fewer labels than seats is refused",
);
check(
  (await manager.call("POST", ZONES(H1), { name: "غريبة", seats: 5, typeId: PB.types[0].id })).data?.error === "type_invalid",
  "a category of another organisation's event is refused",
);
check((await coord.call("POST", ZONES(H1), { name: "زائدة", seats: 5 })).status === 403, "coordinator: may not add a zone");
{
  const stale = await manager.call("PATCH", `/api/events/${E1}/halls/${H1}`, { version: 9, seats: 40 });
  check(
    stale.status === 409 && stale.data?.current?.seats === 30,
    "a hall edit on an old version is a conflict with the current hall",
    brief(stale),
  );
  const ok = await manager.call("PATCH", `/api/events/${E1}/halls/${H1}`, { version: 1, seats: 30, nameEn: "Screen One" });
  check(ok.status === 200 && ok.data?.hall?.version === 2, "a hall edit on its version lands and moves the version on", brief(ok));
  const order = await manager.call("PUT", `/api/events/${E1}/halls/order`, { ids: [H2, H1] });
  check(order.status === 200, "halls reorder", brief(order));
  check(
    (await manager.call("PUT", `/api/events/${E1}/halls/order`, { ids: [H1] })).data?.error === "order_invalid",
    "an order that leaves a hall out is refused",
  );
  await manager.call("PUT", `/api/events/${E1}/halls/order`, { ids: [H1, H2] });
  const zo = await manager.call("PUT", `/api/events/${E1}/halls/${H1}/zones/order`, { ids: [Z_VIP, Z_MEDIA, Z_SPARE] });
  check(zo.status === 200, "zones reorder inside their hall", brief(zo));
  const halls = await door.call("GET", HALLS(E1));
  check(
    halls.status === 200 && halls.data?.halls?.length === 2 && halls.data.halls[0].zones.length === 3 && halls.data.sessions.length === 2,
    "door staff read the halls, zones and sessions (to open a door list)",
    brief(halls),
  );
  check((await client.call("GET", HALLS(E1))).status === 200, "client reads the halls (for the totals)");
}

const itemOf = (g, version = 0) => [{ guestId: g.id, version }];
const PLACE = (ev = E1) => `/api/events/${ev}/seating/place`;
const UNPLACE = (ev = E1) => `/api/events/${ev}/seating/unplace`;
const BOARD = (ev, q = "") => `/api/events/${ev}/seating${q}`;
const BOARD_E1 = BOARD(E1, `?sessionId=${S1}`);
const place = (c, zoneId, items, extra = {}) => c.call("POST", PLACE(), { sessionId: S1, zoneId, items, ...extra });
await statusesAre(
  (c) => place(c, Z_VIP, itemOf(G.salem)),
  [
    [coord, 403, "coordinator: may not place guests"],
    [door, 403, "door staff: may not place guests"],
    [client, 403, "client: may not place guests"],
    [managerN, 404, "a narrowed manager: placing in another event answers 404"],
  ],
);
check(
  (await manager.call("POST", PLACE(), { zoneId: Z_VIP, items: [{ guestId: G.salem.id }] })).data?.error === "session_required",
  "a place needs a session when the event has sessions",
);
check(
  (await manager.call("POST", PLACE(), { sessionId: PB.sessions[0].id, zoneId: Z_VIP, items: [{ guestId: G.salem.id }] })).data?.error ===
    "session_invalid",
  "another organisation's session is refused",
);
check((await place(manager, Z_VIP, itemOf(GB))).data?.error === "guest_not_found", "another organisation's guest is not found");
check((await place(manager, Z_VIP, itemOf(G.declined))).data?.error === "guest_declined", "a guest who declined is not placed");
const p1 = await place(manager, Z_VIP, itemOf(G.salem));
check(
  p1.status === 200 && JSON.stringify(p1.data?.placed?.[0]?.seatNos) === '["A1","A2"]' && p1.data.placed[0].version === 1,
  "manager: places a guest of 2 in the numbered zone and they get A1 and A2",
  brief(p1),
);
const grp = await place(manager, Z_MEDIA, [
  { guestId: G.noura.id, version: 0 },
  { guestId: G.khaled.id, version: 0 },
]);
check(grp.status === 200 && grp.data?.placed?.length === 2 && grp.data.usage?.used === 2, "a group is placed in one request", brief(grp));
check(
  (await place(manager, Z_SPARE, itemOf(G.salem))).status === 409,
  "placing a placed guest with version 0 is a conflict (one place per session)",
);
const mv = await place(manager, Z_SPARE, itemOf(G.salem, 1));
check(
  mv.status === 200 && mv.data?.placed?.[0]?.version === 2 && mv.data.placed[0].zoneId === Z_SPARE,
  "a move takes the guest's one place to the other zone (version 2)",
  brief(mv),
);
check(
  Number(await one(`SELECT count(*) FROM placement WHERE guest_id = '${G.salem.id}' AND session_key = '${S1}'`)) === 1,
  "the guest has one place row for the session",
);
const s2 = await manager.call("POST", PLACE(), { sessionId: S2, zoneId: Z_VIP, items: itemOf(G.salem) });
check(s2.status === 200 && s2.data?.placed?.[0]?.version === 1, "the same guest has a separate place in the second session", brief(s2));
const back = await place(manager, Z_VIP, itemOf(G.salem, 2));
check(
  back.status === 200 && JSON.stringify(back.data?.placed?.[0]?.seatNos) === '["A1","A2"]',
  "moved back to the numbered zone, they get A1 and A2 again",
  brief(back),
);
{
  const ch = await place(manager, Z_VIP, itemOf(G.reem), { seatNos: ["b 3"] });
  check(
    ch.status === 200 && JSON.stringify(ch.data?.placed?.[0]?.seatNos) === '["B3"]',
    "chosen seat numbers are taken as the zone writes them (B3)",
    brief(ch),
  );
  check(
    (await place(manager, Z_VIP, itemOf(G.fahad), { seatNos: ["A1"] })).data?.error === "seat_taken",
    "a seat already taken is refused",
  );
  check(
    (await place(manager, Z_VIP, itemOf(G.fahad), { seatNos: ["C9"] })).data?.error === "seat_numbers_invalid",
    "a seat the zone does not have is refused",
  );
}
{
  const over = await place(manager, Z_VIP, itemOf(G.delegation));
  check(
    over.status === 409 && over.data?.error === "over_capacity" && over.data.need === 12 && over.data.free === 3 && over.data.over === 9,
    "a delegation of 12 in a zone with 3 seats left needs the confirm",
    brief(over),
  );
  check(
    Number(await one(`SELECT count(*) FROM placement WHERE guest_id = '${G.delegation.id}'`)) === 0,
    "nothing was written for the refused place",
  );
  const ok = await place(manager, Z_VIP, itemOf(G.delegation), { allowOver: true });
  check(
    ok.status === 200 &&
      JSON.stringify(ok.data?.placed?.[0]?.seatNos) === '["A3","B1","B2"]' &&
      ok.data.usage?.used === 15 &&
      ok.data.usage.over === 9,
    "with the confirm, the whole delegation is placed with the three available numbers",
    brief(ok),
  );
}
{
  const [a, b] = await Promise.all([place(manager, Z_H2, itemOf(G.race)), place(adminA, Z_SPARE, itemOf(G.race))]);
  const landed = [a, b].filter((r) => r.status === 200).length;
  const conflict = [a, b].filter((r) => r.status === 409).length;
  check(
    landed === 1 && conflict === 1,
    "two people placing one guest at once: one lands, the other gets a conflict",
    `${a.status} ${b.status}`,
  );
  check(
    Number(await one(`SELECT count(*) FROM placement WHERE guest_id = '${G.race.id}' AND removed_at IS NULL`)) === 1,
    "and the guest has exactly one place",
  );
}
{
  const un = await manager.call("POST", UNPLACE(), { sessionId: S1, items: itemOf(G.khaled, 1) });
  check(un.status === 200 && un.data?.unplaced?.[0]?.version === 2, "manager: takes a guest off the board", brief(un));
  check(
    (await manager.call("POST", UNPLACE(), { sessionId: S1, items: itemOf(G.khaled, 1) })).status === 400,
    "taking them off again with the old version is a conflict",
  );
  const re = await place(manager, Z_MEDIA, itemOf(G.khaled));
  check(re.status === 200 && re.data?.placed?.[0]?.version === 3, "placing them again reuses their row (version 3)", brief(re));
  const st = await manager.call("POST", UNPLACE(), { sessionId: S1, items: itemOf(G.khaled, 2) });
  check(
    st.status === 409 && st.data?.current?.[0]?.place?.version === 3,
    "an unplace on an old version is a conflict with the current place",
    brief(st),
  );
  check(
    (await coord.call("POST", UNPLACE(), { sessionId: S1, items: itemOf(G.khaled, 3) })).status === 403,
    "coordinator: may not unplace",
  );
}
{
  const h = (await adminA.call("POST", HALLS(E3), { name: "القاعة", seats: 20 })).data.hall.id;
  const z = (await adminA.call("POST", `/api/events/${E3}/halls/${h}/zones`, { name: "عامة", seats: 20 })).data.zone.id;
  check(
    (await adminA.call("POST", PLACE(E3), { sessionId: S1, zoneId: z, items: [{ guestId: E3_GUEST.id }] })).data?.error ===
      "session_invalid",
    "an event without sessions refuses a session",
  );
  const ok = await adminA.call("POST", PLACE(E3), { zoneId: z, items: itemOf(E3_GUEST) });
  check(ok.status === 200, "an event without sessions places a guest with no session", brief(ok));
  check(
    (await manager.call("POST", PLACE(), { sessionId: S1, zoneId: z, items: [{ guestId: G.fahad.id }] })).data?.error === "zone_invalid",
    "a zone of another event is refused",
  );
}

{
  const placeFahad = await place(manager, Z_MEDIA, itemOf(G.fahad));
  check(placeFahad.status === 200, "setup: a guest placed before deleting them", brief(placeFahad));
  const noura = (await manager.call("GET", `/api/events/${E1}/guests`)).data.guests.find((g) => g.id === G.noura.id);
  const dec = await coord.call("PATCH", `/api/guests/${G.noura.id}`, { version: noura.version, changes: { status: "declined" } });
  check(dec.status === 200, "setup: a placed guest declines (a caller's change)", brief(dec));
  const fahad = (await manager.call("GET", `/api/events/${E1}/guests`)).data.guests.find((g) => g.id === G.fahad.id);
  const del = await manager.call("DELETE", `/api/guests/${G.fahad.id}`, { version: fahad.version });
  check(del.status === 200, "setup: a placed guest's row is deleted", brief(del));
  const b = await coord.call("GET", BOARD_E1);
  const zm = b.data?.halls?.[0]?.zones?.find((z) => z.id === Z_MEDIA);
  const gaps = (b.data?.places ?? [])
    .filter((p) => p.gap)
    .map((p) => p.guestId)
    .sort();
  check(
    JSON.stringify(gaps) === JSON.stringify([G.fahad.id, G.noura.id].sort()) && zm?.usage?.gaps === 2 && zm.usage.used === 1,
    "the declined and the deleted guest show as gaps that still hold their seats",
    `${JSON.stringify(gaps)} ${JSON.stringify(zm?.usage)}`,
  );
  check(
    (await place(manager, Z_SPARE, itemOf(G.noura, 1))).data?.error === "guest_declined",
    "a declined guest is never placed again until their answer changes",
  );
}

{
  const team = await coord.call("GET", BOARD_E1);
  const vip = team.data?.halls?.[0]?.zones?.find((z) => z.id === Z_VIP);
  check(
    team.status === 200 && team.data?.places?.some((p) => p.guest?.name === "سالم التجريبي" && p.guest.typeId === T_VIP),
    "coordinator: reads the board with names and category",
    brief(team),
  );
  check(
    vip?.usage?.used === 15 && vip.usage.over === 9 && team.data.halls[0].usage.overZones.includes(Z_VIP),
    "the board counts each guest's whole party, and shows the zone over until solved",
    JSON.stringify(vip?.usage),
  );
  check(
    team.data?.totals?.held === team.data.halls.reduce((n, h) => n + h.usage.held, 0) && team.data.totals.overHalls >= 0,
    "the session's totals add the halls",
    JSON.stringify(team.data?.totals),
  );
  const cl = await client.call("GET", BOARD_E1);
  check(
    cl.status === 200 && cl.data?.totals?.capacity === 80 && cl.data.halls?.[0]?.zones?.[0]?.usage?.used === 15,
    "client: reads the board's totals",
    brief(cl),
  );
  check(
    !("places" in (cl.data ?? {})) &&
      !cl.text.includes("سالم") &&
      !cl.text.includes("التجريبي") &&
      !cl.text.includes("photo") &&
      !NUMBERS.some((n) => cl.text.includes(n)),
    "client: no places, names, phones or photos in their board",
  );
  await statusesAre(
    (c) => c.call("GET", BOARD_E1),
    [
      [door, 403, "door staff: may not read the board"],
      [anon, 401, "signed out: the board refused"],
      [managerN, 404, "a narrowed manager: another event's board answers 404"],
      [adminB, 404, "another organisation's admin: the board answers 404"],
    ],
  );
  check(!fullPhones.some((n) => team.text.includes(n)), "no whole phone number anywhere on the team's board");
  const since = team.data.serverTime;
  await new Promise((r) => setTimeout(r, 5));
  const r1 = (await coord.call("GET", BOARD_E1)).data.places.find((p) => p.guestId === G.reem.id);
  await manager.call("POST", UNPLACE(), { sessionId: S1, items: itemOf(G.reem, r1.version) });
  const sync = await coord.call("GET", BOARD(E1, `?sessionId=${S1}&since=${since}`));
  check(
    sync.status === 200 &&
      sync.data?.full === false &&
      sync.data.places.length === 0 &&
      sync.data.removed?.some((x) => x.guestId === G.reem.id),
    "live sync: only what changed comes, with the guest taken off as removed",
    brief(sync),
  );
  const again = await place(manager, Z_VIP, itemOf(G.reem), { seatNos: ["B3"] });
  check(again.status === 409 && again.data?.error === "over_capacity", "an over zone asks for the confirm even for one seat", brief(again));
  const back = await place(manager, Z_VIP, itemOf(G.reem), { seatNos: ["B3"], allowOver: true });
  check(
    back.status === 200 && JSON.stringify(back.data?.placed?.[0]?.seatNos) === '["B3"]',
    "with the confirm, she is back in B3",
    brief(back),
  );
}

const DOOR = (ev, q) => `/api/events/${ev}/door${q}`;
const DOOR_E1 = DOOR(E1, `?hallId=${H1}&sessionId=${S1}`);
let doorList;
{
  doorList = await door.call("GET", DOOR_E1);
  const names = (doorList.data?.entries ?? []).map((e) => e.name);
  check(doorList.status === 200 && names.length > 0, "door staff: read the door list of a hall and session", brief(doorList));
  check(
    JSON.stringify(names.slice(0, 4)) === JSON.stringify(["بدر التجريبي", "ريم التجريبية", "سالم التجريبي", "خالد التجريبي"]),
    "sorted by zone, then by name without the honorific",
    JSON.stringify(names),
  );
  const salem = doorList.data.entries.find((e) => e.guestId === G.salem.id);
  check(
    salem?.honorific === "الأستاذ" &&
      salem.zoneName === "كبار الشخصيات" &&
      JSON.stringify(salem.seatNos) === '["A1","A2"]' &&
      salem.seats === 2 &&
      salem.last4 === "7001",
    "an entry has honorific, name, zone, seat numbers, seats and the last 4 digits",
    JSON.stringify(salem),
  );
  check(
    !doorList.data.entries.some((e) => e.guestId === G.noura.id || e.guestId === G.fahad.id),
    "guests who declined or were deleted after being placed are not on the door list",
  );
  check(
    doorList.data?.noSeat?.some((e) => e.guestId === G.waiting.id && e.zoneId === null && e.last4 === "7007") &&
      !doorList.data.noSeat.some((e) => e.guestId === G.pending.id),
    "the last page lists confirmed guests of the session with no place yet",
    JSON.stringify(doorList.data?.noSeat?.map((e) => e.name)),
  );
  check(doorList.data.noSeat.find((e) => e.guestId === G.short.id)?.last4 === null, "a number too short to be a phone shows no digits");
  check(
    !fullPhones.some((n) => doorList.text.includes(n)) && !doorList.text.includes('"12345"') && !/"phone"/.test(doorList.text),
    "no whole phone number anywhere in the door list",
  );
  await statusesAre(
    (c) => c.call("GET", DOOR_E1),
    [
      [coord, 200, "coordinator: reads the door list"],
      [manager, 200, "manager: reads the door list"],
      [client, 403, "client: may not read the door list"],
      [doorN, 404, "door staff narrowed to another event: this door list answers 404"],
      [adminB, 404, "another organisation's admin: the door list answers 404"],
    ],
  );
  check(
    (await door.call("GET", DOOR(E2, `?hallId=${H1}&sessionId=${(await eventParts(adminA, E2)).sessions[0].id}`))).data?.error ===
      "hall_invalid",
    "a hall of another event is refused",
  );
  check((await door.call("GET", "/api/events")).status === 200, "door staff: list their events (counts only)");
  check((await door.call("GET", `/api/events/${E1}/guests`)).status === 403, "door staff: no guest list (phones live there)");
  check((await door.call("GET", `/api/events/${E1}`)).status === 403, "door staff: no dashboard or report");
  check(
    JSON.stringify((await doorN.call("GET", "/api/events")).data?.events?.map((e) => e.id)) === JSON.stringify([E2]),
    "door staff narrowed to E2: their events list holds only E2",
  );
}

const ARRIVE = (ev = E1) => `/api/events/${ev}/arrivals`;
const tick = (c, g, seats, version) => c.call("POST", ARRIVE(), { guestId: g.id, sessionId: S1, seats, version });
{
  const a1 = await tick(door, G.salem, 2, 0);
  check(
    a1.status === 200 && a1.data?.arrival?.seats === 2 && a1.data.arrival.version === 1 && a1.data.arrival.at > 0,
    "door staff: tick a guest in with their 2 seats",
    brief(a1),
  );
  const dup = await tick(coord, G.salem, 2, 0);
  check(
    dup.status === 409 && dup.data?.current?.seats === 2,
    "a second tick on an old version is a conflict with the current arrival",
    brief(dup),
  );
  const part = await tick(door, G.delegation, 7, 0);
  check(part.status === 200 && part.data?.arrival?.seats === 7, "a delegation admitted in part: 7 of 12", brief(part));
  const more = await tick(door, G.delegation, 12, 1);
  check(
    more.status === 200 && more.data?.arrival?.seats === 12 && more.data.arrival.at === part.data.arrival.at,
    "the rest of the delegation arrives later (12 of 12)",
    brief(more),
  );
  check((await tick(door, G.delegation, 13, 2)).data?.error === "seats_invalid", "more seats than the party is refused");
  const st = await sql(`SELECT status, version FROM guest WHERE id = '${G.delegation.id}'`);
  check(
    st[0][0][0] === "confirmed" && Number(st[0][0][1]) === 1,
    "an arrival never changes the guest's status or row",
    JSON.stringify(st[0][0]),
  );
  const undo = await tick(door, G.salem, 0, 1);
  check(
    undo.status === 200 && undo.data?.arrival?.seats === 0 && undo.data.arrival.at === null,
    "the tick taken back (0 seats)",
    brief(undo),
  );
  await tick(door, G.salem, 1, 2);
  const w = await tick(door, G.waiting, 1, 0);
  check(w.status === 200, "a guest with no seat yet can still be admitted", brief(w));
  check((await tick(client, G.reem, 1, 0)).status === 403, "client: may not tick");
  check((await tick(door, GB, 1, 0)).status === 404, "another organisation's guest: not found");
  check((await tick(doorN, G.reem, 1, 0)).status === 404, "door staff narrowed to E2: a tick on E1 answers 404");
  const lines = Number(await one(`SELECT count(*) FROM activity WHERE guest_id = '${G.delegation.id}' AND field = 'arrival'`));
  check(lines === 2, "each tick wrote a history line", String(lines));
  const dl = await door.call("GET", DOOR_E1);
  check(
    dl.data?.totals?.listed?.arrivedSeats === 13 && dl.data.totals.noSeat.arrivedSeats === 1,
    "the door list counts the seats admitted",
    JSON.stringify(dl.data?.totals),
  );
  const since = dl.data.serverTime;
  await tick(door, G.waiting, 0, 1);
  await tick(door, G.waiting, 1, 2);
  const waiting = (await manager.call("GET", `/api/events/${E1}/guests`)).data.guests.find((g) => g.id === G.waiting.id);
  const edit = await manager.call("PATCH", `/api/guests/${G.waiting.id}`, { version: waiting.version, changes: { notes: "تصل مع الوفد" } });
  const whole = await door.call("GET", DOOR(E1, `?hallId=${H1}&sessionId=${S1}&since=${since}`));
  check(
    edit.status === 200 &&
      whole.status === 200 &&
      whole.data?.full === true &&
      whole.data.entries?.length === dl.data.entries.length &&
      whole.data.arrivals.length === 1 &&
      whole.data.arrivals[0].guestId === G.waiting.id,
    "after a guest changed, the door's live sync sends the whole list with the arrivals that changed",
    brief(whole),
  );
  const board = await manager.call("GET", BOARD_E1);
  check(
    board.data?.halls?.[0]?.zones?.find((z) => z.id === Z_VIP)?.usage?.arrived === 13,
    "the board shows the seats arrived per zone",
    JSON.stringify(board.data?.halls?.[0]?.zones?.[0]?.usage),
  );
}

const jpeg = (n = 200, seed = 1) => {
  const b = Buffer.alloc(n, seed);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};
const png = (n = 200) => {
  const b = Buffer.alloc(n, 2);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return b;
};
const webp = (n = 200) => {
  const b = Buffer.alloc(n, 3);
  b.write("RIFF", 0, "latin1");
  b.write("WEBP", 8, "latin1");
  return b;
};
const PHOTO = (personId) => `/api/people/${personId}/photo`;
const salemPerson = G.salem.personId;
const reemPerson = G.reem.personId;
{
  check(Boolean(salemPerson) && Boolean(reemPerson), "setup: guests carry their person for the team");
  await statusesAre(
    (c) => c.upload("PUT", PHOTO(salemPerson), jpeg()),
    [
      [coord, 403, "coordinator: may not upload a photo"],
      [door, 403, "door staff: may not upload a photo"],
      [client, 403, "client: may not upload a photo"],
      [anon, 401, "signed out: upload refused"],
    ],
  );
  const up = await manager.upload("PUT", PHOTO(salemPerson), jpeg(300, 7));
  check(
    up.status === 200 && up.data?.photo?.type === "image/jpeg" && up.data.photo.url.startsWith(`/api/people/${salemPerson}/photo`),
    "manager: uploads a JPEG photo",
    brief(up),
  );
  const keys1 = await r2Keys(`orgs/${ORG_A}/people/${salemPerson}/`);
  check(keys1.length === 1, "it is kept under the organisation in the storage space", JSON.stringify(keys1));
  check(
    (await manager.upload("PUT", PHOTO(salemPerson), png(), "image/jpeg")).data?.photo?.type === "image/png",
    "a PNG named as a JPEG is stored as what its bytes say",
  );
  const keys2 = await r2Keys(`orgs/${ORG_A}/people/${salemPerson}/`);
  check(keys2.length === 1 && keys2[0] !== keys1[0], "a replaced photo leaves no old copy behind", JSON.stringify(keys2));
  check(
    (await manager.upload("PUT", PHOTO(salemPerson), webp(), "image/webp")).data?.photo?.type === "image/webp",
    "a WebP photo is taken",
  );
  const gif = Buffer.concat([Buffer.from("GIF89a", "latin1"), Buffer.alloc(50)]);
  check((await manager.upload("PUT", PHOTO(reemPerson), gif, "image/gif")).status === 415, "a GIF is refused by its bytes (415)");
  check(
    (await manager.upload("PUT", PHOTO(reemPerson), Buffer.from("<html><script>alert(1)</script></html>"), "image/jpeg")).data?.error ===
      "picture_type",
    "a page named photo.jpg is refused by its bytes",
  );
  check(
    (await manager.upload("PUT", PHOTO(reemPerson), Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), "image/svg+xml")).status ===
      415,
    "an SVG is refused",
  );
  check((await manager.upload("PUT", PHOTO(reemPerson), Buffer.alloc(0))).data?.error === "picture_empty", "an empty upload is refused");
  const big = jpeg(2 * 1024 * 1024 + 1);
  check((await manager.upload("PUT", PHOTO(reemPerson), big)).status === 413, "a photo over 2 MB is refused (413)");
  check((await manager.upload("PUT", PHOTO(reemPerson), jpeg(2 * 1024 * 1024))).status === 200, "a photo of exactly 2 MB is taken");
  const ok = await manager.upload("PUT", PHOTO(reemPerson), jpeg(256, 9));
  check(ok.status === 200, "setup: a photo for a second guest", brief(ok));

  const read = await door.call("GET", PHOTO(reemPerson));
  check(
    read.status === 200 && read.headers.get("content-type") === "image/jpeg" && read.buf.equals(jpeg(256, 9)),
    "door staff: see the photo, its own type, the same bytes",
    `${read.status} ${read.headers.get("content-type")}`,
  );
  check(
    read.headers.get("cache-control") === "no-store" &&
      /sandbox/.test(read.headers.get("content-security-policy") ?? "") &&
      read.headers.get("x-content-type-options") === "nosniff",
    "the photo answer is never stored by a browser or a cache, and never runs as a page",
  );
  await statusesAre(
    (c) => c.call("GET", PHOTO(reemPerson)),
    [
      [coord, 200, "coordinator: sees the photo"],
      [client, 403, "client: never sees a photo"],
      [anon, 401, "signed out: no photo, no public address"],
      [adminB, 404, "another organisation's admin: the photo answers 404"],
      [doorN, 404, "door staff narrowed to another event: the photo answers 404"],
    ],
  );
  check((await adminB.upload("PUT", PHOTO(reemPerson), jpeg())).status === 404, "another organisation's admin: may not replace it");
  check(
    (await adminA.upload("PUT", PHOTO(GB.personId ?? "x1"), jpeg())).status === 404,
    "our admin: may not upload for another organisation's person",
  );
  const dl = await door.call("GET", DOOR_E1);
  const entry = dl.data?.entries?.find((e) => e.guestId === G.reem.id);
  check(
    Boolean(entry?.photoUrl?.startsWith(`/api/people/${reemPerson}/photo?v=`)),
    "the door list carries the photo's signed-in address",
    JSON.stringify(entry?.photoUrl),
  );
  check((await door.call("GET", entry.photoUrl)).status === 200, "the door list's photo opens for door staff");
  const team = await coord.call("GET", BOARD_E1);
  check(Boolean(team.data?.places?.find((p) => p.guestId === G.reem.id)?.photoUrl), "the board gives the photo for a tap");
  const cl = await client.call("GET", BOARD_E1);
  check(!cl.text.includes("/photo"), "the client's board carries no photo address");
  const del = await manager.call("DELETE", PHOTO(reemPerson));
  check(
    del.status === 200 && (await r2Keys(`orgs/${ORG_A}/people/${reemPerson}/`)).length === 0,
    "manager: removes a photo, and the stored picture goes",
    brief(del),
  );
  check((await door.call("GET", PHOTO(reemPerson))).status === 404, "a removed photo answers 404");
  const PHOTO_UPLOADS_PER_PERSON_IN_TEN_MINUTES = 30;
  await waitForAFreshRateWindowIfTheCurrentEndsWithin(60_000);
  let last;
  for (let i = 0; i <= PHOTO_UPLOADS_PER_PERSON_IN_TEN_MINUTES; i++)
    last = await managerN.upload("PUT", PHOTO(E2_GUEST.personId), jpeg(64, i));
  check(last.status === 429, "a narrowed manager uploads for their own event's guest, up to the limit, then 429", brief(last));
  check(
    (await managerN.upload("PUT", PHOTO(salemPerson), jpeg())).status === 404 ||
      (await managerN.upload("PUT", PHOTO(salemPerson), jpeg())).status === 429,
    "a narrowed manager: no photo for a person outside their events",
  );
}

{
  const pr = await manager.upload("PUT", PHOTO(G.khaled.personId), jpeg(128, 4));
  check(pr.status === 200, "setup: a photo for the person to delete", brief(pr));
  const ver = Number(await one(`SELECT version FROM person WHERE id = '${G.khaled.personId}'`));
  const busy = await adminA.call("DELETE", `/api/people/${G.khaled.personId}`, { version: ver });
  check(busy.status === 409 && busy.data?.error === "person_in_events", "a person still on an event's list is not deleted", brief(busy));
  await statusesAre(
    (c) => c.call("DELETE", `/api/people/${G.khaled.personId}`, { version: ver }),
    [
      [coord, 403, "coordinator: may not delete a person"],
      [managerN, 403, "a narrowed manager: may not delete a person (the directory is organisation wide)"],
      [adminB, 404, "another organisation's admin: the person is not found"],
    ],
  );
  const kg = (await manager.call("GET", `/api/events/${E1}/guests`)).data.guests.find((g) => g.id === G.khaled.id);
  await manager.call("DELETE", `/api/guests/${G.khaled.id}`, { version: kg.version });
  check(
    (await adminA.call("DELETE", `/api/people/${G.khaled.personId}`, { version: ver + 5 })).status === 409,
    "a delete on an old version is a conflict",
  );
  const gone = await adminA.call("DELETE", `/api/people/${G.khaled.personId}`, { version: ver });
  check(gone.status === 200, "off every list, the person is deleted", brief(gone));
  check((await r2Keys(`orgs/${ORG_A}/people/${G.khaled.personId}/`)).length === 0, "their photo left the storage space");
  check(
    Number(await one(`SELECT count(*) FROM person_photo WHERE person_id = '${G.khaled.personId}'`)) === 0 &&
      Number(await one(`SELECT count(*) FROM person WHERE id = '${G.khaled.personId}'`)) === 0,
    "their photo record went with them",
  );
  check((await coord.call("GET", PHOTO(G.khaled.personId))).status === 404, "their photo address answers 404");
  await adminA.call("GET", "/api/people");
  check(
    Number(await one(`SELECT count(*) FROM person WHERE org_id = '${ORG_A}' AND name = 'خالد التجريبي'`)) === 0,
    "opening the directory does not bring the deleted person back",
  );
}

const CARD = (ev = E1) => `/api/events/${ev}/card`;
const design = {
  font: "cairo",
  layout: {
    background: "brand",
    title: { ar: "دعوة", en: "Invitation" },
    line: { ar: "يسعدنا حضوركم" },
    place: { ar: "قاعة الفحص" },
    date: "2026-12-31",
    time: "19:30",
    mapUrl: "https://maps.example.com/?q=1,2",
    position: "middle",
    nameSize: 110,
    nameOffset: 0,
  },
};
{
  const g = await manager.call("GET", CARD());
  check(
    g.status === 200 && g.data?.card?.version === 0 && g.data.card.font === "plex",
    "an event with no design reads the default (version 0)",
    brief(g),
  );
  await statusesAre(
    (c) => c.call("GET", CARD()),
    [
      [coord, 200, "coordinator: reads the design (to share a guest's card)"],
      [door, 403, "door staff: no card design"],
      [client, 403, "client: no card design"],
      [adminB, 404, "another organisation's admin: the design answers 404"],
    ],
  );
  check((await coord.call("PUT", CARD(), { version: 0, ...design })).status === 403, "coordinator: may not change it");
  const put = await manager.call("PUT", CARD(), { version: 0, ...design });
  check(
    put.status === 200 && put.data?.card?.version === 1 && put.data.card.layout.nameSize === 110 && put.data.card.layout.line.en === null,
    "manager: saves a design in the fixed schema",
    brief(put),
  );
  check((await manager.call("PUT", CARD(), { version: 0, ...design })).status === 409, "a save on an old version is a conflict");
  const bad = (layout, extra = {}) =>
    manager.call("PUT", CARD(), { version: 1, ...design, ...extra, layout: { ...design.layout, ...layout } });
  check((await bad({}, { font: "comic" })).data?.field === "font", "a font outside the short list is refused");
  check((await bad({ x: 10, y: 40 })).data?.field === "layout.x", "free placement is refused (x and y are not in the schema)");
  check((await bad({ nameSize: 200 })).data?.field === "layout.nameSize", "a size outside 70 to 130 is refused");
  check((await bad({ mapUrl: "javascript:alert(1)" })).data?.field === "layout.mapUrl", "a map link that is not https is refused");
  check(
    (await bad({ background: "https://elsewhere.example.com/x.png" })).data?.field === "layout.background",
    "a background picture from elsewhere is refused",
  );
  check((await bad({ background: "upload" })).data?.error === "background_missing", "an uploaded background needs a picture first");
  check(Number(await one(`SELECT version FROM card_design WHERE event_id = '${E1}'`)) === 1, "nothing refused was stored");
  check(
    (await manager.upload("PUT", `${CARD()}/background`, Buffer.concat([Buffer.from("GIF89a", "latin1"), Buffer.alloc(20)]), "image/gif"))
      .status === 415,
    "a GIF background is refused",
  );
  check(
    (await manager.upload("PUT", `${CARD()}/background`, jpeg(2 * 1024 * 1024 + 10))).status === 413,
    "a background over 2 MB is refused",
  );
  check((await coord.upload("PUT", `${CARD()}/background`, jpeg())).status === 403, "coordinator: may not upload a background");
  const bg = await manager.upload("PUT", `${CARD()}/background`, png(400));
  check(bg.status === 200 && bg.data?.card?.background?.type === "image/png", "manager: uploads a background picture", brief(bg));
  const withBg = await bad({ background: "upload" });
  check(
    withBg.status === 200 && withBg.data?.card?.layout?.background === "upload",
    "with a picture, the design can use it",
    brief(withBg),
  );
  const pic = await coord.call("GET", bg.data.card.background.url);
  check(
    pic.status === 200 && pic.headers.get("content-type") === "image/png" && pic.headers.get("cache-control") === "no-store",
    "the background is read through a signed-in route, never stored by a browser",
  );
  check((await anon.call("GET", bg.data.card.background.url)).status === 401, "signed out: no background");
  check((await adminB.call("GET", bg.data.card.background.url)).status === 404, "another organisation's admin: no background");
  const rm = await manager.call("DELETE", `${CARD()}/background`);
  check(
    rm.status === 200 &&
      rm.data?.card?.layout?.background === "brand" &&
      rm.data.card.background === null &&
      (await r2Keys(`orgs/${ORG_A}/cards/${E1}/`)).length === 0,
    "removing the background puts the design back on the client's look",
    brief(rm),
  );
}

{
  const zones = (await manager.call("GET", HALLS(E1))).data.halls.find((h) => h.id === H1).zones;
  const media = zones.find((z) => z.id === Z_MEDIA);
  const busy = await manager.call("DELETE", `/api/events/${E1}/zones/${Z_MEDIA}`, { version: media.version });
  check(
    busy.status === 409 && busy.data?.error === "zone_in_use",
    "a zone with guests is not deleted without a move or a confirm",
    brief(busy),
  );
  const moved = await manager.call("DELETE", `/api/events/${E1}/zones/${Z_MEDIA}`, { version: media.version, moveTo: Z_SPARE });
  check(moved.status === 200 && moved.data?.moved >= 1, "with a zone to move to, its guests move and the zone goes", brief(moved));
  check(
    Number(await one(`SELECT count(*) FROM placement WHERE zone_id = '${Z_MEDIA}' AND removed_at IS NULL`)) === 0 &&
      Number(await one(`SELECT count(*) FROM activity WHERE event_id = '${E1}' AND field = 'placement' AND new_value LIKE '%احتياطي%'`)) >=
        1,
    "the moved guests are in the other zone, with a history line each",
  );
  const spare = (await manager.call("GET", HALLS(E1))).data.halls.find((h) => h.id === H1).zones.find((z) => z.id === Z_SPARE);
  const conf = await manager.call("DELETE", `/api/events/${E1}/zones/${Z_SPARE}`, { version: spare.version, confirm: true });
  check(conf.status === 200 && conf.data?.unplaced >= 1, "with a confirm, its guests come off the board and the zone goes", brief(conf));
  const h2 = (await manager.call("GET", HALLS(E1))).data.halls.find((h) => h.id === H2);
  const hb = await manager.call("DELETE", `/api/events/${E1}/halls/${H2}`, { version: h2.version });
  const placedInH2 = Number(await one(`SELECT count(*) FROM placement WHERE hall_id = '${H2}' AND removed_at IS NULL`));
  check(
    placedInH2 === 0 ? hb.status === 200 : hb.status === 409,
    "a hall with guests is not deleted without a confirm",
    `${hb.status} ${placedInH2}`,
  );
  if (placedInH2 > 0)
    check(
      (await manager.call("DELETE", `/api/events/${E1}/halls/${H2}`, { version: h2.version, confirm: true })).status === 200,
      "with a confirm, the hall goes",
    );
  const vip = (await manager.call("GET", HALLS(E1))).data.halls.find((h) => h.id === H1).zones.find((z) => z.id === Z_VIP);
  check(
    (await manager.call("PATCH", `/api/events/${E1}/zones/${Z_VIP}`, { version: vip.version, numbering: null })).data?.error ===
      "numbering_in_use",
    "numbering that would drop a placed guest's seat is refused",
  );
}

{
  const h = (await adminA.call("POST", HALLS(EC), { name: "قاعة مغلقة", seats: 10 })).data.hall.id;
  const z = (await adminA.call("POST", `/api/events/${EC}/halls/${h}/zones`, { name: "عامة", seats: 10 })).data.zone.id;
  const ecSession = (await eventParts(adminA, EC)).sessions[0].id;
  await adminA.call("POST", PLACE(EC), { sessionId: ecSession, zoneId: z, items: itemOf(GC) });
  const beforeClose = await door.call("GET", DOOR(EC, `?hallId=${h}&sessionId=${ecSession}`));
  const close = await adminA.call("POST", `/api/events/${EC}/status`, { action: "close" });
  check(close.status === 200, "setup: the event is closed", brief(close));
  check((await coord.call("GET", BOARD(EC, `?sessionId=${ecSession}`))).status === 200, "closed: the board still reads");
  check((await door.call("GET", DOOR(EC, `?hallId=${h}&sessionId=${ecSession}`))).status === 200, "closed: the door list still reads");
  const sync = await door.call("GET", DOOR(EC, `?hallId=${h}&sessionId=${ecSession}&since=${beforeClose.data.serverTime}`));
  check(
    sync.status === 200 && sync.data?.full === false && sync.data?.eventStatus === "closed" && sync.data?.arrivals?.length === 0,
    "the door's next arrival poll reports the closed status even when no arrivals changed",
    brief(sync),
  );
  check((await adminA.call("GET", CARD(EC))).status === 200, "closed: the design still reads");
}

{
  const later = new Date(Date.now() + 3 * 3600_000 + 9 * 86_400_000).toISOString().slice(0, 10);
  const EL = await newEvent(adminA, "فحص المقاعد: فعالية بعد أيام", ["الحفل"], later);
  const PL = await eventParts(adminA, EL);
  const hl = (await adminA.call("POST", HALLS(EL), { name: "قاعة لاحقة", seats: 20 })).data.hall.id;
  const zl = (await adminA.call("POST", `/api/events/${EL}/halls/${hl}/zones`, { name: "عامة", seats: 20 })).data.zone.id;
  const gl = await addGuest(adminA, EL, { name: "ضيف فعالية لاحقة", phone: N(30), status: "confirmed", sessionId: PL.sessions[0].id });
  await adminA.call("POST", PLACE(EL), { sessionId: PL.sessions[0].id, zoneId: zl, items: itemOf(gl) });
  const q = `?hallId=${hl}&sessionId=${PL.sessions[0].id}`;
  const h = await door.call("GET", HALLS(EL));
  check(
    h.status === 403 && h.data?.error === "not_event_day" && h.data?.startsOn === later,
    "door staff: another day's event: halls answer 403 not_event_day with its date",
    brief(h),
  );
  const dl = await door.call("GET", DOOR(EL, q));
  check(dl.status === 403 && dl.data?.error === "not_event_day", "door staff: another day's event: the door list answers 403", brief(dl));
  const tk = await door.call("POST", ARRIVE(EL), { guestId: gl.id, sessionId: PL.sessions[0].id, seats: 1, version: 0 });
  check(tk.status === 403 && tk.data?.error === "not_event_day", "door staff: another day's event: no tick", brief(tk));
  check(
    ((await door.call("GET", "/api/events")).data?.events ?? []).some((e) => e.id === EL),
    "door staff: another day's event still lists in their events (counts only)",
  );
  check((await coord.call("GET", DOOR(EL, q))).status === 200, "a coordinator reads that door list before the day (to prepare)");
  check(
    (await adminA.call("POST", ARRIVE(EL), { guestId: gl.id, sessionId: PL.sessions[0].id, seats: 1, version: 0 })).status === 200,
    "an admin ticks before the day (a rehearsal)",
  );
  const ph = gl.personId ? await adminA.upload("PUT", `/api/people/${gl.personId}/photo`, jpeg()) : null;
  check(ph?.status === 200, "an admin adds that guest's photo", ph ? brief(ph) : "no person");
  check(
    gl.personId ? (await door.call("GET", `/api/people/${gl.personId}/photo`)).status === 404 : false,
    "door staff: a photo reached only through another day's event answers 404",
  );
  const sum = await client.call("GET", `/api/events/${EL}/arrivals/summary`);
  check(
    sum.status === 200 && sum.data?.arrived?.seats === 1 && sum.data?.arrived?.guests === 1 && !JSON.stringify(sum.data).includes("ضيف"),
    "the client's dashboard count: 1 guest and 1 seat in, numbers only",
    brief(sum),
  );
  check((await door.call("GET", `/api/events/${EL}/arrivals/summary`)).status === 403, "door staff cannot read the dashboard count");
}

{
  const ET = await newEvent(adminA, "فحص المقاعد: ضيف في عرضين");
  const bothSessions = (await eventParts(adminA, ET)).sessions.map((x) => x.id);
  const hall = (await adminA.call("POST", HALLS(ET), { name: "قاعة العرضين", seats: 20 })).data.hall.id;
  const zone = (await adminA.call("POST", `/api/events/${ET}/halls/${hall}/zones`, { name: "عامة", seats: 20 })).data.zone.id;
  const pair = await addGuest(adminA, ET, { name: "ضيف العرضين", phone: N(60), seats: 2, status: "confirmed" });
  const unplaced = await addGuest(adminA, ET, { name: "ضيف بلا عرض", phone: N(61), seats: 3, status: "confirmed" });
  const SUMMARY = `/api/events/${ET}/arrivals/summary`;
  const before = await adminA.call("GET", SUMMARY);
  const admitted = [];
  for (const sessionId of bothSessions) {
    admitted.push((await adminA.call("POST", PLACE(ET), { sessionId, zoneId: zone, items: itemOf(pair) })).status);
    admitted.push((await adminA.call("POST", ARRIVE(ET), { guestId: pair.id, sessionId, seats: 2, version: 0 })).status);
  }
  const sum = await adminA.call("GET", SUMMARY);
  check(
    bothSessions.length === 2 && admitted.every((status) => status === 200) && before.data?.arrived?.guests === 0,
    "setup: a two-seat guest is placed and admitted in both sessions of one event",
    `${admitted.join(" ")} ${brief(before)}`,
  );
  check(
    sum.data?.arrived?.guests === 1 && sum.data?.arrived?.seats === 4,
    "the dashboard count: that guest is one arrived guest, and four seat admissions across the two sessions",
    brief(sum),
  );
  check(
    sum.data?.sessions?.length === 2 && sum.data.sessions.every((x) => x.arrived.guests === 1 && x.arrived.seats === 2),
    "the dashboard count: each session shows that guest once, with two seats in",
    brief(sum),
  );
  const doorLists = [];
  for (const sessionId of bothSessions) {
    const list = (await adminA.call("GET", DOOR(ET, `?hallId=${hall}&sessionId=${sessionId}`))).data;
    const everyone = [...(list?.entries ?? []), ...(list?.noSeat ?? [])];
    doorLists.push({ guests: everyone.length, seats: everyone.reduce((n, g) => n + g.seats, 0) });
  }
  check(
    doorLists.every(
      (list, i) => list.guests === 2 && list.seats === 5 && JSON.stringify(sum.data?.sessions?.[i]?.expected) === JSON.stringify(list),
    ),
    "the dashboard count: each session expects the guests on its door list, a confirmed guest with no session among them",
    `${JSON.stringify(doorLists)} ${brief(sum)}`,
  );
  check(
    sum.data?.expected?.guests === 2 && sum.data?.expected?.seats === 5 && unplaced.id !== pair.id,
    "the dashboard count: the event expects each guest once",
    brief(sum),
  );
}

{
  const LINKS = (e) => `/api/events/${e}/card/links`;
  const ids = [G.reem.id, G.salem.id];
  const a = await adminA.call("POST", LINKS(E1), { guestIds: ids });
  check(
    a.status === 200 && ids.every((id) => /^http:\/\/127\.0\.0\.1:\d+\/a\/[A-Za-z0-9_-]{20,}$/.test(a.data?.links?.[id] ?? "")),
    "an admin gets each guest's card answer link",
    brief(a),
  );
  const b = await manager.call("POST", LINKS(E1), { guestIds: ids });
  check(
    b.status === 200 && ids.every((id) => b.data.links[id] === a.data.links[id]),
    "asked again, the same links come back (one card link per guest)",
  );
  const rows = Number(await one(`SELECT count(*) FROM answer_token WHERE event_id = '${E1}' AND id LIKE 'card_%' AND revoked_at IS NULL`));
  check(
    rows === ids.length &&
      Number(
        await one(
          `SELECT count(*) FROM answer_token WHERE event_id = '${E1}' AND id LIKE 'card_%' AND token_hash LIKE '%' || substr('${a.data.links[G.reem.id].split("/a/")[1]}', 1, 12) || '%'`,
        ),
      ) === 0,
    "one stored card link per guest, kept as a hash only",
    String(rows),
  );
  const page = await anon.call("GET", `/api/answer/${a.data.links[G.reem.id].split("/a/")[1]}`);
  check(page.status === 200, "the card link opens the guest's own answer page", brief(page));
  check((await coord.call("POST", LINKS(E1), { guestIds: ids })).status === 403, "a coordinator cannot make answer links");
  check(
    (await door.call("POST", LINKS(E1), { guestIds: ids })).status === 403 &&
      (await client.call("POST", LINKS(E1), { guestIds: ids })).status === 403,
    "door staff and the client cannot either",
  );
  check(
    (await adminA.call("POST", LINKS(E1), { guestIds: Array.from({ length: 301 }, (_, i) => `g${i}`) })).status === 400,
    "too many guests in one request is refused",
  );
  check(
    JSON.stringify((await adminB.call("POST", LINKS(EB), { guestIds: [G.reem.id] })).data?.links ?? null) === "{}",
    "another organisation gets no link for our guest",
  );
  await adminA.call("POST", `/api/guests/${G.reem.id}/answer-links/revoke`, {});
  const c2 = await adminA.call("POST", LINKS(E1), { guestIds: [G.reem.id] });
  check(
    c2.status === 200 && c2.data.links[G.reem.id] && c2.data.links[G.reem.id] !== a.data.links[G.reem.id],
    "after the guest's links are revoked, a new card link is made",
    brief(c2),
  );
  check(
    (await anon.call("GET", `/api/answer/${a.data.links[G.reem.id].split("/a/")[1]}`)).status === 404,
    "the revoked card link no longer opens",
  );
}

{
  const hb = (await adminB.call("POST", HALLS(EB), { name: "قاعة ب", seats: 10 })).data.hall.id;
  const zb = (await adminB.call("POST", `/api/events/${EB}/halls/${hb}/zones`, { name: "عامة", seats: 10 })).data.zone.id;
  const r = await adminB.call("POST", PLACE(EB), {
    sessionId: PB.sessions[0].id,
    zoneId: zb,
    items: itemOf(G.salem),
  });
  check(r.data?.error === "guest_not_found", "another organisation cannot place our guest in its own zone", brief(r));
  const own = await adminB.call("POST", PLACE(EB), { sessionId: PB.sessions[0].id, zoneId: zb, items: itemOf(GB) });
  check(own.status === 200, "another organisation places its own guest", brief(own));
  check(
    (await adminA.call("POST", PLACE(E1), { sessionId: S1, zoneId: zb, items: itemOf(G.salem, 1) })).data?.error === "zone_invalid",
    "our admin: another organisation's zone is refused",
  );
  check(
    (await adminA.call("GET", BOARD(EB, `?sessionId=${PB.sessions[0].id}`))).status === 404,
    "our admin: another organisation's board answers 404",
  );
  check(
    (await door.call("GET", DOOR(EB, `?hallId=${hb}&sessionId=${PB.sessions[0].id}`))).status === 404,
    "our door staff: another organisation's door list answers 404",
  );
  check(
    (await door.call("POST", ARRIVE(EB), { guestId: GB.id, sessionId: PB.sessions[0].id, seats: 1, version: 0 })).status === 404,
    "our door staff: another organisation's guest cannot be ticked",
  );
  check(
    Number(await one(`SELECT count(*) FROM placement WHERE org_id = '${ORG_B}' AND event_id <> '${EB}'`)) === 0,
    "no row of ours carries the other organisation",
  );
}

{
  const EF = await newEvent(adminA, "فحص المقاعد: الطاولات", ["العرض"]);
  const hf = (await adminA.call("POST", HALLS(EF), { name: "قاعة المراجعة", seats: 30 })).data.hall;

  const t = Date.now();
  await sql(
    `INSERT INTO hall (id, org_id, event_id, name, seats, sort, version, created_at, updated_at) VALUES ('hall_legacy_${RUN}', '${ORG_A}', '${EF}', 'قاعه المراجعة', 10, 1, 1, ${t}, ${t})`,
  );
  const ea = await adminA.call("PATCH", `/api/events/${EF}/halls/${hf.id}`, { version: hf.version, seats: 30, nameEn: "Review hall" });
  const eb = await adminA.call("PATCH", `/api/events/${EF}/halls/hall_legacy_${RUN}`, { version: 1, seats: 12 });
  check(ea.status === 200 && eb.status === 200, "both halls whose names compare equal can still be edited", `${brief(ea)} ${brief(eb)}`);
  const clash = await adminA.call("PATCH", `/api/events/${EF}/halls/hall_legacy_${RUN}`, { version: 2, name: "قاعة المراجعة " });
  const made = await adminA.call("POST", HALLS(EF), { name: "قاعة المراجعه", seats: 5 });
  check(
    clash.data?.error === "name_taken" && made.data?.error === "name_taken",
    "renaming to the other hall's name, or a new hall of that name, is still refused",
    `${brief(clash)} ${brief(made)}`,
  );
}

{
  const rows = (await sql(`SELECT old_value, new_value FROM activity WHERE event_id = '${E1}' AND field IN ('placement', 'arrival')`))[0];
  check(
    rows.length > 0 && !rows.flat().some((v) => NUMBERS.some((n) => String(v ?? "").includes(n))),
    "history lines of places and ticks carry no phone number",
    String(rows.length),
  );
}

proof.end();
