const fs = require("node:fs");
const path = require("node:path");
const playwright = require(process.env.PLAYWRIGHT || "playwright");

const DESK = { viewport: { width: 1440, height: 900 } };
const PHONE = playwright.devices["iPhone 15"];
const DEVICE_OF = { chromium: DESK, webkit: PHONE };
const localeOf = (lang) => (lang === "en" ? "en-GB" : "ar-SA");

let cutReads = 0;
const cutByNavigation = (message) => {
  if (!/due to access control checks/.test(message)) return false;
  cutReads++;
  return true;
};
process.on("exit", () => {
  if (cutReads) console.log(`NOTE  WebKit fetches dropped by navigating away, not counted as page errors: ${cutReads}`);
});

async function openContext(browser, { device = PHONE, lang = "ar", base, cookies, pinLanguage = false, ...more } = {}) {
  const ctx = await browser.newContext({ ...device, locale: localeOf(lang), timezoneId: "Asia/Riyadh", ...more });
  if (cookies) await ctx.addCookies(cookies.map((c) => ({ ...c, url: base })));
  if (pinLanguage) await ctx.addInitScript((language) => localStorage.setItem("protocol:lang", language), lang);
  return ctx;
}

function watchErrors(page, problems, label = "") {
  const prefix = label ? `${label} ` : "";
  page.on("pageerror", (e) => cutByNavigation(e.message) || problems.push(`${prefix}page error: ${e.message}`));
}

function outDir(value) {
  if (!value) throw new Error("the screenshot folder is the first argument");
  fs.mkdirSync(value, { recursive: true });
  return value;
}

const shooter =
  (out) =>
  (page, name, fullPage = false) =>
    page.screenshot({ path: path.join(out, name.endsWith(".png") ? name : `${name}.png`), fullPage }).catch(() => null);

const readSeed = () => JSON.parse(fs.readFileSync(0, "utf8"));

module.exports = { playwright, DESK, PHONE, DEVICE_OF, localeOf, cutByNavigation, openContext, watchErrors, outDir, shooter, readSeed };
