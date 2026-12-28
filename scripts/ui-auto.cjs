const { playwright, openContext, outDir, readSeed, shooter, watchErrors } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const out = outDir(process.argv[2]);
const seed = readSeed();
const BASE = localBase(seed.base);
const shot = shooter(out);
const problems = [];
const { check: record, end } = proofs();
const maskNumbers = (text, limit) =>
  String(text)
    .replace(/\d{7,}/g, (m) => "x".repeat(m.length - 4) + m.slice(-4))
    .slice(0, limit);
const check = (ok, what, detail = "") => record(ok, what, ok ? "" : maskNumbers(detail, 220));
const E = seed.event;

async function open(browser, who, lang) {
  const ctx = await openContext(browser, { lang, base: BASE, cookies: seed.sessions[who], pinLanguage: lang === "en" });
  const page = await ctx.newPage();
  watchErrors(page, problems, `${who}/${lang}`);
  page.on("console", (m) => {
    if (m.type() === "error" && !/status of 4\d\d|Refused to apply a stylesheet/.test(m.text()))
      problems.push(`${who}/${lang} console: ${m.text().slice(0, 160)}`);
  });
  return { ctx, page };
}
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function toAuto(page, tabName) {
  await page.goto(`${BASE}/e/${E}/invitations`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: tabName }).click();
  await page.locator("[data-testid=auto-card]").waitFor({ timeout: 15000 });
  await page.waitForTimeout(600);
}

(async () => {
  const browser = await playwright.webkit.launch();
  try {
    {
      const { ctx, page } = await open(browser, "manager", "ar");
      await toAuto(page, "تلقائي");
      const card = page.locator("[data-testid=auto-card]");
      check(
        (await card.locator("h2").innerText()).includes("الإرسال التلقائي"),
        "manager (ar): the «الإرسال التلقائي» card opens from the «تلقائي» tab",
      );
      check(
        await card.locator(".switch", { hasText: "دعوة الضيوف الجدد" }).locator("input").isChecked(),
        "manager (ar): the invite rule shows on",
      );
      check(
        (await card.locator(".switch", { hasText: "تذكير من لم يرد" }).locator("input").isChecked()) &&
          (await card.locator(".austep").count()) === 2,
        "manager (ar): reminders on with their two steps",
      );
      check(
        await card.locator(".switch", { hasText: "البريد إذا لم تصل رسالة واتساب" }).locator("input").isChecked(),
        "manager (ar): the fallback rule shows on",
      );
      const next = await card
        .locator("[data-testid=au-next]")
        .innerText()
        .catch(() => "");
      check(
        next.includes("دعوة") && next.includes("الدفعة التالية"),
        "manager (ar): the next sends name the new guest's invitation in the next batch",
        next,
      );
      check(next.includes("تذكير"), "manager (ar): the next sends list the reminder steps ahead with their time", next);
      const today = await card
        .locator("[data-testid=au-today]")
        .innerText()
        .catch(() => "");
      check(/دعوة\s*\n?\s*\d/.test(today) || today.includes("دعوة"), "manager (ar): what went out today, by rule", today);
      const held = await card
        .locator("[data-testid=au-held]")
        .innerText()
        .catch(() => "");
      check(held.includes("طلبوا إيقاف الرسائل"), "manager (ar): held back, and why (do not message)", held);
      const log = await card
        .locator("[data-testid=au-log]")
        .innerText()
        .catch(() => "");
      check(
        log.includes("فيصل") && log.includes("يحتاج اتصالا"),
        "manager (ar): the log lists messages and the call flag",
        log.slice(0, 200),
      );
      check(!/9665\d{8}|05\d{8}/.test(log), "manager (ar): the log shows no phone number");
      check(await noSideScroll(page), "manager (ar): no sideways scroll at iPhone width");
      await shot(page, "01-manager-ar-card.png", true);
      await card.locator(".switch", { hasText: "تفاصيل الحضور قبل الفعالية" }).locator("input").check();
      await card.locator("input[type=url]").fill("https://maps.example/hall");
      await shot(page, "02-manager-ar-details-on.png", true);
      await card.getByRole("button", { name: "حفظ القواعد" }).click();
      await page
        .getByText("حفظت قواعد الإرسال التلقائي")
        .waitFor({ timeout: 10000 })
        .then(
          () => check(true, "manager (ar): saving turns the details rule on (toast)"),
          () => check(false, "manager (ar): saving turns the details rule on (toast)"),
        );
      const saved = await page.evaluate(async (e) => (await (await fetch(`/api/events/${e}/auto`)).json()).config.details, E);
      check(
        saved.on === true && saved.mapUrl === "https://maps.example/hall",
        "manager (ar): the server has the details rule and its map link",
        JSON.stringify(saved),
      );
      await shot(page, "03-manager-ar-saved.png", true);

      const teammate = await open(browser, "admin", "ar");
      await teammate.page.goto(`${BASE}/`, { waitUntil: "networkidle" });
      const setPaused = (paused) =>
        teammate.page.evaluate(
          async ({ e, paused }) => {
            const cur = await (await fetch(`/api/events/${e}/auto`)).json();
            const r = await fetch(`/api/events/${e}/auto`, {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ config: cur.config, paused, base: cur.updatedAt }),
            });
            return r.status;
          },
          { e: E, paused },
        );
      await card.locator(".switch", { hasText: "تفاصيل الحضور قبل الفعالية" }).locator("input").uncheck();
      const pausedByTeammate = await setPaused(true);
      await card.getByRole("button", { name: "حفظ القواعد" }).click();
      const staleNote = await card
        .locator("[data-testid=auto-stale]")
        .innerText({ timeout: 10000 })
        .catch(() => "");
      const afterStale = await page.evaluate(async (e) => await (await fetch(`/api/events/${e}/auto`)).json(), E);
      check(
        pausedByTeammate === 200 &&
          staleNote.includes("فلم يحفظ تعديلك") &&
          afterStale.paused === true &&
          afterStale.config.details.on === true &&
          (await card.locator(".switch", { hasText: "إيقاف مؤقت" }).locator("input").isChecked()) &&
          (await card.locator(".switch", { hasText: "تفاصيل الحضور قبل الفعالية" }).locator("input").isChecked()),
        "a save made before a teammate paused the rules is refused, says so, and shows the teammate's rules",
        `${pausedByTeammate} ${staleNote} ${JSON.stringify({ paused: afterStale.paused, details: afterStale.config?.details?.on })}`,
      );
      await shot(page, "03b-manager-ar-teammate-paused.png", true);
      check((await setPaused(false)) === 200, "the teammate resumes automatic sending");
      await teammate.ctx.close();
      await ctx.close();
    }
    {
      const { ctx, page } = await open(browser, "coord", "ar");
      await page.goto(`${BASE}/e/${E}/invitations`, { waitUntil: "networkidle" });
      await page
        .locator(".autotag")
        .first()
        .waitFor({ timeout: 15000 })
        .catch(() => {});
      check((await page.locator(".autotag").count()) >= 3, "coordinator (ar): the results mark automatic messages «تلقائي»");
      await shot(page, "04-coord-ar-results.png", true);
      await page.getByRole("tab", { name: "تلقائي" }).click();
      const card = page.locator("[data-testid=auto-card]");
      await card.waitFor({ timeout: 15000 });
      await page.waitForTimeout(600);
      check((await card.innerText()).includes("يشغل القواعد المسؤول ومدير الفعالية"), "coordinator (ar): told who turns the rules on");
      check(await card.locator(".switch input").first().isDisabled(), "coordinator (ar): the switches are read only");
      check((await card.getByRole("button", { name: "حفظ القواعد" }).count()) === 0, "coordinator (ar): no save button");
      check((await card.locator("[data-testid=au-log] li").count()) >= 3, "coordinator (ar): sees the log");
      await shot(page, "05-coord-ar-card.png", true);
      await page.goto(`${BASE}/e/${E}`, { waitUntil: "networkidle" });
      await page
        .getByText("فيصل التجريبي")
        .first()
        .click()
        .catch(() => {});
      await page.waitForTimeout(1200);
      check(
        (await page.locator(".msgpanel .autotag").count()) >= 1,
        "coordinator (ar): the guest's timeline marks the automatic invitation",
      );
      await shot(page, "06-coord-ar-guest-timeline.png");
      await ctx.close();
    }
    {
      const { ctx, page } = await open(browser, "admin", "en");
      await toAuto(page, "Automatic");
      const card = page.locator("[data-testid=auto-card]");
      check((await card.locator("h2").innerText()).includes("Automatic sending"), "admin (en): the card in English");
      const text = await card.innerText();
      check(
        text.includes("Invite new guests") && text.includes("Remind those who have not answered") && text.includes("Held back, and why"),
        "admin (en): rules and status in English",
      );
      check(
        !/[؀-ۿ]{3,}/.test(text.replace(/[^\n]*(فيصل|نورة|خالد|سارة|عمر|ليلى|هالة|مازن|سامي|هند|ريم)[^\n]*/g, "")),
        "admin (en): no Arabic left on the card apart from people's names",
      );
      await card.locator("details.auorg summary").click();
      await page.waitForTimeout(300);
      check(
        await card.locator("details.auorg input[type=time]").first().isEnabled(),
        "admin (en): the organisation's quiet hours are editable",
      );
      check(await noSideScroll(page), "admin (en): no sideways scroll at iPhone width");
      await shot(page, "07-admin-en-card.png", true);
      await card.locator("details.auorg input[inputmode=numeric]").fill("1500");
      await card.getByRole("button", { name: "Save organisation settings" }).click();
      await page
        .getByText("Organisation settings saved")
        .waitFor({ timeout: 10000 })
        .then(
          () => check(true, "admin (en): the daily limit is saved"),
          () => check(false, "admin (en): the daily limit is saved"),
        );
      await page.waitForTimeout(800);
      check((await card.innerText()).includes("of 1500"), "admin (en): today's line uses the new limit");
      await shot(page, "08-admin-en-org-saved.png", true);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  check(problems.length === 0, "no page errors in any browser", problems.join(" | "));
  end();
})().catch((e) => {
  check(false, "automatic sending walk stopped", e.message);
  end();
});
