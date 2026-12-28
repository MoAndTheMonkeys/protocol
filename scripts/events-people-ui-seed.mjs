import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const base = localBase(process.argv[2]);
const run = runId();
const org = `org_evpeople_${run}`;
const now = Date.now();
const RIYADH_OFFSET_MS = 3 * 3_600_000;
const day = (offset) => new Date(now + RIYADH_OFFSET_MS + offset * 86_400_000).toISOString().slice(0, 10);
const d1 = (await (await fetch(`${base}/cdn-cgi/local/explorer/api/d1/database`)).json()).result.find((db) => db.name === "DB").uuid;
const sql = localSql(base);

const roles = ["admin", "manager", "door"];
const sessions = {};
const passwords = {};
const emailOf = (role) => `${role}-${run}@check.example`;
for (const role of roles) {
  sessions[role] = new Client(base);
  passwords[role] = (await signUp(sessions[role], emailOf(role), `Test ${role}`)).password;
}
await makeOrganisation(sql, {
  id: org,
  name: "Test organisation",
  slug: `evpeople-${run}`,
  members: roles.map((role) => ({ email: emailOf(role), role, memberId: `${org}_${role}` })),
});
await sql(
  `INSERT INTO org_settings (org_id,status_words,tentative_on,setup,updated_at) VALUES ('${org}','{}',1,'{"wizard":"done","hidden":true}',${now});`,
);
const { admin } = sessions;
await enrolAuthenticator(admin, passwords.admin);
const call = (method, path, body) => admin.ok(method, path, body);
const event = async (nameAr, nameEn, startsOn, extra = {}) =>
  (await call("POST", "/api/events", { nameAr, nameEn, startsOn, venue: "Test venue", ...extra })).id;
const main = await event("الفعالية الأولى", "First event", day(66), {
  sessions: ["Session A"],
  categories: [{ name: "الإعلام التجريبي", nameEn: "Test media" }],
});
const { hall } = await call("POST", `/api/events/${main}/halls`, { name: "قاعة تجريبية", nameEn: "Test hall", seats: 20 });
const source = await event("فعالية التقرير", "Report event", day(-10), { sessions: ["Session A", "Session B"] });
const doomed = await event("فعالية للحذف", "Event for deletion", day(60));
const today = await event("فعالية اليوم", "Event today", day(0));
await call("PUT", `/api/members/${org}_manager/events`, { events: [main] });
await call("PUT", `/api/members/${org}_door/events`, { events: [main, today] });
const mainData = (await call("GET", `/api/events/${main}`)).event;
const sourceData = (await call("GET", `/api/events/${source}`)).event;
const category = mainData.types[0].id;
const add = (id, values) => call("POST", `/api/events/${id}/guests`, values);
await add(main, { name: "Export row", typeId: category });
const removable = await add(main, { name: "Removed record" });
const hidden = await add(doomed, { name: "Purge record" });
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZ8AAAAASUVORK5CYII=", "base64");
for (const record of [removable, hidden]) {
  const path = `/api/people/${record.person.id}/photo`;
  const { status } = await admin.upload("PUT", path, png, "image/png");
  if (status < 200 || status > 299) throw new Error(`PUT ${path}: ${status}`);
}
await call("DELETE", `/api/guests/${removable.guest.id}`, { version: removable.guest.version });
await call("POST", `/api/events/${source}/import`, {
  fileName: "report-check.xlsx",
  mapping: {},
  rows: Array.from({ length: 90 }, (_, i) => ({
    name: `REPORTROW${String(i).padStart(3, "0")}`,
    position: "Test position",
    seats: i >= 85 ? 10 : 1,
    status: "confirmed",
    sessionId: sourceData.sessions[0].id,
    typeId: sourceData.types[i % sourceData.types.length].id,
  })),
});
const { card } = await call("GET", `/api/events/${main}/card`);
await call("PUT", `/api/events/${main}/card`, { ...card, layout: { ...card.layout, date: day(99) } });

process.stdout.write(
  JSON.stringify({
    base,
    org,
    d1,
    main,
    mainData,
    hall: hall.id,
    category,
    source,
    doomed,
    today,
    date: day(0),
    cardDate: day(99),
    removable: removable.person.id,
    hidden: hidden.person.id,
    sessions: Object.fromEntries(roles.map((role) => [role, sessions[role].jar()])),
  }) + "\n",
);
