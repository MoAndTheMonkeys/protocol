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
const check = (ok, what, detail = "") => record(ok, what, detail && maskNumbers(detail, 200));

async function open(browser, who, lang) {
  const ctx = await openContext(browser, { lang, base: BASE, cookies: seed.sessions[who], pinLanguage: lang === "en" });
  const page = await ctx.newPage();
  watchErrors(page, problems, `${who}/${lang}`);
  page.on("console", (m) => {
    if (m.type() === "error" && !/status of 4\d\d|Refused to apply a stylesheet|style-src/.test(m.text()))
      problems.push(`${who}/${lang} console: ${m.text().slice(0, 160)}`);
  });
  return { ctx, page };
}

const L = {
  ar: {
    tab: "واتساب",
    title: "رقم بروتوكول للواتساب",
    held: "الإرسال من رقم بروتوكول متوقف لكل الجهات",
    release: "استئناف الإرسال",
    released: "استؤنف الإرسال",
    use: "استخدام رقم بروتوكول للواتساب",
    daily: "الحد اليومي",
    monthly: "الحد الشهري",
    save: "حفظ",
    saved: "تم الحفظ",
    on: "مفعل",
    marketing: "تسويقية",
    provider: "مزود تجريبي",
    alert: "قالب متوقف مؤقتا",
    senderTitle: "الرقم الذي يرسل عنكم",
    platform: "رقم بروتوكول للواتساب",
    own: "رقم جهتكم في واتساب",
    none: "لا رقم واتساب يرسل عنكم بعد",
    limits: "اليوم 15 من 50",
    ownWins: "إذا ربطتم رقم جهتكم",
    sendVia: "ترسل هذه الدعوات من رقم بروتوكول للواتساب",
  },
  en: {
    tab: "WhatsApp",
    title: "Protocol's WhatsApp number",
    held: "Sending from Protocol's number is paused for every organisation",
    release: "Resume sending",
    released: "Sending resumed",
    use: "Use Protocol's WhatsApp number",
    daily: "Daily limit",
    monthly: "Monthly limit",
    save: "Save",
    saved: "Saved",
    on: "On",
    marketing: "Marketing",
    provider: "Test provider",
    alert: "Template paused",
    senderTitle: "The number that sends for you",
    platform: "Protocol's WhatsApp number",
    own: "Your organisation's own WhatsApp number",
    none: "No WhatsApp number sends for you yet",
    limits: "Today 15 of 50",
    ownWins: "If you connect your own number below",
    sendVia: "These invitations go from Protocol's WhatsApp number",
  },
};

async function consoleTab(browser, lang, first) {
  const T = L[lang];
  const { ctx, page } = await open(browser, "owner", lang);
  await page.goto(`${BASE}/console/whatsapp`);
  await page.getByRole("heading", { name: T.title, level: 1 }).waitFor({ timeout: 25000 });
  const dir = await page.locator("html").getAttribute("dir");
  check(dir === (lang === "en" ? "ltr" : "rtl"), `${lang}: the console reads ${lang === "en" ? "left to right" : "right to left"}`, dir);
  check(await page.getByRole("link", { name: T.tab }).isVisible(), `${lang}: the console has a WhatsApp tab for the owner`);
  check(await page.getByText(T.provider, { exact: true }).isVisible(), `${lang}: it names the shared number's provider`);
  if (first) {
    const banner = page.getByTestId("pw-held");
    check(
      (await banner.isVisible()) && (await banner.textContent()).includes(T.held),
      `${lang}: the hold banner says sending is paused for every organisation`,
    );
    check(await page.getByText(T.alert).first().isVisible(), `${lang}: Meta's warning is listed (a paused template)`);
    await shot(page, `${lang}-01-console-held.png`);
  }
  const cardA = page.getByTestId(`pw-org-${seed.orgs.A}`);
  await cardA.scrollIntoViewIfNeeded();
  const sw = cardA.getByRole("switch");
  if (first) {
    check(!(await sw.isChecked()), `${lang}: organisation A starts with the shared number off`);
    await sw.check();
    await cardA.getByLabel(T.daily).fill("50");
    await cardA.getByLabel(T.monthly).fill("1000");
    await shot(page, `${lang}-02-console-switch-on.png`);
    await cardA.getByRole("button", { name: T.save }).click();
    await page.getByText(T.saved).first().waitFor({ timeout: 10000 });
    await page.waitForTimeout(600);
    check(await cardA.getByText(T.on, { exact: true }).isVisible(), `${lang}: after saving, A's card says the shared number is on`);
    const r = await page.evaluate(async () => (await fetch("/api/console/whatsapp")).json());
    const a = r.orgs.find((o) => o.id === seed.orgs.A);
    check(
      Boolean(a) && a.enabled && a.dailyLimit === 50 && a.monthlyLimit === 1000,
      `${lang}: the switch and the limits 50 and 1000 are saved`,
    );
  } else {
    check(await sw.isChecked(), `${lang}: A's switch shows on`);
    check(await page.getByText(T.use).first().isVisible(), `${lang}: the switch is labelled "${T.use}"`);
  }
  const usage = page.getByTestId("pw-usage");
  await usage.scrollIntoViewIfNeeded();
  await usage.getByRole("columnheader", { name: T.marketing }).waitFor({ timeout: 10000 });
  const rowA = usage.locator("tbody tr", { has: page.locator("th", { hasText: lang === "en" ? seed.names.A[1] : seed.names.A[0] }) });
  const cells = await rowA.locator("td").allTextContents();
  check(
    cells.join(",") === "12,0,3,15,10",
    `${lang}: usage for A: 12 marketing, 3 within 24 hours, 15 in all, 10 delivered`,
    cells.join(","),
  );
  await shot(page, `${lang}-0${first ? 3 : 5}-console-usage.png`);
  if (first) {
    await page.getByTestId("pw-held").getByRole("button", { name: T.release }).click();
    await page.getByRole("dialog").getByRole("button", { name: T.release }).click();
    await page.getByText(T.released).first().waitFor({ timeout: 10000 });
    await page.getByTestId("pw-held").waitFor({ state: "detached", timeout: 10000 });
    check(true, `${lang}: the owner resumes sending and the banner goes`);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, `${lang}-04-console-released.png`);
  } else {
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, `${lang}-04-console.png`);
  }
  await ctx.close();
}

async function channelPage(browser, who, lang, expect) {
  const T = L[lang];
  const { ctx, page } = await open(browser, who, lang);
  await page.goto(`${BASE}/settings/channels`);
  const card = page.getByTestId("wa-sender");
  await card.waitFor({ timeout: 25000 });
  await card.getByRole("heading", { name: T.senderTitle }).waitFor({ timeout: 10000 });
  const text = await card.textContent();
  if (expect === "platform") {
    check(
      text.includes(T.platform) && text.includes(lang === "en" ? seed.names.A[1] : seed.names.A[0]),
      `${lang}: A's channel page says Protocol's number sends for A, naming A`,
      text.slice(0, 120),
    );
    check(text.includes(T.limits), `${lang}: it shows today's and this month's use against the limits`, text.slice(-160));
    check(text.includes(T.ownWins), `${lang}: it says A's own number would win if connected`);
    check(/\+966520998999/.test(text), `${lang}: it shows the shared number`);
  } else if (expect === "own") {
    check(text.includes(T.own) && !text.includes(T.platform), `${lang}: C's channel page says C's own number sends`, text.slice(0, 120));
  } else {
    check(text.includes(T.none), `${lang}: B's channel page says no number sends yet`, text.slice(0, 120));
  }
  await shot(page, `${lang}-${expect}-channels.png`);
  if (expect === "platform") {
    await page.goto(`${BASE}/e/${seed.event}/invitations`);
    await page.getByText(T.sendVia).first().waitFor({ timeout: 20000 });
    check(true, `${lang}: the Invitations page says these invitations go from Protocol's number`);
    await shot(page, `${lang}-platform-invitations.png`);
    await page.goto(`${BASE}/console/whatsapp`);
    await page.waitForLoadState("networkidle");
    const api = await page.evaluate(async () => (await fetch("/api/console/whatsapp")).status);
    const shown = await page.getByRole("heading", { name: T.title, level: 1 }).count();
    check(api === 403 && shown === 0, `${lang}: A's admin gets no console WhatsApp tab (the API answers 403)`, `${api} ${shown}`);
  }
  await ctx.close();
}

(async () => {
  const browser = await playwright.webkit.launch();
  try {
    await consoleTab(browser, "ar", true);
    await channelPage(browser, "adminA", "ar", "platform");
    await channelPage(browser, "adminB", "ar", "none");
    await channelPage(browser, "adminC", "ar", "own");
    await consoleTab(browser, "en", false);
    await channelPage(browser, "adminA", "en", "platform");
    await channelPage(browser, "adminC", "en", "own");
  } catch (e) {
    check(false, "walkthrough stopped", e.message.split("\n")[0]);
  } finally {
    await browser.close();
  }
  check(problems.length === 0, "no page errors", problems.join(" | "));
  end();
})();
