import { onEventDay } from "../packages/domain/src/index.ts";
import { ACCOUNTS } from "./lib/demo.mjs";
import { Client, localBase } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";
import { keyFromEnv, passSecondStepInApi } from "./lib/totp.cjs";

const BASE = localBase(process.argv[2], "node scripts/demo-check.mjs <local Worker address>");
const EVENT = "ev_demo_wedding";
const { check, end } = proofs();
const visitor = () => new Client(BASE, { ip: null });

async function signIn(email, envName) {
  const password = process.env[envName];
  if (!password) throw new Error(`${envName} is not set`);
  const c = visitor();
  const r = await c.call("POST", "/api/auth/sign-in/email", { email, password });
  check(r.status === 200, `sign in as ${email}`, String(r.status));
  const keyName = envName.replace(/_PASSWORD$/, "_TOTP");
  const second = await passSecondStepInApi((...a) => c.call(...a), r, keyFromEnv(keyName), keyName);
  if (second) check(second.status === 200, `${email}: the authenticator code completes the sign-in`, String(second.status));
  return c;
}

const admin = await signIn("admin@demo.example", "DEMO_ADMIN_PASSWORD");
const manager = await signIn("manager@demo.example", "DEMO_MANAGER_PASSWORD");
const coord = await signIn("coordinator@demo.example", "DEMO_COORDINATOR_PASSWORD");
const door = await signIn("door@demo.example", "DEMO_DOOR_PASSWORD");
const client = await signIn("client@demo.example", "DEMO_CLIENT_PASSWORD");

for (const [c, role] of [
  [admin, "admin"],
  [manager, "manager"],
  [coord, "coordinator"],
  [door, "door"],
  [client, "client"],
]) {
  const me = await c.call("GET", "/api/me");
  check(
    me.data?.role === role && me.data?.org?.id === "org_demo",
    `${role}: /api/me gives the role and the demo organisation`,
    `${me.data?.role} ${me.data?.org?.id}`,
  );
}

const events = await admin.call("GET", "/api/events");
check(Array.isArray(events.data?.events ?? events.data) && JSON.stringify(events.data).includes(EVENT), "admin: the wedding is listed");
const detail = await admin.call("GET", `/api/events/${EVENT}`);
const ev = detail.data?.event;
check(
  ev?.sessions?.length === 3 && ev?.types?.length === 4,
  "event detail has three sessions and four types",
  `${ev?.sessions?.length} sessions, ${ev?.types?.length} types`,
);
const gAdmin = await admin.call("GET", `/api/events/${EVENT}/guests`);
const guests = gAdmin.data?.guests ?? [];
check(guests.length === 180 && guests.every((g) => g.phone), "admin: 180 guests with phones", String(guests.length));
const gClient = await client.call("GET", `/api/events/${EVENT}/guests`);
check(
  gClient.data?.guests?.length === 180 && gClient.data.guests.every((g) => g.phone === null && g.email === null && g.notes === null),
  "client: sees the guests but no phone, email or notes",
);
const gManager = await manager.call("GET", `/api/events/${EVENT}/guests`);
check(
  gManager.data?.guests?.length === 180 && gManager.data.guests.every((g) => g.phone),
  "event manager: 180 guests with phones",
  String(gManager.data?.guests?.length),
);
check((await manager.call("GET", "/api/members")).status === 403, "event manager: may not see members");
const doorEvents = await door.call("GET", "/api/events");
check(doorEvents.status === 200 && JSON.stringify(doorEvents.data).includes(EVENT), "door staff: the wedding is listed");
check((await door.call("GET", `/api/events/${EVENT}/guests`)).status === 403, "door staff: may not read the guest list");
const doorList = await door.call("GET", `/api/events/${EVENT}/door`);
const weddingDay = onEventDay(ev?.startsOn, Date.now());
check(
  weddingDay ? doorList.status !== 403 : doorList.status === 403 && doorList.data?.error === "not_event_day",
  "door staff: the door list opens on the wedding's day only",
  `${doorList.status} ${doorList.data?.error} on ${weddingDay ? "the day" : "another day"}`,
);
const since = await coord.call("GET", `/api/events/${EVENT}/guests?since=${gAdmin.data.serverTime}`);
check(
  since.status === 200 && since.data.full === false && since.data.guests.length === 0,
  "coordinator: live sync with a cursor returns only changes",
  `${since.data?.guests?.length} rows`,
);

const target = guests.find((g) => g.status === "not_called");
const p1 = await coord.call("PATCH", `/api/guests/${target.id}`, { version: target.version, changes: { status: "confirmed", seats: 3 } });
check(
  p1.status === 200 && p1.data.guest.status === "confirmed" && p1.data.guest.version === target.version + 1,
  "coordinator: confirm a guest and set seats",
  String(p1.status),
);
const stale = await admin.call("PATCH", `/api/guests/${target.id}`, { version: target.version, changes: { status: "declined" } });
check(
  stale.status === 409 && stale.data?.current?.status === "confirmed",
  "a stale write gets 409 with the current row",
  String(stale.status),
);
const nameEdit = await coord.call("PATCH", `/api/guests/${target.id}`, { version: p1.data.guest.version, changes: { name: "اسم آخر" } });
check(nameEdit.status === 403 || nameEdit.status === 400, "coordinator: may not edit the name", String(nameEdit.status));
const after = await client.call("GET", `/api/events/${EVENT}/guests?since=${gAdmin.data.serverTime}`);
check(
  after.data?.guests?.some((g) => g.id === target.id && g.status === "confirmed"),
  "the change reaches another account through sync",
);
const back = await admin.call("PATCH", `/api/guests/${target.id}`, {
  version: p1.data.guest.version,
  changes: { status: "not_called", seats: target.seats },
});
check(back.status === 200, "admin: put the guest back", String(back.status));

check(
  (await client.call("PATCH", `/api/guests/${target.id}`, { version: 99, changes: { status: "confirmed" } })).status === 403,
  "client: may not change a guest",
);
check((await coord.call("POST", `/api/events/${EVENT}/import`, { rows: [] })).status === 403, "coordinator: may not import");
check((await coord.call("PUT", "/api/branding", { nameAr: "x" })).status === 403, "coordinator: may not change the branding");
check((await client.call("GET", "/api/members")).status === 403, "client: may not see members");
check((await client.call("GET", "/api/auth/organization/list-members")).status === 404, "client: Better Auth's own team routes are closed");
check(
  (await admin.call("POST", "/api/auth/organization/set-active", { organizationId: "org_iso_check" })).status === 404,
  "admin: Better Auth's own team routes are closed",
);
const meHeaders = await admin.call("GET", "/api/me");
check(
  meHeaders.headers.get("cache-control") === "no-store",
  "API answers are never cached",
  String(meHeaders.headers.get("cache-control")),
);
check((await admin.call("DELETE", `/api/guests/${target.id}`)).status === 400, "a delete without its version is refused");
const staleDel = await admin.call("DELETE", `/api/guests/${target.id}`, { version: target.version });
check(
  staleDel.status === 409 && staleDel.data?.current?.deleted === false,
  "a stale delete gets 409 and the guest stays",
  String(staleDel.status),
);
const victim = guests.find((g) => g.id !== target.id);
const okDel = await admin.call("DELETE", `/api/guests/${victim.id}`, { version: victim.version });
check(okDel.status === 200 && okDel.data?.guest?.deleted === true, "admin: delete a guest with its version", String(okDel.status));
const okRes = await admin.call("POST", `/api/guests/${victim.id}/restore`, { version: okDel.data?.guest?.version });
check(okRes.status === 200 && okRes.data?.guest?.deleted === false, "admin: the undo brings the guest back", String(okRes.status));
const badSession = await coord.call("POST", `/api/events/${EVENT}/guests`, { name: "ضيف فحص الجلسة", sessionId: "ses_not_this_event" });
check(
  badSession.status === 400 && badSession.data?.error === "session_invalid",
  "a guest cannot point at another event's session",
  String(badSession.status),
);

const actA = await admin.call("GET", `/api/events/${EVENT}/activity`);
check((actA.data?.activity?.length ?? 0) > 10, "admin: recent updates feed", String(actA.data?.activity?.length));
const actC = await client.call("GET", `/api/events/${EVENT}/activity`);
check(actC.status === 200, "client: feed answers", String(actC.status));

const imp = await admin.call("POST", `/api/events/${EVENT}/import`, {
  fileName: "check.xlsx",
  mapping: {},
  summary: { read: 2 },
  rows: [
    { honorific: "الأستاذ", name: "ضيف فحص أول", phone: "0520999001", status: "confirmed", seats: 2 },
    { name: "ضيف فحص ثان", phone: "0520999002" },
    { name: guests[1].name, phone: guests[1].phone },
  ],
});
check(
  imp.status === 201 && imp.data.added === 2 && imp.data.skipped?.[0]?.error === "duplicate",
  "admin: import two rows; a guest already on the list is skipped",
  `${imp.status} ${JSON.stringify(imp.data?.skipped)}`,
);
const undo = await admin.call("POST", `/api/imports/${imp.data?.jobId}/undo`, {});
const undo2 = await admin.call("POST", `/api/imports/${imp.data?.jobId}/undo`, {});
check(undo.status === 200 && undo.data.removed === 2 && undo.data.kept === 0, "admin: undo the import", JSON.stringify(undo.data));
const count = await admin.call("GET", `/api/events/${EVENT}/guests`);
check(undo2.status === 409, "a second undo changes nothing", String(undo2.status));
check(
  count.data?.guests?.filter((g) => !g.deleted).length === 180,
  "the list is back to 180",
  String(count.data?.guests?.filter((g) => !g.deleted).length),
);

const mem = await admin.call("GET", "/api/members");
check(
  ACCOUNTS.every((a) => mem.data?.members?.some((m) => m.email === a.email && m.role === a.role)),
  `admin: the ${ACCOUNTS.length} demo members are listed, each with its role`,
  String(mem.data?.members?.length),
);
const inv = await admin.call("POST", "/api/invitations", { email: "check-invite@demo.example", role: "coordinator" });
check(
  inv.status === 201 && String(inv.data?.link).startsWith(`${BASE}/invite/`),
  "admin: invite a coordinator, get a link",
  String(inv.status),
);
const invInfo = await visitor().call("GET", `/api/invitations/${inv.data?.id}`);
check(invInfo.status === 200, "the invitation link opens", String(invInfo.status));
const del = await admin.call("DELETE", `/api/invitations/${inv.data?.id}`);
check(del.status === 200, "admin: cancel the invitation", String(del.status));

for (const [c, who] of [
  [admin, "admin"],
  [manager, "event manager"],
  [coord, "coordinator"],
  [client, "client"],
]) {
  const r = await c.call("GET", "/api/events/ev_iso_check");
  check(r.status === 404, `${who}: another organisation's event is not found`, String(r.status));
  const g = await c.call("GET", "/api/events/ev_iso_check/guests");
  check(g.status === 404, `${who}: another organisation's guests are not found`, String(g.status));
}
const isoList = await admin.call("GET", "/api/events");
check(!JSON.stringify(isoList.data).includes("ev_iso_check"), "admin: the event list holds only its own events");
const isoPatch = await admin.call("PATCH", "/api/guests/gst_iso_check", { version: 1, changes: { status: "confirmed" } });
check(isoPatch.status === 404, "admin: cannot change another organisation's guest", String(isoPatch.status));
const isoDel = await admin.call("DELETE", "/api/guests/gst_iso_check", { version: 1 });
check(isoDel.status === 404, "admin: cannot delete another organisation's guest", String(isoDel.status));
const isoImport = await admin.call("POST", "/api/events/ev_iso_check/import", { rows: [{ name: "x" }] });
check(isoImport.status === 404, "admin: cannot import into another organisation's event", String(isoImport.status));
const isoAct = await admin.call("GET", "/api/events/ev_iso_check/activity");
check(isoAct.status === 404, "admin: cannot read another organisation's activity", String(isoAct.status));

end();
