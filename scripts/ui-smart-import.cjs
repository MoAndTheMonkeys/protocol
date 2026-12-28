const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { finishSignInInBrowser } = require("./lib/totp.cjs");
const { playwright, PHONE, openContext, watchErrors, outDir, shooter } = require("./lib/browser.cjs");
const { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, runId, signUp } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { openColumns, showAllRows } = require("./lib/importScreen.cjs");

const BASE = localBase(process.env.BASE);
const messy = process.argv[3];
if (!messy) throw new Error("usage: ui-smart-import.cjs <out dir> <messy.xlsx>");
const out = outDir(process.argv[2]);
const snap = shooter(out);
const RUN = runId();
const sql = localSql(BASE);
const { check, note, end } = proofs();
const problems = [];
const SETTLE_MS = 500;
const PLAYWRIGHT_STYLESHEET_REFUSAL = /Refused to apply a stylesheet/;
let contexts = 0;
let cspNoise = 0;

async function admin(key, orgName) {
  const client = new Client(BASE);
  const { email, password } = await signUp(client, `ui-smart-${RUN}-${key}@check.example`, "منى (تجريبي)");
  const org = `org_uis_${RUN}_${key}`;
  await makeOrganisation(sql, { id: org, name: orgName, slug: `uis-${RUN}-${key}`, members: [{ email, role: "admin" }] });
  if ((await client.call("POST", "/api/auth/sign-in/email", { email, password })).status !== 200) throw new Error("sign-in failed");
  const totpKey = await enrolAuthenticator(client, password);
  return { email, password, client, org, totpKey };
}

function sharedStrings(file) {
  try {
    return execFileSync("unzip", ["-p", file, "xl/sharedStrings.xml"], { encoding: "utf8" });
  } catch {
    return execFileSync("unzip", ["-p", file], { encoding: "utf8" });
  }
}

const guestCount = async (eventId) =>
  (await sql(`SELECT count(*) FROM guest WHERE event_id = '${eventId}' AND deleted_at IS NULL`))[0][0][0];

(async () => {
  const browser = await playwright.webkit.launch();
  const made = { orgs: [], emails: [] };
  async function context(label) {
    const ctx = await openContext(browser, {
      device: PHONE,
      lang: "ar",
      acceptDownloads: true,
      extraHTTPHeaders: { "cf-connecting-ip": `127.0.6.${++contexts}` },
    });
    const page = await ctx.newPage();
    watchErrors(page, problems, label);
    page.on("console", (m) => {
      if (m.type() !== "error" || /status of 4\d\d|status of 50\d/.test(m.text())) return;
      if (PLAYWRIGHT_STYLESHEET_REFUSAL.test(m.text())) {
        cspNoise++;
        return;
      }
      problems.push(`${label} console: ${m.text().slice(0, 200)}`);
    });
    return page;
  }
  async function signIn(page, who) {
    await page.goto(BASE + "/");
    await page.fill("input[type=email]", who.email);
    await page.fill("input[type=password]", who.password);
    await page.click("form button.btn.primary");
    await finishSignInInBrowser(page, who.totpKey);
  }
  const shot = async (page, name, full = false) => {
    await page.waitForTimeout(SETTLE_MS);
    await snap(page, name, full);
  };
  const btn = (page, name) => page.getByRole("button", { name, exact: true });
  const dir = (page) => page.evaluate(() => `${document.documentElement.lang}/${document.documentElement.dir}`);
  const upload = (page, file) => page.locator("input[type=file]").first().setInputFiles(file);
  const failCsv = path.join(out, "fallback.csv");
  fs.writeFileSync(
    failCsv,
    "﻿م,الاسم والمنصب,الجوال\n1,معالي فهد الافتراضي FAKE_ERROR - نائب الرئيس,0521230001\n2,سعادة ناصر التوضيحي وسعادة سلطان التخيلي,0521230002\n3,د. منيرة الكرتوني - مديرة,0521230003\n",
    "utf8",
  );

  try {
    const a = await admin("main", "جهة تجريبية للاستيراد الذكي");
    made.orgs.push(a.org);
    made.emails.push(a.email);
    await a.client.call("PUT", "/api/branding", {
      nameAr: "دار الاستيراد (تجريبي)",
      nameEn: "Import House (test)",
      primary: "#0F5C4D",
      secondary: "#B08D57",
      assistantEnabled: false,
    });
    const ev = await a.client.call("POST", "/api/events", {
      nameAr: "حفل الاستيراد الذكي (تجريبي)",
      startsOn: "2026-12-31",
      venue: "قاعة تجريبية",
      sessions: ["الحفل", "العشاء"],
      categories: [{ name: "كبار الشخصيات" }, { name: "الوفود" }, { name: "الضيوف" }],
    });
    if (ev.status !== 201) throw new Error(`create event: ${ev.status}`);
    const eventId = ev.data.event?.id ?? ev.data.id;

    const page = await context("admin");
    await signIn(page, a);

    await page.goto(BASE + "/setup");
    const sw = page.getByLabel(/الذكاء الاصطناعي في الاستيراد/);
    await sw.waitFor({ timeout: 15000 });
    check(!(await sw.isChecked()), "Setup: AI for imports is off by default", await dir(page));
    await page.locator("details.ai-details summary").click();
    await page.locator("details.ai-details").scrollIntoViewIfNeeded();
    const what = await page.locator("ul.ai-what").innerText();
    check(
      /خارج المملكة/.test(what) &&
        /الأسماء والمناصب والملاحظات وغيرها/.test(what) &&
        /لا يُخفى قبل الإرسال إلا البريد والأرقام التي فيها تسع خانات أو أكثر/.test(what) &&
        /Anthropic/.test(what),
      "Setup: the screen says what leaves the app and where it goes",
    );
    await shot(page, "01-setup-switch-off-ar");
    await sw.check();
    await page.getByRole("button", { name: "حفظ", exact: true }).last().click();
    await page.getByText("تم الحفظ").first().waitFor({ timeout: 10000 });
    const on = await sql(`SELECT import_ai_enabled FROM branding WHERE org_id = '${a.org}'`);
    check(on[0]?.[0]?.[0] === 1, "Setup: the admin turns it on and it is saved");
    await shot(page, "02-setup-switch-on-ar");

    await page.goto(`${BASE}/e/${eventId}/import`);
    await upload(page, messy);
    await page.locator(".smart-bar .notice.ok").waitFor({ timeout: 20000 });
    const mapped = await page.locator(".smart-bar .notice.ok").innerText();
    check(
      /العناوين في الصف 4/.test(mapped) && /عناوين الأقسام/.test(mapped),
      "Import: AI set the mapping (header row 4, sections as categories)",
      mapped.slice(0, 90),
    );
    await openColumns(page);
    const nameSel = await page.locator(".import-mapping select").nth(1).inputValue();
    check(nameSel === "name", "Import: the combined name column maps to the name", nameSel);
    await shot(page, "03-mapping-ai-ar");
    await shot(page, "03b-mapping-ai-ar-full", true);

    await page.locator(".smart-tidy button").click();
    await page.locator(".smart-review").waitFor({ timeout: 30000 });
    const items = page.locator(".smart-item");
    const n = await items.count();
    check(n > 0, "Tidy: suggestions listed row by row", `${n} rows`);
    const firstText = await items.first().innerText();
    check(/كما في الملف/.test(firstText) && /الاقتراح/.test(firstText), "Tidy: each row shows old beside new");
    const split = await page.locator(".smart-item", { hasText: "شخصان في خلية واحدة" }).count();
    check(split >= 2, "Tidy: cells with two people are proposed as two", `${split}`);
    await page.locator(".smart-review").scrollIntoViewIfNeeded();
    await shot(page, "04-tidy-review-ar");
    const countNew = async () => Number((await page.locator(".import-filter button.new").innerText()).match(/\d+/)?.[0] ?? -1);
    const nameCells = async () => page.locator("table.data").last().locator("tbody td:nth-child(3) b").allInnerTexts();
    await showAllRows(page);
    const allIn = await countNew();
    const pairRow = page.locator(".smart-item", { hasText: "شخصان في خلية واحدة" }).first();
    check(
      (await pairRow.getByRole("button", { name: "مرفوض" }).getAttribute("aria-pressed")) === "true",
      "Tidy: a pair the model was not sure of waits for the person (not taken by default)",
    );
    await pairRow.getByRole("button", { name: "مقبول" }).click();
    const plusOne = await countNew();
    await pairRow.scrollIntoViewIfNeeded();
    await shot(page, "05-tidy-accept-pair-ar");
    await pairRow.getByRole("button", { name: "مرفوض" }).click();
    const back = await countNew();
    check(
      plusOne === allIn + 1 && back === allIn,
      "Tidy: accepting a pair adds the second person; rejecting it keeps the row as in the sheet",
      `${allIn}, ${plusOne}, ${back}`,
    );
    await btn(page, "رفض الكل").click();
    const ruled = await nameCells();
    await btn(page, "قبول الكل").click();
    const backIn = await countNew();
    const tidied = await nameCells();
    check(
      ruled.some((x) => / - |، |\//.test(x)) && !tidied.some((x) => / - |، |\//.test(x)) && backIn === allIn + 2,
      "Tidy: reject all shows the rules' read (positions inside names); accept all shows the suggestions (and both pairs)",
      `${ruled.length} then ${tidied.length} rows, ${backIn} new`,
    );
    const previewNames = await nameCells();
    check(
      previewNames.length > 0 && previewNames.every((x) => !/^(معالي|سعادة|صاحب السمو|الدكتور|المهندس|الأستاذ)\s/.test(x)),
      "Tidy: names in the preview carry no titles",
    );

    const [download] = await Promise.all([page.waitForEvent("download"), btn(page, "تنزيل الملف المرتب بنموذجنا").click()]);
    const file = path.join(out, "tidied.xlsx");
    await download.saveAs(file);
    const strings = sharedStrings(file);
    check(
      ["اللقب", "الاسم", "المنصب", "الجهة", "الجوال", "الفئة", "المقاعد"].every((h) => strings.includes(h)) &&
        strings.includes("كبار الشخصيات"),
      "Download: the tidied sheet has our template's Arabic headers and the event's categories",
      download.suggestedFilename(),
    );

    const commit = page.locator(".row-actions .btn.primary").last();
    await commit.click();
    await page.getByText(/تم استيراد \d+ ضيف/).waitFor({ timeout: 20000 });
    const added = await guestCount(eventId);
    check(added === backIn, "Import: the accepted rows are written only at commit", `${added} guests`);
    await shot(page, "06-import-done-ar");
    await btn(page, "التراجع عن الاستيراد").click();
    await page.getByText(/أزيل \d+ ضيف/).waitFor({ timeout: 15000 });
    check((await guestCount(eventId)) === 0, "Undo: the AI-tidied import is removed whole");
    await shot(page, "07-import-undone-ar");

    let answerConfig;
    const configHeld = new Promise((done) => (answerConfig = done));
    await page.route("**/api/config", async (route) => {
      await configHeld;
      await route.continue();
    });
    await page.goto(`${BASE}/e/${eventId}/import`);
    await upload(page, failCsv);
    await page.locator("table.data").first().waitFor({ timeout: 20000 });
    check(
      (await page.locator(".smart-bar .notice.warn").count()) === 0,
      "Slow start: the file opens before the app knows whether AI is on",
    );
    answerConfig();
    await page.locator(".smart-bar .notice.warn").waitFor({ timeout: 20000 });
    await page.unroute("**/api/config");
    const why = await page.locator(".smart-bar .notice.warn").innerText();
    check(/خدمة الذكاء الاصطناعي غير متاحة الآن، فيظهر الربط المعتاد/.test(why), "Fallback: the usual mapping with a one-line reason", why);
    check(await page.locator("table.data").first().isVisible(), "Fallback: the mapping and preview still work");
    await shot(page, "08-fallback-ar");

    await page.evaluate(() => localStorage.setItem("protocol:lang", "en"));
    await page.goto(`${BASE}/e/${eventId}/import`);
    await page.waitForFunction(() => document.documentElement.dir === "ltr", null, { timeout: 15000 });
    await upload(page, messy);
    await page.locator(".smart-bar .notice.ok").waitFor({ timeout: 20000 });
    check(
      /AI set the mapping: headers in row 4/.test(await page.locator(".smart-bar .notice.ok").innerText()),
      "English: the mapping line",
      await dir(page),
    );
    await shot(page, "09-mapping-ai-en");
    await page.locator(".smart-tidy button").click();
    await page.locator(".smart-review").waitFor({ timeout: 30000 });
    check(/AI suggestions/.test(await page.locator(".smart-review").innerText()), "English: the review");
    await page.locator(".smart-review").scrollIntoViewIfNeeded();
    await shot(page, "10-tidy-review-en");
    await page.goto(`${BASE}/e/${eventId}/import`);
    await upload(page, failCsv);
    await page.locator(".smart-bar .notice.warn").waitFor({ timeout: 20000 });
    check(/the usual mapping is shown/.test(await page.locator(".smart-bar .notice.warn").innerText()), "English: the fallback line");
    await shot(page, "11-fallback-en");
    await page.goto(BASE + "/setup");
    await page.locator("details.ai-details summary").click();
    check(/outside Saudi Arabia/.test(await page.locator("ul.ai-what").innerText()), "English: Setup says what leaves and where");
    await shot(page, "12-setup-en");
    await page.evaluate(() => localStorage.removeItem("protocol:lang"));
    await page.context().close();

    const b = await admin("off", "جهة تجريبية بلا ذكاء");
    made.orgs.push(b.org);
    made.emails.push(b.email);
    const evB = await b.client.call("POST", "/api/events", {
      nameAr: "حفل بلا ذكاء (تجريبي)",
      startsOn: "2026-12-31",
      venue: "قاعة",
      sessions: ["الحفل"],
      categories: [{ name: "كبار الشخصيات" }],
    });
    const pageB = await context("off");
    await signIn(pageB, b);
    await pageB.goto(`${BASE}/e/${evB.data.event?.id ?? evB.data.id}/import`);
    await upload(pageB, messy);
    await pageB.locator("#ai-read .smart-off").waitFor({ timeout: 15000 });
    check(
      /غير مفعلة لجهتكم/.test(await pageB.locator("#ai-read .smart-off").innerText()) &&
        (await pageB.locator("#ai-read button").count()) === 0,
      "Switch off: the usual mapping, one line saying why, no AI buttons",
    );
    const logged = await sql(`SELECT count(*) FROM assistant_request WHERE org_id = '${b.org}'`);
    check(logged[0][0][0] === 0, "Switch off: nothing was sent");
    await shot(pageB, "13-switch-off-ar");
    await pageB.context().close();
  } catch (e) {
    check(false, "walkthrough stopped", e.message.slice(0, 300));
  } finally {
    await browser.close();
    for (const org of made.orgs)
      await sql(
        `DELETE FROM guest WHERE org_id='${org}'; DELETE FROM assistant_request WHERE org_id='${org}'; DELETE FROM organization WHERE id='${org}';`,
      ).catch(() => {});
    for (const email of made.emails) await sql(`DELETE FROM "user" WHERE email='${email}'`).catch(() => {});
  }
  for (const p of problems) check(false, "browser", p);
  note(`WebKit's style-src messages for Playwright's own stylesheet: ${cspNoise}`);
  end();
})();
