import { createHmac } from "node:crypto";
import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const VERIFY = process.env.PW_VERIFY_TOKEN ?? "";
const APP_SECRET = process.env.PW_APP_SECRET ?? "";
if (VERIFY.length < 16 || APP_SECRET.length < 16) throw new Error("set PW_VERIFY_TOKEN and PW_APP_SECRET as for whatsapp-held-check.mjs");
const RUN = runId();
const ORG = `org_heldui_${RUN}`;
const sql = localSql(BASE);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const count = async (where) => (await sql(`SELECT count(*) FROM message WHERE org_id = '${ORG}' AND ${where}`))[0][0][0];
async function settle() {
  for (let i = 0; i < 80; i++) {
    if (!(await count("state IN ('queued', 'sending')"))) return;
    await sleep(250);
  }
}

const admin = new Client(BASE);
const { email, password } = await signUp(admin, `heldui-${RUN}-admin@check.example`, "هند المسؤولة");
await makeOrganisation(sql, {
  id: ORG,
  name: "جهة تجريبية",
  slug: `heldui-${RUN}`,
  members: [{ email, role: "admin", memberId: `mem_heldui_${RUN}` }],
});
const t0 = Date.now();
await sql(
  [
    `INSERT INTO branding (org_id, name_ar, name_en, primary_color, secondary_color, updated_at) VALUES ('${ORG}', 'جهة تجريبية', 'Demo Organisation', '#1F4E79', '#C9A227', ${t0});`,
    `INSERT INTO platform_whatsapp_org (org_id, enabled, daily_limit, monthly_limit, updated_at) VALUES ('${ORG}', 1, 500, 5000, ${t0});`,
  ].join(" "),
);
await enrolAuthenticator(admin, password);
await admin.call("PUT", "/api/auto/settings", { quietStart: "00:00", quietEnd: "00:00", dailyLimit: 2000, paused: false });

const RIYADH_OFFSET_MS = 3 * 3600 * 1000;
const day = new Date(Date.now() + 10 * 24 * 3600 * 1000 + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
const { id: E } = await admin.ok("POST", "/api/events", {
  nameAr: "حفل الافتتاح (تجريبي)",
  nameEn: "Opening night (demo)",
  startsOn: day,
  venue: "قاعة المؤتمرات",
  sessions: ["الاستقبال"],
  categories: [{ name: "كبار الشخصيات" }],
});
await admin.call("POST", `/api/events/${E}/consent`, { accepted: true });

const guests = {};
for (const [key, name, phone] of [
  ["twice", "نورة التجريبية", "0520920597"],
  ["sent", "فهد التجريبي", "0520997201"],
  ["off", "هالة التجريبية", "0520910596"],
  ["test", "ليلى التجريبية", "0520997202"],
  ["fresh", "سالم التجريبي", "0520930597"],
]) {
  const { guest } = await admin.ok("POST", `/api/events/${E}/guests`, { name, phone });
  guests[key] = { id: guest.id, name };
}
const TPL = { name: "protocol_invitation", language: "ar" };
await admin.call("POST", `/api/events/${E}/invitations`, {
  channel: "whatsapp",
  guestIds: ["twice", "sent", "off", "test"].map((k) => guests[k].id),
  template: TPL,
});
await settle();

const sign = (raw) => `sha256=${createHmac("sha256", APP_SECRET).update(raw).digest("hex")}`;
const providerId = async (guestId) =>
  (await sql(`SELECT provider_message_id FROM message WHERE guest_id = '${guestId}' AND direction = 'out'`))[0][0][0];
async function metaReportsFailed(guestId, code) {
  const status = {
    id: await providerId(guestId),
    status: "failed",
    timestamp: String(Math.floor(Date.now() / 1000)),
    recipient_id: "x",
    errors: [{ code }],
  };
  const raw = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "1", changes: [{ field: "messages", value: { statuses: [status] } }] }],
  });
  const path = `/api/hooks/whatsapp/platform/${VERIFY}`;
  const { status: hookStatus } = await admin.send("POST", path, raw, "application/json", { "x-hub-signature-256": sign(raw) });
  if (hookStatus !== 200) throw new Error(`hook: ${hookStatus}`);
}
await metaReportsFailed(guests.sent.id, 131049);
await metaReportsFailed(guests.test.id, 130472);

const A_DAY_AND_A_MINUTE_MS = 24 * 3600 * 1000 + 60_000;
const latestHeld = (await sql(`SELECT max(failed_at) FROM message WHERE org_id = '${ORG}' AND error_code = '131049'`))[0][0][0];
await fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent("*/5 * * * *")}&time=${Number(latestHeld) + A_DAY_AND_A_MINUTE_MS}`);
for (let i = 0; i < 60; i++) {
  if ((await count("auto_rule = 'retry'")) >= 2) break;
  await sleep(250);
}
await settle();
await admin.call("POST", `/api/events/${E}/invitations`, { channel: "whatsapp", guestIds: [guests.fresh.id], template: TPL });
await settle();

process.stdout.write(JSON.stringify({ base: BASE, run: RUN, sessions: { admin: admin.jar() }, event: E, guests }));
