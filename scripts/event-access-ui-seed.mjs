import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, newPassword, runId, signUp } from "./lib/local.cjs";

const BASE = localBase(process.argv[2]);
const RUN = runId();
const ORG = `org_eaui_${RUN}`;
const sql = localSql(BASE);

const accounts = {
  admin: ["admin", "ريم المسؤولة (تجريبي)"],
  managerN: ["manager", "خالد مدير الفعاليات (تجريبي)"],
  managerSheet: ["manager", "سارة مديرة الفعاليات (تجريبي)"],
  coordNone: ["coordinator", "منسق بلا فعاليات (تجريبي)"],
  client: ["client", "العميل (تجريبي)"],
  mgrPeople: ["manager", "هالة مديرة الدليل (تجريبي)"],
  mgrGone: ["manager", "بدر مدير القاعات (تجريبي)"],
  mgrDemoted: ["manager", "سلمى مديرة القاعات (تجريبي)"],
  mgrIdle: ["manager", "عمر مدير القاعات (تجريبي)"],
};
const emailOf = (key) => `eaui-${RUN}-${key}@check.example`.toLowerCase();
const c = {};
const pw = {};
for (const [key, [, name]] of Object.entries(accounts)) {
  c[key] = new Client(BASE);
  pw[key] = (await signUp(c[key], emailOf(key), name, newPassword())).password;
}
await makeOrganisation(sql, {
  id: ORG,
  name: "جهة تجريبية",
  slug: `eaui-${RUN}`,
  members: Object.entries(accounts).map(([key, [role]]) => ({ email: emailOf(key), role, memberId: `mem_eaui_${RUN}_${key}` })),
});
await enrolAuthenticator(c.admin, pw.admin);
await c.admin.ok("POST", "/api/settings/setup", { wizard: "done" }).catch(() => null);

const LATER_CATEGORY = "الرعاة (تجريبي)";
const mk = async (nameAr, nameEn, startsOn, more = []) =>
  (
    await c.admin.ok("POST", "/api/events", {
      nameAr,
      nameEn,
      startsOn,
      venue: "قاعة تجريبية",
      sessions: ["الاستقبال", "الحفل"],
      categories: [{ name: "كبار الشخصيات" }, { name: "الإعلام" }, ...more],
    })
  ).id;
const E1 = await mk("حفل الافتتاح (تجريبي)", "Opening night (sample)", "2027-01-14");
const E2 = await mk("عشاء الشركاء (تجريبي)", "Partners' dinner (sample)", "2027-02-03", [
  { name: LATER_CATEGORY, nameEn: "Sponsors (sample)" },
]);
const E3 = await mk("ملتقى الإعلام (تجريبي)", "Media forum (sample)", "2027-03-10");
const add = (e, name, phone) =>
  c.admin.ok("POST", `/api/events/${e}/guests`, { honorific: "الأستاذ", name, phone, position: "مدير تجريبي" });
const withPerson = (r) => ({ ...r.guest, personId: r.person.id });
const shared = withPerson(await add(E1, "فهد بن سالم التجريبي", "0520999201"));
await add(E2, "فهد بن سالم التجريبي", "0520999201");
await add(E1, "نورة بنت علي التجريبية", "0520999202");
const laterOnly = withPerson(await add(E2, "ماجد بن خالد التجريبي", "0520999203"));
await add(E3, "هند بنت محمد التجريبية", "0520999204");

await c.admin.ok("PUT", `/api/members/mem_eaui_${RUN}_managerN/events`, { events: [E1] });
await c.admin.ok("PUT", `/api/members/mem_eaui_${RUN}_coordNone/events`, { events: [] });
for (const key of ["mgrPeople", "mgrGone"]) await c.admin.ok("PUT", `/api/members/mem_eaui_${RUN}_${key}/events`, { events: [E1, E2] });
await c.admin.ok("POST", `/api/events/${E2}/halls`, { name: "القاعة الكبرى (تجريبي)", nameEn: "Grand hall (sample)", seats: 120 });
await c.admin.ok("POST", `/api/events/${E2}/halls`, {
  name: "قاعة الطاولات (تجريبي)",
  nameEn: "Tables hall (sample)",
  tables: { count: 3, seats: 6, word: "طاولة", firstNo: 1, numbered: true },
});

process.stdout.write(
  JSON.stringify({
    base: BASE,
    run: RUN,
    sessions: Object.fromEntries(
      ["admin", "managerN", "coordNone", "mgrPeople", "mgrGone", "mgrDemoted", "mgrIdle"].map((k) => [k, c[k].jar()]),
    ),
    events: { E1, E2, E3 },
    members: Object.fromEntries(["managerSheet", "mgrPeople", "mgrGone", "mgrDemoted", "mgrIdle"].map((k) => [k, `mem_eaui_${RUN}_${k}`])),
    names: Object.fromEntries(Object.entries(accounts).map(([k, [, n]]) => [k, n])),
    person: shared.personId,
    laterOnly: { personId: laterOnly.personId, name: "ماجد بن خالد التجريبي" },
    laterCategory: LATER_CATEGORY,
    inviteEmail: `eaui-${RUN}-invitee@check.example`,
  }),
);
