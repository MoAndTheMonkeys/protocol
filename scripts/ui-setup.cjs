const fs = require("node:fs");
const path = require("node:path");
const { playwright, PHONE, openContext, watchErrors, outDir, shooter } = require("./lib/browser.cjs");
const { localBase, localSql, Client, signUp, makeOrganisation, enrolAuthenticator, runId } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { finishSignInInBrowser } = require("./lib/totp.cjs");
const { closeFilters, openFilters, openGuest } = require("./lib/guests.cjs");
const { openColumns } = require("./lib/importScreen.cjs");

const BASE = localBase(process.env.BASE);
const out = outDir(process.argv[2]);
const RUN = runId();
const sql = localSql(BASE);
const snap = shooter(out);
const { check, note, end } = proofs();
const problems = [];

async function account(key, orgName) {
  const client = new Client(BASE);
  const { email, password } = await signUp(client, `ui-${RUN}-${key}@check.example`, "منى (تجريبي)");
  const org = `org_ui_${RUN}_${key}`;
  await makeOrganisation(sql, {
    id: org,
    name: orgName,
    slug: `ui-${RUN}-${key}`,
    members: [{ email, role: "admin", memberId: `mem_ui_${RUN}_${key}` }],
  });
  if ((await client.call("POST", "/api/auth/sign-in/email", { email, password })).status !== 200) throw new Error("enrol: sign-in failed");
  return { email, password, org, totpKey: await enrolAuthenticator(client, password) };
}

const settles = (promise) =>
  promise.then(
    () => true,
    () => false,
  );

(async () => {
  const browser = await playwright.webkit.launch();
  async function open(label, who) {
    const ctx = await openContext(browser, { device: PHONE });
    const page = await ctx.newPage();
    watchErrors(page, problems, label);
    page.on("console", (m) => {
      if (m.type() === "error") problems.push(`${label} console: ${m.text().slice(0, 200)}`);
    });
    await page.goto(BASE + "/");
    await page.fill("input[type=email]", who.email);
    await page.fill("input[type=password]", who.password);
    await page.click("form button.btn.primary");
    await finishSignInInBrowser(page, who.totpKey);
    return page;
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
  const nextStep = async (page, n) => {
    await btn(page, "التالي").click();
    await page.getByText(`الخطوة ${n} من 3`).waitFor();
  };

  try {
    const a = await account("wizard", "جهة تجريبية أ");
    const page = await open("wizard", a);
    await page.waitForURL("**/welcome", { timeout: 15000 }).catch(() => null);
    const atWizard = await settles(page.getByText("الخطوة 1 من 3").waitFor({ timeout: 15000 }));
    check(atWizard && page.url().endsWith("/welcome"), "a new organisation's admin lands in the first-run wizard", page.url());

    await page.getByPlaceholder("مثل: دار النموذج للمناسبات").fill("دار الاختبار للمناسبات (تجريبي)");
    await page.getByRole("button", { name: "ألوان 2" }).click();
    await shot(page, "01-wizard-look");
    await nextStep(page, 2);
    const me1 = await api(page, "GET", "/api/me");
    check(
      me1.data?.branding?.nameAr === "دار الاختبار للمناسبات (تجريبي)" && me1.data?.branding?.primary === "#0F5C4D",
      "step 1 saves the look",
      me1.data?.branding?.primary,
    );

    await page.getByRole("textbox", { name: "البريد الإلكتروني" }).fill(`ui-${RUN}-teammate@check.example`);
    await shot(page, "02-wizard-team");
    await nextStep(page, 3);
    const members = await api(page, "GET", "/api/members");
    check(members.data?.invitations?.length === 1, "step 2 invites the teammate", String(members.data?.invitations?.length));

    await page.getByPlaceholder("مثل: حفل الاستقبال السنوي").fill("حفل زفاف الاختبار (تجريبي)");
    await page.locator("button.kind", { hasText: "حفل زفاف" }).click();
    const promised = await page.locator(".kindbrings bdi").allInnerTexts();
    await page.locator("input[type=date]").fill("2026-12-24");
    await shot(page, "03-wizard-event", true);
    await btn(page, "أنشئ الفعالية").click();
    await page.getByText("جهتكم جاهزة").waitFor();
    await shot(page, "04-wizard-done", true);
    await btn(page, "افتح الفعالية").click();
    await page.waitForURL(/\/e\/[^/]+$/, { timeout: 15000 });
    const eventId = page.url().split("/e/")[1];
    const ev = (await api(page, "GET", `/api/events/${eventId}`)).data?.event;
    check(
      ev?.sessions?.length === 3 && ev?.types?.length === 4 && ev?.details?.length === 3,
      "step 3 creates the event from the kind: sessions, categories, details",
      `${ev?.sessions?.length}/${ev?.types?.length}/${ev?.details?.length}`,
    );
    const made = [...ev.sessions, ...ev.types].map((x) => x.name).concat(ev.details.map((x) => x.labelAr));
    check(
      promised.length === made.length && made.every((name) => promised.includes(name)),
      "what the step promised with the kind is what the event has",
      `promised ${promised.join("، ")}; made ${made.join("، ")}`,
    );
    const me2 = (await api(page, "GET", "/api/me")).data;
    check(
      me2?.settings?.setup?.wizard === "done" && Object.keys(me2?.settings?.setup?.steps ?? {}).length === 3,
      "the wizard is closed with all three steps",
      JSON.stringify(me2?.settings?.setup?.steps),
    );

    await page.goto(`${BASE}/settings`);
    await page.getByRole("link", { name: /كلمات الحالات/ }).click();
    await page.getByRole("textbox", { name: "كلمة مؤكد" }).fill("سيحضر");
    await btn(page, "حفظ").click();
    await page.getByText("تم الحفظ").waitFor();
    await shot(page, "05-settings-statuses", true);
    await page.goto(`${BASE}/settings/categories`);
    await page.getByPlaceholder("فئة جديدة، مثل: الرعاة").fill("الجيران (تجريبي)");
    await btn(page, "أضف").click();
    await page.locator(".libitem", { hasText: "الجيران (تجريبي)" }).waitFor();
    const library = (await api(page, "GET", "/api/library")).data;
    const catNames = library.categories.filter((c) => !c.archived).map((c) => c.name);
    check(
      catNames.includes("أهل العروس") && catNames.includes("الجيران (تجريبي)"),
      "the library holds the categories the kind brought, plus one typed in Settings",
      catNames.join("، "),
    );

    const d = Object.fromEntries(ev.details.map((x) => [x.key, x]));
    const types = ev.types;
    const guests = [
      ["الأستاذ", "سلطان المسرحي (تجريبي)", "confirmed", 2, "أهل العريس", "المنصة", "مرافق تجريبي"],
      ["الدكتورة", "نورة التوضيحي (تجريبي)", "confirmed", 1, "أهل العروس", "الصف الأول", ""],
      ["المهندس", "ماجد القصصي (تجريبي)", "not_called", 3, "أهل العروس", "", ""],
      ["الشيخ", "بدر التمثيلي (تجريبي)", "declined", 4, "أهل العريس", "القاعة الرئيسية", ""],
      ["", "ريم التدريبي (تجريبي)", "no_answer", 1, "", "", ""],
      ["الأستاذة", "سارة التجريبية (تجريبي)", "confirmed", 2, "أهل العروس", "الصف الأول", "مرافقة تجريبية"],
    ];
    for (const [i, [honorific, name, status, seats, side, zone, comp]] of guests.entries()) {
      const details = {};
      if (side) details[d.side.id] = side;
      if (zone) details[d.seating_zone.id] = zone;
      if (comp) details[d.companions.id] = comp;
      await api(page, "POST", `/api/events/${eventId}/guests`, {
        honorific: honorific || null,
        name,
        status,
        seats,
        typeId: types[i % types.length].id,
        details,
      });
    }
    await page.goto(`${BASE}/e/${eventId}`);
    await page.getByText("سلطان المسرحي (تجريبي)").waitFor();
    const rowText = await page.locator("li.guest").first().innerText();
    check(
      /الطرف/.test(rowText) || /أهل العر/.test(rowText),
      "a list detail shows on the guest's row",
      rowText.replace(/\s+/g, " ").slice(0, 80),
    );
    check(
      await page.locator("li.guest .tag", { hasText: "سيحضر" }).first().isVisible(),
      "the organisation's own status word shows in the list",
    );
    await shot(page, "20-guest-list-details", true);
    const filters = await openFilters(page);
    const sideFilter = filters
      .locator("select")
      .filter({ has: page.locator("option", { hasText: "أهل العروس" }) })
      .first();
    await sideFilter.selectOption({ label: "أهل العروس" });
    await closeFilters(page);
    await page.waitForTimeout(300);
    const shown = await page.locator("li.guest").count();
    check(shown === 3, "the detail filter narrows the list", `${shown} shown`);
    await shot(page, "20b-guest-list-filtered");
    await page.locator(".guests-main > .filters .chip").click();
    await openGuest(page);
    await page
      .locator(".gcard .detailgrid")
      .waitFor({ timeout: 5000 })
      .catch(() => null);
    check(
      await page
        .locator(".gcard .detailgrid")
        .isVisible()
        .catch(() => false),
      "the open guest edits its details",
    );
    await page.locator(".gcard .detailgrid").scrollIntoViewIfNeeded();
    await shot(page, "21-guest-open-details");

    await api(page, "PATCH", `/api/library/details/${d.side.id}`, { required: true });
    await page.goto(`${BASE}/e/${eventId}/add`);
    await page.getByText("تفاصيل الضيف").first().waitFor();
    await shot(page, "22-add-guest-details", true);
    await page.locator("input[autocomplete=off]").first().fill("ضيف بلا طرف (تجريبي)");
    await page.evaluate(() => document.querySelectorAll("select[required], input[required]").forEach((e) => e.removeAttribute("required")));
    await btn(page, "إضافة الضيف").click();
    const err = await page
      .locator(".notice.err")
      .innerText()
      .catch(() => "");
    check(/الطرف/.test(err), "a missing required detail is named before saving", err);

    const csv = path.join(out, "import-check.csv");
    fs.writeFileSync(
      csv,
      "﻿الاسم,الجوال,الطرف,منطقة الجلوس\nضيف استيراد (تجريبي),0520000101,اهل العروس,المنصة\nضيف استيراد ثان (تجريبي),0520000102,أهل العريس,الشرفة\n",
    );
    await page.goto(`${BASE}/e/${eventId}/import`);
    await page.locator("input[type=file]").setInputFiles(csv);
    await openColumns(page);
    const mapped = await page.locator(".import-mapping select").nth(2).inputValue();
    check(mapped === `detail:${d.side.id}`, "the import maps the «الطرف» column to the detail", mapped);
    await shot(page, "23-import-mapping-details", true);

    await page.goto(`${BASE}/e/${eventId}/report`);
    await page.locator("main").getByText("التقرير التنفيذي").first().waitFor();
    await page.waitForTimeout(800);
    const reportTitles = async () => (await page.locator("main h2").allInnerTexts()).map((x) => x.trim());
    check(!(await reportTitles()).includes("الطرف"), "the report shows no guest detail by default", (await reportTitles()).join(" | "));
    await api(page, "PATCH", `/api/library/details/${d.side.id}`, { show: { report: true } });
    await page.reload();
    await page.locator("main").getByText("التقرير التنفيذي").first().waitFor();
    await page.waitForTimeout(800);
    const after = await page.locator("main").innerText();
    check(
      (await reportTitles()).includes("الطرف") && after.includes("أهل العروس"),
      "switched on, the detail's breakdown shows in the report",
    );
    await shot(page, "24-report-details", true);

    await page.goto(`${BASE}/settings`);
    await page.getByRole("link", { name: /فئات الضيوف/ }).waitFor();
    await shot(page, "10-settings-list", true);
    await page.getByRole("link", { name: /فئات الضيوف/ }).click();
    await page.locator("button.lib-open").first().waitFor();
    await shot(page, "11-settings-categories", true);
    await page.locator("button.lib-open").first().click();
    await page.getByRole("form", { name: "تعديل الفئة" }).waitFor();
    await shot(page, "12-settings-category-editor");
    await page.keyboard.press("Escape");
    check((await page.locator("form.rowform").count()) === 0, "Escape closes the row's editor and returns to the list");
    await page.goto(`${BASE}/settings/details`);
    await page.locator("button.lib-open").first().waitFor();
    await shot(page, "13-settings-details", true);
    await page.locator("button.lib-open", { hasText: "الطرف" }).click();
    await page.getByText("كيف يظهر في قائمة الضيوف").waitFor();
    await shot(page, "14-settings-detail-editor", true);
    await page.goto(`${BASE}/settings/uses`);
    await page.locator(".switch", { hasText: "منطقة الجلوس" }).locator("input").click();
    await page.waitForTimeout(800);
    const evAfter = (await api(page, "GET", `/api/events/${eventId}`)).data?.event;
    const gAfter = (await api(page, "GET", `/api/events/${eventId}/guests`)).data?.guests ?? [];
    check(
      !evAfter.details.some((x) => x.key === "seating_zone") && gAfter.some((g) => g.details?.[d.seating_zone.id] === "المنصة"),
      "switching a detail off for the event hides it and keeps its values",
    );
    await shot(page, "15-settings-event-uses", true);
    await page.goto(`${BASE}/settings/kinds`);
    await page.locator("button.lib-open").first().waitFor();
    await shot(page, "16-settings-kinds", true);

    await page.goto(`${BASE}/events/new`);
    await page.getByRole("button", { name: "حفل جوائز" }).click();
    await page.waitForTimeout(400);
    await page.locator(".create-more > summary").click();
    const formText = await page.locator("main").innerText();
    check(
      formText.includes("المرشحون") && formText.includes("فئة الترشيح"),
      "the create form fills categories and details from the chosen kind",
    );
    await shot(page, "19-create-event", true);

    await page.goto(`${BASE}/events`);
    await page.getByRole("button", { name: "القائمة" }).click();
    await shot(page, "25-menu");
    await page.context().close();

    const b = await account("checklist", "جهة تجريبية ب");
    const p2 = await open("checklist", b);
    await p2.getByText("الخطوة 1 من 3").waitFor({ timeout: 15000 });
    await btn(p2, "ليس الآن").click();
    await p2.waitForURL((u) => new URL(u).pathname === "/", { timeout: 15000 });
    await p2.locator(".home-setup").getByText("أكملوا إعداد جهتكم 0/3").waitFor();
    check(true, "put aside, the wizard leaves for the home dashboard and its setup card");
    await btn(p2, "متابعة الإعداد").click();
    await p2.waitForURL("**/start", { timeout: 15000 });
    await p2.getByText("لم تبدؤوا بعد").waitFor();
    check(true, "the setup card opens the get-started checklist");
    await shot(p2, "09-checklist", true);
    await p2.locator("button.ck-item", { hasText: "الفريق" }).click();
    await p2.getByRole("textbox", { name: "البريد الإلكتروني" }).fill(`ui-${RUN}-second@check.example`);
    await shot(p2, "09a-checklist-team-sheet");
    await btn(p2, "حفظ").click();
    await p2
      .getByText("بقيت خطوتان")
      .waitFor({ timeout: 10000 })
      .catch(() => null);
    check(
      await p2
        .getByText("بقيت خطوتان")
        .isVisible()
        .catch(() => false),
      "a checklist step saves and counts as done, in any order",
    );
    await shot(p2, "09b-checklist-one-done", true);
    await p2.goto(`${BASE}/`);
    const card = await settles(p2.locator(".home-setup").getByText("أكملوا إعداد جهتكم 1/3").waitFor({ timeout: 10000 }));
    check(
      card && new URL(p2.url()).pathname === "/",
      "with no event yet, home stays on the dashboard with the setup card at 1/3",
      p2.url(),
    );
    await p2.context().close();
  } catch (e) {
    check(false, "stopped", e.message.split("\n")[0]);
  } finally {
    await browser.close();
  }
  for (const p of problems) note(p);
  end();
})();
