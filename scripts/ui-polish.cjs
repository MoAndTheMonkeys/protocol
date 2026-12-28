const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { playwright, PHONE, openContext, watchErrors, outDir, shooter } = require("./lib/browser.cjs");
const { localBase, localSql, Client, signUp, makeOrganisation, enrolAuthenticator, runId } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { finishSignInInBrowser, totp } = require("./lib/totp.cjs");
const { pickFromMenu } = require("./lib/guests.cjs");

const BASE = localBase(process.env.BASE);
const out = outDir(process.argv[2]);
const RUN = runId();
const OWNER = "owner@polish-check.test";
const sql = localSql(BASE);
const snap = shooter(out);
const { check, note, end } = proofs();
const problems = [];

async function person(email) {
  const client = new Client(BASE);
  const { password } = await signUp(client, email, "منى (تجريبي)");
  return { email, password, client };
}

async function admin(key, orgName) {
  const who = await person(`ui-${RUN}-${key}@check.example`);
  const org = `org_uip_${RUN}_${key}`;
  await makeOrganisation(sql, {
    id: org,
    name: orgName,
    slug: `uip-${RUN}-${key}`,
    members: [{ email: who.email, role: "admin", memberId: `mem_uip_${RUN}_${key}` }],
  });
  if ((await who.client.call("POST", "/api/auth/sign-in/email", { email: who.email, password: who.password })).status !== 200)
    throw new Error("sign-in failed");
  return { ...who, org, totpKey: await enrolAuthenticator(who.client, who.password) };
}

function zipTexts(buf) {
  const files = {};
  let i = 0;
  while (i + 30 <= buf.length && buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8);
    const size = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const extra = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + nameLen).toString();
    const start = i + 30 + nameLen + extra;
    const data = buf.subarray(start, start + size);
    files[name] = (method === 8 ? zlib.inflateRawSync(data) : data).toString("utf8");
    i = start + size;
  }
  return files;
}

const FAKE_PROPOSAL = {
  honorific: "",
  position: "منصب تجريبي",
  entity: "جهة تجريبية",
  sourceTitle: "مصدر تجريبي",
};

(async () => {
  const browser = await playwright.webkit.launch();
  let nextIp = 10;
  async function context(label) {
    const ctx = await openContext(browser, {
      device: PHONE,
      acceptDownloads: true,
      extraHTTPHeaders: { "cf-connecting-ip": `127.0.4.${nextIp++}` },
    });
    const page = await ctx.newPage();
    watchErrors(page, problems, label);
    page.on("console", (m) => {
      if (m.type() === "error" && !/status of 4\d\d/.test(m.text())) problems.push(`${label} console: ${m.text().slice(0, 200)}`);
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
    await page.waitForTimeout(600);
    await snap(page, name, full);
  };
  const api = async (page, method, url, body) => {
    const r = await page.request.fetch(BASE + url, {
      method,
      headers: { origin: BASE, "content-type": "application/json" },
      data: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status(), data: await r.json().catch(() => null) };
  };
  const btn = (page, name) => page.getByRole("button", { name, exact: true });
  const dir = (page) => page.evaluate(() => `${document.documentElement.lang}/${document.documentElement.dir}`);
  const waitForDir = (page, value) => page.waitForFunction((d) => document.documentElement.dir === d, value, { timeout: 15000 });

  try {
    {
      const page = await context("signin");
      await page.goto(BASE + "/");
      await page.locator("input[type=email]").waitFor();
      check((await dir(page)) === "ar/rtl", "the sign-in card opens in Arabic, right to left", await dir(page));
      await shot(page, "01-signin-ar");
      await page.getByRole("button", { name: "عرض التطبيق بالإنجليزية" }).click();
      await waitForDir(page, "ltr");
      await page.getByText("Sign in", { exact: true }).first().waitFor();
      check((await dir(page)) === "en/ltr", "the English switch turns the card to English, left to right", await dir(page));
      await shot(page, "02-signin-en");
      await page.getByRole("button", { name: "Show the app in Arabic" }).click();
      await waitForDir(page, "rtl");
      check(true, "and back to Arabic");
      await page.context().close();
    }

    {
      await sql(`DELETE FROM "user" WHERE email = '${OWNER}'`);
      const owner = await person(OWNER);
      await sql(`UPDATE "user" SET email_verified = 1 WHERE email = '${OWNER}'`);
      const page = await context("console");
      await signIn(page, { ...owner, totpKey: null });
      await page.getByText("لوحة المنصة تحتاج خطوة ثانية").waitFor({ timeout: 15000 });
      const shut = await api(page, "GET", "/api/console/me");
      check(
        page.url().endsWith("/console") && shut.status === 403 && shut.data?.error === "two_factor_required",
        "our team's owner meets the authenticator set-up before the console",
        `${shut.status} ${shut.data?.error}`,
      );
      await shot(page, "03-console-enrol");
      await btn(page, "ابدأ الإعداد").click();
      const pw = page.locator("input[type=password]");
      if (
        await pw.waitFor({ timeout: 4000 }).then(
          () => true,
          () => false,
        )
      ) {
        await pw.fill(owner.password);
        await btn(page, "ابدأ الإعداد").click();
      }
      const secret = (await page.locator("code.secret").innerText({ timeout: 10000 })).replace(/\s/g, "");
      if (Date.now() % 30000 > 27000) await page.waitForTimeout(30000 - (Date.now() % 30000) + 300);
      await page.locator("input[autocomplete=one-time-code]").fill(totp(secret));
      await btn(page, "تحقق").click();
      await btn(page, "متابعة").click({ timeout: 10000 });
      await page.waitForURL("**/console", { timeout: 15000 });
      await page
        .getByRole("heading", { name: "لوحة المنصة" })
        .first()
        .waitFor({ timeout: 15000 })
        .catch(() => null);
      const open = await api(page, "GET", "/api/console/me");
      check(open.status === 200, "after the code, the console opens", String(open.status));
      await shot(page, "04-console-open");
      await page.evaluate(() => localStorage.setItem("protocol:lang", "en"));
      await page.reload();
      await waitForDir(page, "ltr");
      await page
        .getByText("Platform console")
        .first()
        .waitFor({ timeout: 10000 })
        .catch(() => null);
      check((await page.locator("body").innerText()).includes("Platform console"), "the console in English", await dir(page));
      await shot(page, "05-console-en");
      await page.context().close();
    }

    {
      const w = await admin("wizard", "جهة تجريبية للمعالج");
      const page = await context("wizard");
      await signIn(page, w);
      await page.getByText("الخطوة 1 من 3").waitFor({ timeout: 15000 });
      const help = page.locator("button.helpbtn");
      check(await help.isVisible(), "the wizard shows a help button", page.url());
      await shot(page, "06-wizard-help");
      await help.click();
      await page.waitForTimeout(800);
      check((await help.getAttribute("aria-expanded")) === "true", "the help button opens the support chat in the wizard");
      await shot(page, "07-wizard-help-open");
      await page.context().close();
    }

    const a = await admin("main", "جهة تجريبية للتحسينات");
    const brand = await a.client.call("PUT", "/api/branding", {
      nameAr: "دار التحسينات (تجريبي)",
      nameEn: "Polish House (test)",
      primary: "#0F5C4D",
      secondary: "#B08D57",
      assistantEnabled: true,
    });
    if (brand.status !== 200) problems.push(`branding answered ${brand.status} ${JSON.stringify(brand.data)}`);
    const side = (
      await a.client.call("POST", "/api/library/details", {
        labelAr: "الطرف",
        labelEn: "Side",
        kind: "choice",
        choices: ["أهل العريس", "أهل العروس"],
      })
    ).data?.detail;
    const ev = await a.client.call("POST", "/api/events", {
      nameAr: "حفل التحسينات (تجريبي)",
      startsOn: "2026-12-31",
      venue: "قاعة تجريبية",
      sessions: ["الاستقبال", "الحفل", "العشاء"],
      categories: [{ name: "كبار الشخصيات" }, { name: "الرعاة" }],
      details: [side.id],
    });
    if (ev.status !== 201) throw new Error(`create event: ${ev.status}`);
    const eventId = ev.data.id;
    await sql(`UPDATE event SET name_en = 'Polish gala (test)' WHERE id = '${eventId}' AND org_id = '${a.org}'`);
    const cfg0 = (await a.client.call("GET", `/api/events/${eventId}/config`)).data;
    const sess = Object.fromEntries((cfg0?.sessions ?? []).map((x) => [x.name, x.id]));
    const was = (cfg0?.sessions ?? []).find((x) => x.name === "الحفل");
    await a.client.call("PATCH", `/api/events/${eventId}/sessions/${sess["الحفل"]}`, {
      name: "الحفل",
      startsAt: "20:00",
      base: { name: "الحفل", startsAt: was?.startsAt ?? null },
    });
    const types = (await a.client.call("GET", `/api/events/${eventId}`)).data?.event?.types ?? [];
    const vip = types.find((x) => x.name === "كبار الشخصيات")?.id;
    for (const [i, g] of [
      ["ضيف تجريبي أول", "الاستقبال", "أهل العروس"],
      ["ضيف تجريبي ثان", "العشاء", "أهل العريس"],
      ["ضيف تجريبي ثالث", null, null],
    ].entries()) {
      await a.client.call("POST", `/api/events/${eventId}/guests`, {
        name: g[0],
        typeId: i < 2 ? vip : null,
        sessionId: g[1] ? sess[g[1]] : null,
        phone: `05200002${String(i).padStart(2, "0")}`,
        ...(g[2] ? { details: { [side.id]: g[2] } } : {}),
      });
    }
    const gone = (await a.client.call("POST", "/api/events", { nameAr: "فعالية محذوفة (تجريبي)", startsOn: "2026-12-20" })).data?.id;
    await a.client.call("DELETE", `/api/events/${gone}`);

    const page = await context("main");
    await signIn(page, a);

    await page.goto(`${BASE}/events`);
    await page.getByRole("button", { name: "إجراءات أخرى", exact: true }).click();
    await page.getByRole("menuitem", { name: "الفعاليات المحذوفة" }).click();
    const list = page.locator("section.deleted-events");
    await list.getByText("فعالية محذوفة (تجريبي)").waitFor({ timeout: 10000 });
    const listText = await list.innerText();
    check(
      listText.includes("استعادة الفعالية المحذوفة مع ضيوفها خلال 30 يوما") && /المدة المتبقية: (30|29) يوما/.test(listText),
      "the deleted events list says the 30 days and what is left",
      listText.split("\n").slice(0, 4).join(" | "),
    );
    await shot(page, "08-deleted-events", true);
    await list.getByRole("button", { name: "استعادة" }).first().click();
    await page.getByText("استعيدت «فعالية محذوفة (تجريبي)»").waitFor({ timeout: 10000 });
    const back = (await api(page, "GET", "/api/events")).data?.events?.some((x) => x.id === gone);
    check(back, "restore brings the event back to the list");
    await shot(page, "09-deleted-restored", true);

    const config = async () => (await api(page, "GET", `/api/events/${eventId}/config`)).data;
    await page.evaluate((id) => localStorage.setItem("protocol:lastEvent", id), eventId);
    await page.goto(`${BASE}/settings/sessions`);
    await page.getByText("الاستقبال", { exact: true }).waitFor({ timeout: 10000 });
    await shot(page, "10-settings-sessions", true);
    await page.getByPlaceholder("جلسة جديدة، مثل: العشاء").fill("الحفل اللاحق");
    await page.locator(".addrow input[type=time]").fill("23:00");
    await btn(page, "أضف").click();
    await page.getByText("حفظت «الحفل اللاحق»").waitFor({ timeout: 10000 });
    let cfg = await config();
    const late = cfg?.sessions?.find((x) => x.name === "الحفل اللاحق");
    check(late?.startsAt === "23:00" && cfg.sessions.at(-1)?.id === late.id, "a session is added with its time, at the end");
    await btn(page, "ترتيب القائمة").click();
    await page.locator(".libitem", { hasText: "الحفل اللاحق" }).getByRole("button", { name: "أعلى" }).click();
    await page.waitForTimeout(900);
    cfg = await config();
    const order = [...(cfg?.sessions ?? [])].sort((x, y) => x.sort - y.sort).map((x) => x.name);
    check(order.join("،") === "الاستقبال،الحفل،الحفل اللاحق،العشاء", "the up arrow moves it one place", order.join("، "));
    await btn(page, "تم الترتيب").click();
    await page.locator(".lib-open", { hasText: "العشاء" }).click();
    const editor = page.getByRole("form", { name: "تعديل الجلسة" });
    await editor.waitFor();
    check(
      await editor.getByRole("button", { name: "حذف الجلسة" }).isDisabled(),
      "a session with a guest cannot be removed (the button is off and says why)",
    );
    await shot(page, "11-session-editor-in-use");
    await editor.locator("label.field input").first().fill("العشاء الرسمي");
    await editor.getByRole("button", { name: "حفظ" }).click();
    await page.getByText("حفظت «العشاء الرسمي»").waitFor({ timeout: 10000 });
    const renamed = (await api(page, "GET", `/api/events/${eventId}`)).data?.event?.sessions?.some((x) => x.name === "العشاء الرسمي");
    check(renamed, "a session is renamed, and the event shows the new name");
    await page.locator(".lib-open", { hasText: "الحفل اللاحق" }).click();
    await editor.getByRole("button", { name: "حذف الجلسة" }).click();
    await page.getByText("حذفت «الحفل اللاحق»").waitFor({ timeout: 10000 });
    cfg = await config();
    check(!cfg?.sessions?.some((x) => x.name === "الحفل اللاحق"), "an empty session is removed");
    await page.locator("label.switch", { hasText: "يختار الضيف جلسته" }).locator("input").click();
    await page.getByText("يختار الضيوف جلساتهم الآن في صفحة الرد").waitFor({ timeout: 10000 });
    cfg = await config();
    check(cfg?.answerSessions === true, "the event manager switches on choosing a session on the answer page");
    await shot(page, "12-settings-sessions-done", true);

    await page.goto(`${BASE}/e/${eventId}`);
    await pickFromMenu(page, "تصدير Excel");
    await page.getByRole("dialog").waitFor();
    await shot(page, "13-export-sheet");
    const [dl] = await Promise.all([
      page.waitForEvent("download", { timeout: 20000 }),
      page.getByRole("dialog").getByRole("button", { name: "بدون أرقام الجوال والبريد" }).click(),
    ]);
    const xlsxPath = path.join(out, "export-check.xlsx");
    await dl.saveAs(xlsxPath);
    const files = zipTexts(fs.readFileSync(xlsxPath));
    const sheetXml = Object.entries(files)
      .filter(([n]) => /^xl\/(worksheets\/sheet1|sharedStrings)\.xml$/.test(n))
      .map(([, v]) => v)
      .join("\n");
    check(
      sheetXml.includes("الطرف") && sheetXml.includes("أهل العروس") && !sheetXml.includes("0520000200"),
      "the downloaded Excel has a column for the event's detail, with values, and no phones",
      `${Object.keys(files).length} parts`,
    );
    fs.rmSync(xlsxPath);

    await a.client.call("PATCH", `/api/library/details/${side.id}`, { required: true });
    await page.route("**/api/assistant/find", (r) =>
      r.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          requestId: "req_fake",
          summary: "اقتراح تجريبي",
          costUsd: 0,
          proposals: [
            { ...FAKE_PROPOSAL, name: "اسم مقترح أول (تجريبي)", sourceUrl: "https://example.org/one", sourceDate: "2026-11-01" },
            { ...FAKE_PROPOSAL, name: "اسم مقترح ثان (تجريبي)", sourceUrl: "https://example.org/two", sourceDate: "2026-11-02" },
          ],
        }),
      }),
    );
    await page.route("**/api/assistant/req_fake/accepted", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' }),
    );
    await page.goto(`${BASE}/e/${eventId}/assistant`);
    await page.locator("main textarea").fill("ضيوف تجريبيون من جهة تجريبية");
    await btn(page, "ابحث واقترح").click();
    await page.getByText("تفاصيل إلزامية في هذه الفعالية").waitFor({ timeout: 10000 });
    const addBtn = page.getByRole("button", { name: "إضافة ضيفين إلى القائمة" });
    check(
      (await addBtn.isDisabled()) && (await page.getByText("أكمل قبل الإضافة: الطرف").isVisible()),
      "with a required detail, the assistant asks for it and keeps add off until it is given",
    );
    await shot(page, "14-assistant-required", true);
    await page.locator("main select").last().selectOption("أهل العريس");
    check(await addBtn.isEnabled(), "once chosen, add is on");
    await addBtn.click();
    await page.waitForTimeout(1500);
    const added =
      (await api(page, "GET", `/api/events/${eventId}/guests`)).data?.guests?.filter((g) => g.name.startsWith("اسم مقترح")) ?? [];
    check(
      added.length === 2 && added.every((g) => g.details?.[side.id] === "أهل العريس"),
      "both are added with the detail chosen",
      String(added.length),
    );
    await shot(page, "15-assistant-added", true);
    await page.unroute("**/api/assistant/find");

    await page.evaluate(() => localStorage.setItem("protocol:lang", "en"));
    await page.goto(`${BASE}/e/${eventId}`);
    await waitForDir(page, "ltr");
    const pageHeadingNotTheClosedMenu = page.getByRole("heading", { name: "Guest list" });
    await pageHeadingNotTheClosedMenu.waitFor({ timeout: 10000 });
    const guestsText = await page.locator("main").innerText();
    check(
      (await dir(page)) === "en/ltr" && guestsText.includes("VIPs") && guestsText.includes("Polish gala (test)"),
      "in English the guest list is left to right, with the event's and categories' English names",
      await dir(page),
    );
    await shot(page, "16-en-guest-list", true);
    await btn(page, "Menu").click();
    await page.waitForTimeout(500);
    await shot(page, "17-en-menu");
    await page.keyboard.press("Escape");
    await page.goto(`${BASE}/events`);
    await page
      .getByRole("button", { name: "More actions", exact: true })
      .waitFor({ timeout: 10000 })
      .catch(() => null);
    await shot(page, "18-en-events", true);
    await page.goto(`${BASE}/settings/categories`);
    await page
      .getByText("VIPs", { exact: true })
      .first()
      .waitFor({ timeout: 10000 })
      .catch(() => null);
    const libText = await page.locator("main").innerText();
    check(libText.includes("VIPs") || libText.includes("Sponsors"), "settings in English show the categories' English names");
    await shot(page, "19-en-settings-categories", true);
    await page.goto(`${BASE}/settings/sessions`);
    await page.waitForTimeout(800);
    check((await page.locator("main").innerText()).includes("Guests choose their session"), "the sessions page in English");
    await shot(page, "20-en-settings-sessions", true);
    await page.goto(`${BASE}/e/${eventId}/dashboard`);
    await page.waitForTimeout(1200);
    await shot(page, "21-en-dashboard", true);
    const arabicLeft = await page.evaluate(() => {
      const text = document.querySelector("main")?.innerText ?? "";
      return (text.match(/[؀-ۿ]+/g) ?? []).filter(
        (w) => !/^(ضيف|تجريبي|أول|ثان|ثالث|اسم|مقترح|الاستقبال|الحفل|العشاء|الرسمي|أهل|العريس|العروس|الطرف|كبار|الشخصيات|الرعاة)$/.test(w),
      );
    });
    check(
      arabicLeft.length === 0,
      "the English dashboard has no Arabic labels (only the guests' and sessions' own names)",
      arabicLeft.slice(0, 8).join(" "),
    );
    await page.goto(`${BASE}/people`);
    await page.getByText("ضيف تجريبي أول").first().waitFor({ timeout: 10000 });
    await shot(page, "21b-en-people", true);
    await page.getByText("ضيف تجريبي أول").first().click();
    await page.getByText("Their history with you").waitFor({ timeout: 10000 });
    const personText = await page.locator("main").innerText();
    check(
      personText.includes("Polish gala (test)") && personText.includes("VIPs"),
      "in English a person's page shows the event's and category's English names",
    );
    await shot(page, "21c-en-person", true);
    await page.evaluate(() => localStorage.removeItem("protocol:lang"));

    const guest = (
      await a.client.call("POST", `/api/events/${eventId}/guests`, {
        name: "ضيف صفحة الرد (تجريبي)",
        seats: 2,
        details: { [side.id]: "أهل العروس" },
      })
    ).data?.guest;
    if (!guest) throw new Error("the answer page's guest was not added");
    const token = crypto.randomBytes(24).toString("base64url");
    await sql(
      `INSERT INTO answer_token (id, org_id, event_id, guest_id, token_hash, seats_max, created_at) VALUES ('tok_uip_${RUN}', '${a.org}', '${eventId}', '${guest.id}', '${crypto.createHash("sha256").update(token).digest("hex")}', 2, ${Date.now()});`,
    );
    const g = await context("answer");
    await g.goto(`${BASE}/a/${token}`);
    await btn(g, "سأحضر").waitFor({ timeout: 15000 });
    await shot(g, "22-answer-open");
    await g.getByText("اختاروا الجلسة").waitFor();
    const confirm = btn(g, "سأحضر");
    const blocked = await confirm.isDisabled().catch(() => null);
    check(
      blocked === true && (await g.getByText("اختاروا جلسة للمتابعة.").isVisible()),
      "with choosing on, the guest picks a session before attending",
      String(blocked),
    );
    await g.locator("fieldset.ans-sessions label", { hasText: "الحفل" }).first().click();
    await shot(g, "23-answer-choose-session", true);
    await confirm.click();
    await btn(g, "أضف إلى التقويم").waitFor({ timeout: 10000 });
    const row = (await sql(`SELECT status, session_id, seats FROM guest WHERE id = '${guest.id}'`))[0][0];
    check(row[0] === "confirmed" && row[1] === sess["الحفل"], "attending saves the chosen session", JSON.stringify(row));
    await shot(g, "24-answer-attended", true);
    const [ics] = await Promise.all([g.waitForEvent("download", { timeout: 15000 }), btn(g, "أضف إلى التقويم").click()]);
    const icsPath = path.join(out, "calendar-check.ics");
    await ics.saveAs(icsPath);
    const cal = fs.readFileSync(icsPath, "utf8");
    check(
      cal.startsWith("BEGIN:VCALENDAR\r\n") &&
        cal.includes("DTSTART:20261231T200000") &&
        cal.includes("SUMMARY:") &&
        cal.includes("LOCATION:قاعة تجريبية"),
      "add to calendar downloads an .ics at the session's time and place",
      ics.suggestedFilename(),
    );
    fs.rmSync(icsPath);
    await g.getByRole("button", { name: "تغيير الرد" }).click();
    await btn(g, "أعتذر").click();
    await g.getByText("شكرا لإبلاغنا").waitFor({ timeout: 10000 });
    const declined = (await sql(`SELECT status FROM guest WHERE id = '${guest.id}'`))[0][0][0];
    check(declined === "declined", "one tap declines, before any note", declined);
    await g.locator(".ans-note textarea").fill("أعتذر لسفري، مع التمنيات بحفل سعيد (تجريبي)");
    await shot(g, "25-answer-decline-note", true);
    await btn(g, "إرسال الرسالة").click();
    await g.getByText("وصلت رسالتكم إلى المضيف").waitFor({ timeout: 10000 });
    await shot(g, "26-answer-declined", true);
    const replies = (await api(page, "GET", `/api/events/${eventId}/messages`)).data?.replies ?? [];
    check(
      replies.some((x) => x.guestId === guest.id && x.body?.includes("أعتذر لسفري") && x.meaning === "decline"),
      "the decline's note reaches the team's messages",
    );
    await g.locator("button.ans-lang").click();
    await g.waitForTimeout(800);
    await shot(g, "27-answer-en", true);
    await g.context().close();
    await page.context().close();
  } catch (e) {
    check(false, "stopped", e.message.split("\n")[0]);
    for (const [i, c] of browser.contexts().entries())
      for (const p of c.pages()) await p.screenshot({ path: path.join(out, `stopped-${i}.png`), fullPage: true }).catch(() => {});
  } finally {
    await browser.close();
  }
  for (const p of problems) note(p);
  end();
})();
