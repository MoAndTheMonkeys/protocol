const { playwright, DESK, PHONE, openContext, outDir, readSeed, shooter, watchErrors } = require("./lib/browser.cjs");
const { Client, localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const out = outDir(process.argv[2]);
const seed = readSeed();
const BASE = localBase(seed.base);
const { E2 } = seed.events;
const HALLS_POLL_MS = 4000;
const { check, note, end } = proofs();
const problems = [];
const shot = shooter(out);
const appears = (loc, timeout = 10000) =>
  loc
    .first()
    .waitFor({ timeout })
    .then(
      () => true,
      () => false,
    );
const gone = (loc, timeout = 10000) =>
  loc
    .first()
    .waitFor({ state: "detached", timeout })
    .then(
      () => true,
      () => false,
    );
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const teammate = new Client(BASE, { ip: null });
for (const { name, value } of seed.sessions.admin) teammate.cookies.set(name, value);
const admin = (method, p, data) => teammate.call(method, p, data);
const hallsNow = async () => (await admin("GET", `/api/events/${E2}/halls`)).data.halls;
const hallOf = async (id) => (await hallsNow()).find((h) => h.id === id);
const zoneOf = async (id) => (await hallsNow()).flatMap((h) => h.zones).find((z) => z.id === id);
const teamHall = async (id, patch) => admin("PATCH", `/api/events/${E2}/halls/${id}`, { version: (await hallOf(id)).version, ...patch });
const teamZone = async (id, patch) => admin("PATCH", `/api/events/${E2}/zones/${id}`, { version: (await zoneOf(id)).version, ...patch });

async function open(browser, device, lang) {
  const ctx = await openContext(browser, { device, lang, base: BASE, cookies: seed.sessions.mgrIdle, pinLanguage: lang === "en" });
  const page = await ctx.newPage();
  watchErrors(page, problems, lang);
  page.on("console", (m) => {
    if (m.type() === "error" && !/status of 4\d\d|Content Security Policy|Refused to/.test(m.text()))
      problems.push(`${lang} console: ${m.text().slice(0, 160)}`);
  });
  const reads = [];
  page.on("response", (r) => {
    const u = new URL(r.url());
    if (r.request().method() === "GET" && u.pathname === `/api/events/${E2}/halls` && u.searchParams.has("edit")) reads.push(Date.now());
  });
  const readsAfter = async (n) => {
    const from = reads.length;
    const deadline = Date.now() + (n + 1) * HALLS_POLL_MS;
    while (reads.length < from + n && Date.now() < deadline) await sleep(100);
    await sleep(400);
    return reads.length - from;
  };
  await page.goto(`${BASE}/e/${E2}/halls`);
  await page.locator("section[data-hall]").first().waitFor({ timeout: 20000 });
  return { ctx, page, readsAfter };
}

const card = (page, id) => page.locator(`section[data-hall="${id}"]`);
const hallForm = (page, id) => card(page, id).locator("form.sx-hallform");
const hallInput = (page, id, i) => hallForm(page, id).locator("input.input").nth(i);
const zoneRow = (page, id) => page.locator(`form.sx-zonerow[data-zone="${id}"]`);
const zoneInput = (page, id, i) => zoneRow(page, id).locator("input.input").nth(i);
async function openHall(page, id) {
  const head = card(page, id).locator(".sx-hallhead");
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await hallForm(page, id).waitFor({ timeout: 10000 });
}
async function openZone(page, id) {
  const head = zoneRow(page, id).locator(".sx-zonehead");
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
}
async function press(button) {
  await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await button.click();
}
async function typeAt(box, text, caret) {
  await box.click();
  await box.fill(text);
  await box.evaluate((el, c) => {
    el.setSelectionRange(c, c);
    el.__sameElementMark = true;
  }, caret);
}
const markFocus = async (box) => {
  await box.click();
  await box.evaluate((el) => {
    el.__sameElementMark = true;
  });
};
const probe = (box) =>
  box
    .evaluate((el) => ({
      value: el.value,
      same: el.__sameElementMark === true,
      focused: document.activeElement === el,
      caret: el.selectionStart,
    }))
    .catch(() => ({ value: null, same: false, focused: false, caret: null }));
const kept = (st, text, caret) => st.value === text && st.same && st.focused && (caret === undefined || st.caret === caret);
const waitValue = (box, text, timeout) =>
  box
    .evaluate(
      (el, a) =>
        new Promise((resolve) => {
          const end = Date.now() + a.timeout;
          const tick = () => (el.value === a.text ? resolve(true) : Date.now() > end ? resolve(false) : setTimeout(tick, 50));
          tick();
        }),
      { text, timeout },
    )
    .catch(() => false);

const L = (lang) =>
  lang === "en"
    ? {
        hallStale: "A teammate changed this hall a moment ago, so your change was not saved. What you typed is still here",
        zoneStale: "A teammate changed this zone a moment ago, so your change was not saved. What you typed is still here",
        addZone: "Add a zone",
        table1Stale: "A teammate changed table 1 a moment ago, so it was left as it was. The page is up to date now.",
        tablesStale: "a moment ago, so those were left as they were. The page is up to date now.",
        hallGone: "A teammate deleted this hall a moment ago.",
        zoneGone: "A teammate deleted this zone a moment ago.",
        close: "Close",
        cancel: "Cancel",
        generic: "Something went wrong",
        closed: "The event is closed.",
        rangeGone: "The tables with these numbers were deleted.",
      }
    : {
        hallStale: "غير زميل هذه القاعة قبل قليل، فلم يحفظ تعديلك. ما كتبته باق هنا",
        zoneStale: "غير زميل هذه المنطقة قبل قليل، فلم يحفظ تعديلك. ما كتبته باق هنا",
        addZone: "أضف منطقة",
        table1Stale: "غير زميل الطاولة 1 قبل قليل، فبقيت كما هي. الصفحة محدثة الآن.",
        tablesStale: "قبل قليل، فبقيت كما هي. الصفحة محدثة الآن.",
        hallGone: "حذف زميل هذه القاعة قبل قليل.",
        zoneGone: "حذف زميل هذه المنطقة قبل قليل.",
        close: "إغلاق",
        cancel: "إلغاء",
        generic: "حدث خطأ",
        closed: "الفعالية مغلقة.",
        rangeGone: "حذفت الطاولات التي بهذه الأرقام.",
      };
const teamDelete = async (kind, id, more = {}) =>
  admin("DELETE", `/api/events/${E2}/${kind}/${id}`, {
    version: (kind === "halls" ? await hallOf(id) : await zoneOf(id)).version,
    ...more,
  });
async function seatGuest(zoneId, n, i) {
  const g = (
    await admin("POST", `/api/events/${E2}/guests`, {
      honorific: "الأستاذ",
      name: `ضيف مسكن تجريبي ${n}-${i}`,
      phone: `05209994${n}${i}`,
      position: "مدير تجريبي",
    })
  ).data.guest;
  const sessionId = (await admin("GET", `/api/events/${E2}/halls`)).data.sessions[0]?.id ?? null;
  return admin("POST", `/api/events/${E2}/seating/place`, { sessionId, zoneId, items: [{ guestId: g.id, version: 0 }] });
}
const sheet = (page) => page.getByRole("dialog");
async function confirmDelete(page) {
  const ask = page.getByRole("dialog").filter({ hasText: /لا تراجع عن الحذف|cannot be undone/ });
  await ask.locator("button.btn.danger").click();
  await ask.waitFor({ state: "detached" });
}
async function applyRun(page, hallId) {
  const answer = page
    .waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `/api/events/${E2}/halls/${hallId}/tables`, {
      timeout: 10000,
    })
    .then(
      async (r) => ({ status: r.status(), body: await r.json().catch(() => null) }),
      () => ({ status: 0, body: null }),
    );
  await card(page, hallId)
    .locator("details.sx-trange button.btn.primary")
    .click({ timeout: 5000 })
    .catch(() => {});
  return answer;
}
const labelsOf = async (hallId) => Object.fromEntries((await hallOf(hallId)).zones.map((z) => [z.tableNo, z.label]));

async function drafts(browser, device, label, lang, n) {
  const tag = `${label} ${lang}`;
  const s = L(lang);
  const ho = (await admin("POST", `/api/events/${E2}/halls`, { name: `قاعة المسودات ${n}`, seats: 100 })).data.hall;
  const zoneBody = (name, seats) => ({ name, nameEn: null, seats, typeId: null, numbering: null });
  const z1 = (await admin("POST", `/api/events/${E2}/halls/${ho.id}/zones`, zoneBody(`الصفوف الأمامية ${n}`, 20))).data.zone;
  const z2 = (await admin("POST", `/api/events/${E2}/halls/${ho.id}/zones`, zoneBody(`الشرفة ${n}`, 30))).data.zone;
  const ht = (
    await admin("POST", `/api/events/${E2}/halls`, {
      name: `قاعة الولائم ${n}`,
      tables: { count: 3, seats: 6, word: "طاولة", firstNo: 1, numbered: true },
    })
  ).data.hall;
  const [t1, t2] = ht.zones;

  let { ctx, page, readsAfter } = await open(browser, device, lang);
  const p = `${label}-${lang}`;

  await openHall(page, ho.id);
  const name = hallInput(page, ho.id, 0);
  const seats = hallInput(page, ho.id, 2);
  await seats.fill("150");
  const typedHall = `القاعة الجديدة ${n}، لم تحفظ`;
  await typeAt(name, typedHall, 4);
  const teamName = `قاعة غيرها زميل ${n}`;
  const r1 = await teamHall(ho.id, { name: teamName });
  let reads = await readsAfter(3);
  let st = await probe(name);
  const head = (await card(page, ho.id).locator(".sx-hallhead b").textContent()) ?? "";
  check(
    r1.status === 200 && reads >= 3 && head === teamName && kept(st, typedHall, 4),
    `hall ${tag}: a hall's unsaved name keeps its text, focus and caret across ${reads} reads after a teammate renamed the hall`,
    `heading ${head === teamName ? "shows the teammate's name" : JSON.stringify(head)}, field ${JSON.stringify(st)}`,
  );
  check((await seats.inputValue().catch(() => null)) === "150", `hall ${tag}: its unsaved seats stay too`);
  await shot(page, `${p}-01-hall-typing-kept.png`);
  let save = hallForm(page, ho.id).locator("button.btn.primary");
  const couldSave = (await save.count()) === 1;
  if (couldSave) await press(save);
  let warned = await appears(hallForm(page, ho.id).locator(".notice.warn", { hasText: s.hallStale }), couldSave ? 6000 : 1);
  st = await probe(name);
  let stored = await hallOf(ho.id);
  check(
    couldSave &&
      warned &&
      st.value === typedHall &&
      (await seats.inputValue()) === "150" &&
      (await save.count()) === 1 &&
      stored.name === teamName &&
      stored.seats === 100,
    `hall ${tag}: saving it says a teammate changed the hall and keeps the typed name and seats to save again; nothing written over yet`,
    couldSave
      ? `message ${warned}, name ${JSON.stringify(st.value)}, seats ${await seats.inputValue()}, stored ${JSON.stringify(stored.name)}`
      : "no Save button: the typing was gone",
  );
  await shot(page, `${p}-02-hall-stale-message.png`);
  const again1 = `${teamName}، معدلة`;
  await name.fill(again1);
  await press(save);
  const firstSaved = await gone(save, 8000);
  const again2 = `${teamName}، معدلة مرتين`;
  await name.fill(again2);
  await press(save);
  const secondSaved = await gone(save, 8000);
  stored = await hallOf(ho.id);
  const leftWarn = await hallForm(page, ho.id).locator(".notice.warn").count();
  check(
    firstSaved && secondSaved && stored.name === again2 && leftWarn === 0,
    `hall ${tag}: the change made again saves, and a second save right after it lands too`,
    `stored ${JSON.stringify(stored.name)}, message left ${leftWarn}`,
  );

  await markFocus(name);
  const teamName2 = `قاعة غيرها زميل مرة أخرى ${n}`;
  await teamHall(ho.id, { name: teamName2 });
  const took = await waitValue(name, teamName2, 9000);
  st = await probe(name);
  check(
    took && st.same && st.focused,
    `hall ${tag}: with nothing typed, the hall's name takes the teammate's change in place, the focus kept`,
    JSON.stringify(st),
  );

  await openZone(page, z1.id);
  const zname = zoneInput(page, z1.id, 0);
  const typedZone = `صف الضيوف ${n}، لم يحفظ`;
  await typeAt(zname, typedZone, 3);
  const teamZoneName = `منطقة غيرها زميل ${n}`;
  const r2 = await teamZone(z1.id, { name: teamZoneName });
  reads = await readsAfter(3);
  st = await probe(zname);
  check(
    r2.status === 200 && reads >= 3 && kept(st, typedZone, 3),
    `zone ${tag}: a zone's unsaved name keeps its text, focus and caret across ${reads} reads after a teammate renamed the zone`,
    JSON.stringify(st),
  );
  await shot(page, `${p}-03-zone-typing-kept.png`);
  save = zoneRow(page, z1.id).locator("button.btn.primary");
  const couldSaveZone = (await save.count()) === 1;
  if (couldSaveZone) await press(save);
  warned = await appears(zoneRow(page, z1.id).locator(".notice.warn", { hasText: s.zoneStale }), couldSaveZone ? 6000 : 1);
  st = await probe(zname);
  let storedZone = await zoneOf(z1.id);
  check(
    couldSaveZone && warned && st.value === typedZone && (await save.count()) === 1 && storedZone.name === teamZoneName,
    `zone ${tag}: saving it says a teammate changed the zone and keeps the typed name to save again; nothing written over yet`,
    couldSaveZone
      ? `message ${warned}, name ${JSON.stringify(st.value)}, stored ${JSON.stringify(storedZone.name)}`
      : "no Save button: the typing was gone",
  );
  await shot(page, `${p}-04-zone-stale-message.png`);
  const zAgain1 = `${teamZoneName}، معدلة`;
  await zname.fill(zAgain1);
  await press(save);
  const zFirst = await gone(save, 8000);
  const zAgain2 = `${teamZoneName}، معدلة مرتين`;
  await zname.fill(zAgain2);
  await press(save);
  const zSecond = await gone(save, 8000);
  storedZone = await zoneOf(z1.id);
  check(
    zFirst && zSecond && storedZone.name === zAgain2 && (await zoneRow(page, z1.id).locator(".notice.warn").count()) === 0,
    `zone ${tag}: the change made again saves, and a second save right after it lands too`,
    `stored ${JSON.stringify(storedZone.name)}`,
  );

  await openZone(page, z2.id);
  const z2name = zoneInput(page, z2.id, 0);
  await markFocus(z2name);
  await teamZone(z2.id, { seats: 33 });
  const tookSeats = await waitValue(zoneInput(page, z2.id, 1), "33", 9000);
  st = await probe(z2name);
  check(
    tookSeats && st.same && st.focused,
    `zone ${tag}: with nothing typed, a zone takes the teammate's new seats in place, the focus kept in its name`,
    JSON.stringify(st),
  );

  await card(page, ho.id).getByRole("button", { name: s.addZone }).click();
  const newName = page.locator("form.sx-zonerow.new input.input").first();
  const typedNew = `منطقة جديدة ${n}`;
  await typeAt(newName, typedNew, 2);
  await teamZone(z2.id, { seats: 34 });
  reads = await readsAfter(2);
  st = await probe(newName);
  check(
    kept(st, typedNew, 2),
    `zone ${tag}: a new zone's unsaved name stays across ${reads} reads after a teammate saved another zone`,
    JSON.stringify(st),
  );

  await openHall(page, ht.id);
  const tname = hallInput(page, ht.id, 0);
  const typedT = `قاعة الولائم الكبرى ${n}`;
  await typeAt(tname, typedT, 2);
  const r3 = await teamZone(t1.id, { seats: 8 });
  reads = await readsAfter(3);
  st = await probe(tname);
  const line =
    (await card(page, ht.id)
      .locator(".sx-hallseats")
      .textContent()
      .catch(() => "")) ?? "";
  check(
    r3.status === 200 && kept(st, typedT, 2) && /20/.test(line),
    `tables ${tag}: a tables hall's unsaved name stays across ${reads} reads after a teammate resized one of its tables`,
    `seats line ${JSON.stringify(line)}, field ${JSON.stringify(st)}`,
  );
  await shot(page, `${p}-05-tables-hall-typing-kept.png`);

  await card(page, ht.id).locator("details.sx-trange summary").click();
  const runLabel = card(page, ht.id).locator("details.sx-trange input.input").nth(2);
  const typedLabel = `الصف الأول ${n}`;
  await typeAt(runLabel, typedLabel, 3);
  await teamZone(t2.id, { seats: 7 });
  reads = await readsAfter(2);
  st = await probe(runLabel);
  check(
    kept(st, typedLabel, 3),
    `tables ${tag}: the run of tables' unsaved label stays across ${reads} reads after a teammate changed a table in the run`,
    JSON.stringify(st),
  );

  await runLabel.fill("");
  await readsAfter(1);
  const typedRun = `الصف الأمامي ${n}`;
  await typeAt(runLabel, typedRun, 2);
  const teamLabel = `ضيوف الزميل ${n}`;
  const r5 = await teamZone(t1.id, { label: teamLabel });
  const shownTeam = await appears(card(page, ht.id).locator(".sx-tglabel", { hasText: teamLabel }), 12000);
  let answer = await applyRun(page, ht.id);
  let toastSaid = await appears(page.locator(".toast", { hasText: s.table1Stale }), 5000);
  let labels = await labelsOf(ht.id);
  check(
    r5.status === 200 &&
      shownTeam &&
      answer.status === 200 &&
      JSON.stringify(answer.body?.stale) === "[1]" &&
      labels[1] === teamLabel &&
      labels[2] === typedRun &&
      labels[3] === typedRun &&
      toastSaid,
    `bulk ${tag}: a run's label begun before a teammate labelled table 1 leaves table 1 alone and says so, though the page had shown the teammate's label`,
    `shown ${shownTeam}, answer ${answer.status} stale ${JSON.stringify(answer.body?.stale)}, labels ${JSON.stringify(labels)}, message ${toastSaid}`,
  );
  await shot(page, `${p}-07-bulk-stale-named.png`);

  const typedRun2 = `الصف الخلفي ${n}`;
  await typeAt(runLabel, typedRun2, 2);
  const teamLabel2 = `ضيوف الزميل الثاني ${n}`;
  for (const z of ht.zones) await teamZone(z.id, { label: teamLabel2 });
  const shownAll =
    (await appears(card(page, ht.id).locator(".sx-tglabel", { hasText: teamLabel2 }), 12000)) &&
    (await appears(card(page, ht.id).locator(".sx-tgroup", { hasText: teamLabel2 }).locator(".sx-ttile").nth(2), 6000));
  answer = await applyRun(page, ht.id);
  toastSaid = await appears(page.locator(".toast", { hasText: s.tablesStale }), 5000);
  labels = await labelsOf(ht.id);
  const draftKept = await runLabel.inputValue().catch(() => null);
  check(
    shownAll &&
      answer.status === 409 &&
      JSON.stringify(answer.body?.stale) === "[1,2,3]" &&
      Object.values(labels).every((x) => x === teamLabel2) &&
      toastSaid &&
      draftKept === typedRun2,
    `bulk ${tag}: every table of the run changed since the draft began: nothing written, all three named, the draft kept`,
    `answer ${answer.status} stale ${JSON.stringify(answer.body?.stale)}, labels ${JSON.stringify(labels)}, message ${toastSaid}, field ${JSON.stringify(draftKept)}`,
  );
  answer = await applyRun(page, ht.id);
  labels = await labelsOf(ht.id);
  check(
    answer.status === 200 && JSON.stringify(answer.body?.stale) === "[]" && Object.values(labels).every((x) => x === typedRun2),
    `bulk ${tag}: applied again on what the page now shows, the label lands on all three`,
    `answer ${answer.status} stale ${JSON.stringify(answer.body?.stale)}, labels ${JSON.stringify(labels)}`,
  );
  const typedRun3 = `الصف الأوسط ${n}`;
  await typeAt(runLabel, typedRun3, 1);
  answer = await applyRun(page, ht.id);
  labels = await labelsOf(ht.id);
  check(
    answer.status === 200 && JSON.stringify(answer.body?.stale) === "[]" && Object.values(labels).every((x) => x === typedRun3),
    `bulk ${tag}: a new label typed right after that save lands on all three, none named as a teammate's`,
    `answer ${answer.status} stale ${JSON.stringify(answer.body?.stale)}, labels ${JSON.stringify(labels)}`,
  );
  await ctx.close();

  ({ ctx, page, readsAfter } = await open(browser, device, lang));
  const order = (await hallsNow()).map((h) => h.id);
  const first = order[0];
  await openHall(page, first);
  const fname = hallInput(page, first, 0);
  const shownFirst = (await fname.count()) === 1;
  const typedFirst = `القاعة الأولى ${n}، لم تحفظ`;
  if (shownFirst) await typeAt(fname, typedFirst, 2);
  const r4 = await admin("PUT", `/api/events/${E2}/halls/order`, { ids: [order.at(-1), ...order.slice(0, -1)] });
  reads = await readsAfter(3);
  st = await probe(fname);
  const firstNow = await page.locator("section[data-hall]").first().getAttribute("data-hall");
  check(
    shownFirst && r4.status === 200 && firstNow === order.at(-1) && st.value === typedFirst && st.same,
    `order ${tag}: the open hall stays open with its unsaved name after a teammate moved another hall to the top`,
    `moved ${firstNow === order.at(-1)}, field ${JSON.stringify(st)}`,
  );
  await shot(page, `${p}-06-order-typing-kept.png`);
  await ctx.close();

  const hd = (await admin("POST", `/api/events/${E2}/halls`, { name: `قاعة ستحذف ${n}`, seats: 90 })).data.hall;
  const zd1 = (await admin("POST", `/api/events/${E2}/halls/${hd.id}/zones`, zoneBody(`منطقة أحذفها ${n}`, 10))).data.zone;
  const zd2 = (await admin("POST", `/api/events/${E2}/halls/${hd.id}/zones`, zoneBody(`منطقة يحذفها زميل ${n}`, 10))).data.zone;
  const zd3 = (await admin("POST", `/api/events/${E2}/halls/${hd.id}/zones`, zoneBody(`منطقة في القاعة ${n}`, 10))).data.zone;
  const he = (await admin("POST", `/api/events/${E2}/halls`, { name: `قاعة أحذفها ${n}`, seats: 40 })).data.hall;
  ({ ctx, page, readsAfter } = await open(browser, device, lang));
  await openHall(page, hd.id);
  await openZone(page, zd2.id);
  const zdName = zoneInput(page, zd2.id, 0);
  const typedZd = `منطقة كتبت فيها ${n}`;
  await typeAt(zdName, typedZd, 3);
  const rz = await teamDelete("zones", zd2.id);
  reads = await readsAfter(2);
  const zoneSaid = await appears(zoneRow(page, zd2.id).locator(".notice", { hasText: s.zoneGone }), 1000);
  const zoneText = await zdName.inputValue({ timeout: 1000 }).catch(() => null);
  check(
    rz.status === 200 && zoneSaid && zoneText === typedZd,
    `deleted ${tag}: a zone a teammate deleted while it was typed in stays with its text across ${reads} reads and says a teammate deleted it`,
    `note ${zoneSaid}, field ${JSON.stringify(zoneText)}`,
  );
  await shot(page, `${p}-08-zone-deleted-note.png`);
  const zoneLocked = await zdName.isDisabled({ timeout: 1000 }).catch(() => false);
  await zoneRow(page, zd2.id)
    .getByRole("button", { name: s.close })
    .click({ timeout: 3000 })
    .catch(() => {});
  check(
    zoneSaid && zoneLocked && (await gone(zoneRow(page, zd2.id), 3000)),
    `deleted ${tag}: its fields are read only, and closing the note takes the zone away`,
  );

  await openZone(page, zd1.id);
  await press(zoneRow(page, zd1.id).locator("button.link.danger"));
  await confirmDelete(page);
  const ownZoneGone = await gone(zoneRow(page, zd1.id), 8000);
  await readsAfter(1);
  const ownZoneNote = await page.locator(".notice", { hasText: s.zoneGone }).count();
  check(
    ownZoneGone && ownZoneNote === 0,
    `deleted ${tag}: a zone this person deletes goes, with no note about a teammate`,
    `gone ${ownZoneGone}, notes ${ownZoneNote}`,
  );

  await openZone(page, zd3.id);
  const zd3Name = zoneInput(page, zd3.id, 0);
  const typedZd3 = `منطقة في قاعة محذوفة ${n}`;
  await typeAt(zd3Name, typedZd3, 2);
  const hdName = hallInput(page, hd.id, 0);
  const typedHd = `قاعة كتبت فيها ${n}`;
  await typeAt(hdName, typedHd, 2);
  const rh = await teamDelete("halls", hd.id);
  reads = await readsAfter(2);
  const hallSaid = await appears(card(page, hd.id).locator(".notice", { hasText: s.hallGone }), 1000);
  const hallText = await hdName.inputValue({ timeout: 1000 }).catch(() => null);
  const zoneInHall = await zd3Name.inputValue({ timeout: 1000 }).catch(() => null);
  check(
    rh.status === 200 && hallSaid && hallText === typedHd && zoneInHall === typedZd3,
    `deleted ${tag}: a hall a teammate deleted while it was typed in stays with its text and its zone's across ${reads} reads and says a teammate deleted it`,
    `note ${hallSaid}, hall ${JSON.stringify(hallText)}, zone ${JSON.stringify(zoneInHall)}`,
  );
  await shot(page, `${p}-09-hall-deleted-note.png`);
  const hallLocked = await hdName.isDisabled({ timeout: 1000 }).catch(() => false);
  await card(page, hd.id)
    .getByRole("button", { name: s.close })
    .click({ timeout: 3000 })
    .catch(() => {});
  check(
    hallSaid && hallLocked && (await gone(card(page, hd.id), 3000)),
    `deleted ${tag}: its fields are read only, and closing the note takes the hall away`,
  );

  await openHall(page, he.id);
  await press(card(page, he.id).locator(".sx-zones > button.link.danger"));
  await confirmDelete(page);
  const ownHallGone = await gone(card(page, he.id), 8000);
  await readsAfter(1);
  const ownHallNote = await page.locator(".notice", { hasText: s.hallGone }).count();
  check(
    ownHallGone && ownHallNote === 0,
    `deleted ${tag}: a hall this person deletes goes, with no note about a teammate`,
    `gone ${ownHallGone}, notes ${ownHallNote}`,
  );
  await ctx.close();

  const hx = (await admin("POST", `/api/events/${E2}/halls`, { name: `قاعة بضيوف ${n}`, seats: 90 })).data.hall;
  const zc = (await admin("POST", `/api/events/${E2}/halls/${hx.id}/zones`, zoneBody(`منطقة ألغيت حذفها ${n}`, 10))).data.zone;
  const zk = (await admin("POST", `/api/events/${E2}/halls/${hx.id}/zones`, zoneBody(`منطقة أحذفها بضيوفها ${n}`, 10))).data.zone;
  const zf = (await admin("POST", `/api/events/${E2}/halls/${hx.id}/zones`, zoneBody(`منطقة سبقني زميل إليها ${n}`, 10))).data.zone;
  const hy = (await admin("POST", `/api/events/${E2}/halls`, { name: `قاعة ألغيت حذفها ${n}`, seats: 50 })).data.hall;
  const zy = (await admin("POST", `/api/events/${E2}/halls/${hy.id}/zones`, zoneBody(`منطقة القاعة ${n}`, 10))).data.zone;
  const hz = (await admin("POST", `/api/events/${E2}/halls`, { name: `قاعة أحذفها بضيوفها ${n}`, seats: 50 })).data.hall;
  const zz = (await admin("POST", `/api/events/${E2}/halls/${hz.id}/zones`, zoneBody(`منطقة القاعة الأخرى ${n}`, 10))).data.zone;
  const seated = await Promise.all(
    [
      [zc, 1],
      [zk, 2],
      [zf, 3],
      [zy, 4],
      [zz, 5],
    ].map(([z, i]) => seatGuest(z.id, n, i)),
  );
  check(
    seated.every((r) => r.status === 200),
    `occupied ${tag}: a guest is seated in each zone the next checks delete`,
    seated.map((r) => r.status).join(","),
  );
  ({ ctx, page, readsAfter } = await open(browser, device, lang));
  await openHall(page, hx.id);

  await openZone(page, zc.id);
  const zcName = zoneInput(page, zc.id, 0);
  const typedZc = `منطقة بضيوف كتبت فيها ${n}`;
  await typeAt(zcName, typedZc, 3);
  await press(zoneRow(page, zc.id).locator("button.link.danger"));
  await confirmDelete(page);
  const askedZc = await appears(sheet(page), 6000);
  await sheet(page)
    .getByRole("button", { name: s.cancel, exact: true })
    .click({ timeout: 3000 })
    .catch(() => {});
  const cancelledZc = await gone(sheet(page), 3000);
  const rzc = await teamDelete("zones", zc.id, { confirm: true });
  reads = await readsAfter(2);
  const zcSaid = await appears(zoneRow(page, zc.id).locator(".notice", { hasText: s.zoneGone }), 1000);
  const zcText = await zcName.inputValue({ timeout: 1000 }).catch(() => null);
  const zcLocked = await zcName.isDisabled({ timeout: 1000 }).catch(() => false);
  check(
    askedZc && cancelledZc && rzc.status === 200 && zcSaid && zcText === typedZc && zcLocked,
    `occupied ${tag}: after this person cancelled deleting a zone with a guest, a teammate's delete of it keeps the typing read only across ${reads} reads with the note`,
    `asked ${askedZc}, cancelled ${cancelledZc}, team ${rzc.status}, note ${zcSaid}, field ${JSON.stringify(zcText)}, read only ${zcLocked}`,
  );
  await shot(page, `${p}-10-cancelled-zone-deleted-note.png`);
  await zoneRow(page, zc.id)
    .getByRole("button", { name: s.close })
    .click({ timeout: 3000 })
    .catch(() => {});

  await openZone(page, zk.id);
  await press(zoneRow(page, zk.id).locator("button.link.danger"));
  await confirmDelete(page);
  const askedZk = await appears(sheet(page), 6000);
  const delZk = page
    .waitForResponse((r) => r.request().method() === "DELETE" && r.url().endsWith(`/zones/${zk.id}`), { timeout: 8000 })
    .then(
      (r) => r.status(),
      () => 0,
    );
  await sheet(page)
    .locator(".row-actions button.btn.danger")
    .click({ timeout: 3000 })
    .catch(() => {});
  const zkStatus = await delZk;
  const zkGone = await gone(zoneRow(page, zk.id), 8000);
  reads = await readsAfter(1);
  const zkNotes = await page.locator(".notice", { hasText: s.zoneGone }).count();
  check(
    askedZk && zkStatus === 200 && zkGone && zkNotes === 0,
    `occupied ${tag}: a zone with a guest this person deletes at the question goes, with no note about a teammate after ${reads} reads`,
    `asked ${askedZk}, answer ${zkStatus}, gone ${zkGone}, notes ${zkNotes}`,
  );

  await openZone(page, zf.id);
  const zfName = zoneInput(page, zf.id, 0);
  const typedZf = `منطقة حذفها زميل قبلي ${n}`;
  await typeAt(zfName, typedZf, 2);
  await press(zoneRow(page, zf.id).locator("button.link.danger"));
  await confirmDelete(page);
  const askedZf = await appears(sheet(page), 6000);
  const rzf = await teamDelete("zones", zf.id, { confirm: true });
  const zfFirst = await appears(zoneRow(page, zf.id).locator(".notice", { hasText: s.zoneGone }), 9000);
  const delZf = page
    .waitForResponse((r) => r.request().method() === "DELETE" && r.url().endsWith(`/zones/${zf.id}`), { timeout: 8000 })
    .then(
      (r) => r.status(),
      () => 0,
    );
  await sheet(page)
    .locator(".row-actions button.btn.danger")
    .click({ timeout: 3000 })
    .catch(() => {});
  const zfStatus = await delZf;
  reads = await readsAfter(1);
  const zfSaid = await appears(zoneRow(page, zf.id).locator(".notice", { hasText: s.zoneGone }), 1000);
  const zfText = await zfName.inputValue({ timeout: 1000 }).catch(() => null);
  const zfLocked = await zfName.isDisabled({ timeout: 1000 }).catch(() => false);
  const zfGeneric = await page.locator(".toast", { hasText: s.generic }).count();
  check(
    askedZf && rzf.status === 200 && zfStatus === 404 && zfSaid && zfText === typedZf && zfLocked && zfGeneric === 0,
    `occupied ${tag}: this person's delete of a zone, sent from the question after a teammate deleted it and the page said so, is refused and keeps the typing read only with the note, and no general error`,
    `asked ${askedZf}, team ${rzf.status}, note before ${zfFirst}, own ${zfStatus}, note ${zfSaid}, field ${JSON.stringify(zfText)}, read only ${zfLocked}, general errors ${zfGeneric}`,
  );
  await shot(page, `${p}-11-refused-zone-deleted-note.png`);

  await openHall(page, hy.id);
  const hyName = hallInput(page, hy.id, 0);
  const typedHy = `قاعة بضيوف كتبت فيها ${n}`;
  await typeAt(hyName, typedHy, 2);
  await press(card(page, hy.id).locator(".sx-zones > button.link.danger"));
  await confirmDelete(page);
  const askedHy = await appears(sheet(page), 6000);
  await sheet(page)
    .getByRole("button", { name: s.cancel, exact: true })
    .click({ timeout: 3000 })
    .catch(() => {});
  const cancelledHy = await gone(sheet(page), 3000);
  const rhy = await teamDelete("halls", hy.id, { confirm: true });
  reads = await readsAfter(2);
  const hySaid = await appears(card(page, hy.id).locator(".notice", { hasText: s.hallGone }), 1000);
  const hyText = await hyName.inputValue({ timeout: 1000 }).catch(() => null);
  const hyLocked = await hyName.isDisabled({ timeout: 1000 }).catch(() => false);
  check(
    askedHy && cancelledHy && rhy.status === 200 && hySaid && hyText === typedHy && hyLocked,
    `occupied ${tag}: after this person cancelled deleting a hall with a guest, a teammate's delete of it keeps the typing read only across ${reads} reads with the note`,
    `asked ${askedHy}, cancelled ${cancelledHy}, team ${rhy.status}, note ${hySaid}, field ${JSON.stringify(hyText)}, read only ${hyLocked}`,
  );
  await shot(page, `${p}-12-cancelled-hall-deleted-note.png`);
  await card(page, hy.id)
    .getByRole("button", { name: s.close })
    .click({ timeout: 3000 })
    .catch(() => {});

  await openHall(page, hz.id);
  await press(card(page, hz.id).locator(".sx-zones > button.link.danger"));
  await confirmDelete(page);
  const askedHz = await appears(sheet(page), 6000);
  await sheet(page)
    .locator(".row-actions button.btn.danger")
    .click({ timeout: 3000 })
    .catch(() => {});
  const hzGone = await gone(card(page, hz.id), 8000);
  reads = await readsAfter(1);
  const hzNotes = await page.locator(".notice", { hasText: s.hallGone }).count();
  check(
    askedHz && hzGone && hzNotes === 0,
    `occupied ${tag}: a hall with a guest this person deletes at the question goes, with no note about a teammate after ${reads} reads`,
    `asked ${askedHz}, gone ${hzGone}, notes ${hzNotes}`,
  );
  await ctx.close();

  const hr = (
    await admin("POST", `/api/events/${E2}/halls`, {
      name: `قاعة طاولات تحذف ${n}`,
      tables: { count: 3, seats: 6, word: "طاولة", firstNo: 1, numbered: true },
    })
  ).data.hall;
  const hc = (
    await admin("POST", `/api/events/${E2}/halls`, {
      name: `قاعة طاولات تغلق ${n}`,
      tables: { count: 3, seats: 6, word: "طاولة", firstNo: 1, numbered: true },
    })
  ).data.hall;
  ({ ctx, page, readsAfter } = await open(browser, device, lang));
  const rangeOf = (id) => card(page, id).locator("details.sx-trange");
  const rangeNow = async (id) => {
    const r = rangeOf(id);
    if ((await r.count()) !== 1) return { there: false };
    return {
      there: true,
      label: await r
        .locator("input.input")
        .nth(2)
        .inputValue()
        .catch(() => null),
      locked: await r
        .locator("input.input")
        .nth(2)
        .isDisabled()
        .catch(() => false),
      applyOff: await r
        .locator("button.btn.primary")
        .isDisabled()
        .catch(() => false),
      note: (
        (await r
          .locator(".notice")
          .textContent({ timeout: 500 })
          .catch(() => "")) ?? ""
      ).trim(),
    };
  };
  await openHall(page, hr.id);
  await rangeOf(hr.id).locator("summary").click();
  const typedGone = `صف سيحذف ${n}`;
  await typeAt(rangeOf(hr.id).locator("input.input").nth(2), typedGone, 2);
  const removedAll = [];
  for (const z of hr.zones) removedAll.push((await teamDelete("zones", z.id)).status);
  reads = await readsAfter(2);
  const tilesLeft = await card(page, hr.id).locator(".sx-ttile").count();
  let rs = await rangeNow(hr.id);
  check(
    removedAll.every((x) => x === 200) &&
      tilesLeft === 0 &&
      rs.there &&
      rs.label === typedGone &&
      rs.locked &&
      rs.applyOff &&
      rs.note === s.rangeGone,
    `range ${tag}: every table deleted by a teammate, the run's typed label stays read only across ${reads} reads with Apply off and says the tables were deleted`,
    `deletes ${removedAll.join(",")}, tiles ${tilesLeft}, form ${JSON.stringify(rs)}`,
  );
  await rangeOf(hr.id)
    .scrollIntoViewIfNeeded()
    .catch(() => {});
  await shot(page, `${p}-13-range-tables-deleted.png`);

  await openHall(page, hc.id);
  await rangeOf(hc.id).locator("summary").click();
  const typedClosed = `صف قبل الإغلاق ${n}`;
  await typeAt(rangeOf(hc.id).locator("input.input").nth(2), typedClosed, 2);
  const closedNotice = page.getByRole("status").filter({ hasText: s.closed }).first();
  const closing = await admin("POST", `/api/events/${E2}/status`, { action: "close" });
  try {
    const turned = await appears(closedNotice, 9000);
    rs = await rangeNow(hc.id);
    check(
      closing.status === 200 && turned && rs.there && rs.label === typedClosed && rs.locked && rs.applyOff && rs.note === s.closed,
      `range ${tag}: the event closed by a teammate, the run's typed label stays read only with Apply off and the closed sentence`,
      `close ${closing.status}, page read only ${turned}, form ${JSON.stringify(rs)}`,
    );
    await rangeOf(hc.id)
      .scrollIntoViewIfNeeded()
      .catch(() => {});
    await shot(page, `${p}-14-range-event-closed.png`);
  } finally {
    const reopened = await admin("POST", `/api/events/${E2}/status`, { action: "reopen" });
    const back = await gone(closedNotice, 9000);
    rs = await rangeNow(hc.id);
    check(
      reopened.status === 200 && back && rs.there && rs.label === typedClosed && !rs.locked && !rs.applyOff && rs.note === "",
      `range ${tag}: reopened, the same typed label can be applied again`,
      `reopen ${reopened.status}, page writable ${back}, form ${JSON.stringify(rs)}`,
    );
  }
  await ctx.close();
}

(async () => {
  const cr = await playwright.chromium.launch();
  const wk = await playwright.webkit.launch();
  try {
    let n = 0;
    for (const [label, browser, device, lang] of [
      ["desktop", cr, DESK, "ar"],
      ["desktop", cr, DESK, "en"],
      ["phone", wk, PHONE, "ar"],
      ["phone", wk, PHONE, "en"],
    ]) {
      await drafts(browser, device, label, lang, ++n);
    }
  } catch (e) {
    for (const [i, page] of [cr, wk].flatMap((b) => b.contexts().flatMap((c) => c.pages())).entries()) {
      await shot(page, `stopped-${i}.png`).catch(() => {});
      note(`stopped on: ${(await page.locator('[role="dialog"], .toast, .notice').allInnerTexts()).join(" | ").slice(0, 400)}`);
    }
    check(
      false,
      "halls drafts walk stopped",
      String(e?.stack ?? e)
        .replace(/\s+/g, " ")
        .slice(0, 1500),
    );
  } finally {
    await cr.close();
    await wk.close();
  }
  for (const p of problems) note(p);
  end();
})();
