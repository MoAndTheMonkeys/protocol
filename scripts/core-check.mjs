import { createHash } from "node:crypto";
import { Client, firstValue, localBase, localSql, makeOrganisation, newPassword } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";
import { totp } from "./lib/totp.cjs";

const BASE = localBase(process.argv[2]);
const sql = localSql(BASE);
const value = (command) => firstValue(sql, command);
const { check, end } = proofs();
const RUN = Date.now().toString(36);
const ORG = `org_v1_${RUN}`;
const EVENT = `ev_v1_${RUN}`;
const ISO_EVENT = `ev_v1_iso_${RUN}`;
let ipSeq = 1;
const NET = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const from = (ip = `${NET}.${(ipSeq++ % 60) + 100}`) => new Client(BASE, { ip });
const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const wrongCode = (uri) => String((Number(totp(uri)) + 500_000) % 1_000_000).padStart(6, "0");

const people = Object.fromEntries(
  ["admin", "manager", "coordinator", "client"].map((role) => [
    role,
    {
      email: `v1-${role}-${RUN}@demo.example`,
      password: newPassword(),
      name: `حساب فحص ${role}`,
    },
  ]),
);
for (const [role, p] of Object.entries(people)) {
  const r = await from().call("POST", "/api/auth/sign-up/email", { email: p.email, password: p.password, name: p.name });
  check(r.status === 200, `sign up the ${role} test account`, String(r.status));
}
const uid = (role) => `(SELECT id FROM "user" WHERE email = ${q(people[role].email)})`;
const now = Date.now();
await makeOrganisation(sql, {
  id: ORG,
  name: "جهة فحص",
  slug: `v1-${RUN}`,
  members: Object.keys(people).map((role) => ({ email: people[role].email, role, memberId: `mem_${role}_${RUN}` })),
});
await makeOrganisation(sql, { id: ORG + "_iso", name: "جهة أخرى", slug: `v1-iso-${RUN}`, members: [] });
await sql(
  [
    `INSERT INTO branding (org_id, name_ar, name_en, primary_color, secondary_color, assistant_enabled, assistant_cap_micros, updated_at) VALUES (${q(ORG)}, 'جهة فحص', 'Check', '#1E3055', '#C8963A', 0, 1000000, ${now});`,
    `INSERT INTO event (id, org_id, name_ar, starts_on, venue, status, created_at, updated_at) VALUES (${q(EVENT)}, ${q(ORG)}, 'فعالية فحص (تجريبي)', '2026-12-24', 'قاعة تجريبية', 'active', ${now}, ${now});`,
    `INSERT INTO event (id, org_id, name_ar, status, created_at, updated_at) VALUES (${q(ISO_EVENT)}, ${q(ORG + "_iso")}, 'فعالية جهة أخرى', 'active', ${now}, ${now});`,
    `INSERT INTO event_session (id, org_id, event_id, name, sort) VALUES (${q(`ses_${RUN}`)}, ${q(ORG)}, ${q(EVENT)}, 'الحفل', 0);`,
    `INSERT INTO guest_type (id, org_id, event_id, name, color, sort) VALUES (${q(`typ_${RUN}`)}, ${q(ORG)}, ${q(EVENT)}, 'الضيوف', '#2F6FB0', 0);`,
    ...[
      ["معالي", "ضيف فحص أول", "0520999101", "يصل مع مرافق، جواله الآخر 0520999199"],
      ["الأستاذ", "ضيف فحص ثان", "0520999102", null],
      [null, "ضيفة فحص ثالثة", "0520999103", "check@demo.example"],
    ].map(
      ([h, name, phone, notes], i) =>
        `INSERT INTO guest (id, org_id, event_id, honorific, name, name_key, position, phone, email, type_id, status, session_id, seats, stars, notes, version, created_at, updated_at) VALUES (${q(`gst_${RUN}_${i}`)}, ${q(ORG)}, ${q(EVENT)}, ${q(h)}, ${q(name)}, ${q(name)}, 'منصب تجريبي', ${q(phone)}, ${q(`guest${i}@demo.example`)}, ${q(`typ_${RUN}`)}, 'not_called', ${q(`ses_${RUN}`)}, ${i + 1}, ${3 - i}, ${q(notes)}, 1, ${now}, ${now});`,
    ),
  ].join(" "),
);

async function signIn(role, ip) {
  const c = from(ip);
  const r = await c.call("POST", "/api/auth/sign-in/email", { email: people[role].email, password: people[role].password });
  return { c, r };
}

console.log("\nsign in");
const { c: admin, r: adminIn } = await signIn("admin");
check(
  adminIn.status === 200 && !adminIn.data?.twoFactorRedirect,
  "admin without the authenticator: password sign-in opens a session",
  String(adminIn.status),
);
const sessionCookie = adminIn.setCookies.find((x) => /session_token=/.test(x)) ?? "";
check(
  /max-age=604800/i.test(sessionCookie),
  "the session cookie lasts 7 days (auth.ts session.expiresIn)",
  sessionCookie.match(/max-age=\d+/i)?.[0] ?? "no max-age",
);
const gs = await admin.call("GET", "/api/auth/get-session");
const days = (new Date(gs.data?.session?.expiresAt).getTime() - Date.now()) / 86_400_000;
check(days > 6.9 && days <= 7.01, "the session itself expires in 7 days", days.toFixed(3));
const me0 = await admin.call("GET", "/api/me");
check(
  me0.data?.secondFactorRequired === true && me0.data?.grants?.length === 0,
  "admin without the authenticator: /api/me says set it up, with no grants",
);
const ev0 = await admin.call("GET", "/api/events");
check(
  ev0.status === 403 && ev0.data?.error === "two_factor_required",
  "admin without the authenticator: every API route refuses",
  `${ev0.status} ${ev0.data?.error}`,
);
const br0 = await admin.call("PUT", "/api/branding", { nameAr: "x", primary: "#1E3055", secondary: "#C8963A" });
check(br0.status === 403, "admin without the authenticator: cannot change the branding", String(br0.status));
const { c: adminOther } = await signIn("admin");
const en = await admin.call("POST", "/api/auth/two-factor/enable", { password: people.admin.password });
check(
  en.status === 200 && String(en.data?.totpURI).startsWith("otpauth://totp/") && en.data?.backupCodes?.length === 10,
  "enable gives an authenticator link and 10 backup codes",
  String(en.status),
);
const enNoPw = await from().call("POST", "/api/auth/two-factor/enable", {});
check(enNoPw.status === 401, "enable needs a signed-in person", String(enNoPw.status));
const uri = en.data.totpURI;
const notYet = await admin.call("GET", "/api/events");
check(notYet.status === 403, "not on until a code from the app is checked", String(notYet.status));
const badEnrol = await admin.call("POST", "/api/auth/two-factor/verify-totp", { code: wrongCode(uri) });
check(badEnrol.status === 401, "a wrong code does not turn it on", String(badEnrol.status));
const okEnrol = await admin.call("POST", "/api/auth/two-factor/verify-totp", { code: totp(uri) });
check(okEnrol.status === 200, "the app's code turns it on", String(okEnrol.status));
const me1 = await admin.call("GET", "/api/me");
check(
  me1.data?.secondFactorRequired === false && me1.data?.user?.twoFactorEnabled === true && me1.data?.grants?.includes("member.manage"),
  "admin with the authenticator: /api/me gives the grants",
);
check((await admin.call("GET", "/api/events")).status === 200, "admin with the authenticator: the API answers");
const otherAfter = await adminOther.call("GET", "/api/me");
check(
  otherAfter.data?.user === null,
  "turning it on signs out the admin's other sessions",
  JSON.stringify(otherAfter.data?.user ?? null).slice(0, 40),
);

const { c: a2, r: a2In } = await signIn("admin");
check(
  a2In.status === 200 && a2In.data?.twoFactorRedirect === true,
  "password sign-in now asks for the second step",
  JSON.stringify(a2In.data).slice(0, 80),
);
check((await a2.call("GET", "/api/me")).data?.user === null, "no session before the second step");
const a2Ok = await a2.call("POST", "/api/auth/two-factor/verify-totp", { code: totp(uri) });
check(
  a2Ok.status === 200 && (await a2.call("GET", "/api/events")).status === 200,
  "the app's code completes the sign-in",
  String(a2Ok.status),
);

const { c: a3 } = await signIn("admin");
const backup = en.data.backupCodes[0];
const b1 = await a3.call("POST", "/api/auth/two-factor/verify-backup-code", { code: backup });
check(
  b1.status === 200 && (await a3.call("GET", "/api/me")).data?.user?.email === people.admin.email,
  "a backup code completes a sign-in",
  String(b1.status),
);
const { c: a4 } = await signIn("admin");
const b2 = await a4.call("POST", "/api/auth/two-factor/verify-backup-code", { code: backup });
check(b2.status === 401, "a used backup code is refused", String(b2.status));

const { c: mgr } = await signIn("manager");
const mEn = await mgr.call("POST", "/api/auth/two-factor/enable", { password: people.manager.password });
const mUri = mEn.data?.totpURI;
const mOn = await mgr.call("POST", "/api/auth/two-factor/verify-totp", { code: totp(mUri) });
check(mOn.status === 200, "a manager can turn the authenticator on too", String(mOn.status));
const { c: ch1 } = await signIn("manager");
const tries = [];
for (let i = 0; i < 6; i++)
  tries.push(
    (await ch1.call("POST", "/api/auth/two-factor/verify-totp", { code: wrongCode(mUri) }, { "cf-connecting-ip": `${NET}.${10 + i}` })).data
      ?.code ?? "",
  );
check(
  tries.slice(0, 5).every((x) => x === "INVALID_CODE") && tries[5] === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE",
  "5 wrong codes end the sign-in challenge",
  tries.join(","),
);
const { c: ch2 } = await signIn("manager");
const more = [];
for (let i = 0; i < 5; i++)
  more.push(
    (await ch2.call("POST", "/api/auth/two-factor/verify-totp", { code: wrongCode(mUri) }, { "cf-connecting-ip": `${NET}.${20 + i}` }))
      .status,
  );
const { c: ch3 } = await signIn("manager");
const locked = await ch3.call("POST", "/api/auth/two-factor/verify-totp", { code: totp(mUri) }, { "cf-connecting-ip": `${NET}.30` });
check(
  locked.status === 429 && locked.data?.code === "ACCOUNT_TEMPORARILY_LOCKED",
  "10 wrong codes in a row lock the account, even against the right code",
  `${more.join(",")} then ${locked.status} ${locked.data?.code}`,
);
const lockedUntil = await value(
  `SELECT locked_until FROM two_factor WHERE user_id = (SELECT id FROM "user" WHERE email = '${people.manager.email}')`,
);
const lockMin = (lockedUntil - Date.now()) / 60000;
check(lockMin > 14 && lockMin <= 15.1, "the lock lasts 15 minutes", lockMin.toFixed(1));
check((await mgr.call("GET", "/api/events")).status === 200, "the manager's session from before the lock still works");

const signInStatuses = [];
for (let i = 0; i < 12; i++)
  signInStatuses.push(
    (
      await from(`${NET}.81`).call("POST", "/api/auth/sign-in/email", {
        email: `rate-${i}-${RUN}@demo.example`,
        password: "wrong-password-x",
      })
    ).status,
  );
check(
  signInStatuses.slice(0, 10).every((x) => x === 401) && signInStatuses.slice(10).every((x) => x === 429),
  "sign-in: 10 tries a minute from one address, then 429",
  signInStatuses.join(","),
);
const { c: ch4 } = await signIn("admin", `${NET}.82`);
const verifyStatuses = [];
for (let i = 0; i < 6; i++)
  verifyStatuses.push((await ch4.call("POST", "/api/auth/two-factor/verify-totp", { code: wrongCode(uri) })).status);
check(
  verifyStatuses.slice(0, 5).every((x) => x === 401) && verifyStatuses[5] === 429,
  "second step: 5 tries a minute from one address, then 429",
  verifyStatuses.join(","),
);
const resetStatuses = [];
for (let i = 0; i < 4; i++)
  resetStatuses.push(
    (
      await from(`${NET}.83`).call("POST", "/api/auth/request-password-reset", {
        email: people.client.email,
        redirectTo: "/reset-password",
      })
    ).status,
  );
check(
  resetStatuses.slice(0, 3).every((x) => x === 200) && resetStatuses[3] === 429,
  "password reset requests: 3 a minute from one address, then 429",
  resetStatuses.join(","),
);
const idTok = await from().call("POST", "/api/auth/sign-in/social", { provider: "google", idToken: { token: "not-a-token" } });
check(
  idTok.status === 400 && idTok.data?.code === "ID_TOKEN_SIGN_IN_OFF",
  "Google sign-in by ID token (no second step) is refused",
  `${idTok.status} ${idTok.data?.code}`,
);

console.log("\npassword throttle per account");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const throttleKey = (email) => createHash("sha256").update(`password-throttle:${email.toLowerCase()}`).digest("hex").slice(0, 40);
const failuresOf = async (email) => (await value(`SELECT failures FROM sign_in_failure WHERE key = '${throttleKey(email)}'`)) ?? 0;
const victim = { email: `v1-throttle-${RUN}@demo.example`, password: newPassword() };
check(
  (await from().call("POST", "/api/auth/sign-up/email", { ...victim, name: "حساب فحص الإبطاء" })).status === 200,
  "sign up the throttle test account",
);
const ownerPhone = from(`${NET}.140`);
const own = await ownerPhone.call("POST", "/api/auth/sign-in/email", victim);
check(
  own.status === 200 && own.setCookies.some((c) => /known_device=/.test(c) && /max-age=2592000/i.test(c) && /httponly/i.test(c)),
  "the owner's phone signs in and is remembered for 30 days",
);
await ownerPhone.call("POST", "/api/auth/sign-out", {});
let addr = 141;
const guess = (email, password = `wrong-${addr}-guess`) =>
  from(`${NET}.${addr++ % 250}`).call("POST", "/api/auth/sign-in/email", { email, password });
const tag = (r) => `${r.status}${r.data?.code === "SIGN_IN_SLOWED" ? "s" : r.data?.code === "PASSWORD_RESET_NEEDED" ? "r" : ""}`;
const seven = [];
for (let i = 0; i < 7; i++) seven.push(tag(await guess(victim.email)));
check(
  seven.join(",") === "401,401,401,401,401,429s,429s",
  "5 wrong passwords from 5 addresses are checked; from the 6th on, any address waits",
  seven.join(","),
);
const rightNew = await guess(victim.email, victim.password);
check(
  rightNew.status === 429 &&
    rightNew.data?.code === "SIGN_IN_SLOWED" &&
    rightNew.data?.retryAfterSeconds > 20 &&
    rightNew.data?.retryAfterSeconds <= 30,
  "during the wait even the right password is refused from a new browser, unchecked",
  `${tag(rightNew)} ${rightNew.data?.retryAfterSeconds}s`,
);
const failuresInWait = await failuresOf(victim.email);
check(failuresInWait === 5, "tries refused during the wait are not counted", String(failuresInWait));
const ghost = `nobody-${RUN}@demo.example`;
const ghostTries = [];
for (let i = 0; i < 6; i++) ghostTries.push(tag(await guess(ghost)));
check(
  ghostTries.join(",") === "401,401,401,401,401,429s",
  "an address with no account gets the same answers (nothing tells it apart)",
  ghostTries.join(","),
);
const back = await ownerPhone.call("POST", "/api/auth/sign-in/email", victim);
check(back.status === 200, "the owner's remembered phone is not held by the wait", tag(back));
const failuresAfterRight = await failuresOf(victim.email);
check(failuresAfterRight === 0, "a correct password clears the account's count", String(failuresAfterRight));
await ownerPhone.call("POST", "/api/auth/sign-out", {});
for (let i = 0; i < 5; i++) await guess(victim.email);
await sleep(31_000);
const afterWait = await guess(victim.email);
const nextOne = await guess(victim.email);
check(
  afterWait.status === 401 &&
    nextOne.data?.code === "SIGN_IN_SLOWED" &&
    nextOne.data?.retryAfterSeconds > 50 &&
    nextOne.data?.retryAfterSeconds <= 60,
  "once the 30 seconds pass the next try is checked, then the wait doubles to a minute",
  `${tag(afterWait)} then ${tag(nextOne)} ${nextOne.data?.retryAfterSeconds}s`,
);
await sql(`UPDATE sign_in_failure SET failures = 4, last_at = ${Date.now()} WHERE key = '${throttleKey(victim.email)}';`);
const burst = await Promise.all(Array.from({ length: 6 }, () => guess(victim.email)));
check(
  burst.filter((r) => r.status === 401).length === 1 &&
    burst.filter((r) => r.data?.code === "SIGN_IN_SLOWED").length === 5 &&
    (await failuresOf(victim.email)) === 5,
  "a burst of tries sent together gets one check, not six",
  burst.map(tag).join(","),
);
await sql(`UPDATE sign_in_failure SET failures = 100, last_at = ${Date.now() - 2 * 3_600_000} WHERE key = '${throttleKey(victim.email)}';`);
const stopped = await guess(victim.email, victim.password);
const stoppedOwn = await ownerPhone.call("POST", "/api/auth/sign-in/email", victim);
check(
  stopped.data?.code === "PASSWORD_RESET_NEEDED" && stoppedOwn.status === 200,
  "after 100 wrong passwords in a row, password sign-in stops, except on the owner's own phone",
  `${tag(stopped)} ${tag(stoppedOwn)}`,
);
const askReset = await from(`${NET}.84`).call("POST", "/api/auth/request-password-reset", {
  email: victim.email,
  redirectTo: "/reset-password",
});
const resetToken = (
  await value(
    `SELECT identifier FROM verification WHERE identifier LIKE 'reset-password:%' AND value = (SELECT id FROM "user" WHERE email = '${victim.email}')`,
  )
)?.slice("reset-password:".length);
const replacement = newPassword();
const reset = await from(`${NET}.84`).call("POST", "/api/auth/reset-password", { token: resetToken, newPassword: replacement });
check(
  askReset.status === 200 && reset.status === 200,
  "the owner sets a new password by mail (forgot password)",
  `${askReset.status} ${reset.status}`,
);
const afterReset = await guess(victim.email, replacement);
check(
  afterReset.status === 200 && (await failuresOf(victim.email)) === 0,
  "the new password signs in: the reset cleared the stop",
  tag(afterReset),
);
const [keys] = await sql("SELECT key FROM sign_in_failure");
check(
  keys.length > 0 && keys.every(([k]) => /^[0-9a-f]{40}$/.test(k)),
  "the throttle table holds hashes, never an address",
  `${keys.length} rows`,
);

const { c: coord } = await signIn("coordinator");
const { c: coordPhone } = await signIn("coordinator");
check(
  (await coord.call("GET", "/api/me")).data?.user && (await coordPhone.call("GET", "/api/me")).data?.user,
  "coordinator: two sessions open",
);
const rv = await coord.call("POST", "/api/auth/revoke-sessions", {});
check(rv.status === 200, "sign out everywhere answers", String(rv.status));
check((await coord.call("GET", "/api/me")).data?.user === null, "sign out everywhere ends this session");
check((await coordPhone.call("GET", "/api/me")).data?.user === null, "sign out everywhere ends the other device's session");
const { c: coord2 } = await signIn("coordinator");
const { c: client } = await signIn("client");

console.log("\nexport");
check((await coord2.call("POST", `/api/events/${EVENT}/export`, { phones: false })).status === 403, "coordinator: may not export");
check((await coord2.call("POST", `/api/events/${EVENT}/export`, { phones: true })).status === 403, "coordinator: may not export phones");
check((await client.call("POST", `/api/events/${EVENT}/export`, { phones: false })).status === 403, "client: may not export");
const exNo = await mgr.call("POST", `/api/events/${EVENT}/export`, { phones: false });
const exNoText = JSON.stringify(exNo.data);
check(
  exNo.status === 200 && exNo.data.rows.length === 3 && !exNo.data.columns.includes("phone") && !exNo.data.columns.includes("email"),
  "manager: export without phones has no phone or email column",
  String(exNo.status),
);
check(
  !/0520999/.test(exNoText) && !/@demo\.example/.test(exNoText),
  "without phones, no number or address is left anywhere, notes included",
);
const exYes = await mgr.call("POST", `/api/events/${EVENT}/export`, { phones: true });
check(
  exYes.status === 200 && exYes.data.columns.includes("phone") && exYes.data.rows.every((r) => /^0520999/.test(r.phone)),
  "manager: export with phones has the phones",
);
check((await admin.call("POST", `/api/events/${EVENT}/export`, { phones: true })).status === 200, "admin: export with phones");
check(
  (await mgr.call("POST", `/api/events/${EVENT}/export`, { phones: true }, { origin: "https://evil.example" })).status === 403,
  "an export from another site is refused",
);
check(
  (await admin.call("POST", `/api/events/${ISO_EVENT}/export`, { phones: true })).status === 404,
  "another organisation's event cannot be exported",
);
const exportLog = (await sql(`SELECT field, new_value FROM activity WHERE event_id = '${EVENT}' AND action = 'export' ORDER BY at`))[0].map(
  ([field, n]) => ({ field, n }),
);
check(
  exportLog.length === 3 &&
    exportLog[0].field === "without_phones" &&
    exportLog[1].field === "with_phones" &&
    exportLog.every((x) => x.n === "3"),
  "each export is in the activity log with its choice",
  JSON.stringify(exportLog.map((x) => x.field)),
);
const feed = await mgr.call("GET", `/api/events/${EVENT}/activity`);
check(feed.data?.activity?.filter((a) => a.action === "export").length === 3, "the team's feed shows the exports");
const clientFeed = await client.call("GET", `/api/events/${EVENT}/activity`);
check(clientFeed.status === 200 && !clientFeed.data.activity.some((a) => a.action === "export"), "the client's feed does not");

console.log("\nclose and archive");
const g0 = (await coord2.call("GET", `/api/events/${EVENT}/guests`)).data.guests.find((g) => g.id === `gst_${RUN}_0`);
check(
  (await coord2.call("POST", `/api/events/${EVENT}/status`, { action: "close" })).status === 403,
  "coordinator: may not close the event",
);
const close = await mgr.call("POST", `/api/events/${EVENT}/status`, { action: "close" });
check(close.status === 200 && close.data.status === "closed", "manager: close the event", String(close.status));
const pClosed = await coord2.call("PATCH", `/api/guests/${g0.id}`, { version: g0.version, changes: { status: "confirmed" } });
check(
  pClosed.status === 409 && pClosed.data?.error === "event_closed",
  "closed: a guest change is refused",
  `${pClosed.status} ${pClosed.data?.error}`,
);
check(
  (await mgr.call("POST", `/api/events/${EVENT}/guests`, { name: "ضيف جديد" })).data?.error === "event_closed",
  "closed: adding a guest is refused",
);
check(
  (await mgr.call("POST", `/api/events/${EVENT}/import`, { rows: [{ name: "ضيف" }] })).data?.error === "event_closed",
  "closed: an import is refused",
);
check(
  (await mgr.call("DELETE", `/api/guests/${g0.id}`, { version: g0.version })).data?.error === "event_closed",
  "closed: a delete is refused",
);
check(
  (await mgr.call("POST", "/api/assistant/find", { eventId: EVENT, request: "أعضاء مجلس تجريبي" })).data?.error === "event_closed",
  "closed: the assistant takes no request for it",
);
check((await coord2.call("GET", `/api/events/${EVENT}/guests`)).data?.guests?.length === 3, "closed: the list still reads");
check(
  (await mgr.call("GET", "/api/events")).data?.events?.find((e) => e.id === EVENT)?.guestCount === 3,
  "the events list counts each event's own guests",
);
check(
  (await client.call("GET", "/api/events")).data?.events?.find((e) => e.id === EVENT)?.status === "closed",
  "closed: still in the events list, marked closed",
);
check((await mgr.call("POST", `/api/events/${EVENT}/export`, { phones: false })).status === 200, "closed: still exports");
check(
  (await mgr.call("POST", `/api/events/${EVENT}/status`, { action: "close" })).status === 409,
  "closed: a second close changes nothing",
);
check((await mgr.call("POST", `/api/events/${EVENT}/status`, { action: "reopen" })).status === 403, "manager: may not reopen");
check(
  (await mgr.call("POST", `/api/events/${EVENT}/status`, { action: "archive" })).data?.status === "archived",
  "manager: archive the closed event",
);
check(
  (await coord2.call("PATCH", `/api/guests/${g0.id}`, { version: g0.version, changes: { status: "confirmed" } })).data?.error ===
    "event_closed",
  "archived: a guest change is refused",
);
check(
  (await admin.call("POST", `/api/events/${ISO_EVENT}/status`, { action: "close" })).status === 404,
  "another organisation's event cannot be closed",
);
const reopen = await admin.call("POST", `/api/events/${EVENT}/status`, { action: "reopen" });
check(reopen.status === 200 && reopen.data.status === "active", "admin: reopen the event", String(reopen.status));
const pOpen = await coord2.call("PATCH", `/api/guests/${g0.id}`, { version: g0.version, changes: { status: "confirmed" } });
check(pOpen.status === 200 && pOpen.data.guest.status === "confirmed", "reopened: the team edits again", String(pOpen.status));
const statusLog = (
  await sql(`SELECT old_value, new_value FROM activity WHERE event_id = '${EVENT}' AND action = 'event_status' ORDER BY at`)
)[0].map(([a, b]) => ({ a, b }));
check(
  statusLog.map((x) => `${x.a}>${x.b}`).join(" ") === "active>closed closed>archived archived>active",
  "each close, archive and reopen is logged",
  statusLog.map((x) => `${x.a}>${x.b}`).join(" "),
);

console.log("\nassistant");
const off = await mgr.call("POST", "/api/assistant/find", { eventId: EVENT, request: "أعضاء مجلس تجريبي" });
check(off.status === 403 && off.data?.error === "assistant_off", "switch off: the API refuses", `${off.status} ${off.data?.error}`);
check(
  (await coord2.call("POST", "/api/assistant/find", { eventId: EVENT, request: "أعضاء مجلس تجريبي" })).status === 403,
  "coordinator: may not use the assistant",
);
const branding = await admin.call("PUT", "/api/branding", {
  nameAr: "جهة فحص",
  nameEn: "Check",
  primary: "#1E3055",
  secondary: "#C8963A",
  logo: null,
  assistantEnabled: true,
});
check(branding.status === 200 && branding.data.branding.assistantEnabled === true, "admin: turn the assistant on", String(branding.status));
const capKept = await value(`SELECT assistant_cap_micros FROM branding WHERE org_id = '${ORG}'`);
check(capKept === 1000000, "saving the branding leaves the cap the platform owner set", String(capKept));
const t0 = Date.now();
await sql(
  `INSERT INTO assistant_request (id, org_id, user_id, kind, request, cost_micros, created_at) VALUES ('ar_${RUN}_1', ${q(ORG)}, ${uid("manager")}, 'find_guests', 'طلب سابق', 600000, ${t0 - 3_600_000});`,
);
const usage1 = await admin.call("GET", "/api/assistant/usage");
check(
  usage1.status === 200 &&
    usage1.data.spentUsd === 0.6 &&
    usage1.data.capUsd === 1 &&
    usage1.data.requests === 1 &&
    usage1.data.enabled === true,
  "admin: the meter shows this month's cost against the cap",
  JSON.stringify(usage1.data),
);
check((await mgr.call("GET", "/api/assistant/usage")).status === 403, "manager: the meter is for admins");
const before = await value(`SELECT count(*) FROM assistant_request WHERE org_id = '${ORG}'`);
const capped = await mgr.call("POST", "/api/assistant/find", { eventId: EVENT, request: "أعضاء مجلس تجريبي" });
check(
  capped.status === 429 && capped.data?.error === "monthly_cap",
  "over the monthly cap the API refuses before any call",
  `${capped.status} ${capped.data?.error}`,
);
const after = await value(`SELECT count(*) FROM assistant_request WHERE org_id = '${ORG}'`);
check(after === before, "a refused request leaves no reservation behind", `${before} then ${after}`);
await sql(`UPDATE branding SET assistant_cap_micros = 5000000 WHERE org_id = ${q(ORG)};`);
await sql(
  `INSERT INTO assistant_request (id, org_id, user_id, kind, request, cost_micros, created_at) VALUES ('ar_${RUN}_old', ${q(ORG)}, ${uid("manager")}, 'find_guests', 'طلب الشهر الماضي', 9000000, ${t0 - 40 * 86_400_000});`,
);
const usage2 = await admin.call("GET", "/api/assistant/usage");
check(usage2.data?.spentUsd === 0.6 && usage2.data?.capUsd === 5, "last month's cost does not count", JSON.stringify(usage2.data));
const within = await mgr.call("POST", "/api/assistant/find", { eventId: EVENT, request: "أعضاء مجلس تجريبي" });
check(
  within.status === 502 && within.data?.error === "upstream",
  "under the cap the request goes on to the model (a fake key here, so upstream fails)",
  `${within.status} ${within.data?.error}`,
);
await sql(`UPDATE branding SET assistant_enabled = 0 WHERE org_id = ${q(ORG)};`);
check(
  (await mgr.call("POST", "/api/assistant/find", { eventId: EVENT, request: "أعضاء مجلس تجريبي" })).data?.error === "assistant_off",
  "switched off again: refused at once",
);

end();
