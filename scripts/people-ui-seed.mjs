import { makeSampleGuests as makeGuests, SAMPLE_TYPES as TYPES } from "../packages/domain/src/sample.ts";
import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const RUN = runId();
const ORG = `org_pui_${RUN}`;
const sql = localSql(BASE);
const admin = new Client(BASE);
const call = (method, path, body) => admin.ok(method, path, body);

const { email, password } = await signUp(admin, `ui-people-${RUN}@check.example`, "هند التجريبية (فحص)");
await makeOrganisation(sql, {
  id: ORG,
  name: "دار النموذج (تجريبي)",
  slug: `pui-${RUN}`,
  members: [{ email, role: "admin", memberId: `mem_pui_${RUN}` }],
});
await sql(
  `INSERT INTO org_settings (org_id, status_words, tentative_on, setup, updated_at) VALUES ('${ORG}', '{}', 1, '{"wizard":"done","steps":{},"hidden":true}', ${Date.now()});`,
);
await enrolAuthenticator(admin, password);

const cats = TYPES.map((t) => ({ name: t.name, color: t.color }));
async function event(nameAr, startsOn) {
  const { id } = await call("POST", "/api/events", { nameAr, startsOn, venue: "قاعة تجريبية، الرياض", categories: cats });
  const ev = (await call("GET", `/api/events/${id}`)).event;
  return { id, types: Object.fromEntries(TYPES.map((t) => [t.key, ev.types.find((x) => x.name === t.name)?.id ?? null])) };
}
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const people = makeGuests(7);
const wedding = await event("حفل زفاف (تجريبي)", inDays(14));
const premiere = await event("العرض الأول لفيلم النموذج (تجريبي)", "2026-10-22");
const awards = await event("حفل جوائز الإبداع (تجريبي)", "2026-06-18");
const forum = await event("منتدى المدن (تجريبي)", "2026-03-04");
const partners = await event("ملتقى الشركاء (تجريبي)", inDays(36));

const answers = ["confirmed", "confirmed", "declined", "no_answer", "confirmed", "tentative", "confirmed", "declined"];
const rowsFor = (ev, list, shift) =>
  list.map((g, i) => ({
    honorific: g.honorific,
    name: g.name,
    position: g.position,
    entity: g.entity,
    phone: g.phone,
    typeId: ev.types[g.type],
    status: shift === null ? g.status : answers[(i + shift) % answers.length],
    seats: g.seats,
    stars: g.stars,
  }));
const importRows = (ev, fileName, rows) => call("POST", `/api/events/${ev.id}/import`, { fileName, mapping: {}, rows });
await importRows(wedding, "wedding.xlsx", rowsFor(wedding, people, null));
await importRows(premiere, "premiere.xlsx", rowsFor(premiere, people.slice(0, 26), 0));
await importRows(awards, "awards.xlsx", rowsFor(awards, [...people.slice(0, 18), ...people.slice(60, 70)], 2));
await importRows(forum, "forum.xlsx", rowsFor(forum, people.slice(0, 12), 5));
const premiereGuestsAlreadyListed = rowsFor(partners, people.slice(0, 2), null).map((r) => ({ ...r, status: "not_called" }));
await importRows(partners, "partners.xlsx", premiereGuestsAlreadyListed);
await call("POST", `/api/events/${forum.id}/status`, { action: "close" });
await call("POST", `/api/events/${awards.id}/status`, { action: "archive" });

const list = await call("GET", "/api/people");
process.stdout.write(
  JSON.stringify({
    base: BASE,
    cookies: admin.jar(),
    events: { wedding: wedding.id, premiere: premiere.id, awards: awards.id, forum: forum.id, partners: partners.id },
    people: list.total,
    top: list.people[0]?.id ?? null,
  }) + "\n",
);
