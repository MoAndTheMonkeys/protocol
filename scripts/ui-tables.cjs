const fs = require("node:fs");
const path = require("node:path");
const { playwright, DESK, PHONE, openContext, outDir, readSeed, shooter, watchErrors } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const out = outDir(process.argv[2]);
const seed = readSeed();
const BASE = localBase(seed.base);
const STEP_TIMEOUT_MS = 30000;
const LIGHT_PAGE_FOR_COOKIES = "/icon.svg";
const ANSWERED_4XX = /status of 4\d\d/;
const WEBKIT_SELECT_CSP = /Refused to apply a stylesheet|style-src/;
const BIDI_ISOLATES = /[\u2066-\u2069]/g;
const CARD_PICTURE_MIN_BYTES = 20000;
const problems = [];
const proof = proofs();
const maskNumbers = (detail) =>
  detail
    ? String(detail)
        .replace(/\d{7,}/g, (m) => `x${m.slice(-4)}`)
        .slice(0, 200)
    : "";
const check = (ok, what, detail = "") => proof.check(ok, what, maskNumbers(detail));
const shot = shooter(out);
const settles = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const appears = (loc, timeout) => settles(loc.waitFor({ timeout }));
const { E1 } = seed.events;
const HALL = "القاعة الكبرى";
let lastPage = null;
let boardReadFailsOnPurpose = false;

async function open(browser, lang, kind) {
  const ctx = await openContext(browser, {
    device: kind === "phone" ? PHONE : DESK,
    lang,
    base: BASE,
    cookies: seed.sessions.manager,
    pinLanguage: true,
    acceptDownloads: true,
  });
  ctx.setDefaultTimeout(STEP_TIMEOUT_MS);
  const page = await ctx.newPage();
  lastPage = page;
  const label = `${lang}/${kind}`;
  watchErrors(page, problems, label);
  page.on("console", (m) => {
    const tx = m.text();
    if (boardReadFailsOnPurpose && /status of 500/.test(tx)) return;
    if (m.type() === "error" && !ANSWERED_4XX.test(tx) && !WEBKIT_SELECT_CSP.test(tx))
      problems.push(`${label} console: ${tx.slice(0, 160)}`);
  });
  await page.goto(`${BASE}${LIGHT_PAGE_FOR_COOKIES}`);
  return { ctx, page };
}
const api = (page, method, p, body) =>
  page.evaluate(
    async ([m, u, b]) => {
      const r = await fetch(u, {
        method: m,
        headers: b ? { "content-type": "application/json" } : {},
        body: b ? JSON.stringify(b) : undefined,
      });
      return { status: r.status, data: await r.json().catch(() => null) };
    },
    [method, p, body ?? null],
  );
async function must(call, what, ...okStatuses) {
  const r = await call;
  if (!(okStatuses.length ? okStatuses : [200]).includes(r.status))
    throw new Error(`${what}: ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
  return r;
}
async function noOverflow(page, label) {
  const w = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  check(w.s <= w.c + 1, `${label}: no sideways overflow`, `${w.s} > ${w.c}`.replace(/^(\d+) > \1$/, ""));
}
const plain = (s) => s.replace(BIDI_ISOLATES, "").replace(/\s+/g, " ");
const toastWith = async (page, text) =>
  (
    await page
      .locator(".toast", { hasText: text })
      .last()
      .innerText({ timeout: 8000 })
      .catch(() => "")
  ).trim();
const hallCard = (page, id) => page.locator(`.sx-hallcard[data-hall="${id}"]`);
const tile = (page, hallId, no) => hallCard(page, hallId).locator(`.sx-ttile[data-table="${no}"]`);
const tileSays = (page, hallId, no, pattern) =>
  page.waitForFunction(
    ([id, n, source]) =>
      new RegExp(source).test(document.querySelector(`.sx-hallcard[data-hall="${id}"] .sx-ttile[data-table="${n}"]`)?.textContent ?? ""),
    [hallId, no, pattern.source],
  );
const hallsRead = async (page) => (await api(page, "GET", `/api/events/${E1}/halls`)).data.halls;
const zoneOf = async (page, hallId, no) => (await hallsRead(page)).find((h) => h.id === hallId).zones.find((z) => z.tableNo === no);
const boardPlace = async (page, guestId) =>
  (await api(page, "GET", `/api/events/${E1}/seating`)).data.places.find((p) => p.guestId === guestId) ?? null;
async function openHall(page, id, waitForTable) {
  const head = hallCard(page, id).locator(".sx-hallhead");
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  if (waitForTable) await tile(page, id, waitForTable).waitFor();
}
async function hallsPage(page, hallId) {
  await page.goto(`${BASE}/e/${E1}/halls`);
  await hallCard(page, hallId).waitFor();
}
async function start(browser, lang, kind) {
  const { ctx, page } = await open(browser, lang, kind);
  const H = (await hallsRead(page)).find((h) => h.name === HALL).id;
  await hallsPage(page, H);
  return { ctx, page, H };
}
const pickHall = (page, name) => page.locator(".sx-halls button", { hasText: name }).click();
async function showBoard(page, hall, waitForTable) {
  await page.goto(`${BASE}/e/${E1}/seating`);
  await pickHall(page, hall);
  if (waitForTable) await page.locator(`.sx-zone[data-table="${waitForTable}"]`).waitFor();
}
async function doorFor(page, view, hall) {
  await page.goto(`${BASE}/e/${E1}/${view}`);
  await page.locator(".sx-pickers select").first().selectOption(hall);
}
const bodySays = (page, text) => page.waitForFunction((n) => document.body.innerText.includes(n), text);
async function printRow(page, name) {
  await bodySays(page, name);
  return page.locator("article.sx-a4 tbody tr", { hasText: name });
}
const subSays = (page, text, timeout) =>
  page.waitForFunction(
    (t) => [...document.querySelectorAll("p.sub")].some((p) => p.textContent.includes(t)),
    text,
    timeout ? { timeout } : {},
  );
const layoutOption = (sheet, layout) => sheet.locator(`label.sx-layoutopt:has(input[value="${layout}"])`);
async function addTablesHall(page, { lang = "ar", name } = {}) {
  await page.getByRole("button", { name: lang === "en" ? "Add a hall" : "أضف قاعة" }).click();
  const sheet = page.getByRole("dialog");
  if (name) await sheet.getByLabel("اسم القاعة").fill(name);
  await layoutOption(sheet, "tables").click();
  await sheet.locator("details.sx-more summary").click();
  return sheet;
}
async function pickOnLaptop(page, name) {
  await page.locator(".sx-pickpanel .search input").fill(name);
  await page.locator(".sx-pick", { hasText: name }).locator("input").check();
}
async function pickOnPhone(page, name) {
  await page.locator(".sx-fabbar button").click();
  const ps = page.getByRole("dialog");
  await ps.locator(".sx-picker .search input").fill(name);
  await ps.locator(".sx-pick", { hasText: name }).locator("input").check();
  await ps.locator(".sx-pickfoot button").click();
}
async function openCards(page) {
  await page.goto(`${BASE}/e/${E1}/cards`);
  await page.locator(".sx-shareline select").waitFor();
}
async function cardPicture(page, guestId, file, what) {
  await page.locator(".sx-shareline select").selectOption(guestId);
  await page.locator(".sx-shareline .btn:not([disabled])").waitFor();
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 20000 }), page.locator(".sx-shareline .btn").click()]);
  await dl.saveAs(path.join(out, file));
  check(fs.statSync(path.join(out, file)).size > CARD_PICTURE_MIN_BYTES, what);
}
async function hold(page, url) {
  const held = [];
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(url, async (route) => {
    held.push(route);
    await released;
    await route.continue().catch(() => {});
  });
  return {
    count: () => held.length,
    release: async () => {
      release();
      await page.unroute(url);
    },
  };
}

async function laptopPath(browser) {
  const { ctx, page } = await open(browser, "ar", "laptop");
  await page.goto(`${BASE}/e/${E1}/halls`);
  await page.locator(".sx-hallcard").first().waitFor();

  const sheet = await addTablesHall(page, { name: HALL });
  await sheet.getByLabel("عدد الطاولات").fill("30");
  await sheet.getByLabel("مقاعد كل طاولة", { exact: true }).fill("10");
  check((await sheet.getByLabel("الكلمة قبل الرقم").inputValue()) === "طاولة", "add hall: the word starts as «طاولة»");
  check((await sheet.getByLabel("الترقيم يبدأ من").inputValue()) === "1", "add hall: numbers start at 1");
  const preview = await sheet.locator(".sx-tpreview").innerText();
  check(
    preview.includes("طاولة 1") && preview.includes("طاولة 30") && preview.includes("300"),
    "add hall: the preview says «طاولة 1» to «طاولة 30», 300 seats",
    preview,
  );
  await shot(page, "01-add-hall-tables-laptop.png");
  await sheet.locator("button.btn.primary").click();
  await sheet.waitFor({ state: "detached" });
  const made = (await hallsRead(page)).find((h) => h.name === HALL);
  check(
    made?.tableWord === "طاولة" && made.zones.length === 30 && made.seats === 300,
    "add hall: the hall has 30 tables and 300 seats",
    JSON.stringify({ n: made?.zones.length, s: made?.seats }),
  );
  const H = made.id;
  await openHall(page, H, 30);
  check((await hallCard(page, H).locator(".sx-ttile").count()) === 30, "halls page: a grid of 30 tables");
  check((await tile(page, H, 1).innerText()).includes("طاولة 1"), "halls page: table 1 reads «طاولة 1»");
  check((await hallCard(page, H).locator(".sx-hallhead small").innerText()).includes("300"), "halls page: the hall line counts 300 seats");
  await shot(page, "02-tables-grid-laptop.png", true);

  await hallCard(page, H).locator("details.sx-trange summary").click();
  const range = hallCard(page, H).locator("details.sx-trange");
  await range.getByLabel("من طاولة").fill("1");
  await range.getByLabel("إلى طاولة").fill("5");
  await range.getByRole("textbox", { name: /^التسمية/ }).fill("كبار الشخصيات");
  await range.getByLabel("لفئة").selectOption({ label: "كبار الشخصيات" });
  await range.locator("button.btn.primary", { hasText: "5" }).click();
  check((await toastWith(page, "عُدلت 5 طاولات")) !== "", "label a run: the toast says 5 tables changed");
  await hallCard(page, H).locator(".sx-tglabel", { hasText: "كبار الشخصيات" }).waitFor();
  const labelled = (await hallsRead(page)).find((x) => x.id === H);
  check(
    labelled.zones.filter((z) => z.tableNo <= 5).every((z) => z.label === "كبار الشخصيات" && z.typeId === seed.types.VIP) &&
      labelled.zones.find((z) => z.tableNo === 6).label === null,
    "label a run: tables 1 to 5 carry the label and the VIP category, table 6 does not",
  );
  await shot(page, "03-range-labelled-laptop.png", true);

  await tile(page, H, 3).click();
  let dlg = page.getByRole("dialog");
  await dlg.getByLabel("الاسم", { exact: true }).fill("طاولة العريس");
  await shot(page, "04-rename-table-laptop.png");
  await dlg.locator("button.btn.primary").click();
  await dlg.waitFor({ state: "detached" });
  await tileSays(page, H, 3, /طاولة العريس/);
  check(true, "rename: table 3 now reads «طاولة العريس»");
  await tile(page, H, 6).click();
  dlg = page.getByRole("dialog");
  await dlg.getByLabel("المقاعد", { exact: true }).fill("12");
  await dlg.locator("button.btn.primary").click();
  await dlg.waitFor({ state: "detached" });
  await tileSays(page, H, 6, /12/);
  check(
    (await hallCard(page, H).locator(".sx-hallhead small").innerText()).includes("302"),
    "seats: table 6 at 12 makes the hall 302 seats",
  );
  await noOverflow(page, "laptop halls");

  await showBoard(page, HALL, 30);
  check((await page.locator(".sx-zone.sx-table").count()) === 30, "board: 30 tables, drawn as tables");
  check((await page.locator(".sx-tglabel", { hasText: "كبار الشخصيات" }).count()) === 1, "board: tables 1 to 5 under «كبار الشخصيات»");
  check(
    (await page.locator(".sx-tglabel", { hasText: "بلا تسمية" }).count()) === 1,
    "board: the other tables start their own row under «بلا تسمية»",
  );
  const placeOn = async (names, no) => {
    for (const nm of names) await pickOnLaptop(page, nm);
    await page.locator(`.sx-zone[data-table="${no}"]`).click();
    await page.locator(`.sx-zone[data-table="${no}"] .sx-name`, { hasText: names[0] }).waitFor();
    await page.locator(".sx-pickpanel .search input").fill("");
  };
  await placeOn([seed.guests.party4.name], 3);
  await placeOn([seed.guests.party3.name], 3);
  await placeOn([seed.guests.vip.name], 1);
  await placeOn([seed.guests.party2.name, ...seed.guests.singles.slice(0, 2).map((g) => g.name)], 2);
  const t3 = await page.locator(`.sx-zone[data-table="3"]`).innerText();
  check(
    t3.includes("طاولة العريس") && t3.includes(seed.guests.party4.name) && t3.includes("1-4") && t3.includes("5-7"),
    "board: table 3 holds both parties on seats 1-4 and 5-7",
    t3.replace(/\s+/g, " "),
  );
  await shot(page, "05-board-tables-laptop.png", true);
  await page.locator(`.sx-zone[data-table="3"] .sx-name`, { hasText: seed.guests.party4.name }).click();
  const guestSheet = plain(await page.getByRole("dialog").innerText());
  check(
    guestSheet.includes("طاولة العريس، مقاعد 1-4"),
    "board: the guest's sheet says «طاولة العريس، مقاعد 1-4»",
    guestSheet.slice(0, 160),
  );
  await shot(page, "06-board-guest-sheet-laptop.png");
  await page.keyboard.press("Escape");

  await doorFor(page, "door/print", { label: HALL });
  await page.locator("article.sx-a4").first().waitFor();
  const zn = (await (await printRow(page, seed.guests.party4.name)).locator("td.zn").innerText()).replace(/\s+/g, " ");
  check(
    zn.includes("طاولة العريس") && zn.includes("مقاعد") && zn.includes("1-4") && zn.includes("كبار الشخصيات"),
    "door print: the row gives «طاولة العريس», «مقاعد 1-4» and the label",
    zn,
  );
  await shot(page, "07-door-print-laptop.png");

  await page.goto(`${BASE}/e/${E1}/card`);
  await page.locator(".sx-groups button", { hasText: "المكان والموعد" }).click();
  const sw = page.locator("label.switch", { hasText: "مكان الضيف على البطاقة" }).locator("input");
  await sw.waitFor();
  await sw.check();
  await page.getByRole("button", { name: "احفظ التصميم" }).click();
  check((await toastWith(page, "حفظ التصميم")) !== "", "card designer: the design with the guest's place is saved");
  await shot(page, "08-card-designer-place-laptop.png");
  await openCards(page);
  await cardPicture(page, seed.guests.party4.id, "09-card-guest-table.jpg", "card: one guest's card picture downloads");
  await shot(page, "10-cards-page-laptop.png");

  await hallsPage(page, H);
  await openHall(page, H);
  await tile(page, H, 3).click();
  dlg = page.getByRole("dialog");
  await dlg.getByLabel("المقاعد", { exact: true }).fill("5");
  await dlg.locator("button.btn.primary").click();
  const refused = await toastWith(page, "انقلهم أولا");
  check(refused !== "", "shrink a numbered table under its guests: refused, move them first", refused);
  await shot(page, "11-shrink-refused-laptop.png");
  check((await zoneOf(page, H, 3)).seats === 10, "shrink refused: table 3 keeps 10 seats");
  if (await dlg.isVisible()) await dlg.locator("button.btn:not(.primary)").first().click();

  const G = seed.garden.id;
  await openHall(page, G);
  await tile(page, G, 1).click();
  dlg = page.getByRole("dialog");
  await dlg.getByLabel("المقاعد", { exact: true }).fill("4");
  await dlg.locator("button.btn.primary").click();
  const ask = page.getByRole("dialog", { name: "المقاعد أقل من الضيوف" });
  await ask.waitFor();
  const askText = await ask.innerText();
  check(askText.includes("6"), "shrink a group under its 6 guests: asks for a confirm first", askText.replace(/\s+/g, " ").slice(0, 160));
  await shot(page, "12-shrink-confirm-laptop.png");
  await ask.locator("button.btn.danger").click();
  await ask.waitFor({ state: "detached" });
  await tileSays(page, G, 1, /4|أربع/);
  check((await zoneOf(page, G, 1)).seats === 4, "after the confirm: group 1 has 4 seats");
  await showBoard(page, "الحديقة");
  await page.locator(".notice.err").first().waitFor();
  const warn = await page.locator(".notice.err").first().innerText();
  check(warn.includes("مجموعة 1"), "board: a red warning says group 1 is over", warn.replace(/\s+/g, " "));
  check(
    (await page.locator(`.sx-zone[data-table="1"]`).innerText()).includes(seed.guests.party6.name),
    "board: the 6 guests are still at group 1",
  );
  await shot(page, "13-board-over-laptop.png");
  await ctx.close();
}

async function phonePath(browser) {
  const { ctx, page, H } = await start(browser, "ar", "phone");
  await openHall(page, H, 1);
  await shot(page, "14-tables-grid-phone.png");
  await noOverflow(page, "phone halls");
  const sheet = await addTablesHall(page);
  await sheet.getByLabel("عدد الطاولات").waitFor();
  await shot(page, "15-add-hall-tables-phone.png");
  await noOverflow(page, "phone add hall");
  await sheet.locator("button.btn:not(.primary)").last().click();

  await showBoard(page, HALL, 4);
  await shot(page, "16-board-tables-phone.png");
  const g = seed.guests.singles[2];
  await pickOnPhone(page, g.name);
  await page.locator(".sx-placebar").waitFor();
  await page.locator(`.sx-zone[data-table="4"]`).click();
  await page.locator(`.sx-zone[data-table="4"] .sx-name`, { hasText: g.name }).waitFor();
  check(true, "phone: a guest placed on table 4 by tap");
  await noOverflow(page, "phone board");

  await doorFor(page, "door", { label: HALL });
  await page.locator(".sx-doorrow", { hasText: seed.guests.party4.name }).waitFor();
  const r = plain(await page.locator(".sx-doorrow", { hasText: seed.guests.party4.name }).innerText());
  check(r.includes("طاولة العريس، مقاعد 1-4"), "door on the phone: «طاولة العريس، مقاعد 1-4»", r);
  check(r.includes("كبار الشخصيات · طاولة العريس"), "door on the phone: the guest's row carries the table's label");
  await shot(page, "17-door-phone.png");
  await noOverflow(page, "phone door");
  await ctx.close();
}

async function englishLook(browser) {
  const { ctx, page, H } = await start(browser, "en", "laptop");
  await openHall(page, H, 1);
  check((await hallCard(page, H).locator(".sx-hallhead small").innerText()).includes("tables"), "English: the hall line counts tables");
  await shot(page, "18-tables-grid-en-laptop.png", true);
  await ctx.close();
}

const LONG_TABLE_NAME = "طاولة كبار الضيوف القادمين من خارج المدينة لحضور حفل العشاء السنوي مع أهلهم كلهم";
const teammate = async (page, hallId, no, change) => {
  const z = await zoneOf(page, hallId, no);
  const zonePath = `/api/events/${E1}/zones/${z.id}`;
  const call =
    change === "delete"
      ? api(page, "DELETE", zonePath, { version: z.version })
      : api(page, "PATCH", zonePath, { version: z.version, ...change });
  await must(call, `teammate change on table ${no}`);
};
async function confirmDelete(page) {
  const ask = page.getByRole("dialog").filter({ hasText: /لا تراجع عن الحذف|cannot be undone/ });
  await ask.locator("button.btn.danger").click();
  await ask.waitFor({ state: "detached" });
}
const dialogs = (page) => page.locator('[role="dialog"]');
const dialogsGone = (page) => page.waitForFunction(() => document.querySelectorAll('[role="dialog"]').length === 0);
async function cancelSheet(page, sheet) {
  await sheet.locator(".row-actions .btn:not(.primary)").first().click();
  await dialogsGone(page);
}
async function deleteTile(page, hallId, no) {
  await tile(page, hallId, no).click();
  const own = dialogs(page).first();
  await own.locator("button.link.danger").click();
  await confirmDelete(page);
  return own;
}
const boxOf = (loc) => loc.boundingBox();
const overlap = (a, b) =>
  a && b && a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
const moveButtonHeights = (sheet) =>
  sheet.locator(".sx-movegrid .btn").evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect().height));

async function tableSheetsLaptop(browser) {
  const { ctx, page, H } = await start(browser, "ar", "laptop");
  const G = seed.garden.id;
  check((await page.locator("h1.title").innerText()) === "القاعات والطاولات والمناطق", "the page is titled «القاعات والطاولات والمناطق»");

  await page.getByRole("button", { name: "أضف قاعة" }).click();
  const sheet = page.getByRole("dialog");
  check(
    (await sheet.locator(".sx-layoutopt.on .sx-layoutcheck").count()) === 1 &&
      (await sheet.locator(".sx-layoutopt.on").innerText()).includes("طاولات"),
    "the chosen layout (tables) shows a check mark",
  );
  await layoutOption(sheet, "open").click();
  check(
    (await sheet.locator(".sx-layoutcheck").count()) === 1 && (await sheet.locator(".sx-layoutopt.on").innerText()).includes("جلوس مفتوح"),
    "the check mark moves to open seating",
  );
  await layoutOption(sheet, "tables").click();
  await sheet.locator("details.sx-more summary").click();
  check((await sheet.getByLabel("الكلمة بالإنجليزية").inputValue()) === "Table", "the English word starts as Table");
  await sheet.getByLabel("الكلمة قبل الرقم").fill("مجموعة");
  check((await sheet.getByLabel("الكلمة بالإنجليزية").inputValue()) === "Group", "typing «مجموعة» brings Group");
  await sheet.getByLabel("الكلمة قبل الرقم").fill("طاولة");
  await sheet.getByLabel("عدد الطاولات").fill("200");
  await sheet.getByLabel("مقاعد كل طاولة", { exact: true }).fill("101");
  const big = await sheet
    .locator(".notice.err[role=alert]")
    .innerText()
    .catch(() => "");
  check(
    big.includes("20,000") && (await sheet.locator("button.btn.primary").isDisabled()),
    "200 tables of 101 says the hall passes 20,000 seats and Add waits",
    big,
  );
  await shot(page, "20-add-hall-over-limit-laptop.png");
  await sheet.getByLabel("مقاعد كل طاولة", { exact: true }).fill("100");
  check(
    (await sheet.locator(".notice.err").count()) === 0 && !(await sheet.locator("button.btn.primary").isDisabled()),
    "200 tables of 100 (20,000) can be added",
  );
  await sheet.locator("button.btn:not(.primary)").last().click();
  await sheet.waitFor({ state: "detached" });

  await openHall(page, H, 1);
  const a1 = await tile(page, H, 1).getAttribute("aria-label");
  const a6 = await tile(page, H, 6).getAttribute("aria-label");
  check(
    a1.includes("كبار الشخصيات") && (await tile(page, H, 1).innerText()).includes("كبار الشخصيات"),
    "table 1 shows and says its category",
    a1,
  );
  check(a6.includes("أي فئة") && a6.includes("12"), "table 6 says any category and its 12 seats", a6);

  await openHall(page, G);
  await tile(page, G, 1).click();
  let dlg = dialogs(page).first();
  await dlg.getByLabel("المقاعد", { exact: true }).fill("3");
  await dlg.getByRole("textbox", { name: /^التسمية/ }).fill("قرب المسرح");
  await dlg.locator("button.btn.primary").click();
  const ask = page.getByRole("dialog", { name: "المقاعد أقل من الضيوف" });
  await ask.waitFor();
  check((await dialogs(page).count()) === 2, "the confirm opens over the table sheet, which stays");
  await shot(page, "21-confirm-over-table-sheet-laptop.png");
  const focusInTopDialog = () =>
    page.evaluate(() => {
      const ds = [...document.querySelectorAll('[role="dialog"]')];
      return ds.length > 0 && ds.at(-1).contains(document.activeElement);
    });
  let tabsStay = await focusInTopDialog();
  for (const key of ["Tab", "Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    tabsStay = tabsStay && (await focusInTopDialog());
  }
  check(tabsStay, "Tab and Shift+Tab stay inside the confirm, never the table sheet's Cancel");
  await page.keyboard.press("Escape");
  await ask.waitFor({ state: "detached" });
  check((await dialogs(page).count()) === 1, "one Escape closes only the confirm");
  dlg = dialogs(page).first();
  check(
    (await dlg.getByLabel("المقاعد", { exact: true }).inputValue()) === "3" &&
      (await dlg.getByRole("textbox", { name: /^التسمية/ }).inputValue()) === "قرب المسرح",
    "the table sheet keeps the same draft",
  );
  await dlg.locator("button.btn.primary").click();
  await ask.waitFor();
  await ask.locator("button.btn:not(.danger)").click();
  await ask.waitFor({ state: "detached" });
  check(
    (await dialogs(page).count()) === 1 && (await dlg.getByLabel("المقاعد", { exact: true }).inputValue()) === "3",
    "Cancel in the confirm comes back to the same draft",
  );
  await dlg.locator("button.btn.primary").click();
  await ask.waitFor();
  await ask.locator("button.btn.danger").click();
  await dialogsGone(page);
  const g1 = await zoneOf(page, G, 1);
  check(
    g1.seats === 3 && g1.label === "قرب المسرح",
    "after the confirm both close and the table has 3 seats and its label",
    JSON.stringify({ s: g1.seats, l: g1.label }),
  );

  await openHall(page, H);
  dlg = await deleteTile(page, H, 4);
  const del = page.getByRole("dialog", { name: "احذف الطاولة" });
  await del.waitFor();
  const delText = plain(await del.innerText());
  check(
    (await dialogs(page).count()) === 2 && delText.includes("في «طاولة 4» ضيف واحد مسكن") && delText.includes("انقله واحذف الطاولة"),
    "the in-use question opens over the sheet, speaks of the table and agrees with its one guest",
    delText.slice(0, 160),
  );
  check(
    (await del.locator("p.lbl").innerText()) === "انقله إلى" && (await del.locator(".sx-movegrid .btn[data-move]").count()) > 20,
    "the move list offers the other tables and zones as buttons",
  );
  await shot(page, "22-delete-in-use-over-sheet-laptop.png");
  await page.keyboard.press("Escape");
  await del.waitFor({ state: "detached" });
  check((await dialogs(page).count()) === 1, "one Escape closes only the in-use question");
  await dlg.locator("button.link.danger").click();
  await confirmDelete(page);
  await del.waitFor();
  const t7 = await zoneOf(page, H, 7);
  await del.locator(`[data-move="${t7.id}"]`).click();
  await del.locator("button.btn.primary").click();
  await dialogsGone(page);
  const moved = await toastWith(page, "وحذفت الطاولة");
  check(moved !== "" && !(await zoneOf(page, H, 4)), "move and delete closes both; table 4 is gone", moved);

  await tile(page, H, 8).click();
  dlg = dialogs(page).first();
  await dlg.getByLabel("الاسم", { exact: true }).fill("طاولة المسودة");
  await teammate(page, H, 8, { seats: 11 });
  await dlg.locator("button.btn.primary").click();
  await dlg.locator(".notice.warn").waitFor();
  const staleNote = await dlg.locator(".notice.warn").innerText();
  check(
    staleNote.includes("غير زميل هذه الطاولة") &&
      (await dlg.getByLabel("المقاعد", { exact: true }).inputValue()) === "11" &&
      (await dlg.getByLabel("الاسم", { exact: true }).inputValue()) === "طاولة المسودة",
    "a stale save shows the teammate's 11 seats, keeps the typed name and says so",
    staleNote,
  );
  await shot(page, "23-table-stale-laptop.png");
  await dlg.getByLabel("المقاعد", { exact: true }).fill("12");
  await dlg.locator("button.btn.primary").click();
  await dialogsGone(page);
  check((await zoneOf(page, H, 8)).seats === 12, "saving again on the current table goes through");

  await tile(page, H, 9).click();
  dlg = dialogs(page).first();
  await dlg.getByLabel("المقاعد", { exact: true }).fill("9");
  await teammate(page, H, 9, "delete");
  await dlg.locator("button.btn.primary").click();
  await dialogsGone(page);
  check((await toastWith(page, "حذف زميل هذه الطاولة")) !== "", "a table a teammate deleted closes its sheet and says so");

  await hallCard(page, H).locator("details.sx-trange summary").click();
  const range = hallCard(page, H).locator("details.sx-trange");
  await range.getByLabel("من طاولة").fill("10");
  await range.getByLabel("إلى طاولة").fill("11");
  await range.getByLabel("مقاعد كل طاولة", { exact: true }).fill("9");
  await teammate(page, H, 10, { label: "قرب الباب" });
  await teammate(page, H, 11, { label: "قرب الباب" });
  await range.locator("button.btn.primary").click();
  const allStale = await toastWith(page, "غير زميل الطاولات");
  check(
    allStale.includes("10، 11") && (await zoneOf(page, H, 10)).seats === 10,
    "a run where every table changed since writes nothing and says which",
    allStale,
  );
  await hallCard(page, H).locator(".sx-tglabel", { hasText: "قرب الباب" }).waitFor();
  check(true, "the page reads again after a stale run (the teammate's label shows)");
  await shot(page, "24-run-all-stale-laptop.png");
  await page.waitForTimeout(4000);
  await teammate(page, H, 10, { label: "" });
  await range.getByLabel("مقاعد كل طاولة", { exact: true }).fill("9");
  await range.locator("button.btn.primary").click();
  const partStale = await toastWith(page, "غير زميل الطاولة 10");
  check(
    partStale.includes("عُدلت طاولة واحدة") &&
      partStale.includes("الطاولة 10") &&
      (await zoneOf(page, H, 11)).seats === 9 &&
      (await zoneOf(page, H, 10)).seats === 10,
    "a run with one table changed since writes the other and names the one left",
    partStale,
  );
  await shot(page, "25-run-part-stale-laptop.png");

  await page.waitForTimeout(4000);
  await tile(page, H, 2).click();
  dlg = dialogs(page).first();
  check(LONG_TABLE_NAME.length === 80, "the long name has 80 characters", LONG_TABLE_NAME.length);
  await dlg.getByLabel("الاسم", { exact: true }).fill(LONG_TABLE_NAME);
  await dlg.locator("button.btn.primary").click();
  await dialogsGone(page);
  await shot(page, "26-long-table-name-halls-laptop.png", true);
  await noOverflow(page, "laptop halls with an 80-character table");

  await showBoard(page, HALL);
  const z2 = page.locator(`.sx-zone[data-table="2"]`);
  await z2.waitFor();
  const [badge, name, status] = await Promise.all([
    boxOf(z2.locator(".sx-tno")),
    boxOf(z2.locator(".zn")),
    boxOf(z2.locator(".sx-zhead .top > span")),
  ]);
  check(
    badge && name && status && !overlap(badge, name) && !overlap(name, status),
    "the badge, the long name and the seats line do not overlap on a laptop",
    JSON.stringify({ badge, name, status }),
  );
  await z2.scrollIntoViewIfNeeded();
  await shot(page, "27-board-long-name-laptop.png");
  await noOverflow(page, "laptop board with an 80-character table");

  await z2.locator(".sx-name", { hasText: seed.guests.party2.name }).click();
  dlg = dialogs(page).first();
  await dlg.locator(".sx-movegroup").first().waitFor();
  const heads = await dlg.locator(".sx-movegroup .sx-tglabel").allInnerTexts();
  const heights = await moveButtonHeights(dlg);
  check(
    heads.some((h) => h.includes("كبار الشخصيات")) && heads.some((h) => h.includes("بلا تسمية")) && Math.min(...heights) >= 44,
    "the move list goes by label, every button at least 44px",
    `${heads.join(" | ")} min ${Math.min(...heights)}`,
  );
  await shot(page, "28-move-list-laptop.png");
  await page.keyboard.press("Escape");

  await doorFor(page, "door/print", H);
  await page.locator("article.sx-a4").first().waitFor();
  const ths = await page.locator("article.sx-a4 thead th").allInnerTexts();
  check(
    ths.some((x) => x.trim() === "الطاولة"),
    "the door print column reads «الطاولة» for a tables hall",
    ths.join(" | "),
  );
  await shot(page, "29-door-print-table-column-laptop.png");

  const BOARD = /\/api\/events\/[^/]+\/seating(\?|$)/;
  const boardRead = await hold(page, BOARD);
  await page.goto(`${BASE}/e/${E1}/cards`);
  await page.locator(".sx-note[role=status]", { hasText: "تقرأ أماكن الضيوف" }).waitFor();
  const makeBtn = page.locator(".btn.primary", { hasText: "جهّز ملف PDF" });
  check(await page.locator(".sx-shareline .btn").isDisabled(), "Share waits while the guests' places are read");
  check(await makeBtn.isDisabled(), "Make waits while the guests' places are read");
  await shot(page, "30-cards-wait-for-board-laptop.png");
  await boardRead.release();
  await page.locator(".sx-shareline .btn:not([disabled])").waitFor();
  boardReadFailsOnPurpose = true;
  await page.route(BOARD, (route) => route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"check"}' }));
  await page.reload();
  await page.locator(".notice", { hasText: "تعذرت قراءة أماكن الضيوف" }).waitFor();
  check(await page.locator(".sx-shareline .btn").isDisabled(), "a failed read keeps Share off and says so");
  await shot(page, "31-cards-board-failed-laptop.png");
  check(await makeBtn.isDisabled(), "a failed read keeps Make off");
  await page.unroute(BOARD);
  await page.locator(".notice button.link").click();
  await page.locator(".sx-shareline .btn:not([disabled])").waitFor();
  boardReadFailsOnPurpose = false;
  check(true, "Retry reads the board and the buttons come back");
  await cardPicture(
    page,
    seed.guests.party2.id,
    "32-card-long-table-ar.jpg",
    "the Arabic card of a guest at the 80-character table is drawn",
  );
  await ctx.close();
}

async function tableSheetsEnglish(browser) {
  const { ctx, page, H } = await start(browser, "en", "laptop");
  const G = seed.garden.id;
  check((await page.locator("h1.title").innerText()) === "Halls, tables and zones", "the English page is titled Halls, tables and zones");
  await openHall(page, H, 1);
  const t1 = plain(await tile(page, H, 1).innerText());
  check(t1.includes("Table 1") && !/طاولة/.test(t1), "table 1 reads «Table 1» in English", t1);
  await openHall(page, G, 2);
  check(plain(await tile(page, G, 2).innerText()).includes("Group 2"), "the garden's group 2 reads «Group 2» in English");
  await shot(page, "33-tables-en-laptop.png", true);
  await noOverflow(page, "English halls");

  await showBoard(page, /Grand|القاعة الكبرى/, 1);
  const b1 = plain(await page.locator(`.sx-zone[data-table="1"] .sx-zhead`).innerText());
  check(b1.includes("Table 1"), "the board reads «Table 1» in English", b1.slice(0, 80));
  await shot(page, "34-board-en-laptop.png", true);

  await doorFor(page, "door/print", H);
  await page.locator("article.sx-a4").first().waitFor();
  const row = plain(await (await printRow(page, seed.guests.vip.name)).innerText());
  const ths = await page.locator("article.sx-a4 thead th").allInnerTexts();
  check(
    row.includes("Table 1") && ths.some((x) => x.trim() === "Table"),
    "the English door print says «Table 1» under «Table»",
    row.slice(0, 100),
  );
  await shot(page, "35-door-print-en-laptop.png");

  await openCards(page);
  await cardPicture(page, seed.guests.vip.id, "36-card-en-table-1.jpg", "the English card of a guest at table 1 is drawn");
  await cardPicture(
    page,
    seed.guests.party2.id,
    "37-card-en-long-arabic-table.jpg",
    "the English card of a guest at the 80-character Arabic table is drawn",
  );
  await ctx.close();
}

async function tableSheetsPhone(browser) {
  const { ctx, page, H } = await start(browser, "ar", "phone");
  const G = seed.garden.id;
  await openHall(page, H, 1);
  const add = hallCard(page, H).locator(".sx-tables > .btn.small");
  const addHeight = (await boxOf(add)).height;
  check(addHeight >= 44, "«أضف طاولات» is at least 44px tall on a phone", addHeight);
  await hallCard(page, H).locator("details.sx-trange summary").click();
  const chk = hallCard(page, H).locator(".sx-trange .check");
  const chkHeight = (await boxOf(chk)).height;
  check(chkHeight >= 44, "«امسح التسمية» is at least 44px tall on a phone", chkHeight);
  await chk.scrollIntoViewIfNeeded();
  await shot(page, "38-tables-tap-sizes-phone.png");
  await noOverflow(page, "phone halls");

  await openHall(page, G);
  await tile(page, G, 1).click();
  const dlg = dialogs(page).first();
  await dlg.getByLabel("المقاعد", { exact: true }).fill("2");
  await dlg.locator("button.btn.primary").click();
  const ask = page.getByRole("dialog", { name: "المقاعد أقل من الضيوف" });
  await ask.waitFor();
  check((await dialogs(page).count()) === 2, "on a phone too, the confirm opens over the table sheet");
  await shot(page, "39-confirm-over-sheet-phone.png");
  await ask.locator("button.btn:not(.danger)").click();
  await ask.waitFor({ state: "detached" });
  check((await dlg.getByLabel("المقاعد", { exact: true }).inputValue()) === "2", "on a phone, Cancel keeps the draft");
  await cancelSheet(page, dlg);

  const sheet = await addTablesHall(page);
  await sheet.getByLabel("عدد الطاولات").fill("200");
  await sheet.getByLabel("مقاعد كل طاولة", { exact: true }).fill("150");
  await sheet.locator(".notice.err[role=alert]").scrollIntoViewIfNeeded();
  check(await sheet.locator("button.btn.primary").isDisabled(), "on a phone, Add waits past 20,000 seats");
  await shot(page, "40-add-hall-over-limit-phone.png");
  await sheet.locator("button.btn:not(.primary)").last().click();

  await showBoard(page, HALL, 2);
  await page.locator(`.sx-zone[data-table="2"] .sx-name`, { hasText: seed.guests.party2.name }).click();
  const g = dialogs(page).first();
  await g.locator(".sx-movegroup").first().waitFor();
  const lowest = Math.min(...(await moveButtonHeights(g)));
  check(lowest >= 44, "on a phone, every move button is at least 44px", lowest);
  await shot(page, "41-move-list-phone.png");
  await page.keyboard.press("Escape");
  await page.locator(`.sx-zone[data-table="2"]`).scrollIntoViewIfNeeded();
  await shot(page, "42-board-long-name-phone.png");
  await noOverflow(page, "phone board with an 80-character table");
  await ctx.close();
}

const SPACELESS_TABLE_AR = "طاولةكبارالضيوفالقادمينمنخارجالمدينةلحضورحفلالعشاءالسنويكلهم";
const SPACELESS_TABLE_EN = "TheGrandFamilyTableForGuestsComingFromOutOfTownForTheAnnualDinner";
const SMALL_HALL = "قاعة الفحص الصغيرة";
const sidewaysInTopDialog = (page) =>
  page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].at(-1);
    if (!d) return "no dialog";
    const r = d.getBoundingClientRect();
    const out = [];
    for (const x of [d, ...d.querySelectorAll("*")]) {
      const name = typeof x.className === "string" && x.className ? x.className : x.tagName;
      const ox = getComputedStyle(x).overflowX;
      if ((ox === "auto" || ox === "scroll") && x.scrollWidth > x.clientWidth + 1)
        out.push(`${name} scrolls ${x.scrollWidth} > ${x.clientWidth}`);
      const b = x.getBoundingClientRect();
      if (b.width > 0 && (b.right > r.right + 1 || b.left < r.left - 1)) out.push(`${name} sticks out`);
    }
    return out.slice(0, 3).join("; ");
  });
async function fitsSideways(page, what, also = true) {
  const sideways = await sidewaysInTopDialog(page);
  check(also && sideways === "", what, sideways);
}
async function placeAt(page, zoneId, guests, extra = {}) {
  const r = await api(page, "POST", `/api/events/${E1}/seating/place`, {
    sessionId: null,
    zoneId,
    items: guests.map((g) => ({ guestId: g.id, version: 0 })),
    ...extra,
  });
  if (r.status !== 200 || r.data.placed.length !== guests.length)
    throw new Error(`placing ${guests.length} guests: ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
}
async function makeHall(page, body) {
  return (await must(api(page, "POST", `/api/events/${E1}/halls`, body), `hall ${body.name}`, 201, 200)).data.hall;
}
async function emptyHall(page, body) {
  const hall = await makeHall(page, body);
  for (const z of hall.zones)
    await must(api(page, "DELETE", `/api/events/${E1}/zones/${z.id}`, { version: z.version }), `emptying ${body.name}`);
  return hall;
}
async function dragHint(page, hall, guest) {
  await pickHall(page, hall);
  await page.locator(".sx-zone").first().waitFor();
  await pickOnLaptop(page, guest.name);
  return plain(await page.locator(".sx-placebar").innerText());
}
async function uncheckGuest(page, guest) {
  await page.locator(".sx-pick", { hasText: guest.name }).locator("input").uncheck();
  await page.locator(".sx-pickpanel .search input").fill("");
}
async function wordsOf(card, parts) {
  const words = [];
  for (const part of parts) words.push(plain(await card.locator(part).innerText()));
  return words;
}
const GARDEN_WORD_PARTS = [".sx-hallhead small", ".sx-tables h3.section-title", ".sx-tables > .btn.small", "details.sx-trange summary"];

async function hallWordsLaptop(browser) {
  const { ctx, page, H } = await start(browser, "ar", "laptop");
  const G = seed.garden.id;
  const S = seed.guests.singles;

  const sheet = await addTablesHall(page);
  await sheet.getByLabel("عدد الطاولات").fill("201");
  const over200 = await sheet
    .locator(".notice.err[role=alert]")
    .innerText()
    .catch(() => "");
  check(
    over200.includes("العدد من 1 إلى 200") &&
      (await sheet.locator("button.btn.primary").isDisabled()) &&
      (await sheet.locator(".sx-tpreview").count()) === 0,
    "201 tables says the count goes from 1 to 200, shows no preview, and Add waits",
    over200,
  );
  await shot(page, "50-add-hall-201-laptop.png");
  await sheet.getByLabel("عدد الطاولات").fill("200");
  check(
    (await sheet.locator(".notice.err").count()) === 0 && !(await sheet.locator("button.btn.primary").isDisabled()),
    "200 tables can be added",
  );
  await sheet.getByLabel("الكلمة قبل الرقم").fill("مجموعة");
  const gPreview = await sheet.locator(".sx-tpreview").innerText();
  check(
    (await sheet.getByLabel("عدد المجموعات").count()) === 1 &&
      (await sheet.getByLabel("مقاعد كل مجموعة", { exact: true }).count()) === 1 &&
      gPreview.includes("مجموعة 200") &&
      !gPreview.includes("طاولة"),
    "with «مجموعة» the form asks «عدد المجموعات» and «مقاعد كل مجموعة», and the preview counts groups",
    gPreview,
  );
  await shot(page, "51-add-hall-groups-words-laptop.png");
  await sheet.locator("button.btn:not(.primary)").last().click();
  await sheet.waitFor({ state: "detached" });

  await openHall(page, G, 1);
  const gc = hallCard(page, G);
  const words = await wordsOf(gc, GARDEN_WORD_PARTS);
  check(
    words[0].includes("4 مجموعات") &&
      words[1].includes("المجموعات") &&
      words[2].includes("أضف مجموعات") &&
      words[3].includes("عدة مجموعات معا") &&
      !/طاول/.test(words.join(" ")),
    "the garden's line, title, Add and run speak of groups, never tables",
    words.join(" | "),
  );
  await tile(page, G, 2).click();
  let dlg = dialogs(page).first();
  const delWord = await dlg.locator("button.link.danger").innerText();
  check(
    delWord.includes("احذف المجموعة") && (await dlg.locator("label.switch").innerText()).includes("رقّم مقاعد كل مجموعة"),
    "a group's sheet says «احذف المجموعة» and «رقّم مقاعد كل مجموعة»",
    delWord,
  );
  await cancelSheet(page, dlg);
  await shot(page, "52-garden-groups-laptop.png", true);

  await gc.locator("details.sx-trange summary").click();
  const gr = gc.locator("details.sx-trange");
  await gr.getByLabel("من مجموعة").fill("1");
  await gr.getByLabel("إلى مجموعة").fill("2");
  await gr.getByLabel("مقاعد كل مجموعة", { exact: true }).fill("2");
  await gr.locator("button.btn.primary").click();
  const ask = page.getByRole("dialog", { name: "المقاعد أقل من الضيوف" });
  await ask.waitFor();
  await ask.locator("button.btn.danger").click();
  const closed = await settles(
    page.waitForFunction(() => document.querySelectorAll('[role="dialog"]').length === 0, null, { timeout: 8000 }),
  );
  const applied = await toastWith(page, "عُدلت مجموعتان");
  check(
    closed && applied !== "" && (await zoneOf(page, G, 1)).seats === 2,
    "after «غير المقاعد مع ذلك» the confirm closes and the run is saved («عُدلت مجموعتان»)",
    applied,
  );
  await shot(page, "53-run-confirm-closed-laptop.png");
  await gr.getByLabel("مقاعد كل مجموعة", { exact: true }).fill("1");
  await gr.locator("button.btn.primary").click();
  await ask.waitFor();
  check(
    (await dialogs(page).count()) === 1 && (await ask.locator("button.btn.danger").isEnabled()),
    "going below again opens one fresh confirm, ready to press",
  );
  await shot(page, "54-run-confirm-again-laptop.png");
  await ask.locator("button.btn:not(.danger)").click();
  await ask.waitFor({ state: "detached" });
  check((await zoneOf(page, G, 1)).seats === 2, "Cancel leaves the groups as they were");

  const small = await emptyHall(page, {
    name: SMALL_HALL,
    tables: { count: 2, seats: 6, word: "طاولة", firstNo: 1, numbered: true },
  });
  await showBoard(page, SMALL_HALL);
  const empty = await page.locator("p.empty").innerText();
  check(
    empty.includes("لا طاولات في هذه القاعة بعد"),
    "the board on a tables hall with no tables says «لا طاولات في هذه القاعة بعد»",
    empty,
  );
  await shot(page, "55-board-no-tables-laptop.png");
  await hallsPage(page, small.id);
  await openHall(page, small.id);
  await hallCard(page, small.id).locator(".sx-tables > .btn.small").click();
  const addSmall = hallCard(page, small.id).locator("form.sx-zonerow.new");
  await addSmall.getByLabel("عدد الطاولات").fill("2");
  await addSmall.locator("button.btn.primary").click();
  await page.waitForFunction((id) => document.querySelectorAll(`.sx-hallcard[data-hall="${id}"] .sx-ttile`).length === 2, small.id);
  const back = (await hallsRead(page)).find((h) => h.id === small.id).zones;
  check(
    back.length === 2 && back.every((z) => z.numbering !== null),
    "tables added after every table was deleted are numbered, as the hall was",
    JSON.stringify(back.map((z) => [z.tableNo, z.numbering !== null])),
  );
  await shot(page, "56-tables-back-numbered-laptop.png");

  await openHall(page, H);
  await tile(page, H, 5).click();
  dlg = dialogs(page).first();
  await dlg.getByLabel("الاسم", { exact: true }).fill("طاولة 31");
  await dlg.locator("button.btn.primary").click();
  await dialogsGone(page);
  await hallCard(page, H).locator(".sx-tables > .btn.small").click();
  const addH = hallCard(page, H).locator("form.sx-zonerow.new");
  await addH.getByLabel("عدد الطاولات").fill("1");
  await addH.locator("button.btn.primary").click();
  const added = await toastWith(page, "أضيفت");
  await tile(page, H, 32).waitFor();
  check(
    added.includes("طاولة واحدة") &&
      plain(await tile(page, H, 32).innerText()).includes("طاولة 32") &&
      (await tile(page, H, 31).count()) === 0,
    "with «طاولة 31» taken by table 5, adding one table makes «طاولة 32»",
    added,
  );
  await shot(page, "57-add-passes-taken-name-laptop.png", true);
  await tile(page, H, 6).click();
  dlg = dialogs(page).first();
  await dlg.getByLabel("الاسم", { exact: true }).fill("طاوله 31");
  await dlg.locator("button.btn.primary").click();
  const clash = plain(await dlg.locator(".notice.warn").innerText());
  check(
    clash.includes("«طاولة 31» (رقم 5)") && (await dialogs(page).count()) === 1,
    "«طاوله 31» is refused, naming «طاولة 31», number 5; the sheet stays",
    clash,
  );
  await shot(page, "58-name-taken-names-table-laptop.png");
  await cancelSheet(page, dlg);

  await hallCard(page, H).locator(".sx-tables > .btn.small").click();
  await addH.getByLabel("عدد الطاولات").fill("200");
  const room = 200 - (await hallsRead(page)).find((h) => h.id === H).zones.length;
  const roomMsg = await addH
    .locator(".notice.err")
    .innerText()
    .catch(() => "");
  check(
    roomMsg.includes(`العدد من 1 إلى ${room}`) && (await addH.locator("button.btn.primary").isDisabled()),
    `200 more tables in a hall of ${200 - room} says 1 to ${room}, Add waits`,
    roomMsg,
  );
  await shot(page, "59-add-tables-room-laptop.png");
  await addH.locator("button.btn:not(.primary)").click();

  await tile(page, H, 14).click();
  dlg = dialogs(page).first();
  await dlg.getByLabel("الاسم", { exact: true }).fill(SPACELESS_TABLE_AR);
  await dlg.getByLabel("الاسم بالإنجليزية").fill(SPACELESS_TABLE_EN);
  await dlg.locator("button.btn.primary").click();
  await dialogsGone(page);
  await placeAt(page, (await zoneOf(page, H, 14)).id, [S[18]]);
  await noOverflow(page, "laptop halls with a 60-letter table name");

  await page.goto(`${BASE}/e/${E1}/seating`);
  const hintT = await dragHint(page, HALL, S[19]);
  check(
    hintT.includes("إلى طاولة") && hintT.includes("اضغط على الطاولة") && !hintT.includes("منطقة"),
    "on the tables hall the drag hint says «طاولة»",
    hintT,
  );
  await shot(page, "60-board-drag-hint-tables-laptop.png");
  await uncheckGuest(page, S[19]);
  const hintG = await dragHint(page, "الحديقة", S[19]);
  check(
    hintG.includes("إلى مجموعة") && hintG.includes("اضغط على المجموعة"),
    "on the garden, a hall of groups, the drag hint says «مجموعة»",
    hintG,
  );
  await uncheckGuest(page, S[19]);
  await pickHall(page, HALL);
  await page.locator(`.sx-zone[data-table="3"] .sx-name`, { hasText: seed.guests.party4.name }).click();
  dlg = dialogs(page).first();
  await dlg.locator(".sx-movegroup").first().waitFor();
  const longBtn = dlg.locator(".sx-movegrid .btn", { hasText: LONG_TABLE_NAME.slice(0, 20) });
  await fitsSideways(page, "the move list holds the 80-character table without scrolling sideways (laptop)", (await longBtn.count()) === 1);
  await longBtn.scrollIntoViewIfNeeded();
  await shot(page, "61-move-list-long-name-laptop.png");
  await page.keyboard.press("Escape");

  await doorFor(page, "door/print", H);
  await subSays(page, "حسب الطاولة");
  check(true, "the door print of the tables hall says «مرتبة حسب الطاولة»");
  await shot(page, "62-door-print-by-table-laptop.png");
  await page.locator(".sx-pickers select").first().selectOption(G);
  check(await settles(subSays(page, "حسب المجموعة", 8000)), "the garden's door print says «مرتبة حسب المجموعة»");

  await openCards(page);
  await cardPicture(page, S[18].id, "63-card-token-ar.jpg", "the Arabic card of a guest at the 60-letter table is drawn");

  const t12 = await zoneOf(page, H, 12);
  const t13 = await zoneOf(page, H, 13);
  const t15 = await zoneOf(page, H, 15);
  await placeAt(page, t12.id, S.slice(4, 4 + t12.seats));
  await placeAt(page, t13.id, [S[14]]);
  await hallsPage(page, H);
  await openHall(page, H);
  await deleteTile(page, H, 1);
  const del = page.getByRole("dialog", { name: "احذف الطاولة" });
  await del.locator(`[data-move="${t13.id}"] small`).waitFor();
  const b12 = plain(await del.locator(`[data-move="${t12.id}"]`).innerText());
  const b13 = plain(await del.locator(`[data-move="${t13.id}"]`).innerText());
  const halls3 = (await del.locator(".sx-movepick select option").allInnerTexts()).map(plain);
  const labels = (await del.locator(".sx-movegroup h4").allInnerTexts()).map(plain);
  check(
    b12.includes("ممتلئة، يحتاجون 1") && b13.includes(`${t13.seats - 1} مقاعد شاغرة`),
    "each place says its free seats: table 12 full, table 13 with room",
    `${b12} | ${b13}`,
  );
  check(
    halls3.length === 3 && labels.includes("كبار الشخصيات") && labels.includes("بلا تسمية"),
    "the places are listed under their label, one hall at a time with a picker naming the three halls",
    `${halls3.join(" | ")} || ${labels.join(" | ")}`,
  );
  await fitsSideways(page, "the delete sheet's list holds the 80-character table without scrolling sideways");
  await shot(page, "64-delete-move-free-seats-laptop.png");
  await del.locator(`[data-move="${t12.id}"]`).click();
  check((await del.locator(`[data-move="${t12.id}"]`).getAttribute("aria-pressed")) === "true", "the chosen place shows as pressed");
  await del.locator("button.btn.primary").click();
  const overNote = plain(await del.locator(".notice.warn[role=alert]", { hasText: "المقاعد لا تكفي" }).innerText());
  check(
    overNote.includes("لا مقاعد شاغرة ويحتاجون 1") && (await del.getByRole("button", { name: "انقلهم مع ذلك" }).count()) === 1,
    "a full table asks before going over, with Move anyway and Choose another",
    overNote,
  );
  await shot(page, "65-delete-move-over-laptop.png");
  await del.getByRole("button", { name: "اختر طاولة أخرى" }).click();
  await del.locator(`[data-move="${t15.id}"]`).click();
  await teammate(page, H, 15, "delete");
  await del.locator("button.btn.primary").click();
  const gone = await del
    .locator(".notice.warn[role=alert]", { hasText: "حذف زميل المكان" })
    .innerText()
    .catch(() => "");
  await del.locator(`[data-move="${t15.id}"]`).waitFor({ state: "detached" });
  check(
    gone !== "" && (await zoneOf(page, H, 1)) !== undefined,
    "a place a teammate deleted meanwhile is refused with a word, the list reads again, nothing moved",
    gone,
  );
  await shot(page, "66-delete-move-target-gone-laptop.png");
  await del.locator(`[data-move="${t13.id}"]`).click();
  await del.locator("button.btn.primary").click();
  await dialogsGone(page);
  const movedMsg = await toastWith(page, "وحذفت الطاولة");
  const vipAt = await boardPlace(page, seed.guests.vip.id);
  check(
    movedMsg !== "" && vipAt?.zoneId === t13.id && JSON.stringify(vipAt.seatNos) === '["2"]' && !(await zoneOf(page, H, 1)),
    "moved to table 13 on its lowest free seat (2) and table 1 deleted",
    JSON.stringify(vipAt && { z: vipAt.zoneId === t13.id, s: vipAt.seatNos }),
  );

  const { E2 } = seed.events;
  const { S1, S2 } = seed.forum;
  const secondSessionRead = await hold(page, new RegExp(`/api/events/${E2}/seating\\?sessionId=${S2}`));
  await page.goto(`${BASE}/e/${E2}/cards`);
  await page.locator(".sx-note[role=status]", { hasText: "تقرأ أماكن الضيوف" }).waitFor();
  check(
    await page.locator(".sx-shareline .btn").isDisabled(),
    "with every session, the cards wait while the second session's board is read",
  );
  await shot(page, "67-cards-all-sessions-waiting-laptop.png");
  await page.locator(`label.chip select:has(option[value="${S1}"])`).selectOption(S1);
  const ready = await appears(page.locator(".sx-shareline .btn:not([disabled])"), 8000);
  check(
    ready && !(await page.locator(".btn.primary", { hasText: "جهّز ملف PDF" }).isDisabled()) && secondSessionRead.count() > 0,
    "the first session chosen, Make and Share are ready while the second session's board is still held",
    `held ${secondSessionRead.count()}`,
  );
  await shot(page, "68-cards-one-session-ready-laptop.png");
  await cardPicture(page, seed.forum.guest.id, "69-card-first-session.jpg", "the first session's guest's card is drawn");
  await secondSessionRead.release();
  await ctx.close();
}

async function hallWordsEnglish(browser) {
  const { ctx, page, H } = await start(browser, "en", "laptop");
  const G = seed.garden.id;
  const S = seed.guests.singles;
  await openHall(page, G, 1);
  const words = await wordsOf(hallCard(page, G), GARDEN_WORD_PARTS.slice(0, 3));
  check(
    words[0].includes("4 groups") && words[1].includes("Groups") && words[2].includes("Add groups") && !/table/i.test(words.join(" ")),
    "in English the garden says groups",
    words.join(" | "),
  );
  const sheet = await addTablesHall(page, { lang: "en" });
  await sheet.getByLabel("Number of tables").fill("201");
  const over200 = await sheet
    .locator(".notice.err[role=alert]")
    .innerText()
    .catch(() => "");
  check(
    over200.includes("From 1 to 200") && (await sheet.locator("button.btn.primary").isDisabled()),
    "in English, 201 tables says From 1 to 200 and Add waits",
    over200,
  );
  await shot(page, "70-add-hall-201-en-laptop.png");
  await sheet.locator("button.btn:not(.primary)").last().click();

  const noTables = await emptyHall(page, {
    name: "قاعة فارغة للفحص",
    nameEn: "Empty check hall",
    tables: { count: 1, seats: 4, word: "طاولة", firstNo: 1, numbered: true },
  });
  await showBoard(page, "Empty check hall");
  const empty = await page.locator("p.empty").innerText();
  check(empty.includes("This hall has no tables yet"), "in English an empty tables hall says it has no tables yet", empty);
  const hint = await dragHint(page, /Grand|القاعة الكبرى/, S[19]);
  check(hint.includes("onto a table") && hint.includes("click the table") && !/zone/.test(hint), "the English drag hint says table", hint);
  await shot(page, "71-board-drag-hint-en-laptop.png");
  await uncheckGuest(page, S[19]);
  const gone = (await hallsRead(page)).find((h) => h.id === noTables.id);
  await api(page, "DELETE", `/api/events/${E1}/halls/${gone.id}`, { version: gone.version });
  await doorFor(page, "door/print", H);
  check(await settles(subSays(page, "by table then name", 8000)), "the English door print says «by table then name»");

  await openCards(page);
  await cardPicture(page, S[18].id, "72-card-token-en.jpg", "the English card of a guest at the 60-letter table is drawn");
  await ctx.close();
}

async function hallWordsPhone(browser) {
  const { ctx, page, H } = await start(browser, "ar", "phone");
  const G = seed.garden.id;
  const S = seed.guests.singles;

  const sheet = await addTablesHall(page);
  const count = sheet.getByLabel("عدد الطاولات");
  const attrs = await count.evaluate((x) => ({ type: x.type, mode: x.inputMode, pattern: x.pattern, dir: x.dir }));
  check(
    attrs.type === "text" && attrs.mode === "numeric" && attrs.pattern === "[0-9]*" && attrs.dir === "ltr",
    "the count field is a text field with the number keypad, left to right",
    JSON.stringify(attrs),
  );
  await count.fill("٢٠١");
  check((await count.inputValue()) === "201", "«٢٠١» typed reads 201", await count.inputValue());
  check(
    (await sheet.locator(".notice.err[role=alert]").innerText()).includes("العدد من 1 إلى 200") &&
      (await sheet.locator("button.btn.primary").isDisabled()),
    "on a phone, 201 tables says 1 to 200 and Add waits",
  );
  await sheet.locator(".notice.err[role=alert]").scrollIntoViewIfNeeded();
  await shot(page, "73-add-hall-digits-201-phone.png");
  await count.fill("12");
  await sheet.locator(".sx-tpreview").scrollIntoViewIfNeeded();
  await shot(page, "74-add-hall-latin-digits-phone.png");
  await sheet.locator("button.btn:not(.primary)").last().click();
  await sheet.waitFor({ state: "detached" });
  await openHall(page, H);
  await tile(page, H, 7).click();
  let dlg = dialogs(page).first();
  const seats = dlg.getByLabel("المقاعد", { exact: true });
  await seats.fill("٨");
  check(
    (await seats.inputValue()) === "8" && (await seats.getAttribute("inputmode")) === "numeric",
    "a table's seats field turns «٨» into 8",
    await seats.inputValue(),
  );
  await cancelSheet(page, dlg);

  dlg = await deleteTile(page, H, 3);
  const del = page.getByRole("dialog", { name: "احذف الطاولة" });
  await del.locator(".sx-movegrid small").first().waitFor();
  await fitsSideways(page, "on a phone the delete sheet's list, free seats and the 80-character table fit without scrolling sideways");
  await del.locator(".sx-movepick select").selectOption(G);
  const g2 = plain(await del.locator(`[data-move="${(await zoneOf(page, G, 2)).id}"]`).innerText());
  check(g2.includes("مقعدان شاغران"), "two free seats read «مقعدان شاغران», the adjective agreeing with the count", g2);
  const minH = Math.min(...(await moveButtonHeights(del)));
  check(minH >= 44, "every place button in the delete sheet is at least 44px tall on a phone", minH);
  await del.locator(".sx-movepick select").selectOption(H);
  await del.locator(".sx-movegrid .btn", { hasText: LONG_TABLE_NAME.slice(0, 20) }).scrollIntoViewIfNeeded();
  await shot(page, "75-delete-move-list-phone.png");
  await del.getByRole("button", { name: "إلغاء" }).click();
  await del.waitFor({ state: "detached" });
  await cancelSheet(page, dlg);

  await page.goto(`${BASE}/e/${E1}/seating`);
  const nav = page.locator(`.sx-actions a[href$="/halls"]`);
  const door = page.locator(`.sx-actions a[href$="/door/print"]`);
  await nav.waitFor();
  const [nb, db] = [await boxOf(nav), await boxOf(door)];
  const navText = plain(await nav.innerText()).trim();
  check(
    navText === "القاعات والطاولات" && nb.height <= 48 && Math.abs(nb.y - db.y) < 4,
    "on a phone «القاعات والطاولات» is one line, on the door print's row",
    JSON.stringify({ navText, nb, db }),
  );
  await shot(page, "76-board-nav-phone.png");

  await pickHall(page, HALL);
  await page.locator(`.sx-zone[data-table="3"]`).waitFor();
  await pickOnPhone(page, S[19].name);
  const tap = plain(await page.locator(".sx-placebar").innerText());
  check(tap.includes("اضغط على طاولة") && !tap.includes("منطقة"), "on a phone the tap hint says «اضغط على طاولة»", tap);
  await shot(page, "77-board-tap-hint-phone.png");

  await showBoard(page, HALL);
  await page.locator(`.sx-zone[data-table="3"] .sx-name`, { hasText: seed.guests.party4.name }).click();
  dlg = dialogs(page).first();
  await dlg.locator(".sx-movegroup").first().waitFor();
  const longBtn = dlg.locator(".sx-movegrid .btn", { hasText: LONG_TABLE_NAME.slice(0, 20) });
  await fitsSideways(
    page,
    "on a phone the move list holds the 80-character table without scrolling sideways",
    (await longBtn.count()) === 1,
  );
  await longBtn.scrollIntoViewIfNeeded();
  await shot(page, "78-move-list-long-name-phone.png");
  await page.keyboard.press("Escape");
  await noOverflow(page, "phone board, 80-character table");
  await ctx.close();
}

const LONG_NAMES_HALL = "قاعة الأسماء الطويلة";
const CIRCLES_HALL = "قاعة الحلقات";
const SPACELESS_GUEST_NAME = "عبدالرحمنبنعبدالكريمبنمحمدبنعبداللهبنسليمانبنإبراهيمالتجريبيمنأسرةالفحص";
const SPACELESS_LABEL = "كبارالضيوفالقادمينمنخارجالمدينةلحضورحفلالعشاءالسنويمعأهلهم";
const LONG_NAME_FIRSTS = "أحمد بندر ثامر جاسم حسن خليل دخيل رائد زكي سلطان شاكر صالح ضياء طارق ظافر عادل غازي فيصل قاسم".split(" ");
const specialHalls = {};
async function addGuest(page, name, seats = 1, eventId = E1) {
  const r = await must(
    api(page, "POST", `/api/events/${eventId}/guests`, { name, seats, status: "confirmed" }),
    `adding ${name.slice(0, 20)}`,
    201,
  );
  return r.data.guest;
}
const namesOutside = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".sx-zone")].flatMap((z) => {
      const b = z.getBoundingClientRect();
      return [...z.querySelectorAll(".sx-name")]
        .filter((n) => {
          const r = n.getBoundingClientRect();
          return r.width > 0 && (r.left < b.left - 1 || r.right > b.right + 1);
        })
        .map((n) => (n.textContent ?? "").slice(0, 24));
    }),
  );
async function inUse(page, hallId, no, title) {
  await openHall(page, hallId);
  const own = await deleteTile(page, hallId, no);
  const del = page.getByRole("dialog", { name: title });
  await del.locator("p.sub").waitFor();
  return { own, del, text: plain(await del.locator("p.sub").innerText()) };
}
async function closeInUse(page, x) {
  await page.keyboard.press("Escape");
  await x.del.waitFor({ state: "detached" });
  await cancelSheet(page, x.own);
}
async function fullHallNotice(page) {
  await openHall(page, specialHalls.full, 200);
  await hallCard(page, specialHalls.full).locator(".sx-tables > .btn.small").click();
  const form = hallCard(page, specialHalls.full).locator("form.sx-zonerow.new");
  return { form, text: plain(await form.locator(".notice.err").innerText()) };
}

async function makeSpecialHalls(page) {
  specialHalls.H = (await hallsRead(page)).find((h) => h.name === HALL).id;
  specialHalls.spread = await addGuest(page, "الضيفان المتباعدان", 2);
  await placeAt(page, (await zoneOf(page, specialHalls.H, 20)).id, [specialHalls.spread], { seatNos: ["1", "3"] });
  await teammate(page, specialHalls.H, 21, { label: SPACELESS_LABEL });
  specialHalls.longs = [await addGuest(page, SPACELESS_GUEST_NAME)];
  for (const first of LONG_NAME_FIRSTS)
    specialHalls.longs.push(
      await addGuest(page, `${first} بن عبدالكريم بن محمد بن عبدالله بن سليمان بن إبراهيم بن ناصر آل التجريبي من أسرة الفحص الطويلة`),
    );
  const lh = await makeHall(page, { name: LONG_NAMES_HALL, nameEn: "Long names hall", seats: 40 });
  const lz = await must(api(page, "POST", `/api/events/${E1}/halls/${lh.id}/zones`, { name: "عامة", seats: 40 }), "long names zone", 201);
  await placeAt(page, lz.data.zone.id, specialHalls.longs);
  specialHalls.longsHall = lh.id;
  specialHalls.full = (
    await makeHall(page, {
      name: "قاعة المجموعات الممتلئة",
      nameEn: "Full groups hall",
      tables: { count: 200, seats: 1, word: "مجموعة", firstNo: 1, numbered: false },
    })
  ).id;
  const ch = await makeHall(page, {
    name: CIRCLES_HALL,
    nameEn: "Circles hall",
    tables: { count: 3, seats: 2, word: "حلقة", wordEn: "Circle", firstNo: 1, numbered: false },
  });
  specialHalls.circles = ch.id;
  specialHalls.c2 = ch.zones[1].id;
  specialHalls.circleGuests = [];
  for (const name of ["سامي الحلقي", "نوال الحلقية", "كريم الحلقي", "وداد الحلقية"])
    specialHalls.circleGuests.push(await addGuest(page, name));
  await placeAt(page, ch.zones[0].id, specialHalls.circleGuests.slice(0, 2));
  await placeAt(page, ch.zones[1].id, specialHalls.circleGuests.slice(2));
  specialHalls.ce = await addGuest(page, "هاني الحلقي");
  const noTables = { seats: 4, count: 1, firstNo: 1, numbered: true };
  specialHalls.bare = (
    await emptyHall(page, { name: "قاعة بلا طاولات", nameEn: "Hall with no tables", tables: { ...noTables, word: "طاولة" } })
  ).id;
  specialHalls.bareC = (
    await emptyHall(page, {
      name: "قاعة حلقات فارغة",
      nameEn: "Hall of no circles",
      tables: { ...noTables, word: "حلقة", wordEn: "Circle" },
    })
  ).id;
}

async function circlesAndLongNamesLaptop(browser) {
  const { ctx, page } = await open(browser, "ar", "laptop");
  await makeSpecialHalls(page);
  const { H } = specialHalls;
  const G = seed.garden.id;
  await hallsPage(page, H);

  const bareLine = plain(await hallCard(page, specialHalls.bare).locator(".sx-hallhead small").innerText());
  const bareCLine = plain(await hallCard(page, specialHalls.bareC).locator(".sx-hallhead small").innerText());
  await openHall(page, specialHalls.bare);
  const bareTitle = plain(await hallCard(page, specialHalls.bare).locator(".sx-tables h3.section-title small").innerText());
  check(
    bareLine.startsWith("بلا طاولات") && bareTitle === "بلا طاولات" && bareCLine.startsWith("بلا حلقة"),
    "a tables hall with no tables reads «بلا طاولات», a hall of circles «بلا حلقة»",
    `${bareLine} | ${bareTitle} | ${bareCLine}`,
  );
  await hallCard(page, specialHalls.bare).scrollIntoViewIfNeeded();
  await shot(page, "80-no-tables-line-laptop.png");

  await openHall(page, G, 2);
  const gHint = plain(await hallCard(page, G).locator("details.sx-trange label.field small", { hasText: "كبار الشخصيات" }).textContent());
  await tile(page, G, 2).click();
  let dlg = dialogs(page).first();
  const gSheetHint = plain(await dlg.locator("label.field small", { hasText: "كبار الشخصيات" }).innerText());
  await cancelSheet(page, dlg);
  check(
    gHint.includes("تظهر فوق المجموعات") && gSheetHint.includes("تظهر فوق المجموعات") && !/طاول/.test(gHint + gSheetHint),
    "a hall of groups says the label «تظهر فوق المجموعات», in a run and in a group's sheet",
    `${gHint} | ${gSheetHint}`,
  );
  const full = await fullHallNotice(page);
  check(
    full.text === "بلغت القاعة أكثر عدد من المجموعات (200)." && (await full.form.locator("button.btn.primary").isDisabled()),
    "a hall of 200 groups says it holds the most groups it can, and Add waits",
    full.text,
  );
  await full.form.scrollIntoViewIfNeeded();
  await shot(page, "81-full-groups-hall-laptop.png");
  await full.form.locator("button.btn:not(.primary)").click();
  const sheet = await addTablesHall(page, { name: "قاعة مجموعات الفحص" });
  await sheet.getByLabel("الكلمة قبل الرقم").fill("مجموعة");
  await sheet.getByLabel("عدد المجموعات").fill("2");
  await sheet.getByLabel("الترقيم يبدأ من").fill("9999");
  await sheet.locator("button.btn.primary").click();
  const firstMsg = plain(await sheet.locator(".notice.err[role=alert]").innerText());
  check(
    firstMsg.includes("يتكرر مع مجموعة موجودة") && !/طاول/.test(firstMsg),
    "a first number that cannot be, in a hall of groups, names a group",
    firstMsg,
  );
  await shot(page, "82-first-number-groups-laptop.png");
  await sheet.locator("button.btn:not(.primary)").last().click();
  await sheet.waitFor({ state: "detached" });

  const t20 = await inUse(page, H, 20, "احذف الطاولة");
  check(
    t20.text.includes("انقله إلى طاولة أخرى") && !t20.text.includes("منطقة"),
    "deleting a table in use (one guest) says «انقله إلى طاولة أخرى», no zone",
    t20.text,
  );
  await shot(page, "83-table-in-use-laptop.png");
  await closeInUse(page, t20);
  const g1 = await inUse(page, G, 1, "احذف المجموعة");
  check(
    g1.text.includes("انقله إلى مجموعة أخرى") && !/منطقة|طاول/.test(g1.text),
    "deleting a group in use (one party) says «انقله إلى مجموعة أخرى»",
    g1.text,
  );
  await closeInUse(page, g1);
  const c1 = await inUse(page, specialHalls.circles, 1, "احذف حلقة");
  check(
    c1.text.includes("اختر مكانا آخر تنقلهما إليه") && !c1.text.includes("منطقة"),
    "deleting a circle in use (two guests) says «اختر مكانا آخر تنقلهما إليه»",
    c1.text,
  );

  const takeOff = await c1.del.locator(".row-actions button.btn.danger").allInnerTexts();
  check(
    takeOff.map(plain).includes("احذف وأزل ضيفين من اللوحة"),
    "deleting a circle with two guests offers «احذف وأزل ضيفين من اللوحة»",
    takeOff.join(" | "),
  );
  await shot(page, "84-circle-in-use-laptop.png");

  const fullCircle = plain(await c1.del.locator(`[data-move="${specialHalls.c2}"] small`).innerText());
  check(fullCircle === "لا مقاعد شاغرة، يحتاجون 2", "a full circle in the move list reads «لا مقاعد شاغرة، يحتاجون 2»", fullCircle);
  await c1.del.locator(`[data-move="${specialHalls.c2}"]`).click();
  await c1.del.locator("button.btn.primary").click();
  const overC = plain(await c1.del.locator(".notice.warn[role=alert]", { hasText: "المقاعد لا تكفي" }).innerText());
  check(
    overC.includes("صار المكان فوق سعته") &&
      !overC.includes("صارت") &&
      (await c1.del.getByRole("button", { name: "اختر مكانا آخر" }).count()) === 1,
    "moving onto a full circle asks «صار المكان فوق سعته», with «اختر مكانا آخر»",
    overC,
  );
  await shot(page, "85-circle-move-over-laptop.png");
  await c1.del.getByRole("button", { name: "انقلهم مع ذلك" }).click();
  await dialogsGone(page);
  const movedC = await toastWith(page, "نقل ضيفان");
  const atC2 = await boardPlace(page, specialHalls.circleGuests[0].id);
  check(
    movedC.includes("نقل ضيفان وتم الحذف") && atC2?.zoneId === specialHalls.c2 && !(await zoneOf(page, specialHalls.circles, 1)),
    "«انقلهم مع ذلك» moves both guests onto the full circle and circle 1 goes («نقل ضيفان وتم الحذف»)",
    movedC,
  );

  const cc = hallCard(page, specialHalls.circles);
  await page.waitForTimeout(4000);
  await cc.locator("details.sx-trange summary").click();
  const cr = cc.locator("details.sx-trange");
  await cr.getByLabel("من حلقة").fill("2");
  await cr.getByLabel("إلى حلقة").fill("3");
  await cr.getByLabel("مقاعد كل حلقة", { exact: true }).fill("5");
  await cr.locator("button.btn.primary").click();
  const appliedC = await toastWith(page, "تم التعديل");
  check(appliedC.includes("تم التعديل: حلقة × 2"), "a run on two circles says «تم التعديل: حلقة × 2»", appliedC);
  await page.waitForTimeout(4000);
  await cr.getByLabel("مقاعد كل حلقة", { exact: true }).fill("6");
  await teammate(page, specialHalls.circles, 3, { label: "قرب النافذة" });
  await cr.locator("button.btn.primary").click();
  const staleC = await toastWith(page, "فلم يطبق التغيير هناك");
  check(
    staleC.includes("تم التعديل: حلقة × 1") && staleC.includes("«حلقة 3»") && !/بقيت/.test(staleC),
    "a run with circle 3 changed meanwhile names it in neutral words",
    staleC,
  );
  await shot(page, "86-circle-run-stale-laptop.png");
  await page.waitForTimeout(4000);
  await cc.locator(".sx-tables > .btn.small").click();
  const addC = cc.locator("form.sx-zonerow.new");
  await addC.getByLabel("عدد حلقة").fill("1");
  await addC.locator("button.btn.primary").click();
  const addedC = await toastWith(page, "تمت الإضافة");
  await tile(page, specialHalls.circles, 4).waitFor();
  check(addedC.includes("تمت الإضافة: حلقة × 1"), "adding a circle says «تمت الإضافة: حلقة × 1»", addedC);
  await page.waitForTimeout(4000);
  await tile(page, specialHalls.circles, 4).click();
  dlg = dialogs(page).first();
  const cHint = plain(await dlg.locator("label.field small", { hasText: "كبار الشخصيات" }).innerText());
  check(cHint.includes("تظهر هنا") && !/الطاولات|حلقات/.test(cHint), "a circle's label hint says «تظهر هنا»", cHint);
  await dlg.locator("button.link.danger").click();
  await confirmDelete(page);
  await dialogsGone(page);
  const deletedC = await toastWith(page, "تم الحذف");
  check(
    deletedC.includes("تم الحذف") && !(await zoneOf(page, specialHalls.circles, 4)),
    "deleting an empty circle says «تم الحذف»",
    deletedC,
  );
  await tile(page, specialHalls.circles, 2).click();
  dlg = dialogs(page).first();
  await dlg.getByLabel("المقاعد", { exact: true }).fill("1");
  await dlg.locator("button.btn.primary").click();
  const askC = page.getByRole("dialog", { name: "المقاعد أقل من الضيوف" });
  await askC.waitFor();
  const askText = plain(await askC.innerText());
  check(
    askText.includes("صار المكان فوق سعته") && !askText.includes("صارت"),
    "seats below a circle's guests ask «صار المكان فوق سعته»",
    askText.slice(0, 160),
  );
  await shot(page, "87-circle-seats-below-laptop.png");
  await askC.locator("button.btn:not(.danger)").click();
  await askC.waitFor({ state: "detached" });
  await cancelSheet(page, dlg);

  await showBoard(page, HALL);
  const chip = page.locator(`.sx-zone[data-table="20"] .sx-name`, { hasText: specialHalls.spread.name });
  await chip.waitFor();
  const sn = plain(await chip.locator(".sx-sn").innerText());
  check(sn === "1، 3", "the board shows the guest on seats 1 and 3 as «1، 3», not «1-3»", sn);
  await chip.scrollIntoViewIfNeeded();
  await shot(page, "88-board-seats-1-3-laptop.png");
  await chip.click();
  const sheetText = plain(await dialogs(page).first().innerText());
  check(sheetText.includes("طاولة 20، مقاعد 1، 3"), "the guest's sheet says «طاولة 20، مقاعد 1، 3»", sheetText.slice(0, 160));
  await shot(page, "89-guest-sheet-seats-1-3-laptop.png");
  await page.keyboard.press("Escape");

  await pickHall(page, LONG_NAMES_HALL);
  const wordChip = page.locator(".sx-name", { hasText: SPACELESS_GUEST_NAME.slice(0, 15) });
  await wordChip.waitFor();
  const out1 = await namesOutside(page);
  check(out1.length === 0, "every long guest name stays inside its zone on the board (laptop)", out1.slice(0, 2).join(" | "));
  await noOverflow(page, "laptop board with long guest names");
  await shot(page, "90-board-long-guest-names-laptop.png", true);
  await wordChip.click();
  await dialogs(page).first().waitFor();
  await fitsSideways(page, "the sheet of a guest whose 71-letter name has no space fits without scrolling sideways (laptop)");
  await shot(page, "91-guest-sheet-long-word-laptop.png");
  await page.keyboard.press("Escape");

  await doorFor(page, "door/print", specialHalls.longsHall);
  await bodySays(page, SPACELESS_GUEST_NAME.slice(0, 15));
  const pages = await page.evaluate(() =>
    [...document.querySelectorAll(".sx-a4s article.sx-a4")].map((a) => ({
      over: a.scrollHeight - a.clientHeight,
      names: [...a.querySelectorAll("td.nm")].map((c) => c.textContent ?? ""),
      wide: [...a.querySelectorAll("td.nm")].filter((c) => c.scrollWidth > c.clientWidth + 1).length,
    })),
  );
  const printed = pages.flatMap((p) => p.names);
  const once = specialHalls.longs.filter((g) => printed.filter((n) => n.includes(g.name)).length === 1).length;
  check(
    pages.every((p) => p.over <= 1 && p.wide === 0) &&
      once === specialHalls.longs.length &&
      pages.filter((p) => p.names.some((n) => specialHalls.longs.some((g) => n.includes(g.name)))).length >= 2,
    `the door print of 20 long names spreads them over A4 pages with none cut off, each name once`,
    JSON.stringify(pages.map((p) => [p.names.length, p.over])),
  );
  await shot(page, "92-door-print-long-names-laptop.png", true);

  const doorRead = await hold(page, /\/api\/events\/[^/]+\/door\?/);
  await page.locator(".sx-pickers select").first().selectOption(H);
  const early = await settles(subSays(page, "حسب الطاولة", 8000));
  check(
    early && doorRead.count() > 0,
    "chosen after an open hall, the tables hall's print says «حسب الطاولة» while its list is still on its way",
    `held ${doorRead.count()}`,
  );
  await shot(page, "93-door-print-sub-before-list-laptop.png");
  await doorRead.release();

  const spreadRow = await printRow(page, specialHalls.spread.name);
  const zn = plain(await spreadRow.locator("td.zn").innerText());
  check(zn.includes("طاولة 20") && zn.includes("مقاعد 1، 3"), "the door print gives «طاولة 20» and «مقاعد 1، 3»", zn);
  await spreadRow.scrollIntoViewIfNeeded();
  await shot(page, "94-door-print-seats-1-3-laptop.png");
  await ctx.close();
}

async function circlesAndLongNamesEnglish(browser) {
  const { ctx, page, H } = await start(browser, "en", "laptop");

  const sheet = await addTablesHall(page, { lang: "en" });
  await sheet.getByLabel("Number of tables").fill("30");
  const pv = plain(await sheet.locator(".sx-tpreview").innerText());
  await sheet.getByLabel("Word before the number").fill("مجموعة");
  const pvG = plain(await sheet.locator(".sx-tpreview").innerText());
  const arabic = /[؀-ۿ]/;
  check(
    pv.includes("Table 1 to Table 30") && !arabic.test(pv) && pvG.includes("Group 1 to Group 30") && !arabic.test(pvG),
    "the English preview reads «Table 1 to Table 30», and «Group 1 to Group 30» for «مجموعة»",
    `${pv} | ${pvG}`,
  );
  await shot(page, "95-add-hall-preview-en-laptop.png");
  await sheet.locator("button.btn:not(.primary)").last().click();
  await sheet.waitFor({ state: "detached" });

  const bareEn = plain(await hallCard(page, specialHalls.bare).locator(".sx-hallhead small").innerText());
  check(bareEn.startsWith("No tables"), "in English a tables hall with no tables reads «No tables»", bareEn);
  const full = await fullHallNotice(page);
  check(full.text === "The hall has the most groups it can have (200).", "in English a full hall of groups says so in groups", full.text);
  await full.form.locator("button.btn:not(.primary)").click();

  const t20 = await inUse(page, H, 20, "Delete the table");
  check(
    t20.text.includes("Move the guest to another table,") && !/zone/i.test(t20.text),
    "in English, deleting a table in use (one guest) says «Move the guest to another table», no zone",
    t20.text,
  );
  await closeInUse(page, t20);

  await teammate(page, specialHalls.circles, 2, { seats: 4 });
  await showBoard(page, "Circles hall", 2);
  await pickOnLaptop(page, specialHalls.ce.name);
  await page.locator(`.sx-zone[data-table="2"]`).click();
  const other = page.getByRole("button", { name: "Choose another place" });
  await other.waitFor();
  check(
    (await other.count()) === 1 && (await page.getByRole("button", { name: /Choose another (Circle|zone)/ }).count()) === 0,
    "in English, placing onto a full circle offers «Choose another place»",
  );
  await shot(page, "96-board-over-circle-en-laptop.png");
  await other.click();
  await uncheckGuest(page, specialHalls.ce);

  await doorFor(page, "door/print", H);
  const spreadRow = await printRow(page, specialHalls.spread.name);
  const rowEn = plain(await spreadRow.locator("td.zn").innerText());
  check(
    rowEn.includes("Table 20") && rowEn.includes("seats 1, 3") && !rowEn.includes("1-3"),
    "the English door print gives «Table 20» and «seats 1, 3»",
    rowEn,
  );
  await spreadRow.scrollIntoViewIfNeeded();
  await shot(page, "97-door-print-seats-en-laptop.png");
  await ctx.close();
}

async function circlesAndLongNamesPhone(browser) {
  const { ctx, page, H } = await start(browser, "ar", "phone");

  await openHall(page, H);
  const lbl = hallCard(page, H).locator(".sx-tglabel", { hasText: SPACELESS_LABEL.slice(0, 12) });
  await lbl.waitFor();
  await lbl.scrollIntoViewIfNeeded();
  await noOverflow(page, "phone halls with a 58-letter label");
  await shot(page, "98-long-label-halls-phone.png");
  const bareP = plain(await hallCard(page, specialHalls.bare).locator(".sx-hallhead small").innerText());
  check(bareP.startsWith("بلا طاولات"), "on a phone the hall with no tables reads «بلا طاولات»", bareP);

  await showBoard(page, HALL);
  const lb = page.locator(".sx-tglabel", { hasText: SPACELESS_LABEL.slice(0, 12) });
  await lb.waitFor();
  await lb.scrollIntoViewIfNeeded();
  await noOverflow(page, "phone board with a 58-letter label");
  const chip = page.locator(`.sx-zone[data-table="20"] .sx-name`, { hasText: specialHalls.spread.name });
  check(plain(await chip.locator(".sx-sn").innerText()) === "1، 3", "on a phone the board reads «1، 3»");
  await chip.scrollIntoViewIfNeeded();
  await shot(page, "99-board-seats-1-3-phone.png");
  await pickHall(page, LONG_NAMES_HALL);
  const wordChip = page.locator(".sx-name", { hasText: SPACELESS_GUEST_NAME.slice(0, 15) });
  await wordChip.waitFor();
  const out2 = await namesOutside(page);
  check(out2.length === 0, "on a phone every long guest name stays inside its zone", out2.slice(0, 2).join(" | "));
  await noOverflow(page, "phone board with long guest names");
  await wordChip.scrollIntoViewIfNeeded();
  await shot(page, "100-board-long-guest-names-phone.png");
  await wordChip.click();
  await dialogs(page).first().waitFor();
  await fitsSideways(page, "on a phone the sheet of the guest with a 71-letter name fits without scrolling sideways");
  await shot(page, "101-guest-sheet-long-word-phone.png");
  await page.keyboard.press("Escape");

  await doorFor(page, "door", { label: HALL });
  const row = page.locator(".sx-doorrow", { hasText: specialHalls.spread.name });
  await row.waitFor();
  const r = plain(await row.innerText());
  check(r.includes("طاولة 20، مقاعد 1، 3"), "the phone door list says «طاولة 20، مقاعد 1، 3»", r);
  await row.scrollIntoViewIfNeeded();
  await shot(page, "102-door-seats-1-3-phone.png");
  await page.locator(".sx-pickers select").first().selectOption({ label: LONG_NAMES_HALL });
  await page.locator(".sx-doorrow", { hasText: SPACELESS_GUEST_NAME.slice(0, 15) }).waitFor();
  await noOverflow(page, "phone door list with long guest names");
  await shot(page, "103-door-long-names-phone.png");
  await ctx.close();
}

const nextFrame = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

async function printAndLosingMove(browser, lang, kind, raceIndex) {
  const { ctx, page } = await open(browser, lang, kind);
  const { eventId, printHall, printParties, continued, longWord, longTable, races } = seed.proof;
  const tag = `${kind}-${lang}`;
  await page.goto(`${BASE}/e/${eventId}/door/print`);
  await page.locator(".sx-pickers select").first().selectOption(printHall);
  await page.locator(".sx-a4s td.nm").first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await shot(page, `print-stress-${tag}.png`);
  await page.waitForFunction(() => document.documentElement.scrollHeight > 9000 + innerHeight);
  await page.evaluate(() => window.scrollTo(0, 9000));
  await page.waitForFunction(() => Math.abs(scrollY - 9000) <= 1);
  const doorRoute = `/api/events/${eventId}/door`;
  const poll = () =>
    page.waitForResponse((r) => new URL(r.url()).pathname === doorRoute && new URL(r.url()).searchParams.has("since") && r.ok());
  const [firstRefresh, arrival] = await Promise.all([
    poll(),
    ctx.request.post(`${BASE}/api/events/${eventId}/arrivals`, {
      data: { guestId: printParties[raceIndex].id, seats: 1, version: 0 },
      headers: { origin: BASE },
    }),
  ]);
  const refreshes = [firstRefresh, await poll(), await poll()];
  const arrivalRead = (await Promise.all(refreshes.map((r) => r.json()))).some((r) =>
    r.arrivals.some((a) => a.guestId === printParties[raceIndex].id),
  );
  await nextFrame(page);
  const y = await page.evaluate(() => scrollY);
  check(
    arrival.ok() && arrivalRead && Math.abs(y - 9000) <= 1,
    `${tag} print stays at y=9000 through three door polls including an arrival`,
    `y=${y}, arrival ${arrival.status()}, seen ${arrivalRead}`,
  );
  await shot(page, `print-scroll-${tag}.png`);
  await page.emulateMedia({ media: "print" });
  const printed = await page.locator(".sx-a4s article").evaluateAll((pages) =>
    pages.map((article) => {
      const foot = article.querySelector("footer").getBoundingClientRect();
      const box = article.getBoundingClientRect();
      return {
        rows: [...article.querySelectorAll("tbody tr")].map((row) => ({
          name: row.querySelector("td.nm")?.textContent ?? "",
          marked: row.querySelector("td.zn")?.textContent ?? "",
          seats: (row.querySelector("td.zn small")?.textContent ?? "").match(/\d+/g) ?? [],
          tick: Boolean(row.querySelector(".box")),
          other: Array.from(row.cells)
            .filter((cell) => !cell.matches(".zn"))
            .map((cell) => cell.textContent.trim())
            .join(""),
          outside: row.getBoundingClientRect().bottom > Math.min(box.bottom, foot.top) + 1,
          wide: [...row.cells].filter((cell) => cell.scrollWidth > cell.clientWidth + 1).map((cell) => cell.className),
        })),
        footerOutside: foot.bottom > box.bottom + 1,
      };
    }),
  );
  const rows = printed.flatMap((p) => p.rows);
  const below = rows.filter((r) => r.outside).length;
  const wide = rows.filter((r) => r.wide.length);
  const outside = rows.filter((r) => r.outside || r.wide.length).length;
  check(
    outside === 0 && printed.every((p) => !p.footerOutside),
    `${tag} print keeps each long-name and fragmented-seat row inside the page`,
    `${below} below, ${wide.length} wide (${wide[0]?.wide ?? ""}), ${rows.length} rows, ${printed.length} pages`,
  );
  check(
    printParties.every((guest) => {
      const matches = rows.filter((r) => r.name === guest.name);
      return matches.length === 1 && (!guest.seatNos || JSON.stringify(matches[0].seats) === JSON.stringify(guest.seatNos));
    }),
    `${tag} print includes every guest once and all 60 individual seat numbers per delegation`,
  );
  const numbers = new Set(continued.seatNos);
  const [main, ...continuations] = rows.filter((r) => r.seats.some((n) => numbers.has(n)));
  const label = lang === "ar" ? "تابع المقاعد" : "Seats continued";
  check(
    main?.name === continued.name &&
      main.tick &&
      main.other.includes("8990") &&
      continuations.length === 2 &&
      continuations.every((r) => !r.other && !r.tick && r.marked.includes(label)) &&
      JSON.stringify([main, ...continuations].flatMap((r) => r.seats)) === JSON.stringify(continued.seatNos),
    `${tag} a 125-seat party prints every number with one name and one tick box`,
  );
  if (kind === "laptop")
    await page.pdf({ path: path.join(out, `print-stress-${tag}.pdf`), preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: "screen" });

  await page.goto(`${BASE}/e/${eventId}/seating`);
  await page
    .locator(".sx-halls button")
    .filter({ hasText: lang === "ar" ? "قاعة الطباعة" : "Print hall" })
    .click();
  const zone = page.locator(`[data-zone="${longTable.id}"]`);
  await zone.waitFor();
  const chip = zone.locator(".sx-name", { hasText: longWord }).first();
  if (!(await chip.count())) await zone.locator(".link").click();
  await chip.waitFor();
  const outsideBoard = await namesOutside(page);
  const insideChip = await chip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  check(
    insideChip && outsideBoard.length === 0,
    `${tag} a spaceless 80-character guest name stays inside the seating board`,
    outsideBoard.length,
  );
  await shot(page, `board-long-word-${tag}.png`);

  await page.goto(`${BASE}/e/${eventId}/halls`);
  await openHall(page, printHall);
  await tile(page, printHall, 1).click();
  await fitsSideways(page, `${tag} the 80-character table sheet title wraps`);
  await shot(page, `table-long-title-${tag}.png`);
  await dialogs(page).first().locator("button.link.danger").click();
  await fitsSideways(page, `${tag} the 80-character table's delete question wraps`);
  await confirmDelete(page);
  await fitsSideways(page, `${tag} the 80-character table delete subtitle wraps`);
  await shot(page, `table-long-delete-${tag}.png`);

  const hall = races[raceIndex];
  const [source, target, wonTarget] = hall.zones;
  await page.goto(`${BASE}/e/${eventId}/halls`);
  await openHall(page, hall.id);
  await deleteTile(page, hall.id, 1);
  const sheet = dialogs(page).last();
  const choice = `[data-move="${target.id}"]`;
  await sheet.locator(`${choice} small`).waitFor();
  await sheet.locator(choice).click();
  await sheet.locator(`${choice}[aria-pressed="true"]`).waitFor();
  const deleteUrl = `${BASE}/api/events/${eventId}/zones/${source.id}`;
  const winner = await api(page, "DELETE", new URL(deleteUrl).pathname, { version: source.version, moveTo: wonTarget.id });
  const [lost] = await Promise.all([
    page.waitForResponse((r) => r.url() === deleteUrl && r.request().method() === "DELETE"),
    sheet.locator("button.btn.primary").click(),
  ]);
  const message = lang === "en" ? "A teammate moved the guests from this place." : "نقل أحد زملائك الضيوف من هذا المكان.";
  const removed = await settles(tile(page, hall.id, 1).waitFor({ state: "detached", timeout: 8000 }));
  await nextFrame(page);
  const shown = (
    await page
      .locator(".toast")
      .last()
      .innerText({ timeout: 8000 })
      .catch(() => "")
  ).trim();
  check(
    winner.status === 200 && lost.status() === 409 && shown.includes(message) && removed,
    `${tag} the losing move names the teammate and refreshes the hall`,
    `winner ${winner.status}, loser ${lost.status()}, refreshed ${removed}, toast ${shown}`,
  );
  await shot(page, `move-race-${tag}.png`);
  await reseatOnBoard(page, eventId, target, lang, kind);
  await ctx.close();
}

async function reseatOnBoard(page, eventId, table, lang, kind) {
  const placeUrl = `/api/events/${eventId}/seating/place`;
  const index = seed.proof.races.findIndex((hall) => hall.id === table.hallId) + 1;
  const [a, b] = [
    await addGuest(page, `وفد إعادة التسكين الأول ${index}`, 2, eventId),
    await addGuest(page, `وفد إعادة التسكين الثاني ${index}`, 3, eventId),
  ];
  await must(
    api(page, "POST", placeUrl, { zoneId: table.id, items: [a, b].map((g) => ({ guestId: g.id, version: 0 })) }),
    "initial seating",
  );
  const resize = (g, seats, version = g.version) => api(page, "PATCH", `/api/guests/${g.id}`, { version, changes: { seats } });
  await resize(a, 1);
  const growing = (await resize(b, 4)).data.guest;
  const tag = `${kind}-${lang}`;
  const phone = kind === "phone";
  const zone = page.locator(`[data-zone="${table.id}"]`);
  await page.goto(`${BASE}/e/${eventId}/seating`);
  await page
    .locator(".sx-halls button")
    .filter({ hasText: lang === "ar" ? `قاعة سباق ${index}` : `Move race ${index}` })
    .click();
  const pickAndPlace = async (parties) => {
    if (phone) await page.locator(".sx-fabbar button").click();
    const picker = page.locator(".sx-picker");
    await picker.waitFor();
    const unplaced = picker.locator("button.chip[aria-pressed=true]");
    if (await unplaced.count()) await unplaced.click();
    for (const g of parties) {
      await picker.locator(".search input").fill(g.name);
      await picker.locator(".sx-pick", { hasText: g.name }).locator("input").check();
    }
    if (phone) await picker.locator(".sx-pickfoot button").click();
    await zone.locator(".sx-zhead").click();
  };
  const answered = () => page.waitForResponse((r) => r.url() === BASE + placeUrl && r.request().method() === "POST");
  const [reseated] = await Promise.all([answered(), pickAndPlace([b, a])]);
  const group = (await reseated.json()).placed;
  const numbers = (rows, g) => rows?.find((r) => r.guestId === g.id)?.seatNos?.join(",");
  check(
    reseated.ok() && numbers(group, a) === "1" && numbers(group, b) === "2,3,4,5",
    `${tag} selecting the growing party first keeps every number when the parties fit`,
  );

  await resize(b, 6, growing.version);
  await zone.locator(".sx-name", { hasText: b.name }).getByText("×6", { exact: true }).waitFor();
  await pickAndPlace([b]);
  const confirm = page.getByRole("dialog", { name: lang === "ar" ? "فوق السعة" : "Over capacity" });
  await confirm.waitFor();
  const message = await confirm.locator(".sub").innerText();
  await shot(page, `reseat-over-capacity-${tag}.png`);
  const [confirmed] = await Promise.all([answered(), confirm.locator("button.danger").click()]);
  const kept = (await confirmed.json()).placed;
  check(
    message.includes(lang === "ar" ? "بمقعدين" : "2 over") && confirmed.ok() && numbers(kept, b) === "2,3,4,5",
    `${tag} the two-seat overage asks first and confirmation preserves the party's four numbers`,
    message,
  );
}

async function boardAndClosedEvent(browser, lang, kind, index) {
  const sample = seed.boardChecks[index];
  const { ctx, page } = await open(browser, lang, kind);
  const tag = `${kind}-${lang}`;
  const ar = lang === "ar";
  const base = `${BASE}/e/${sample.id}`;
  const zone = (z) => page.locator(`.sx-zone[data-zone="${z.id}"]`);
  const confirm = page.getByRole("dialog", { name: ar ? "فوق السعة" : "Over capacity" });
  const closed = ar ? "الفعالية مغلقة" : "The event is closed";
  const closedNotice = (p) => appears(p.getByRole("status").filter({ hasText: closed }).first(), 8500);
  const doorPoll = (url) => url.pathname === `/api/events/${sample.id}/door` && url.searchParams.has("since");
  const boardPoll = (url) => url.pathname === `/api/events/${sample.id}/seating` && url.searchParams.has("since");
  const fillsGrid = (locator) =>
    locator.evaluate(
      (el) => Math.abs(el.getBoundingClientRect().width - el.closest(".sx-blocks, .sx-tgrid").getBoundingClientRect().width) <= 1,
    );
  const seeSeats = async (name, text) => {
    const card = page.locator(".sx-name", { hasText: name });
    const labels = card.locator(".sx-sn");
    const geometry = await labels.evaluate((seats) => {
      const name = seats.parentElement.querySelector(".sx-name-line > span") ?? seats.parentElement.querySelector("span");
      const zone = seats.closest(".sx-zone");
      const width = document.documentElement.clientWidth;
      const s = seats.getBoundingClientRect();
      const n = name.getBoundingClientRect();
      const z = zone.getBoundingClientRect();
      const size = seats.parentElement.querySelector("em");
      const sizeText = document.createRange();
      if (size) sizeText.selectNodeContents(size);
      return {
        nameWidth: Math.round(n.width),
        nameHeight: Math.round(n.height),
        nextLine: s.top >= n.bottom - 1,
        fits: z.left <= s.left && s.right <= z.right && seats.scrollWidth <= seats.clientWidth + 1,
        sizeLines: new Set(Array.from(sizeText.getClientRects(), (r) => r.top)).size,
        scroll: document.documentElement.scrollWidth,
        width,
      };
    });
    check(plain(await labels.innerText()) === text, `${tag} lists the exact seats for ${name}`);
    check(
      geometry.fits &&
        geometry.nextLine &&
        geometry.nameWidth >= 64 &&
        geometry.nameHeight < 75 &&
        geometry.sizeLines <= 1 &&
        geometry.scroll <= geometry.width + 1,
      `${tag} seats wrap below the readable name inside the table without sideways scroll for ${name}`,
      JSON.stringify(geometry),
    );
  };

  try {
    await page.goto(`${base}/seating`);
    await zone(sample.small).waitFor();
    check(!(await fillsGrid(zone(sample.small))), `${tag} multiple tables share the seating grid`);
    const sep = ar ? "، " : ", ";
    await seeSeats(sample.alternating.name, ["1", "3", "5", "7", "9", "11"].join(sep));
    await shot(page, `board-alternating-${tag}.png`);
    if (ar) {
      check((await zone(sample.small).innerText()).includes("3 مقاعد شاغرة"), `${tag} three free seats agree in Arabic`);
      check((await zone(sample.counts).innerText()).includes("11 مقعدا شاغرا"), `${tag} eleven free seats agree in Arabic`);
    }
    await pickHall(page, "قاعة الوفود");
    await seeSeats(sample.large.name, Array.from({ length: 120 }, (_, i) => String(i * 2 + 1)).join(sep));
    check(await fillsGrid(page.locator(".sx-zone")), `${tag} one table fills the seating grid`);
    await shot(page, `board-120-seats-${tag}.png`);
    if (ar) check((await page.locator(".sx-zone").innerText()).includes("180 مقعدا شاغرا"), `${tag} 180 free seats agree in Arabic`);
    await pickHall(page, "قاعة المقعد الشاغر");
    await seeSeats(sample.mixed.name, ["1-3", "5", "7-9"].join(sep));
    if (ar)
      check((await page.locator(".sx-zone").innerText()).includes("مقعد واحد شاغر بعد اعتذار"), `${tag} one gap seat agrees in Arabic`);
    await pickHall(page, "قاعة الترتيب");

    const askMove = async (source, party, target) => {
      await zone(source).locator(".sx-name", { hasText: party.name }).click();
      await page
        .getByRole("dialog")
        .locator(".sx-movegrid button")
        .filter({ hasText: ar ? `طاولة ${target.tableNo}` : `Table ${target.tableNo}` })
        .click();
      await confirm.waitFor({ timeout: 5000 });
    };
    await askMove(sample.small, sample.moving, sample.full);
    const placeUrl = `${BASE}/api/events/${sample.id}/seating/place`;
    await page.route(placeUrl, (route) => route.fulfill({ status: 409, json: { error: "seat_taken" } }), { times: 1 });
    await confirm.locator("button.danger").click();
    const taken = ar ? "المقاعد المطلوبة غير متاحة" : "The requested seats are unavailable";
    check(Boolean(await toastWith(page, taken)), `${tag} seat_taken has its own message`);
    await askMove(sample.small, sample.moving, sample.full);
    const boardRead = await hold(page, boardPoll);
    try {
      const [moved] = await Promise.all([page.waitForResponse((r) => r.url() === placeUrl), confirm.locator("button.danger").click()]);
      const body = await moved.json();
      check(
        moved.ok() && body.placed?.[0]?.zoneId === sample.full.id && body.placed?.[0]?.seatNos?.length === 0,
        `${tag} confirming the move seats the party on the full table without numbers`,
        body.error,
      );
      if (moved.ok()) {
        await zone(sample.full).locator(".sx-name", { hasText: sample.moving.name }).waitFor();
        const source = await zone(sample.small).locator(".sx-zhead").innerText();
        const target = await zone(sample.full).locator(".sx-zhead").innerText();
        check(
          source.includes(ar ? "5 مقاعد شاغرة" : "5 left"),
          `${tag} move updates the source count before the board read`,
          plain(source),
        );
        check(
          target.includes(ar ? "فوق السعة بمقعدين" : "2 over"),
          `${tag} move updates the destination count before the board read`,
          plain(target),
        );
        await shot(page, `board-move-counts-${tag}.png`);
      }
    } finally {
      await boardRead.release();
    }

    const halls = await ctx.newPage();
    const door = await ctx.newPage();
    await Promise.all([halls.goto(`${base}/halls`), door.goto(`${base}/door`)]);
    await openHall(halls, sample.largeHall, 1);
    check(await fillsGrid(tile(halls, sample.largeHall, 1)), `${tag} one table fills the hall settings grid`);
    await shot(halls, `halls-single-table-${tag}.png`);
    await openHall(halls, sample.smallHall);
    check(!(await fillsGrid(tile(halls, sample.smallHall, 1))), `${tag} multiple tables share the hall settings grid`);
    await deleteTile(halls, sample.smallHall, 1);
    await halls.getByRole("dialog", { name: ar ? "احذف الطاولة" : "Delete the table" }).waitFor();

    const tick = (id) => door.locator(`.sx-doorrow[data-guest="${id}"] .sx-in`);
    const single = door.locator(".sx-doorrow", { hasText: "ضيف بمقعد واحد" }).locator(".sx-in");
    await single.click();
    await single.locator("svg").waitFor();
    await single.click();
    const doorConfirm = door.getByRole("dialog");
    if (ar)
      check(
        (await doorConfirm.locator(".sub").innerText()).trim() === "حضر" && (await doorConfirm.locator(".stepper").count()) === 0,
        `${tag} door: a one-seat guest already in reads «حضر» with only the take back, no count to ask`,
      );
    await door.keyboard.press("Escape");
    await tick(sample.moving.id).click();
    if (ar)
      check((await doorConfirm.locator(".sub").innerText()).includes("مدعو بمقعدين."), `${tag} door uses the attached form for two seats`);

    const staleDoor = kind === "phone" ? await ctx.newPage() : null;
    if (staleDoor) {
      await staleDoor.route(doorPoll, (route) =>
        route.fulfill({
          json: { arrivals: [], eventStatus: "active", serverTime: Date.now(), full: false },
        }),
      );
      await staleDoor.goto(`${base}/door`);
      await staleDoor.locator(`.sx-doorrow[data-guest="${sample.moving.id}"] .sx-in`).click();
    }
    await askMove(sample.full, sample.fullParty, sample.counts);
    const scenario = index % 2 === 0 ? "close" : "archive";
    const writes = [];
    ctx.on("request", (r) => {
      if (r.url().includes(`/api/events/${sample.id}/`) && !r.url().endsWith("/status") && r.method() !== "GET") writes.push(r.method());
    });
    const noticed = [page, halls, door].map(closedNotice);
    const changed = await api(page, "POST", `/api/events/${sample.id}/status`, { action: scenario });
    check(changed.status === 200, `${tag} a teammate can ${scenario} the event while all three confirms are open`);
    const [seatNotice, hallNotice, doorNotice] = await Promise.all(noticed);
    check(seatNotice && (await confirm.count()) === 0, `${tag} seating closes the pending move with the closed sentence`);
    check(
      hallNotice && (await halls.getByRole("dialog").count()) === 0,
      `${tag} halls closes the nested delete and edit sheets with the closed sentence`,
    );
    check(
      doorNotice && (await doorConfirm.count()) === 0 && (await door.locator(".sx-in").count()) === 0,
      `${tag} door closes the arrival sheet with the closed sentence and removes arrival buttons`,
    );
    check(writes.length === 0, `${tag} closed screens issue no further writes`, writes.join(","));
    await shot(page, `closed-seating-${tag}.png`);
    await shot(halls, `closed-halls-${tag}.png`);
    await shot(door, `closed-door-${tag}.png`);

    if (staleDoor) {
      const [refusal] = await Promise.all([
        staleDoor.waitForResponse((r) => r.url() === `${BASE}/api/events/${sample.id}/arrivals` && r.request().method() === "POST"),
        staleDoor.getByRole("dialog").locator("button.primary").click(),
      ]);
      const body = await refusal.json();
      check(
        refusal.status() === 409 &&
          body.error === "event_closed" &&
          Boolean(await toastWith(staleDoor, closed)) &&
          (await staleDoor.getByRole("dialog").count()) === 0,
        `${tag} a missed poll shows the event's closed sentence on the server's refusal`,
      );
    }

    const empty = await ctx.newPage();
    await empty.goto(`${BASE}/e/${seed.emptyClosed}/seating`);
    await empty.locator("main.sx-seat p.empty").waitFor();
    check(
      (await empty.getByRole("link", { name: ar ? "أضف قاعة" : "Add a hall" }).count()) === 0,
      `${tag} the empty archived board offers no Add a hall link`,
    );
  } finally {
    await ctx.close();
  }
}

async function step(name, fn) {
  try {
    await fn();
  } catch (e) {
    check(false, `${name} ran to the end`, e.message.split("\n").slice(0, 2).join(" "));
    if (lastPage) await shot(lastPage, `fail-${name.replace(/\W+/g, "-")}.png`, true);
  }
}

async function hallStrip(browser, lang, kind) {
  const { ctx, page } = await open(browser, lang, kind);
  try {
    for (const { id, halls } of seed.hallStrips) {
      const tag = `${kind}-${lang}-${halls.length}`;
      await page.goto(`${BASE}/e/${id}/seating`);
      const strip = page.getByRole("group", { name: lang === "ar" ? "القاعة" : "Hall", exact: true });
      const buttons = strip.getByRole("button");
      await buttons.last().waitFor();
      await page.evaluate(() => document.fonts.ready);
      const expected = halls.map((hall) => [lang === "ar" ? hall.name : hall.nameEn, `0/${hall.seats}`]);
      const hidden = await buttons.evaluateAll((nodes, labels) => {
        const stripBounds = nodes[0].closest(".sx-where").getBoundingClientRect();
        const fits = ({ left, right, width }) =>
          width > 0 &&
          left >= Math.max(0, stripBounds.left) - 1 &&
          right <= Math.min(document.documentElement.clientWidth, stripBounds.right) + 1;
        return nodes.flatMap((button, i) => {
          const visible =
            labels[i] &&
            fits(button.getBoundingClientRect()) &&
            labels[i].every((label, j) => {
              const text = button.children[j];
              if (text?.textContent !== label) return false;
              const range = document.createRange();
              range.selectNodeContents(text);
              const rects = [...range.getClientRects()];
              return rects.length > 0 && rects.every(fits);
            });
          return visible ? [] : [i + 1];
        });
      }, expected);
      check(
        (await buttons.count()) === halls.length && hidden.length === 0,
        `${tag} every hall button shows its full name and seat count`,
        hidden.length ? `clipped or missing label on button ${hidden.join(", ")}` : "",
      );
      await noOverflow(page, `${tag} hall strip`);
      await shot(page, `hall-strip-${tag}.png`);

      let selected = 0;
      for (const [i, hall] of halls.entries()) {
        const button = buttons.nth(i);
        if (kind === "phone") await button.tap();
        else await button.click();
        if (
          (await button.getAttribute("aria-pressed")) === "true" &&
          (await page.locator(`.sx-zone[data-zone="${hall.zoneId}"]`).isVisible())
        )
          selected++;
      }
      check(selected === halls.length, `${tag} every hall opens its own board`, `${selected}/${halls.length}`);
    }
  } finally {
    await ctx.close();
  }
}

async function zeroCounts(browser, lang, kind) {
  const { ctx, page } = await open(browser, lang, kind);
  const ar = lang === "ar";
  const tag = `${kind}-${lang}`;
  const noHalls = ar ? "لا قاعات بعد" : "No halls yet";
  const noGuests = ar ? "لا ضيوف" : "No guests";
  const noSeats = ar ? "لا مقاعد" : "No seats";
  const event = `${BASE}/e/${seed.emptyTable}`;
  try {
    await page.goto(`${BASE}/e/${seed.emptyClosed}/halls`);
    const subtitle = await page.locator(".sx-halls-page .sub").innerText();
    const subtitleCount = subtitle
      .split(/\n| · /)
      .at(-1)
      .trim();
    check(subtitleCount === noHalls, `${tag} no halls appear as words in the Halls subtitle`, subtitle.replace(/\n/g, " / "));
    await shot(page, `zero-halls-${tag}.png`);

    await page.goto(`${event}/seating`);
    const occupancy = await page.locator(".sx-zone .sx-zhead small").innerText();
    check(occupancy.startsWith(ar ? "لا مقاعد مشغولة" : "No seats taken"), `${tag} the empty table says no seats are taken`, occupancy);
    if (kind === "phone") await page.locator(".sx-fabbar button").click();
    const board = await page.locator(".sx-pickcount span").innerText();
    check(board === `${noGuests} · ${noSeats}`, `${tag} the board picker says no guests and no seats`, board);
    await shot(page, `zero-board-${tag}.png`);

    await page.goto(`${event}/door`);
    await page.locator(".sx-doorbar b").waitFor();
    const door = [
      await page.locator(".sx-doorshow button").first().innerText(),
      await page.locator(".sx-doorbar b").innerText(),
      await page.locator(".sx-doorshow b").count(),
    ];
    check(
      door[0] === noGuests && door[1] === noSeats && door[2] === 0,
      `${tag} the empty door list says no guests and no seats`,
      door.join(" · "),
    );
    await shot(page, `zero-door-${tag}.png`);

    const doorRead = await hold(page, (url) => url.pathname === `/api/events/${seed.emptyTable}/door`);
    try {
      await page.goto(`${event}/door/print`);
      const print = page.locator(".sx-door .sx-actions button");
      const printText = await print.innerText();
      check(
        printText === (ar ? "اطبع" : "Print") && (await print.isDisabled()),
        `${tag} the waiting print button omits the zero page count`,
        printText,
      );
    } finally {
      await doorRead.release();
    }
  } finally {
    await ctx.close();
  }
}

async function boardRetry(browser) {
  const { ctx, page } = await open(browser, "ar", "phone");
  const boardUrl = `${BASE}/api/events/${seed.proof.eventId}/seating`;
  await page.route(boardUrl, (route) => route.fulfill({ status: 200, contentType: "application/json", body: "" }));
  await page.goto(`${BASE}/e/${seed.proof.eventId}/seating`);
  const retry = page.locator(".notice.err button", { hasText: "إعادة المحاولة" });
  const offered = await appears(retry, 8000);
  await page.unroute(boardUrl);
  if (offered) await retry.click();
  const reopened = await appears(page.locator(".sx-zone").first(), 8000);
  check(offered && reopened, "the phone board can retry an empty response and open the seating list");
  await ctx.close();
}

(async () => {
  const chromium = await playwright.chromium.launch();
  const webkit = await playwright.webkit.launch();
  for (const [browser, kind, first] of [
    [chromium, "laptop", 0],
    [webkit, "phone", 2],
  ])
    for (const [i, lang] of ["ar", "en"].entries()) {
      await step(`hall strip ${kind} ${lang}`, () => hallStrip(browser, lang, kind));
      await step(`board and closed event ${kind} ${lang}`, () => boardAndClosedEvent(browser, lang, kind, first + i));
      await step(`zero counts ${kind} ${lang}`, () => zeroCounts(browser, lang, kind));
    }
  for (const [name, walk, browser] of [
    ["laptop path", laptopPath, chromium],
    ["English look", englishLook, chromium],
    ["phone path", phonePath, webkit],
    ["table sheets, limits and stale saves, laptop", tableSheetsLaptop, chromium],
    ["table sheets, limits and stale saves, English", tableSheetsEnglish, chromium],
    ["table sheets, limits and stale saves, phone", tableSheetsPhone, webkit],
    ["words per kind of hall, run limits and the move list, laptop", hallWordsLaptop, chromium],
    ["words per kind of hall, run limits and the move list, English", hallWordsEnglish, chromium],
    ["words per kind of hall, run limits and the move list, phone", hallWordsPhone, webkit],
    ["circles, split seats and long names, laptop", circlesAndLongNamesLaptop, chromium],
    ["circles, split seats and long names, English", circlesAndLongNamesEnglish, chromium],
    ["circles, split seats and long names, phone", circlesAndLongNamesPhone, webkit],
  ])
    await step(name, () => walk(browser));
  for (const [name, browser, lang, kind, race] of [
    ["print and losing move Chromium Arabic", chromium, "ar", "laptop", 0],
    ["print and losing move Chromium English", chromium, "en", "laptop", 1],
    ["print and losing move WebKit Arabic", webkit, "ar", "phone", 2],
    ["print and losing move WebKit English", webkit, "en", "phone", 3],
  ])
    await step(name, () => printAndLosingMove(browser, lang, kind, race));
  await step("board read retry WebKit", () => boardRetry(webkit));
  await chromium.close();
  await webkit.close();
  check(problems.length === 0, "no page errors or console errors", problems.slice(0, 3).join(" | "));
  proof.end();
})();
