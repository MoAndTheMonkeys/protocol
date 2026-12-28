const fs = require("node:fs");
const { playwright, PHONE, openContext, watchErrors, outDir, shooter } = require("./lib/browser.cjs");
const { proofs } = require("./lib/report.cjs");
const { localBase } = require("./lib/local.cjs");
const { finishSignInInBrowser, keyFromEnv } = require("./lib/totp.cjs");

const BASE = localBase(
  process.env.BASE,
  "BASE=<local Worker address> node scripts/ui-walkthrough.cjs <out dir> <sheet> <logo> < passwords",
);
const ADMIN_KEY = keyFromEnv("ADMIN_TOTP");
const EVENT = "ev_demo_wedding";
const [outArg, sheet, logo] = process.argv.slice(2);
const out = outDir(outArg);
const [adminPw, coordPw, coord2Pw, clientPw] = fs.readFileSync(0, "utf8").split("\n");
const LAPTOP = { viewport: { width: 1366, height: 860 } };
const TALLEST_FULL_PAGE_PX = 16000;
const snap = shooter(out);
const { check, note, end } = proofs();
const problems = [];

(async () => {
  const browser = await playwright.webkit.launch();
  async function open(label, device, email, pw) {
    const ctx = await openContext(browser, { device });
    const page = await ctx.newPage();
    watchErrors(page, problems, label);
    page.on("console", (m) => {
      if (m.type() === "error") problems.push(`${label} console: ${m.text().slice(0, 200)}`);
    });
    await page.goto(BASE + "/");
    if (email) {
      await page.fill("input[type=email]", email);
      await page.fill("input[type=password]", pw);
      await page.click("form button.btn.primary");
      await finishSignInInBrowser(page, ADMIN_KEY);
      await page.waitForTimeout(1200);
    }
    return page;
  }
  const shot = async (page, name, full = false) => {
    await page.waitForTimeout(700);
    const tall = full && (await page.evaluate(() => document.documentElement.scrollHeight)) > TALLEST_FULL_PAGE_PX;
    await snap(page, name, full && !tall);
  };
  const go = async (page, p) => {
    await page.goto(BASE + p);
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(900);
  };
  const setColour = (page, nth, value) =>
    page
      .locator("input[type=color]")
      .nth(nth)
      .evaluate((el, v) => {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        set.call(el, v);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }, value);

  try {
    const anon = await open("anon", PHONE);
    await shot(anon, "01-sign-in-phone");

    const a = await open("coordinator", PHONE, "coordinator@demo.example", coordPw);
    await go(a, `/e/${EVENT}`);
    const rows = await a.locator("button.row").count();
    check(rows > 10, "coordinator phone: guest list shows rows", String(rows));
    await shot(a, "02-list-phone");
    const overflow = await a.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(overflow <= 1, "guest list fits the phone width", `${overflow}px extra`);

    const b = await open("coordinator2", PHONE, "coordinator2@demo.example", coord2Pw);
    await go(b, `/e/${EVENT}`);
    const target = await a.evaluate(async (ev) => {
      const r = await fetch(`/api/events/${ev}/guests`, { credentials: "include" });
      const j = await r.json();
      const g = j.guests.find((x) => x.status === "not_called" && !x.deletedAt);
      return g && { id: g.id, name: g.name };
    }, EVENT);
    await a.fill("input[type=search]", target.name);
    await b.fill("input[type=search]", target.name);
    await a.waitForTimeout(600);
    await b.waitForTimeout(600);
    const before = await b.locator("button.row").allInnerTexts();
    check(
      before.length === 1 && before[0].includes(target.name.split(" ")[0]) && !before[0].includes("مؤكد"),
      "second phone shows the one guest, not confirmed yet",
      `${before.length} rows`,
    );
    await a.locator("button.row").first().click();
    await shot(a, "03-guest-card-phone");
    const t0 = Date.now();
    await a.locator(".statusgrid button.s-confirmed").first().click();
    let seen = false;
    while (Date.now() - t0 < 20000) {
      const txt = await b
        .locator("button.row")
        .first()
        .innerText()
        .catch(() => "");
      if (txt.includes(target.name.split(" ")[0]) && txt.includes("مؤكد")) {
        seen = true;
        break;
      }
      await b.waitForTimeout(250);
    }
    check(seen, "second phone shows the confirmation", `${((Date.now() - t0) / 1000).toFixed(1)} s`);
    await shot(a, "04-confirmed-phone-a");
    await shot(b, "05-synced-phone-b");

    const L = await open("admin laptop", LAPTOP, "admin@demo.example", adminPw);
    for (const [p, name, full] of [
      ["/events", "06-events-laptop"],
      [`/e/${EVENT}/report`, "07-report-laptop", true],
      [`/e/${EVENT}/dashboard`, "08-dashboard-laptop", true],
      ["/users", "09-users-laptop"],
      [`/e/${EVENT}/assistant`, "10-assistant-laptop"],
      [`/e/${EVENT}`, "11-list-laptop"],
    ]) {
      await go(L, p);
      await shot(L, name, full);
    }
    await go(L, `/e/${EVENT}/report`);
    const reportText = await L.locator("main").innerText();
    check(!/نشاط|activity|الذكاء/i.test(reportText), "executive report holds no activity log or AI text");

    await go(L, `/e/${EVENT}/add`);
    await L.locator("main input.input").first().fill(target.name);
    await L.waitForTimeout(500);
    const dupShown = await L.locator("text=/مشابه/").count();
    check(dupShown > 0, "add guest: duplicate warning for a name already on the list");
    await shot(L, "12-add-duplicate-laptop");

    await go(L, `/e/${EVENT}/import`);
    await L.setInputFiles("input[type=file]", sheet);
    await L.waitForSelector(".import-filter .new", { timeout: 20000 });
    const counts = await L.locator(".import-filter").innerText();
    check(
      /34/.test(counts) && /8/.test(counts) && /3/.test(counts),
      "import preview: 34 new, 8 duplicates, 3 invalid",
      counts.replace(/\s+/g, " "),
    );
    await shot(L, "13-import-preview-laptop");
    await L.locator(".row-actions button.btn.primary").last().click();
    await L.waitForSelector(".notice.ok", { timeout: 20000 });
    await shot(L, "14-import-done-laptop");
    await L.locator("button.btn.danger").click();
    await L.waitForSelector(".notice.info", { timeout: 20000 });
    check(true, "import committed and undone");
    await shot(L, "15-import-undone-laptop");

    await go(L, "/setup");
    await shot(L, "16-setup-before-laptop");
    await L.setInputFiles("input[type=file]", logo);
    await setColour(L, 0, "#0f5c4d");
    await setColour(L, 1, "#e9c46a");
    await L.locator("button.btn.primary.block").click();
    await L.waitForTimeout(1500);
    const primary = await L.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--color-primary").trim().toLowerCase(),
    );
    check(primary === "#0f5c4d", "branding: the app takes the new primary colour", primary);
    await go(L, `/e/${EVENT}/report`);
    await shot(L, "17-report-branded-laptop", true);

    await go(a, `/e/${EVENT}`);
    await shot(a, "18-list-branded-phone");
    const P = await open("admin phone", PHONE, "admin@demo.example", adminPw);
    await go(P, `/e/${EVENT}/report`);
    await shot(P, "19-report-phone");
    const reportHeight = await P.evaluate(() => document.documentElement.scrollHeight);
    check(true, "report length on the phone", `${reportHeight}px`);
    await go(P, `/e/${EVENT}/import`);
    await shot(P, "20-import-phone");

    const C = await open("client", PHONE, "client@demo.example", clientPw);
    await shot(C, "21-client-home-phone");
    await go(C, `/e/${EVENT}/dashboard`);
    await shot(C, "22-client-dashboard-phone");
    const clientText = await C.locator("body").innerText();
    check(!/05\d{8}/.test(clientText), "client: no phone numbers on the dashboard");
    await go(C, `/e/${EVENT}`);
    await shot(C, "23-client-list-route-phone");
  } catch (e) {
    check(false, "walkthrough stopped", e.message.split("\n")[0]);
  }
  await browser.close();
  for (const p of problems) note(`browser problem: ${p}`);
  end();
})();
