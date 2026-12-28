import { createHmac } from "node:crypto";
import { Client, enrolAuthenticator, firstValue, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const BASE = localBase(process.argv[2]);
const VERIFY = process.env.PW_VERIFY_TOKEN ?? "";
const APP_SECRET = process.env.PW_APP_SECRET ?? "";
if (VERIFY.length < 16 || APP_SECRET.length < 16) {
  console.error("set PW_VERIFY_TOKEN and PW_APP_SECRET to the Worker's WHATSAPP_PLATFORM_VERIFY_TOKEN and WHATSAPP_PLATFORM_APP_SECRET");
  process.exit(2);
}
const RUN = Date.now().toString(36);
const proof = proofs();
const maskNumbers = (s) => String(s).replace(/\d{7,}/g, (m) => `${"x".repeat(m.length - 4)}${m.slice(-4)}`);
const check = (ok, what, detail = "") => proof.check(ok, what, maskNumbers(detail));
const brief = (r) => `${r.status} ${typeof r.data === "object" ? JSON.stringify(r.data).slice(0, 160) : String(r.data).slice(0, 80)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sql = localSql(BASE);
const one = (command) => firstValue(sql, command);
const q = (v) => `'${String(v).replace(/'/g, "''")}'`;

const applied = (await sql("SELECT name FROM d1_migrations"))[0].flat();
if (!applied.some((n) => String(n).includes("platform_whatsapp"))) {
  console.error(`the Worker at ${BASE} does not have the platform WhatsApp migration: ${applied.join(", ")}`);
  process.exit(2);
}

async function signUpClient(email, name) {
  const c = new Client(BASE);
  const { password } = await signUp(c, email, name);
  return { c, email, password };
}
const enrol = ({ c, password }) => enrolAuthenticator(c, password);

if (await one(`SELECT count(*) FROM "user" WHERE email IN ('owner@platform-check.test','support@platform-check.test')`)) {
  console.error("this database already has the check's team: start the Worker on a fresh --persist-to folder");
  process.exit(2);
}
const ownerP = await signUpClient("owner@platform-check.test", "مالك المنصة (فحص)");
const supportP = await signUpClient("support@platform-check.test", "دعم المنصة (فحص)");
await sql(`UPDATE "user" SET email_verified = 1 WHERE email IN ('owner@platform-check.test','support@platform-check.test');`);
await enrol(ownerP);
await enrol(supportP);
const owner = ownerP.c;
const support = supportP.c;

const KEYS = [
  ["adminA", "A", "admin"],
  ["managerA", "A", "manager"],
  ["coordA", "A", "coordinator"],
  ["clientA", "A", "client"],
  ["adminB", "B", "admin"],
  ["adminC", "C", "admin"],
];
const people = {};
for (const [key] of KEYS) people[key] = await signUpClient(`pw-${RUN}-${key}@check.example`.toLowerCase(), `فحص ${key}`);
const ORG = { A: `org_pw_${RUN}_a`, B: `org_pw_${RUN}_b`, C: `org_pw_${RUN}_c` };
const NAMES = { A: "جهة الفحص أ (تجريبي)", B: "جهة الفحص ب (تجريبي)", C: "جهة الفحص ج (تجريبي)" };
for (const [k, id] of Object.entries(ORG))
  await makeOrganisation(sql, {
    id,
    name: NAMES[k],
    slug: `pw-${RUN}-${k.toLowerCase()}`,
    members: KEYS.filter(([, org]) => org === k).map(([key, , role]) => ({
      email: people[key].email,
      role,
      memberId: `mem_pw_${RUN}_${key}`,
    })),
  });
await sql(
  Object.entries(ORG)
    .map(
      ([k, id]) =>
        `INSERT INTO branding (org_id, name_ar, name_en, primary_color, secondary_color, updated_at) VALUES (${q(id)}, ${q(NAMES[k])}, 'Check org ${k} (demo)', '#1F4E5A', '#B08D57', ${Date.now()});`,
    )
    .join(" "),
);
for (const key of ["adminA", "adminB", "adminC"]) await enrol(people[key]);
const C = Object.fromEntries(Object.entries(people).map(([k, v]) => [k, v.c]));
const { adminA, managerA, coordA, clientA, adminB, adminC } = C;
const anon = new Client(BASE);

async function newEvent(c, nameAr) {
  const r = await c.call("POST", "/api/events", {
    nameAr,
    startsOn: "2026-12-31",
    venue: "قاعة الفحص",
    sessions: ["الاستقبال"],
    categories: [{ name: "كبار الشخصيات" }],
  });
  if (r.status !== 201) throw new Error(`create ${nameAr}: ${r.status} ${brief(r)}`);
  const consent = await c.call("POST", `/api/events/${r.data.id}/consent`, { accepted: true });
  if (consent.status !== 201) throw new Error(`consent: ${brief(consent)}`);
  return r.data.id;
}
async function addGuest(c, eventId, body) {
  const r = await c.call("POST", `/api/events/${eventId}/guests`, body);
  if (r.status !== 201) throw new Error(`add guest: ${r.status} ${brief(r)}`);
  return r.data.guest;
}
const N = (i) => `0520998${String(i).padStart(3, "0")}`;
const W = (i) => `966520998${String(i).padStart(3, "0")}`;

const EA = await newEvent(adminA, "فحص الرقم المشترك: حفل أ");
const EB = await newEvent(adminB, "فحص الرقم المشترك: حفل ب");
const EC = await newEvent(adminC, "فحص الرقم المشترك: حفل ج");
const G = {
  a1: await addGuest(adminA, EA, { name: "ضيف أول (فحص)", phone: N(1) }),
  a2: await addGuest(adminA, EA, { name: "ضيف ثان (فحص)", phone: N(2) }),
  a4: await addGuest(adminA, EA, { name: "ضيف رابع (فحص)", phone: N(4) }),
  a5: await addGuest(adminA, EA, { name: "ضيف خامس (فحص)", phone: N(5) }),
  a6: await addGuest(adminA, EA, { name: "ضيف سادس (فحص)", phone: N(6) }),
  b2: await addGuest(adminB, EB, { name: "ضيف مشترك (فحص)", phone: N(2) }),
  b3: await addGuest(adminB, EB, { name: "ضيف ثالث (فحص)", phone: N(3) }),
  c1: await addGuest(adminC, EC, { name: "ضيف جهة ج (فحص)", phone: N(7) }),
};
const TPL = { name: "protocol_invitation", language: "ar" };
const invite = (c, ev, ids, template = TPL) =>
  c.call("POST", `/api/events/${ev}/invitations`, { channel: "whatsapp", guestIds: ids, template });

async function settled(ids, timeoutMs = 25000) {
  const t0 = Date.now();
  for (;;) {
    const rows = (await sql(`SELECT state FROM message WHERE id IN (${ids.map(q).join(",")})`))[0] ?? [];
    if (rows.length === ids.length && rows.every(([s]) => s !== "queued" && s !== "sending")) return rows.map(([s]) => s);
    if (Date.now() - t0 > timeoutMs) return rows.map(([s]) => s);
    await sleep(500);
  }
}
const outOf = async (guestId) => {
  const [rows] = await sql(
    `SELECT id, state, provider, ref, provider_message_id, error_code FROM message WHERE guest_id = ${q(guestId)} AND direction = 'out' ORDER BY created_at DESC LIMIT 1`,
  );
  const [id, state, provider, ref, providerId, errorCode] = rows?.[0] ?? [];
  return { id, state, provider, ref, providerId, errorCode };
};
const guestOf = async (id) => {
  const [rows] = await sql(`SELECT status, needs_call_at, answer_via FROM guest WHERE id = ${q(id)}`);
  const [status, needsCallAt, answerVia] = rows?.[0] ?? [];
  return { status, needsCallAt, answerVia };
};
const hookPath = (token = VERIFY) => `/api/hooks/whatsapp/platform/${token}`;
const sign = (raw, secret = APP_SECRET) => `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
async function hook(payload, { token, signature } = {}) {
  const raw = JSON.stringify(payload);
  return anon.send("POST", hookPath(token), raw, "application/json", {
    "x-hub-signature-256": signature === undefined ? sign(raw) : signature,
  });
}
const envelope = (value, field = "messages") => ({
  object: "whatsapp_business_account",
  entry: [{ id: "1029384756", changes: [{ field, value }] }],
});
const ts = () => String(Math.floor(Date.now() / 1000));
let seq = 0;
const wamid = () => `wamid.check.${RUN}.${seq++}`;
const textFrom = (from, body) =>
  envelope({
    messaging_product: "whatsapp",
    metadata: { display_phone_number: "966520998999", phone_number_id: "1" },
    messages: [{ from, id: wamid(), timestamp: ts(), type: "text", text: { body } }],
  });
const buttonFrom = (from, payload, text, contextId) =>
  envelope({
    messages: [
      {
        from,
        id: wamid(),
        timestamp: ts(),
        type: "button",
        button: { payload, text },
        ...(contextId ? { context: { from: "966520998999", id: contextId } } : {}),
      },
    ],
  });
const statusOf = (id, status) =>
  envelope({
    statuses: [
      { id, status, timestamp: ts(), recipient_id: "x", pricing: { billable: true, pricing_model: "PMP", category: "marketing" } },
    ],
  });

check((await owner.call("GET", "/api/console/whatsapp")).status === 200, "console: the owner reads the WhatsApp tab");
check((await support.call("GET", "/api/console/whatsapp")).status === 403, "console: support staff cannot (403)");
check((await adminA.call("GET", "/api/console/whatsapp")).status === 403, "console: a client's admin cannot (403)");
check([401, 403].includes((await anon.call("GET", "/api/console/whatsapp")).status), "console: signed out cannot (401)");
check(
  (await support.call("PUT", `/api/console/orgs/${ORG.A}/whatsapp`, { enabled: true })).status === 403,
  "console: support cannot switch an organisation on (403)",
);
check(
  (await adminA.call("PUT", `/api/console/orgs/${ORG.A}/whatsapp`, { enabled: true })).status === 403,
  "console: a client's admin cannot switch their own organisation on (403)",
);
check((await support.call("POST", "/api/console/whatsapp/release")).status === 403, "console: support cannot release a hold (403)");
check((await support.call("GET", "/api/console/whatsapp/usage")).status === 403, "console: support cannot read usage (403)");

const st0 = await owner.call("GET", "/api/console/whatsapp");
check(
  st0.data?.configured === true && st0.data?.provider === "fake",
  "console: the fake provider is configured on this loopback Worker",
  brief(st0),
);
check(
  ["A", "B", "C"].every((k) => {
    const o = st0.data?.orgs?.find((x) => x.id === ORG[k]);
    return o && o.enabled === false && o.dailyLimit === 500 && o.monthlyLimit === 5000;
  }),
  "console: every organisation starts switched off with the default limits",
);
check(!/9665\d{8}/.test(JSON.stringify(st0.data?.orgs ?? [])), "console: the list carries counts only, never a number");

const ch0 = await adminA.call("GET", "/api/channels");
check(
  ch0.data?.whatsappSender === null && ch0.data?.platform === null,
  "A before: no WhatsApp sender, no shared number offered",
  brief(ch0),
);
const send0 = await invite(adminA, EA, [G.a1.id]);
check(
  send0.status === 409 && send0.data?.error === "channel_not_connected",
  "A before: a WhatsApp invitation is refused (channel_not_connected)",
  brief(send0),
);

check(
  (await owner.call("PUT", `/api/console/orgs/${ORG.A}/whatsapp`, { enabled: true, dailyLimit: "-3", monthlyLimit: "100" })).data?.error ===
    "limit_invalid",
  "console: limits must be digits",
);
check(
  (await owner.call("PUT", `/api/console/orgs/${ORG.A}/whatsapp`, { enabled: true, dailyLimit: 200, monthlyLimit: 100 })).data?.error ===
    "limit_daily_above_monthly",
  "console: the daily limit cannot pass the monthly one",
);
check(
  (await owner.call("PUT", `/api/console/orgs/${ORG.A}/whatsapp`, { enabled: "yes" })).status === 400,
  "console: enabled must be true or false",
);
check(
  (await owner.call("PUT", `/api/console/orgs/org_none_${RUN}/whatsapp`, { enabled: true })).status === 404,
  "console: an unknown organisation is 404",
);
const onA = await owner.call("PUT", `/api/console/orgs/${ORG.A}/whatsapp`, { enabled: true, dailyLimit: 5, monthlyLimit: 100 });
check(
  onA.status === 200 && onA.data?.enabled === true && onA.data?.dailyLimit === 5,
  "console: the owner switches the shared number on for A with limits 5 a day, 100 a month",
  brief(onA),
);
check(
  (await owner.call("PUT", `/api/console/orgs/${ORG.B}/whatsapp`, { enabled: true })).data?.dailyLimit === 500,
  "console: the owner switches it on for B with the default limits",
);
check((await one(`SELECT enabled FROM platform_whatsapp_org WHERE org_id = ${q(ORG.A)}`)) === 1, "console: the switch is stored");

const chA = await adminA.call("GET", "/api/channels");
check(
  chA.data?.whatsappSender === "platform" &&
    chA.data?.platform?.displayNumber === "966520998999" &&
    chA.data?.platform?.dailyLimit === 5 &&
    chA.data?.platform?.held === false,
  "A's channel page: the shared number sends for A, with its display number and limits",
  brief(chA),
);
check((await coordA.call("GET", "/api/channels")).status === 403, "A's channel page: a coordinator cannot read it (403)");
check(
  (await managerA.call("GET", "/api/channels")).data?.whatsappSender === "platform",
  "A's channel page: a manager reads it (they send)",
);

const tplA = await adminA.call("GET", "/api/channels/whatsapp/templates");
const names = (tplA.data?.templates ?? []).map((t) => `${t.name}:${t.language}:${t.usable}`);
check(
  tplA.data?.sender === "platform" &&
    ["protocol_invitation:ar:true", "protocol_invitation:en:true", "protocol_reminder:ar:true", "protocol_reminder:en:true"].every((n) =>
      names.includes(n),
    ),
  "templates on the shared number: Protocol's own, invitation and reminder usable in Arabic and English",
  names.join(" "),
);
check(
  names.includes("protocol_event_day:ar:false"),
  "templates on the shared number: the event day template is listed but not usable (pending)",
);
check((await coordA.call("GET", "/api/channels/whatsapp/templates")).status === 403, "templates: a coordinator cannot list them (403)");
check((await clientA.call("GET", "/api/channels/whatsapp/templates")).status === 403, "templates: a client cannot list them (403)");

const s1 = await invite(adminA, EA, [G.a1.id, G.a2.id]);
check(s1.status === 202 && s1.data?.queued === 2, "A: invitations to two guests are queued through the shared number", brief(s1));
const mA1 = await outOf(G.a1.id);
const mA2 = await outOf(G.a2.id);
const statesA = await settled([mA1.id, mA2.id]);
check(
  statesA.every((s) => s === "sent"),
  "A: both are sent by the queue",
  statesA.join(","),
);
const a1 = await outOf(G.a1.id);
check(a1.provider === "platform:fake", "A: the message records the shared sender (platform:fake)", a1.provider);
const psA = await sql(`SELECT category, kind, state, provider FROM platform_send WHERE org_id = ${q(ORG.A)}`);
check(
  psA[0].length === 2 &&
    psA[0].every(([cat, kind, state, prov]) => cat === "marketing" && kind === "invitation" && state === "sent" && prov === "fake"),
  "A: each shared send is on the ledger as a marketing template, sent",
  JSON.stringify(psA[0]),
);
const outA = await adminA.call("GET", "/api/check/outbox");
const sentA = (outA.data?.outbox ?? []).filter((o) => o.platform === true && o.type === "template");
const body0 = sentA[0]?.components?.find((c) => c.type === "body")?.parameters?.map((p) => p.text) ?? [];
check(
  sentA.length === 2 &&
    body0[0] === NAMES.A &&
    body0[1] === "فحص الرقم المشترك: حفل أ" &&
    body0[2] === "31 ديسمبر 2026" &&
    body0[3] === "قاعة الفحص",
  "A: the template names A's display name first, then the event, date and place",
  JSON.stringify(body0),
);
const btns = sentA[0]?.components?.filter((c) => c.type === "button") ?? [];
check(
  btns.length === 4 &&
    btns.slice(0, 3).every((b) => /^p1:[ads]:[A-Za-z0-9_-]{16,64}$/.test(b.parameters[0].payload)) &&
    btns[3].sub_type === "url" &&
    /^[A-Za-z0-9_-]{20,}$/.test(btns[3].parameters[0].text),
  "A: quick replies carry p1 ids with the message's reference, the link button the answer token",
);

const s2 = await invite(adminB, EB, [G.b2.id, G.b3.id]);
check(s2.status === 202 && s2.data?.queued === 2, "B: invitations to two guests through the same shared number", brief(s2));
const mB2 = await outOf(G.b2.id);
const mB3 = await outOf(G.b3.id);
check(
  (await settled([mB2.id, mB3.id])).every((s) => s === "sent"),
  "B: both are sent",
);
const outB = await adminB.call("GET", "/api/check/outbox");
const bodyB = (outB.data?.outbox ?? []).find((o) => o.platform === true)?.components?.find((c) => c.type === "body")?.parameters?.[0]?.text;
check(bodyB === NAMES.B, "B: B's template names B, not A", bodyB);
check(!(outA.data?.outbox ?? []).some((o) => o.to === W(3)), "isolation: A's outbox holds none of B's messages");

await owner.call("PUT", `/api/console/orgs/${ORG.C}/whatsapp`, { enabled: true });
const connC = await adminC.call("PUT", "/api/channels/whatsapp", { provider: "fake", mode: "sandbox" });
check(connC.status === 200, "C: connects its own (fake) number", brief(connC));
const chC = await adminC.call("GET", "/api/channels");
check(
  chC.data?.whatsappSender === "own" && chC.data?.platform?.configured === true,
  "C's channel page: its own number sends, though the shared one is switched on",
  brief(chC),
);
const tplC = await adminC.call("GET", "/api/channels/whatsapp/templates");
check(
  tplC.data?.sender === "own" && (tplC.data?.templates ?? []).some((t) => t.name === "protocol_invitation_test"),
  "C: its own sender's templates are listed, not the shared ones",
);
const s3 = await invite(adminC, EC, [G.c1.id], { name: "protocol_invitation_test", language: "ar" });
const mC = await outOf(G.c1.id);
check(
  s3.status === 202 && (await settled([mC.id]))[0] === "sent" && (await outOf(G.c1.id)).provider === "fake",
  "C: the invitation goes through C's own number",
  brief(s3),
);
check((await one(`SELECT count(*) FROM platform_send WHERE org_id = ${q(ORG.C)}`)) === 0, "C: nothing of C's is on the shared ledger");
check((await invite(adminC, EC, [G.c1.id], TPL)).data?.error === "template_not_found", "C: a shared template is refused on C's own number");

const v1 = await anon.call(
  "GET",
  `${hookPath()}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(VERIFY)}&hub.challenge=1158201444`,
);
check(v1.status === 200 && v1.text === "1158201444", "webhook GET: Meta's check gets hub.challenge back", brief(v1));
check(
  (await anon.call("GET", `${hookPath()}?hub.mode=subscribe&hub.verify_token=wrong-token-123456&hub.challenge=1`)).status === 403,
  "webhook GET: a wrong verify token is refused (403)",
);
check(
  (
    await anon.call(
      "GET",
      `${hookPath("not-the-token-at-all")}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(VERIFY)}&hub.challenge=1`,
    )
  ).status === 404,
  "webhook GET: a wrong address token is 404",
);
const unsigned = await hook(statusOf(a1.providerId, "delivered"), { signature: "" });
check(
  unsigned.status === 403 && (await outOf(G.a1.id)).state === "sent",
  "webhook POST: no signature is refused (403) and changes nothing",
);
check(
  (await hook(statusOf(a1.providerId, "delivered"), { signature: sign("{}", "another-secret-0000") })).status === 403,
  "webhook POST: a signature under another secret is refused (403)",
);
check(
  (await hook(statusOf(a1.providerId, "delivered"), { token: "not-the-token-at-all" })).status === 404,
  "webhook POST: a wrong address token is 404",
);
check(
  (await anon.send("POST", `/api/hooks/whatsapp/${ORG.A}/not-a-secret`, "{}", "application/json")).status === 404,
  "webhook POST: the per-organisation webhook does not take the shared address's shape",
);

const st1 = await hook(statusOf(a1.providerId, "delivered"));
check(
  st1.status === 200 && st1.data?.statuses === 1 && (await outOf(G.a1.id)).state === "delivered",
  "status: a delivery report for A's message is placed with A",
  brief(st1),
);
check(
  (await one(`SELECT count(*) FROM platform_send WHERE provider_message_id = ${q(a1.providerId)} AND delivered_at IS NOT NULL`)) === 1,
  "status: the ledger marks it delivered",
);
const b3 = await outOf(G.b3.id);
await hook(statusOf(b3.providerId, "read"));
check((await outOf(G.b3.id)).state === "read", "status: a read report for B's message is placed with B (read)");
const stX = await hook(statusOf("wamid.unknown.1", "delivered"));
check(stX.status === 200 && stX.data?.statuses === 0, "status: an unknown message id changes nothing");

const bt1 = await hook(buttonFrom(W(1), `p1:a:${a1.ref}`, "سأحضر", a1.providerId));
const ga1 = await guestOf(G.a1.id);
check(
  bt1.status === 200 && ga1.status === "confirmed" && ga1.answerVia === "whatsapp",
  "button: «سأحضر» on A's template confirms A's guest",
  `${brief(bt1)} ${JSON.stringify(ga1)}`,
);
check((await outOf(G.a1.id)).state === "answered", "button: A's invitation is marked answered");
const btB = await hook(buttonFrom(W(3), `p1:d:${b3.ref}`, "أعتذر"));
check(btB.status === 200 && (await guestOf(G.b3.id)).status === "declined", "button: «أعتذر» on B's template declines B's guest");
const btX = await hook(buttonFrom(W(4), `p1:a:${"z".repeat(24)}`, "سأحضر"));
check(
  btX.data?.unrouted === 1 &&
    (await one(`SELECT count(*) FROM platform_unrouted WHERE reason = 'unknown_ref'`)) === 1 &&
    (await guestOf(G.a4.id)).status !== "confirmed",
  "button: an unknown reference is recorded unplaced and changes nothing",
);
const before = await guestOf(G.c1.id);
const cRef = (await outOf(G.c1.id)).ref;
const btC = await hook(buttonFrom(W(7), `p1:a:${cRef}`, "سأحضر"));
check(
  btC.data?.unrouted === 1 && (await guestOf(G.c1.id)).status === before.status,
  "button: a reference from C's own number is not taken through the shared webhook",
);

const tx1 = await hook(textFrom(W(3), "هل يمكن إحضار مرافق؟"));
const gb3 = await guestOf(G.b3.id);
check(
  tx1.data?.replies === 1 && gb3.needsCallAt !== null,
  "free text: from B's guest goes to B and flags the guest for a call",
  brief(tx1),
);
check(
  (await one(
    `SELECT count(*) FROM message WHERE org_id = ${q(ORG.B)} AND direction = 'in' AND guest_id = ${q(G.b3.id)} AND body LIKE '%مرافق%'`,
  )) === 1,
  "free text: the reply is kept in B's messages with its words",
);
check(gb3.status === "declined", "free text: it never changes the status");
const tx2 = await hook(textFrom(W(2), "شكرا لكم"));
check(
  tx2.data?.unrouted === 1 &&
    (await one(`SELECT count(*) FROM platform_unrouted WHERE reason = 'ambiguous'`)) === 1 &&
    (await guestOf(G.a2.id)).needsCallAt === null &&
    (await guestOf(G.b2.id)).needsCallAt === null,
  "free text: from a number both A and B wrote to today is ambiguous: recorded, nothing changed",
  brief(tx2),
);
const tx3 = await hook(textFrom("966520998888", "مرحبا"));
check(
  tx3.data?.unrouted === 1 && (await one(`SELECT count(*) FROM platform_unrouted WHERE reason = 'unknown'`)) === 1,
  "free text: from a number nobody wrote to is unknown: recorded, nothing changed",
);
check(
  !/9665|مرحبا|شكرا/.test(JSON.stringify(await sql(`SELECT * FROM platform_unrouted`))),
  "free text: the unplaced records hold no number and no words",
);
const twice = await hook(textFrom(W(3), "هل يمكن إحضار مرافق؟"));
check(twice.data?.replies === 1, "free text: the same text again (a new message) is recorded again for B, still one guest");

const stop = await hook(textFrom(W(2), "إيقاف"));
check(stop.status === 200 && stop.data?.stops === 1, "stop: «إيقاف» from a number A and B both messaged", brief(stop));
check((await one(`SELECT count(*) FROM platform_stop WHERE key = '${W(2)}'`)) === 1, "stop: the number is on the shared stop list");
check(
  (await one(`SELECT count(*) FROM do_not_message WHERE key = '${W(2)}' AND org_id IN (${q(ORG.A)}, ${q(ORG.B)})`)) === 2,
  "stop: and on A's and B's own do-not-message lists",
);
check(
  (await one(`SELECT count(*) FROM do_not_message WHERE key = '${W(2)}' AND org_id = ${q(ORG.C)}`)) === 0,
  "stop: not on C's list (C never wrote to it from the shared number)",
);
const s4 = await adminA.call("POST", `/api/events/${EA}/reminders`, {
  channel: "whatsapp",
  guestIds: [G.a2.id],
  template: { name: "protocol_reminder", language: "ar" },
});
check(
  s4.status === 202 && s4.data?.queued === 0 && s4.data?.skipped?.[0]?.reason === "do_not_message",
  "stop: a reminder to A's stopped guest is skipped (do_not_message)",
  brief(s4),
);
const stopBtn = await hook(buttonFrom(W(1), `p1:s:${a1.ref}`, "إيقاف الرسائل"));
check(
  stopBtn.data?.stops === 1 && (await one(`SELECT count(*) FROM do_not_message WHERE key = '${W(1)}' AND org_id = ${q(ORG.A)}`)) === 1,
  "stop: the stop button on A's template stops the number for A",
);
check(
  (await one(`SELECT count(*) FROM activity WHERE org_id = ${q(ORG.A)} AND guest_id = ${q(G.a1.id)} AND action = 'opt_out'`)) === 1,
  "stop: A's activity log names the guest who stopped",
);

const usedA = Number(await one(`SELECT count(*) FROM platform_send WHERE org_id = ${q(ORG.A)} AND state != 'failed'`));
await owner.call("PUT", `/api/console/orgs/${ORG.A}/whatsapp`, { enabled: true, dailyLimit: usedA + 1, monthlyLimit: 100 });
const lim1 = await invite(adminA, EA, [G.a4.id, G.a5.id]);
check(
  lim1.status === 409 && lim1.data?.error === "platform_daily_limit" && lim1.data?.left === 1,
  "limits: a send that cannot fit today's limit is refused whole, with the room left",
  brief(lim1),
);
const lim2 = await invite(adminA, EA, [G.a4.id]);
const mA4 = await outOf(G.a4.id);
check(lim2.status === 202 && (await settled([mA4.id]))[0] === "sent", "limits: one that fits is sent", brief(lim2));
const RIYADH_OFFSET_MS = 3 * 3600_000;
const riyadhNow = new Date(Date.now() + RIYADH_OFFSET_MS);
const monthStart = Date.UTC(riyadhNow.getUTCFullYear(), riyadhNow.getUTCMonth(), 1) - RIYADH_OFFSET_MS;
const todayStart = Date.UTC(riyadhNow.getUTCFullYear(), riyadhNow.getUTCMonth(), riyadhNow.getUTCDate()) - RIYADH_OFFSET_MS;
const anEarlierDayThisMonth = todayStart > monthStart;
if (anEarlierDayThisMonth) {
  await sql(
    `UPDATE platform_send SET created_at = ${monthStart + 60_000} WHERE id = (SELECT id FROM platform_send WHERE org_id = ${q(ORG.A)} AND state != 'failed' ORDER BY created_at LIMIT 1)`,
  );
  check(
    (await owner.call("PUT", `/api/console/orgs/${ORG.A}/whatsapp`, { enabled: true, dailyLimit: 500, monthlyLimit: usedA + 1 })).data
      ?.error === "limit_daily_above_monthly",
    "limits: the daily limit may not pass the monthly one",
  );
  await owner.call("PUT", `/api/console/orgs/${ORG.A}/whatsapp`, { enabled: true, dailyLimit: usedA + 1, monthlyLimit: usedA + 1 });
  const lim3 = await invite(adminA, EA, [G.a5.id]);
  check(
    lim3.status === 409 && lim3.data?.error === "platform_monthly_limit" && lim3.data?.left === 0,
    "limits: the monthly limit holds when today still has room",
    brief(lim3),
  );
}
await owner.call("PUT", `/api/console/orgs/${ORG.A}/whatsapp`, { enabled: true, dailyLimit: 500, monthlyLimit: 500 });
const chA2 = await adminA.call("GET", "/api/channels");
check(
  chA2.data?.platform?.used?.month === usedA + 1 && chA2.data?.platform?.used?.today === (anEarlierDayThisMonth ? usedA : usedA + 1),
  "limits: A's channel page shows today's and this month's use",
  JSON.stringify(chA2.data?.platform?.used),
);

const warn = await hook(
  envelope(
    {
      event: "PAUSED",
      message_template_id: 123456,
      message_template_name: "protocol_invitation",
      message_template_language: "ar",
      reason: "NONE",
      other_info: { title: "FIRST_PAUSE", description: "x" },
    },
    "message_template_status_update",
  ),
);
check(warn.status === 200 && warn.data?.holds === 1, "hold: Meta pausing a shared template holds the shared number", brief(warn));
const stH = await owner.call("GET", "/api/console/whatsapp");
check(
  stH.data?.held === true &&
    stH.data?.alerts?.some((a) => a.kind === "template_paused" && a.holds && a.detail === "PAUSED protocol_invitation ar"),
  "hold: the console shows the hold and the warning",
  brief(stH),
);
const sH = await invite(adminA, EA, [G.a5.id]);
check(sH.status === 409 && sH.data?.error === "platform_held", "hold: A's new send is refused (platform_held)", brief(sH));
check((await adminA.call("GET", "/api/channels")).data?.platform?.held === true, "hold: A's channel page says the shared number is paused");
check((await invite(adminB, EB, [G.b2.id])).data?.error === "platform_held", "hold: B is held too");
const cG2 = await addGuest(adminC, EC, { name: "ضيف آخر لجهة ج (فحص)", phone: N(8) });
const sC2 = await invite(adminC, EC, [cG2.id], { name: "protocol_invitation_test", language: "ar" });
check(sC2.status === 202 && (await settled([(await outOf(cG2.id)).id]))[0] === "sent", "hold: C's own number is not held", brief(sC2));
const good = await hook(
  envelope(
    { display_phone_number: "966520998999", event: "THROUGHPUT_UPGRADE", current_limit: "TIER_UNLIMITED" },
    "phone_number_quality_update",
  ),
);
check(
  good.data?.alerts === 1 && good.data?.holds === 0 && (await owner.call("GET", "/api/console/whatsapp")).data?.held === true,
  "hold: good news from Meta is recorded but does not release the hold by itself",
);
const rel = await owner.call("POST", "/api/console/whatsapp/release");
check(
  rel.status === 200 && rel.data?.released >= 2 && (await owner.call("GET", "/api/console/whatsapp")).data?.held === false,
  "hold: the owner releases it",
  brief(rel),
);
const sR = await invite(adminA, EA, [G.a5.id]);
check(sR.status === 202 && (await settled([(await outOf(G.a5.id)).id]))[0] === "sent", "hold: after the release A sends again", brief(sR));
const flag = await hook(
  envelope({ display_phone_number: "966520998999", event: "FLAGGED", current_limit: "TIER_1K" }, "phone_number_quality_update"),
);
check(
  flag.data?.holds === 1 && (await owner.call("GET", "/api/console/whatsapp")).data?.held === true,
  "hold: a flagged number (low quality) holds too",
);
await owner.call("POST", "/api/console/whatsapp/release");

const use = await owner.call("GET", "/api/console/whatsapp/usage");
const uA = use.data?.rows?.find((r) => r.orgId === ORG.A);
const uB = use.data?.rows?.find((r) => r.orgId === ORG.B);
check(
  uA && uA.marketing === usedA + 2 && uA.total === usedA + 2 && uA.delivered === 1,
  "usage: A's month by category with delivered",
  JSON.stringify(uA),
);
check(uB && uB.marketing === 2 && uB.delivered === 1, "usage: B's month", JSON.stringify(uB));
check(!use.data?.rows?.some((r) => r.orgId === ORG.C), "usage: C (own number) is not in it");
check(
  use.data?.totals?.total ===
    (uA?.total ?? 0) +
      (uB?.total ?? 0) +
      (use.data?.rows ?? []).filter((r) => r.orgId !== ORG.A && r.orgId !== ORG.B).reduce((n, r) => n + r.total, 0),
  "usage: totals add up",
);
check((await owner.call("GET", "/api/console/whatsapp/usage?month=2026-13")).status === 400, "usage: a bad month is refused");
check((await owner.call("GET", "/api/console/whatsapp/usage?month=2020-01")).data?.rows?.length === 0, "usage: another month is empty");
const { displayNumber: sharedNumber, ...stateNoNumber } = (await owner.call("GET", "/api/console/whatsapp")).data ?? {};
check(
  sharedNumber === "966520998999" && !/9665\d{8}/.test(JSON.stringify(use.data) + JSON.stringify(stateNoNumber)),
  "usage: no guest's number in the console's answers (only the shared number's own)",
);

const g6 = G.a6.id;
await hook(textFrom(W(6), "مرحبا"));
const w1 = await invite(adminA, EA, [g6]);
const m6 = await outOf(g6);
await settled([m6.id]);
const sent6 = ((await adminA.call("GET", "/api/check/outbox")).data?.outbox ?? []).find((o) => o.platform && o.to === W(6));
check(
  w1.status === 202 && sent6?.type === "template",
  "window: a number that wrote first (unplaced) still gets a template: its reply reached no organisation",
);
await hook(textFrom(W(6), "متى الموعد؟"));
check(
  (await one(`SELECT count(*) FROM message WHERE org_id = ${q(ORG.A)} AND direction = 'in' AND to_key = '${W(6)}'`)) === 1,
  "window: now its reply is placed with A",
);
await sql(`UPDATE message SET state = 'failed' WHERE id = ${q(m6.id)}`);
const w2 = await invite(adminA, EA, [g6]);
await settled([(await outOf(g6)).id]);
const sent6b = ((await adminA.call("GET", "/api/check/outbox")).data?.outbox ?? []).filter((o) => o.platform && o.to === W(6));
check(
  w2.status === 202 && sent6b[0]?.type === "buttons" && /جهة الفحص أ/.test(sent6b[0]?.body ?? ""),
  "window: inside the window the shared number sends reply buttons, not a template",
  sent6b[0]?.type,
);
check(
  (await one(`SELECT category FROM platform_send WHERE org_id = ${q(ORG.A)} AND to_key = '${W(6)}' ORDER BY created_at DESC LIMIT 1`)) ===
    "service",
  "window: the ledger counts it as a service message",
);

await owner.call("PUT", `/api/console/orgs/${ORG.B}/whatsapp`, { enabled: false });
check(
  (await adminB.call("GET", "/api/channels")).data?.whatsappSender === null,
  "off: B's channel page no longer offers the shared number",
);
check((await invite(adminB, EB, [G.b3.id])).data?.error === "channel_not_connected", "off: B's send is refused (channel_not_connected)");
const lateB = await hook(buttonFrom(W(3), `p1:a:${b3.ref}`, "سأحضر"));
check(
  lateB.status === 200 && (await guestOf(G.b3.id)).status === "confirmed",
  "off: a late button on B's earlier message still lands with B",
);

proof.end();
