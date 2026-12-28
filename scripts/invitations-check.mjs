import { Client, localBase } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";
import { keyFromEnv, passSecondStepInApi } from "./lib/totp.cjs";

const BASE = localBase(process.argv[2], "node scripts/invitations-check.mjs <local Worker address>");
const EVENT = "ev_demo_wedding";
const RUN = Date.now().toString(36).slice(-5);
const FAKE_SENDER_FAILS_FOR_GOOD = "0599";
const FAKE_SENDER_RETRIES = "0598";
const { check, end } = proofs();
const newClient = () => new Client(BASE, { ip: null });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function postWithoutOrigin(path, payload, type) {
  const res = await fetch(BASE + path, { method: "POST", headers: { "content-type": type }, body: payload, redirect: "manual" });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text.slice(0, 200);
  }
  return { status: res.status, data, text };
}

async function signIn(who) {
  const email = process.env[`${who}_EMAIL`];
  const password = process.env[`${who}_PASSWORD`];
  if (!email || !password) throw new Error(`${who}_EMAIL and ${who}_PASSWORD are needed`);
  const c = newClient();
  const r = await c.call("POST", "/api/auth/sign-in/email", { email, password });
  check(r.status === 200, `sign in as the ${who.toLowerCase()}`, String(r.status));
  const second = await passSecondStepInApi((...a) => c.call(...a), r, keyFromEnv(`${who}_TOTP`), `${who}_TOTP`);
  if (second) check(second.status === 200, `the ${who.toLowerCase()}: the authenticator code completes the sign-in`, String(second.status));
  return c;
}

const admin = await signIn("ADMIN");
const coord = await signIn("COORD");
const client = await signIn("CLIENT");
const anon = newClient();

check((await coord.call("PUT", "/api/channels/whatsapp", { provider: "fake" })).status === 403, "coordinator: may not connect WhatsApp");
check(
  (await coord.call("POST", `/api/events/${EVENT}/invitations`, { channel: "whatsapp", guestIds: ["x"] })).status === 403,
  "coordinator: may not send invitations",
);
check(
  (await coord.call("POST", `/api/events/${EVENT}/reminders`, { channel: "whatsapp" })).status === 403,
  "coordinator: may not send reminders",
);
check((await coord.call("POST", `/api/events/${EVENT}/consent`, { accepted: true })).status === 403, "coordinator: may not tick consent");
check((await coord.call("GET", `/api/events/${EVENT}/messages`)).status === 200, "coordinator: reads message states");
check((await client.call("GET", `/api/events/${EVENT}/messages`)).status === 403, "client: may not read message states");
check((await client.call("GET", "/api/channels")).status === 403, "client: may not see the senders");
check(
  (await client.call("POST", `/api/events/${EVENT}/invitations`, { channel: "email", guestIds: ["x"] })).status === 403,
  "client: may not send",
);
check(
  (await anon.call("POST", `/api/events/${EVENT}/invitations`, { channel: "email", guestIds: ["x"] })).status === 401,
  "signed out: sending refused",
);

const conn = await admin.call("PUT", "/api/channels/whatsapp", { provider: "fake", mode: "sandbox" });
check(
  conn.status === 200 && conn.data?.webhook === "set",
  "admin: connect the fake WhatsApp sender; the webhook is set at the provider",
  JSON.stringify(conn.data),
);
const outbox0 = await admin.call("GET", "/api/check/outbox");
const hookUrl = outbox0.data?.outbox?.find((o) => o.setWebhook)?.setWebhook ?? "";
const hookPath = hookUrl.replace(BASE, "");
check(
  hookUrl.startsWith(`${BASE}/api/hooks/whatsapp/org_demo/`) && hookPath.split("/").pop().length >= 40,
  "the webhook address is this site's, for this organisation",
);
const channels = await admin.call("GET", "/api/channels");
check(
  channels.status === 200 &&
    channels.data?.whatsapp?.webhookSet === true &&
    !/apiKey|hookSecret|Enc/.test(channels.text) &&
    !channels.text.includes(hookPath.split("/").pop()),
  "the senders list shows no key or webhook secret",
);
const tpl = await admin.call("GET", "/api/channels/whatsapp/templates");
const usable = tpl.data?.templates?.filter((t) => t.usable) ?? [];
check(
  usable.length === 1 && tpl.data.templates.some((t) => !t.usable && t.problem === "template_not_approved"),
  "templates: the approved one is usable, the pending one is not",
  JSON.stringify(tpl.data?.templates?.map((t) => [t.name, t.usable])),
);
check(usable[0]?.namedParams === false, "templates say whether their placeholders are named, for the send screen's preview");
const TEMPLATE = { name: usable[0]?.name, language: usable[0]?.language };
const mailConn = await admin.call("PUT", "/api/channels/email", { provider: "fake", senderName: "جهة تجريبية للدعوات" });
check(mailConn.status === 200 && mailConn.data?.email?.senderName === "جهة تجريبية للدعوات", "admin: set the email sender name");

const n = (i) =>
  `052${RUN.replace(/[^0-9]/g, "")
    .padEnd(3, "1")
    .slice(0, 3)}0${String(i).padStart(3, "0")}`;
async function addGuest(name, extra) {
  const r = await admin.call("POST", `/api/events/${EVENT}/guests`, { name, ...extra });
  if (r.status !== 201) throw new Error(`add guest ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.guest;
}
const A = await addGuest(`ضيف فحص الدعوات أ ${RUN}`, { honorific: "الأستاذ", phone: n(101), email: `inv-a-${RUN}@example.com`, seats: 3 });
const B = await addGuest(`ضيف فحص الدعوات ب ${RUN}`, { phone: n(102), seats: 2 });
const C = await addGuest(`ضيف فحص الدعوات ج ${RUN}`, {
  phone: `0520${RUN.replace(/[^0-9]/g, "")
    .padEnd(2, "1")
    .slice(0, 2)}${FAKE_SENDER_FAILS_FOR_GOOD}`,
});
const D = await addGuest(`ضيف فحص الدعوات د ${RUN}`, {
  phone: `0520${RUN.replace(/[^0-9]/g, "")
    .padEnd(2, "1")
    .slice(0, 2)}${FAKE_SENDER_RETRIES}`,
});
const E = await addGuest(`ضيف فحص الدعوات هـ ${RUN}`, {});
const F = await addGuest(`ضيف فحص الدعوات و ${RUN}`, { phone: n(106), email: `inv-f-${RUN}@example.com` });
const H = await addGuest(`ضيف فحص الدعوات ح ${RUN}`, { phone: n(108) });
const waOf = (g) => "966" + g.phone.slice(1);
const notFailing = [A, B, F, H];

const consent0 = await admin.call("GET", `/api/events/${EVENT}/consent`);
check(
  consent0.status === 200 && consent0.data?.wording?.includes("حصلت على أرقام هؤلاء الضيوف"),
  "the consent wording names the organisation",
);
if (consent0.data?.consent === null) {
  const noConsent = await admin.call("POST", `/api/events/${EVENT}/invitations`, {
    channel: "whatsapp",
    guestIds: [A.id],
    template: TEMPLATE,
  });
  check(
    noConsent.status === 409 && noConsent.data?.error === "consent_required",
    "no message goes out before the consent box is ticked",
    String(noConsent.status),
  );
}
check(
  (await admin.call("POST", `/api/events/${EVENT}/consent`, { accepted: false })).status === 400,
  "consent must be ticked, not assumed",
);
const consent = await admin.call("POST", `/api/events/${EVENT}/consent`, { accepted: true });
check(
  consent.status === 201 && consent.data?.consent?.userName && consent.data.consent.at > 0,
  "admin: tick consent; who and when are kept",
);
check(
  (await admin.call("POST", `/api/events/${EVENT}/invitations`, { channel: "whatsapp", guestIds: [A.id] })).data?.error ===
    "template_required",
  "WhatsApp needs an approved template",
);
check(
  (
    await admin.call("POST", `/api/events/${EVENT}/invitations`, {
      channel: "whatsapp",
      guestIds: [A.id],
      template: { name: "protocol_pending_test" },
    })
  ).data?.error === "template_not_approved",
  "a pending template is refused",
);

const ids = [A, B, C, D, E, F, H].map((g) => g.id);
const send1 = await admin.call("POST", `/api/events/${EVENT}/invitations`, { channel: "whatsapp", guestIds: ids, template: TEMPLATE });
check(
  send1.status === 202 && send1.data?.queued === 6 && send1.data.skipped?.length === 1 && send1.data.skipped[0].reason === "no_phone",
  "send: six queued, the guest without a phone skipped",
  JSON.stringify(send1.data),
);
const send2 = await admin.call("POST", `/api/events/${EVENT}/invitations`, {
  channel: "whatsapp",
  guestIds: notFailing.map((g) => g.id),
  template: TEMPLATE,
});
check(
  send2.status === 202 && send2.data?.queued === 0 && send2.data.skipped.filter((s) => s.reason === "already_sent").length === 4,
  "sending again is idempotent: nothing queued twice",
  JSON.stringify(send2.data),
);
const sends1 = (await admin.call("GET", `/api/events/${EVENT}/sends`)).data?.sends ?? [];
check(
  sends1.some(
    (x) =>
      x.id === send1.data?.batchId &&
      x.state === "done" &&
      x.queued === 6 &&
      x.skipped === 1 &&
      x.kind === "invitation" &&
      x.channel === "whatsapp" &&
      x.createdBy,
  ),
  "each send is listed with its counts and who sent it",
  JSON.stringify(sends1.slice(0, 2)),
);
check((await coord.call("GET", `/api/events/${EVENT}/sends`)).status === 200, "coordinator: reads the sends list");
check((await client.call("GET", `/api/events/${EVENT}/sends`)).status === 403, "client: may not read the sends list");

async function messages() {
  const r = await admin.call("GET", `/api/events/${EVENT}/messages`);
  return r.data;
}
const outOf = (m, g, kind = "invitation", channel = "whatsapp") =>
  m.messages.find((x) => x.guestId === g.id && x.kind === kind && x.channel === channel);
let m;
for (let i = 0; i < 30; i++) {
  m = await messages();
  const done =
    notFailing.every((g) => outOf(m, g)?.state === "sent") && outOf(m, C)?.state === "failed" && (outOf(m, D)?.attempts ?? 0) >= 1;
  if (done) break;
  await sleep(2000);
}
check(
  notFailing.every((g) => outOf(m, g)?.state === "sent" && outOf(m, g).sentAt),
  "the queue sent four invitations",
  JSON.stringify(notFailing.map((g) => outOf(m, g)?.state)),
);
check(
  notFailing.every((g) => outOf(m, g)?.batchId === send1.data?.batchId),
  "each message carries the send it went out in",
);
check(
  outOf(m, C)?.state === "failed" && outOf(m, C).errorCode === "131026",
  "a permanent failure keeps the provider's code only",
  JSON.stringify(outOf(m, C)),
);
check(
  (outOf(m, D)?.attempts ?? 0) >= 1 && outOf(m, D).errorCode === "http_503" && outOf(m, D).state !== "sent",
  "a 5xx is retried, with its code on the message",
  JSON.stringify(outOf(m, D)),
);

const outbox = (await admin.call("GET", "/api/check/outbox")).data?.outbox ?? [];
const sentTo = (g, type) => outbox.find((o) => o.channel === "whatsapp" && o.to === waOf(g) && o.type === type);
const tA = sentTo(A, "template");
const body = tA?.components?.find((c) => c.type === "body")?.parameters?.map((p) => p.text) ?? [];
check(
  body[0] === `الأستاذ ${A.name}` && body[1] === "حفل زفاف (تجريبي)" && body[2]?.startsWith(`${BASE}/a/`),
  "template: guest name with honorific, event name, answer link",
  JSON.stringify(body.slice(0, 2)),
);
const payloads = tA?.components?.filter((c) => c.sub_type === "quick_reply").map((c) => c.parameters[0].payload) ?? [];
check(
  payloads.length === 3 &&
    payloads.every((p) => /^p1:[ads]:[A-Za-z0-9_-]{16,64}$/.test(p)) &&
    !payloads.some((p) => p.includes(A.id) || p.includes(A.phone.slice(1))),
  "template buttons carry the meaning and an opaque reference only",
  JSON.stringify(payloads.map((p) => p.slice(0, 5))),
);
const refA = payloads[0]?.split(":")[2];
const tokenA = body[2]?.split("/a/")[1];

const page = await anon.call("GET", `/api/answer/${tokenA}`);
check(
  page.status === 200 &&
    page.data?.event?.name === "حفل زفاف (تجريبي)" &&
    page.data?.organisation?.primary &&
    page.data?.guest?.name === A.name &&
    page.data.guest.honorific === "الأستاذ" &&
    page.data.guest.seatsMax === 3,
  "answer page: event, organisation look, the guest's honorific and name",
);
check(
  !page.text.includes(A.phone) &&
    !page.text.includes(A.phone.slice(1)) &&
    !page.text.includes(A.email) &&
    !page.text.includes(B.name) &&
    !page.text.includes(A.id),
  "answer page: no phone, no email, no other guest",
);
check((await anon.call("GET", `/api/answer/${"x".repeat(32)}`)).status === 404, "an unknown link is not found");
check(
  (await anon.call("POST", `/api/answer/${tokenA}`, { answer: "attend", seats: 4 })).data?.error === "seats_out_of_range",
  "seats above what was offered are refused",
);
check(
  (await newClient().call("POST", `/api/answer/${tokenA}`, { answer: "decline" }, { origin: "https://evil.example" })).status === 403,
  "an answer from another site is refused",
);
const ans = await anon.call("POST", `/api/answer/${tokenA}`, { answer: "attend", seats: 2 });
check(
  ans.status === 200 && ans.data?.answer === "attend" && ans.data.seats === 2,
  "the guest confirms with 2 of 3 seats",
  JSON.stringify(ans.data),
);
const guestsNow = async () => (await admin.call("GET", `/api/events/${EVENT}/guests`)).data.guests;
let gs = await guestsNow();
const A1 = gs.find((g) => g.id === A.id);
check(
  A1.status === "confirmed" &&
    A1.seats === 2 &&
    A1.version === A.version + 1 &&
    A1.honorific === "الأستاذ" &&
    A1.email === A.email &&
    A1.answerVia === "link",
  "the status changed by itself, other fields kept, version moved",
);
const feed = (await admin.call("GET", `/api/events/${EVENT}/activity?limit=100`)).data.activity;
check(
  feed.some(
    (a) =>
      a.guestId === A.id && a.field === "status" && a.newValue === "confirmed" && a.via === "link" && a.userName === `الأستاذ ${A.name}`,
  ),
  "the activity log names the guest and the channel",
);
const clientFeed = (await client.call("GET", `/api/events/${EVENT}/activity?limit=100`)).data.activity;
check(
  clientFeed.some((a) => a.guestId === A.id && a.field === "status" && a.newValue === "confirmed"),
  "the client's recent updates show the answer",
);

const wrap = (value) => ({ object: "whatsapp_business_account", entry: [{ id: "WABA", changes: [{ field: "messages", value }] }] });
const hook = (payload, path = hookPath) => postWithoutOrigin(path, JSON.stringify(payload), "application/json");
const ts = () => String(Math.floor(Date.now() / 1000));
check((await hook(wrap({}), hookPath.replace(/[^/]+$/, "x".repeat(43)))).status === 404, "a wrong webhook secret is not found");
check(
  (await hook(wrap({}), hookPath.replace("/org_demo/", "/org_iso_check/"))).status === 404,
  "another organisation's webhook address with this secret is not found",
);

const outB = sentTo(B, "template");
const refB = outB.components.find((c) => c.sub_type === "quick_reply").parameters[0].payload.split(":")[2];
const pidB = outB.result.providerMessageId;
const st = await hook(
  wrap({
    statuses: [
      { id: pidB, status: "delivered", timestamp: ts(), recipient_id: waOf(B) },
      { id: pidB, status: "read", timestamp: ts(), recipient_id: waOf(B) },
    ],
  }),
);
check(st.status === 200 && st.data?.statuses === 2, "delivery and read marks are taken");
const btnB = await hook(
  wrap({
    messages: [
      {
        from: waOf(B),
        id: `wamid.in.b.${RUN}`,
        timestamp: ts(),
        type: "interactive",
        interactive: { type: "button_reply", button_reply: { id: `p1:d:${refB}`, title: "أعتذر" } },
      },
    ],
  }),
);
check(btnB.status === 200 && btnB.data?.replies === 1, "an interactive button reply is taken");
const dup = await hook(
  wrap({
    messages: [
      {
        from: waOf(B),
        id: `wamid.in.b.${RUN}`,
        timestamp: ts(),
        type: "interactive",
        interactive: { type: "button_reply", button_reply: { id: `p1:d:${refB}`, title: "أعتذر" } },
      },
    ],
  }),
);
check(dup.data?.replies === 0, "the same reply delivered twice counts once");
const refH = sentTo(H, "template")
  .components.find((c) => c.sub_type === "quick_reply")
  .parameters[0].payload.split(":")[2];
await hook(
  wrap({
    messages: [
      { from: waOf(H), id: `wamid.in.h1.${RUN}`, timestamp: ts(), type: "button", button: { payload: `p1:a:${refH}`, text: "سأحضر" } },
    ],
  }),
);
const refF = sentTo(F, "template")
  .components.find((c) => c.sub_type === "quick_reply")
  .parameters[0].payload.split(":")[2];
await hook(
  wrap({
    messages: [
      {
        from: waOf(A),
        id: `wamid.in.f1.${RUN}`,
        timestamp: ts(),
        type: "interactive",
        interactive: { type: "button_reply", button_reply: { id: `p1:a:${refF}`, title: "سأحضر" } },
      },
    ],
  }),
);
await hook(
  wrap({
    messages: [{ from: waOf(A), id: `wamid.in.a1.${RUN}`, timestamp: ts(), type: "text", text: { body: "سأحضر إن شاء الله ومعي اثنان" } }],
  }),
);
await hook(
  wrap({
    messages: [
      {
        from: "966520999999",
        id: `wamid.in.iso.${RUN}`,
        timestamp: ts(),
        type: "interactive",
        interactive: { type: "button_reply", button_reply: { id: "p1:a:isocheckref0000000001", title: "سأحضر" } },
      },
    ],
  }),
);

gs = await guestsNow();
const g = (x) => gs.find((y) => y.id === x.id);
check(
  g(B).status === "declined" && g(B).seats === 2 && g(B).answerVia === "whatsapp",
  "B declined by button; seats kept; answer via WhatsApp",
);
check(g(H).status === "confirmed" && g(H).answerVia === "whatsapp", "H confirmed by the template's quick reply");
check(g(F).status === "not_called" && g(F).needsCall === true, "F's button from another number changed nothing and needs a caller");
check(
  g(A).status === "confirmed" && g(A).seats === 2 && g(A).needsCall === true,
  "A's free text needs a caller; the status was not guessed",
);
m = await messages();
check(
  outOf(m, B).state === "answered" && outOf(m, B).deliveredAt && outOf(m, B).readAt && outOf(m, B).answeredAt,
  "B's message: delivered, read, then answered",
);
check(
  m.replies.some((r) => r.guestId === A.id && r.meaning === "unclear" && r.body.includes("اثنان")),
  "the replies are kept for the caller with their meaning",
);
const iso = await anon.call("GET", "/api/answer/isocheck-token-local-only-0001");
check(
  iso.status === 200 && iso.data?.guest?.answer === null && iso.data?.event?.name === "فعالية جهة أخرى (فحص)",
  "isolation: the foreign organisation's guest was not answered through this webhook",
);

await hook(wrap({ messages: [{ from: waOf(F), id: `wamid.in.f2.${RUN}`, timestamp: ts(), type: "text", text: { body: "إيقاف" } }] }));
m = await messages();
check(m.doNotMessage.includes(F.id), "a stop word sets do not message");
const mailF = await admin.call("POST", `/api/events/${EVENT}/invitations`, { channel: "email", guestIds: [F.id] });
check(
  mailF.status === 202 && mailF.data?.queued === 0 && mailF.data.skipped[0]?.reason === "do_not_message",
  "the stop holds on every channel: F's email is skipped",
  JSON.stringify(mailF.data),
);

const K = await addGuest(`ضيف فحص الدعوات ك ${RUN}`, { phone: n(111) });
await admin.call("POST", `/api/events/${EVENT}/invitations`, { channel: "whatsapp", guestIds: [K.id], template: TEMPLATE });
for (let i = 0; i < 15 && outOf(await messages(), K)?.state !== "sent"; i++) await sleep(2000);
await hook(
  wrap({ messages: [{ from: waOf(K), id: `wamid.in.k1.${RUN}`, timestamp: ts(), type: "text", text: { body: "متى يبدأ الحفل؟" } }] }),
);
const rem = await admin.call("POST", `/api/events/${EVENT}/reminders`, { channel: "whatsapp", template: TEMPLATE });
check(
  rem.status === 202 && rem.data?.queued >= 1 && rem.data.skipped.some((s) => s.guestId === F.id && s.reason === "do_not_message"),
  "reminders: queued for invited guests who have not answered; stopped guests skipped",
  JSON.stringify(rem.data),
);
for (let i = 0; i < 15 && outOf(await messages(), K, "reminder")?.state !== "sent"; i++) await sleep(2000);
m = await messages();
check(!outOf(m, A, "reminder") && !outOf(m, B, "reminder") && !outOf(m, H, "reminder"), "reminders skip guests who answered");
const remK = ((await admin.call("GET", "/api/check/outbox")).data?.outbox ?? []).find(
  (o) => o.channel === "whatsapp" && o.to === waOf(K) && o.type === "buttons",
);
check(
  remK?.buttons?.length === 2 &&
    remK.buttons[0].title === "سأحضر" &&
    remK.buttons[1].title === "أعتذر" &&
    remK.buttons.every((b) => /^p1:[ad]:/.test(b.id)) &&
    remK.body.startsWith("تذكير من"),
  "inside the 24 hour window the reminder has two reply buttons",
  JSON.stringify(remK?.buttons),
);
const rem2 = await admin.call("POST", `/api/events/${EVENT}/reminders`, { channel: "whatsapp", template: TEMPLATE });
check(
  rem2.status === 202 && rem2.data?.skipped?.some((s) => s.guestId === K.id && s.reason === "already_sent"),
  "a second reminder the same day is not sent",
  JSON.stringify(rem2.data),
);
const L = await addGuest(`ضيف فحص الدعوات ل ${RUN}`, { phone: n(112) });
const M = await addGuest(`ضيف فحص الدعوات م ${RUN}`, { phone: n(113) });
await admin.call("POST", `/api/events/${EVENT}/invitations`, { channel: "whatsapp", guestIds: [L.id, M.id], template: TEMPLATE });
for (let i = 0; i < 15 && !(outOf(await messages(), L)?.state === "sent" && outOf(await messages(), M)?.state === "sent"); i++)
  await sleep(2000);
const remL = await admin.call("POST", `/api/events/${EVENT}/reminders`, { channel: "whatsapp", template: TEMPLATE, guestIds: [L.id] });
m = await messages();
check(
  remL.status === 202 && remL.data?.queued === 1 && !outOf(m, M, "reminder"),
  "a reminder to chosen guests goes to them only",
  JSON.stringify(remL.data),
);

const mailA = await admin.call("POST", `/api/events/${EVENT}/invitations`, { channel: "email", guestIds: [A.id] });
check(mailA.status === 202 && mailA.data?.queued === 1, "email invitation queued", JSON.stringify(mailA.data));
for (let i = 0; i < 15 && outOf(await messages(), A, "invitation", "email")?.state !== "sent"; i++) await sleep(2000);
const mailOut = ((await admin.call("GET", "/api/check/outbox")).data?.outbox ?? []).find((o) => o.channel === "email" && o.to === A.email);
check(
  mailOut?.button?.url?.startsWith(`${BASE}/a/`) &&
    mailOut.footer?.url?.endsWith("?stop=1") &&
    mailOut.headers?.["List-Unsubscribe-Post"] === "List-Unsubscribe=One-Click",
  "the email carries the answer link, a stop link and one-click unsubscribe",
);
const tokenMail = mailOut?.button?.url?.split("/a/")[1];
const oneClick = await postWithoutOrigin(
  `/api/answer/${tokenMail}/stop`,
  "List-Unsubscribe=One-Click",
  "application/x-www-form-urlencoded",
);
check(
  oneClick.status === 200 && (await messages()).doNotMessage.includes(A.id),
  "one-click unsubscribe from the mail service (no Origin) stops every channel",
);

await admin.call("PUT", "/api/channels/email", { provider: "resend", senderName: "جهة تجريبية للدعوات" });
const R = await addGuest(`ضيف فحص البريد ${RUN}`, { email: `test+inv-${RUN}@example.com` });
const G = await addGuest(`ضيف فحص الحاجز ${RUN}`, { email: `guard-check-${RUN}@example.com` });
await admin.call("POST", `/api/events/${EVENT}/invitations`, { channel: "email", guestIds: [R.id, G.id] });
for (let i = 0; i < 15; i++) {
  m = await messages();
  if (["sent", "failed"].includes(outOf(m, R, "invitation", "email")?.state) && outOf(m, G, "invitation", "email")?.state === "failed")
    break;
  await sleep(2000);
}
check(
  outOf(m, R, "invitation", "email")?.state === "failed" && outOf(m, R, "invitation", "email").errorCode === "mail_not_configured",
  "the staging mail guard lets an allowed address through to the mail service, which has no key here",
  JSON.stringify(outOf(m, R, "invitation", "email")),
);
check(
  outOf(m, G, "invitation", "email")?.state === "failed" && outOf(m, G, "invitation", "email").errorCode === "address_not_allowed_here",
  "the staging mail guard holds back mail to any other address",
);

const rev = await admin.call("POST", `/api/guests/${A.id}/answer-links/revoke`, {});
check(rev.status === 200 && rev.data?.revoked >= 1, "admin: revoke a guest's answer links");
check((await anon.call("GET", `/api/answer/${tokenA}`)).status === 404, "a revoked link is not found");
const clearCall = (needsCallAt) => coord.call("POST", `/api/guests/${A.id}/needs-call/clear`, { needsCallAt });
const callOfA = (await messages()).needsCall[A.id];
check((await clearCall(callOfA - 1)).data?.error === "call_changed", "coordinator: an older mark does not clear the needs-a-caller flag");
check((await clearCall(callOfA)).status === 200, "coordinator: clear the needs-a-caller flag");
check((await client.call("POST", `/api/guests/${F.id}/needs-call/clear`, {})).status === 403, "client: may not clear it");
const codes = [];
const junk = "r".repeat(30) + RUN;
for (let i = 0; i < 12; i++) codes.push((await anon.call("POST", `/api/answer/${junk}`, { answer: "attend" })).status);
check(codes.includes(429), "the answer page is rate limited", codes.join(","));

const CLOSED_TOKEN = "closedcheck-token-local-only-0001";
const closedPage = await anon.call("GET", `/api/answer/${CLOSED_TOKEN}`);
check(
  closedPage.status === 200 && closedPage.data?.closed === true && closedPage.data?.event?.name === "فعالية مغلقة (فحص)",
  "a closed event's answer page says it is closed",
  JSON.stringify(closedPage.data?.closed),
);
check(
  (await anon.call("GET", "/api/answer/isocheck-token-local-only-0001")).data?.closed === false,
  "an open event's answer page is not closed",
);
const closedAns = await anon.call("POST", `/api/answer/${CLOSED_TOKEN}`, { answer: "attend", seats: 1 });
check(
  closedAns.status === 409 && closedAns.data?.error === "event_closed",
  "a closed event takes no answers",
  JSON.stringify(closedAns.data),
);
const closedGuest = (await admin.call("GET", "/api/events/ev_closed_check/guests")).data?.guests?.[0];
check(
  closedGuest?.status === "not_called" && closedGuest?.version === 1,
  "the closed event's guest was not changed",
  JSON.stringify(closedGuest?.status),
);
await admin.call("POST", "/api/events/ev_closed_check/consent", { accepted: true });
const closedSend = await admin.call("POST", "/api/events/ev_closed_check/invitations", {
  channel: "whatsapp",
  guestIds: ["gst_closed_check"],
  template: TEMPLATE,
});
check(
  closedSend.status === 409 && closedSend.data?.error === "event_closed",
  "a closed event takes no sends",
  JSON.stringify(closedSend.data),
);

check(
  (
    await admin.call("POST", `/api/events/${EVENT}/invitations`, {
      channel: "whatsapp",
      guestIds: [K.id],
      template: TEMPLATE,
      runAt: Date.now() - 1000,
    })
  ).data?.error === "run_at_past",
  "a set time in the past is refused",
);
check(
  (
    await admin.call("POST", `/api/events/${EVENT}/invitations`, {
      channel: "whatsapp",
      guestIds: [K.id],
      template: TEMPLATE,
      runAt: Date.now() + 61 * 24 * 3600 * 1000,
    })
  ).data?.error === "run_at_too_far",
  "a set time beyond 60 days is refused",
);
const S1 = await addGuest(`ضيف فحص الجدولة أ ${RUN}`, { phone: n(121) });
const S2 = await addGuest(`ضيف فحص الجدولة ب ${RUN}`, { phone: n(122) });
const later = await admin.call("POST", `/api/events/${EVENT}/invitations`, {
  channel: "whatsapp",
  guestIds: [S1.id],
  template: TEMPLATE,
  runAt: Date.now() + 3 * 3600 * 1000,
});
check(
  later.status === 202 && later.data?.scheduled?.id && !outOf(await messages(), S1),
  "a send at a set time is scheduled, not sent",
  JSON.stringify(later.data),
);
let sendsNow = (await admin.call("GET", `/api/events/${EVENT}/sends`)).data?.sends ?? [];
check(
  sendsNow.some((x) => x.id === later.data?.scheduled?.id && x.state === "scheduled" && x.guests === 1 && x.runAt > Date.now()),
  "the scheduled send is listed with its time and guests",
);
check(
  (await coord.call("POST", `/api/events/${EVENT}/sends/${later.data?.scheduled?.id}/cancel`, {})).status === 403,
  "coordinator: may not cancel a scheduled send",
);
check(
  (await admin.call("POST", `/api/events/${EVENT}/sends/${later.data?.scheduled?.id}/cancel`, {})).status === 200,
  "admin: cancel a scheduled send",
);
check(
  (await admin.call("POST", `/api/events/${EVENT}/sends/${later.data?.scheduled?.id}/cancel`, {})).status === 404,
  "a cancelled send cannot be cancelled again",
);
const soon = await admin.call("POST", `/api/events/${EVENT}/invitations`, {
  channel: "whatsapp",
  guestIds: [S2.id],
  template: TEMPLATE,
  runAt: Date.now() + 65 * 1000,
});
check(soon.status === 202 && soon.data?.scheduled?.id, "a send set for a minute from now is scheduled", JSON.stringify(soon.data));

check(
  (await admin.call("GET", "/api/events/ev_iso_check/messages")).status === 404,
  "isolation: another organisation's messages are not found",
);
check(
  (await admin.call("POST", "/api/events/ev_iso_check/invitations", { channel: "email", guestIds: ["gst_iso_check"] })).status === 404,
  "isolation: cannot send for another organisation's event",
);
check(
  (await admin.call("POST", `/api/events/${EVENT}/invitations`, { channel: "email", guestIds: ["gst_iso_check"] })).data?.error ===
    "guests_invalid",
  "isolation: cannot send to another organisation's guest",
);
check(
  (await admin.call("POST", "/api/guests/gst_iso_check/answer-links/revoke", {})).status === 404,
  "isolation: cannot revoke another organisation's answer links",
);
check(
  (await admin.call("POST", "/api/guests/gst_iso_check/needs-call/clear", {})).status === 404,
  "isolation: cannot touch another organisation's guest flags",
);
check(
  (await admin.call("POST", "/api/events/ev_iso_check/consent", { accepted: true })).status === 404,
  "isolation: cannot tick consent for another organisation",
);
check(
  (await anon.call("GET", "/api/answer/isocheck-token-local-only-0001")).status === 200,
  "isolation: the foreign link still works and was not revoked",
);
const box = (await admin.call("GET", "/api/check/outbox")).data?.outbox ?? [];
check(!JSON.stringify(box).includes("966520999999"), "isolation: the outbox holds only this organisation's sends");
check((await admin.call("GET", "/api/events/ev_iso_check/sends")).status === 404, "isolation: another organisation's sends are not found");

console.log("waiting for the send to fall due, then running the scheduled handler by hand");
await sleep(Math.max(0, (soon.data?.scheduled?.runAt ?? Date.now()) - Date.now() + 2000));
await fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent("*/5 * * * *")}`);
let done = null;
for (let i = 0; i < 28; i++) {
  const list = (await admin.call("GET", `/api/events/${EVENT}/sends`)).data?.sends ?? [];
  done = list.find((x) => x.id === soon.data?.scheduled?.id);
  if (done?.state === "done") break;
  await sleep(15000);
}
for (let i = 0; i < 10 && outOf(await messages(), S2)?.state !== "sent"; i++) await sleep(2000);
check(
  done?.state === "done" && done.queued === 1 && outOf(await messages(), S2)?.state === "sent",
  "the scheduled handler sent the scheduled send when it was due",
  JSON.stringify(done),
);
const cancelled = ((await admin.call("GET", `/api/events/${EVENT}/sends`)).data?.sends ?? []).find(
  (x) => x.id === later.data?.scheduled?.id,
);
check(cancelled?.state === "cancelled" && !outOf(await messages(), S1), "the cancelled send never went");

end();
