import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const RUN = runId();
const ORG = `org_tablesui_${RUN}`;
const sql = localSql(BASE);

const accounts = { admin: "admin", manager: "manager" };
const c = {};
const pw = {};
const emailOf = (key) => `tablesui-${RUN}-${key}@check.example`;
for (const key of Object.keys(accounts)) {
  c[key] = new Client(BASE);
  pw[key] = (await signUp(c[key], emailOf(key), key === "admin" ? "مديرة الفحص" : "مدير الفعالية")).password;
}
await makeOrganisation(sql, {
  id: ORG,
  name: "جهة فحص الطاولات",
  slug: `tablesui-${RUN}`,
  members: Object.entries(accounts).map(([k, role]) => ({ email: emailOf(k), role, memberId: `mem_tablesui_${RUN}_${k}` })),
});
await enrolAuthenticator(c.admin, pw.admin);
const A = c.admin;
const M = c.manager;

const RIYADH_OFFSET_MS = 3 * 3600_000;
const today = new Date(Date.now() + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
const ev = await A.ok("POST", "/api/events", {
  nameAr: "عشاء الفحص السنوي",
  nameEn: "Sample annual dinner",
  startsOn: today,
  venue: "فندق الفحص، الرياض",
  sessions: [],
  categories: [{ name: "كبار الشخصيات" }, { name: "الأهل" }, { name: "الضيوف" }],
});
const E1 = ev.id;
const types = (await sql(`SELECT id FROM guest_type WHERE event_id = '${E1}' ORDER BY sort`))[0].map(([id]) => id);
const [VIP, FAMILY, GUESTS] = types;

const FIRST = [
  "سالم",
  "نورة",
  "خالد",
  "ريم",
  "فهد",
  "أمل",
  "طلال",
  "هند",
  "حمد",
  "منى",
  "ماجد",
  "لطيفة",
  "عمر",
  "سارة",
  "ناصر",
  "دانة",
  "يوسف",
  "جواهر",
  "سعد",
  "مها",
  "راشد",
  "شهد",
  "تركي",
  "العنود",
  "زياد",
  "أروى",
];
const G = [];
let n = 0;
const add = async (name, seats, typeId, honorific = null) => {
  const r = await M.ok("POST", `/api/events/${E1}/guests`, {
    ...(honorific ? { honorific } : {}),
    name,
    phone: `0520998${String(++n).padStart(3, "0")}`,
    seats,
    typeId,
    status: "confirmed",
  });
  G.push(r.guest);
  return r.guest;
};
const party4 = await add("آل الفحص الكرام", 4, FAMILY, "الأستاذ");
const party3 = await add("وفد الضيافة الزائر", 3, VIP, "الدكتورة");
const party2 = await add("الزوجان الضيفان", 2, FAMILY);
const party6 = await add("فريق العمل الضيف", 6, GUESTS);
const vip = await add("بدر التجريبي", 1, VIP, "معالي");
for (const [i, first] of FIRST.entries()) await add(`${first} التجريبي`, 1, [VIP, FAMILY, GUESTS][i % 3]);

const garden = await M.ok("POST", `/api/events/${E1}/halls`, {
  name: "الحديقة",
  nameEn: "Garden",
  tables: { count: 4, seats: 8, word: "مجموعة", firstNo: 1, numbered: false },
});
const G1 = garden.hall.zones[0].id;
await M.ok("POST", `/api/events/${E1}/seating/place`, { sessionId: null, zoneId: G1, items: [{ guestId: party6.id, version: 0 }] });

await A.ok("PUT", `/api/events/${E1}/card`, {
  version: 0,
  font: "messiri",
  layout: {
    background: "brand",
    title: { ar: "دعوة عشاء", en: "Dinner invitation" },
    line: { ar: "يسعدنا حضوركم عشاءنا السنوي", en: "We would be delighted to see you at our annual dinner" },
    place: { ar: "فندق الفحص، الرياض", en: "Sample hotel, Riyadh" },
    date: today,
    time: "20:00",
    mapUrl: "https://maps.example.com/?q=24.7136,46.6753",
    showCalendar: true,
    position: "middle",
    nameSize: 100,
    nameOffset: 0,
  },
});

const ev2 = await A.ok("POST", "/api/events", {
  nameAr: "ملتقى الفترتين التجريبي",
  nameEn: "Two-session sample forum",
  startsOn: today,
  venue: "قاعة الفحص، الرياض",
  sessions: ["الفترة الأولى", "الفترة الثانية"],
  categories: [{ name: "الضيوف" }],
});
const E2 = ev2.id;
const [S1, S2] = (await M.ok("GET", `/api/events/${E2}/halls`)).sessions.map((x) => x.id);
const [[[T2]]] = await sql(`SELECT id FROM guest_type WHERE event_id = '${E2}' ORDER BY sort LIMIT 1`);
const first = (
  await M.ok("POST", `/api/events/${E2}/guests`, {
    name: "ضيف الفترة الأولى",
    phone: `0520998${String(++n).padStart(3, "0")}`,
    seats: 1,
    typeId: T2,
    status: "confirmed",
    sessionId: S1,
  })
).guest;
const forum = await M.ok("POST", `/api/events/${E2}/halls`, {
  name: "قاعة الملتقى",
  tables: { count: 3, seats: 6, word: "طاولة", firstNo: 1, numbered: true },
});
await M.ok("POST", `/api/events/${E2}/seating/place`, {
  sessionId: S1,
  zoneId: forum.hall.zones[0].id,
  items: [{ guestId: first.id, version: 0 }],
});
await A.ok("PUT", `/api/events/${E2}/card`, {
  version: 0,
  font: "messiri",
  layout: {
    background: "brand",
    title: { ar: "دعوة الملتقى", en: "Forum invitation" },
    line: { ar: "يسعدنا حضوركم", en: "We would be delighted to see you" },
    place: { ar: "قاعة الفحص، الرياض", en: "Sample hall, Riyadh" },
    date: today,
    time: "10:00",
    mapUrl: null,
    showCalendar: false,
    showPlace: true,
    position: "middle",
    nameSize: 100,
    nameOffset: 0,
  },
});

const stress = await A.ok("POST", "/api/events", {
  nameAr: "اختبار طباعة قوائم المقاعد",
  nameEn: "Seat list print test",
  startsOn: today,
  sessions: [],
  categories: [],
});
const proof = `/api/events/${stress.id}`;
const printed = (
  await M.ok("POST", `${proof}/halls`, {
    name: "قاعة الطباعة",
    nameEn: "Print hall",
    tables: { count: 1, seats: 3200, numbered: true },
  })
).hall;
const printParties = [];
for (let i = 0; i < 20; i++) {
  const guest = (
    await M.ok("POST", `${proof}/guests`, {
      name: `وفد ${i + 1}`,
      seats: 60,
      status: "confirmed",
      position: i % 2 === 0 ? "ممثل لجنة الحضور والتنظيم والتنسيق في الفعالية السنوية التجريبية" : null,
    })
  ).guest;
  const seatNos = Array.from({ length: 60 }, (_, j) => String(i * 120 + j * 2 + 1));
  await M.ok("POST", `${proof}/seating/place`, { zoneId: printed.zones[0].id, items: [{ guestId: guest.id, version: 0 }], seatNos });
  printParties.push({ id: guest.id, name: guest.name, seatNos });
}
for (let i = 1; i <= 4; i++) {
  const guest = (await M.ok("POST", `${proof}/guests`, { name: `اسمطويلجدا${"تجريبي".repeat(11)} ${i}`, seats: 1, status: "confirmed" }))
    .guest;
  await M.ok("POST", `${proof}/seating/place`, { zoneId: printed.zones[0].id, items: [{ guestId: guest.id, version: 0 }] });
  printParties.push({ name: guest.name });
}
const continued = (
  await M.ok("POST", `${proof}/guests`, {
    name: "وفد الطباعة الممتد",
    seats: 125,
    phone: "0520998990",
    status: "confirmed",
  })
).guest;
const continuedSeats = Array.from({ length: 125 }, (_, i) => String(2401 + 2 * i));
await M.ok("POST", `${proof}/seating/place`, {
  zoneId: printed.zones[0].id,
  items: [{ guestId: continued.id, version: 0 }],
  seatNos: continuedSeats,
});

const longWord = "W".repeat(80);
const printName = (await M.ok("POST", `${proof}/guests`, { name: longWord, seats: 2, status: "confirmed" })).guest;
await M.ok("POST", `${proof}/seating/place`, {
  zoneId: printed.zones[0].id,
  items: [{ guestId: printName.id, version: 0 }],
  seatNos: ["2900", "2902"],
});
printParties.push({ name: printName.name, seatNos: ["2900", "2902"] });
const longTable = (await M.ok("PATCH", `${proof}/zones/${printed.zones[0].id}`, { version: 1, name: longWord })).zone;

await sql(`WITH RECURSIVE numbers(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM numbers WHERE n < 170)
  INSERT INTO guest (id, org_id, event_id, name, name_key, status)
  SELECT 'print_${RUN}_' || n, '${ORG}', '${stress.id}',
    '${"مثالطباعة".repeat(7)}' || n, 'print_' || n, 'confirmed' FROM numbers;
  INSERT INTO placement (id, org_id, event_id, guest_id, session_key, hall_id, zone_id)
  SELECT 'place_' || id, org_id, event_id, id, '', '${printed.id}', '${longTable.id}'
  FROM guest WHERE event_id = '${stress.id}' AND id LIKE 'print_%';`);
const races = [];
for (let i = 1; i <= 4; i++) {
  const hall = (
    await M.ok("POST", `${proof}/halls`, {
      name: `قاعة سباق ${i}`,
      nameEn: `Move race ${i}`,
      tables: { count: 3, seats: 5, numbered: true },
    })
  ).hall;
  const guest = (await M.ok("POST", `${proof}/guests`, { name: `ضيف النقل ${i}`, seats: 1, status: "confirmed" })).guest;
  await M.ok("POST", `${proof}/seating/place`, { zoneId: hall.zones[0].id, items: [{ guestId: guest.id, version: 0 }] });
  races.push(hall);
}

const boardChecks = [];
for (let i = 1; i <= 4; i++) {
  const event = await A.ok("POST", "/api/events", { nameAr: `فحص اللوحة ${i}`, startsOn: today, sessions: [], categories: [] });
  const url = `/api/events/${event.id}`;
  const hall = async (name, seats, count = 1) =>
    (await M.ok("POST", `${url}/halls`, { name, tables: { count, seats, numbered: true } })).hall;
  const smallHall = await hall("قاعة الترتيب", 12, 3);
  const largeHall = await hall("قاعة الوفود", 300);
  const mixedHall = await hall("قاعة المقعد الشاغر", 10);
  const place = async (name, zone, seatNos) => {
    const { guest } = await M.ok("POST", `${url}/guests`, { name, seats: seatNos.length, status: "confirmed" });
    await M.ok("POST", `${url}/seating/place`, { zoneId: zone.id, items: [{ guestId: guest.id, version: 0 }], seatNos });
    return { id: guest.id, name };
  };
  const numbers = (n, start = 1, step = 1) => Array.from({ length: n }, (_, j) => String(start + j * step));
  const [small, full, counts] = smallHall.zones;
  const alternating = await place("وفد الترتيب التجريبي", small, numbers(6, 1, 2));
  const moving = await place("وفد سينتقل", small, ["2", "4"]);
  await place("ضيف بمقعد واحد", small, ["6"]);
  const fullParty = await place("وفد الطاولة الممتلئة", full, numbers(12));
  await place("ضيف العدد", counts, ["1"]);
  const large = await place("وفد المقاعد المتفرقة", largeHall.zones[0], numbers(120, 1, 2));
  const mixed = await place("وفد الأرقام المتتالية", mixedHall.zones[0], ["1", "2", "3", "5", "7", "8", "9"]);
  const gap = await place("ضيف اعتذر", mixedHall.zones[0], ["4"]);
  await M.ok("PATCH", `/api/guests/${gap.id}`, { version: 1, changes: { status: "declined" } });
  boardChecks.push({
    id: event.id,
    smallHall: smallHall.id,
    largeHall: largeHall.id,
    small,
    full,
    counts,
    alternating,
    moving,
    fullParty,
    large,
    mixed,
  });
}
const emptyClosed = await A.ok("POST", "/api/events", { nameAr: "فعالية فارغة للفحص", startsOn: today, sessions: [] });
await A.ok("POST", `/api/events/${emptyClosed.id}/status`, { action: "archive" });
const emptyTable = await A.ok("POST", "/api/events", {
  nameAr: "فعالية بلا ضيوف",
  nameEn: "Event with no guests",
  startsOn: today,
  sessions: [],
});
await M.ok("POST", `/api/events/${emptyTable.id}/halls`, {
  name: "قاعة للفحص",
  nameEn: "Test hall",
  tables: { count: 1, seats: 4, numbered: true },
});

const hallStrips = [];
for (const count of [2, 5, 12]) {
  const event = await A.ok("POST", "/api/events", {
    nameAr: `فحص اختيار القاعات ${count}`,
    nameEn: `Hall selection test ${count}`,
    startsOn: today,
    sessions: [],
  });
  const halls = [];
  for (let i = 0; i < count; i++) {
    const name = i === 0 ? "قاعة الاستقبال الرئيسية للفحص" : i === 1 ? "قاعةالضيافةالتجريبية".repeat(4) : `قاعة الفحص ${i + 1}`;
    const nameEn = i === 0 ? "Main reception and welcome hall" : i === 1 ? "WestReceptionAnnex".repeat(4) : `Test hall ${i + 1}`;
    const seats = 40 + i;
    const { hall } = await M.ok("POST", `/api/events/${event.id}/halls`, { name, nameEn, tables: { count: 1, seats } });
    halls.push({ name, nameEn, seats, zoneId: hall.zones[0].id });
  }
  hallStrips.push({ id: event.id, halls });
}

process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    today,
    sessions: Object.fromEntries(Object.keys(accounts).map((k) => [k, c[k].jar()])),
    events: { E1, E2 },
    forum: { S1, S2, guest: { id: first.id, name: first.name } },
    types: { VIP, FAMILY, GUESTS },
    garden: { id: garden.hall.id, g1: G1 },
    guests: {
      party4: { id: party4.id, name: party4.name },
      party3: { id: party3.id, name: party3.name },
      party2: { id: party2.id, name: party2.name },
      party6: { id: party6.id, name: party6.name },
      vip: { id: vip.id, name: vip.name },
      singles: G.slice(5, 25).map((g) => ({ id: g.id, name: g.name })),
    },
    count: G.length,
    boardChecks,
    emptyClosed: emptyClosed.id,
    emptyTable: emptyTable.id,
    hallStrips,
    proof: {
      eventId: stress.id,
      printHall: printed.id,
      printParties,
      continued: { name: continued.name, seatNos: continuedSeats },
      longWord,
      longTable,
      races,
    },
  }),
);
