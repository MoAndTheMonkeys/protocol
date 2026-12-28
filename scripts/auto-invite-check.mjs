import { Client, enrolAuthenticator, firstValue, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const BASE = localBase(process.argv[2]);
const RUN = Date.now().toString(36);
const proof = proofs();
const maskNumbers = (s) => String(s).replace(/\d{7,}/g, (m) => `${"x".repeat(m.length - 4)}${m.slice(-4)}`);
const check = (ok, what, detail = "") => proof.check(ok, what, ok ? "" : maskNumbers(detail));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const brief = (r) => `${r.status} ${typeof r.data === "object" ? JSON.stringify(r.data).slice(0, 220) : String(r.data).slice(0, 120)}`;
const sql = localSql(BASE);
const one = (command) => firstValue(sql, command);
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

const applied = (await sql("SELECT name FROM d1_migrations"))[0].flat();
if (!applied.some((n) => String(n).includes("auto_invite"))) {
  console.error(`the Worker at ${BASE} does not have the auto_invite migration: ${applied.join(", ")}`);
  process.exit(2);
}

const H = 3600_000;
const RIYADH_OFFSET = 3 * H;
const riyadhDay = (t) => new Date(t + RIYADH_OFFSET).toISOString().slice(0, 10);
const at = (day, hm) => {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = hm.split(":").map(Number);
  return Date.UTC(y, m - 1, d, hh, mm) - RIYADH_OFFSET;
};
const addDays = (day, n) => riyadhDay(at(day, "12:00") + n * 24 * H);
const TOMORROW = addDays(riyadhDay(Date.now()), 1);
const F = (days, hm) => at(addDays(TOMORROW, days), hm);
const EVENT_DAY = addDays(TOMORROW, 8);
const EVENT_START = at(EVENT_DAY, "19:00");

const emailOf = (key) => `auto-${RUN}-${key}@check.example`.toLowerCase();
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
  const { email, password } = await signUp(c, emailOf(key), `فحص ${key}`);
  people[key] = { c, email, password };
}
const ORG_A = `org_auto_${RUN}_a`;
const ORG_B = `org_auto_${RUN}_b`;
const membersOf = (org) =>
  KEYS.filter(([, o]) => o === org).map(([k, , role]) => ({ email: people[k].email, role, memberId: `mem_auto_${RUN}_${k}` }));
await makeOrganisation(sql, { id: ORG_A, name: "جهة فحص الإرسال التلقائي أ", slug: `auto-${RUN}-a`, members: membersOf("A") });
await makeOrganisation(sql, { id: ORG_B, name: "جهة فحص الإرسال التلقائي ب", slug: `auto-${RUN}-b`, members: membersOf("B") });
for (const key of ["adminA", "adminB"]) await enrolAuthenticator(people[key].c, people[key].password);
const C = Object.fromEntries(Object.entries(people).map(([k, v]) => [k, v.c]));
const { adminA, manager, managerN, coord, client, adminB } = C;
const anon = new Client(BASE);

for (const [c, label] of [
  [adminA, "A"],
  [adminB, "B"],
]) {
  const e = await c.call("PUT", "/api/channels/email", { provider: "fake", senderName: "فحص" });
  check(e.status === 200, `org ${label}: the fake email sender is connected`, brief(e));
}
const wa = await adminA.call("PUT", "/api/channels/whatsapp", { provider: "fake", displayNumber: "0520990000" });
check(wa.status === 200 && wa.data?.webhook === "set", "org A: the fake WhatsApp sender is connected (org B has no WhatsApp)", brief(wa));
const hookUrl = JSON.parse(
  (
    await sql(`SELECT payload FROM fake_outbox WHERE org_id = '${ORG_A}' AND payload LIKE '%setWebhook%' ORDER BY at DESC LIMIT 1`)
  )[0][0][0],
).setWebhook;
const hookPath = hookUrl.replace(BASE, "");

async function newEvent(c, nameAr, startsOn = EVENT_DAY) {
  const r = await c.call("POST", "/api/events", {
    nameAr,
    startsOn,
    venue: "قاعة الفحص",
    sessions: ["الاستقبال"],
    categories: [{ name: "كبار الشخصيات" }],
  });
  if (r.status !== 201) throw new Error(`create ${nameAr}: ${r.status} ${JSON.stringify(r.data)}`);
  await sql(`UPDATE event_session SET starts_at = '19:00' WHERE event_id = '${r.data.id}'`);
  return r.data.id;
}
let phoneN = 100;
const phone = (end) => (end ? `052099${end}` : `0520998${String(phoneN++).padStart(3, "0")}`);
async function addGuest(c, eventId, key, { ph = true, mail = false, end = null } = {}) {
  const body = { name: `ضيف ${key} ${RUN}`, ...(ph ? { phone: phone(end) } : {}), ...(mail ? { email: emailOf(key) } : {}) };
  const r = await c.call("POST", `/api/events/${eventId}/guests`, body);
  if (r.status !== 201) throw new Error(`add guest ${key}: ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
  return r.data.guest.id;
}

const E1 = await newEvent(adminA, "فحص التلقائي: الحفل");
const E2 = await newEvent(adminA, "فحص التلقائي: فعالية المدير المحدود");
const E3 = await newEvent(adminA, "فحص التلقائي: حد الفعالية");
const E4 = await newEvent(adminA, "فحص التلقائي: بلا قالب");
const EC = await newEvent(adminA, "فحص التلقائي: ستغلق");
const ED = await newEvent(adminA, "فحص التلقائي: ستحذف");
const EB = await newEvent(adminB, "فحص التلقائي: جهة أخرى");
const nar = await adminA.call("PUT", `/api/members/mem_auto_${RUN}_managerN/events`, { events: [E2] });
check(nar.status === 200, "managerN is narrowed to one event", brief(nar));

const card = (c, eventId, when) => c.call("GET", `/api/events/${eventId}/auto`, undefined, when ? { "x-auto-now": String(when) } : {});
const TPL = { name: "protocol_invitation_test", language: "ar" };
const CFG = (p = {}) => ({
  invite: { on: false, channel: "whatsapp" },
  remind: { on: false, steps: [] },
  fallback: { on: false, hours: 6 },
  details: { on: false, hours: 24, mapUrl: null },
  template: TPL,
  detailsTemplate: null,
  eventLimit: null,
  ...p,
});
const baseOf = async (c, eventId) => (await card(c, eventId)).data?.updatedAt ?? null;
const put = async (c, eventId, config, extra = {}) =>
  c.call("PUT", `/api/events/${eventId}/auto`, { config, base: await baseOf(c, eventId), ...extra });
const ruleRun = async (eventId) => Number(await one(`SELECT last_run_at FROM auto_rule WHERE event_id = '${eventId}'`));
const SCHEDULED_WITH_ITS_TIME = "/cdn-cgi/local/scheduled";
const triggerCron = (time) => fetch(`${BASE}${SCHEDULED_WITH_ITS_TIME}?cron=${encodeURIComponent("*/5 * * * *")}&time=${time}`);
async function cron(time, waitFor = [E1]) {
  const r = await triggerCron(time);
  if (r.status !== 200) throw new Error(`scheduled: ${r.status}`);
  for (let i = 0; i < 60; i++) {
    const runs = await Promise.all(waitFor.map(ruleRun));
    if (runs.every((x) => x === time)) break;
    await sleep(250);
  }
  for (let i = 0; i < 80; i++) {
    const busy = Number(
      await one(`SELECT count(*) FROM message WHERE org_id IN ('${ORG_A}', '${ORG_B}') AND state IN ('queued', 'sending')`),
    );
    if (!busy) return;
    await sleep(250);
  }
  console.log("note: the queue did not drain within 20 s");
}
const autoMsgs = async (guestId, rule) =>
  (
    await sql(
      `SELECT channel, kind, state, auto_step, error_code, template IS NOT NULL FROM message WHERE guest_id = '${guestId}' AND auto_rule = '${rule}' ORDER BY created_at`,
    )
  )[0];
const countAuto = async (where) => Number(await one(`SELECT count(*) FROM message WHERE auto_rule IS NOT NULL AND ${where}`));
const needsCall = async (guestId) => (await one(`SELECT needs_call_at FROM guest WHERE id = '${guestId}'`)) !== null;
const outboxFor = async (orgId) =>
  (await sql(`SELECT payload FROM fake_outbox WHERE org_id = '${orgId}' ORDER BY at`))[0].map((r) => JSON.parse(r[0]));
const wa966 = (local) => `966${local.slice(1)}`;
const guestPhone = async (id) => wa966(await one(`SELECT phone FROM guest WHERE id = '${id}'`));
const hook = (payload) =>
  anon.call("POST", hookPath, {
    object: "whatsapp_business_account",
    entry: [{ id: "x", changes: [{ field: "messages", value: { messaging_product: "whatsapp", ...payload } }] }],
  });

check((await anon.call("GET", `/api/events/${E1}/auto`)).status === 401, "signed out: the card needs a sign-in");
check((await card(client, E1)).status === 403, "client: no card (403)");
const coordCard = await card(coord, E1);
check(
  coordCard.status === 200 && coordCard.data.canEdit === false && coordCard.data.canEditOrg === false,
  "coordinator: reads the card, cannot edit it",
  brief(coordCard),
);
check(
  (await put(coord, E1, CFG({ invite: { on: true, channel: "whatsapp" } }), { consent: true })).status === 403,
  "coordinator: may not turn a rule on (403)",
);
check((await card(adminB, E1)).status === 404, "another organisation's admin: the event is not found (404)");
check((await card(managerN, E1)).status === 404, "a manager narrowed to another event: not found (404)");
check((await put(managerN, E1, CFG(), {})).status === 404, "a manager narrowed to another event: may not change it (404)");
check(
  (await manager.call("PUT", "/api/auto/settings", { paused: true })).status === 403,
  "manager: may not change the organisation's guards (403)",
);
check(
  (await coord.call("PUT", "/api/auto/settings", { paused: true })).status === 403,
  "coordinator: may not change the organisation's guards (403)",
);
const mCard = await card(manager, E1);
check(
  mCard.status === 200 && mCard.data.canEdit === true && mCard.data.whatsapp === true && mCard.data.preview === null,
  "manager: the card reads off, with WhatsApp connected",
  brief(mCard),
);

const gPre = await addGuest(adminA, E1, "pre");
const on1 = CFG({
  invite: { on: true, channel: "whatsapp" },
  fallback: { on: true, hours: 6 },
  remind: {
    on: true,
    steps: [
      { kind: "hours_after", hours: 24 },
      { kind: "days_before", days: 2 },
    ],
  },
  details: { on: true, hours: 24, mapUrl: "https://maps.example/hall" },
  detailsTemplate: TPL,
});
check((await put(manager, E1, on1)).data?.error === "consent_required", "turning a rule on without the consent tick is refused");
check(
  (await put(manager, E1, { ...on1, template: { name: "protocol_pending_test", language: "ar" } }, { consent: true })).data?.error ===
    "template_not_approved",
  "a pending template is refused",
);
check(
  (await put(manager, E1, { ...on1, template: { name: "nope", language: "ar" } }, { consent: true })).data?.error === "template_not_found",
  "an unknown template is refused",
);
check(
  (await put(manager, E1, { ...on1, details: { on: true, hours: 24, mapUrl: "http://maps.example/x" } }, { consent: true })).data?.error ===
    "map_url_invalid",
  "a map link that is not https is refused",
);
check(
  (
    await put(
      manager,
      E1,
      { ...on1, remind: { on: true, steps: [1, 2, 3, 4].map((d) => ({ kind: "days_before", days: d })) } },
      { consent: true },
    )
  ).data?.error === "steps_too_many",
  "four reminder steps are refused",
);
const consentsBefore = Number(await one(`SELECT count(*) FROM consent WHERE event_id = '${E1}'`));
const turnOn = await put(manager, E1, on1, { consent: true });
check(
  turnOn.status === 200 && turnOn.data.config.invite.on && turnOn.data.consent?.userName,
  "manager: the rules go on with the consent tick",
  brief(turnOn),
);
const consentRow = (await sql(`SELECT wording, user_name FROM consent WHERE event_id = '${E1}' ORDER BY at DESC LIMIT 1`))[0][0];
check(
  Number(await one(`SELECT count(*) FROM consent WHERE event_id = '${E1}'`)) === consentsBefore + 1 &&
    String(consentRow?.[0]).startsWith("أؤكد أن"),
  "the consent is recorded once, with the same wording as a send by hand",
);
const again = await put(manager, E1, on1);
check(
  again.status === 200 && Number(await one(`SELECT count(*) FROM consent WHERE event_id = '${E1}'`)) === consentsBefore + 1,
  "saving again needs no new consent",
  brief(again),
);
check(
  JSON.parse(await one(`SELECT config FROM auto_rule WHERE event_id = '${E1}'`)).template?.status === "APPROVED",
  "the stored template is the provider's approved one",
);

const FAKE_FAILS_FOR_GOOD = "0599";
const gA = await addGuest(manager, E1, "A", { mail: true });
const gB = await addGuest(manager, E1, "B", { ph: false, mail: true });
const gC = await addGuest(manager, E1, "C", { ph: false });
const gD = await addGuest(manager, E1, "D", { end: FAKE_FAILS_FOR_GOOD, mail: true });
const gE = await addGuest(manager, E1, "E", { ph: false });
const gF = await addGuest(manager, E1, "F");
const gG = await addGuest(manager, E1, "G");
const gH = await addGuest(manager, E1, "H");
await sql(`UPDATE guest SET phone = '052093${FAKE_FAILS_FOR_GOOD}' WHERE id = '${gE}'`);
await sql(
  `INSERT INTO do_not_message (id, org_id, key_kind, key, source, created_at) VALUES ('dnm_${RUN}', '${ORG_A}', 'phone', '${await guestPhone(gF)}', 'team', ${Date.now()})`,
);
const imp = await manager.call("POST", `/api/events/${E1}/import`, {
  fileName: "auto-check.xlsx",
  rows: [{ name: `ضيف مستورد ${RUN}`, phone: phone() }],
});
check(imp.status === 200 || imp.status === 201, "a guest imported after the rule is on is added", brief(imp));
const gImp = await one(`SELECT id FROM guest WHERE event_id = '${E1}' AND name = ${q(`ضيف مستورد ${RUN}`)}`);

const onB = await adminB.call("PUT", "/api/auto/settings", { quietStart: "22:00", quietEnd: "08:00", dailyLimit: 2, paused: false });
check(onB.status === 200 && onB.data.settings.dailyLimit === 2, "org B's admin sets a daily limit of 2", brief(onB));
const bGuests = [];
for (let i = 0; i < 4; i++) bGuests.push(await addGuest(adminB, EB, `B${i}`, { ph: false, mail: true }));
const bPhoneOnly = await addGuest(adminB, EB, "Bphone");
const putB = await put(adminB, EB, CFG({ invite: { on: true, channel: "whatsapp" }, template: null }), {
  consent: true,
  inviteExisting: true,
});
check(
  putB.status === 200 && putB.data.inviteSince === 0 && putB.data.whatsapp === false,
  "org B: invite on with everyone not yet invited, no WhatsApp",
  brief(putB),
);
const e3 = await put(adminA, E3, CFG({ invite: { on: true, channel: "email" }, eventLimit: 1 }), { consent: true });
check(e3.status === 200 && e3.data.config.eventLimit === 1, "an event's own daily limit is saved", brief(e3));
const e3g = [];
for (let i = 0; i < 3; i++) e3g.push(await addGuest(adminA, E3, `L${i}`, { ph: false, mail: true }));
const e4 = await put(adminA, E4, CFG({ invite: { on: true, channel: "whatsapp" }, template: null }), { consent: true });
check(e4.status === 200 && e4.data.config.template === null, "an event with no template is saved", brief(e4));
const p1 = await addGuest(adminA, E4, "P1");
const p2 = await addGuest(adminA, E4, "P2", { mail: true });
const p3 = await addGuest(adminA, E4, "P3");
await hook({
  messages: [
    {
      from: await guestPhone(p3),
      id: `wamid.in.p3.${RUN}`,
      timestamp: String(Math.floor((F(0, "10:00") - H) / 1000)),
      type: "text",
      text: { body: "مرحبا" },
    },
  ],
});
const ec = await put(adminA, EC, CFG({ invite: { on: true, channel: "whatsapp" } }), { consent: true });
const ecGuest = await addGuest(adminA, EC, "closed");
const closeEc = await adminA.call("POST", `/api/events/${EC}/status`, { action: "close" });
check(ec.status === 200 && closeEc.status === 200, "a rule on an event that is then closed", brief(closeEc));
check((await put(adminA, EC, CFG())).status === 409, "a closed event's rules cannot be changed (409)");
await put(adminA, ED, CFG({ invite: { on: true, channel: "whatsapp" } }), { consent: true });
await addGuest(adminA, ED, "deleted");
const delEd = await adminA.call("DELETE", `/api/events/${ED}`);
check(delEd.status === 200, "a rule on an event that is then deleted", brief(delEd));

const pre = await card(manager, E1, F(0, "10:00"));
const nextInvite = pre.data?.preview?.next?.find((n) => n.rule === "invite");
check(
  nextInvite?.count === 7 && pre.data.preview.calls === 1,
  "the card's preview: invitations for the new guests in the next batch",
  JSON.stringify(pre.data?.preview),
);
check(
  pre.data?.preview?.held?.some((h) => h.reason === "do_not_message" && h.count === 1),
  "the card's preview: the stopped guest is held back, with the reason",
  JSON.stringify(pre.data?.preview?.held),
);

const FIRST_RUN = F(0, "10:00");
await cron(FIRST_RUN, [E1, E3, E4, EB]);
check((await ruleRun(E1)) === FIRST_RUN, "the run took the clock from the scheduled trigger", String(await ruleRun(E1)));
const inv = async (g) => (await autoMsgs(g, "invite"))[0];
check(
  (await inv(gA))?.[0] === "whatsapp" && (await inv(gA))?.[2] === "sent" && (await inv(gA))?.[5] === 1,
  "by hand, WhatsApp with the approved template",
  JSON.stringify(await inv(gA)),
);
check((await inv(gB))?.[0] === "email" && (await inv(gB))?.[2] === "sent", "no number: by email", JSON.stringify(await inv(gB)));
check((await inv(gImp))?.[0] === "whatsapp", "imported guest: invited too", JSON.stringify(await inv(gImp)));
check(!(await inv(gC)) && (await needsCall(gC)), "no number and no address: no message, «يحتاج اتصالا»");
check(
  Number(await one(`SELECT count(*) FROM activity WHERE guest_id = '${gC}' AND action = 'needs_call' AND via = 'auto'`)) === 1,
  "the call flag is in the history as automatic",
);
check(!(await inv(gF)), "never to a «do not message» guest");
check(!(await inv(gPre)), "a guest added before the rule went on is not invited");
check((await inv(gD))?.[2] === "failed", "the failing number's WhatsApp failed");
const outA = await outboxFor(ORG_A);
check(
  outA.filter((o) => o.channel === "whatsapp" && o.type === "template").length >= 5,
  "outside the window the fake WhatsApp got template sends",
);
const msgs = await manager.call("GET", `/api/events/${E1}/messages`);
check(
  msgs.data?.messages?.some((m) => m.guestId === gA && m.auto === "invite") &&
    msgs.data?.messages?.every((m) => m.auto === null || m.auto === "invite"),
  "the messages list marks automatic messages with their rule",
  brief(msgs),
);
const bSent = await countAuto(`org_id = '${ORG_B}' AND auto_rule = 'invite'`);
check(bSent === 2, "org B: its daily limit of 2 holds (2 of 4 emails)", String(bSent));
check(await needsCall(bPhoneOnly), "org B: no WhatsApp, a number only: «يحتاج اتصالا»");
const bCard = await card(adminB, EB, FIRST_RUN);
check(
  bCard.data?.preview?.held?.some((h) => h.reason === "org_limit" && h.count === 2) && bCard.data.today.org === 2,
  "org B's card: 2 held by the organisation's limit",
  JSON.stringify(bCard.data?.preview),
);
check(
  Number(await one(`SELECT count(*) FROM message m JOIN guest g ON g.id = m.guest_id WHERE m.org_id <> g.org_id`)) === 0,
  "org A sent nothing to org B's guests, and org B nothing to A's",
);
check((await countAuto(`event_id = '${E3}'`)) === 1, "an event's own limit holds (1 of 3)");
const e3Card = await card(adminA, E3, FIRST_RUN);
check(
  e3Card.data?.preview?.held?.some((h) => h.reason === "event_limit" && h.count === 2),
  "the card says the event's limit held 2",
  JSON.stringify(e3Card.data?.preview),
);
check(!(await inv(p1)), "no template, outside the window, no address: held, not sent");
check((await inv(p2))?.[0] === "email", "no template, outside the window, with an address: by email");
const p3Phone = await guestPhone(p3);
check(
  (await inv(p3))?.[0] === "whatsapp" && (await inv(p3))?.[5] === 0 && outA.some((o) => o.type === "buttons" && o.to === p3Phone),
  "no template, inside the window: free-form WhatsApp with the reply buttons",
);
const e4Card = await card(adminA, E4, FIRST_RUN);
check(
  e4Card.data?.preview?.held?.some((h) => h.reason === "no_template" && h.count === 1),
  "the card says why: no template",
  JSON.stringify(e4Card.data?.preview),
);
check((await countAuto(`event_id = '${EC}'`)) === 0 && !(await needsCall(ecGuest)), "a closed event never sends");
check((await countAuto(`event_id = '${ED}'`)) === 0, "a deleted event never sends");

const gI = await addGuest(manager, E1, "I");
const SECOND_RUN = F(0, "10:05");
await Promise.all([0, 1, 2].map(() => triggerCron(SECOND_RUN)));
await cron(SECOND_RUN, [E1]);
await cron(SECOND_RUN, [E1]);
check(
  (await autoMsgs(gI, "invite")).length === 1,
  "three overlapping runs and two more: one invitation",
  JSON.stringify(await autoMsgs(gI, "invite")),
);
check(
  Number(
    await one(`SELECT max(n) FROM (SELECT count(*) AS n FROM message WHERE event_id = '${E1}' AND auto_rule = 'invite' GROUP BY guest_id)`),
  ) === 1,
  "and still one per guest for everyone",
);

const THIRD_RUN = F(0, "10:10");
await cron(THIRD_RUN, [E1]);
const fbD = await autoMsgs(gD, "fallback");
check(
  fbD.length === 1 && fbD[0][0] === "email" && fbD[0][1] === "invitation" && fbD[0][2] === "sent",
  "a failed WhatsApp goes again by email to a guest with an address",
  JSON.stringify(fbD),
);
check((await autoMsgs(gE, "fallback")).length === 0 && (await needsCall(gE)), "a failed WhatsApp with no address: «يحتاج اتصالا»");
await cron(F(0, "10:15"), [E1]);
check((await autoMsgs(gD, "fallback")).length === 1, "the fallback goes once");

const refG = await one(`SELECT ref FROM message WHERE guest_id = '${gG}' AND auto_rule = 'invite'`);
await hook({
  messages: [
    {
      from: await guestPhone(gG),
      id: `wamid.in.g.${RUN}`,
      timestamp: String(Math.floor(Date.now() / 1000)),
      type: "button",
      button: { payload: `p1:a:${refG}`, text: "سأحضر" },
    },
  ],
});
await hook({
  messages: [
    {
      from: await guestPhone(gH),
      id: `wamid.in.h.${RUN}`,
      timestamp: String(Math.floor(Date.now() / 1000)),
      type: "text",
      text: { body: "إيقاف" },
    },
  ],
});
check((await one(`SELECT status FROM guest WHERE id = '${gG}'`)) === "confirmed", "gG answered by WhatsApp button: confirmed");
for (const g of [gG, gH, gI, gImp]) {
  const pid = await one(`SELECT provider_message_id FROM message WHERE guest_id = '${g}' AND auto_rule = 'invite'`);
  if (pid)
    await hook({ statuses: [{ id: pid, status: "delivered", timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: "x" }] });
}

const gP = await addGuest(manager, E1, "P");
check(
  (await adminA.call("PUT", "/api/auto/settings", { quietStart: "22:00", quietEnd: "08:00", dailyLimit: 2000, paused: true })).status ===
    200,
  "admin: pause all",
);
await cron(F(0, "10:20"), []);
await sleep(1500);
check((await autoMsgs(gP, "invite")).length === 0, "paused for the organisation: the new guest is not invited");
const pausedCard = await card(coord, E1, F(0, "10:20"));
check(
  pausedCard.data?.org?.paused === true && pausedCard.data?.preview?.held?.some((h) => h.reason === "org_paused"),
  "the card says so, to the coordinator too",
  JSON.stringify(pausedCard.data?.preview),
);
await adminA.call("PUT", "/api/auto/settings", { quietStart: "22:00", quietEnd: "08:00", dailyLimit: 2000, paused: false });
check((await put(manager, E1, on1, { paused: true })).data?.paused === true, "manager: pause this event");
await cron(F(0, "10:25"), []);
await sleep(1500);
check((await autoMsgs(gP, "invite")).length === 0, "the event paused: still not invited");
await put(manager, E1, on1, { paused: false });
await cron(F(0, "10:30"), [E1]);
check((await autoMsgs(gP, "invite")).length === 1, "unpaused: invited in the next run");

const gJ = await addGuest(manager, E1, "J", { mail: true });
const NIGHT = F(0, "23:00");
await cron(NIGHT, [E1]);
check((await autoMsgs(gJ, "invite")).length === 0, "at 23:00 Riyadh time nothing goes");
const nightCard = await card(manager, E1, NIGHT);
check(
  nightCard.data?.preview?.held?.some((h) => h.reason === "quiet_hours") && nightCard.data.preview.resumeAt === F(1, "08:00"),
  "the card: held for quiet hours until 08:00",
  JSON.stringify(nightCard.data?.preview),
);
await cron(F(1, "07:55"), [E1]);
check((await autoMsgs(gJ, "invite")).length === 0, "still nothing at 07:55");
await cron(F(1, "08:05"), [E1]);
check((await autoMsgs(gJ, "invite")).length === 1, "at 08:05 the held invitation goes");
const fbA = await autoMsgs(gA, "fallback");
check(fbA.length === 1 && fbA[0][0] === "email", "a WhatsApp not delivered within 6 hours goes by email", JSON.stringify(fbA));
check(
  (await autoMsgs(gI, "fallback")).length === 0 && (await autoMsgs(gImp, "fallback")).length === 0,
  "delivered messages do not fall back",
);

await cron(F(1, "10:30"), [E1]);
const remA = await autoMsgs(gA, "remind");
const remB = await autoMsgs(gB, "remind");
const remI = await autoMsgs(gI, "remind");
check(
  remI.length === 1 && remI[0][1] === "reminder" && remI[0][3] === "h24" && remI[0][0] === "whatsapp" && remI[0][5] === 1,
  "24 hours after the invitation, a reminder to a guest with no answer, by WhatsApp as invited",
  JSON.stringify(remI),
);
check(remB.length === 1 && remB[0][0] === "email" && remB[0][3] === "h24", "by email to a guest invited by email", JSON.stringify(remB));
check(
  remA.length === 1 && remA[0][0] === "email",
  "by email to a guest whose WhatsApp never arrived and who got the email",
  JSON.stringify(remA),
);
check((await autoMsgs(gG, "remind")).length === 0, "no reminder after an answer");
check((await autoMsgs(gH, "remind")).length === 0, "no reminder after a stop");
check((await autoMsgs(gF, "remind")).length === 0, "no reminder to «do not message»");
await cron(F(1, "10:35"), [E1]);
check(
  (await autoMsgs(gA, "remind")).length === 1 && (await autoMsgs(gB, "remind")).length === 1 && (await autoMsgs(gI, "remind")).length === 1,
  "the reminder goes once",
);
const upcoming = (await card(manager, E1, F(1, "10:40"))).data?.preview?.upcoming ?? [];
check(
  upcoming.some((u) => u.rule === "remind" && u.step === "d2" && u.at === at(addDays(EVENT_DAY, -2), "10:00")),
  "the card shows the next step: 2 days before, at 10:00",
  JSON.stringify(upcoming),
);
const mailB = (await outboxFor(ORG_A)).filter((o) => o.channel === "email" && o.to === emailOf("B")).pop();
const tokenB = mailB?.button?.url?.split("/a/")[1];
const ansB = await anon.call("POST", `/api/answer/${tokenB}`, { answer: "attend", seats: 1 });
check(ansB.status === 200, "gB confirms from the email's link", brief(ansB));
await cron(at(addDays(EVENT_DAY, -2), "10:30"), [E1]);
const remA2 = await autoMsgs(gA, "remind");
check(
  remA2.length === 2 && remA2[1][3] === "d2",
  "2 days before the event, the second reminder to the guest still silent",
  JSON.stringify(remA2),
);
check((await autoMsgs(gB, "remind")).length === 1, "none to the guest who answered");

await cron(EVENT_START - 30 * H, [E1]);
check((await autoMsgs(gG, "details")).length === 0, "not yet 24 hours before: no details");
await cron(EVENT_START - 10 * H, [E1]);
const detG = await autoMsgs(gG, "details");
const detB = await autoMsgs(gB, "details");
check(
  detG.length === 1 && detG[0][0] === "whatsapp" && detG[0][1] === "details" && detG[0][5] === 1,
  "confirmed by WhatsApp: the details by WhatsApp, with the template outside the window",
  JSON.stringify(detG),
);
check(
  detB.length === 1 && detB[0][0] === "email" && detB[0][2] === "sent",
  "confirmed from the email's link: the details by email",
  JSON.stringify(detB),
);
const detMail = (await outboxFor(ORG_A)).filter((o) => o.channel === "email" && o.to === emailOf("B")).pop();
check(
  detMail?.lines?.some((l) => l.includes("19:00")) &&
    detMail.lines.some((l) => l.includes("قاعة الفحص")) &&
    detMail.lines.some((l) => l.includes("https://maps.example/hall")) &&
    detMail.lines.some((l) => l.includes("المقاعد")),
  "the email holds the time, place, map link and seats",
  JSON.stringify(detMail?.lines),
);
check((await autoMsgs(gA, "details")).length === 0, "no details to guests who did not confirm");
await cron(EVENT_START - 9 * H, [E1]);
check((await autoMsgs(gG, "details")).length === 1 && (await autoMsgs(gB, "details")).length === 1, "the details go once");

const before = await countAuto(`event_id = '${E1}'`);
const gLate = await addGuest(manager, E1, "late");
await cron(EVENT_START + H, [E1]);
check(
  (await countAuto(`event_id = '${E1}'`)) === before && (await autoMsgs(gLate, "invite")).length === 0,
  "after the event starts: nothing more, not even a new guest's invitation",
);
const startedCard = await card(manager, E1, EVENT_START + H);
check(
  startedCard.data?.preview?.blocked === "event_started",
  "the card says the event has started",
  JSON.stringify(startedCard.data?.preview),
);
await adminA.call("POST", `/api/events/${E1}/status`, { action: "close" });
await cron(EVENT_START + 2 * H, []);
await sleep(1500);
check((await countAuto(`event_id = '${E1}'`)) === before, "a closed event: nothing");
const closedCard = await card(coord, E1, EVENT_START + 2 * H);
check(
  closedCard.data?.open === false && closedCard.data?.preview?.blocked === "event_closed",
  "the card says the event is closed",
  JSON.stringify(closedCard.data?.preview),
);

const logCard = await card(coord, E2);
check(
  (await put(managerN, E2, CFG({ fallback: { on: true, hours: 6 } }), { consent: true })).status === 200,
  "a narrowed manager works on their own event",
);
check(
  closedCard.data?.log?.messages?.length > 0 && closedCard.data.log.calls.some((x) => x.guestId === gC) && logCard.status === 200,
  "coordinator: the log lists automatic messages and call flags",
  JSON.stringify(closedCard.data?.log?.calls),
);
const todayCard = await card(manager, E3, FIRST_RUN);
check(todayCard.data?.today?.byRule?.invite === 1, "today's count per rule on the card", JSON.stringify(todayCard.data?.today));
const logText = JSON.stringify(closedCard.data?.log ?? {});
check(
  !/(^|\D)(9665\d{8}|05\d{8})(\D|$)/.test(logText) && !logText.includes("@check.example"),
  "the log carries no phone number or address",
);

await sql(
  `INSERT INTO platform_whatsapp_org (org_id, enabled, daily_limit, monthly_limit, updated_at) VALUES ('${ORG_B}', 1, 500, 5000, ${Date.now()})`,
);
await adminB.call("PUT", "/api/auto/settings", { quietStart: "22:00", quietEnd: "08:00", dailyLimit: 100, paused: false });
const EP = await newEvent(adminB, "فحص التلقائي: الرقم المشترك", addDays(EVENT_DAY, 10));
const ownTpl = await put(adminB, EP, CFG({ invite: { on: true, channel: "whatsapp" } }), { consent: true });
check(
  ownTpl.status === 400 && ["template_not_found", "template_not_platform"].includes(ownTpl.data?.error),
  "shared number: an organisation's own template name is refused",
  brief(ownTpl),
);
const dayTpl = await put(
  adminB,
  EP,
  CFG({
    invite: { on: true, channel: "whatsapp" },
    template: { name: "protocol_invitation", language: "ar" },
    details: { on: true, hours: 24, mapUrl: null },
    detailsTemplate: { name: "protocol_event_day", language: "ar" },
  }),
  { consent: true },
);
check(
  dayTpl.status === 400 && dayTpl.data?.error === "template_kind_unsupported",
  "shared number: the event day template is not offered for the details",
  brief(dayTpl),
);
const putP = await put(
  adminB,
  EP,
  CFG({ invite: { on: true, channel: "whatsapp" }, template: { name: "protocol_invitation", language: "ar" } }),
  { consent: true },
);
check(
  putP.status === 200 && putP.data.whatsapp === true && putP.data.whatsappSender === "platform",
  "shared number: the rules go on with Protocol's invitation template",
  brief(putP),
);
const gP1 = await addGuest(adminB, EP, "P1");
const gP2 = await addGuest(adminB, EP, "P2", { mail: true });
await cron(F(9, "12:00"), [EP]);
const pInv = async (g) => (await sql(`SELECT channel, state, provider FROM message WHERE guest_id = '${g}' AND auto_rule = 'invite'`))[0];
const pi1 = await pInv(gP1);
check(
  pi1.length === 1 &&
    pi1[0][0] === "whatsapp" &&
    pi1[0][1] === "sent" &&
    pi1[0][2] === "platform:fake" &&
    (await pInv(gP2))[0]?.[2] === "platform:fake",
  "shared number: the invitations go out through it",
  JSON.stringify([pi1, await pInv(gP2)]),
);
check(
  Number(await one(`SELECT count(*) FROM platform_send WHERE org_id = '${ORG_B}' AND kind = 'invitation' AND state = 'sent'`)) === 2,
  "shared number: each counts against org B for re-billing",
);
const sharedOut = (await outboxFor(ORG_B)).filter((o) => o.platform === true && o.type === "template");
check(
  sharedOut.length === 2 && sharedOut.every((o) => o.name === "protocol_invitation"),
  "shared number: Protocol's template with the organisation's name",
  JSON.stringify(sharedOut.map((o) => o.name)),
);
await sql(
  `INSERT INTO platform_alert (id, kind, holds, detail, created_at) VALUES ('pa_auto_${RUN}', 'quality_red', 1, 'auto check', ${Date.now()})`,
);
const gP3 = await addGuest(adminB, EP, "P3");
const gP4 = await addGuest(adminB, EP, "P4", { mail: true });
const heldCard = await card(adminB, EP, F(10, "12:00"));
check(
  heldCard.data?.preview?.held?.some((h) => h.reason === "whatsapp_held" && h.count === 1),
  "on hold: the card says the number only guest waits, and why",
  JSON.stringify(heldCard.data?.preview),
);
await cron(F(10, "12:00"), [EP]);
check(
  (await pInv(gP4))[0]?.[0] === "email" && (await pInv(gP4))[0]?.[1] === "sent",
  "on hold: the guest with an address is invited by email",
  JSON.stringify(await pInv(gP4)),
);
check(
  (await pInv(gP3)).length === 0 && !(await needsCall(gP3)),
  "on hold: the number only guest gets nothing and is not flagged for a call",
);
await sql(`UPDATE platform_alert SET resolved_at = ${Date.now()} WHERE id = 'pa_auto_${RUN}'`);
await cron(F(11, "12:00"), [EP]);
check(
  (await pInv(gP3))[0]?.[2] === "platform:fake" && (await pInv(gP3))[0]?.[1] === "sent",
  "hold released: the waiting guest is invited through the shared number",
  JSON.stringify(await pInv(gP3)),
);

const ES = await newEvent(adminA, "فحص التلقائي: ملف جهة الإرسال", addDays(EVENT_DAY, 30));
const sheetRules = await put(
  adminA,
  ES,
  CFG({ invite: { on: true, channel: "whatsapp" }, remind: { on: true, steps: [{ kind: "hours_after", hours: 24 }] } }),
  { consent: true },
);
check(
  sheetRules.status === 200,
  "outside sender: automatic invitations and a reminder a day after the invitation are on",
  brief(sheetRules),
);
const gS1 = await addGuest(adminA, ES, "S1");
const gS2 = await addGuest(adminA, ES, "S2");
const sheetFor = (ids) => adminA.call("POST", `/api/events/${ES}/sender-export`, { guestIds: ids, links: true, lang: "ar" });
const sheetStep = (sheet, step) => adminA.call("POST", `/api/events/${ES}/sender-exports/${sheet.data?.exportId}/${step}`, {});
const keptSheet = await sheetFor([gS1]);
const droppedSheet = await sheetFor([gS2]);
check(
  keptSheet.status === 201 && droppedSheet.status === 201,
  "outside sender: two sheets are made, neither handed over",
  brief(keptSheet),
);
await cron(F(12, "12:00"), [ES]);
await cron(F(15, "12:00"), [ES]);
check(
  (await countAuto(`event_id = '${ES}'`)) === 0,
  "a sheet never handed to the sender: three days of runs send its guests no reminder and no second invitation",
  String(await countAuto(`event_id = '${ES}'`)),
);
const handedSheet = await sheetStep(keptSheet, "handoff");
check(
  handedSheet.status === 200 && handedSheet.data?.handoff?.state === "handed_off",
  "outside sender: one sheet is confirmed as handed to the sender",
  brief(handedSheet),
);
const cancelledSheet = await sheetStep(droppedSheet, "cancel");
check(
  cancelledSheet.status === 200 && cancelledSheet.data?.handoff?.state === "cancelled",
  "outside sender: the other sheet is cancelled",
  brief(cancelledSheet),
);
await cron(F(16, "12:00"), [ES]);
const remindedS1 = await autoMsgs(gS1, "remind");
check(
  remindedS1.length === 1 && remindedS1[0][1] === "reminder" && (await autoMsgs(gS1, "invite")).length === 0,
  "after the handoff: its guest gets the reminder and no second invitation",
  JSON.stringify(remindedS1),
);
const invitedS2 = await autoMsgs(gS2, "invite");
check(
  invitedS2.length === 1 && (await autoMsgs(gS2, "remind")).length === 0,
  "after the cancel: its guest is invited automatically and gets no reminder from the cancelled sheet",
  JSON.stringify(invitedS2),
);

const EQ = await newEvent(adminA, "فحص التلقائي: موقوف ومجدول", addDays(EVENT_DAY, 20));
const onQ = CFG({ invite: { on: true, channel: "whatsapp" } });
check((await put(manager, EQ, onQ, { consent: true })).status === 200, "a rule on an event that will be paused with messages on the queue");
const gS = await addGuest(manager, EQ, "S");
const SCHEDULED_FOR = Date.now() + 65_000;
const later = await manager.call("POST", `/api/events/${EQ}/invitations`, {
  channel: "whatsapp",
  guestIds: [gS],
  template: TPL,
  runAt: SCHEDULED_FOR,
});
check(later.status === 202 && Boolean(later.data?.scheduled?.id), "a manager schedules a WhatsApp invitation for later", brief(later));
await cron(F(12, "12:00"), [EQ]);
const invS = async () =>
  (await sql(`SELECT state, auto_rule FROM message WHERE guest_id = '${gS}' AND kind = 'invitation' AND channel = 'whatsapp'`))[0];
check(
  (await invS()).length === 1 && (await invS())[0][0] === "sent" && (await invS())[0][1] === "invite",
  "before the scheduled time the automatic rules invite that guest by WhatsApp",
  JSON.stringify(await invS()),
);

const queuedWithNoJob = async (guestId, key, minutesAgo = 20) =>
  sql(
    `INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, ref, dedupe_key, to_key, state, auto_rule, attempts, created_at) VALUES ('msg_${RUN}_${key}', '${ORG_A}', '${EQ}', '${guestId}', 'out', 'email', 'invitation', 'fake', 'ref_${RUN}_${key}', 'auto:invite:${guestId}', ${q(emailOf(key))}, 'queued', 'invite', 0, ${Date.now() - minutesAgo * 60_000})`,
  );
const mailsTo = async (key) => (await outboxFor(ORG_A)).filter((o) => o.channel === "email" && o.to === emailOf(key)).length;
const messagesOf = async (guestId) =>
  (await sql(`SELECT state FROM message WHERE guest_id = '${guestId}' AND direction = 'out'`))[0].flat();

const gQ = await addGuest(manager, EQ, "Q", { ph: false, mail: true });
await queuedWithNoJob(gQ, "Q");
const pausedQ = await put(manager, EQ, onQ, { paused: true });
check(
  pausedQ.status === 200 && pausedQ.data?.paused === true,
  "the event is paused with an automatic invitation still queued",
  brief(pausedQ),
);
await cron(F(12, "12:05"), []);
check(
  (await mailsTo("Q")) === 0 && (await messagesOf(gQ)).length === 0,
  "paused: the queued invitation the cron puts back on the queue is withdrawn, not sent",
  JSON.stringify([await mailsTo("Q"), await messagesOf(gQ)]),
);
const heldCardQ = await card(manager, EQ, F(12, "12:05"));
check(
  heldCardQ.data?.preview?.held?.some((h) => h.reason === "paused" && h.count === 1) &&
    !heldCardQ.data.log.messages.some((m) => m.guestId === gQ),
  "the card holds that guest back as paused and lists no message for them",
  JSON.stringify(heldCardQ.data?.preview),
);

const gQ2 = await addGuest(manager, EQ, "Q2", { ph: false, mail: true });
await put(manager, EQ, onQ, { paused: false });
const PAUSE_ALL = { quietStart: "22:00", quietEnd: "08:00", dailyLimit: 2000 };
check((await adminA.call("PUT", "/api/auto/settings", { ...PAUSE_ALL, paused: true })).status === 200, "admin: pause all, again");
await queuedWithNoJob(gQ2, "Q2");
await cron(F(12, "12:10"), []);
check(
  (await mailsTo("Q2")) === 0 && (await mailsTo("Q")) === 0 && (await messagesOf(gQ2)).length === 0,
  "paused for the organisation: a queued invitation is withdrawn too, and nothing goes to either guest",
  JSON.stringify([await mailsTo("Q"), await mailsTo("Q2"), await messagesOf(gQ2)]),
);
await adminA.call("PUT", "/api/auto/settings", { ...PAUSE_ALL, paused: false });
await cron(F(12, "12:15"), [EQ]);
await cron(F(12, "12:20"), [EQ]);
check(
  (await mailsTo("Q")) === 1 && (await mailsTo("Q2")) === 1,
  "the pauses lifted: each guest gets exactly one invitation, over two runs",
  JSON.stringify([await mailsTo("Q"), await mailsTo("Q2")]),
);
check(
  JSON.stringify(await messagesOf(gQ)) === '["sent"]' && JSON.stringify(await messagesOf(gQ2)) === '["sent"]',
  "and one sent message each",
  JSON.stringify([await messagesOf(gQ), await messagesOf(gQ2)]),
);

const pausedAgain = await put(manager, EQ, onQ, { paused: true });
const gM = await addGuest(manager, EQ, "M", { ph: false, mail: true });
const byHandPaused = await manager.call("POST", `/api/events/${EQ}/invitations`, { channel: "email", guestIds: [gM] });
check(
  pausedAgain.data?.paused === true && byHandPaused.status === 202 && byHandPaused.data?.queued === 1,
  "paused: an invitation sent by hand is still taken",
  brief(byHandPaused),
);
for (let i = 0; i < 80 && (await messagesOf(gM))[0] !== "sent"; i++) await sleep(250);
check((await mailsTo("M")) === 1, "and it goes: the pause stops automatic sending only", String(await mailsTo("M")));
const gT = await addGuest(manager, EQ, "T", { ph: false, mail: true });
await queuedWithNoJob(gT, "T", 0);
const inItsPlace = await manager.call("POST", `/api/events/${EQ}/invitations`, { channel: "email", guestIds: [gT] });
check(
  inItsPlace.status === 202 && inItsPlace.data?.queued === 1,
  "paused, with the guest's automatic invitation still queued: an invitation by hand is taken, not skipped as already sent",
  brief(inItsPlace),
);
for (let i = 0; i < 80 && JSON.stringify(await messagesOf(gT)) !== '["sent"]'; i++) await sleep(250);
check(
  (await mailsTo("T")) === 1 && JSON.stringify(await messagesOf(gT)) === '["sent"]',
  "it goes in the automatic one's place: one message for that guest, sent",
  JSON.stringify([await mailsTo("T"), await messagesOf(gT)]),
);
const gX = await addGuest(manager, EQ, "X", { mail: true });
await queuedWithNoJob(gX, "X", 0);
const sheetX = await manager.call("POST", `/api/events/${EQ}/sender-export`, { guestIds: [gX], links: false, lang: "ar" });
check(
  sheetX.status === 201 && JSON.stringify(await messagesOf(gX)) === '["prepared"]',
  "a sheet made for a guest whose automatic invitation is still queued takes that invitation back: only the prepared row is left",
  JSON.stringify([sheetX.status, await messagesOf(gX)]),
);
const byHandInASheet = await manager.call("POST", `/api/events/${EQ}/invitations`, { channel: "email", guestIds: [gX] });
check(
  byHandInASheet.status === 202 &&
    byHandInASheet.data?.queued === 0 &&
    byHandInASheet.data?.skipped?.[0]?.reason === "in_prepared_sheet" &&
    JSON.stringify(await messagesOf(gX)) === '["prepared"]',
  "an invitation by hand to a guest of a sheet not handed over is skipped, with the sheet as its reason: only the prepared row is left",
  brief(byHandInASheet),
);
const cancelledX = await manager.call("POST", `/api/events/${EQ}/sender-exports/${sheetX.data?.exportId}/cancel`, {});
check(
  cancelledX.status === 200 && cancelledX.data?.removed === 1 && (await messagesOf(gX)).length === 0,
  "that sheet is cancelled: the guest has no message left",
  brief(cancelledX),
);
await put(manager, EQ, onQ, { paused: false });

await sleep(Math.max(0, SCHEDULED_FOR + 2_000 - Date.now()));
const sendState = async () => one(`SELECT state FROM send_batch WHERE id = '${later.data.scheduled.id}'`);
await triggerCron(F(12, "12:25"));
for (let i = 0; i < 80 && (await sendState()) !== "done"; i++) await sleep(250);
await cron(F(12, "12:30"), [EQ]);
const sendS = (await manager.call("GET", `/api/events/${EQ}/sends`)).data?.sends?.find((x) => x.id === later.data.scheduled.id);
check(
  sendS?.state === "done" && sendS.queued === 0 && sendS.skipped === 1,
  "the scheduled send falls due and skips the guest the automatic rules already invited",
  JSON.stringify(sendS),
);
const phoneS = await guestPhone(gS);
const templatesToS = (await outboxFor(ORG_A)).filter((o) => o.channel === "whatsapp" && o.type === "template" && o.to === phoneS).length;
check(
  (await invS()).length === 1 && templatesToS === 1,
  "one WhatsApp invitation for that guest in all, not two",
  JSON.stringify([await invS(), templatesToS]),
);
check(
  (await autoMsgs(gX, "invite")).length === 1 && (await mailsTo("X")) === 0,
  "after the cancelled sheet the planner invites its guest again by its normal rules, once, and the withdrawn mail never went",
  JSON.stringify([await autoMsgs(gX, "invite"), await mailsTo("X")]),
);
check(
  (await mailsTo("T")) === 1 && (await mailsTo("M")) === 1,
  "after the pause the guests invited by hand get no automatic invitation on top",
  JSON.stringify([await mailsTo("T"), await mailsTo("M")]),
);
const againByHand = await manager.call("POST", `/api/events/${EQ}/invitations`, { channel: "whatsapp", guestIds: [gS], template: TPL });
check(
  againByHand.status === 202 && againByHand.data?.queued === 0 && againByHand.data?.skipped?.[0]?.reason === "already_sent",
  "a WhatsApp invitation by hand to that guest is skipped as already sent",
  brief(againByHand),
);

proof.end();
