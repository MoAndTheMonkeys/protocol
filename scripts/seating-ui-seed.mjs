import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const RUN = runId();
const ORG = `org_seatui_${RUN}`;
const sql = localSql(BASE);

const accounts = {
  admin: ["admin", "ريم المسؤولة (تجريبي)"],
  admin2: ["admin", "سارة المسؤولة الثانية (تجريبي)"],
  manager: ["manager", "خالد مدير الفعاليات (تجريبي)"],
  coord: ["coordinator", "منى المنسقة (تجريبي)"],
  door: ["door", "فهد موظف الباب (تجريبي)"],
  client: ["client", "العميل (تجريبي)"],
};
const c = {};
const pw = {};
const emailOf = (key) => `seatui-${RUN}-${key}@check.example`.toLowerCase();
for (const [key, [, name]] of Object.entries(accounts)) {
  c[key] = new Client(BASE);
  pw[key] = (await signUp(c[key], emailOf(key), name)).password;
}
await makeOrganisation(sql, {
  id: ORG,
  name: "دار المثال التجريبية",
  slug: `seatui-${RUN}`,
  members: Object.entries(accounts).map(([key, [role]]) => ({ email: emailOf(key), role, memberId: `mem_seatui_${RUN}_${key}` })),
});
for (const key of ["admin", "admin2"]) await enrolAuthenticator(c[key], pw[key]);
const A = c.admin;
await A.ok("POST", "/api/settings/setup", { wizard: "done" }).catch(() => null);
await A.ok("PUT", "/api/branding", {
  nameAr: "دار المثال التجريبية",
  nameEn: "Sample House",
  logo: null,
  primary: "#23395B",
  secondary: "#C9A14A",
});

const RIYADH_OFFSET_MS = 3 * 3600_000;
const today = new Date(Date.now() + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
const later = new Date(Date.now() + RIYADH_OFFSET_MS + 10 * 86_400_000).toISOString().slice(0, 10);
const cats = [{ name: "كبار الشخصيات" }, { name: "الإعلام" }, { name: "العائلة" }, { name: "الضيوف" }];
const E1 = (
  await A.ok("POST", "/api/events", {
    nameAr: "العرض الأول لفيلم «العنوان التجريبي» (تجريبي)",
    nameEn: "The Sample Title premiere (sample)",
    startsOn: today,
    venue: "السينما التجريبية",
    sessions: ["العرض الأول", "العرض الثاني"],
    categories: cats,
  })
).id;
const E2 = (
  await A.ok("POST", "/api/events", {
    nameAr: "حفل الختام (تجريبي)",
    nameEn: "Closing night (sample)",
    startsOn: later,
    venue: "قاعة تجريبية",
    sessions: ["الحفل"],
    categories: cats,
  })
).id;
const halls1 = await A.ok("GET", `/api/events/${E1}/halls`);
const S1 = halls1.sessions[0].id;
const S2 = halls1.sessions[1].id;
const types = (await sql(`SELECT id, name FROM guest_type WHERE event_id = '${E1}' ORDER BY sort`))[0];
const T = Object.fromEntries(types.map(([id, name]) => [name, id]));
const VIP = T["كبار الشخصيات"];
const MEDIA = T["الإعلام"];
const FAMILY = T["العائلة"];
const GUESTS = T["الضيوف"];

const hall = async (e, name, nameEn, seats) => (await A.ok("POST", `/api/events/${e}/halls`, { name, nameEn, seats })).hall.id;
const zone = async (e, h, body) => (await A.ok("POST", `/api/events/${e}/halls/${h}/zones`, body)).zone.id;
const H1 = await hall(E1, "الشاشة 1", "Screen 1", 120);
const H2 = await hall(E1, "الشاشة 2", "Screen 2", 80);
const Z = {
  vip: await zone(E1, H1, { name: "كبار الشخصيات", nameEn: "VIP", seats: 12, typeId: VIP, numbering: { prefix: "A", from: 1, to: 12 } }),
  media: await zone(E1, H1, { name: "الإعلام", nameEn: "Media", seats: 16, typeId: MEDIA }),
  family: await zone(E1, H1, { name: "العائلة", nameEn: "Family", seats: 30, typeId: FAMILY }),
  guests: await zone(E1, H1, { name: "الضيوف", nameEn: "Guests", seats: 62, typeId: GUESTS }),
  front: await zone(E1, H2, { name: "الصفوف الأمامية", nameEn: "Front rows", seats: 30 }),
  back: await zone(E1, H2, { name: "الصفوف الخلفية", nameEn: "Back rows", seats: 50 }),
};
const H3 = await hall(E2, "القاعة الكبرى", "Main hall", 100);
await zone(E2, H3, { name: "عامة", nameEn: "General", seats: 100 });

const HON = ["معالي", "سعادة", "الدكتور", "الأستاذ", "الأستاذة", "المهندس", "الشيخ"];
const FIRST = [
  "فيصل",
  "نورة",
  "عبدالله",
  "هند",
  "سلمان",
  "لمى",
  "تركي",
  "ريما",
  "ماجد",
  "دانة",
  "بدر",
  "غادة",
  "يزيد",
  "شهد",
  "نايف",
  "جود",
  "راكان",
  "لجين",
  "مشعل",
  "أريج",
];
const LAST = ["التجريبي", "الاختباري", "المثالي", "النموذجي", "الافتراضي"];
let phoneNo = 100;
const phones = [];
const phone = () => {
  const p = `0520998${String(phoneNo++).padStart(3, "0")}`;
  phones.push(p);
  return p;
};
const specs = [];
for (let i = 0; i < 64; i++) {
  const typeId = i < 10 ? VIP : i < 22 ? MEDIA : i < 34 ? FAMILY : GUESTS;
  specs.push({
    honorific: HON[i % HON.length],
    name: `${FIRST[i % FIRST.length]} ${LAST[i % LAST.length]} ${i + 1}`,
    position: typeId === MEDIA ? "مراسل تجريبي" : typeId === VIP ? "مسؤول تجريبي" : "ضيف تجريبي",
    typeId,
    seats: typeId === FAMILY ? 2 : 1,
    status: i % 9 === 8 ? "not_called" : "confirmed",
    sessionId: i % 4 === 3 ? S2 : S1,
    stars: typeId === VIP ? 5 : 3,
  });
}
specs.push({
  honorific: "سعادة",
  name: "رئيس الوفد التجريبي",
  position: "رئيس وفد تجريبي",
  typeId: VIP,
  seats: 8,
  status: "confirmed",
  sessionId: S1,
  stars: 5,
});
specs.push({
  honorific: "الأستاذ",
  name: "عائلة الضيف التجريبي",
  position: "ضيف تجريبي",
  typeId: FAMILY,
  seats: 4,
  status: "confirmed",
  sessionId: S1,
  stars: 3,
});
const LONG = "عبدالرحمن بن عبدالكريم بن عبدالمحسن بن عبدالله آل التجريبي الافتراضي";
specs.push({
  honorific: "معالي الأستاذ الدكتور",
  name: LONG,
  position: "ضيف شرف تجريبي",
  typeId: VIP,
  seats: 1,
  status: "confirmed",
  sessionId: S1,
  stars: 5,
});
const G = [];
for (const sp of specs) {
  const r = await A.ok("POST", `/api/events/${E1}/guests`, { ...sp, phone: phone() });
  G.push({ ...r.guest, personId: r.person.id });
}
const byName = (n) => G.find((g) => g.name === n);
await A.ok("POST", `/api/events/${E2}/guests`, {
  honorific: "الأستاذ",
  name: "ضيف الختام التجريبي",
  phone: phone(),
  status: "confirmed",
});

const place = (zoneId, gs) =>
  A.ok("POST", `/api/events/${E1}/seating/place`, { sessionId: S1, zoneId, items: gs.map((g) => ({ guestId: g.id, version: 0 })) });
const inS1 = (typeId) => G.filter((g) => g.typeId === typeId && g.sessionId === S1 && g.status === "confirmed");
await place(
  Z.vip,
  inS1(VIP)
    .filter((g) => g.seats === 1 && g.name !== LONG)
    .slice(0, 5),
);
await place(Z.media, inS1(MEDIA).slice(0, 4));
await place(
  Z.family,
  inS1(FAMILY)
    .filter((g) => g.seats === 2)
    .slice(0, 3),
);
const gapGuest = inS1(MEDIA)[4];
await place(Z.media, [gapGuest]);
await A.ok("PATCH", `/api/guests/${gapGuest.id}`, { version: gapGuest.version, changes: { status: "declined" } });

await A.ok("PUT", `/api/events/${E1}/card`, {
  version: 0,
  font: "messiri",
  layout: {
    background: "brand",
    title: { ar: "دعوة لحضور العرض الأول", en: "You are invited to the premiere" },
    line: {
      ar: "يتشرف فريق فيلم «العنوان التجريبي» بدعوتكم لحضور العرض الأول",
      en: "The team of The Sample Title invites you to the premiere",
    },
    place: { ar: "السينما التجريبية، الرياض", en: "Sample cinema, Riyadh" },
    date: today,
    time: "19:30",
    mapUrl: "https://maps.example.com/?q=24.7136,46.6753",
    showCalendar: true,
    position: "middle",
    nameSize: 100,
    nameOffset: 0,
  },
});

process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    today,
    later,
    sessions: Object.fromEntries(Object.keys(accounts).map((k) => [k, c[k].jar()])),
    events: { E1, E2 },
    sessionIds: { S1, S2 },
    halls: { H1, H2, H3 },
    zones: Z,
    types: { VIP, MEDIA, FAMILY, GUESTS },
    guests: {
      gap: { id: gapGuest.id, name: gapGuest.name },
      delegation: { id: byName("رئيس الوفد التجريبي").id, name: "رئيس الوفد التجريبي" },
      family: { id: byName("عائلة الضيف التجريبي").id, name: "عائلة الضيف التجريبي" },
      long: { id: byName(LONG).id, name: LONG, personId: byName(LONG).personId },
      vipPlaced: {
        id: inS1(VIP)[0].id,
        name: inS1(VIP)[0].name,
        personId: inS1(VIP)[0].personId,
        last4: phones[G.indexOf(inS1(VIP)[0])].slice(-4),
      },
    },
    counts: { guests: G.length, confirmedS1: G.filter((g) => g.status === "confirmed" && g.sessionId === S1).length },
    phones,
  }),
);
