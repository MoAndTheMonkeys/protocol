const { strict: assert } = require("node:assert");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { playwright, DEVICE_OF, openContext, watchErrors, outDir, readSeed } = require("./lib/browser.cjs");
const { firstValue, localBase, localSql } = require("./lib/local.cjs");
const { pickFromMenu } = require("./lib/guests.cjs");

const seed = readSeed();
const base = localBase(seed.base);
const [outArg, engine, language] = process.argv.slice(2);
if (!["chromium", "webkit"].includes(engine) || !["ar", "en"].includes(language)) {
  throw new Error("Specify a screenshot directory, browser and language");
}
const out = outDir(outArg);
const ar = language === "ar";
const w = ar
  ? {
      information: "بيانات الفعالية",
      arName: "اسم الفعالية",
      enName: "الاسم بالإنجليزية (اختياري)",
      date: "التاريخ",
      venue: "المكان",
      save: "حفظ",
      saveMine: "احفظ بياناتي",
      categories: "فئات الضيوف",
      picker: "الفعالية",
      category: "الإعلام التجريبي",
      noCategory: "بلا فئة",
      export: "تصدير Excel",
      exportWithout: "بدون أرقام الجوال والبريد",
      source: "فعالية التقرير",
      unavailable: "هذه الصفحة غير متاحة لحسابك.",
      more: "إجراءات أخرى",
      removed: "المزالون من قوائم الضيوف",
      cancel: "إلغاء",
      deletePerson: "احذف الشخص",
      personDeleted: "حذف الشخص من الدليل.",
      saved: "تم الحفظ",
      deleteEvent: "نعم، احذفها",
      updatedName: "الفعالية المعدلة",
      updatedFeed: "حدثت بيانات الفعالية",
      copy: /^انسخ /,
      retention: "خلال 30 يوما",
    }
  : {
      information: "Event information",
      arName: "Event name",
      enName: "Name in English (optional)",
      date: "Date",
      venue: "Venue",
      save: "Save",
      saveMine: "Save my details",
      categories: "Guest categories",
      picker: "Event",
      category: "Test media",
      noCategory: "No category",
      export: "Export to Excel",
      exportWithout: "Without phone numbers and email",
      source: "Report event",
      unavailable: "This page is not available to your account.",
      more: "More actions",
      removed: "Removed from guest lists",
      cancel: "Cancel",
      deletePerson: "Delete person",
      personDeleted: "Person deleted from the directory.",
      saved: "Saved",
      deleteEvent: "Yes, delete it",
      updatedName: "Updated event",
      updatedFeed: "Event information updated",
      copy: /^Copy /,
      retention: "within 30 days",
    };
const target = (title, extension) => path.join(out, `${engine}-${language}-${title}.${extension}`);
const shot = (page, title, fullPage = false) => page.screenshot({ path: target(title, "png"), fullPage });
const button = (page, name) => page.getByRole("button", { name, exact: typeof name === "string" });
const errors = [];
const PURGE_IN_WAIT_UNTIL_MS = 15_000;
const results = [];

function check(condition, label) {
  assert.ok(condition, label);
  results.push(true);
  console.log(`PASS ${label}`);
}
async function step(label, fn) {
  try {
    await fn();
  } catch (e) {
    results.push(false);
    console.error(`FAIL ${label}: ${e.message.split("\n")[0]}`);
  }
}
const visit = (page, route) => page.goto(base + route, { waitUntil: "domcontentloaded" });
const call = (page, route, method = "GET", data) => page.request.fetch(base + route, { method, data, headers: { origin: base } });
const sql = localSql(base);
async function photoCount(person) {
  const prefix = encodeURIComponent(`orgs/${seed.org}/people/${person}/`);
  const r = await fetch(`${base}/cdn-cgi/local/explorer/api/r2/buckets/protocol-files/objects?prefix=${prefix}`).then((r) => r.json());
  assert.ok(r.success, "local photo storage read");
  return (r.result.objects ?? r.result).length;
}
const personCount = (person) => firstValue(sql, `SELECT count(*) FROM person WHERE org_id = '${seed.org}' AND id = '${person}'`);

async function context(browser, role) {
  const ctx = await openContext(browser, {
    device: DEVICE_OF[engine],
    lang: language,
    base,
    cookies: seed.sessions[role],
    pinLanguage: true,
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12_000);
  watchErrors(page, errors);
  return page;
}

async function openInformation(page) {
  await visit(page, "/settings/information");
  const picker = page.getByRole("combobox", { name: w.picker, exact: true });
  if (await picker.count()) await picker.selectOption(seed.main);
  const form = page.getByRole("form", { name: w.information });
  await form.waitFor();
  return form;
}

async function eventInformation(admin, manager, door) {
  const form = await openInformation(manager);
  const { nameAr, nameEn, startsOn, version, sessions } = seed.mainData;
  const eventName = form.getByLabel(w.arName, { exact: true });
  const eventVenue = form.getByLabel(w.venue, { exact: true });
  const editedName = "الفعالية المعدلة";
  const teammateVenue = "Teammate venue";
  const eventApi = `/api/events/${seed.main}`;
  check((await eventName.inputValue()) === nameAr, "assigned manager sees saved details");
  await eventName.fill(editedName);
  const doorList = `/api/events/${seed.main}/door?since=1&sessionId=${sessions[0].id}&hallId=${seed.hall}`;
  const before = await call(door, doorList);
  check(before.status() === 403, "door API refuses before the event day");
  const edited = await call(admin, eventApi, "PATCH", { nameAr, nameEn, startsOn, venue: teammateVenue, version });
  assert.equal(edited.status(), 200);
  await button(form, w.save).click();
  await form.getByRole("alert").getByText(teammateVenue, { exact: true }).waitFor();
  const rebased = (await eventName.inputValue()) === editedName && (await eventVenue.inputValue()) === teammateVenue;
  await shot(manager, "event-conflict", true);
  await button(form, w.saveMine).click();
  await manager.locator(".toast").getByText(w.saved, { exact: true }).waitFor();
  const saved = (await (await call(admin, eventApi)).json()).event;
  check(saved.nameAr === editedName && saved.venue === teammateVenue, "save mine keeps the teammate's venue and saves the editor's name");
  check(rebased, "conflict refreshes the untouched venue in the form and holds the typed name");
  await form.getByLabel(w.enName).fill("Updated event");
  await form.getByLabel(w.date, { exact: true }).fill(seed.date);
  const updated = manager.waitForResponse((response) => response.url() === base + eventApi && response.request().method() === "PATCH");
  await button(form, w.save).click();
  assert.ok((await updated).ok());
  const updatedEvent = (await (await call(admin, eventApi)).json()).event;
  check(
    updatedEvent.nameAr === editedName &&
      updatedEvent.nameEn === "Updated event" &&
      updatedEvent.startsOn === seed.date &&
      updatedEvent.venue === teammateVenue,
    "saves names and date alongside the teammate's venue",
  );
  await shot(manager, "event-saved");
  const after = await call(door, doorList);
  check(after.ok() && (await after.json()).event.startsOn === seed.date, "door API follows the corrected Riyadh date");
  const card = await (await call(admin, `/api/events/${seed.main}/card`)).json();
  check(card.card.layout.date === seed.cardDate, "custom card date remains the designed date");
  await visit(admin, "/events");
  const cardLink = admin.locator(".eventcard").filter({ hasText: w.updatedName });
  await cardLink.getByText(teammateVenue, { exact: true }).waitFor();
  check((await cardLink.count()) === 1, "events list shows the saved name and venue");
  await visit(admin, `/e/${seed.main}/dashboard`);
  await admin.locator(".feed").getByText(w.updatedFeed, { exact: true }).first().waitFor();
  check(true, "dashboard names the event information change");
  try {
    for (const action of ["close", "archive"]) {
      assert.ok((await call(admin, `/api/events/${seed.main}/status`, "POST", { action })).ok());
      const locked = await openInformation(manager);
      check((await locked.locator("input:disabled").count()) === 4, `${action} disables the form`);
    }
  } finally {
    await call(admin, `/api/events/${seed.main}/status`, "POST", { action: "reopen" });
  }
}

async function exportCategory(page) {
  await visit(page, "/settings/uses");
  await page.getByRole("combobox", { name: w.picker, exact: true }).selectOption(seed.main);
  const toggle = page.locator("label.switch").filter({ hasText: w.category }).getByRole("checkbox");
  await toggle.waitFor();
  assert.ok(await toggle.isChecked(), "category starts enabled");
  const disabled = page.waitForResponse((r) => r.url().endsWith(`/events/${seed.main}/categories`) && r.request().method() === "PUT");
  await toggle.click();
  assert.ok((await disabled).ok());
  await visit(page, `/e/${seed.main}`);
  await page.getByRole("button", { name: new RegExp(w.noCategory) }).click();
  await page.getByText("Export row", { exact: true }).waitFor();
  check(true, "the row is grouped under No category");
  await shot(page, "list-without-category");
  await pickFromMenu(page, w.export);
  const download = page.waitForEvent("download");
  await button(page.getByRole("dialog"), w.exportWithout).click();
  const xlsx = await (await download).path();
  assert.ok(xlsx, "workbook downloaded");
  const worksheet = execFileSync("unzip", ["-p", xlsx, "xl/worksheets/sheet1.xml"], { encoding: "utf8" });
  const labels = [w.category, ar ? "Test media" : "الإعلام التجريبي"];
  check(
    worksheet.includes(w.noCategory) && worksheet.includes("Export row") && labels.every((label) => !worksheet.includes(label)),
    "downloaded workbook agrees with the list",
  );
  check(
    (await firstValue(sql, `SELECT type_id FROM guest WHERE event_id = '${seed.main}' AND deleted_at IS NULL`)) === seed.category,
    "stored category assignment is intact",
  );
}

async function removePeople(page) {
  await visit(page, "/people");
  await button(page, w.more).click();
  await page.getByRole("menuitem", { name: w.removed }).click();
  const dialog = page.getByRole("dialog");
  const removedRow = () => dialog.getByRole("button", { name: /Removed record/ });
  await removedRow().click();
  await shot(page, "confirm-person-delete");
  await button(dialog, w.cancel).click();
  check((await personCount(seed.removable)) === 1 && (await photoCount(seed.removable)) === 1, "cancelling keeps the person and photo");
  await removedRow().click();
  await button(dialog, w.deletePerson).click();
  await page.locator(".toast").getByText(w.personDeleted, { exact: true }).waitFor();
  check((await personCount(seed.removable)) === 0 && (await photoCount(seed.removable)) === 0, "confirmation deletes the person and photo");

  await visit(page, "/events");
  const event = page.locator(".eventitem").filter({ has: page.locator(`a[href="/e/${seed.doomed}"]`) });
  await event.locator(".more > button").click();
  await event.getByRole("menuitem").click();
  await page.getByRole("dialog").getByText(new RegExp(w.retention)).waitFor();
  check(true, "event delete dialogue states the 30-day restore period");
  await shot(page, "delete-event");
  await button(page.getByRole("dialog"), w.deleteEvent).click();
  await event.waitFor({ state: "detached" });
  await visit(page, "/people");
  await page.locator("a.person").first().waitFor();
  check((await page.getByText("Purge record", { exact: true }).count()) === 0, "person of a deleted event is hidden from the directory");
  await visit(page, `/people/${seed.hidden}`);
  await page.getByText(w.unavailable, { exact: true }).waitFor();
  check((await call(page, `/api/people/${seed.hidden}`)).status() === 404, "hidden direct profile answers like a missing person");
  await shot(page, "hidden-profile");
  check(
    (await personCount(seed.hidden)) === 1 && (await photoCount(seed.hidden)) === 1,
    "restorable event still retains its directory person and photo",
  );
  const expired = Date.now() - 31 * 86_400_000;
  await sql(`UPDATE event SET deleted_at = ${expired} WHERE id = '${seed.doomed}' AND org_id = '${seed.org}' AND deleted_at IS NOT NULL`);
  const cron = encodeURIComponent("*/5 * * * *");
  const scheduled = await fetch(`${base}/cdn-cgi/local/scheduled?cron=${cron}`);
  assert.ok(scheduled.ok && (await scheduled.text()) === "ok", "run the local scheduled purge");
  check(await purgedAfterTrigger(seed.hidden), "scheduled purge deletes exclusive people and photos");
}

async function purgedAfterTrigger(person) {
  const deadline = Date.now() + PURGE_IN_WAIT_UNTIL_MS;
  for (;;) {
    if ((await personCount(person)) === 0 && (await photoCount(person)) === 0) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function copyEvent(page) {
  await visit(page, `/e/${seed.main}/copy`);
  const dialog = page.getByRole("dialog");
  await dialog.locator(".srcevent").filter({ hasText: w.source }).click();
  const destination = dialog.locator("select option:checked");
  assert.equal(await destination.count(), 1);
  const name = (await destination.textContent()).trim();
  await button(dialog, w.copy).click();
  const toast = page.locator(".toast");
  await toast.waitFor();
  check((await toast.textContent()).includes(name), "completion uses the destination selector's display name");
  await shot(page, "copy-complete");
}

async function doorEvents(page) {
  await visit(page, "/events");
  await page.locator(".door-day").waitFor();
  const geometry = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
    cards: [...document.querySelectorAll(".eventcard")].map((c) => ({
      left: c.getBoundingClientRect().left,
      right: c.getBoundingClientRect().right,
    })),
  }));
  check(
    geometry.cards.length === 2 &&
      geometry.scroll === geometry.width &&
      geometry.cards.every(({ left, right }) => left >= 0 && right <= geometry.width),
    "door events fit without horizontal scrolling",
  );
  await shot(page, "door-events");
}

async function report(page) {
  await visit(page, `/e/${seed.source}/report`);
  const tables = page.locator(".report-guests");
  await tables.nth(1).waitFor();
  await page.emulateMedia({ media: "print" });
  check(await tables.nth(1).evaluate((el) => getComputedStyle(el).breakInside === "auto"), "print guest table can continue across pages");
  if (engine === "webkit") {
    await shot(page, "print-media");
    return;
  }
  const pdf = target("report", "pdf");
  await page.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true });
  const pages = execFileSync("pdftotext", ["-layout", pdf, "-"], { encoding: "utf8" })
    .split("\f")
    .filter((p) => p.trim());
  const rows = (p) => p.match(/REPORTROW\d{3}/g) ?? [];
  const reportPages = pages.map(rows);
  check(new Set(reportPages.flat()).size === 90, "printed PDF contains every confirmed record");
  const pageWithDelegations = reportPages.findIndex((p) => p.some((r) => r === "REPORTROW085"));
  check(pageWithDelegations >= 0 && reportPages[pageWithDelegations].length > 5, "largest delegations shares a page with confirmed rows");
  const printed = String(pageWithDelegations + 1);
  execFileSync("pdftoppm", [
    "-f",
    printed,
    "-l",
    printed,
    "-scale-to",
    "1200",
    "-png",
    "-singlefile",
    pdf,
    target("report-page", "png").slice(0, -4),
  ]);
}

(async () => {
  const browser = await playwright[engine].launch();
  try {
    const [admin, manager, door] = await Promise.all(["admin", "manager", "door"].map((role) => context(browser, role)));
    await step("door cards", () => doorEvents(door));
    await step("event information", () => eventInformation(admin, manager, door));
    await step("Excel export", () => exportCategory(admin));
    await step("people and event deletion", () => removePeople(admin));
    await step("copy", () => copyEvent(admin));
    await step("executive report", () => report(admin));
    await step("page errors", () => check(errors.length === 0, "no page errors"));
  } finally {
    await browser.close();
  }
  console.log(`${engine} ${language}: ${results.filter(Boolean).length}/${results.length} passed`);
  process.exitCode = results.every(Boolean) ? 0 : 1;
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
