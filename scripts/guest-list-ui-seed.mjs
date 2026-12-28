import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const FOR_ALLOTMENT = process.argv[3] === "allotment";
const TAG = FOR_ALLOTMENT ? "allotment" : "guestlist";
const RUN = runId();
const ORG = `org_${TAG}_${RUN}`;
const sql = localSql(BASE);

const NAMES = FOR_ALLOTMENT
  ? { admin: "هند المسؤولة", manager: "سالم المدير", coordinator: "ريم المنسقة", client: "العميل التجريبي" }
  : { admin: "هند المسؤولة", manager: "سالم المدير", coordinator: "منسق تجريبي" };
const clients = {};
const creds = {};
for (const role of Object.keys(NAMES)) {
  clients[role] = new Client(BASE);
  creds[role] = await signUp(clients[role], `${TAG}-${RUN}-${role}@check.example`, NAMES[role]);
}
await makeOrganisation(sql, {
  id: ORG,
  name: "جهة تجريبية",
  slug: `${TAG}-${RUN}`,
  members: Object.keys(NAMES).map((role) => ({ email: creds[role].email, role, memberId: `mem_${TAG}_${RUN}_${role}` })),
});
await sql(
  `INSERT INTO branding (org_id, name_ar, name_en, primary_color, secondary_color, updated_at, assistant_enabled, import_ai_enabled) VALUES ('${ORG}', 'جهة تجريبية', 'Demo Organisation', '#1F4E79', '#C9A227', ${Date.now()}, 0, 0);`,
);
const { admin, coordinator } = clients;
await enrolAuthenticator(admin, creds.admin.password);
for (const role of Object.keys(NAMES).filter((r) => r !== "admin")) {
  const me = await clients[role].ok("GET", "/api/me");
  if (me.role !== role) throw new Error(`${role} role: ${me.role}`);
}

const api = (client, method, path, body) => client.ok(method, `/api${path}`, body);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", dateStyle: "short" }).format(new Date());
const newEvent = async (nameAr, nameEn, extra = {}) =>
  (await api(admin, "POST", "/events", { nameAr, nameEn, startsOn: today, venue: "قاعة تجريبية", ...extra })).id;
const addGuest = async (eventId, g) => (await api(admin, "POST", `/events/${eventId}/guests`, g)).guest;
const answerTokens = async (eventId, guestIds) => {
  const { links } = await api(admin, "POST", `/events/${eventId}/card/links`, { guestIds });
  return (guestId) => new URL(links[guestId]).pathname.split("/").filter(Boolean).pop();
};
const typeNamed = (event, name) => event.types.find((x) => x.name === name);
const brief = (guests) => Object.fromEntries(Object.entries(guests).map(([k, x]) => [k, { id: x.id, name: x.name }]));

async function guestListEvent(i) {
  const id = await newEvent(`حفل الفحص ${i + 1}`, `Check event ${i + 1}`, {
    sessions: ["الحفل الصباحي", "الحفل المسائي"],
    categories: [{ name: "الإعلام" }, { name: "الرعاة" }],
  });
  await sql(`UPDATE event SET answer_sessions = 1 WHERE id = '${id}';`);
  const { event } = await api(admin, "GET", `/events/${id}`);
  const media = typeNamed(event, "الإعلام");
  const sponsors = typeNamed(event, "الرعاة");
  const phone = `05250${i + 1}2345`;
  const SEATS_FOR_ANSWERING_TWO = 3;
  const g = {
    team: await addGuest(id, { name: "ضيف حالة الفريق", typeId: media.id }),
    link: await addGuest(id, { name: "ضيف رد الرابط", typeId: media.id, seats: SEATS_FOR_ANSWERING_TWO }),
    noted: await addGuest(id, { name: "ضيف الرد ثم الملاحظة", typeId: media.id, seats: SEATS_FOR_ANSWERING_TWO }),
    race: await addGuest(id, { name: "ضيف تعارض الحالة", typeId: media.id }),
    cat: await addGuest(id, { name: "ضيف الفئة", typeId: media.id, stars: 5 }),
    phone: await addGuest(id, { name: "ضيف الجوال", typeId: media.id, phone }),
    fail: await addGuest(id, { name: "ضيف انقطاع الاتصال", typeId: media.id }),
  };
  await api(coordinator, "PATCH", `/guests/${g.team.id}`, { version: g.team.version, changes: { status: "confirmed" } });
  const tokenOf = await answerTokens(id, [g.link.id, g.noted.id]);
  const notes = await newEvent(`حفل الملاحظات ${i + 1}`, `Notes event ${i + 1}`);
  const note = await addGuest(notes, { name: "ضيف الملاحظة", notes: "ملاحظة محفوظة للفحص" });
  return {
    event: id,
    sessions: Object.fromEntries(event.sessions.map((x) => [x.name, x.id])),
    types: {
      media: { id: media.id, ar: media.name, en: media.nameEn || media.name },
      sponsors: { id: sponsors.id, ar: sponsors.name, en: sponsors.nameEn || sponsors.name },
    },
    guests: brief(g),
    phone,
    token: tokenOf(g.link.id),
    notedToken: tokenOf(g.noted.id),
    notesEvent: notes,
    noteGuest: { id: note.id, name: note.name, notes: "ملاحظة محفوظة للفحص" },
  };
}

const guestSide = new Client(BASE);
const answer = (token, seats) => api(guestSide, "POST", `/answer/${token}`, { answer: "attend", seats });
async function allotmentEvent(i) {
  const id = await newEvent(`حفل المقاعد المخصصة ${i + 1}`, `Allotment event ${i + 1}`, {
    categories: [{ name: "إعلام تجريبي", nameEn: "Test media" }, { name: "الرعاة" }],
  });
  const { event } = await api(admin, "GET", `/events/${id}`);
  const media = typeNamed(event, "إعلام تجريبي");
  const sponsors = typeNamed(event, "الرعاة");
  const g = {
    confirm: await addGuest(id, { name: "ضيف أكده المنسق", typeId: sponsors.id }),
    decline: await addGuest(id, { name: "ضيف اعتذر عنه المنسق", typeId: sponsors.id }),
    self: await addGuest(id, { name: "ضيف أجاب بنفسه", typeId: sponsors.id, seats: 2 }),
    above: await addGuest(id, { name: "ضيف فوق المخصص", typeId: sponsors.id, seats: 5 }),
    within: await addGuest(id, { name: "ضيف ضمن المخصص", typeId: sponsors.id, seats: 3 }),
    media: await addGuest(id, { name: "ضيف فئة التصدير", typeId: media.id }),
  };
  const tokenOf = await answerTokens(id, [g.self.id, g.above.id, g.within.id]);
  await answer(tokenOf(g.self.id), 2);
  await answer(tokenOf(g.above.id), 5);
  const SEATS_MIGRATION_0020_LEFT = 3;
  await sql(`UPDATE answer_token SET seats_max = ${SEATS_MIGRATION_0020_LEFT} WHERE guest_id = '${g.above.id}';`);
  await answer(tokenOf(g.within.id), 2);
  const config = await api(admin, "GET", `/events/${id}/config`);
  const catOf = (typeId) => config.categories.find((x) => x.typeId === typeId).categoryId;
  await api(admin, "PUT", `/events/${id}/categories`, { ids: [catOf(sponsors.id)] });
  await api(admin, "PUT", `/events/${id}/categories`, { ids: [catOf(sponsors.id), catOf(media.id)] });
  return { event: id, guests: brief(g) };
}

const variants = {};
for (const [i, key] of ["chromium-ar", "chromium-en", "webkit-ar", "webkit-en"].entries())
  variants[key] = await (FOR_ALLOTMENT ? allotmentEvent : guestListEvent)(i);

async function longAndSampleEvents() {
  const LIST_PAGE = 150;
  const long = await newEvent("قائمة طويلة للفحص", "Long list check");
  for (let n = 1; n <= LIST_PAGE + 10; n++) await addGuest(long, { name: `ضيف القائمة ${n}` });
  const sample = await newEvent("فعالية تجريبية للعرض", "Sample event");
  await sql(`UPDATE event SET is_sample = 1 WHERE id = '${sample}';`);
  await addGuest(sample, { name: "ضيف العينة" });
  return { long, sample };
}
const guestListOnly = FOR_ALLOTMENT ? {} : { today, ...(await longAndSampleEvents()) };
const sessions = Object.fromEntries(Object.entries(clients).map(([k, c]) => [k, c.jar()]));
const addresses = FOR_ALLOTMENT
  ? { ips: Object.fromEntries(Object.entries(clients).map(([k, c]) => [k, c.ip])) }
  : { managerIp: clients.manager.ip };
process.stdout.write(JSON.stringify({ base: BASE, run: RUN, names: NAMES, sessions, ...addresses, variants, ...guestListOnly }));
