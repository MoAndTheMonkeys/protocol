const { playwright, DEVICE_OF, cutByNavigation, openContext, outDir, readSeed, shooter } = require("./lib/browser.cjs");
const { Client, localBase, localSql } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const seed = readSeed();
const base = localBase(seed.base);
const snap = shooter(outDir(process.argv[2]));
const { check, end } = proofs();
const sql = localSql(base);

const words = {
  ar: {
    save: "حفظ",
    sessionName: "اسم الجلسة",
    sessionTime: "وقت البدء (اختياري)",
    keepMine: "اعتمد قيمتي",
    keepTheirs: "اعتمد قيمة الزميل",
    sessionChanged: "عدل زميلك هذه الجلسة قبل لحظات",
    generic: "حدث خطأ. حاول مرة أخرى.",
    labelEn: "الاسم بالإنجليزية",
    logoNotImage: "هذا الملف ليس صورة. اختر شعارا بصيغة PNG أو JPEG أو WebP أو SVG.",
    wordConfirmed: "كلمة مؤكد",
    useTentative: "استخدم حالة",
    wordsForArabic: "هذه الكلمات تظهر في الشاشات العربية.",
    saved: "تم الحفظ",
    next: "التالي",
  },
  en: {
    save: "Save",
    sessionName: "Session name",
    sessionTime: "Start time (optional)",
    keepMine: "Keep my value",
    keepTheirs: "Keep the teammate's value",
    sessionChanged: "A teammate changed this session a moment ago",
    generic: "Something went wrong. Please try again.",
    labelEn: "Name in English",
    logoNotImage: "This file is not a picture. Choose a PNG, JPEG, WebP or SVG logo.",
    wordConfirmed: "Word for Confirmed",
    useTentative: "Use the status",
    wordsForArabic: "These are the words the Arabic screens show.",
    saved: "Saved",
    next: "Next",
  },
};
const AR_STATUS = { not_called: "لم يتم الاتصال", no_answer: "لم يتم الرد", confirmed: "مؤكد", declined: "يعتذر", tentative: "مبدئي" };
const EN_STATUS = {
  not_called: "Not called",
  no_answer: "No answer",
  confirmed: "Confirmed",
  declined: "Declined",
  tentative: "Tentative",
};
const TEXT_AS_PNG = { name: "logo.png", mimeType: "image/png", buffer: Buffer.from("This is a text file, not a picture.\n") };
const TEXT_LOGO = `data:image/png;base64,${TEXT_AS_PNG.buffer.toString("base64")}`;
const PNG_SIGNATURE = Buffer.from("iVBORw0KGgo=", "base64");
const PNG_HEADER_ONLY = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91Jpz", "base64");
const WEBP_ANIMATED = Buffer.from(
  "UklGRogAAABXRUJQVlA4WAoAAAACAAAAAQAAAQAAQU5JTQYAAAAAAAAAAABBTk1GKgAAAAAAAAAAAAEAAAEAAGQAAAJWUDhMEQAAAC8BQAAAB1CPItej/4GI6H8AAEFOTUYqAAAAAAAAAAAAAQAAAQAAZAAAAFZQOEwRAAAALwFAAAAHUI96FLn/gYjofwAA",
  "base64",
);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const HEADER_ONLY_LOGOS = [
  ["WebP", "data:image/webp;base64,UklGRhoAAABXRUJQVlA4IA4AAAAAAAAAAAAAAAAAAAAAAA=="],
  ["JPEG", "data:image/jpeg;base64,/9j/wAARCAACAAIDASIAAhEBAxEB/9k="],
  ["PNG", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAAklEQVR42v0bdY4AAAAASUVORK5CYII="],
];

const sessionClient = (cookies, ip) => {
  const client = new Client(base, { ip });
  client.cookies = new Map(cookies.map((c) => [c.name, c.value]));
  return client;
};
const teammate = sessionClient(seed.sessions.teammate, seed.ips.teammate);
async function mate(method, route, body, want) {
  const r = await teammate.call(method, `/api${route}`, body);
  if (r.status !== want) throw new Error(`teammate ${method} ${route}: ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
  return r.data;
}
let made = 0;
async function freshEvent(extra = {}, guests = []) {
  made++;
  const nameAr = `فعالية فحص ${made}`;
  const nameEn = `TEST settings ${made}`;
  const { id } = await mate("POST", "/events", { nameAr, nameEn, startsOn: seed.today, ...extra }, 201);
  for (const g of guests) await mate("POST", `/events/${id}/guests`, g, 201);
  return { id, nameAr, nameEn, n: made };
}
const config = (id) => mate("GET", `/events/${id}/config`, undefined, 200);
const sessionNamed = async (id, name) => (await config(id)).sessions.find((x) => x.name === name);
const inPage = (page, method, route, body) =>
  page.evaluate(
    async ([m, r, b]) => {
      const res = await fetch(`/api${r}`, {
        method: m,
        headers: b === undefined ? {} : { "content-type": "application/json" },
        body: b === undefined ? undefined : JSON.stringify(b),
      });
      return { status: res.status, data: await res.json().catch(() => null) };
    },
    [method, route, body],
  );
const putBranding = (page, logo) =>
  inPage(page, "PUT", "/branding", {
    nameAr: "جهة تجريبية",
    nameEn: "Demo Organisation",
    primary: "#1F4E79",
    secondary: "#C9A227",
    logo,
  });

const button = (scope, name) => scope.getByRole("button", { name, exact: typeof name === "string" });
const shot = (page, label, what) => snap(page, `${label}-${what}`, true);
const visit = async (page, route) => {
  await page.goto(base + route, { waitUntil: "networkidle" });
  await page.locator(".page").first().waitFor();
};
const settle = async (page) => {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(400);
};
const waiting = (promise) => {
  promise.catch(() => {});
  return promise;
};
const succeeds = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const visibleText = (scope, text, exact = false) => scope.getByText(text, { exact }).filter({ visible: true });
const absent = async (scope, text) => (await visibleText(scope, text).count()) === 0;
const shows = (scope, text, timeout = 3000) => succeeds(visibleText(scope, text).first().waitFor({ timeout }));
const toast = (scope, text) => succeeds(visibleText(scope, text, true).first().waitFor({ timeout: 3000 }));
const putAfter = async (page, pathname, click) => {
  const answer = waiting(
    page.waitForResponse((r) => new URL(r.url()).pathname === pathname && r.request().method() === "PUT", { timeout: 15_000 }),
  );
  await click();
  return (await answer.catch(() => null))?.status() ?? "no request";
};
const openRow = (page, name) => exactB(page, name).locator(".lib-open").click();
const exactB = (page, name) => page.locator(".libitem").filter({ has: page.locator("b", { hasText: new RegExp(`^${name}$`) }) });
const nextConfigPoll = (page, id) =>
  waiting(
    page.waitForResponse((r) => new URL(r.url()).pathname === `/api/events/${id}/config` && r.request().method() === "GET", {
      timeout: 15_000,
    }),
  );
const openSettings = async (page, ev, section) => {
  await visit(page, `/e/${ev.id}`);
  await visit(page, `/settings/${section}`);
  await settle(page);
};
const sessionSave = (page, ev, s) =>
  waiting(
    page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `/api/events/${ev.id}/sessions/${s.id}`),
  );
const FIRST_SAVE_HELD_MS = 1200;
const LATER_SAVE_HELD_MS = 1400;
const holdSave = (n) => new Promise((r) => setTimeout(r, n === 1 ? FIRST_SAVE_HELD_MS : LATER_SAVE_HELD_MS));

async function staleSession(page, w, label) {
  const ev = await freshEvent({ sessions: ["ورش العمل", "العشاء"] });
  await openSettings(page, ev, "sessions");
  await openRow(page, "ورش العمل");
  const editor = page.locator("form.rowform");
  const name = editor.getByLabel(w.sessionName);
  const time = editor.getByLabel(w.sessionTime);
  await name.waitFor();
  await nextConfigPoll(page, ev.id);
  await time.fill("16:00");
  const s = await sessionNamed(ev.id, "ورش العمل");
  await mate(
    "PATCH",
    `/events/${ev.id}/sessions/${s.id}`,
    { name: "ورش العمل التخصصية", startsAt: null, base: { name: "ورش العمل", startsAt: null } },
    200,
  );
  const answer = sessionSave(page, ev, s);
  await button(editor, w.save).click();
  const res = await answer;
  check(res.status() === 409, `${label} a save based on the old name is refused as stale (409)`);
  const sent = res.request().postDataJSON();
  check(sent?.base?.name === "ورش العمل" && sent?.base?.startsAt === null, `${label} the save carried the name and time it was based on`);
  await settle(page);
  const alert = editor.getByRole("alert");
  check(
    (await shows(alert, w.sessionChanged)) && (await alert.innerText()).includes("ورش العمل التخصصية"),
    `${label} the editor says a teammate changed it and shows the saved name`,
  );
  check(
    (await editor.isVisible()) && (await name.inputValue()) === "ورش العمل" && (await time.inputValue()) === "16:00",
    `${label} the typing is kept in the open editor`,
  );
  check(await button(editor, w.save).isDisabled(), `${label} a plain save waits for the person's choice`);
  let saved = await sessionNamed(ev.id, "ورش العمل التخصصية");
  check(saved?.startsAt === null && !(await sessionNamed(ev.id, "ورش العمل")), `${label} the teammate's rename is still saved`);
  await shot(page, label, "stale-save-conflict");
  const second = sessionSave(page, ev, s);
  await button(alert, w.keepMine).click();
  check((await second).status() === 200, `${label} "keep my value" saves`);
  await settle(page);
  check(!(await editor.isVisible()), `${label} the editor closes once saved`);
  saved = await sessionNamed(ev.id, "ورش العمل التخصصية");
  check(saved?.startsAt === "16:00", `${label} the rename stays and the time lands (${saved?.name}, ${saved?.startsAt})`);
  check(await exactB(page, "ورش العمل التخصصية").isVisible(), `${label} the list shows the renamed session`);
  await shot(page, label, "after-keep-mine");
  return ev;
}

async function pickedUp(page, w, label) {
  const ev = await freshEvent({ sessions: ["الاستقبال", "العشاء"] });
  await openSettings(page, ev, "sessions");
  const s = await sessionNamed(ev.id, "العشاء");
  await mate(
    "PATCH",
    `/events/${ev.id}/sessions/${s.id}`,
    { name: "العشاء الرسمي", startsAt: null, base: { name: "العشاء", startsAt: null } },
    200,
  );
  const started = Date.now();
  const seen = await succeeds(exactB(page, "العشاء الرسمي").waitFor({ timeout: 15_000 }));
  check(
    seen,
    `${label} the open Sessions page shows the teammate's rename without a reload (${Math.round((Date.now() - started) / 1000)} s)`,
  );
  await shot(page, label, "rename-picked-up");
  await openRow(page, "العشاء الرسمي");
  const editor = page.locator("form.rowform");
  const name = editor.getByLabel(w.sessionName);
  await name.fill("العشاء الختامي");
  await mate(
    "PATCH",
    `/events/${ev.id}/sessions/${s.id}`,
    { name: "العشاء الرسمي", startsAt: "21:00", base: { name: "العشاء الرسمي", startsAt: null } },
    200,
  );
  const alert = editor.getByRole("alert");
  const shown = await succeeds(alert.waitFor({ timeout: 15_000 }));
  check(
    shown && (await alert.innerText()).includes("21:00") && (await name.inputValue()) === "العشاء الختامي",
    `${label} the open editor shows the teammate's new time before saving, and keeps the typing`,
  );
  await shot(page, label, "open-sheet-sees-save");
  await button(alert, w.keepTheirs).click();
  check(
    (await name.inputValue()) === "العشاء الرسمي" &&
      (await editor.getByLabel(w.sessionTime).inputValue()) === "21:00" &&
      !(await alert.isVisible()),
    `${label} "keep the teammate's value" puts the saved values in the editor`,
  );
  const saved = await sessionNamed(ev.id, "العشاء الرسمي");
  check(saved?.startsAt === "21:00", `${label} nothing was written over the teammate's save`);
  await page.keyboard.press("Escape");
}

async function quickSwitches(page, label) {
  const a = `الإعلام ${made + 1}`;
  const b = `الرعاة ${made + 1}`;
  const ev = await freshEvent({ categories: [{ name: a }, { name: b }] });
  const reopen = async () => {
    await page.reload({ waitUntil: "networkidle" });
    await settle(page);
  };
  await openSettings(page, ev, "uses");
  await settle(page);
  const sw = (n) =>
    page
      .locator("label.switch")
      .filter({ hasText: new RegExp(`${n}(?![0-9])`) })
      .locator("input[type=checkbox]");
  check((await sw(a).isChecked()) && (await sw(b).isChecked()), `${label} both categories start on`);
  let held = 0;
  const bodies = [];
  await page.route(`**/api/events/${ev.id}/categories`, async (route) => {
    const n = ++held;
    bodies.push(route.request().postDataJSON());
    await holdSave(n);
    await route.continue();
  });
  const answers = [];
  page.on("response", (r) => {
    if (new URL(r.url()).pathname === `/api/events/${ev.id}/categories`) answers.push(r.status());
  });
  await sw(a).click();
  await sw(b).click();
  check(!(await sw(a).isChecked()) && !(await sw(b).isChecked()), `${label} both switches show off at once`);
  for (let i = 0; i < 40 && answers.length < 2; i++) await page.waitForTimeout(250);
  await settle(page);
  await page.unroute(`**/api/events/${ev.id}/categories`);
  check(answers.length === 2 && answers.every((s) => s === 200), `${label} both saves answered 200 (${answers.join(", ")})`);
  check(bodies.length === 2 && bodies.every((x) => Array.isArray(x.base)), `${label} each save carried the list it was built on`);
  const cfg = await config(ev.id);
  const lib = await mate("GET", "/library", undefined, 200);
  const idOf = (n) => lib.categories.find((c) => c.name === n)?.id;
  const on = cfg.categories.filter((x) => x.enabled).map((x) => x.categoryId);
  check(!on.includes(idOf(a)) && !on.includes(idOf(b)), `${label} both categories are off in the database`);
  await reopen();
  check(!(await sw(a).isChecked()) && !(await sw(b).isChecked()), `${label} after a reload both still show off`);
  await shot(page, label, "quick-switches-both-off");

  const order = [];
  let sent = 0;
  await page.route(`**/api/events/${ev.id}/categories`, async (route) => {
    const n = ++sent;
    order.push(`sent ${n}`);
    await holdSave(n);
    await route.continue();
  });
  const heard = (r) => {
    if (new URL(r.url()).pathname === `/api/events/${ev.id}/categories`) order.push(`answered ${r.status()}`);
  };
  page.on("response", heard);
  await sw(a).click();
  const showedOn = await sw(a).isChecked();
  await sw(a).click();
  check(showedOn && !(await sw(a).isChecked()), `${label} a quick reversal shows each tap at once (on, then off)`);
  for (let i = 0; i < 60 && order.filter((x) => x.startsWith("answered")).length < 2; i++) await page.waitForTimeout(250);
  await settle(page);
  page.off("response", heard);
  await page.unroute(`**/api/events/${ev.id}/categories`);
  check(
    order.join(", ") === "sent 1, answered 200, sent 2, answered 200",
    `${label} one save at a time for the switch (${order.join(", ")})`,
  );
  check(!(await sw(a).isChecked()), `${label} after both saves the switch still shows the last tap (off)`);
  const after = (await config(ev.id)).categories.filter((x) => x.enabled).map((x) => x.categoryId);
  check(!after.includes(idOf(a)), `${label} the database holds the last tap (off)`);
  await reopen();
  check(!(await sw(a).isChecked()), `${label} after a reload the reversed switch shows off`);
  await shot(page, label, "quick-reversal-ends-off");
  const mine = [];
  for (const k of [1, 2, 3]) {
    const r = await inPage(page, "POST", "/library/details", { labelAr: `تفصيل فحص ${ev.n}-${k}`, kind: "text" });
    if (r.status !== 201) throw new Error(`detail ${k}: ${r.status} ${r.data?.error}`);
    mine.push(r.data.detail.id);
  }
  const [d1, d2, d3] = mine;
  const detailsOn = async () => (await config(ev.id)).details.filter((x) => x.enabled && mine.includes(x.detailId)).map((x) => x.detailId);
  await mate("PUT", `/events/${ev.id}/details`, { ids: [d1, d2] }, 200);
  check(JSON.stringify(await detailsOn()) === JSON.stringify([d1, d2]), `${label} details: a full list lands whole`);
  await mate("PUT", `/events/${ev.id}/details`, { ids: [d1, d2, d3], base: [d1, d2] }, 200);
  check(JSON.stringify(await detailsOn()) === JSON.stringify([d1, d2, d3]), `${label} details: a detail tapped on goes to the end`);
  await mate("PUT", `/events/${ev.id}/details`, { ids: [d1, d2, d3], base: [d2, d3] }, 200);
  check(
    JSON.stringify(await detailsOn()) === JSON.stringify([d1, d2, d3]),
    `${label} details: tapped on again from a screen that saw it off, a detail keeps its place`,
  );
}

async function logo(page, w, label) {
  await freshEvent();
  await visit(page, "/setup");
  const preview = page.locator(".logo-box img");
  const before = await preview.getAttribute("src");
  await page.locator("input[type=file]").setInputFiles(TEXT_AS_PNG);
  check(await shows(page, w.logoNotImage), `${label} the identity page refuses a text file named .png, with the reason`);
  check((await preview.getAttribute("src")) === before, `${label} the refused file is not shown as the logo`);
  await shot(page, label, "identity-text-file-refused");
  const fresh = async () => {
    await visit(page, "/setup");
    if (!(await absent(page, w.logoNotImage))) throw new Error("the refusal from the last try still shows after a reload");
  };
  await fresh();
  await page.locator("input[type=file]").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG_SIGNATURE });
  check(
    (await shows(page, w.logoNotImage)) && (await preview.getAttribute("src")) === before,
    `${label} a PNG signature with no image is refused on the screen`,
  );
  await fresh();
  await page.locator("input[type=file]").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG_HEADER_ONLY });
  check(
    (await shows(page, w.logoNotImage)) && (await preview.getAttribute("src")) === before,
    `${label} a PNG header with no image data is refused by the browser's decode`,
  );
  await shot(page, label, "identity-corrupt-png-refused");
  const r = await putBranding(page, TEXT_LOGO);
  check(
    r.status === 400 && r.data?.error === "logo_not_image",
    `${label} the server refuses the same bytes sent past the screen (${r.status} ${r.data?.error})`,
  );
  const me = await inPage(page, "GET", "/me");
  check(me.data?.branding?.logo == null, `${label} no logo was saved`);
  await page.locator("input[type=file]").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
  await page.waitForFunction(() => document.querySelector(".logo-box img")?.getAttribute("src")?.startsWith("data:image/png;base64,iVBOR"));
  const pngSave = await putAfter(page, "/api/branding", () => button(page, w.save).last().click());
  check(pngSave === 200 && (await toast(page, w.saved)), `${label} a real PNG saves (${pngSave})`);
  await settle(page);
  const topbar = page.locator("header.topbar a.brand img").first();
  check(await topbar.evaluate((img) => img.complete && img.naturalWidth > 0), `${label} the top bar shows the saved logo as a picture`);
  await shot(page, label, "identity-real-logo");
  const goodLogo = `data:image/png;base64,${PNG.toString("base64")}`;
  for (const [format, header] of HEADER_ONLY_LOGOS) {
    const refusal = await putBranding(page, header);
    check(
      refusal.status === 400 && refusal.data?.error === "logo_not_image",
      `${label} the server refuses the header-only ${format} (${refusal.status})`,
    );
  }
  await fresh();
  check(
    await topbar.evaluate((img, expected) => img.src === expected && img.complete && img.naturalWidth > 0, goodLogo),
    `${label} the saved logo still renders after the refused writes`,
  );
  await shot(page, label, "logo-kept-after-header-only-uploads");
  await putBranding(page, null);
  await page.goto(`${base}/welcome`, { waitUntil: "networkidle" });
  await page.locator(".wz-body input[type=file]").first().waitFor({ state: "attached" });
  await page.locator(".wz-body input[type=file]").first().setInputFiles(TEXT_AS_PNG);
  check(await shows(page, w.logoNotImage), `${label} the first run's look step refuses it, with the reason`);
  check(
    !(await page.locator(".wz-body .logo-box img").first().getAttribute("src")).startsWith("data:image/png;base64,VGhp"),
    `${label} the first run does not take it as the logo`,
  );
  await shot(page, label, "first-run-text-file-refused");
}

async function storedLogo(page, w, label) {
  await freshEvent();
  await sql(`UPDATE branding SET logo = '${TEXT_LOGO}', name_en = 'Demo Organisation' WHERE org_id = '${seed.org}';`);
  const branding = async () => (await inPage(page, "GET", "/me")).data?.branding ?? {};
  await visit(page, "/setup");
  const identityName = `Demo Organisation ${label}`;
  await page.getByLabel(w.labelEn).fill(identityName);
  const nameSave = await putAfter(page, "/api/branding", () => button(page, w.save).last().click());
  check(
    nameSave === 200 && (await toast(page, w.saved)),
    `${label} the identity page saves a new name with the stored logo that predates the check (${nameSave})`,
  );
  check(await absent(page, w.logoNotImage), `${label} the identity page does not call the stored logo "not a picture"`);
  let b = await branding();
  check(b.nameEn === identityName && b.logo === TEXT_LOGO, `${label} the name is saved and the stored logo is left as it was`);
  await shot(page, label, "identity-stored-logo-name-saved");
  await page.goto(`${base}/welcome`, { waitUntil: "networkidle" });
  await page.locator(".wz-body input[type=file]").first().waitFor({ state: "attached" });
  const wizardName = `Demo Organisation ${label} first run`;
  await page.locator(".wz-body").getByLabel(w.labelEn).fill(wizardName);
  const wizardSave = await putAfter(page, "/api/branding", () => button(page.locator(".wz-foot"), w.next).click());
  check(wizardSave === 200, `${label} the first run's look step saves on Next (${wizardSave})`);
  await settle(page);
  check(await absent(page, w.logoNotImage), `${label} the first run's look step does not call the stored logo "not a picture"`);
  b = await branding();
  check(
    b.nameEn === wizardName && b.logo === TEXT_LOGO,
    `${label} the first run saves the name on Next and leaves the stored logo as it was`,
  );
  await shot(page, label, "first-run-stored-logo-saved");
  const lookStepReset = await inPage(page, "POST", "/settings/setup", { step: "look", state: null });
  if (lookStepReset.status !== 200) throw new Error(`setup step reset: ${lookStepReset.status}`);
  await visit(page, "/setup");
  await page.locator("input[type=file]").setInputFiles({ name: "logo.webp", mimeType: "image/webp", buffer: WEBP_ANIMATED });
  const taken = await succeeds(
    page.waitForFunction(() => document.querySelector(".logo-box img")?.getAttribute("src")?.startsWith("data:image/webp"), undefined, {
      timeout: 5000,
    }),
  );
  check(taken && (await absent(page, w.logoNotImage)), `${label} the identity page takes an animated WebP`);
  const webpSave = await putAfter(page, "/api/branding", () => button(page, w.save).last().click());
  check(webpSave === 200 && (await toast(page, w.saved)), `${label} an animated WebP saves (${webpSave})`);
  await settle(page);
  b = await branding();
  check(typeof b.logo === "string" && b.logo.startsWith("data:image/webp"), `${label} the saved logo is the animated WebP`);
  const topbar = page.locator("header.topbar a.brand img").first();
  check(await topbar.evaluate((img) => img.complete && img.naturalWidth > 0), `${label} the top bar shows the animated WebP as a picture`);
  await shot(page, label, "identity-animated-webp-saved");
  await putBranding(page, null);
}

async function statusWords(page, browser, profile, w, label, lang) {
  await inPage(page, "PUT", "/settings", { statusWords: {}, tentativeOn: true });
  const ev = await freshEvent({}, [
    { name: "TEST-ROW-NOT-CALLED" },
    { name: "TEST-ROW-NO-ANSWER", status: "no_answer" },
    { name: "TEST-ROW-CONFIRMED", status: "confirmed" },
    { name: "TEST-ROW-DECLINED", status: "declined" },
  ]);
  await openSettings(page, ev, "statuses");
  const confirmed = page.getByLabel(w.wordConfirmed, { exact: true });
  check(
    (await confirmed.inputValue()) === AR_STATUS.confirmed,
    `${label} the word for Confirmed starts as the Arabic word (${await confirmed.inputValue()})`,
  );
  check(await shows(page, w.wordsForArabic), `${label} the editor says the words are the Arabic screens' words`);
  await shot(page, label, "status-words-editor");
  if (lang === "en") {
    await page.locator("label.switch").filter({ hasText: w.useTentative }).locator("input[type=checkbox]").click();
  } else {
    await confirmed.fill("سيحضر");
  }
  const answer = waiting(page.waitForResponse((r) => new URL(r.url()).pathname === "/api/settings" && r.request().method() === "PUT"));
  await button(page, w.save).last().click();
  const sent = (await answer).request().postDataJSON();
  check(
    !Object.values(sent.statusWords ?? {}).some((x) => Object.values(EN_STATUS).includes(x)),
    `${label} the screen sent no English status label as a word`,
  );
  check(await toast(page, w.saved), `${label} saved`);
  const me = (await inPage(page, "GET", "/me")).data;
  const want = lang === "en" ? {} : { confirmed: "سيحضر" };
  check(
    JSON.stringify(me?.settings?.statusWords) === JSON.stringify(want),
    `${label} only the words set are stored (${JSON.stringify(me?.settings?.statusWords)})`,
  );
  const arCtx = await openContext(browser, { device: profile, lang: "ar", base, cookies: seed.sessions.admin, pinLanguage: true });
  try {
    const ar = await arCtx.newPage();
    await visit(ar, `/e/${ev.id}`);
    await ar.locator(".tag").first().waitFor();
    const tags = await ar.locator(".tag").allInnerTexts();
    check(
      tags.includes(AR_STATUS.not_called) && tags.includes(AR_STATUS.no_answer) && !tags.some((x) => Object.values(EN_STATUS).includes(x)),
      `${label} the Arabic guest list shows Arabic status words, no English label`,
    );
    if (lang === "ar") check(tags.includes("سيحضر"), `${label} the Arabic guest list shows the admin's own word`);
    await shot(ar, label, "arabic-guest-list-after-save");
    await sql(`UPDATE org_settings SET status_words = '${JSON.stringify(EN_STATUS)}' WHERE org_id = '${seed.org}'`);
    const healed = (await inPage(page, "GET", "/me")).data;
    check(
      JSON.stringify(healed?.settings?.statusWords) === "{}",
      `${label} words stored the old way read as the standard words (${JSON.stringify(healed?.settings?.statusWords)})`,
    );
    await ar.reload({ waitUntil: "networkidle" });
    await ar.locator(".tag").first().waitFor();
    const after = await ar.locator(".tag").allInnerTexts();
    check(
      after.includes(AR_STATUS.not_called) && !after.some((x) => Object.values(EN_STATUS).includes(x)),
      `${label} the Arabic guest list stays Arabic for a row saved the old way`,
    );
  } finally {
    await arCtx.close();
    await inPage(page, "PUT", "/settings", { statusWords: {}, tentativeOn: true });
  }
}

async function offlineCategory(page, ctx, w, label) {
  const name = `المتحدثون ${made + 1}`;
  await freshEvent({ categories: [{ name }] });
  await visit(page, "/settings/categories");
  await settle(page);
  await openRow(page, name);
  const editor = page.locator("form.rowform");
  const en = editor.getByLabel(w.labelEn);
  await en.fill("Speakers TEST");
  await ctx.setOffline(true);
  try {
    await button(editor, w.save).click();
    check(await shows(page, w.generic), `${label} offline, the failed save is said`);
    check((await editor.isVisible()) && (await en.inputValue()) === "Speakers TEST", `${label} the editor stays open with the typing`);
    await shot(page, label, "category-offline-kept");
  } finally {
    await ctx.setOffline(false);
  }
  await button(editor, w.save).click();
  await editor.waitFor({ state: "hidden", timeout: 8000 }).catch(() => {});
  check(!(await editor.isVisible()), `${label} back online, the same editor saves and closes`);
  const lib = await mate("GET", "/library", undefined, 200);
  check(lib.categories.find((c) => c.name === name)?.nameEn === "Speakers TEST", `${label} the typed English name is saved`);
}

(async () => {
  for (const engine of ["chromium", "webkit"]) {
    const profile = DEVICE_OF[engine];
    const browser = await playwright[engine].launch({ headless: true });
    try {
      for (const [lang, w] of Object.entries(words)) {
        const label = `${engine}-${lang}`;
        const ctx = await openContext(browser, { device: profile, lang, base, cookies: seed.sessions.admin, pinLanguage: true });
        try {
          const page = await ctx.newPage();
          page.setDefaultTimeout(10_000);
          const pageErrors = [];
          page.on("pageerror", (error) => cutByNavigation(error.message) || pageErrors.push(error.message));
          for (const [name, run] of [
            ["stale session", () => staleSession(page, w, label)],
            ["picked up", () => pickedUp(page, w, label)],
            ["quick switches", () => quickSwitches(page, label)],
            ["logo", () => logo(page, w, label)],
            ["stored logo", () => storedLogo(page, w, label)],
            ["status words", () => statusWords(page, browser, profile, w, label, lang)],
            ["offline category", () => offlineCategory(page, ctx, w, label)],
          ]) {
            try {
              await run();
            } catch (error) {
              check(false, `${label} ${name}: ${error.message.split("\n")[0]}`);
              await snap(page, `error-${label}-${name.replace(/ /g, "-")}`, true);
            }
          }
          check(pageErrors.length === 0, `${label} no page errors ${pageErrors.join(" | ")}`);
        } finally {
          await ctx.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  end();
})().catch((error) => {
  check(false, "settings walk stopped", error.message);
  end();
});
