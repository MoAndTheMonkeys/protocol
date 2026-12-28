const { playwright, DESK, PHONE, openContext, watchErrors, outDir, shooter, readSeed } = require("./lib/browser.cjs");
const { Client, localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { closeFilters, closeGuest, guestCard, guestRow, openFilters, pickFromMenu } = require("./lib/guests.cjs");
const { passSecondStepInApi } = require("./lib/totp.cjs");

const seed = readSeed();
const BASE = localBase(seed.base);
const EVENT = "ev_demo_wedding";
const LIST = `/api/events/${EVENT}/guests`;
const shot = shooter(outDir(process.argv[2]));
const { check, end } = proofs();
const W = {
  ar: { confirmed: "مؤكد", select: "تحديد للدعوة", send: "إرسال دعوة", stars: "الأهمية" },
  en: { confirmed: "Confirmed", select: "Select to invite", send: "Send an invitation", stars: "Importance" },
};
const ROWS_ON_A_DESK = 14;

async function signIn() {
  const { email, password, totp } = seed.accounts.admin;
  const client = new Client(BASE);
  const r = await client.call("POST", "/api/auth/sign-in/email", { email, password });
  if (r.data?.twoFactorRedirect) await passSecondStepInApi(client.call.bind(client), r, totp);
  return client;
}

async function until(test, ms = 8000) {
  for (const stop = Date.now() + ms; Date.now() < stop; await new Promise((r) => setTimeout(r, 150))) if (await test()) return true;
  return false;
}

const wholeRows = (page, floor) =>
  page.evaluate((bottom) => {
    const head = document.querySelector(".ghead").getBoundingClientRect().bottom;
    const rows = [...document.querySelectorAll("li.guest")].map((x) => x.getBoundingClientRect());
    return { first: Math.round(rows[0].top), whole: rows.filter((r) => r.top >= head - 1 && r.bottom <= bottom).length };
  }, floor);
const cardTitle = (page) => page.locator(".gpanel > h2, .sheet:has(.gcard) > h2").innerText();
const rowNames = (page) => page.locator("li.guest .name").allInnerTexts();
const inView = (row) =>
  row.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  });

async function desk(page, admin, tag, w) {
  const now = async (id) => (await admin.ok("GET", LIST)).guests.find((g) => g.id === id);
  const { whole } = await wholeRows(page, DESK.viewport.height);
  check(whole >= ROWS_ON_A_DESK, `${tag}: at least ${ROWS_ON_A_DESK} guests are whole on a 1440x900 desk`, `${whole}`);

  const names = await rowNames(page);
  const third = page.locator("li.guest").nth(2);
  const before = await third.boundingBox();
  await page.locator("li.guest").first().locator("button.row").click();
  await guestCard(page).waitFor();
  const after = await third.boundingBox();
  const panel = await page.locator(".gpanel").boundingBox();
  check(
    Math.abs(after.y - before.y) < 2 && (panel.x + panel.width <= after.x || panel.x >= after.x + after.width),
    `${tag}: a guest opens beside the list and no row moves`,
    `row 3 at ${before.y}, then ${after.y}`,
  );
  await shot(page, `${tag}-panel`);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowDown");
  check((await cardTitle(page)) === names[2], `${tag}: the up and down arrows move the open guest`, await cardTitle(page));

  const id = await third.getAttribute("data-guest");
  const words = `ملاحظة ${tag}`;
  await guestCard(page).locator("textarea").fill(words);
  await page.keyboard.press("ArrowDown");
  check((await cardTitle(page)) === names[2], `${tag}: an arrow typed in the note stays in the note`);
  await page.keyboard.press("Escape");
  await guestCard(page).waitFor({ state: "detached" });
  check(await until(async () => (await now(id)).notes === words), `${tag}: Escape closes the card and the typed note is saved`);
  check(await third.locator("button.row").evaluate((el) => el === document.activeElement), `${tag}: the focus is back on the guest's row`);
  await page.keyboard.press("Enter");
  await guestCard(page).waitFor();
  check(
    await until(() => page.locator(".gpanel").evaluate((el) => el === document.activeElement), 2000),
    `${tag}: Enter opens the guest and moves the focus into the card`,
  );
  await page.keyboard.press("Escape");

  const all = (await admin.ok("GET", LIST)).guests;
  const byStatus = (status) => all.filter((g) => g.status === status);
  await page.locator(".stbar-legend button:has(.st-confirmed)").click();
  await until(async () => (await page.locator("li.guest").count()) === byStatus("confirmed").length);
  check(
    (await page.locator("li.guest").count()) === byStatus("confirmed").length,
    `${tag}: a tap on a status in the bar shows its guests only`,
    `${byStatus("confirmed").length}`,
  );
  const last = names[names.length - 1];
  const hidden = byStatus("declined")[0];
  await page.keyboard.press("Control+k");
  await page.locator(".find input").fill(hidden.name);
  await page.locator(".find-hit").filter({ hasText: hidden.name }).first().click();
  await guestCard(page).waitFor();
  check(
    (await cardTitle(page)).includes(hidden.name) &&
      (await until(() => inView(guestRow(page, hidden.name).first()))) &&
      (await page.locator('.stbar-legend [aria-pressed="true"]').count()) === 0 &&
      !page.url().includes("guest="),
    `${tag}: quick find opens a guest the filter hid, clears the filter and shows the row`,
    page.url().replace(BASE, ""),
  );
  await page.goto(`${BASE}/e/${EVENT}`);
  await page.locator("li.guest").first().waitFor();
  const farthest = await page.evaluate(async (url) => (await (await fetch(url)).json()).guests.map((g) => g.id), LIST);
  const drawn = await page.locator("li.guest").evaluateAll((rows) => rows.map((r) => r.dataset.guest));
  const beyond = farthest.find((g) => !drawn.includes(g));
  await page.goto(`${BASE}/e/${EVENT}?guest=${beyond}`);
  const far = page.locator(`#guest-${beyond}`);
  check(
    Boolean(beyond) && (await until(() => inView(far).catch(() => false))) && (await guestCard(page).isVisible()),
    `${tag}: a link to a guest past the first 150 rows opens and shows that guest`,
    last,
  );
  await page.goto(`${BASE}/e/${EVENT}?guest=nobody`);
  await page.locator(".toast").waitFor();
  check((await guestCard(page).count()) === 0, `${tag}: a link to a guest who is gone says so`, await page.locator(".toast").innerText());

  await page.locator("li.guest .gpick input:enabled").nth(0).check();
  await page.locator("li.guest .gpick input:enabled").nth(3).check();
  await page.locator(".selbar").getByRole("button", { name: w.send }).click();
  check(/ضيفان|2 guests/.test(await page.getByRole("dialog").innerText()), `${tag}: two ticked guests lead to sending to two guests`);
  await shot(page, `${tag}-send`);
}

async function phone(page, admin, tag, w) {
  const dock = await page.locator(".dock").boundingBox();
  const { first, whole } = await wholeRows(page, dock.y);
  check(whole >= 3, `${tag}: the first guests show without scrolling`, `first at ${first} px, ${whole} whole above the dock`);

  const target = (await admin.ok("GET", LIST)).guests.find((g) => g.status === "not_called" && g.phone);
  await page.locator("input[type=search]").fill(target.name);
  await until(async () => (await page.locator("li.guest").count()) === 1);
  await page.locator("li.guest button.row").tap();
  await page.locator(".statusgrid").getByRole("button", { name: w.confirmed, exact: true }).tap();
  check(
    await until(async () => (await admin.ok("GET", LIST)).guests.find((g) => g.id === target.id).status === "confirmed"),
    `${tag}: two taps from the list change a status`,
  );
  const y = async (selector) => (await guestCard(page).locator(selector).first().boundingBox()).y;
  const [status, call, whatsapp] = [await y(".statusgrid"), await y('a[href^="tel:"]'), await y('a[href^="https://wa.me/"]')];
  check(
    status < call && Math.abs(call - whatsapp) < 2 && call < dock.y,
    `${tag}: the sheet starts with the status, then call and WhatsApp`,
  );
  await shot(page, `${tag}-sheet`);
  await closeGuest(page);
  await page.locator("input[type=search]").fill("");

  const filters = await openFilters(page);
  await filters.getByLabel(w.stars, { exact: true }).selectOption("5");
  await shot(page, `${tag}-filters`);
  await closeFilters(page);
  const five = (await admin.ok("GET", LIST)).guests.filter((g) => g.stars === 5).length;
  const count = () => page.locator("li.guest").count();
  check(
    (await until(async () => (await count()) === five)) && (await page.locator(".filtercount").innerText()) === "1",
    `${tag}: a filter behind the button narrows the list and is counted on it`,
    `${five}`,
  );
  await page.locator(".guests-main > .filters .chip").tap();
  check(
    (await until(async () => (await count()) > five)) && (await page.locator(".filtercount").count()) === 0,
    `${tag}: its chip takes the filter off`,
  );

  await pickFromMenu(page, w.select);
  const free = page.locator("li.guest:has(.gpick input:enabled) button.row");
  await free.nth(0).tap();
  await free.nth(1).tap();
  await free.nth(0).tap();
  check(
    (await page.locator(".gpick input:checked").count()) === 1 && (await guestCard(page).count()) === 0,
    `${tag}: in select mode a tap on a guest ticks or unticks, and opens nothing`,
  );
  await shot(page, `${tag}-select`);
}

(async () => {
  const admin = await signIn();
  for (const [engine, device, walk] of [
    ["chromium", DESK, desk],
    ["webkit", PHONE, phone],
  ]) {
    const browser = await playwright[engine].launch();
    for (const lang of ["ar", "en"]) {
      const tag = `${walk.name}-${lang}`;
      const problems = [];
      const ctx = await openContext(browser, { device, lang, base: BASE, cookies: admin.jar(), pinLanguage: true });
      const page = await ctx.newPage();
      page.setDefaultTimeout(10_000);
      watchErrors(page, problems, tag);
      try {
        await page.goto(`${BASE}/e/${EVENT}`);
        await page.locator("li.guest").first().waitFor();
        await page.waitForTimeout(500);
        await walk(page, admin, tag, W[lang]);
      } catch (e) {
        check(false, `${tag} stopped`, e.message.split("\n")[0]);
        await shot(page, `${tag}-stopped`);
      }
      check(problems.length === 0, `${tag}: no page error`, problems.join(" | "));
      await ctx.close();
    }
    await browser.close();
  }
  end();
})();
