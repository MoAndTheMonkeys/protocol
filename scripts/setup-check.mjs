import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const BASE = localBase(process.argv[2]);
const sql = localSql(BASE);
const { check, end } = proofs();
const RUN = Date.now().toString(36);

const applied = (await sql("SELECT name FROM d1_migrations"))[0].flat();
if (!applied.some((n) => String(n).includes("setup_library")))
  throw new Error(`the Worker at ${BASE} does not have the setup library migration: ${applied.join(", ")}`);

const people = {};
for (const key of ["adminA", "managerA", "coordA", "clientA", "adminB"]) {
  const c = new Client(BASE);
  people[key] = { c, ...(await signUp(c, `setup-${RUN}-${key}@check.example`.toLowerCase(), `فحص ${key}`)) };
}
const ORG_A = `org_chk_${RUN}_a`;
const ORG_B = `org_chk_${RUN}_b`;
const member = (key, role) => ({ email: people[key].email, role, memberId: `mem_${RUN}_${key}` });
await makeOrganisation(sql, {
  id: ORG_A,
  name: "جهة فحص أ",
  slug: `chk-${RUN}-a`,
  members: [member("adminA", "admin"), member("managerA", "manager"), member("coordA", "coordinator"), member("clientA", "client")],
});
await makeOrganisation(sql, { id: ORG_B, name: "جهة فحص ب", slug: `chk-${RUN}-b`, members: [member("adminB", "admin")] });
for (const key of ["adminA", "adminB"]) await enrolAuthenticator(people[key].c, people[key].password);
const { adminA, managerA, coordA, clientA, adminB } = Object.fromEntries(Object.entries(people).map(([k, v]) => [k, v.c]));

let r = await adminA.call("GET", "/api/me");
check(
  r.data?.role === "admin" && r.data?.eventCount === 0 && r.data?.settings?.setup?.wizard === null,
  "a new organisation's admin is due the first run",
  JSON.stringify(r.data?.settings?.setup),
);
r = await adminA.call("GET", "/api/library");
const kindsA = r.data?.kinds ?? [];
check(
  r.status === 200 && kindsA.length === 6 && kindsA[0].key === "wedding" && kindsA[0].details.includes("side"),
  "the six built-in kinds are the organisation's starting rows",
  `${kindsA.length}`,
);
check(r.data?.categories?.length === 0 && r.data?.details?.length === 0, "the library starts with no categories and no details");
r = await adminA.call("GET", "/api/library");
check(r.data?.kinds?.length === 6, "a second read adds no kinds twice");

r = await managerA.call("GET", "/api/library");
check(r.status === 200, "an event manager reads the library");
r = await managerA.call("POST", "/api/library/categories", { name: "الرعاة" });
check(r.status === 403, "an event manager cannot add to the library", String(r.status));
r = await coordA.call("GET", "/api/library");
check(r.status === 403, "a coordinator cannot read the library", String(r.status));
r = await clientA.call("POST", "/api/library/details", { labelAr: "س", kind: "text" });
check(r.status === 403, "the client cannot add a detail", String(r.status));
r = await managerA.call("PUT", "/api/settings", { statusWords: { confirmed: "سيحضر" } });
check(r.status === 403, "an event manager cannot change the status words", String(r.status));
r = await coordA.call("POST", "/api/settings/setup", { step: "look", state: "done" });
check(r.status === 403, "a coordinator cannot change the first run", String(r.status));

r = await adminA.call("POST", "/api/library/categories", { name: "كبار الشخصيات" });
const catVip = r.data?.category;
check(r.status === 201 && /^#[0-9A-F]{6}$/.test(catVip?.color ?? ""), "an admin adds a category; it gets a colour", String(r.status));
r = await adminA.call("POST", "/api/library/categories", { name: "أهل العروسة", color: "#a23b72" });
const catBride = r.data?.category;
check(r.status === 201 && catBride?.color === "#A23B72", "a category takes its chosen colour");
r = await adminA.call("POST", "/api/library/categories", { name: "اهل العروسه" });
check(r.status === 409 && r.data?.error === "name_taken", "a spelling variant of a category's name is the same name", String(r.status));
r = await adminA.call("POST", "/api/library/categories", { name: "الضيوف", color: "red" });
check(r.status === 400 && r.data?.error === "color_invalid", "a colour must be a hex colour");

r = await adminA.call("POST", "/api/library/details", { templateKey: "seating_zone" });
const dZone = r.data?.detail;
check(
  r.status === 201 && dZone?.kind === "choice" && dZone?.key === "seating_zone" && dZone?.show?.report === false,
  "an admin adds a detail from the catalogue",
  String(r.status),
);
r = await adminA.call("POST", "/api/library/details", { labelAr: "رقم الطاولة", labelEn: "Table number", kind: "number", required: true });
const dTable = r.data?.detail;
check(
  r.status === 201 && dTable?.key === "table_number" && dTable?.required === true,
  "an admin adds a required number detail; its key comes from the English label",
);
r = await adminA.call("POST", "/api/library/details", { labelAr: "الطرف", kind: "choice", choices: [] });
check(r.status === 400 && r.data?.error === "choices_required", "a choice detail needs choices");
r = await adminA.call("POST", "/api/library/details", { labelAr: "الطرف", kind: "colour" });
check(r.status === 400 && r.data?.error === "kind_invalid", "a detail's kind must be known");
r = await adminA.call("POST", "/api/library/details", {
  labelAr: "الطرف",
  labelEn: "Side",
  kind: "choice",
  choices: ["أهل العريس", "اهل العريس", "أهل العروس"],
  show: { report: true, list: true },
});
const dSide = r.data?.detail;
check(
  r.status === 201 && dSide?.choices?.length === 2 && dSide?.show?.report === true,
  "choices that differ only in spelling are merged; the report switch is kept when set",
);

const wedding = kindsA.find((k) => k.key === "wedding");
r = await adminA.call("POST", "/api/events", {
  nameAr: "حفل فحص (تجريبي)",
  startsOn: "2026-12-24",
  venue: "قاعة تجريبية",
  kindId: wedding.id,
  sessions: wedding.sessions,
  categories: [{ id: catVip.id }, { id: catBride.id }, { name: "الأصدقاء والزملاء" }],
  details: [dZone.id, dTable.id, dSide.id, { key: "companions" }],
});
const EV = r.data?.id;
check(r.status === 201 && !!EV, "an admin creates an event from a kind", String(r.status));
r = await adminA.call("GET", `/api/events/${EV}`);
const evA = r.data?.event;
check(
  evA?.types?.length === 3 && evA?.details?.length === 4 && evA?.kindId === wedding.id,
  "the event uses its categories (a new name joined the library) and its details",
  `${evA?.types?.length} types, ${evA?.details?.length} details`,
);
const dComp = evA?.details?.find((d) => d.key === "companions");
check(!!dComp, "a catalogue detail picked by an admin joins the library");
r = await managerA.call("POST", "/api/events", {
  nameAr: "فعالية مدير (تجريبي)",
  categories: [{ name: "الإعلام" }],
  details: [{ key: "car_plate" }, dZone.id],
});
const EV_M = r.data?.id;
r = await managerA.call("GET", `/api/events/${EV_M}`);
check(
  r.data?.event?.details?.length === 1 && r.data?.event?.details?.[0]?.id === dZone.id,
  "an event manager's event uses library details but adds none from the catalogue",
);
r = await adminA.call("GET", "/api/me");
check(r.data?.eventCount === 2, "with an event, the wizard is no longer due");

const typeBride = evA.types.find((x) => x.name.includes("العروس"));
r = await coordA.call("POST", `/api/events/${EV}/guests`, { name: "ضيف فحص أول", typeId: typeBride.id });
check(
  r.status === 400 && r.data?.error === "detail_required:table_number",
  "a guest without a required detail is refused",
  JSON.stringify(r.data),
);
r = await coordA.call("POST", `/api/events/${EV}/guests`, {
  name: "ضيف فحص أول",
  typeId: typeBride.id,
  details: { [dTable.id]: 12, [dZone.id]: "الصف الاول", [dSide.id]: "اهل العروس" },
});
let g1 = r.data?.guest;
check(
  r.status === 201 &&
    g1?.details?.[dTable.id] === 12 &&
    g1?.details?.[dZone.id] === "الصف الأول" &&
    g1?.details?.[dSide.id] === "أهل العروس",
  "a coordinator adds a guest with details; choices match through spelling variants",
  JSON.stringify(g1?.details),
);
r = await coordA.call("PATCH", `/api/guests/${g1.id}`, { version: g1.version, changes: { details: { [dZone.id]: "السطح" } } });
check(r.status === 400 && r.data?.error === "detail_invalid:seating_zone", "a value outside a choice's list is refused");
r = await coordA.call("PATCH", `/api/guests/${g1.id}`, { version: g1.version, changes: { details: { [dTable.id]: "خمسة" } } });
check(r.status === 400 && r.data?.error === "detail_invalid:table_number", "a number detail refuses words");
r = await coordA.call("PATCH", `/api/guests/${g1.id}`, { version: g1.version, changes: { details: { [dTable.id]: null } } });
check(r.status === 400 && r.data?.error === "detail_required:table_number", "a required detail cannot be cleared");
r = await coordA.call("PATCH", `/api/guests/${g1.id}`, {
  version: g1.version,
  changes: { details: { [dComp.id]: "مرافق أول، مرافق ثان" }, status: "confirmed" },
});
check(
  r.status === 200 &&
    r.data?.guest?.details?.[dComp.id] === "مرافق أول، مرافق ثان" &&
    r.data?.guest?.details?.[dTable.id] === 12 &&
    r.data?.guest?.version === g1.version + 1,
  "a coordinator records companions with the answer, in one versioned save",
);
g1 = r.data.guest;
r = await coordA.call("PATCH", `/api/guests/${g1.id}`, { version: g1.version - 1, changes: { details: { [dComp.id]: "قديم" } } });
check(
  r.status === 409 && r.data?.current?.details?.[dComp.id] === "مرافق أول، مرافق ثان",
  "a detail change on an old version is a conflict with the current row",
);

r = await coordA.call("PUT", `/api/events/${EV}/details`, { ids: [dTable.id] });
check(r.status === 403, "a coordinator cannot switch details per event");
r = await managerA.call("PUT", `/api/events/${EV}/details`, { ids: [dTable.id, dSide.id, dComp.id] });
check(r.status === 200, "an event manager switches a detail off for the event");
r = await managerA.call("GET", `/api/events/${EV}`);
check(
  !r.data?.event?.details?.some((d) => d.id === dZone.id) && r.data?.event?.details?.length === 3,
  "the switched-off detail is gone from the event",
);
r = await coordA.call("GET", `/api/events/${EV}/guests`);
check(r.data?.guests?.find((g) => g.id === g1.id)?.details?.[dZone.id] === "الصف الأول", "the guest keeps the hidden detail's value");
r = await coordA.call("PATCH", `/api/guests/${g1.id}`, { version: g1.version, changes: { details: { [dZone.id]: "المنصة" } } });
check(r.status === 400 && r.data?.error === `detail_unknown:${dZone.id}`, "a switched-off detail takes no values");
r = await managerA.call("PUT", `/api/events/${EV}/details`, { ids: [dZone.id, dTable.id, dSide.id, dComp.id] });
r = await managerA.call("GET", `/api/events/${EV}`);
check(r.data?.event?.details?.[0]?.id === dZone.id, "switched on again, it comes back first in the order");
r = await managerA.call("GET", `/api/events/${EV}/config`);
check(
  r.status === 200 && r.data?.details?.filter((d) => d.enabled).length === 4 && r.data?.categories?.length === 3,
  "the event's switches are readable for its managers",
);

r = await managerA.call("PUT", `/api/events/${EV}/categories`, { ids: [catVip.id] });
r = await managerA.call("GET", `/api/events/${EV}`);
check(r.data?.event?.types?.length === 1, "a category switched off leaves the event's chips");
r = await coordA.call("GET", `/api/events/${EV}/guests`);
check(
  r.data?.guests?.find((g) => g.id === g1.id)?.typeId === typeBride.id,
  "its guest keeps the category (shown as no category meanwhile)",
);
r = await coordA.call("PATCH", `/api/guests/${g1.id}`, { version: g1.version, changes: { status: "declined" } });
check(r.status === 200, "other changes to that guest still save");
g1 = r.data.guest;
r = await adminA.call("PATCH", `/api/guests/${g1.id}`, { version: g1.version, changes: { typeId: typeBride.id } });
check(r.status === 400 && r.data?.error === "type_invalid", "a guest cannot be put in a switched-off category");
r = await managerA.call("PUT", `/api/events/${EV}/categories`, { ids: [catBride.id, catVip.id] });
r = await managerA.call("GET", `/api/events/${EV}`);
check(r.data?.event?.types?.[0]?.id === typeBride.id, "switched on again, the category returns with its guests, in the new order");
r = await adminA.call("PATCH", `/api/library/categories/${catBride.id}`, { name: "أهل العروس", color: "#16A085" });
r = await managerA.call("GET", `/api/events/${EV}`);
check(
  r.data?.event?.types?.[0]?.name === "أهل العروس" && r.data?.event?.types?.[0]?.color === "#16A085",
  "a library rename and recolour reach the event",
);

r = await clientA.call("GET", `/api/events/${EV}`);
check(
  r.data?.event?.details?.length === 1 && r.data?.event?.details?.[0]?.id === dSide.id,
  "the client sees only report details on the event",
);
r = await clientA.call("GET", `/api/events/${EV}/guests`);
const seen = r.data?.guests?.find((g) => g.id === g1.id)?.details ?? {};
check(Object.keys(seen).join() === dSide.id, "the client sees only report details on a guest", JSON.stringify(seen));

r = await adminA.call("POST", `/api/events/${EV}/import`, {
  fileName: "check.xlsx",
  mapping: {},
  rows: [
    { name: "ضيف استيراد أول", details: { [dTable.id]: 3, [dSide.id]: "أهل العريس" } },
    { name: "ضيف استيراد ثان" },
    { name: "ضيف استيراد ثالث", details: { [dTable.id]: "كثير" } },
  ],
});
check(
  r.status === 201 &&
    r.data?.added === 1 &&
    r.data?.skipped?.map((x) => x.error).join() === "detail_required:table_number,detail_invalid:table_number",
  "an import checks each row's details again on the server",
  JSON.stringify(r.data),
);
const job = r.data?.jobId;
r = await adminA.call("POST", `/api/imports/${job}/undo`, {});
check(r.status === 200 && r.data?.removed === 1, "the import undoes as before");

r = await adminA.call("PATCH", `/api/library/details/${dComp.id}`, { archived: true });
check(r.status === 200 && r.data?.detail?.archived === true, "an admin archives a detail");
r = await coordA.call("GET", `/api/events/${EV}`);
check(!r.data?.event?.details?.some((d) => d.id === dComp.id), "an archived detail leaves every event");
r = await coordA.call("GET", `/api/events/${EV}/guests`);
check(r.data?.guests?.find((g) => g.id === g1.id)?.details?.[dComp.id] === "مرافق أول، مرافق ثان", "its values stay on the guests");
r = await adminA.call("PATCH", `/api/library/details/${dComp.id}`, { archived: false, labelAr: "المرافقون" });
check(
  r.status === 200 && r.data?.detail?.key === "companions" && r.data?.detail?.labelAr === "المرافقون",
  "restored and renamed, it keeps its key",
);

r = await managerA.call("POST", `/api/events/${EV}/save-as-kind`, { nameAr: "زفاف العائلة" });
check(r.status === 403, "an event manager cannot save an event as a kind");
r = await adminA.call("POST", `/api/events/${EV}/save-as-kind`, { nameAr: "زفاف العائلة" });
const own = r.data?.kind;
check(
  r.status === 201 &&
    own?.key === null &&
    own?.sessions?.length === 3 &&
    own?.categories?.length === 2 &&
    own?.details?.includes("table_number"),
  "an admin saves an event as the organisation's own kind",
  JSON.stringify(own),
);
r = await adminA.call("PATCH", `/api/library/kinds/${kindsA.find((k) => k.key === "match").id}`, { archived: true });
check(r.status === 200 && r.data?.kind?.archived === true, "an admin archives a kind it does not run");

r = await adminA.call("PUT", "/api/settings", { statusWords: { confirmed: "سيحضر", declined: "يعتذر" }, tentativeOn: false });
check(
  r.status === 200 && r.data?.settings?.statusWords?.confirmed === "سيحضر" && !("declined" in r.data.settings.statusWords),
  "an admin sets the organisation's own status words",
);
r = await adminA.call("PUT", "/api/settings", { statusWords: { confirmed: "يعتذر" } });
check(r.status === 400 && r.data?.error === "words_duplicate", "two statuses cannot share a word");
r = await adminA.call("POST", "/api/settings/setup", { step: "team", state: "done" });
r = await adminA.call("POST", "/api/settings/setup", { wizard: "skipped" });
r = await coordA.call("GET", "/api/me");
check(
  r.data?.settings?.statusWords?.confirmed === "سيحضر" &&
    r.data?.settings?.tentativeOn === false &&
    r.data?.settings?.setup?.wizard === "skipped" &&
    r.data?.settings?.setup?.steps?.team === "done",
  "every member reads the words and the first run's state",
);

r = await adminB.call("GET", "/api/library");
check(
  r.status === 200 &&
    r.data?.categories?.length === 0 &&
    r.data?.details?.length === 0 &&
    r.data?.kinds?.length === 6 &&
    !r.data.kinds.some((k) => kindsA.some((a) => a.id === k.id)),
  "another organisation's library holds only its own rows",
);
r = await adminB.call("PATCH", `/api/library/categories/${catVip.id}`, { name: "مخترق" });
check(r.status === 404, "isolation: another organisation's category cannot be changed");
r = await adminB.call("PATCH", `/api/library/details/${dTable.id}`, { archived: true });
check(r.status === 404, "isolation: another organisation's detail cannot be archived");
r = await adminB.call("PATCH", `/api/library/kinds/${wedding.id}`, { nameAr: "مخترق" });
check(r.status === 404, "isolation: another organisation's kind cannot be changed");
r = await adminB.call("PUT", "/api/library/categories/order", { ids: [catBride.id, catVip.id] });
r = await adminA.call("GET", "/api/library");
check(r.data?.categories?.[0]?.id === catVip.id, "isolation: another organisation's order call moves nothing here");
r = await adminB.call("GET", `/api/events/${EV}`);
check(r.status === 404, "isolation: another organisation's event is not found");
r = await adminB.call("GET", `/api/events/${EV}/config`);
check(r.status === 404, "isolation: another organisation's event switches are not found");
r = await adminB.call("PUT", `/api/events/${EV}/details`, { ids: [] });
check(r.status === 404, "isolation: another organisation's event details cannot be switched");
r = await adminB.call("POST", `/api/events/${EV}/save-as-kind`, { nameAr: "مخترق" });
check(r.status === 404, "isolation: another organisation's event cannot be saved as a kind");
r = await adminB.call("POST", "/api/events", { nameAr: "فعالية ب", categories: [{ id: catVip.id }] });
check(r.status === 400 && r.data?.error === "category_invalid", "isolation: an event cannot use another organisation's category");
r = await adminB.call("POST", "/api/events", { nameAr: "فعالية ب", details: [dTable.id] });
check(r.status === 400 && r.data?.error === "detail_invalid", "isolation: an event cannot use another organisation's detail");
r = await adminB.call("POST", "/api/events", { nameAr: "فعالية ب (تجريبي)" });
const EV_B = r.data?.id;
r = await adminB.call("PUT", `/api/events/${EV_B}/details`, { ids: [dTable.id] });
check(r.status === 400 && r.data?.error === "detail_invalid", "isolation: another organisation's detail cannot be switched on here");
r = await adminB.call("PUT", `/api/events/${EV_B}/categories`, { ids: [catVip.id] });
check(r.status === 400 && r.data?.error === "category_invalid", "isolation: another organisation's category cannot be switched on here");
r = await adminB.call("POST", `/api/events/${EV_B}/guests`, { name: "ضيف ب", details: { [dTable.id]: 4 } });
check(r.status === 400 && r.data?.error === `detail_unknown:${dTable.id}`, "isolation: a guest cannot carry another organisation's detail");
r = await adminB.call("PATCH", `/api/guests/${g1.id}`, { version: g1.version, changes: { details: {} } });
check(r.status === 404, "isolation: another organisation's guest cannot be changed");
r = await adminB.call("GET", "/api/me");
check(!r.data?.settings?.statusWords?.confirmed, "isolation: another organisation's words do not leak");

end();
