const { playwright, openContext, outDir, readSeed, shooter, watchErrors } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { openGuest } = require("./lib/guests.cjs");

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
const check = (ok, what, detail = "") => record(ok, what, ok ? "" : maskNumbers(detail, 260));
const E = seed.event;
const G = seed.guests;

const W = {
  ar: {
    results: /النتائج/,
    held: "يعيد بروتوكول المحاولة مرة واحدة تلقائيا بعد يوم",
    retried: "فأعاد بروتوكول المحاولة بعد يوم",
    again: "حجب واتساب الرسالة مرة أخرى",
    off: "أوقف الضيف رسائل التسويق من هذا المرسل",
    test: "مجموعة تجربة لدى Meta",
    tag: "إعادة تلقائية",
    generic: "تعذر الإرسال",
  },
  en: {
    results: /Results/,
    held: "Protocol tries once more by itself after a day",
    retried: "so Protocol tried again a day later",
    again: "WhatsApp held it back again",
    off: "turned off marketing messages from this WhatsApp sender",
    test: "in a Meta test group",
    tag: "Automatic retry",
    generic: "Could not send",
  },
};

async function open(browser, lang) {
  const ctx = await openContext(browser, { lang, base: BASE, cookies: seed.sessions.admin, pinLanguage: lang === "en" });
  const page = await ctx.newPage();
  watchErrors(page, problems, lang);
  page.on("console", (m) => {
    if (m.type() === "error" && !/status of 4\d\d|Refused to apply a stylesheet/.test(m.text()))
      problems.push(`${lang} console: ${m.text().slice(0, 160)}`);
  });
  return { ctx, page };
}
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function history(page, guest) {
  await page.goto(`${BASE}/e/${E}`, { waitUntil: "networkidle" });
  await openGuest(page, guest.name);
  const panel = page.locator(".msgpanel");
  await panel.waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);
  await panel.scrollIntoViewIfNeeded();
  return panel;
}

(async () => {
  const browser = await playwright.webkit.launch();
  try {
    for (const lang of ["ar", "en"]) {
      const w = W[lang];
      const { ctx, page } = await open(browser, lang);
      await page.goto(`${BASE}/e/${E}/invitations`, { waitUntil: "networkidle" });
      await page.getByRole("tab", { name: w.results }).click();
      const list = page.locator("ul.list");
      await list.waitFor({ timeout: 15000 });
      await page.waitForTimeout(600);
      const row = (g) => list.locator("li.guest", { hasText: g.name });
      check(
        (await row(G.fresh).innerText()).includes(w.held),
        `${lang} results: held back just now, Protocol tries again after a day`,
        await row(G.fresh).innerText(),
      );
      check(
        (await row(G.twice).innerText()).includes(w.again),
        `${lang} results: the retry held back again says to call or email`,
        await row(G.twice).innerText(),
      );
      check(
        (await row(G.sent).innerText()).includes(w.tag),
        `${lang} results: the retry that went is tagged`,
        await row(G.sent).innerText(),
      );
      check(
        (await row(G.off).innerText()).includes(w.off),
        `${lang} results: 131050, marketing messages off`,
        await row(G.off).innerText(),
      );
      check((await row(G.test).innerText()).includes(w.test), `${lang} results: 130472, Meta's test group`, await row(G.test).innerText());
      check(!(await list.innerText()).includes(w.generic), `${lang} results: no generic failure left`);
      check(await noSideScroll(page), `${lang} results: no sideways scroll at iPhone width`);
      await shot(page, `01-${lang}-results.png`, true);
      const twice = await history(page, G.twice);
      const t1 = await twice.innerText();
      check(
        t1.includes(w.retried) && t1.includes(w.again) && t1.includes(w.tag),
        `${lang} history: the first message says Protocol tried again; the retry held back again; the retry is tagged`,
        t1,
      );
      check((await twice.locator(".sendlog li").count()) >= 2, `${lang} history: both messages are listed`);
      check(await noSideScroll(page), `${lang} history: no sideways scroll at iPhone width`);
      await shot(page, `02-${lang}-history-held-twice.png`);
      const sent = await history(page, G.sent);
      const t2 = await sent.innerText();
      check(t2.includes(w.retried) && t2.includes(w.tag), `${lang} history: held back by a status, then retried and sent`, t2);
      await shot(page, `03-${lang}-history-retried-sent.png`);
      const fresh = await history(page, G.fresh);
      check(
        (await fresh.innerText()).includes(w.held),
        `${lang} history: held back just now, retry still to come`,
        await fresh.innerText(),
      );
      await shot(page, `04-${lang}-history-held-fresh.png`);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  check(problems.length === 0, "no page errors", problems.join(" | "));
  end();
})().catch((e) => {
  check(false, "held WhatsApp walk stopped", e.message);
  end();
});
