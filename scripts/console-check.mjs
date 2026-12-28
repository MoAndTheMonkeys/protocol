import { makeSampleGuests } from "../packages/domain/src/sample.ts";
import { Client, firstValue, localBase, localSql, newPassword } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";
import { totp } from "./lib/totp.cjs";

const BASE = localBase(process.argv[2]);
const sql = localSql(BASE);
const one = (command) => firstValue(sql, command);
const { check, end } = proofs();
const contentType = (r) => r.headers.get("content-type") ?? "";

async function enrolSecondFactor(c, who) {
  const blocked = await c.call("GET", "/api/events");
  check(
    blocked.status === 403 && blocked.data?.error === "two_factor_required",
    `${who}: without the authenticator step, the organisation's routes wait for it`,
    String(blocked.data?.error),
  );
  const en = await c.call("POST", "/api/auth/two-factor/enable", { password: c.password });
  const uri = en.data?.totpURI;
  if (en.status !== 200 || !uri) throw new Error(`two-factor enable ${who}: ${en.status}`);
  const ok = await c.call("POST", "/api/auth/two-factor/verify-totp", { code: totp(uri) });
  check(ok.status === 200, `${who}: turns on the authenticator step`, String(ok.status));
}

async function signUp(email, name) {
  const c = new Client(BASE);
  c.password = newPassword();
  const r = await c.call("POST", "/api/auth/sign-up/email", { email, name, password: c.password });
  check(r.status === 200, `sign up ${email}`, String(r.status));
  return c;
}

const ADMIN_A = "admin-a@console-check.test";
await sql(`DELETE FROM organization WHERE name LIKE 'جهة فحص%'; DELETE FROM "user" WHERE email LIKE '%@console-check.test';`);

const owner = await signUp("owner@console-check.test", "مالك المنصة (فحص)");
const fakeOwner = await signUp("unverified-owner@console-check.test", "منتحل (فحص)");
const support = await signUp("support@console-check.test", "سلمى الاختباري");
const adminA = await signUp(ADMIN_A, "مسؤول الجهة أ (فحص)");
const coordA = await signUp("coord-a@console-check.test", "منسق الجهة أ (فحص)");
const adminB = await signUp("admin-b@console-check.test", "مسؤول الجهة ب (فحص)");
const verifiedAsGoogleWould = ["owner@console-check.test", "support@console-check.test"];
await sql(`UPDATE "user" SET email_verified = 1 WHERE email IN (${verifiedAsGoogleWould.map((e) => `'${e}'`).join(", ")});`);

async function enrolTeam(c, who, email) {
  const me = (await c.call("GET", "/api/me")).data;
  check(
    me?.platformSecondFactorRequired === true,
    `${who}: /api/me asks for the authenticator step before the console`,
    String(me?.platformSecondFactorRequired),
  );
  const blocked = await c.call("GET", "/api/console/me");
  check(
    blocked.status === 403 && blocked.data?.error === "two_factor_required",
    `${who}: the console waits for the authenticator step`,
    String(blocked.data?.error),
  );
  const en = await c.call("POST", "/api/auth/two-factor/enable", { password: c.password });
  const uri = en.data?.totpURI;
  if (en.status !== 200 || !uri) throw new Error(`two-factor enable ${who}: ${en.status}`);
  const ok = await c.call("POST", "/api/auth/two-factor/verify-totp", { code: totp(uri) });
  check(ok.status === 200, `${who}: turns on the authenticator step`, String(ok.status));
  const after = (await c.call("GET", "/api/me")).data;
  const opened = await c.call("GET", "/api/console/me");
  check(
    after?.platformSecondFactorRequired === false && opened.status === 200,
    `${who}: then the console opens`,
    `${after?.platformSecondFactorRequired} ${opened.status}`,
  );
  const fresh = new Client(BASE);
  const si = await fresh.call("POST", "/api/auth/sign-in/email", { email, password: c.password });
  check(
    si.status === 200 && si.data?.twoFactorRedirect === true,
    `${who}: a new password sign-in asks for the code`,
    `${si.status} ${si.data?.twoFactorRedirect}`,
  );
  check((await fresh.call("GET", "/api/console/me")).status === 401, `${who}: no console before the code`);
  const nextPeriodCode = totp(uri, Date.now() + 30_000);
  const v = await fresh.call("POST", "/api/auth/two-factor/verify-totp", { code: nextPeriodCode });
  const v2 = v.status === 200 ? v : await fresh.call("POST", "/api/auth/two-factor/verify-totp", { code: totp(uri) });
  check(
    v2.status === 200 && (await fresh.call("GET", "/api/console/me")).status === 200,
    `${who}: the code opens the console`,
    `${v.status} ${v2.status}`,
  );
}
await enrolTeam(owner, "owner", "owner@console-check.test");
await enrolTeam(support, "support", "support@console-check.test");

{
  const me = (await owner.call("GET", "/api/me")).data;
  check(me?.platform === "owner" && me?.org === null, "owner: /api/me says platform owner, no organisation", `${me?.platform} ${me?.org}`);
  const fake = (await fakeOwner.call("GET", "/api/me")).data;
  check(fake?.platform === null, "an unverified address on the owner list is nobody", String(fake?.platform));
  check((await fakeOwner.call("GET", "/api/console/orgs")).status === 403, "unverified owner: console refused");
  const sme = (await support.call("GET", "/api/me")).data;
  check(sme?.platform === "support", "support: /api/me says support", String(sme?.platform));
  check((await support.call("GET", "/api/console/orgs")).status === 403, "support: cannot list organisations");
  check(
    (await support.call("POST", "/api/console/orgs", { nameAr: "جهة فحص س", adminEmail: "x@console-check.test" })).status === 403,
    "support: cannot create an organisation",
  );
  check((await new Client(BASE).call("GET", "/api/console/orgs")).status === 401, "signed out: console refused");
}

const created = await owner.call("POST", "/api/console/orgs", { nameAr: "جهة فحص أ", nameEn: "Check Org A", adminEmail: ADMIN_A });
check(created.status === 201 && /\/invite\//.test(created.data?.inviteLink ?? ""), "owner: creates organisation A", String(created.status));
check(created.data?.mailed === "skipped", "invitation mail skipped for a .test address", created.data?.mailed);
const orgA = created.data?.id;
const sampleId = created.data?.sampleEventId;
const invA = created.data?.inviteLink?.split("/invite/")[1];
const createdB = await owner.call("POST", "/api/console/orgs", { nameAr: "جهة فحص ب", adminEmail: "admin-b@console-check.test" });
check(createdB.status === 201, "owner: creates organisation B", String(createdB.status));
const invB = createdB.data?.inviteLink?.split("/invite/")[1];
check(
  (await owner.call("POST", "/api/console/orgs", { nameAr: "جهة فحص ج", adminEmail: "owner@console-check.test" })).data?.error ===
    "own_email",
  "owner: cannot invite themselves as a client's admin",
);
check(
  (await owner.call("POST", "/api/console/orgs", { nameAr: " ", adminEmail: "a@console-check.test" })).status === 400,
  "owner: an organisation needs an Arabic name",
);

{
  const list = await owner.call("GET", "/api/console/orgs");
  const a = list.data?.orgs?.find((o) => o.id === orgA);
  check(
    a?.health === "waiting_admin" && a?.members === 0 && a?.pendingInvites === 1 && a?.sampleEvents === 1 && a?.events === 0,
    "owner: A listed, waiting for its admin, with its sample event",
    JSON.stringify(a && { health: a.health, members: a.members, pending: a.pendingInvites, sample: a.sampleEvents, events: a.events }),
  );
  const text = JSON.stringify(list.data);
  const names = makeSampleGuests(7).map((g) => g.name);
  check(!names.some((n) => text.includes(n)), "owner: the organisation list holds no guest name");
  check(!/"(guests?|phone|honorific|position)"/.test(text), "owner: the organisation list holds no guest field");
  check((await owner.call("GET", "/api/events")).status === 403, "owner: cannot list A's events");
  check((await owner.call("GET", `/api/events/${sampleId}/guests`)).status === 403, "owner: cannot read A's sample guests");
  check((await owner.call("GET", `/api/events/${sampleId}`)).status === 403, "owner: cannot read A's report data");
}

{
  const acc = await adminA.call("POST", `/api/invitations/${invA}/accept`);
  check(acc.status === 200 && acc.data?.orgId === orgA, "admin A: accepts the invitation", String(acc.status));
  const me = (await adminA.call("GET", "/api/me")).data;
  check(me?.role === "admin" && me?.org?.id === orgA && me?.platform === null, "admin A: is admin of A and not on our team");
  check(
    me?.eventCount === 0 && me?.settings?.setup?.wizard === null && me?.secondFactorRequired === true,
    "admin A: the first run is due (the sample does not count as an event)",
    JSON.stringify({ events: me?.eventCount, wizard: me?.settings?.setup?.wizard, twoFactor: me?.secondFactorRequired }),
  );
  await enrolSecondFactor(adminA, "admin A");
  const evs = (await adminA.call("GET", "/api/events")).data?.events ?? [];
  const ev = evs[0];
  check(
    evs.length === 1 && ev?.isSample === true && ev?.nameAr.includes("تجريبي"),
    "admin A: one sample event, flagged and marked «تجريبي»",
    ev?.nameAr,
  );
  check(ev?.guestCount === 180, "admin A: the sample has 180 invented guests", String(ev?.guestCount));
  const gs = (await adminA.call("GET", `/api/events/${sampleId}/guests`)).data?.guests ?? [];
  check(
    gs.length === 180 && gs.every((g) => !g.phone && !g.email),
    "admin A: sample guests carry no phone and no email",
    String(gs.length),
  );
  const lib = (await adminA.call("GET", "/api/library")).data;
  const catNames = (lib?.categories ?? []).map((x) => x.name);
  check(
    lib?.kinds?.length === 6 && lib.kinds.some((k) => k.key === "wedding"),
    "admin A: the library holds the six built-in kinds",
    String(lib?.kinds?.length),
  );
  check(
    catNames.length === 4 && ["كبار الشخصيات", "أهل العريس", "أهل العروس", "الأصدقاء والزملاء"].every((n) => catNames.includes(n)),
    "admin A: the library holds the sample's four categories",
    catNames.join("، "),
  );
  check(
    (lib?.categories ?? []).every((x) => lib?.usage?.categories?.[x.id] === 1),
    "admin A: each library category is used by one event (the sample)",
    JSON.stringify(lib?.usage?.categories),
  );
  check(
    JSON.stringify(me?.settings?.statusWords) === "{}" && me?.settings?.tentativeOn === true,
    "admin A: the status words start as the standard ones",
  );
  const linked = await one(
    `SELECT count(*) FROM guest_type t JOIN guest_category c ON c.id = t.category_id AND c.org_id = t.org_id WHERE t.event_id = '${sampleId}' AND t.enabled = 1;`,
  );
  check(linked === 4, "the sample event's categories point at the organisation's library", String(linked));
  const kind = await one(`SELECT kind_id FROM event WHERE id = '${sampleId}';`);
  check(kind === `kind_${orgA}_wedding`, "the sample event is made from the organisation's wedding kind", kind);
  for (const [path, method] of [
    ["/api/console/me", "GET"],
    ["/api/console/orgs", "GET"],
    ["/api/console/support/threads", "GET"],
    ["/api/console/support/unread", "GET"],
    ["/api/console/orgs", "POST"],
  ]) {
    const r = await adminA.call(method, path, method === "POST" ? { nameAr: "جهة فحص د", adminEmail: "d@console-check.test" } : undefined);
    check(r.status === 403, `client admin: ${method} ${path} refused`, String(r.status));
  }
  check(
    (await owner.call("POST", `/api/console/orgs/${orgA}/invitations`, { adminEmail: "late@console-check.test" })).data?.error ===
      "has_members",
    "owner: cannot invite a second admin once A has a team",
  );
}

const inv = await adminA.call("POST", "/api/invitations", { email: "coord-a@console-check.test", role: "coordinator" });
check(
  inv.status === 201 && inv.data?.mailed === "skipped",
  "admin A: invites a coordinator (no mail to a .test address)",
  `${inv.status} ${inv.data?.mailed}`,
);
check((await coordA.call("POST", `/api/invitations/${inv.data?.id}/accept`)).status === 200, "coordinator A: accepts");
check((await adminB.call("POST", `/api/invitations/${invB}/accept`)).status === 200, "admin B: accepts");
await enrolSecondFactor(adminB, "admin B");
check((await coordA.call("DELETE", `/api/events/${sampleId}`)).status === 403, "coordinator A: cannot delete the sample event");
check((await adminB.call("DELETE", `/api/events/${sampleId}`)).status === 404, "admin B: cannot delete A's sample event");

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
let firstMsg;
{
  const r = await adminA.call("POST", "/api/support/messages", {
    body: "السلام عليكم، الاستيراد يتوقف عند الصف العاشر (فحص)",
    topic: "import",
    page: "/e/ev1/import?q=اسم",
    appVersion: "20261205.1100",
    screenshot: PNG,
  });
  firstMsg = r.data?.message;
  check(r.status === 201 && firstMsg?.hasScreenshot === true, "admin A: sends a support message", String(r.status));
  check(firstMsg?.page === "/e/ev1/import", "the page goes without its query string", firstMsg?.page);
  check(firstMsg?.appVersion === "20261205.1100", "the app version goes with it");
  const r2 = await adminA.call("POST", "/api/support/messages", { body: "وأيضا سؤال آخر (فحص)" });
  check(r2.status === 201, "admin A: a second message in the same burst");
  check((await adminA.call("POST", "/api/support/messages", { body: "  " })).status === 400, "an empty message is refused");
  check(
    (await adminA.call("POST", "/api/support/messages", { body: "x", screenshot: "data:text/html;base64,PGI+" })).status === 400,
    "a non-image attachment is refused",
  );
  const mine = (await adminA.call("GET", "/api/support")).data;
  check(mine?.messages?.length === 2, "admin A: sees their two messages", String(mine?.messages?.length));
  check(
    Array.isArray(mine?.team) && mine.team.includes("سلمى"),
    "admin A: sees the support team's first names",
    JSON.stringify(mine?.team),
  );
  const shot = await adminA.call("GET", `/api/support/messages/${firstMsg?.id}/screenshot`);
  check(
    shot.status === 200 && contentType(shot) === "image/png",
    "admin A: their own picture loads as an image",
    `${shot.status} ${contentType(shot)}`,
  );
}

{
  const b = (await adminB.call("GET", "/api/support")).data;
  check(b?.messages?.length === 0, "admin B: sees an empty conversation of their own", String(b?.messages?.length));
  check((await adminB.call("GET", `/api/support/messages/${firstMsg?.id}/screenshot`)).status === 404, "admin B: cannot load A's picture");
  const c = (await coordA.call("GET", "/api/support")).data;
  check(c?.messages?.length === 0, "coordinator A: does not see A's admin's conversation", String(c?.messages?.length));
  check(
    (await coordA.call("GET", `/api/support/messages/${firstMsg?.id}/screenshot`)).status === 404,
    "coordinator A: cannot load A's admin's picture",
  );
  check((await owner.call("GET", "/api/support")).status === 403, "owner (no organisation): the user chat is closed");
}

let threadId;
{
  const list = (await support.call("GET", "/api/console/support/threads")).data?.threads ?? [];
  const th = list.find((x) => x.orgId === orgA);
  threadId = th?.id;
  check(
    th?.orgName === "جهة فحص أ" && th?.unread === 2,
    "support: the inbox shows A's conversation with its organisation",
    JSON.stringify(th && { org: th.orgName, unread: th.unread }),
  );
  check((await support.call("GET", "/api/console/support/unread")).data?.unread >= 1, "support: unread count");
  const t = (await support.call("GET", `/api/console/support/threads/${threadId}`)).data;
  check(
    t?.messages?.length === 2 && t.messages[0].page === "/e/ev1/import" && t.thread.role === "admin",
    "support: reads the messages with page and version",
  );
  const pic = await support.call("GET", `/api/console/support/messages/${firstMsg?.id}/screenshot`);
  check(pic.status === 200 && contentType(pic) === "image/png", "support: opens the attached picture");
  check(
    (await support.call("POST", `/api/console/support/threads/${threadId}/read`, { upTo: t?.messages?.at(-1)?.createdAt })).status === 200,
    "support: marks it read up to the newest message on screen",
  );
  const rep = await support.call("POST", `/api/console/support/threads/${threadId}/messages`, {
    body: "وعليكم السلام، أرسل لنا اسم الملف ونتابع معك (فحص)",
  });
  check(
    rep.status === 201 && rep.data?.message?.authorName === "سلمى",
    "support: replies, signed with the first name only",
    rep.data?.message?.authorName,
  );
  check((await support.call("GET", `/api/events/${sampleId}/guests`)).status === 403, "support: cannot read A's guests");
  check((await support.call("GET", "/api/events")).status === 403, "support: cannot list A's events");
  check(
    (await adminB.call("GET", `/api/console/support/threads/${threadId}`)).status === 403,
    "client admin B: cannot open A's thread in the console",
  );
  check(
    (await adminB.call("POST", `/api/console/support/threads/${threadId}/messages`, { body: "x" })).status === 403,
    "client admin B: cannot reply in A's thread",
  );
}

{
  check((await adminA.call("GET", "/api/support/unread")).data?.unread === 1, "admin A: one unread reply");
  const mine = (await adminA.call("GET", "/api/support")).data;
  const reply = mine?.messages?.at(-1);
  check(reply?.sender === "staff" && reply?.authorName === "سلمى", "admin A: the reply arrives with the first name");
  check(mine?.staffReadAt >= firstMsg?.createdAt, "admin A: their messages show as read");
  check(
    (await adminA.call("POST", "/api/support/read")).status === 400,
    "admin A: a read mark with no time of the newest message shown is refused",
  );
  await adminA.call("POST", "/api/support/read", { upTo: reply?.createdAt });
  check((await adminA.call("GET", "/api/support/unread")).data?.unread === 0, "admin A: read, nothing unread");
}

{
  const g0 = (await adminA.call("GET", `/api/events/${sampleId}/guests`)).data?.guests?.[0];
  const saved = await adminA.call("PATCH", `/api/guests/${g0?.id}`, {
    version: g0?.version,
    changes: { status: "confirmed", notes: "ملاحظة فحص" },
  });
  check(
    saved.status === 200 && saved.data?.guest?.notes === "ملاحظة فحص" && saved.data?.guest?.version === g0?.version + 1,
    "admin A: a sample guest saves as usual",
    String(saved.status),
  );
  const g = saved.data?.guest;
  check((await adminA.call("DELETE", `/api/events/${sampleId}`)).status === 200, "admin A: deletes the sample event");
  check(
    (await adminA.call("PATCH", `/api/guests/${g?.id}`, { version: g?.version, changes: { notes: "x" } })).status === 404,
    "admin A: a guest of the deleted event cannot be changed by id",
  );
  check(((await adminA.call("GET", "/api/events")).data?.events ?? []).length === 0, "admin A: no events left");
  check((await adminA.call("GET", `/api/events/${sampleId}/guests`)).status === 404, "admin A: the deleted event's guests are gone");
  check((await adminA.call("DELETE", `/api/events/${sampleId}`)).status === 404, "admin A: deleting twice is not found");
  for (const [method, path, body] of [
    ["POST", `/api/events/${sampleId}/export`, { phones: false }],
    ["POST", `/api/events/${sampleId}/status`, { action: "close" }],
    ["GET", `/api/events/${sampleId}/messages`],
    ["POST", `/api/events/${sampleId}/invitations`, { channel: "email", guestIds: [g?.id] }],
    ["GET", `/api/events/${sampleId}/config`],
    ["POST", `/api/events/${sampleId}/save-as-kind`, { nameAr: "نوع فحص" }],
    ["POST", `/api/events/${sampleId}/guests`, { name: "ضيف فحص" }],
  ]) {
    const r = await adminA.call(method, path, body);
    check(
      r.status === 404,
      `admin A: deleted event, ${method} ${path.replace(sampleId, ":id")} is not found`,
      `${r.status} ${r.data?.error ?? ""}`,
    );
  }
  check((await adminA.call("GET", "/api/me")).data?.eventCount === 0, "admin A: the first run still counts no event of its own");
  check((await adminA.call("POST", `/api/events/${sampleId}/restore`)).status === 200, "admin A: restores it");
  check((await adminA.call("GET", "/api/events")).data?.events?.[0]?.guestCount === 180, "admin A: the sample is back with its guests");
}

{
  const a = (await owner.call("GET", "/api/console/orgs")).data?.orgs?.find((o) => o.id === orgA);
  check(
    a?.health === "active" && a?.members === 2 && a?.pendingInvites === 0,
    "owner: A now active with two members and no pending invitation",
    JSON.stringify(a && { health: a.health, members: a.members, pending: a.pendingInvites }),
  );
}

{
  const OLDER_MESSAGES = 299;
  const SHOWN = 300;
  const sent = await coordA.call("POST", "/api/support/messages", { body: "سؤال المنسق الأخير (فحص)" });
  const longThread = await one(`SELECT id FROM support_thread WHERE org_id = '${orgA}' AND id != '${threadId}';`);
  await sql(
    `INSERT INTO support_message (id, thread_id, org_id, sender, author_name, body, created_at)
     WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${OLDER_MESSAGES})
     SELECT 'older-' || i, '${longThread}', '${orgA}', 'user', 'فحص', 'رسالة أقدم ' || i, ${sent.data?.message?.createdAt} - 60000 + i FROM n;`,
  );
  const seenBeforeTheReply = (await coordA.call("GET", "/api/support")).data;
  check(
    sent.status === 201 && seenBeforeTheReply?.messages?.length === SHOWN && seenBeforeTheReply.earlier === false,
    "a conversation of exactly 300 messages shows them all, with no note of older ones",
    `${sent.status} ${seenBeforeTheReply?.messages?.length} ${seenBeforeTheReply?.earlier}`,
  );
  const reply = await support.call("POST", `/api/console/support/threads/${longThread}/messages`, { body: "الرد رقم 301 (فحص)" });
  const mine = (await coordA.call("GET", "/api/support")).data;
  check(
    reply.status === 201 &&
      mine?.messages?.length === SHOWN &&
      mine.messages.at(-1)?.id === reply.data?.message?.id &&
      mine.messages[0]?.body === "رسالة أقدم 2" &&
      mine.earlier === true,
    "the 301st message, a reply: the user's view shows the newest 300 ending with it, oldest first, and says older ones exist",
    `${reply.status} ${mine?.messages?.length} ${mine?.messages?.[0]?.body} ${mine?.earlier}`,
  );
  const badge = async () => (await coordA.call("GET", "/api/support/unread")).data?.unread;
  check(mine?.unread === 1 && (await badge()) === 1, "the conversation's unread figure and the badge agree: one unread reply");
  await coordA.call("POST", "/api/support/read", { upTo: seenBeforeTheReply?.messages?.at(-1)?.createdAt });
  check((await badge()) === 1, "a read mark for the screen as it was before the reply leaves the reply unread");
  await coordA.call("POST", "/api/support/read", { upTo: mine?.messages?.at(-1)?.createdAt });
  check(
    (await badge()) === 0 && (await coordA.call("GET", "/api/support")).data?.unread === 0,
    "a read mark up to the reply clears both the badge and the conversation's figure",
  );
  const staffView = (await support.call("GET", `/api/console/support/threads/${longThread}`)).data;
  check(
    staffView?.messages?.length === SHOWN &&
      staffView.messages.at(-1)?.id === reply.data?.message?.id &&
      staffView.messages[0]?.body === "رسالة أقدم 2" &&
      staffView.earlier === true,
    "the 301st message: the support team's view shows the same newest 300",
    `${staffView?.messages?.length} ${staffView?.messages?.[0]?.body} ${staffView?.earlier}`,
  );
}

const alerts = await one(`SELECT count(*) FROM support_message WHERE thread_id = '${threadId}' AND sender = 'user';`);
check(
  alerts === 2 && (await one(`SELECT count(*) FROM support_message WHERE thread_id = '${threadId}' AND org_id = '${orgA}';`)) === 3,
  "two user messages stored, both carrying the organisation",
);

end();
