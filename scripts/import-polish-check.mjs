import { Client, enrolAuthenticator, firstValue, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const BASE = localBase(process.argv[2]);
const sql = localSql(BASE);
const one = (command) => firstValue(sql, command);
const countIn = async (command) => Number(await one(command));
const { check, end } = proofs();
const RUN = Date.now().toString(36);

const A = new Client(BASE);
const M = new Client(BASE);
const admin = await signUp(A, `polish-${RUN}-admin@check.example`, "فحص admin");
const manager = await signUp(M, `polish-${RUN}-manager@check.example`, "فحص manager");
await makeOrganisation(sql, {
  id: `org_polish_${RUN}`,
  name: "جهة فحص الاستيراد",
  slug: `polish-${RUN}`,
  members: [
    { email: admin.email, role: "admin", memberId: `mem_${RUN}_admin` },
    { email: manager.email, role: "manager", memberId: `mem_${RUN}_manager` },
  ],
});
await enrolAuthenticator(A, admin.password);

const brief = (r) => `${r.status} ${typeof r.data === "object" ? JSON.stringify(r.data).slice(0, 160) : String(r.data).slice(0, 80)}`;

const freshEvent = async (label, sessions = []) => {
  const e = await A.call("POST", "/api/events", {
    nameAr: `${label} ${RUN}`,
    startsOn: "2026-12-31",
    venue: "قاعة الفحص",
    sessions,
    categories: [{ name: "الضيوف" }],
  });
  const id = e.data.event?.id ?? e.data.id;
  if (!id) throw new Error(`create event: ${brief(e)}`);
  return id;
};
const onEventOf = async (id) => (await A.call("GET", `/api/events/${id}`)).data.event.details;
const libraryDetails = async () => (await A.call("GET", "/api/library")).data.details;
const guestsNowIn = async (id) => (await A.call("GET", `/api/events/${id}/guests`)).data.guests;
const row = (name, seat) => ({ name, status: "not_called", seats: 1, ...(seat ? { details: { "new:1": seat } } : {}) });
const named = (label) => ({ namedDetails: [{ ref: "new:1", label }] });
const importInto = (c, eventId, rows, extra = {}) =>
  c.call("POST", `/api/events/${eventId}/import`, { fileName: "x.xlsx", mapping: {}, rows, summary: {}, ...extra });
const seatImport = (rows, label = "رقم المقعد") => ({
  fileName: "مقاعد.xlsx",
  mapping: { الاسم: "name", المقعد: "detail:new:1" },
  rows,
  summary: {},
  ...named(label),
});

const EV = await freshEvent("حفل فحص الحقول", ["الحفل"]);
const detailsOn = () => onEventOf(EV);
const guestsNow = () => guestsNowIn(EV);

{
  const before = (await libraryDetails()).length;
  const r = await M.call("POST", `/api/events/${EV}/import`, seatImport([row("سارة التجريبية (تجريبي)", "ب 12")]));
  check(r.status === 403 && r.data?.needs === "library.manage", "manager: naming a detail is refused (403 library.manage)", brief(r));
  check(
    (await libraryDetails()).length === before &&
      (await guestsNow()).length === 0 &&
      (await countIn(`SELECT count(*) FROM import_job WHERE event_id='${EV}'`)) === 0,
    "manager: no detail, guest or job was written",
  );
  const plain = await importInto(M, EV, [row("هند الكرتوني (تجريبي)")]);
  check(plain.status === 201 && plain.data.added === 1, "manager: an import without named details still works", brief(plain));
  const undo = await M.call("POST", `/api/imports/${plain.data.jobId}/undo`, {});
  check(undo.status === 200 && undo.data.removed === 1 && undo.data.detailsOff === 0, "manager: its undo still works", brief(undo));
}

{
  const dupRefs = await A.call("POST", `/api/events/${EV}/import`, {
    ...seatImport([row("فهد الافتراضي (تجريبي)")]),
    namedDetails: [
      { ref: "new:1", label: "أ" },
      { ref: "new:1", label: "ب" },
    ],
  });
  check(
    dupRefs.status === 400 && dupRefs.data?.error === "named_details_invalid" && dupRefs.data?.reason === "ref_invalid",
    "bad input: two details with one ref (400)",
    brief(dupRefs),
  );
  const empty = await A.call("POST", `/api/events/${EV}/import`, seatImport([row("فهد الافتراضي (تجريبي)")], "  "));
  check(empty.status === 400, "bad input: an empty name (400)", brief(empty));
  check(
    (await guestsNow()).length === 0 && !(await libraryDetails()).some((d) => d.labelAr === "رقم المقعد"),
    "bad input: nothing was written",
  );
}

let seatId;
let job1;
{
  const r = await A.call(
    "POST",
    `/api/events/${EV}/import`,
    seatImport([row("سارة التجريبية (تجريبي)", "ب 12"), row("نوف الافتراضي (تجريبي)", "ب 13"), row("ريم البرمجي (تجريبي)")]),
  );
  job1 = r.data?.jobId;
  check(
    r.status === 201 && r.data.added === 3 && r.data.detailsOn === 1 && r.data.skipped.length === 0,
    "admin: the import with a named detail commits",
    brief(r),
  );
  const seat = (await libraryDetails()).find((d) => d.labelAr === "رقم المقعد");
  seatId = seat?.id;
  check(
    seat?.kind === "text" && seat.show.list && seat.show.import && !seat.show.report && !seat.show.filter && !seat.required,
    "library: the detail is plain text, in the list and the import, not the report",
    JSON.stringify(seat),
  );
  check(
    (await detailsOn()).some((d) => d.id === seatId),
    "event: the detail is switched on",
  );
  const gs = await guestsNow();
  const sara = gs.find((g) => g.name.startsWith("سارة"));
  check(
    sara?.details?.[seatId] === "ب 12" && !sara.notes,
    "guest: the column's value landed in the detail, not in notes",
    JSON.stringify(sara?.details),
  );
  check(gs.find((g) => g.name.startsWith("ريم"))?.details?.[seatId] === undefined, "guest: a row without a value has none");
  const mapping = JSON.parse(await one(`SELECT mapping FROM import_job WHERE id='${job1}'`));
  check(mapping["المقعد"] === `detail:${seatId}`, "job: the mapping names the real detail", JSON.stringify(mapping));
}

{
  const count = (await libraryDetails()).length;
  const r = await A.call("POST", `/api/events/${EV}/import`, seatImport([row("عادل الوهمي (تجريبي)", "ج 1")], "رقم  المقعد"));
  check(
    r.status === 201 && r.data.detailsOn === 0 && (await libraryDetails()).length === count,
    "reuse: same name, no second detail, nothing newly switched on",
    brief(r),
  );
  check(
    (await guestsNow()).find((g) => g.name.startsWith("عادل"))?.details?.[seatId] === "ج 1",
    "reuse: the value landed in the same detail",
  );
  const u = await A.call("POST", `/api/imports/${r.data?.jobId}/undo`, {});
  check(
    u.status === 200 && u.data.removed === 1 && u.data.detailsOff === 0 && (await detailsOn()).some((d) => d.id === seatId),
    "reuse: its undo leaves the detail on (another import switched it on)",
    brief(u),
  );
}

{
  const sara = (await guestsNow()).find((g) => g.name.startsWith("سارة"));
  const edit = await A.call("PATCH", `/api/guests/${sara.id}`, { version: sara.version, changes: { status: "confirmed" } });
  check(edit.status === 200, "edit: a teammate confirms one imported guest", brief(edit));
  const u = await A.call("POST", `/api/imports/${job1}/undo`, {});
  check(u.status === 200 && u.data.removed === 2 && u.data.kept === 1, "undo: untouched rows go, the edited one stays", brief(u));
  check(
    u.data.detailsOff === 0 && (await detailsOn()).some((d) => d.id === seatId),
    "undo: the detail stays on while the kept guest holds a value",
    brief(u),
  );
  const again = await A.call("POST", `/api/imports/${job1}/undo`, {});
  check(again.status === 409 && again.data?.error === "already_undone", "undo: a second tap answers already_undone", brief(again));
}

{
  const eventWithNoKeptGuest = await freshEvent("حفل فحص التراجع");
  const on2 = () => onEventOf(eventWithNoKeptGuest);
  const r = await A.call("POST", `/api/events/${eventWithNoKeptGuest}/import`, seatImport([row("سلطان التخيلي (تجريبي)", "أ 1")]));
  check(
    r.status === 201 && r.data.detailsOn === 1 && (await on2()).some((d) => d.id === seatId),
    "second event: the library detail is switched on there by name",
    brief(r),
  );
  const u = await A.call("POST", `/api/imports/${r.data.jobId}/undo`, {});
  check(
    u.status === 200 && u.data.removed === 1 && u.data.detailsOff === 1 && !(await on2()).some((d) => d.id === seatId),
    "second event: undo removes the guest and switches the detail off",
    brief(u),
  );
  check(
    (await libraryDetails()).some((d) => d.id === seatId && !d.archived),
    "second event: the detail stays in the library for later",
  );
  check(
    (await detailsOn()).some((d) => d.id === seatId),
    "second event: the first event keeps it on",
  );
  const back = await A.call("POST", `/api/events/${eventWithNoKeptGuest}/import`, seatImport([row("سلطان التخيلي (تجريبي)", "أ 2")]));
  check(
    back.status === 201 && back.data.detailsOn === 1 && (await on2()).some((d) => d.id === seatId),
    "second event: a later import switches it on again",
    brief(back),
  );
}

{
  const r = await importInto(A, EV, [{ name: "Dana Testhill (test)", details: { "new:7": "Blue" } }], {
    namedDetails: [{ ref: "new:7", label: "Car colour" }],
  });
  const car = (await libraryDetails()).find((d) => d.labelEn === "Car colour");
  check(
    r.status === 201 && car?.key === "car_colour" && car.labelAr === "Car colour",
    "english: the detail has the English label and the key car_colour",
    brief(r),
  );
}

{
  const E = await freshEvent("حفل فحص الحد الأعلى");
  const rows = Array.from({ length: 3000 }, (_, i) => ({
    name: `ضيف الحد ${i + 1} (تجريبي)`,
    phone: `0525${String(i).padStart(6, "0")}`,
    details: { "new:1": `ق ${i + 1}` },
  }));
  const liveGuests = () => countIn(`SELECT count(*) FROM guest WHERE event_id='${E}' AND deleted_at IS NULL`);
  const t0 = Date.now();
  const r = await importInto(A, E, rows, named(`قاعة الحد ${RUN}`));
  const took = Date.now() - t0;
  check(
    r.status === 201 && r.data.added === 3000 && (await liveGuests()) === 3000,
    "cap: 3,000 rows with phones and a named detail commit in one request",
    `${brief(r)}; ${took} ms on the local D1`,
  );
  const t1 = Date.now();
  const u = await A.call("POST", `/api/imports/${r.data.jobId}/undo`, {});
  check(
    u.status === 200 && (await liveGuests()) === 0 && (await onEventOf(E)).length === 0,
    "cap: its undo removes all 3,000 and switches the detail off",
    `${brief(u)}; ${Date.now() - t1} ms`,
  );
}

const storedSummary = async (jobId) => JSON.parse(await one(`SELECT summary FROM import_job WHERE id='${jobId}'`));

{
  const E = await freshEvent("حفل فحص السجل");
  const victim = await A.call("POST", "/api/library/details", { labelAr: `الطرف ${RUN}`, kind: "text" });
  const claim = { on: [victim.data.detail.id], used: [victim.data.detail.id] };
  const r = await importInto(A, E, [row("عبير السجل (تجريبي)")], {
    summary: { detailsOn: [victim.data.detail.id], named: claim, details: claim },
  });
  const stored = await storedSummary(r.data.jobId);
  check(
    !("detailsOn" in stored) && !("named" in stored) && !("details" in stored),
    "record: the job keeps none of the browser's extra keys",
    JSON.stringify(stored),
  );
}

{
  const E = await freshEvent("حفل فحص التاريخ");
  const label = `وصول ${RUN}`;
  await A.call("POST", "/api/library/details", { labelAr: label, kind: "date" });
  const r = await importInto(A, E, [row("جود التاريخ (تجريبي)", "بعد العيد"), row("رهف التاريخ (تجريبي)", "2026-12-30")], named(label));
  check(
    r.status === 201 &&
      r.data.added === 1 &&
      r.data.skipped.length === 1 &&
      /^detail_invalid:/.test(r.data.skipped[0].error) &&
      r.data.skipped[0].detail?.labelAr === label,
    "date detail: the row whose value does not fit is skipped, named by the detail",
    brief(r),
  );
}

{
  const E = await freshEvent("حفل فحص الأسماء");
  for (const [label, reason] of [
    [7, "label_not_text"],
    [{ a: 1 }, "label_not_text"],
    ["‏", "label_empty"],
    ["الجوال", "label_fixed_field"],
    ["Name", "label_fixed_field"],
    ["ب".repeat(81), "label_too_long"],
  ]) {
    const r = await importInto(A, E, [row("فهد الأسماء (تجريبي)")], named(label));
    check(
      r.status === 400 && r.data?.error === "named_details_invalid" && r.data?.reason === reason,
      `names: ${JSON.stringify(label).slice(0, 20)} is refused (${reason})`,
      brief(r),
    );
  }
  const tooMany = await importInto(A, E, [row("فهد الأسماء (تجريبي)")], {
    namedDetails: Array.from({ length: 11 }, (_, i) => ({ ref: `new:${i}`, label: `حقل ${i} ${RUN}` })),
  });
  check(
    tooMany.status === 400 && tooMany.data?.reason === "too_many_named",
    "names: an eleventh named detail is refused (too_many_named)",
    brief(tooMany),
  );
  check((await countIn(`SELECT count(*) FROM guest WHERE event_id='${E}'`)) === 0, "names: nothing was written");
}

{
  const E = await freshEvent("حفل فحص الاستعمال");
  const label = `مقعد الاستعمال ${RUN}`;
  await importInto(A, E, [row("رنا الاستعمال (تجريبي)", "أ 1")], named(label));
  const id = (await libraryDetails()).find((d) => d.labelAr === label).id;
  const b = await importInto(A, E, [{ name: "دانة الاستعمال (تجريبي)", status: "not_called", seats: 1, details: { [id]: "ب 2" } }], {
    mapping: { الاسم: "name", المقعد: `detail:${id}` },
  });
  const stored = await storedSummary(b.data.jobId);
  check(
    JSON.stringify(stored.details) === JSON.stringify({ on: [], used: [id] }),
    "used: the ordinary import records the detail its rows hold a value in",
    JSON.stringify(stored.details),
  );
}

{
  const E = await freshEvent("حفل فحص المغلق");
  await A.call("POST", `/api/events/${E}/status`, { action: "close" });
  const r = await importInto(A, E, [row("نهى المغلق (تجريبي)", "أ")], named(`مغلق ${RUN}`));
  check(r.status === 409 && r.data?.error === "event_closed", "close: an import into a closed event answers 409 event_closed", brief(r));
}

{
  const LIBRARY_CAP = 60;
  const E = await freshEvent("حفل فحص الحد");
  const have = (await libraryDetails()).length;
  for (let i = have; i < LIBRARY_CAP; i++) {
    const made = await A.call("POST", "/api/library/details", { labelAr: `حقل الحد ${RUN} ${i}`, kind: "text" });
    if (made.status !== 201) throw new Error(`filling the library: ${brief(made)}`);
  }
  const full = (await libraryDetails()).length;
  const r = await importInto(A, E, [row("سلوى الحد (تجريبي)", "أ")], named(`جديد بعد الحد ${RUN}`));
  check(
    full === LIBRARY_CAP && r.status === 400 && r.data?.error === "too_many_details",
    "cap: at 60 details a new name is refused (400 too_many_details)",
    `${full} details; ${brief(r)}`,
  );
  check((await libraryDetails()).length === LIBRARY_CAP && (await guestsNowIn(E)).length === 0, "cap: the refused import wrote nothing");
  const known = await importInto(A, E, [row("سلوى الحد (تجريبي)", "أ")], named(`حقل الحد ${RUN} ${LIBRARY_CAP - 1}`));
  check(
    known.status === 201 && known.data.added === 1 && known.data.detailsOn === 1,
    "cap: a name the library has still lands at the cap",
    brief(known),
  );
}

end();
