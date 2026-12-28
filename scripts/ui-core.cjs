const fs = require("node:fs");
const path = require("node:path");
const { playwright, PHONE, openContext, watchErrors, outDir, shooter, readSeed } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { totp } = require("./lib/totp.cjs");
const { menuNames, openGuest, pickFromMenu } = require("./lib/guests.cjs");

const BASE = localBase(process.env.BASE);
const out = outDir(process.argv[2]);
const seed = readSeed();
const acct = (role) => seed.accounts.find((a) => a.role === role);
const shot = shooter(out);
const { check, note, end } = proofs();
const problems = [];

(async () => {
  const browser = await playwright.webkit.launch();
  let ip = 1;
  async function context(label) {
    const ctx = await openContext(browser, {
      device: PHONE,
      acceptDownloads: true,
      extraHTTPHeaders: { "cf-connecting-ip": `10.251.${Date.now() % 250}.${ip++}` },
    });
    const page = await ctx.newPage();
    watchErrors(page, problems, label);
    page.on("console", (m) => {
      if (m.type() === "error" && !/status of 4\d\d/.test(m.text())) problems.push(`${label} console: ${m.text().slice(0, 160)}`);
    });
    return { ctx, page };
  }
  const btn = (page, name) => page.getByRole("button", { name, exact: true });
  async function signIn(page, role) {
    await page.goto(BASE + "/");
    await page.fill("input[type=email]", acct(role).email);
    await page.fill("input[type=password]", acct(role).password);
    await btn(page, "دخول").click();
  }
  async function openList(page) {
    await page.getByText("أهلا").first().waitFor({ timeout: 20000 });
    await page.goto(BASE + `/e/${seed.event}`);
    await page.locator(".list .guest").first().waitFor({ timeout: 20000 });
  }
  const settled = (locator, value) =>
    locator.waitFor().then(
      () => value,
      () => null,
    );

  try {
    const A = await context("admin");
    await signIn(A.page, "admin");
    await A.page.getByText("حساب مسؤول الجهة يحتاج خطوة ثانية").waitFor({ timeout: 20000 });
    check(true, "admin without the authenticator lands on its set-up, not the list");
    await shot(A.page, "01-enrol-start");
    await btn(A.page, "ابدأ الإعداد").click();
    await A.page.getByText("أدخل كلمة مرور حسابك").waitFor();
    await shot(A.page, "02-enrol-password");
    await A.page.fill("input[type=password]", acct("admin").password);
    await btn(A.page, "ابدأ الإعداد").click();
    await A.page.locator(".qr img").waitFor();
    const codes = await A.page.locator(".codes li").count();
    check(codes === 10, "set-up shows the QR code, the key and 10 backup codes", String(codes));
    await shot(A.page, "03-enrol-scan", true);
    const secret = (await A.page.locator(".secret").textContent()).replace(/\s/g, "");
    await A.page.fill("input[autocomplete=one-time-code]", totp(secret));
    await btn(A.page, "تحقق").click();
    const doneOrHome = await Promise.race([
      settled(A.page.getByText("تم تفعيل التحقق بخطوتين"), "done"),
      settled(A.page.getByText("أهلا").first(), "home"),
    ]);
    if (doneOrHome === "done") {
      await shot(A.page, "04-enrol-done");
      await Promise.race([
        btn(A.page, "متابعة")
          .click()
          .then(
            () => "continued",
            () => null,
          ),
        settled(A.page.getByText("أهلا").first(), "home"),
      ]);
    }
    await openList(A.page);
    check(true, "after set-up the admin reaches the guest list");
    await shot(A.page, "05-admin-list");

    await btn(A.page, /^مؤكد/).click();
    await pickFromMenu(A.page, "ملخص واتساب");
    const summary = await A.page.locator("textarea.summary-text").inputValue();
    check(/مؤكد/.test(summary) && /\*حفل زفاف \(تجريبي\)\*/.test(summary), "summary carries the event and the filter in words");
    check(!/0\d{9}|\+966|@/.test(summary), "summary carries no phone or email");
    await shot(A.page, "06-summary");
    await btn(A.page, "إغلاق").click();
    await btn(A.page, /^مؤكد/).click();
    await pickFromMenu(A.page, "تصدير Excel");
    await shot(A.page, "07-export-choice");
    const [dl] = await Promise.all([A.page.waitForEvent("download"), btn(A.page, "بدون أرقام الجوال والبريد").click()]);
    const file = path.join(out, "export-without-phones.xlsx");
    await dl.saveAs(file);
    check(
      /\.xlsx$/.test(dl.suggestedFilename()) && fs.statSync(file).size > 4000,
      "export downloads an Excel file",
      `${dl.suggestedFilename()}, ${fs.statSync(file).size} bytes`,
    );
    await A.page.getByText(/صُ?دّ?ر 180 ضيف/).waitFor();
    check(true, "the export says how many guests it wrote");

    await pickFromMenu(A.page, "إغلاق الفعالية");
    await shot(A.page, "08-close-confirm");
    await A.page.locator(".sheet .btn.primary").click();
    await A.page.getByText("القائمة للقراءة فقط").waitFor();
    check((await A.page.locator('main a[href$="/add"]').count()) === 0, "closed: no add button");
    await A.page.evaluate(() => window.scrollTo(0, 0));
    await shot(A.page, "09-closed-list");
    await openGuest(A.page);
    check((await A.page.locator(".statusgrid").count()) === 0, "closed: an opened guest shows no edit controls");
    await shot(A.page, "10-closed-row");
    await A.page.goto(BASE + "/events");
    await A.page.getByText("فعاليات مغلقة ومؤرشفة").waitFor();
    check(
      (await A.page.locator(".pill.closed").count()) === 1 && (await A.page.locator(".pill.archived").count()) === 1,
      "events list keeps closed and archived events, marked",
    );
    check((await A.page.getByText("180 ضيف").count()) === 1, "events list counts the wedding's 180 guests");
    await shot(A.page, "11-events-closed", true);
    await A.page.fill("input[type=search]", "ملتقى");
    check((await A.page.locator(".eventcard").count()) === 1, "an archived event is found by search");
    await A.page.fill("input[type=search]", "");

    await A.page.getByRole("button", { name: "القائمة" }).click();
    await shot(A.page, "12-menu");
    await btn(A.page, "الخروج من كل الأجهزة").click();
    await shot(A.page, "13-signout-everywhere-confirm");
    await btn(A.page, "إلغاء").click();

    await A.page.goto(BASE + "/setup");
    await A.page.getByText("استهلاك المساعد هذا الشهر").waitFor();
    const meter = await A.page.locator(".meter").textContent();
    check(
      /3\.40/.test(meter) && /20\.00/.test(meter),
      "Setup shows this month's assistant cost against the cap",
      meter.replace(/\s+/g, " ").slice(0, 80),
    );
    await A.page.locator(".meter").scrollIntoViewIfNeeded();
    await shot(A.page, "14-setup-meter");

    await A.page.goto(BASE + `/e/${seed.event}`);
    await pickFromMenu(A.page, "إعادة فتح الفعالية");
    await A.page.locator(".sheet .btn.primary").click();
    await A.page.getByText("أعيد فتح الفعالية").waitFor();
    check((await A.page.locator('main a[href$="/add"]').count()) === 1, "reopened: the add button is back");
    await shot(A.page, "15-reopened");

    const pwa = await A.page.evaluate(async () => {
      const m = await (await fetch("/manifest.webmanifest")).json();
      const icon = await fetch(document.querySelector("link[rel=apple-touch-icon]").href);
      return {
        capable: document.querySelector("meta[name=apple-mobile-web-app-capable]")?.content,
        title: document.querySelector("meta[name=apple-mobile-web-app-title]")?.content,
        display: m.display,
        start: m.start_url,
        maskable: m.icons.some((i) => i.purpose === "maskable"),
        icon: icon.status,
        iconType: icon.headers.get("content-type"),
      };
    });
    check(
      pwa.capable === "yes" &&
        pwa.title === "بروتوكول" &&
        pwa.display === "standalone" &&
        pwa.start === "/" &&
        pwa.maskable &&
        pwa.icon === 200 &&
        /png/.test(pwa.iconType),
      "home screen: iPhone tags, manifest and icons serve",
      JSON.stringify(pwa),
    );

    await A.page.getByRole("button", { name: "القائمة" }).click();
    await btn(A.page, "تسجيل الخروج").click();
    await A.page.locator("input[type=email]").waitFor();
    await signIn(A.page, "admin");
    await A.page.waitForURL("**/two-factor", { timeout: 20000 });
    await shot(A.page, "16-two-factor");
    await btn(A.page, "لا أستطيع فتح التطبيق: استخدم رمزا احتياطيا").click();
    await shot(A.page, "17-two-factor-backup");
    await btn(A.page, "استخدم رمز التطبيق").click();
    await A.page.fill("input[autocomplete=one-time-code]", totp(secret));
    await btn(A.page, "تحقق").click();
    await openList(A.page);
    check(true, "a sign-in with the app's code reaches the list");

    const B = await context("admin phone 2");
    await signIn(B.page, "admin");
    await B.page.waitForURL("**/two-factor", { timeout: 20000 });
    const untilNextCode = 31000 - (Date.now() % 30000);
    await new Promise((r) => setTimeout(r, untilNextCode));
    await B.page.fill("input[autocomplete=one-time-code]", totp(secret));
    await btn(B.page, "تحقق").click();
    await openList(B.page);
    await A.page.getByRole("button", { name: "القائمة" }).click();
    await btn(A.page, "الخروج من كل الأجهزة").click();
    await btn(A.page, "اخرج من كل الأجهزة").click();
    await A.page.locator("input[type=email]").waitFor({ timeout: 20000 });
    await B.page.reload();
    await B.page.locator("input[type=email]").waitFor({ timeout: 20000 });
    check(true, "sign out everywhere signs out this phone and the other one");
    await shot(B.page, "18-other-phone-signed-out");

    const C = await context("coordinator");
    await signIn(C.page, "coordinator");
    await openList(C.page);
    const offered = await menuNames(C.page);
    check(!offered.includes("تصدير Excel") && offered.includes("ملخص واتساب"), "coordinator: summary offered, export not");
    await shot(C.page, "19-coordinator-list");

    const M = await context("manager");
    await signIn(M.page, "manager");
    await openList(M.page);
    await pickFromMenu(M.page, "تصدير Excel");
    check((await btn(M.page, "مع أرقام الجوال والبريد").count()) === 1, "manager: may export with phones");
    await shot(M.page, "20-manager-export");
  } catch (e) {
    check(false, "flow stopped", e.message.split("\n")[0].slice(0, 200));
  }
  await browser.close();
  for (const p of problems) note(p);
  end();
})();
