import { createHash, randomBytes } from "node:crypto";
import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const RUN = runId();
const ORG = `org_closed_${RUN}`;
const sql = localSql(BASE);

const admin = new Client(BASE);
const { email, password } = await signUp(admin, `closed-${RUN}-admin@check.example`, "هند المسؤولة");
await makeOrganisation(sql, {
  id: ORG,
  name: "جهة تجريبية",
  slug: `closed-${RUN}`,
  members: [{ email, role: "admin", memberId: `mem_closed_${RUN}` }],
});
await sql(
  `INSERT INTO branding (org_id, name_ar, name_en, primary_color, secondary_color, updated_at) VALUES ('${ORG}', 'جهة تجريبية', 'Demo Organisation', '#1F4E79', '#C9A227', ${Date.now()});`,
);
await enrolAuthenticator(admin, password);
const api = (method, path, body) => admin.ok(method, `/api${path}`, body);

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", dateStyle: "short" }).format(new Date());
const { id: CE } = await api("POST", "/events", {
  nameAr: "اختبار البطاقات",
  nameEn: "Cards test",
  startsOn: today,
  sessions: ["الأولى", "الثانية"],
});
const {
  event: {
    sessions: [s1, s2],
  },
} = await api("GET", `/events/${CE}`);
const hall = async (name, nameEn, seats) => (await api("POST", `/events/${CE}/halls`, { name, nameEn, seats })).hall.id;
const zone = async (hallId, name, nameEn, prefix, from) =>
  (await api("POST", `/events/${CE}/halls/${hallId}/zones`, { name, nameEn, seats: 5, numbering: { prefix, from, to: from + 4 } })).zone.id;
const h1 = await hall("القاعة الكبرى", "Main hall", 10);
const h2 = await hall("القاعة الصغرى", "Small hall", 5);
const zP = await zone(h1, "الصف الأمامي", "Front row", "P", 11);
const zQ = await zone(h1, "الصف الخلفي", "Back row", "Q", 21);
const zR = await zone(h2, "المنصة", "Stage", "R", 31);
const guest = async (name, sessionId, stars) =>
  (await api("POST", `/events/${CE}/guests`, { name, status: "confirmed", sessionId, stars })).guest.id;
const g = {
  t1: await guest("TEST-01", s1.id, 4),
  t2: await guest("TEST-02", s1.id, 3),
  t3: await guest("TEST-03", s2.id, 2),
  t4: await guest("TEST-04", s1.id, 1),
};
for (const [sessionId, zoneId, guestId] of [
  [s1.id, zP, g.t1],
  [s2.id, zQ, g.t1],
  [s1.id, zR, g.t2],
  [s2.id, zP, g.t3],
  [s1.id, zR, g.t4],
  [s2.id, zQ, g.t4],
]) {
  await api("POST", `/events/${CE}/seating/place`, { sessionId, zoneId, items: [{ guestId, version: 0 }] });
}
for (const [sessionId, want] of [
  [s1.id, 3],
  [s2.id, 3],
]) {
  const board = await api("GET", `/events/${CE}/seating?sessionId=${sessionId}`);
  if (board.places.length !== want) throw new Error(`placements incomplete in ${sessionId}: ${board.places.length}`);
}
await api("PUT", `/events/${CE}/card`, { version: 0, font: "messiri", layout: { showPlace: true } });

const category = await api("POST", "/library/categories", { name: "فئة تجريبية", nameEn: "Test category" });
const detail = await api("POST", "/library/details", { labelAr: "تفصيل تجريبي", labelEn: "Test detail", kind: "text" });
async function result(eventId, suffix, state) {
  const { guest } = await api("POST", `/events/${eventId}/guests`, {
    name: `TEST-${suffix}`,
    email: `guest-${RUN}-${suffix}@check.example`,
  });
  await sql(`INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, state, created_at)
    VALUES ('closed_${RUN}_${suffix}', '${ORG}', '${eventId}', '${guest.id}', 'out', 'whatsapp', 'invitation', 'fake', '${state}', ${Date.now()});`);
}
await result(CE, "open-waiting", "delivered");
await result(CE, "open-failed", "failed");

const RULES = {
  invite: { on: true, channel: "email" },
  remind: { on: true, steps: [{ kind: "days_before", days: 2 }] },
  fallback: { on: false, hours: 6 },
  details: { on: false, hours: 24, mapUrl: null },
  template: null,
  detailsTemplate: null,
  eventLimit: null,
};
const readOnly = [];
for (const [i, action] of ["close", "archive", "archive", "close"].entries()) {
  const { id: E } = await api("POST", "/events", {
    nameAr: `فعالية للقراءة ${i + 1}`,
    nameEn: `Read-only event ${i + 1}`,
    startsOn: today,
    sessions: ["الاستقبال", "الحفل"],
  });
  const {
    event: {
      sessions: [session],
    },
  } = await api("GET", `/events/${E}`);
  const { hall: venue } = await api("POST", `/events/${E}/halls`, { name: "قاعة تجريبية", nameEn: "Test hall", seats: 10 });
  const { zone: section } = await api("POST", `/events/${E}/halls/${venue.id}/zones`, {
    name: "منطقة تجريبية",
    nameEn: "Test zone",
    seats: 10,
  });
  const { guest: seated, person: seatedPerson } = await api("POST", `/events/${E}/guests`, {
    name: `TEST-SEATED-${i}`,
    status: "confirmed",
    sessionId: session.id,
  });
  await api("POST", `/events/${E}/seating/place`, {
    sessionId: session.id,
    zoneId: section.id,
    items: [{ guestId: seated.id, version: 0 }],
  });
  await api("PUT", `/events/${E}/categories`, { ids: [category.category.id] });
  await api("PUT", `/events/${E}/details`, { ids: [detail.detail.id] });
  await result(E, `${i}-failed`, "failed");
  const name = `TEST-${String(i + 5).padStart(2, "0")}`;
  const guestId = (await api("POST", `/events/${E}/guests`, { honorific: "الأستاذ", name, email: `guest-${RUN}-${i}@check.example` })).guest
    .id;
  await api("PUT", `/events/${E}/auto`, { consent: true, config: RULES, base: null });
  const token = `closed_${randomBytes(16).toString("hex")}`;
  const sendId = `closed_send_${RUN}_${i}`;
  const t = Date.now();
  await sql(`
    UPDATE guest SET needs_call_at = ${t} WHERE id = '${guestId}';
    INSERT INTO send_batch (id, org_id, event_id, channel, kind, state, run_at, guest_ids, created_by, created_at)
      VALUES ('${sendId}', '${ORG}', '${E}', 'email', 'reminder', 'scheduled', ${t + 3_600_000}, '["${guestId}"]', 'هند المسؤولة', ${t});
    INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, state, created_at, sent_at, delivered_at)
      VALUES ('closed_msg_${RUN}_${i}', '${ORG}', '${E}', '${guestId}', 'out', 'email', 'invitation', 'fake', 'delivered', ${t - 60_000}, ${t - 60_000}, ${t - 50_000});
    INSERT INTO answer_token (id, org_id, event_id, guest_id, message_id, token_hash, created_at)
      VALUES ('closed_tok_${RUN}_${i}', '${ORG}', '${E}', '${guestId}', 'closed_msg_${RUN}_${i}', '${createHash("sha256").update(token).digest("hex")}', ${t - 60_000});
  `);
  const done = await api("POST", `/events/${E}/status`, { action });
  readOnly.push({ id: E, status: done.status, guestId, guestName: name, personId: seatedPerson.id, token, sendId });
}

process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    sessions: { admin: admin.jar() },
    cards: { id: CE, sessions: [s1.id, s2.id], halls: { main: h1, small: h2 }, guests: g },
    readOnly,
  }),
);
