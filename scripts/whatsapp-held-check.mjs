import { createHmac } from "node:crypto";
import { Client, enrolAuthenticator, firstValue, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const BASE = localBase(process.argv[2]);
const VERIFY = process.env.PW_VERIFY_TOKEN ?? "";
const APP_SECRET = process.env.PW_APP_SECRET ?? "";
if (VERIFY.length < 16 || APP_SECRET.length < 16)
  throw new Error("set PW_VERIFY_TOKEN and PW_APP_SECRET to the Worker's WHATSAPP_PLATFORM_VERIFY_TOKEN and WHATSAPP_PLATFORM_APP_SECRET");
const sql = localSql(BASE);
const one = (command) => firstValue(sql, command);
const proof = proofs();
const hideNumbers = (s) => String(s).replace(/\d{7,}/g, (m) => `${"x".repeat(m.length - 4)}${m.slice(-4)}`);
const check = (ok, what, detail = "") => proof.check(ok, what, ok ? "" : hideNumbers(detail));
const brief = (r) => `${r.status} ${typeof r.data === "object" ? JSON.stringify(r.data).slice(0, 220) : String(r.data).slice(0, 120)}`;
const RUN = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

const applied = (await sql("SELECT name FROM d1_migrations"))[0].flat();
if (!applied.some((n) => String(n).includes("platform_whatsapp")) || !applied.some((n) => String(n).includes("auto_invite")))
  throw new Error(`the Worker at ${BASE} lacks the auto_invite or platform_whatsapp migration: ${applied.join(", ")}`);

const H = 3600_000;
const DAY = 24 * H;
const riyadhDay = (t) => new Date(t + 3 * H).toISOString().slice(0, 10);
const riyadhHm = (t) => new Date(t + 3 * H).toISOString().slice(11, 16);
const at = (day, hm) => {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = hm.split(":").map(Number);
  return Date.UTC(y, m - 1, d, hh, mm) - 3 * H;
};
const addDays = (day, n) => riyadhDay(at(day, "12:00") + n * DAY);
const EVENT_DAY = addDays(riyadhDay(Date.now()), 8);

const emailOf = (key) => `held-${RUN}-${key}@check.example`.toLowerCase();
const ORG = { A: `org_held_${RUN}_a`, B: `org_held_${RUN}_b`, C: `org_held_${RUN}_c` };
const admins = {};
for (const org of Object.keys(ORG)) {
  const key = `admin${org}`;
  const c = new Client(BASE);
  const account = await signUp(c, emailOf(key), `فحص ${key}`);
  await makeOrganisation(sql, {
    id: ORG[org],
    name: `جهة فحص الإمساك ${org}`,
    slug: `held-${RUN}-${org.toLowerCase()}`,
    members: [{ email: account.email, role: "admin", memberId: `mem_held_${RUN}_${key}` }],
  });
  await enrolAuthenticator(c, account.password);
  admins[org] = c;
}
const { A: adminA, B: adminB, C: adminC } = admins;
const anon = new Client(BASE);
const platformOwnerSwitchesOnSharedNumber = (org, dailyLimit, monthlyLimit) =>
  sql(
    `INSERT INTO platform_whatsapp_org (org_id, enabled, daily_limit, monthly_limit, updated_at) VALUES ('${org}', 1, ${dailyLimit}, ${monthlyLimit}, ${Date.now()});`,
  );
await platformOwnerSwitchesOnSharedNumber(ORG.A, 500, 5000);
await platformOwnerSwitchesOnSharedNumber(ORG.C, 5, 20);

for (const [c, label] of [
  [adminA, "A"],
  [adminB, "B"],
]) {
  const e = await c.call("PUT", "/api/channels/email", { provider: "fake", senderName: "فحص" });
  check(e.status === 200, `org ${label}: the fake email sender is connected`, brief(e));
}
const ownWa = await adminB.call("PUT", "/api/channels/whatsapp", { provider: "fake", displayNumber: "0520990000" });
check(ownWa.status === 200, "org B: its own fake WhatsApp number is connected", brief(ownWa));
const NO_QUIET_HOURS = { quietStart: "00:00", quietEnd: "00:00", dailyLimit: 2000, paused: false };
for (const [c, label] of [
  [adminA, "A"],
  [adminB, "B"],
  [adminC, "C"],
]) {
  const s = await c.call("PUT", "/api/auto/settings", NO_QUIET_HOURS);
  check(s.status === 200, `org ${label}: no quiet hours for the check`, brief(s));
}

async function newEvent(c, nameAr, { startsOn = EVENT_DAY, time = "19:00", consent = true } = {}) {
  const r = await c.call("POST", "/api/events", {
    nameAr,
    startsOn,
    venue: "قاعة الفحص",
    sessions: ["الاستقبال"],
    categories: [{ name: "كبار الشخصيات" }],
  });
  if (r.status !== 201) throw new Error(`create ${nameAr}: ${r.status} ${brief(r)}`);
  await sql(`UPDATE event_session SET starts_at = '${time}' WHERE event_id = '${r.data.id}'`);
  if (consent) {
    const k = await c.call("POST", `/api/events/${r.data.id}/consent`, { accepted: true });
    if (k.status !== 201) throw new Error(`consent: ${brief(k)}`);
  }
  return r.data.id;
}
let seqN = 100;
const deliverable = () => `0520998${String(seqN++).padStart(3, "0")}`;
let seqH = 0;
const heldBack131049 = () => `05209${seqH++}0597`;
const marketingOff131050 = () => "0520910596";
const P = {};
const G = {};
async function addGuest(c, eventId, key, phone, { mail = false } = {}) {
  const r = await c.call("POST", `/api/events/${eventId}/guests`, {
    name: `ضيف ${key} ${RUN}`,
    phone,
    ...(mail ? { email: emailOf(key) } : {}),
  });
  if (r.status !== 201) throw new Error(`add guest ${key}: ${r.status} ${brief(r)}`);
  P[key] = phone;
  G[key] = r.data.guest.id;
}

const TPL = { name: "protocol_invitation", language: "ar" };
const OWN_TPL = { name: "protocol_invitation_test", language: "ar" };
const invite = (c, ev, ids, template = TPL) =>
  c.call("POST", `/api/events/${ev}/invitations`, { channel: "whatsapp", guestIds: ids, template });
const orgIds = Object.values(ORG).map(q).join(",");
async function drain() {
  for (let i = 0; i < 100; i++) {
    const busy = Number(await one(`SELECT count(*) FROM message WHERE org_id IN (${orgIds}) AND state IN ('queued', 'sending')`));
    if (!busy) return true;
    await sleep(250);
  }
  return false;
}
const ruleRun = async (eventId) => Number(await one(`SELECT last_run_at FROM auto_rule WHERE event_id = '${eventId}'`));
async function cron(time, waitFor = []) {
  const r = await fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent("*/5 * * * *")}&time=${time}`, {
    signal: AbortSignal.timeout(60_000),
  });
  if (r.status !== 200) throw new Error(`scheduled: ${r.status}`);
  for (let i = 0; i < 60 && waitFor.length; i++) {
    if ((await Promise.all(waitFor.map(ruleRun))).every((x) => x === time)) break;
    await sleep(250);
  }
  let last = -1;
  for (let i = 0; i < 40; i++) {
    await sleep(750);
    const [[n, busy]] = (await sql(`SELECT count(*), sum(state IN ('queued', 'sending')) FROM message WHERE org_id IN (${orgIds})`))[0];
    if (Number(busy ?? 0) === 0 && Number(n) === last) return;
    last = Number(n);
  }
  proof.note("the run did not settle within 30 s");
}
const outs = async (guestId) =>
  (
    await sql(
      `SELECT id, channel, kind, state, error_code, auto_rule, dedupe_key, provider, template, failed_at, provider_message_id FROM message WHERE guest_id = ${q(guestId)} AND direction = 'out' ORDER BY created_at, rowid`,
    )
  )[0].map(([id, channel, kind, state, errorCode, autoRule, dedupeKey, provider, template, failedAt, providerId]) => ({
    id,
    channel,
    kind,
    state,
    errorCode,
    autoRule,
    dedupeKey,
    provider,
    template,
    failedAt,
    providerId,
  }));
const retriesInAll = async () => Number(await one(`SELECT count(*) FROM message WHERE org_id IN (${orgIds}) AND auto_rule = 'retry'`));
const emailsTo = async (guestId) => (await outs(guestId)).filter((m) => m.channel === "email");
const retriesOf = async (guestId) => (await outs(guestId)).filter((m) => m.autoRule === "retry");
const wa966 = (local) => `966${local.slice(1)}`;
const sentTo = async (orgId, local) =>
  (await sql(`SELECT payload FROM fake_outbox WHERE org_id = '${orgId}' ORDER BY at`))[0]
    .map((r) => JSON.parse(r[0]))
    .filter((o) => o.channel === "whatsapp" && o.to === wa966(local));

const signedAsMeta = (raw) => `sha256=${createHmac("sha256", APP_SECRET).update(raw).digest("hex")}`;
async function sharedNumberWebhook(payload) {
  const raw = JSON.stringify(payload);
  return anon.send("POST", `/api/hooks/whatsapp/platform/${VERIFY}`, raw, "application/json", { "x-hub-signature-256": signedAsMeta(raw) });
}
const heldStatus = (providerId, atMs) => ({
  object: "whatsapp_business_account",
  entry: [
    {
      id: "1029384756",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            statuses: [
              {
                id: providerId,
                status: "failed",
                timestamp: String(Math.floor(atMs / 1000)),
                recipient_id: "x",
                errors: [{ code: 131049, title: "This message was not delivered to maintain healthy ecosystem engagement." }],
              },
            ],
          },
        },
      ],
    },
  ],
});

const EA = await newEvent(adminA, "فحص الإمساك: الحفل");
const ECL = await newEvent(adminA, "فحص الإمساك: ستغلق");
const EB = await newEvent(adminB, "فحص الإمساك: رقم الجهة");
const EC = await newEvent(adminC, "فحص الإمساك: حد الرقم المشترك");
const EF = await newEvent(adminA, "فحص الإمساك: البريد بعد واتساب");

for (const [key, ph] of [
  ["held", heldBack131049()],
  ["hook", deliverable()],
  ["off", marketingOff131050()],
  ["answered", heldBack131049()],
  ["stopped", heldBack131049()],
  ["deleted", heldBack131049()],
  ["manual", deliverable()],
]) {
  await addGuest(adminA, EA, key, ph);
}
await addGuest(adminA, ECL, "closed", heldBack131049());
await addGuest(adminB, EB, "own", heldBack131049());
await addGuest(adminC, EC, "cOk", deliverable());
await addGuest(adminC, EC, "cHeld", heldBack131049());
await addGuest(adminA, EF, "fb", heldBack131049(), { mail: true });

const rule = await adminA.call("PUT", `/api/events/${EF}/auto`, {
  base: null,
  config: {
    invite: { on: false, channel: "whatsapp" },
    remind: { on: false, steps: [] },
    fallback: { on: true, hours: 6 },
    details: { on: false, hours: 24, mapUrl: null },
    template: null,
    detailsTemplate: null,
    eventLimit: null,
  },
  consent: true,
});
check(rule.status === 200 && rule.data?.config?.fallback?.on === true, "EF: the email after WhatsApp rule is on", brief(rule));

const sA = await invite(adminA, EA, [G.held, G.hook, G.off, G.answered, G.stopped, G.deleted, G.manual]);
const sCl = await invite(adminA, ECL, [G.closed]);
const sB = await invite(adminB, EB, [G.own], OWN_TPL);
const sC = await invite(adminC, EC, [G.cOk, G.cHeld]);
const sF = await invite(adminA, EF, [G.fb]);
check(
  [sA, sCl, sB, sC, sF].every((r) => r.status === 202),
  "the invitations are queued (shared number, own number)",
  [sA, sCl, sB, sC, sF].map(brief).join(" | "),
);
check(await drain(), "the queue settles");

const first = {};
for (const k of Object.keys(G)) first[k] = (await outs(G[k]))[0];
check(
  first.held?.state === "failed" && first.held.errorCode === "131049" && first.held.provider === "platform:fake",
  "a number WhatsApp holds back fails with 131049 (shared number)",
  JSON.stringify(first.held),
);
check(
  first.off?.state === "failed" && first.off.errorCode === "131050",
  "a guest with marketing messages off fails with 131050",
  JSON.stringify(first.off),
);
check(
  first.own?.state === "failed" && first.own.errorCode === "131049" && first.own.provider === "fake",
  "an organisation's own number: 131049 too",
  JSON.stringify(first.own),
);
check(
  ["hook", "manual", "cOk"].every((k) => first[k]?.state === "sent"),
  "the other guests' invitations went",
  JSON.stringify([first.hook, first.manual, first.cOk].map((m) => m?.state)),
);

const T0 = Date.now();
for (const k of ["hook", "manual"]) {
  const h = await sharedNumberWebhook(heldStatus(first[k].providerId, T0));
  check(h.status === 200 && h.data?.statuses === 1, `the shared webhook's 131049 status marks ${k}'s invitation failed`, brief(h));
}
for (const k of ["hook", "manual"]) first[k] = (await outs(G[k]))[0];
check(
  first.hook.state === "failed" && first.hook.errorCode === "131049" && Math.abs(first.hook.failedAt - Math.floor(T0 / 1000) * 1000) < 1000,
  "the status's code and time are kept",
  JSON.stringify(first.hook),
);
const sharedHeld = Number(await one(`SELECT count(*) FROM platform_send WHERE org_id = '${ORG.A}' AND state = 'failed'`));
check(sharedHeld >= 3, "held-back shared sends count toward nothing (platform_send failed)", String(sharedHeld));

const list = await adminA.call("GET", `/api/events/${EA}/messages`);
const viewOf = (id) => list.data?.messages?.find((m) => m.id === id);
check(
  viewOf(first.held.id)?.errorCode === "131049" && viewOf(first.off.id)?.errorCode === "131050" && viewOf(first.held.id)?.retryOf === null,
  "the messages list gives each failure's code",
  JSON.stringify([viewOf(first.held.id), viewOf(first.off.id)]),
);

await sql(`UPDATE guest SET status = 'confirmed' WHERE id = ${q(G.answered)}`);
await sql(
  `INSERT INTO do_not_message (id, org_id, key_kind, key, source, created_at) VALUES ('dnm_held_${RUN}', '${ORG.A}', 'phone', '${wa966(P.stopped)}', 'team', ${Date.now()})`,
);
await sql(`UPDATE guest SET deleted_at = ${Date.now()} WHERE id = ${q(G.deleted)}`);
const again = await invite(adminA, EA, [G.manual]);
check(
  again.status === 202 && again.data?.queued === 1,
  "sent again by hand before a day passes: the same message goes again",
  brief(again),
);
await drain();
check((await outs(G.manual))[0]?.state === "sent", "…and is no longer failed", JSON.stringify(await outs(G.manual)));
const closeR = await adminA.call("POST", `/api/events/${ECL}/status`, { action: "close" });
check(closeR.status === 200, "one event is closed", brief(closeR));

await cron(T0 + H, [EF]);
const fbMail = await emailsTo(G.fb);
check(
  fbMail.length === 1 && fbMail[0].autoRule === "fallback" && fbMail[0].state === "sent",
  "email after WhatsApp: 131049 counts as not reached, the invitation goes by email",
  JSON.stringify(fbMail),
);
check((await retriesInAll()) === 0, "no retry within the hour");

const failedTimes = (
  await sql(`SELECT failed_at FROM message WHERE org_id IN (${orgIds}) AND error_code = '131049' AND direction = 'out'`)
)[0].map((r) => Number(r[0]));
const minFailed = Math.min(...failedTimes);
const maxFailed = Math.max(...failedTimes);
await cron(minFailed + DAY - 60_000, [EF]);
check((await retriesInAll()) === 0, "the 24-hour boundary: a minute short of a day, nothing is retried");

const R1 = maxFailed + DAY + 60_000;
const quietB = { ...NO_QUIET_HOURS, quietStart: riyadhHm(R1 - 30 * 60_000), quietEnd: riyadhHm(R1 + 30 * 60_000) };
check((await adminB.call("PUT", "/api/auto/settings", quietB)).status === 200, "org B: quiet hours around the retry");
await sql(`UPDATE platform_whatsapp_org SET daily_limit = 1 WHERE org_id = '${ORG.C}'`);
const ESOON = await newEvent(adminA, "فحص الإمساك: تبدأ قبل الإعادة", { startsOn: riyadhDay(R1), time: "00:00" });
await addGuest(adminA, ESOON, "soon", heldBack131049());
await invite(adminA, ESOON, [G.soon]);
await drain();
await sql(`UPDATE message SET failed_at = ${minFailed} WHERE guest_id = ${q(G.soon)}`);

await cron(R1, [EF]);
const r = {};
for (const k of Object.keys(G)) r[k] = await retriesOf(G[k]);
check(r.held.length === 1, "retried once: the shared number's held-back guest", JSON.stringify(r.held));
const rh = r.held[0] ?? {};
check(
  rh.kind === "invitation" &&
    rh.template === first.held.template &&
    rh.dedupeKey === `auto:retry:${first.held.id}` &&
    rh.id !== first.held.id,
  "the retry is a new message: same kind and template, tagged retry, keyed to the first message",
  JSON.stringify(rh),
);
check(
  rh.state === "failed" && rh.errorCode === "131049",
  "…held back again (the fake number always is), so it fails with 131049",
  JSON.stringify(rh),
);
const firstHeldNow = (await outs(G.held))[0];
check(
  firstHeldNow.id === first.held.id && firstHeldNow.state === "failed" && firstHeldNow.errorCode === "131049",
  "the first message stays as it was (failed, 131049), so the history shows both",
);
check(
  r.hook.length === 1 && r.hook[0].state === "sent" && r.hook[0].provider === "platform:fake",
  "retried after a 131049 status from the webhook, and this time it went",
  JSON.stringify(r.hook),
);
check(
  (await sentTo(ORG.A, P.hook)).filter((o) => o.type === "template").length === 2,
  "the guest's number got the invitation twice in all, as a template both times",
);
check(
  Number(
    await one(
      `SELECT count(*) FROM platform_send WHERE message_id = ${q(r.hook[0]?.id ?? "")} AND state = 'sent' AND category = 'marketing'`,
    ),
  ) === 1,
  "the retry is counted on the shared number for re-billing",
);
for (const [key, what] of [
  ["off", "never retried: 131050 (marketing off)"],
  ["answered", "never retried: a guest who answered"],
  ["stopped", "never retried: a guest on do not message"],
  ["deleted", "never retried: a deleted guest"],
  ["manual", "never retried: a message sent again by hand and delivered"],
  ["closed", "never retried: a closed event"],
  ["soon", "never retried: an event that has started"],
  ["own", "own number: waits through the organisation's quiet hours"],
  ["cHeld", "shared number: waits while its daily limit is full"],
])
  check(r[key].length === 0, what);
check(r.fb.length === 1, "the email after WhatsApp guest's retry went too", JSON.stringify(r.fb));

const list2 = await adminA.call("GET", `/api/events/${EA}/messages`);
const rv = list2.data?.messages?.find((m) => m.id === r.hook[0]?.id);
check(
  rv?.auto === "retry" && rv?.retryOf === first.hook.id && rv?.kind === "invitation",
  "the messages list links the retry to its first message",
  JSON.stringify(rv),
);
const resend = await invite(adminA, EA, [G.hook]);
check(
  resend.status === 202 && resend.data?.queued === 0 && resend.data?.skipped?.[0]?.reason === "already_sent",
  "sending the invitation again by hand after a retry went: skipped as already sent",
  brief(resend),
);
const card = await adminA.call("GET", `/api/events/${EF}/auto`, undefined, { "x-auto-now": String(R1) });
check(
  card.status === 200 && card.data?.log?.messages?.some((m) => m.rule === "retry" && m.guestId === G.fb),
  "the automatic card's log lists the retry",
  JSON.stringify(card.data?.log?.messages),
);

check((await adminB.call("PUT", "/api/auto/settings", NO_QUIET_HOURS)).status === 200, "org B: quiet hours off again");
await sql(`UPDATE platform_whatsapp_org SET daily_limit = 5 WHERE org_id = '${ORG.C}'`);
await cron(R1 + 10 * 60_000, [EF]);
const own2 = await retriesOf(G.own);
check(
  own2.length === 1 && own2[0].provider === "fake" && own2[0].template === first.own.template,
  "own number: retried after the quiet hours, through the organisation's own number",
  JSON.stringify(own2),
);
const c2 = await retriesOf(G.cHeld);
check(c2.length === 1 && c2[0].provider === "platform:fake", "shared number: retried once the limit had room", JSON.stringify(c2));
check((await emailsTo(G.fb)).length === 1, "email after WhatsApp: the retry held back again sends no second email");

const before = await retriesInAll();
await cron(R1 + 2 * DAY, [EF]);
await cron(R1 + 3 * DAY, [EF]);
const after = await retriesInAll();
check(before === 5 && after === before, "once only: no retry of a retry and no second retry, days later", `${before} then ${after}`);
check((await emailsTo(G.fb)).length === 1, "email after WhatsApp: still one email in all");
check(await drain(), "nothing waits in the queue");

let seqX = 10;
const heldBackOfItsOwn = () => `0527${String(seqX++).padStart(2, "0")}0597`;
const viewsOf = async (c, ev) => new Map(((await c.call("GET", `/api/events/${ev}/messages`)).data?.messages ?? []).map((m) => [m.id, m]));

const EX = await newEvent(adminA, "فحص الإمساك: حالات خاصة");
await addGuest(adminA, EX, "newer", heldBackOfItsOwn());
check((await invite(adminA, EX, [G.newer])).status === 202, "the newer guest's invitation is queued");
await drain();
first.newer = (await outs(G.newer))[0];
check(
  first.newer?.state === "failed" && first.newer.errorCode === "131049",
  "the newer guest is held back (131049)",
  JSON.stringify(first.newer),
);

let views = await viewsOf(adminA, EX);
check(
  views.get(first.newer.id)?.heldRetry === "due",
  "a 131049 failure whose retry will come reads as due",
  JSON.stringify(views.get(first.newer.id)),
);
const closedViews = await viewsOf(adminA, ECL);
check(
  closedViews.get(first.closed.id)?.heldRetry === null,
  "a closed event's 131049 promises no retry",
  JSON.stringify(closedViews.get(first.closed.id)),
);
views = await viewsOf(adminA, EA);
check(
  views.get(first.hook.id)?.heldRetry === "tried" && views.get(first.held.id)?.heldRetry === "tried",
  "a retry that went reads as tried",
  JSON.stringify([views.get(first.hook.id)?.heldRetry, views.get(first.held.id)?.heldRetry]),
);
check(await drain(), "nothing waits in the queue at the end");

proof.end();
