const path = require("node:path");
const { playwright, PHONE, openContext, watchErrors, outDir, shooter, readSeed } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { openGuest } = require("./lib/guests.cjs");

const out = outDir(process.argv[2]);
const shot = shooter(out);
const seed = readSeed();
const BASE = localBase(seed.base);
const { check, note, end } = proofs();
const problems = [];
const firstThreeScreens = { x: 0, y: 0, width: PHONE.viewport.width, height: PHONE.viewport.height * 3 };

(async () => {
  const browser = await playwright.webkit.launch();
  const ctx = await openContext(browser, { device: PHONE, lang: "ar", base: BASE, cookies: seed.cookies });
  const page = await ctx.newPage();
  let stylesheetRefusals = 0;
  watchErrors(page, problems);
  page.on("console", (m) => {
    if (m.type() !== "error" || /status of 4\d\d/.test(m.text())) return;
    if (/^Refused to apply a stylesheet because its hash, its nonce/.test(m.text())) stylesheetRefusals++;
    else problems.push(`console: ${m.text().slice(0, 160)}`);
  });
  const E = seed.events;
  try {
    await page.goto(`${BASE}/e/${E.wedding}`);
    await page.getByRole("button", { name: "القائمة" }).click();
    const menuLink = page.getByRole("link", { name: "دليل الأشخاص" });
    await menuLink.waitFor({ timeout: 15000 });
    check(await menuLink.isVisible(), "the menu offers «دليل الأشخاص» to an admin");
    check(
      await page.getByRole("link", { name: "نسخ قائمة من فعالية سابقة" }).isVisible(),
      "the event menu offers «نسخ قائمة من فعالية سابقة»",
    );
    await shot(page, "01-menu.png");
    await menuLink.click();

    await page.locator("a.person").first().waitFor({ timeout: 15000 });
    const rows = await page.locator("a.person").count();
    const dir = await page.locator("html").getAttribute("dir");
    check(rows >= 50 && dir === "rtl", "the directory lists the organisation's people, right to left", `${rows} rows, dir ${dir}`);
    check(await page.getByText(/كل شخص دعته جهتكم/).isVisible(), "the directory explains itself in Arabic");
    await shot(page, "02-people-list.png");
    await page.screenshot({ path: path.join(out, "02b-people-list-long.png"), fullPage: true, clip: firstThreeScreens });

    await page.getByRole("searchbox").fill("الافتراضى");
    await page.waitForTimeout(900);
    const found = await page.locator("a.person").count();
    check(found >= 1 && found < rows, "search finds a family name typed with a spelling variant", `${found} found`);
    await shot(page, "03-people-search.png");
    await page.getByRole("searchbox").fill("");
    await page.getByRole("button", { name: "التصفية", exact: true }).click();
    await page.locator("select[aria-label='اللقب']").selectOption("minister");
    await page.waitForTimeout(900);
    const ministers = await page.locator("a.person .name small").allTextContents();
    check(
      ministers.length >= 1 && ministers.every((h) => /معالي|سعادة/.test(h)),
      "the rank class filter keeps excellencies",
      `${ministers.length}`,
    );
    await shot(page, "04-people-filter-rank.png");
    await page.getByRole("button", { name: "مسح التصفية" }).click();
    await page.waitForTimeout(600);

    await page.goto(`${BASE}/people/${seed.top}`);
    await page.locator(".timeline li").first().waitFor({ timeout: 15000 });
    const hist = await page.locator(".timeline li").count();
    check(hist >= 3, "the person page shows their history across events", `${hist} events`);
    check(await page.locator(".statline").isVisible(), "the person page counts invited, confirmed, declined, attended");
    check((await page.locator(".timeline .kindtag").count()) >= 2, "past, closed and archived events are marked in the history");
    await shot(page, "05-person.png");
    await shot(page, "05b-person-full.png", true);

    await page.getByRole("button", { name: "تعديل البيانات" }).click();
    const sheet = page.getByRole("dialog", { name: "تعديل بيانات الشخص" });
    await sheet.waitFor();
    check(
      await sheet.getByText(/تعديل البيانات هنا يحدث الشخص في الفعاليات المفتوحة/).isVisible(),
      "before saving, the edit sheet says an edit reaches open events only",
    );
    await sheet.getByLabel("المنصب").fill("رئيس مجلس إدارة جهة تجريبية (معدل)");
    await shot(page, "06-person-edit.png");
    await sheet.getByRole("button", { name: "حفظ" }).click();
    const toast = page.locator(".toast");
    await toast.waitFor({ timeout: 15000 });
    const toastText = await toast.textContent();
    check(/حفظ، وحدث في/.test(toastText ?? ""), "saving reports the open events it changed", toastText ?? "");
    await page.getByText("رئيس مجلس إدارة جهة تجريبية (معدل)").first().waitFor({ timeout: 10000 });
    await shot(page, "07-person-saved.png");

    await page.getByRole("button", { name: "أضف إلى فعالية" }).click();
    const addSheet = page.getByRole("dialog");
    await addSheet.waitFor();
    check((await addSheet.getByText("موجود فيها").count()) >= 1, "the add sheet marks events the person is already in");
    await shot(page, "08-person-add-to-event.png");
    const free = addSheet.locator("button.srcevent:not([disabled])").first();
    const freeName = (await free.locator("b").textContent()) ?? "";
    await free.click();
    await page.locator(".toast").getByText(`أضيف إلى ${freeName}`).waitFor({ timeout: 15000 });
    check(true, "a person is added to an open event from their page", freeName);
    await shot(page, "09-person-added.png");

    const preview = page.waitForResponse(
      (r) =>
        r.url().endsWith(`/api/events/${E.partners}/copy`) &&
        r.request().method() === "POST" &&
        r.request().postDataJSON()?.sourceEventId === E.premiere,
    );
    await page.goto(`${BASE}/e/${E.partners}/copy`);
    const copy = page.getByRole("dialog", { name: "نسخ قائمة من فعالية سابقة" });
    await copy.waitFor({ timeout: 15000 });
    check((await copy.locator("select").first().inputValue()) === E.partners, "the copy sheet targets the event it was opened from");
    check(
      (await copy.getByRole("button", { name: "المؤكدون" }).getAttribute("aria-pressed")) === "true",
      "confirmed guests only is the default",
    );
    check(
      (await copy.getByLabel("الفئة").isChecked()) &&
        (await copy.getByLabel("عدد المقاعد").isChecked()) &&
        (await copy.getByLabel("الأهمية").isChecked()),
      "category, seats and stars carry by default",
    );
    await preview;
    check(
      (await copy.getByRole("button", { name: /العرض الأول لفيلم النموذج/ }).getAttribute("aria-pressed")) === "true",
      "the latest past event is chosen before any tap",
    );
    await copy.locator(".pill.new").waitFor({ timeout: 15000 });
    const addText = await copy.locator(".pill.new").textContent();
    const dupText = (await copy.locator(".pill.dupskip").count()) ? await copy.locator(".pill.dupskip").textContent() : "";
    check(
      /^سيضاف/.test(addText ?? "") && /^سنتخطى/.test(dupText ?? ""),
      "the preview counts who is added and who is skipped",
      `${addText} / ${dupText}`,
    );
    await shot(page, "10-copy-sheet.png");
    await copy
      .locator(".sheet")
      .evaluate((el) => el.scrollTo(0, el.scrollHeight))
      .catch(() => {});
    await copy.evaluate((el) => {
      const s = el.querySelector(".sheet") || el;
      s.scrollTop = s.scrollHeight;
    });
    await shot(page, "10b-copy-sheet-bottom.png");
    await copy.getByRole("button", { name: /^انسخ / }).click();
    const done = page.locator(".toast");
    await done.getByText(/أضيف .* إلى ملتقى الشركاء/).waitFor({ timeout: 15000 });
    check(await done.getByRole("button", { name: "تراجع" }).isVisible(), "the copy is done, with an undo");
    await shot(page, "11-copy-done.png");

    await page.goto(`${BASE}/e/${E.partners}`);
    await page.locator("li.guest").first().waitFor({ timeout: 15000 });
    const guests = await page.locator("li.guest").count();
    const tags = await page.locator("li.guest .tag").allTextContents();
    check(
      guests >= 2 && tags.every((x) => x.includes("لم يتم الاتصال")),
      "copied guests start with their answer reset",
      `${guests} guests`,
    );
    await shot(page, "12-copied-list.png");
    await openGuest(page);
    const link = page.getByRole("link", { name: "سجله في الدليل" });
    await link.waitFor({ timeout: 10000 });
    await link.scrollIntoViewIfNeeded();
    check(await link.isVisible(), "an open guest row links to the person's page");
    await shot(page, "13-guest-row-link.png");
  } catch (e) {
    check(false, "walkthrough stopped", e.message.split("\n")[0]);
    await shot(page, "99-stopped.png", true);
  }
  if (stylesheetRefusals) note(`WebKit reported ${stylesheetRefusals} stylesheet refusals under CSP`);
  check(problems.length === 0, "no page errors", problems.slice(0, 3).join(" | "));
  await browser.close();
  end();
})();
