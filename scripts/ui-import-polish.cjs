const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { finishSignInInBrowser } = require("./lib/totp.cjs");
const { playwright, DEVICE_OF, openContext, watchErrors, outDir } = require("./lib/browser.cjs");
const { Client, enrolAuthenticator, firstValue, localBase, localSql, makeOrganisation, runId, signUp } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { openGuest, pickFromMenu } = require("./lib/guests.cjs");
const { openColumns, showAllRows } = require("./lib/importScreen.cjs");

const BASE = localBase(process.env.BASE);
const out = outDir(process.argv[2]);
const RUN = runId();
const sql = localSql(BASE);
const { check, note, end } = proofs();
const problems = [];
let cspNoise = 0;
let contexts = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const settled = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const gate = () => {
  let open;
  const shut = new Promise((r) => {
    open = r;
  });
  return { shut, open };
};

async function organisation(key) {
  const org = `org_uip_${RUN}_${key}`;
  const people = {};
  for (const [role, name] of [
    ["admin", "منى (تجريبي)"],
    ["manager", "خالد (تجريبي)"],
  ]) {
    const client = new Client(BASE);
    const { email, password } = await signUp(client, `ui-polish-${RUN}-${key}-${role}@check.example`, name);
    people[role] = { email, password, client, call: (method, route, body) => client.call(method, route, body) };
  }
  await makeOrganisation(sql, {
    id: org,
    name: `جهة تجريبية ${key}`,
    slug: `uip-${RUN}-${key}`,
    members: Object.entries(people).map(([role, { email }]) => ({ email, role })),
  });
  for (const { email, password, call } of Object.values(people))
    if ((await call("POST", "/api/auth/sign-in/email", { email, password })).status !== 200) throw new Error("sign-in failed");
  people.admin.totpKey = await enrolAuthenticator(people.admin.client, people.admin.password);
  const eventId = await newEvent(people.admin, "حفل الاستيراد (تجريبي)", { venue: "قاعة تجريبية" });
  for (const g of GUESTS_ALREADY_LISTED) {
    const r = await people.admin.call("POST", `/api/events/${eventId}/guests`, g);
    if (r.status !== 201) throw new Error(`seed guest: ${r.status}`);
  }
  return { org, eventId, ...people };
}

async function newEvent(admin, nameAr, more = {}) {
  const ev = await admin.call("POST", "/api/events", {
    nameAr,
    startsOn: "2026-12-31",
    sessions: ["الحفل"],
    categories: [{ name: "الضيوف" }],
    ...more,
  });
  return ev.data.event?.id ?? ev.data.id;
}

const GUESTS_ALREADY_LISTED = [
  { name: "فهد الافتراضي", phone: "0525239999" },
  { name: "هند الشكلي", phone: "0525230060" },
];

const csv = (rows) => "\ufeff" + rows.map((r) => r.join(",")).join("\n") + "\n";
const file = (name, rows) => {
  const f = path.join(out, name);
  fs.writeFileSync(f, csv(rows), "utf8");
  return f;
};
const sheetFile = file("guests-invented.csv", [
  ["م", "الاسم", "الجوال", "الجهة", "رقم المقعد"],
  ["1", "سارة التجريبية", "0525230001", "هيئة تجريبية", "أ 1"],
  ["2", "ناصر التوضيحي", "0525230002", "بنك تجريبي", "أ 2"],
  ["3", "ساره التجريبيه", "0525230009", "شركة تجريبية", "أ 3"],
  ["4", "منيرة الكرتوني", "0525230002", "", "أ 4"],
  ["5", "ناصر التوضيحي", "0525230002", "", "أ 5"],
  ["6", "فهد الافتراضي", "0525230050", "", "أ 6"],
  ["7", "عادل الوهمي", "0525230060", "", "أ 7"],
  ["8", "ريم البرمجي", "0525230070", "", "ب 1"],
  ["9", "", "0525230080", "", ""],
  ["10", "معالي الدكتور خالد الوهمي - مستشار", "0525230090", "", "ب 2"],
  ["11", "سلطان التخيلي", "", "", "ب 3"],
  ["12", "لمى الروائي", "0525230100", "", "ب 4"],
]);
const otherFile = file("guests-other-invented.csv", [
  ["الاسم", "الجوال", "رقم المقعد"],
  ["وعد الاختباري", "0525232001", "ج 1"],
  ["جود التدريبي", "0525232002", "ج 2"],
]);
const messyFile = file("guests-messy-invented.csv", [
  ["الاسم والمنصب", "الجوال"],
  ["معالي فهد الروائي - وكيل", "0525231001"],
  ["سعادة نوف المثالي - مديرة", "0525231002"],
]);
const datesFile = file("guests-dates-invented.csv", [
  ["الاسم", "تاريخ الوصول", "موعد الوصول"],
  ["رهف الحكائي", "2026-12-30", "بعد الظهر"],
  ["جواهر الكرتوني", "بعد العيد", "2026-12-31"],
]);
const wideFile = file("guests-wide-invented.csv", [
  ["الاسم", ...Array.from({ length: 11 }, (_, i) => `عمود ${i + 1}`)],
  ["دانة السينمائي", ...Array.from({ length: 11 }, (_, i) => `ق ${i + 1}`)],
]);
const binFile = (name, bytes) => {
  const f = path.join(out, name);
  fs.writeFileSync(f, bytes);
  return f;
};
const brokenFile = binFile("broken-invented.xlsx", Buffer.concat([Buffer.from("PK\x03\x04"), randomBytes(400)]));
const oneCellFile = binFile("one-cell-invented.xlsx", Buffer.from("hello"));
const fileA = file("guests-a-invented.csv", [
  ["الاسم", "الجوال"],
  ["أروى التمثيلي (تجريبي)", "0525233001"],
  ["بدور المسرحي (تجريبي)", "0525233002"],
]);
const rowsB = [
  ["تالا الوهمي (تجريبي)", "0525234001"],
  ["ثامر المفترض (تجريبي)", "0525234002"],
  ["جنى التقريبي (تجريبي)", "0525234003"],
];
const fileB = file("guests-b-invented.csv", [["الاسم", "الجوال"], ...rowsB]);
const bigFile = file("guests-2000-invented.csv", [
  ["الاسم", "الجوال", "الجهة"],
  ...Array.from({ length: 2000 }, (_, i) => [
    `ضيف تجريبي ${(i % 1900) + 1}`,
    `05252${String(40000 + (i % 1900)).padStart(5, "0")}`,
    "جهة تجريبية",
  ]),
]);

const WORDS = {
  ar: {
    chooseFile: "اختر ملفا",
    otherFile: "ملف آخر",
    cancel: "إلغاء",
    cancelTitle: "إلغاء الاستيراد؟",
    cancelConfirm: "إلغاء الاستيراد",
    cancelKeep: "متابعة الاستيراد",
    cancelReading: /يتوقف الذكاء الاصطناعي عن قراءة الجدول/,
    nameTitle: "حقل جديد من هذا العمود",
    nameUse: "ربط العمود بهذا الحقل",
    nameNew: "حقل جديد باسم…",
    nameLocked: /لمسؤول الجهة/,
    nameLoading: /تُحمّل تفاصيل الضيف/,
    nameFull: /10 على الأكثر/,
    nameWhyFull: /عدد الحقول المسماة في هذا الاستيراد بلغ الحد \(10 حقول\)/,
    nameWhyLocked: /لمسؤول الجهة فقط/,
    nameEmpty: "اكتب اسما للحقل.",
    nameTaken: /«مقعد» مربوط بالعمود «رقم المقعد»/,
    nameFixed: /«الجوال» اسم حقل ثابت/,
    existingDate: /«تاريخ الوصول» موجود في تفاصيل الضيف \(تاريخ\)/,
    misfit: /لا يناسب حقلا من نوع تاريخ/,
    pending: /تفاصيل تُضاف إلى هذه الفعالية عند الاستيراد: «رقم المقعد»/,
    importBtn: (n) => `استيراد ${n === 2 ? "ضيفين" : `${n} ضيوف`}`,
    done: (n) => `تم استيراد ${n} ضيوف`,
    namedAdded: /صار من تفاصيل الضيف في هذه الفعالية: «رقم المقعد»/,
    undo: "التراجع عن الاستيراد",
    undone: /أزيل 6 ضيوف/,
    undoneOne: /أزيل ضيف واحد/,
    namedOff: /أُخفي عن هذه الفعالية/,
    offAdmin: [
      /غير مفعلة لجهتكم/,
      /الأسماء والألقاب والمناصب والجهات والملاحظات/,
      /ولا يُخفى منه إلا البريد والأرقام التي فيها تسع خانات أو أكثر/,
      /Anthropic/,
      /موافقة جهتكم كتابيا/,
    ],
    turnOn: "تفعيلها من هوية الجهة",
    offOther: /يفعلها مسؤول الجهة/,
    switchLabel: /الذكاء الاصطناعي في الاستيراد/,
    save: "حفظ",
    aiRead: "اقرأ الجدول بالذكاء الاصطناعي",
    reviewRow11: /الصف 11/,
    reviewPosition: /المنصب/,
    cost: /تكلفة الذكاء الاصطناعي/,
    why4: /الاسم نفسه في الصف 2 من هذا الملف/,
    why5: /الجوال نفسه في الصف 3 من هذا الملف/,
    why6: /الاسم والجوال نفسهما في الصف 3/,
    why7: /لضيف في القائمة: فهد الافتراضي/,
    why8: /الجوال نفسه لضيف في القائمة: هند الشكلي/,
    chipAll: /^كل الصفوف 12$/,
    more: /أظهر 200 صف أيضا \(بقي 1800 صف\)/,
    skipped: /لأن قيمة «موعد الوصول» لا تناسب نوعه/,
    listValue: "رقم المقعد: أ 1",
    showing: /^يظهر 200 من 2000\./,
    readError: /^تعذرت قراءة الملف «\u2068(.+)\u2069»/,
    takenEntity: /^الجهة \(العمود «الجهة»\)$/,
    libraryFullOption: /^حقل موجود باسمه… \(تفاصيل الضيف في حدها\)$/,
    libraryFullWhy: /في تفاصيل الضيف في جهتكم 60 حقلا مع ما سُمّي هنا، وهذا الحد\. يُربط عمود بحقل موجود فيها باسمه/,
    needsRoom: /لا حقل باسم «جديد بعد الحد» في تفاصيل الضيف، وهي في حدها \(60 حقلا\)/,
    hintFull: /اكتب اسم حقل موجود فيها/,
    loadFailedOption: /تعذر تحميل تفاصيل الضيف/,
    loadFailedWhy: /تعذر تحميل تفاصيل الضيف، فلا تسمية/,
    retry: "إعادة المحاولة",
    tooMany: /تفاصيل الضيف في جهتكم بلغت حدها، فلا يُضاف حقل جديد/,
    overTitle: "فوق السعة",
    chooseOther: "اختر منطقة أخرى",
    fillGap: "املأ المكان بضيف آخر",
    supportTitle: "فريق الدعم",
    conflictTitle: "عدل زميلك هذا الضيف قبل لحظات",
    eventClose: "إغلاق الفعالية",
    eventArchive: "أرشفة الفعالية",
    eventReopen: "إعادة فتح الفعالية",
    addToEvent: "أضف إلى فعالية",
    addToEventTitle: (name) => `أضف ${name} إلى فعالية`,
  },
  en: {
    chooseFile: "Choose a file",
    otherFile: "Another file",
    cancel: "Cancel",
    cancelTitle: "Cancel the import?",
    cancelConfirm: "Cancel the import",
    cancelKeep: "Keep importing",
    cancelReading: /AI stops reading the sheet/,
    nameTitle: "A new detail from this column",
    nameUse: "Map the column to it",
    nameNew: "New detail named…",
    nameLocked: /admins only/,
    nameLoading: /guest details loading/,
    nameFull: /10 at most/,
    nameWhyFull: /This import reached the limit of 10 named details/,
    nameWhyLocked: /Only an admin can name/,
    nameEmpty: "Enter a name for the detail.",
    nameTaken: /"\u2068مقعد\u2069" already takes column "\u2068رقم المقعد\u2069"/,
    nameFixed: /"الجوال" is a fixed field's name/,
    existingDate: /"تاريخ الوصول" is already a guest detail \(Date\)/,
    misfit: /Does not fit a date detail/,
    pending: /Details to add to this event when you import: "\u2068رقم المقعد\u2069"/,
    importBtn: (n) => `Import ${n} guests`,
    done: (n) => `Imported ${n} guests`,
    namedAdded: /Now guest details of this event: "\u2068رقم المقعد\u2069"/,
    undo: "Undo the import",
    undone: /Removed 6 guests/,
    undoneOne: /Removed 1 guest/,
    namedOff: /hidden for this event/,
    offAdmin: [
      /is off for your organisation/,
      /names, titles, positions, entities, notes/,
      /only emails and numbers of nine digits or more hidden/,
      /Anthropic/,
      /approves in writing/,
    ],
    turnOn: "Turn it on under Your look",
    offOther: /Your admin can turn it on/,
    switchLabel: /AI for imports/,
    save: "Save",
    aiRead: "Read the sheet with AI",
    reviewRow11: /Row 11/,
    reviewPosition: /Position/,
    cost: /AI cost for this sheet/,
    why4: /Same name as row 2 of this file/,
    why5: /Same phone as row 3 of this file/,
    why6: /Same name and phone as row 3/,
    why7: /a guest already in the list: فهد الافتراضي/,
    why8: /Same phone as a guest already in the list: هند الشكلي/,
    chipAll: /^All rows 12$/,
    more: /Show 200 more rows \(1800 left\)/,
    skipped: /a value of "موعد الوصول" does not fit its kind/,
    listValue: "رقم المقعد: أ 1",
    showing: /^Showing 200 of 2000\./,
    readError: /^Could not read the file "\u2068(.+)\u2069"/,
    takenEntity: /^Organisation \(column "الجهة"\)$/,
    libraryFullOption: /^Existing detail by name… \(guest details are full\)$/,
    libraryFullWhy:
      /guest details reach 60 with those named here, which is the limit\. A column can still take an existing detail by its name/,
    needsRoom: /No guest detail is named "\u2068جديد بعد الحد\u2069", and the details are at their limit \(60\)/,
    hintFull: /enter an existing detail's name/,
    loadFailedOption: /guest details did not load/,
    loadFailedWhy: /could not be loaded, so a new detail cannot be named/,
    retry: "Try again",
    tooMany: /guest details are at their limit/,
    overTitle: "Over capacity",
    chooseOther: "Choose another zone",
    fillGap: "Fill with another guest",
    supportTitle: "Support team",
    conflictTitle: "A teammate changed this guest a moment ago",
    eventClose: "Close the event",
    eventArchive: "Archive the event",
    eventReopen: "Open the event again",
    addToEvent: "Add to an event",
    addToEventTitle: (name) => `Add ${name} to an event`,
  },
};

const ALL_RUNS = ["ar", "en"].flatMap((lang) =>
  [
    ["desk", "chromium"],
    ["phone", "webkit"],
  ].map(([kind, browser]) => ({ key: `${kind}-${lang}`, lang, browser })),
);
const RUNS = process.env.RUNS ? ALL_RUNS.filter((r) => process.env.RUNS.split(",").includes(r.key)) : ALL_RUNS;

(async () => {
  const made = [];
  for (const run of RUNS) {
    const tag = run.key;
    const W = WORDS[run.lang];
    const browser = await playwright[run.browser].launch();
    const o = await organisation(tag);
    made.push(o.org);
    const counts = { map: 0, tidy: 0 };
    async function open(label, who, extra = {}) {
      const ctx = await openContext(browser, {
        device: DEVICE_OF[run.browser],
        lang: run.lang,
        pinLanguage: run.lang === "en",
        ...extra,
        extraHTTPHeaders: { "cf-connecting-ip": `127.0.8.${++contexts}` },
      });
      const page = await ctx.newPage();
      watchErrors(page, problems, `${tag} ${label}`);
      page.on("console", (m) => {
        if (m.type() !== "error" || /status of 4\d\d|status of 50\d/.test(m.text())) return;
        if (/Refused to apply a stylesheet/.test(m.text())) {
          cspNoise++;
          return;
        }
        problems.push(`${tag} ${label} console: ${m.text().slice(0, 200)}`);
      });
      page.on("request", (r) => {
        if (r.url().includes("/smart-import/map")) counts.map++;
        if (r.url().includes("/smart-import/tidy")) counts.tidy++;
      });
      await page.goto(BASE + "/");
      await page.fill("input[type=email]", who.email);
      await page.fill("input[type=password]", who.password);
      await page.click("form button.btn.primary");
      await finishSignInInBrowser(page, who.totpKey);
      return page;
    }
    let n = 0;
    const shot = async (page, name, full = false) => {
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(out, `${tag}-${String(++n).padStart(2, "0")}-${name}.png`), fullPage: full });
    };
    const importUrl = `${BASE}/e/${o.eventId}/import`;
    const listPath = `/e/${o.eventId}`;
    const loaded = async (page, url) => {
      await page.goto(url);
      await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    };
    const startImport = async (page, f = sheetFile) => {
      const config = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/config", { timeout: 15000 }).catch(() => null);
      await page.goto(importUrl);
      await config;
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      await pick(page, f);
      await page.locator("table.import-preview").waitFor({ timeout: 30000 });
      await openColumns(page);
      await showAllRows(page);
    };
    const openAiOff = (page) => page.locator("#ai-read summary").click();
    const cancelBtn = (page) => page.getByRole("button", { name: W.cancel, exact: true }).first();
    const confirmSheet = (page) => page.getByRole("dialog", { name: W.cancelTitle });
    const onList = (page) => settled(page.waitForFunction((p) => location.pathname === p, listPath, { timeout: 10000 }));
    const cancelNow = async (page) => {
      await cancelBtn(page).click();
      return onList(page);
    };
    const cancelAndConfirm = async (page) => {
      await cancelBtn(page).click();
      await confirmSheet(page).waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: W.cancelConfirm, exact: true }).click();
      return onList(page);
    };
    const column = (page, header) => page.locator(`select[aria-label="${header}"]`);
    const nameDialog = (page) => page.getByRole("dialog", { name: W.nameTitle });
    const openNaming = async (page, header) => {
      await column(page, header).focus();
      await column(page, header).selectOption("name:new");
      await nameDialog(page).waitFor({ timeout: 5000 });
    };
    const nameColumn = async (page, header, label) => {
      await openNaming(page, header);
      if (label !== undefined) await nameDialog(page).locator("input").fill(label);
      await nameDialog(page).getByRole("button", { name: W.nameUse }).click();
    };
    const tryName = async (page, label) => {
      await nameDialog(page).locator("input").fill(label);
      await nameDialog(page).getByRole("button", { name: W.nameUse }).click();
      return nameDialog(page)
        .getByRole("alert")
        .innerText()
        .catch(() => "");
    };
    const namingOpen = (page, header) =>
      page.waitForFunction((h) => !document.querySelector(`select[aria-label="${h}"] option[value="name:new"]`).disabled, header, {
        timeout: 10000,
      });
    const nameOption = (page, header) =>
      column(page, header)
        .locator('option[value="name:new"]')
        .evaluate((x) => ({ t: x.textContent, d: x.disabled }));
    const library = async () => (await o.admin.call("GET", "/api/library")).data.details ?? [];
    const libraryHas = async (label) => (await library()).some((d) => d.labelAr === label && !d.archived);
    const guestsOf = async (eventId = o.eventId) => (await o.admin.call("GET", `/api/events/${eventId}/guests`)).data.guests ?? [];
    const eventDetails = async () => (await o.admin.call("GET", `/api/events/${o.eventId}`)).data.event.details ?? [];
    const guestCount = async () => (await guestsOf()).length;
    const aiRows = async () => Number(await firstValue(sql, `SELECT count(*) FROM assistant_request WHERE org_id='${o.org}'`));
    const pick = (page, f) => page.locator("input[type=file]").first().setInputFiles(f);
    const previewRows = (page) => page.locator("table.import-preview tbody tr");
    const importRows = async (rows) => {
      await page.getByRole("button", { name: W.importBtn(rows) }).click();
      await page.getByText(W.done(rows)).waitFor({ timeout: 15000 });
    };
    const undoImport = async (removed = W.undone) => {
      await page.getByRole("button", { name: W.undo }).click();
      await page.getByText(removed).waitFor({ timeout: 15000 });
    };
    const mainText = (page) => page.locator("main").innerText();
    const readErr = (page) => page.locator("main .notice.err").filter({ hasText: W.readError });

    let page;
    try {
      page = await open("admin", o.admin);

      await startImport(page);
      const card = page.locator("#ai-read");
      await openAiOff(page);
      const offText = await card.innerText();
      check(
        W.offAdmin.every((re) => re.test(offText)),
        `${tag}: switch off, the admin reads what it does, what is sent and the written approval`,
      );
      check(await card.getByRole("link", { name: W.turnOn }).isVisible(), `${tag}: switch off, the admin has a link to the switch`);
      check((await column(page, "رقم المقعد").inputValue()) === "ignore", `${tag}: the unknown column «رقم المقعد» starts as ignored`);
      await shot(page, "mapping-ai-off-admin", true);

      check(await cancelNow(page), `${tag}: cancel with no choices returns to the guest list at once`);
      await startImport(page);
      await column(page, "الجهة").selectOption("notes");
      await cancelBtn(page).click();
      await confirmSheet(page).waitFor({ timeout: 5000 });
      await shot(page, "cancel-question");
      await page.getByRole("button", { name: W.cancelKeep, exact: true }).click();
      check(
        new URL(page.url()).pathname.endsWith("/import") && (await column(page, "الجهة").inputValue()) === "notes",
        `${tag}: keeping the import keeps the file and the choice`,
      );
      await page.getByRole("button", { name: W.cancel, exact: true }).last().click();
      await page.getByRole("button", { name: W.cancelConfirm, exact: true }).click();
      check(await onList(page), `${tag}: confirming the cancel at the preview returns to the guest list`);

      await startImport(page);
      const chip = (k) => page.locator(`.import-filter button.${k}`);
      check(
        /5/.test(await chip("duplicate").innerText()) &&
          /6/.test(await chip("new").innerText()) &&
          /1/.test(await chip("invalid").innerText()),
        `${tag}: counts 6 new, 5 duplicate, 1 not valid`,
        `${await chip("new").innerText()} | ${await chip("duplicate").innerText()} | ${await chip("invalid").innerText()}`,
      );
      check(
        W.chipAll.test((await chip("all").innerText()).trim()),
        `${tag}: the all chip reads like the others`,
        await chip("all").innerText(),
      );
      const heights = await page.locator(".import-filter button").evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect().height));
      check(
        heights.every((h) => h >= 44),
        `${tag}: every chip is at least 44px tall`,
        heights.join(","),
      );
      const entityOpt = await column(page, "رقم المقعد")
        .locator('option[value="entity"]')
        .evaluate((x) => ({ t: x.textContent, d: x.disabled }));
      const nameOpt = await column(page, "الجهة")
        .locator('option[value="name"]')
        .evaluate((x) => x.disabled);
      const ownOpt = await column(page, "الجهة")
        .locator('option[value="entity"]')
        .evaluate((x) => x.disabled);
      check(
        entityOpt.d && W.takenEntity.test(entityOpt.t) && nameOpt && !ownOpt,
        `${tag}: a fixed field another column holds is greyed with that column's name, and stays open to its own column`,
        entityOpt.t,
      );
      await shot(page, "preview-all", true);
      await chip("duplicate").click();
      const rows = previewRows(page);
      const dupRows = await rows.evaluateAll((trs) =>
        trs.map((tr) => ({
          row: tr.children[0].textContent,
          kind: tr.className,
          name: Boolean(tr.children[2].querySelector(".dup-hit")),
          phone: Boolean(tr.children[4].querySelector(".dup-hit")),
          why: [...tr.children[2].querySelectorAll(".dup-why")].map((x) => x.textContent).join(" | "),
        })),
      );
      check(
        dupRows.length === 5 && dupRows.every((r) => r.kind === "k-duplicate"),
        `${tag}: the duplicates filter shows only the 5 duplicates`,
        dupRows.map((r) => r.row).join(","),
      );
      const by = Object.fromEntries(dupRows.map((r) => [r.row, r]));
      check(
        by["4"]?.name && !by["4"]?.phone && W.why4.test(by["4"]?.why),
        `${tag}: row 4 marks only the name, same as row 2`,
        by["4"]?.why,
      );
      check(
        !by["5"]?.name && by["5"]?.phone && W.why5.test(by["5"]?.why),
        `${tag}: row 5 marks only the phone, same as row 3`,
        by["5"]?.why,
      );
      check(by["6"]?.name && by["6"]?.phone && W.why6.test(by["6"]?.why), `${tag}: row 6 marks both, same as row 3`, by["6"]?.why);
      check(
        by["7"]?.name && !by["7"]?.phone && W.why7.test(by["7"]?.why),
        `${tag}: row 7 marks the name of a guest already in the list`,
        by["7"]?.why,
      );
      check(
        !by["8"]?.name && by["8"]?.phone && W.why8.test(by["8"]?.why),
        `${tag}: row 8 marks the phone of a guest already in the list`,
        by["8"]?.why,
      );
      await shot(page, "preview-duplicates", true);
      await chip("all").click();
      check((await rows.count()) === 12, `${tag}: the all chip shows the 12 rows again`);

      await openNaming(page, "رقم المقعد");
      const dialog = nameDialog(page);
      const inside = () => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
      check(await inside(), `${tag}: the naming sheet takes the focus when it opens`);
      check((await dialog.locator("input").inputValue()) === "رقم المقعد", `${tag}: the name starts as the column's header`);
      await dialog.locator("input").fill("   ");
      await dialog.getByRole("button", { name: W.nameUse }).click();
      const alert = dialog.getByRole("alert");
      check(
        (await alert.isVisible()) && (await alert.innerText()).trim() === W.nameEmpty,
        `${tag}: an empty name says so, as an alert`,
        await alert.innerText().catch(() => ""),
      );
      await shot(page, "name-empty");
      let stays = true;
      for (let k = 0; k < 6; k++) {
        await page.keyboard.press(k % 2 ? "Shift+Tab" : "Tab");
        await page.keyboard.press("Tab");
        stays = stays && (await inside());
      }
      check(stays, `${tag}: Tab and Shift+Tab stay inside the sheet`);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached", timeout: 5000 });
      check(
        await page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "رقم المقعد"),
        `${tag}: closing the sheet returns the focus to the column's list`,
      );

      await nameColumn(page, "رقم المقعد", "مقعد");
      check(
        !/موجود في تفاصيل الضيف|already a guest detail/.test(await mainText(page)),
        `${tag}: a new name is not called an existing detail`,
      );
      await openNaming(page, "الجهة");
      const takenAlert = await tryName(page, "مقعد");
      check(W.nameTaken.test(takenAlert), `${tag}: a name another column takes is refused, naming that column`, takenAlert);
      await shot(page, "name-taken");
      const fixedAlert = await tryName(page, "الجوال");
      check(W.nameFixed.test(fixedAlert), `${tag}: a fixed field's name is refused`, fixedAlert);
      await page.keyboard.press("Escape");
      const taken = await column(page, "الجهة")
        .locator("option")
        .evaluateAll((os) => os.find((x) => x.textContent.startsWith("مقعد"))?.disabled);
      check(taken === true, `${tag}: another column cannot pick the detail the first one takes`);
      check((await cancelAndConfirm(page)) && !(await libraryHas("مقعد")), `${tag}: cancel after naming wrote nothing`);

      await startImport(page);
      await nameColumn(page, "رقم المقعد");
      const head = await page.locator("table.import-preview thead").innerText();
      const seatCell = await previewRows(page).first().locator("td.dcell").innerText();
      check(/رقم المقعد/.test(head) && seatCell === "أ 1", `${tag}: the preview shows the named detail with the sheet's values`, seatCell);
      check(W.pending.test(await mainText(page)), `${tag}: the screen says the detail is added with the import`);
      await shot(page, "preview-named-detail", true);
      await importRows(6);
      check(W.namedAdded.test(await mainText(page)), `${tag}: the done screen names the new detail`);
      await shot(page, "import-done");
      const list = await page.context().newPage();
      await list.goto(BASE + listPath);
      await list.locator(".dval", { hasText: "رقم المقعد" }).first().waitFor({ timeout: 15000 });
      const vals = (await list.locator(".dval").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim());
      check(vals.includes(W.listValue), `${tag}: the guest list shows the value on the guest`, vals.slice(0, 3).join(" | "));
      await shot(list, "guest-list-detail");
      await list.close();
      await undoImport();
      const onEvent = (await eventDetails()).some((d) => d.labelAr === "رقم المقعد");
      check(
        W.namedOff.test(await mainText(page)) && !onEvent && (await guestCount()) === 2,
        `${tag}: undo removes the 6 guests and hides the detail for the event`,
      );
      await shot(page, "undo-done");

      const twinA = (
        await o.admin.call("POST", "/api/library/details", { labelAr: "المقعد المحجوز", labelEn: `Seat A ${RUN}`, kind: "text" })
      ).data.detail.id;
      const twinB = (
        await o.admin.call("POST", "/api/library/details", { labelAr: "المقعد المحجوز", labelEn: `Seat B ${RUN}`, kind: "text" })
      ).data.detail.id;
      await startImport(page);
      await namingOpen(page, "رقم المقعد");
      await nameColumn(page, "رقم المقعد", `Seat B ${RUN}`);
      await importRows(6);
      const twinValues = (await guestsOf()).map((g) => g.details ?? {});
      check(
        twinValues.filter((d) => d[twinB] !== undefined).length === 6 && twinValues.every((d) => d[twinA] === undefined),
        `${tag}: a library detail picked by its English label keeps the values, not its twin of the same Arabic name`,
      );
      await undoImport();

      await startImport(page);
      await nameColumn(page, "رقم المقعد");
      await column(page, "الجهة").selectOption("notes");
      const mappingOf = () =>
        page.locator("select[aria-label]").evaluateAll((ss) => JSON.stringify(ss.map((x) => [x.getAttribute("aria-label"), x.value])));
      const mapped = await mappingOf();
      for (const [what, f] of [
        ["a broken file", brokenFile],
        ["a file that reads as one cell", oneCellFile],
      ]) {
        await pick(page, f);
        await readErr(page)
          .filter({ hasText: path.basename(f) })
          .waitFor({ timeout: 10000 });
        const said = await readErr(page).innerText();
        check(
          said.includes(path.basename(f)) && said.includes(path.basename(sheetFile)),
          `${tag}: ${what}: the line names the file that failed and the file kept`,
          said,
        );
        await sleep(800);
        const kept = await mappingOf();
        const keptBtn = page.getByRole("button", { name: W.importBtn(6) });
        check(
          kept === mapped &&
            /detail:/.test(kept) &&
            /"notes"/.test(kept) &&
            W.pending.test(await mainText(page)) &&
            (await keptBtn.isEnabled()) &&
            (await previewRows(page).count()) === 12,
          `${tag}: ${what} says it could not be read and keeps the sheet, the named detail, the mapping and the import`,
          kept,
        );
      }
      await shot(page, "read-error-kept", true);
      await column(page, "م").selectOption("position");
      check(!(await readErr(page).count()), `${tag}: the read error goes at the next change`);

      {
        const holdReads = (delays) =>
          page.evaluate((d) => {
            const read = Blob.prototype.arrayBuffer;
            Blob.prototype.arrayBuffer = async function () {
              const ms = this instanceof File ? d[this.name] : 0;
              if (ms) await new Promise((r) => setTimeout(r, ms));
              return read.call(this);
            };
          }, delays);
        const screenState = () =>
          page.evaluate((src) => {
            const rows = document.querySelectorAll("table.import-preview tbody tr").length;
            const err = [...document.querySelectorAll("main .notice.err")].find((x) => new RegExp(src).test(x.textContent ?? ""));
            return `${rows} rows${err ? `, read error: ${err.textContent}` : ""}`;
          }, W.readError.source);
        const watch = async (ms) => {
          const seen = [await screenState()];
          for (const end = Date.now() + ms; Date.now() < end; await sleep(40)) {
            const st = await screenState();
            if (st !== seen.at(-1)) seen.push(st);
          }
          return seen;
        };
        const cases = [
          [
            "the first sheet read last, the broken file read between",
            [
              [fileA, 2400],
              [brokenFile, 1600],
              [fileB, 0],
            ],
            3200,
            ["3 rows"],
          ],
          [
            "the files read in the order picked, the broken file between",
            [
              [fileA, 300],
              [brokenFile, 700],
              [fileB, 1100],
            ],
            2000,
            ["3 rows"],
          ],
          [
            "the broken file picked last and read first",
            [
              [fileA, 1500],
              [brokenFile, 0],
            ],
            2300,
            null,
          ],
        ];
        for (const [what, picks, ms, landed] of cases) {
          await startImport(page);
          await holdReads(Object.fromEntries(picks.map(([f, d]) => [path.basename(f), d])));
          for (const [f] of picks) await pick(page, f);
          const seen = (await watch(ms)).filter((x) => x !== "12 rows" && x !== "0 rows");
          if (landed) {
            check(
              JSON.stringify(seen) === JSON.stringify(landed),
              `${tag}: ${what}: only the sheet picked last lands, with no read error`,
              seen.join(" > "),
            );
          } else {
            const said = seen[0] ?? "";
            check(
              seen.length === 1 &&
                said.startsWith("12 rows, read error") &&
                said.includes(path.basename(brokenFile)) &&
                said.includes(path.basename(sheetFile)) &&
                !said.includes(path.basename(fileA)),
              `${tag}: ${what}: the sheet on screen stays, the line names the broken file and that sheet, and the earlier pick never lands`,
              seen.join(" > "),
            );
          }
        }
        await shot(page, "reads-out-of-order");
      }

      await startImport(page);
      await nameColumn(page, "رقم المقعد");
      await pick(page, otherFile);
      await page.waitForFunction(() => document.querySelectorAll("table.import-preview tbody tr").length === 2, null, { timeout: 10000 });
      await openColumns(page);
      const values = await page.locator("select[aria-label]").evaluateAll((ss) => ss.map((s) => s.value));
      check(
        values.every((v) => !v.startsWith("detail:new:")) && !W.pending.test(await mainText(page)),
        `${tag}: another file keeps no mapping to the detail named for the first`,
        values.join(","),
      );
      check(await cancelNow(page), `${tag}: with no choice made on the new file, cancel leaves at once`);

      const libraryHeld = gate();
      await page.route("**/api/library", async (route) => {
        await libraryHeld.shut;
        await route.continue().catch(() => {});
      });
      await page.goto(importUrl);
      await pick(page, datesFile);
      await page.locator("table.import-preview").waitFor({ timeout: 15000 });
      const loading = await nameOption(page, "تاريخ الوصول");
      const why = await page
        .locator("#name-new-why")
        .textContent()
        .catch(() => "");
      libraryHeld.open();
      check(
        loading.d && W.nameLoading.test(loading.t) && why.length > 0,
        `${tag}: «حقل جديد باسم…» waits for the library, with a reason a screen reader reads`,
        loading.t,
      );
      await namingOpen(page, "تاريخ الوصول");
      check(true, `${tag}: «حقل جديد باسم…» opens once the library is here`);
      await page.unroute("**/api/library");
      await cancelNow(page);

      await page.route("**/api/library", (route) =>
        route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"internal"}' }),
      );
      await page.goto(importUrl);
      await pick(page, datesFile);
      await page.locator("table.import-preview").waitFor({ timeout: 15000 });
      const failedShown = await settled(
        page.waitForFunction(
          (re) =>
            new RegExp(re).test(document.querySelector('select[aria-label="تاريخ الوصول"] option[value="name:new"]')?.textContent ?? ""),
          W.loadFailedOption.source,
          { timeout: 20000 },
        ),
      );
      const failedWhy = page.locator("#name-new-why");
      check(
        failedShown &&
          (await failedWhy.isVisible()) &&
          W.loadFailedWhy.test(await failedWhy.innerText()) &&
          (await failedWhy.getByRole("button", { name: W.retry }).isVisible()),
        `${tag}: when the library fails to load, naming says so and offers to try again`,
        await failedWhy.innerText().catch(() => ""),
      );
      await shot(page, "library-failed", true);
      await page.unroute("**/api/library");
      await failedWhy.getByRole("button", { name: W.retry }).click();
      const reopened = await settled(namingOpen(page, "تاريخ الوصول"));
      check(reopened, `${tag}: trying again opens «حقل جديد باسم…»`);
      await cancelNow(page);
      await o.admin.call("POST", "/api/library/details", { labelAr: "تاريخ الوصول", kind: "date" });
      await startImport(page, datesFile);
      await namingOpen(page, "تاريخ الوصول");
      await nameColumn(page, "تاريخ الوصول");
      check(W.existingDate.test(await mainText(page)), `${tag}: a name the library holds as a date says so`);
      const misfit = await previewRows(page).nth(1).locator("td.dcell").innerText();
      check(
        /بعد العيد/.test(misfit) && W.misfit.test(misfit),
        `${tag}: a value that does not fit the date shows in the preview, marked`,
        misfit.replace(/\s+/g, " "),
      );
      await shot(page, "library-date-misfit", true);
      await o.admin.call("POST", "/api/library/details", { labelAr: "موعد الوصول", kind: "date" });
      await nameColumn(page, "موعد الوصول");
      await page.getByRole("button", { name: W.importBtn(2) }).click();
      await page.locator(".notice.ok").first().waitFor({ timeout: 15000 });
      check(
        W.skipped.test(await mainText(page)),
        `${tag}: the done screen says why the server skipped the row`,
        (await page.locator(".notice.info").allInnerTexts()).join(" | "),
      );
      await shot(page, "skipped-reason");
      await undoImport(W.undoneOne);

      await startImport(page, wideFile);
      await namingOpen(page, "عمود 1");
      for (let k = 1; k <= 10; k++) await nameColumn(page, `عمود ${k}`);
      const full = await nameOption(page, "عمود 11");
      check(
        full.d && W.nameFull.test(full.t) && W.nameWhyFull.test(await mainText(page)),
        `${tag}: after ten named columns the eleventh cannot be named, and the screen says why`,
        full.t,
      );
      await shot(page, "ten-named", true);
      await cancelAndConfirm(page);

      const mpage = await open("manager", o.manager);
      await startImport(mpage);
      check(
        W.offOther.test(await mpage.locator("#ai-read").innerText()) && !(await mpage.locator("#ai-read a").count()),
        `${tag}: switch off, the manager reads that an admin can turn it on`,
      );
      const locked = await nameOption(mpage, "رقم المقعد");
      const lockedWhy = await mpage
        .locator("#name-new-why")
        .textContent()
        .catch(() => "");
      const describedBy = await column(mpage, "رقم المقعد").getAttribute("aria-describedby");
      check(
        locked.d && W.nameLocked.test(locked.t) && W.nameWhyLocked.test(lockedWhy) && describedBy === "name-new-why",
        `${tag}: the manager sees «حقل جديد باسم…» disabled, its reason tied to the list`,
        locked.t,
      );
      await shot(mpage, "mapping-ai-off-manager", true);
      check(await cancelNow(mpage), `${tag}: the manager's cancel returns to the guest list`);

      await startImport(page);
      await openAiOff(page);
      await page.locator("#ai-read").getByRole("link", { name: W.turnOn }).click();
      const sw = page.getByLabel(W.switchLabel);
      await sw.waitFor({ timeout: 15000 });
      const inView = await page.locator("#import-ai").evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= innerHeight;
      });
      check(new URL(page.url()).pathname === "/setup" && inView, `${tag}: the link opens Setup with the switch in view`);
      await sw.check();
      await page.getByRole("button", { name: W.save, exact: true }).click();
      await page.waitForFunction(async () => (await (await fetch("/api/me")).json()).branding?.importAiEnabled === true, null, {
        timeout: 10000,
      });

      {
        const eventId = await newEvent(o.admin, "حفل تبديل الملف (تجريبي)");
        const pageUrl = `${BASE}/e/${eventId}/import`;
        const endpoint = `${BASE}/api/events/${eventId}/import`;
        const picker = page.locator("input[type=file]");
        const choose = page.getByRole("button", { name: W.chooseFile, exact: true });
        const preview = page.locator("table.import-preview");
        const importA = page.getByRole("button", { name: W.importBtn(2), exact: true });
        const importB = page.getByRole("button", { name: W.importBtn(3), exact: true });
        const ai = page.getByRole("button", { name: W.aiRead, exact: true });
        const post = (req) => req.method() === "POST" && req.url() === endpoint;
        await page.goto(pageUrl);
        const [chooser] = await Promise.all([page.waitForEvent("filechooser"), choose.click()]);
        await chooser.setFiles(fileA);
        await preview.waitFor();
        check(
          (await importA.isEnabled()) && (await ai.isEnabled()),
          `${tag}: Import and AI read are available before picking a replacement`,
        );
        await page.evaluate((name) => {
          const read = Blob.prototype.arrayBuffer;
          Blob.prototype.arrayBuffer = async function () {
            if (this instanceof File && this.name === name)
              await new Promise((release) => {
                window.releaseReplacement = release;
              });
            return read.call(this);
          };
        }, path.basename(fileB));
        await picker.setInputFiles(fileB);
        await page.waitForFunction(() => typeof window.releaseReplacement === "function");
        try {
          check(
            (await preview.isVisible()) && (await preview.locator("tbody tr").count()) === 2,
            `${tag}: the previous preview is visible while the replacement reads`,
          );
          const disabled = await importA.isDisabled();
          check(disabled && (await ai.isDisabled()), `${tag}: Import and AI read are disabled while the replacement reads`);
          await importA.scrollIntoViewIfNeeded();
          const button = await importA.boundingBox();
          const response = disabled ? null : page.waitForResponse((res) => post(res.request()));
          await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
          await response;
          const [[[guests, jobs]]] = await sql(
            `SELECT (SELECT count(*) FROM guest WHERE event_id='${eventId}'), (SELECT count(*) FROM import_job WHERE event_id='${eventId}')`,
          );
          check(guests === 0 && jobs === 0, `${tag}: clicking Import during the replacement read writes no guests or import job`);
          await shot(page, "replacement-read-pending");
        } finally {
          await page.evaluate(() => window.releaseReplacement());
        }
        await importB.waitFor();
        check(
          (await importB.isEnabled()) && (await ai.isEnabled()),
          `${tag}: Import and AI read are available for the replacement preview`,
        );

        const commitHeld = gate();
        await page.route(endpoint, async (route) => {
          await commitHeld.shut;
          await route.continue();
        });
        try {
          await Promise.all([page.waitForRequest(post), importB.click()]);
          const another = page.getByRole("button", { name: W.otherFile, exact: true });
          check(
            (await another.isDisabled()) && (await picker.isDisabled()),
            `${tag}: the file picker is disabled while the import commits`,
          );
          await another.scrollIntoViewIfNeeded();
          await shot(page, "file-picker-while-committing");
        } finally {
          commitHeld.open();
        }
        await page.getByText(W.done(3), { exact: true }).first().waitFor();
        const guests = await guestsOf(eventId);
        const expected = rowsB.map(([name]) => name).sort();
        check(
          JSON.stringify(guests.map((g) => g.name).sort()) === JSON.stringify(expected),
          `${tag}: only the replacement sheet's guests are committed`,
        );
      }

      await page.goto(importUrl);
      const mapsAtOneCell = counts.map;
      await pick(page, oneCellFile);
      await readErr(page).waitFor({ timeout: 10000 });
      const alone = await readErr(page).innerText();
      check(
        alone.includes(path.basename(oneCellFile)) && !alone.includes(".csv"),
        `${tag}: with no file kept, the read error names only the file that failed`,
        alone,
      );
      await sleep(1500);
      check(
        counts.map === mapsAtOneCell && !(await page.locator("table.import-preview").count()),
        `${tag}: with AI on, a file that reads as one cell says it could not be read and asks AI nothing`,
        `map ${mapsAtOneCell}->${counts.map}`,
      );

      for (const [who, p] of [
        ["admin", page],
        ["manager", mpage],
      ]) {
        await startImport(p);
        const read = p.getByRole("button", { name: W.aiRead });
        const shows = await settled(read.waitFor({ timeout: 15000 }));
        check(
          shows && !(await p.locator(".smart-bar .notice.ok").count()),
          `${tag} ${who}: switch on, the read action shows though the rules found a mapping`,
        );
        await read.click();
        await p.locator("section.smart-review").waitFor({ timeout: 20000 });
        const review = await p.locator("section.smart-review").innerText();
        const cost = await p
          .locator(".smart-cost")
          .innerText()
          .catch(() => "");
        check(
          W.reviewRow11.test(review) && W.reviewPosition.test(review) && W.cost.test(cost),
          `${tag} ${who}: the AI review shows row 11's title and position split, with the cost line`,
        );
        await shot(p, `ai-read-${who}`, true);
        check(await cancelAndConfirm(p), `${tag} ${who}: cancel after an AI read asks first, then returns to the guest list`);
      }

      await page.route("**/smart-import/map", async (route) => {
        await sleep(3000);
        await route.continue().catch(() => {});
      });
      await startImport(page);
      await page.getByRole("button", { name: W.aiRead }).click();
      await page.locator(".smart-bar .spinner").waitFor({ timeout: 5000 });
      check(await column(page, "الجهة").isDisabled(), `${tag}: the column lists are locked while AI reads`);
      await cancelBtn(page).click();
      await confirmSheet(page).waitFor({ timeout: 5000 });
      check(
        W.cancelReading.test(await confirmSheet(page).innerText()),
        `${tag}: cancel while AI reads asks first and says the reading stops`,
      );
      await shot(page, "cancel-while-reading");
      let at = { ...counts, rows: await aiRows() };
      await page.getByRole("button", { name: W.cancelConfirm, exact: true }).click();
      await onList(page);
      await sleep(5000);
      let after = { ...counts, rows: await aiRows() };
      check(
        after.map === at.map && after.tidy === at.tidy && after.rows === at.rows,
        `${tag}: after a cancel during the layout, no AI request and no assistant_request row`,
        `map ${at.map}->${after.map}, tidy ${at.tidy}->${after.tidy}, rows ${at.rows}->${after.rows}`,
      );
      await page.unroute("**/smart-import/map");

      await startImport(page, bigFile);
      const drawn = await previewRows(page).count();
      const moreBtn = page.getByRole("button", { name: W.more });
      check(
        drawn === 200 && (await moreBtn.isVisible()),
        `${tag}: a 2,000-row preview draws 200 rows with a way to show more`,
        `${drawn} rows`,
      );
      const moreH = await moreBtn.evaluate((b) => b.getBoundingClientRect().height);
      const showing = (await page.locator(".preview-more small").innerText()).trim();
      check(
        moreH >= 44 && W.showing.test(showing),
        `${tag}: the show-more line reads as written and its button is 44px tall`,
        `${showing} | ${moreH}px`,
      );
      const t0 = Date.now();
      await page.locator(".import-filter button.duplicate").click();
      await page.waitForFunction(
        () =>
          document.querySelector('.import-filter button.duplicate[aria-pressed="true"]') &&
          document.querySelectorAll("table.import-preview tbody tr.k-duplicate").length > 0,
      );
      const dupMs = Date.now() - t0;
      const t1 = Date.now();
      await page.locator(".import-filter button.all").click();
      await page.waitForFunction(
        () =>
          document.querySelector('.import-filter button.all[aria-pressed="true"]') &&
          document.querySelectorAll("table.import-preview tbody tr").length === 200,
      );
      const allMs = Date.now() - t1;
      note(`${tag}: duplicates chip ${dupMs} ms, all chip ${allMs} ms`);
      check(dupMs < 1000 && allMs < 1000, `${tag}: on 2,000 rows a chip answers within a second`, `${dupMs} ms, ${allMs} ms`);
      await moreBtn.click();
      check((await previewRows(page).count()) === 400, `${tag}: show more draws the next 200`);
      await shot(page, "preview-2000");

      await page.route("**/smart-import/tidy", async (route) => {
        await sleep(1500);
        await route.continue().catch(() => {});
      });
      const tidyBefore = counts.tidy;
      const rows0 = await aiRows();
      await page.getByRole("button", { name: W.aiRead }).click();
      while (counts.tidy === tidyBefore) await sleep(100);
      check(await column(page, "الجهة").isDisabled(), `${tag}: the column lists stay locked while AI tidies`);
      await cancelBtn(page).click();
      await confirmSheet(page).waitFor({ timeout: 5000 });
      at = { ...counts, rows: await aiRows() };
      await page.getByRole("button", { name: W.cancelConfirm, exact: true }).click();
      await onList(page);
      await sleep(6000);
      after = { ...counts, rows: await aiRows() };
      check(
        after.tidy === at.tidy && after.rows === at.rows,
        `${tag}: after a cancel during the tidy of 2,000 rows, no AI request and no assistant_request row`,
        `tidy ${at.tidy}->${after.tidy} (${at.tidy - tidyBefore} asked before the cancel), rows ${rows0}->${at.rows}->${after.rows}`,
      );

      await startImport(page, sheetFile);
      const tidyAt = counts.tidy;
      await page.getByRole("button", { name: W.aiRead }).click();
      while (counts.tidy === tidyAt) await sleep(100);
      await pick(page, brokenFile);
      await readErr(page).waitFor({ timeout: 10000 });
      const finished = await settled(page.locator("section.smart-review").waitFor({ timeout: 20000 }));
      check(
        finished &&
          !(await column(page, "الجهة").isDisabled()) &&
          (await page.getByRole("button", { name: W.aiRead }).isEnabled()) &&
          (await page.getByRole("button", { name: W.importBtn(6) }).isEnabled()),
        `${tag}: a file that does not read during the tidy leaves it running, and the lists, AI and import open when it ends`,
      );
      await cancelAndConfirm(page);

      await startImport(page, bigFile);
      const tidyStart = counts.tidy;
      await page.getByRole("button", { name: W.aiRead }).click();
      while (counts.tidy === tidyStart) await sleep(100);
      await pick(page, sheetFile);
      await page.waitForFunction(() => document.querySelectorAll("table.import-preview tbody tr").length === 6, null, { timeout: 15000 });
      await showAllRows(page);
      const switched = counts.tidy;
      await sleep(6000);
      check(
        counts.tidy === switched && !(await page.locator("section.smart-review").count()) && (await previewRows(page).count()) === 12,
        `${tag}: another file during the tidy drops its answers and sends no more`,
        `tidy ${switched}->${counts.tidy}`,
      );
      await page.unroute("**/smart-import/tidy");
      await cancelNow(page);

      await startImport(page, messyFile);
      const auto = await settled(page.locator(".smart-bar .notice.ok").waitFor({ timeout: 15000 }));
      check(
        auto && (await page.getByRole("button", { name: W.aiRead }).isVisible()),
        `${tag}: a messy sheet still gets the AI layout by itself, and the read action stays`,
      );
      await shot(page, "ai-auto-messy", true);
      await column(page, "الجوال").selectOption("notes");
      await page.locator(".smart-bar .notice.ok button.link").click();
      const mapsBefore = counts.map;
      await page.getByRole("button", { name: W.aiRead }).click();
      await page.locator("section.smart-review").waitFor({ timeout: 20000 });
      check(
        counts.map === mapsBefore + 1,
        `${tag}: after going back to the usual mapping, the next read asks for the layout again`,
        `map ${mapsBefore}->${counts.map}`,
      );
      await cancelAndConfirm(page);
      await startImport(page, messyFile);
      await page.locator(".smart-bar .notice.ok").waitFor({ timeout: 15000 });
      check(await cancelNow(page), `${tag}: cancel after the automatic AI layout leaves at once (no choice of the person's)`);
      check((await guestCount()) === 2, `${tag}: nothing was written by any cancel`);

      const libNow = (await library()).length;
      for (let k = libNow; k < 59; k++) await o.admin.call("POST", "/api/library/details", { labelAr: `حقل للحد ${k}`, kind: "text" });
      const offForEvent = `حقل للحد ${libNow}`;
      await startImport(page);
      await namingOpen(page, "رقم المقعد");
      await nameColumn(page, "رقم المقعد", `حقل أخير ${RUN}`);
      const atCap = await nameOption(page, "الجهة");
      check(
        !atCap.d && W.libraryFullOption.test(atCap.t) && W.libraryFullWhy.test(await mainText(page)),
        `${tag}: at 60 details with this import's new name, «حقل جديد باسم…» stays on for an existing detail and the screen says why`,
        atCap.t,
      );
      await openNaming(page, "الجهة");
      check(
        W.hintFull.test(await nameDialog(page).innerText()),
        `${tag}: at the limit the naming sheet asks for an existing detail's name`,
      );
      const roomAlert = await tryName(page, "جديد بعد الحد");
      check(W.needsRoom.test(roomAlert), `${tag}: at the limit a name that needs a new detail is refused, saying why`, roomAlert);
      await shot(page, "library-full-new-name");
      await tryName(page, offForEvent);
      await nameDialog(page).waitFor({ state: "detached", timeout: 5000 });
      const offId = (await library()).find((d) => d.labelAr === offForEvent)?.id;
      check(
        Boolean(offId) && (await column(page, "الجهة").inputValue()) === `detail:${offId}`,
        `${tag}: at the limit a library detail that is off for this event is picked by its name`,
      );
      await shot(page, "library-full-existing", true);
      await o.admin.call("POST", "/api/library/details", { labelAr: `حقل سبق ${RUN}`, kind: "text" });
      await page.getByRole("button", { name: W.importBtn(6) }).click();
      const refused = page.locator("main .notice.err[role=alert]");
      await refused.waitFor({ timeout: 10000 });
      const beside = await refused.evaluate((el) => Boolean(el.nextElementSibling?.querySelector("button.btn.primary")));
      check(
        W.tooMany.test(await refused.innerText()) && beside && (await guestCount()) === 2,
        `${tag}: the server's refusal at the limit is worded beside the import button, and nothing is written`,
        await refused.innerText(),
      );
      await shot(page, "library-full-refused", true);
      await column(page, "رقم المقعد").selectOption("ignore");
      await importRows(6);
      const capGuests = (await guestsOf()).filter((g) => g.details?.[offId] !== undefined);
      const capOn = (await eventDetails()).some((d) => d.id === offId);
      check(
        capGuests.length === 2 && capOn,
        `${tag}: at the limit the import lands the existing detail: switched on for the event, its values on the guests`,
        `${capGuests.length} guests hold a value (of the 6 new rows, rows 1 and 2 name an organisation)`,
      );
      await shot(page, "library-full-imported");
      await undoImport();

      const FE = await newEvent(o.admin, "حفل الإغلاق (تجريبي)", { startsOn: "2026-12-30", venue: "قاعة تجريبية" });
      const one = (q) => firstValue(sql, q);
      const evStatus = () => one(`SELECT status FROM event WHERE id='${FE}'`);
      const onCancel = (title) =>
        page.evaluate(
          ({ title, cancel }) => {
            const a = document.activeElement;
            return {
              ok: a?.closest('[role="dialog"]')?.getAttribute("aria-label") === title && a.textContent.trim() === cancel,
              on: a?.textContent?.trim() ?? "",
            };
          },
          { title, cancel: W.cancel },
        );
      const personName = "فهد الافتراضي";
      const personId = await one(`SELECT person_id FROM guest WHERE event_id='${o.eventId}' AND name='${personName}'`);
      const onFe = () => one(`SELECT count(*) FROM guest WHERE event_id='${FE}' AND deleted_at IS NULL`);
      await page.goto(`${BASE}/people/${personId}`);
      const addSheet = page.getByRole("dialog", { name: W.addToEventTitle(personName) });
      for (const round of [1, 2]) {
        await page.getByRole("button", { name: W.addToEvent }).click();
        await addSheet.locator("button.srcevent:not([disabled])").first().waitFor({ timeout: 10000 });
        if (round === 1) {
          await page.keyboard.press("Escape");
          await addSheet.waitFor({ state: "detached", timeout: 5000 });
        }
      }
      const addFocus = await onCancel(W.addToEventTitle(personName));
      check(addFocus.ok, `${tag}: «${W.addToEvent}» opens on «${W.cancel}» while its events are listed`, addFocus.on);
      await page.keyboard.press("Enter");
      await addSheet.waitFor({ state: "detached", timeout: 5000 });
      check(Number(await onFe()) === 0, `${tag}: Enter in «${W.addToEvent}» closes it and adds no one`);
      for (const [label, end] of [
        [W.eventClose, "Enter"],
        [W.eventArchive, "Escape"],
      ]) {
        await loaded(page, `${BASE}/e/${FE}`);
        await pickFromMenu(page, label);
        const sheet = page.getByRole("dialog", { name: label });
        await sheet.waitFor({ timeout: 5000 });
        const f = await onCancel(label);
        check(f.ok, `${tag}: «${label}» opens on «${W.cancel}»`, f.on);
        if (label === W.eventClose) await shot(page, "close-event-sheet");
        await page.keyboard.press(end);
        await sheet.waitFor({ state: "detached", timeout: 5000 });
        check((await evStatus()) === "active", `${tag}: ${end} in «${label}» leaves the event open`);
      }
      await o.admin.call("POST", `/api/events/${FE}/status`, { action: "close" });
      await loaded(page, `${BASE}/e/${FE}`);
      await pickFromMenu(page, W.eventReopen);
      const reopen = page.getByRole("dialog", { name: W.eventReopen });
      await reopen.waitFor({ timeout: 5000 });
      const rf = await onCancel(W.eventReopen);
      check(rf.ok, `${tag}: «${W.eventReopen}» opens on «${W.cancel}»`, rf.on);
      await page.keyboard.press("Enter");
      await reopen.waitFor({ state: "detached", timeout: 5000 });
      check((await evStatus()) === "closed", `${tag}: Enter in «${W.eventReopen}» leaves the event closed`);

      if (run.browser === "chromium") {
        await startImport(page);
        await column(page, "الجهة").selectOption("notes");
        await page.locator("button.helpbtn").click();
        const chat = page.getByRole("dialog", { name: W.supportTitle });
        await chat.waitFor({ timeout: 10000 });
        await cancelBtn(page).click();
        await confirmSheet(page).waitFor({ timeout: 5000 });
        const sheetTook = await page.evaluate(
          (title) => document.activeElement?.closest('[role="dialog"]')?.getAttribute("aria-label") === title,
          W.cancelTitle,
        );
        await chat.locator("textarea").click();
        const inChat = () => page.evaluate(() => Boolean(document.activeElement?.closest(".chat")));
        let staysInChat = await inChat();
        const reachedInChat = new Set();
        for (let k = 0; k < 8; k++) {
          await page.keyboard.press(k % 4 === 3 ? "Shift+Tab" : "Tab");
          staysInChat = staysInChat && (await inChat());
          reachedInChat.add(
            await page.evaluate(
              () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent?.trim().slice(0, 20),
            ),
          );
        }
        check(
          sheetTook && staysInChat,
          `${tag}: with the help chat beside a sheet, Tab typed in the chat stays in the chat`,
          [...reachedInChat].join(" | "),
        );
        await chat.locator("textarea").click();
        await shot(page, "chat-beside-sheet");
        await page.keyboard.press("Escape");
        const chatClosed = await settled(chat.waitFor({ state: "detached", timeout: 5000 }));
        check(
          chatClosed && (await confirmSheet(page).isVisible()),
          `${tag}: Escape typed in the chat closes the chat only; the sheet stays`,
        );
        await page.keyboard.press("Escape");
        check(await settled(confirmSheet(page).waitFor({ state: "detached", timeout: 5000 })), `${tag}: the next Escape closes the sheet`);
        await cancelAndConfirm(page);
      }

      if (run.browser === "chromium") {
        const narrow = await open("admin at 900 px", o.admin, { viewport: { width: 900, height: 900 } });
        await narrow.goto(BASE + listPath);
        await narrow.locator("button.helpbtn").click();
        const chat = narrow.getByRole("dialog", { name: W.supportTitle });
        await chat.waitFor({ timeout: 10000 });
        const drawer = narrow.locator(".sidemenu.open");
        const where = () =>
          narrow.evaluate(() => {
            const a = document.activeElement;
            return a?.closest(".menu-col")
              ? "drawer"
              : a?.closest(".chat")
                ? "chat"
                : a?.classList.contains("menu-btn")
                  ? "menu button"
                  : (a?.tagName.toLowerCase() ?? "none");
          });
        const shut = (loc) => settled(loc.waitFor({ state: "detached", timeout: 5000 }));
        await narrow.locator("button.menu-btn").click();
        await drawer.waitFor({ timeout: 5000 });
        const opened = await where();
        const tabbed = [];
        for (let k = 0; k < 10; k++) {
          await narrow.keyboard.press(k % 4 === 3 ? "Shift+Tab" : "Tab");
          tabbed.push(await where());
        }
        check(
          opened === "drawer" && tabbed.every((x) => x === "drawer"),
          `${tag}: at 900 px with the help chat open, the menu drawer takes the focus and Tab stays in it`,
          `${opened}; ${[...new Set(tabbed)].join(", ")}`,
        );
        await shot(narrow, "drawer-over-chat-900");
        await narrow.keyboard.press("Escape");
        const drawerShut = await shut(drawer);
        check(
          drawerShut && (await chat.isVisible()) && (await where()) === "menu button",
          `${tag}: Escape typed in the drawer closes the drawer only; the chat stays and the focus is back on the menu button`,
        );
        if (await drawer.isVisible()) {
          await narrow.keyboard.press("Escape");
          await shut(drawer);
        }
        if (!(await chat.isVisible())) {
          await narrow.locator("button.helpbtn").click();
          await chat.waitFor({ timeout: 10000 });
        }
        await narrow.locator("button.menu-btn").click();
        await drawer.waitFor({ timeout: 5000 });
        await chat.locator("textarea").focus();
        let chatHeld = (await where()) === "chat";
        for (let k = 0; k < 6; k++) {
          await narrow.keyboard.press(k % 3 === 2 ? "Shift+Tab" : "Tab");
          chatHeld = chatHeld && (await where()) === "chat";
        }
        check(chatHeld, `${tag}: at 900 px with the drawer open, Tab typed in the help chat stays in the chat`);
        await chat.locator("textarea").focus();
        await shot(narrow, "chat-over-drawer-900");
        await narrow.keyboard.press("Escape");
        const chatShut = await shut(chat);
        check(chatShut && (await drawer.isVisible()), `${tag}: Escape typed in the chat closes the chat only; the drawer stays`);
        await narrow.keyboard.press("Escape");
        check(await shut(drawer), `${tag}: the next Escape closes the drawer`);
        await narrow.context().close();
      }

      {
        const seeded = (await guestsOf()).find((g) => g.name === "هند الشكلي");
        await loaded(page, BASE + listPath);
        const card = await openGuest(page, "هند الشكلي");
        await card.locator(".statusgrid").waitFor({ timeout: 10000 });
        const mate = await o.admin.call("PATCH", `/api/guests/${seeded.id}`, {
          version: seeded.version,
          changes: { notes: "عدلها زميل (تجريبي)" },
        });
        await card.locator(".statusgrid button.s-confirmed").click();
        const conflictBtn = card.locator("button.savestate.err", { hasText: W.conflictTitle });
        await conflictBtn.waitFor({ timeout: 10000 });
        await conflictBtn.click();
        const conflict = page.getByRole("dialog", { name: W.conflictTitle });
        await conflict.waitFor({ timeout: 5000 });
        const onDialog = await page.evaluate(
          (title) =>
            document.activeElement?.getAttribute("role") === "dialog" && document.activeElement.getAttribute("aria-label") === title,
          W.conflictTitle,
        );
        check(mate.status === 200 && onDialog, `${tag}: the conflict sheet opens with the focus on the dialog, not on a choice`);
        await shot(page, "conflict-sheet");
        await page.keyboard.press("Enter");
        await page.keyboard.press("Space");
        await sleep(800);
        const after = (await guestsOf()).find((g) => g.id === seeded.id);
        check(
          (await conflict.isVisible()) && after.status === seeded.status && after.version === seeded.version + 1,
          `${tag}: Enter and Space on the conflict sheet pick neither value`,
          `${after.status} v${after.version}`,
        );
        await page.keyboard.press("Escape");
        check(await settled(conflict.waitFor({ state: "detached", timeout: 5000 })), `${tag}: Escape closes the conflict sheet`);
      }

      if (run.browser === "webkit") {
        const SE = await newEvent(o.admin, "حفل المقاعد (تجريبي)", { venue: "قاعة تجريبية" });
        const SS = (await o.admin.call("GET", `/api/events/${SE}/halls`)).data.sessions[0].id;
        const H = (await o.admin.call("POST", `/api/events/${SE}/halls`, { name: "القاعة التجريبية", nameEn: "Sample hall", seats: 10 }))
          .data.hall.id;
        const Z = (await o.admin.call("POST", `/api/events/${SE}/halls/${H}/zones`, { name: "المنطقة أ", nameEn: "Zone A", seats: 1 })).data
          .zone.id;
        const mk = async (name) =>
          (await o.admin.call("POST", `/api/events/${SE}/guests`, { name, status: "confirmed", seats: 1, sessionId: SS })).data.guest;
        const gapGuest = await mk("غائب المقعد (تجريبي)");
        const others = [await mk("بديل أول (تجريبي)"), await mk("بديل ثان (تجريبي)"), await mk("بديل ثالث (تجريبي)")];
        await o.admin.call("POST", `/api/events/${SE}/seating/place`, {
          sessionId: SS,
          zoneId: Z,
          items: [{ guestId: gapGuest.id, version: 0 }],
        });
        const cur = (await guestsOf(SE)).find((g) => g.id === gapGuest.id);
        await o.admin.call("PATCH", `/api/guests/${gapGuest.id}`, { version: cur.version, changes: { status: "declined" } });
        await page.goto(`${BASE}/e/${SE}/seating`);
        await page.locator(".sx-name.gap", { hasText: "غائب المقعد" }).first().click();
        await page.getByRole("dialog").getByRole("button", { name: W.fillGap }).click();
        const picker = page.getByRole("dialog");
        await picker.locator(".sx-pick").first().waitFor({ timeout: 10000 });
        for (const g of others) await picker.locator(".sx-pick", { hasText: g.name }).locator("input").check();
        await picker.locator(".sx-pickfoot button").click();
        const over = page.getByRole("dialog", { name: W.overTitle });
        await over.waitFor({ timeout: 5000 });
        check((await page.getByRole("dialog").count()) === 2, `${tag}: the over-capacity question opens over the seating picker`);
        const inOver = () =>
          page.evaluate((title) => document.activeElement?.closest('[role="dialog"]')?.getAttribute("aria-label") === title, W.overTitle);
        const firstFocus = await page.evaluate(() => document.activeElement?.textContent?.trim());
        check(
          (await inOver()) && firstFocus === W.chooseOther,
          `${tag}: the question takes the focus on its safe choice, not on placing anyway`,
          firstFocus,
        );
        const reached = new Set();
        let staysTop = true;
        for (let k = 0; k < 6; k++) {
          await page.keyboard.press(k % 3 === 2 ? "Shift+Tab" : "Tab");
          staysTop = staysTop && (await inOver());
          reached.add(await page.evaluate(() => document.activeElement?.textContent?.trim()));
        }
        check(
          staysTop && reached.has(W.chooseOther),
          `${tag}: Tab stays in the question and reaches «${W.chooseOther}»`,
          [...reached].join(" | "),
        );
        await shot(page, "seating-stacked-sheets");
        await page.keyboard.press("Escape");
        await over.waitFor({ state: "detached", timeout: 5000 });
        const pickerKept =
          (await page.getByRole("dialog").count()) === 1 &&
          (await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))));
        check(pickerKept, `${tag}: Escape closes the question only; the picker stays open with the focus in it`);
        await shot(page, "seating-picker-kept");
        await page.keyboard.press("Escape");
        check(
          await settled(page.getByRole("dialog").waitFor({ state: "detached", timeout: 5000 })),
          `${tag}: a second Escape closes the picker`,
        );
      }
    } catch (e) {
      check(false, `${tag}: the walk stopped`, e.stack?.split("\n").slice(0, 3).join(" | ") ?? String(e));
      const open = browser.contexts().flatMap((c) => c.pages());
      for (const [i, p] of open.entries()) await p.screenshot({ path: path.join(out, `stopped-${tag}-${i}.png`) }).catch(() => {});
    } finally {
      await browser.close();
    }
  }

  for (const org of made) await sql(`DELETE FROM member WHERE organization_id='${org}';`).catch(() => {});
  note(`WebKit style-src messages from Playwright's own screenshot stylesheet: ${cspNoise}`);
  for (const p of problems) check(false, "browser problem", p);
  end();
})();
