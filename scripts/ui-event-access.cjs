const { playwright, openContext, outDir, readSeed, shooter, watchErrors } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const out = outDir(process.argv[2]);
const seed = readSeed();
const BASE = localBase(seed.base);
const shot = shooter(out);
const { check, note, end } = proofs();
const problems = [];
const { E1, E2 } = seed.events;
const LAPTOP = { viewport: { width: 1280, height: 900 } };

async function openAs(browser, who, lang, { device, label = `${who}/${lang}`, watchConsole = true } = {}) {
  const ctx = await openContext(browser, { device, lang, base: BASE, cookies: seed.sessions[who], pinLanguage: lang === "en" });
  const page = await ctx.newPage();
  watchErrors(page, problems, label);
  if (watchConsole)
    page.on("console", (m) => {
      if (m.type() === "error" && !/status of 4\d\d/.test(m.text())) problems.push(`${label} console: ${m.text().slice(0, 160)}`);
    });
  return { ctx, page };
}
const apiGet = (page, p) => page.evaluate(async (u) => (await fetch(u)).json(), p);

async function team(browser, lang) {
  const L =
    lang === "en"
      ? {
          col: "Events",
          all: "All events",
          some: "Chosen events",
          save: "Save",
          saved: "Events saved",
          one: "1 event",
          role: "Coordinator",
          admin: "Admins always see every event.",
          create: "Create the invitation link",
          invite: "Invite a user",
        }
      : {
          col: "الفعاليات",
          all: "كل الفعاليات",
          some: "فعاليات محددة",
          save: "حفظ",
          saved: "تم حفظ الفعاليات",
          one: "فعالية واحدة",
          role: "منسق",
          admin: "المسؤول يرى كل الفعاليات دائما.",
          create: "إنشاء رابط الدعوة",
          invite: "دعوة مستخدم",
        };
  const { ctx, page } = await openAs(browser, "admin", lang);
  await page.goto(`${BASE}/users`);
  await page.locator("table.data tbody tr").first().waitFor({ timeout: 20000 });
  const dir = await page.locator("html").getAttribute("dir");
  check(
    dir === (lang === "en" ? "ltr" : "rtl"),
    `${lang}: the team screen reads ${lang === "en" ? "left to right" : "right to left"}`,
    `dir ${dir}`,
  );
  check((await page.getByRole("columnheader", { name: L.col }).count()) >= 1, `${lang}: the team list names its events column`);
  const sheetName = seed.names.managerSheet;
  const row = page.locator("tr", { hasText: sheetName });
  const btn = row.locator("button.access-btn");
  check(
    (await btn.textContent())?.trim() === L.all,
    `${lang}: a member nobody narrowed shows «${L.all}» (the default)`,
    await btn.textContent(),
  );
  const narrowedRow = page.locator("tr", { hasText: seed.names.managerN });
  check(
    (await narrowedRow.locator("button.access-btn").textContent())?.trim() === L.one,
    `${lang}: a narrowed member shows how many events`,
  );
  const adminRow = page.locator("tr", { hasText: seed.names.admin });
  check(
    (await adminRow.locator("button.access-btn").count()) === 0 && (await adminRow.textContent()).includes(L.all),
    `${lang}: the admin has no events button and shows «${L.all}»`,
  );
  await shot(page, `${lang}-01-team.png`, true);
  await row.scrollIntoViewIfNeeded();
  const inView = await btn.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth;
  });
  check(inView, `${lang}: the member's events button is in view with the rest of the row`);
  await shot(page, `${lang}-02-team-events-column.png`);

  await btn.click();
  const sheet = page.getByRole("dialog");
  await sheet.waitFor({ timeout: 10000 });
  check(
    (await sheet.getByRole("button", { name: L.all }).getAttribute("aria-pressed")) === "true",
    `${lang}: the sheet opens on «${L.all}»`,
  );
  await shot(page, `${lang}-03-sheet-all.png`);
  await sheet.getByRole("button", { name: L.some }).click();
  const boxes = sheet.locator(".access-list input[type=checkbox]");
  check((await boxes.count()) === 3, `${lang}: the sheet lists the organisation's three events`, String(await boxes.count()));
  await shot(page, `${lang}-04-sheet-none-ticked.png`);
  const evName = lang === "en" ? "Partners' dinner (sample)" : "عشاء الشركاء (تجريبي)";
  await sheet.locator("label.check", { hasText: evName }).click();
  await shot(page, `${lang}-05-sheet-one-ticked.png`);
  await sheet.getByRole("button", { name: L.save }).click();
  await page.getByText(L.saved).waitFor({ timeout: 10000 });
  check(true, `${lang}: saving says «${L.saved}»`);
  await page.waitForTimeout(400);
  check((await btn.textContent())?.trim() === L.one, `${lang}: the row now shows one event`, await btn.textContent());
  const members = await apiGet(page, "/api/members");
  const saved = members.members.find((m) => m.id === seed.members.managerSheet)?.events;
  check(
    Array.isArray(saved) && saved.length === 1 && saved[0] === E2,
    `${lang}: the server holds exactly the ticked event`,
    JSON.stringify(saved),
  );
  await shot(page, `${lang}-06-team-after-save.png`);
  await btn.click();
  await page.getByRole("dialog").getByRole("button", { name: L.all }).click();
  await page.getByText(L.saved).waitFor({ state: "detached", timeout: 10000 });
  await page.getByRole("dialog").getByRole("button", { name: L.save }).click();
  await page.getByText(L.saved).waitFor({ timeout: 10000 });
  check(
    (await apiGet(page, "/api/members")).members.find((m) => m.id === seed.members.managerSheet)?.events === "all",
    `${lang}: «${L.all}» puts them back on every event`,
  );

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("button", { name: L.invite, exact: true }).click();
  const form = page.getByRole("dialog").locator("form");
  const roleSelect = form.locator("select").first();
  await roleSelect.selectOption("admin");
  check(await page.getByText(L.admin).isVisible(), `${lang}: inviting an admin says admins see every event`);
  await roleSelect.selectOption("coordinator");
  await form.getByRole("button", { name: L.some }).click();
  await form.locator("label.check", { hasText: lang === "en" ? "Opening night (sample)" : "حفل الافتتاح (تجريبي)" }).click();
  await form.locator("input[type=email]").fill(lang === "en" ? seed.inviteEmail.replace("@", "-en@") : seed.inviteEmail);
  await shot(page, `${lang}-07-invite-chosen.png`, true);
  await form.getByRole("button", { name: L.create }).click();
  await page.locator(".notice.ok").waitFor({ timeout: 10000 });
  await page.keyboard.press("Escape");
  const inv = (await apiGet(page, "/api/members")).invitations.find(
    (i) => i.email.startsWith(seed.inviteEmail.split("@")[0]) && (lang === "en") === i.email.includes("-en@"),
  );
  check(
    Array.isArray(inv?.events) && inv.events.length === 1 && inv.events[0] === E1,
    `${lang}: the invitation carries the chosen event`,
    JSON.stringify(inv?.events),
  );
  const pendingRow = page.locator("tr", { hasText: inv?.email ?? "none" });
  check((await pendingRow.textContent())?.includes(L.one), `${lang}: the pending invitation shows one event`);
  await shot(page, `${lang}-08-invite-pending.png`, true);
  await ctx.close();
  const { ctx: wide, page: lp } = await openAs(browser, "admin", lang, {
    device: LAPTOP,
    label: `admin/${lang}/laptop`,
    watchConsole: false,
  });
  await lp.goto(`${BASE}/users`);
  await lp.locator("table.data tbody tr").first().waitFor({ timeout: 20000 });
  check(await lp.getByRole("columnheader", { name: L.col }).first().isVisible(), `${lang}: the events column in a laptop window`);
  await shot(lp, `${lang}-00-team-laptop.png`, true);
  await wide.close();
}

async function narrowedManager(browser, lang) {
  const L =
    lang === "en"
      ? { note: "You see only the events you are assigned to.", people: "Only the people invited to your events", edit: "Edit" }
      : { note: "تظهر لك الفعاليات المسندة إليك فقط.", people: "الأشخاص المدعوون إلى فعالياتك فقط", edit: "تعديل" };
  const { ctx, page } = await openAs(browser, "managerN", lang);
  await page.goto(`${BASE}/events`);
  await page.locator("a.eventcard").first().waitFor({ timeout: 20000 });
  check(await page.getByText(L.note).isVisible(), `${lang}: a narrowed manager's events list says so`);
  const cards = await page.locator("a.eventcard").count();
  check(
    cards === 1 && (await page.locator(`a.eventcard[href$="${E1}"]`).count()) === 1,
    `${lang}: and holds only their event`,
    `${cards} cards`,
  );
  await shot(page, `${lang}-09-manager-events.png`);
  await page.goto(`${BASE}/people`);
  await page.locator("a.person").first().waitFor({ timeout: 20000 });
  check(await page.getByText(L.people).isVisible(), `${lang}: the directory says it holds the people of their events only`);
  const rows = await page.locator("a.person").count();
  check(rows === 2, `${lang}: two people from their event, none from the others`, `${rows} rows`);
  await shot(page, `${lang}-10-manager-people.png`);
  await page.goto(`${BASE}/people/${seed.person}`);
  await page.locator(".timeline").waitFor({ timeout: 20000 });
  const history = await page.locator(".timeline li").count();
  check(history === 1, `${lang}: a person invited to two events shows only theirs`, `${history} in history`);
  check(
    (await page.getByRole("button", { name: L.edit, exact: false }).count()) === 0,
    `${lang}: no directory edit for a narrowed manager`,
  );
  await shot(page, `${lang}-11-manager-person.png`);
  await page.goto(`${BASE}/e/${E2}`);
  const unavailable = lang === "en" ? "This event is not available to your account." : "هذه الفعالية غير متاحة لحسابك.";
  await page.getByText(unavailable).waitFor({ timeout: 15000 });
  const body = await page.locator("body").textContent();
  check(!body.includes("ماجد بن خالد التجريبي"), `${lang}: another event's address says it is not available, with none of its guests`);
  await page.goto(`${BASE}/e/${E2}/dashboard`);
  await page.getByText(unavailable).waitFor({ timeout: 15000 });
  check(true, `${lang}: so does its dashboard`);
  await shot(page, `${lang}-12-manager-other-event.png`);
  await ctx.close();
}

async function noEvents(browser, lang) {
  const L = lang === "en" ? "No event is assigned to you yet." : "لم تسند إليك أي فعالية بعد.";
  const { ctx, page } = await openAs(browser, "coordNone", lang);
  await page.goto(`${BASE}/events`);
  await page.getByText(L, { exact: false }).waitFor({ timeout: 20000 });
  check(true, `${lang}: a member with no event yet is told to ask the admin`);
  check((await page.locator("a.eventcard").count()) === 0, `${lang}: and sees no event`);
  await shot(page, `${lang}-13-no-events.png`);
  await ctx.close();
}

(async () => {
  const browser = await playwright.webkit.launch({ headless: true });
  try {
    for (const lang of ["ar", "en"]) {
      await team(browser, lang);
      await narrowedManager(browser, lang);
      await noEvents(browser, lang);
    }
  } catch (e) {
    check(
      false,
      "the walk stopped",
      String(e?.message ?? e)
        .split("\n")[0]
        .slice(0, 200),
    );
  } finally {
    await browser.close();
  }
  for (const p of problems) note(p);
  end();
})();
