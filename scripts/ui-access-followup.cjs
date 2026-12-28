const { playwright, DESK, PHONE, openContext, watchErrors, outDir, shooter, readSeed } = require("./lib/browser.cjs");
const { localBase, Client } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const out = outDir(process.argv[2]);
const seed = readSeed();
const BASE = localBase(seed.base);
const { E1, E2 } = seed.events;
const HALLS_POLL_MS = 4000;
const HALLS_LIMIT_MS = HALLS_POLL_MS + 1000;
const ONE_RENDER_MS = 400;
const ME_LATE_MS = 12000;
const shot = shooter(out);
const { check, note, end } = proofs();
const problems = [];

const settles = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const appears = (loc, timeout = 10000) => settles(loc.first().waitFor({ timeout }));
const gone = (loc, timeout = 10000) => settles(loc.first().waitFor({ state: "detached", timeout }));

async function open(browser, who, device, lang) {
  const ctx = await openContext(browser, { device, lang, base: BASE, cookies: seed.sessions[who], pinLanguage: lang === "en" });
  await ctx.addInitScript(() => {
    window.__me = [];
    const real = window.fetch;
    window.fetch = function (input, init) {
      const p = real.call(this, input, init);
      const url = new URL(typeof input === "string" ? input : input.url, location.href);
      if (url.pathname === "/api/me")
        p.then((r) => r.clone().json()).then(
          (b) => window.__me.push({ at: performance.now(), reach: b?.access?.reach ?? null, role: b?.role ?? null }),
          () => {},
        );
      return p;
    };
    window.__watch = (s) => {
      clearInterval(window.__watchTimer);
      window.__last = -1;
      const hit = () => (s.text ? document.body.innerText.includes(s.text) : document.querySelectorAll(s.sel).length >= s.min);
      window.__watchTimer = setInterval(() => {
        if (hit()) window.__last = performance.now();
      }, 30);
    };
  });
  const page = await ctx.newPage();
  watchErrors(page, problems, `${who}/${lang}`);
  page.on("console", (m) => {
    if (m.type() === "error" && !/status of 4\d\d|Content Security Policy|Refused to/.test(m.text()))
      problems.push(`${who}/${lang} console: ${m.text().slice(0, 160)}`);
  });
  return { ctx, page };
}

const admin = new Client(BASE);
for (const { name, value } of seed.sessions.admin) admin.cookies.set(name, value);
const adminCall = async (method, p, body) => (await admin.call(method, p, body)).status;
const reach = (member, events) => adminCall("PUT", `/api/members/${seed.members[member]}/events`, { events });

async function lastReach(page) {
  await page.waitForFunction(() => window.__me.length > 0, null, { timeout: 20000 });
  return page.evaluate(() => window.__me.at(-1).reach);
}
async function reachMoved(page, before, timeout = 25000) {
  const moved = await settles(page.waitForFunction((b) => window.__me.some((m) => m.reach !== b), before, { timeout }));
  return moved ? page.evaluate((b) => window.__me.find((m) => m.reach !== b).at, before) : null;
}
const shownAfter = (page, t) => page.evaluate((at) => (window.__last < 0 ? -1 : Math.round(window.__last - at)), t);
const countIs = (page, selector, n, timeout) =>
  settles(page.waitForFunction(([sel, count]) => document.querySelectorAll(sel).length === count, [selector, n], { timeout }));

const L = (lang) =>
  lang === "en"
    ? {
        events: "Events",
        pageGone: "This page is not available to your account.",
        eventGone: "This event is not available to your account.",
        one: "On in 1 event",
        none: "Not on in any event",
      }
    : {
        events: "الفعاليات",
        pageGone: "هذه الصفحة غير متاحة لحسابك.",
        eventGone: "هذه الفعالية غير متاحة لحسابك.",
        one: "مفعل في فعالية واحدة",
        none: "غير مفعل في أي فعالية",
      };

async function directory(browser, device, label, lang) {
  const tag = `${label} ${lang}`;
  const s = L(lang);
  const later = seed.laterOnly.name;
  const filterHasLater = (page) => page.locator(`select[aria-label="${s.events}"] option[value="${E2}"]`);

  check((await reach("mgrPeople", [E1, E2])) === 200, `directory ${tag}: the manager reaches both events`);
  let { ctx, page } = await open(browser, "mgrPeople", device, lang);
  await page.goto(`${BASE}/people`);
  await page.locator("a.person").first().waitFor({ timeout: 20000 });
  const before = await page.locator("a.person").count();
  const shownFirst = await appears(page.getByText(later), 5000);
  check(
    shownFirst && before === 3 && (await filterHasLater(page).count()) === 1,
    `directory ${tag}: three people, the later event's guest among them, the later event in the filter`,
    `${before} rows`,
  );
  await shot(page, `${label}-${lang}-01-directory-both.png`);
  let r0 = await lastReach(page);
  await page.evaluate((text) => window.__watch({ text }), later);
  check((await reach("mgrPeople", [E1])) === 200, `directory ${tag}: the admin narrows them to the earlier event, the tab kept open`);
  let moved = await reachMoved(page, r0);
  const filterGone = await gone(filterHasLater(page), 20000);
  const stillShown = (await page.getByText(later).count()) > 0;
  check(
    moved !== null && filterGone && !stillShown,
    `directory ${tag}: once the filter drops the later event, its guest is gone from the directory`,
    moved === null ? "who am I never moved" : `filter gone ${filterGone}, name shown ${stillShown}`,
  );
  const rows = await countIs(page, "a.person", 2, 15000);
  check(
    rows,
    `directory ${tag}: the directory reads again for the new reach: the earlier event's two people`,
    `${await page.locator("a.person").count()} rows`,
  );
  let late = moved === null ? null : await shownAfter(page, moved);
  check(
    late !== null && late <= ONE_RENDER_MS,
    `directory ${tag}: the old list never paints after "who am I" reports the smaller reach, not even as a placeholder`,
    late === null ? "who am I never moved" : `last seen ${late} ms after`,
  );
  await shot(page, `${label}-${lang}-02-directory-narrowed.png`);
  await ctx.close();

  check((await reach("mgrPeople", [E1, E2])) === 200, `person ${tag}: both events again`);
  ({ ctx, page } = await open(browser, "mgrPeople", device, lang));
  await page.goto(`${BASE}/people/${seed.person}`);
  const two = await countIs(page, ".timeline li", 2, 20000);
  check(two, `person ${tag}: a person invited to both events shows both`);
  r0 = await lastReach(page);
  await page.evaluate(() => window.__watch({ sel: ".timeline li", min: 2 }));
  await reach("mgrPeople", [E1]);
  moved = await reachMoved(page, r0);
  const one = await countIs(page, ".timeline li", 1, 15000);
  late = moved === null ? null : await shownAfter(page, moved);
  check(
    moved !== null && one && late <= ONE_RENDER_MS,
    `person ${tag}: after the narrowing the history shows only the earlier event, never both`,
    moved === null ? "who am I never moved" : `one ${one}, both last seen ${late} ms after`,
  );
  await shot(page, `${label}-${lang}-03-person-narrowed.png`);
  await ctx.close();

  await reach("mgrPeople", [E1, E2]);
  ({ ctx, page } = await open(browser, "mgrPeople", device, lang));
  await page.goto(`${BASE}/people/${seed.laterOnly.personId}`);
  check(await appears(page.locator("h1", { hasText: later }), 20000), `person ${tag}: the later event's guest has a page`);
  r0 = await lastReach(page);
  await page.evaluate((text) => window.__watch({ text }), later);
  await reach("mgrPeople", [E1]);
  moved = await reachMoved(page, r0);
  const unavailable = await appears(page.getByText(s.pageGone), 15000);
  late = moved === null ? null : await shownAfter(page, moved);
  check(
    moved !== null && unavailable && late <= ONE_RENDER_MS,
    `person ${tag}: after the narrowing that page says it is not available, the name gone at once`,
    moved === null ? "who am I never moved" : `unavailable ${unavailable}, name last seen ${late} ms after`,
  );
  await shot(page, `${label}-${lang}-04-person-gone.png`);
  await ctx.close();

  await reach("mgrPeople", [E1, E2]);
  ({ ctx, page } = await open(browser, "mgrPeople", device, lang));
  await page.goto(`${BASE}/settings/categories`);
  const row = page.locator("span.grow", { hasText: lang === "en" ? "Sponsors (sample)" : seed.laterCategory });
  const usedOnce = await appears(row.getByText(s.one), 15000);
  check(usedOnce, `library ${tag}: the later event's category is on in one event`);
  r0 = await lastReach(page);
  await page.evaluate((text) => window.__watch({ text }), s.one);
  await reach("mgrPeople", [E1]);
  moved = await reachMoved(page, r0);
  const none = await appears(row.getByText(s.none), 15000);
  late = moved === null ? null : await shownAfter(page, moved);
  check(
    moved !== null && none && late <= ONE_RENDER_MS,
    `library ${tag}: after the narrowing it is on in no event, the old count gone at once`,
    moved === null ? "who am I never moved" : `none ${none}, old count last seen ${late} ms after`,
  );
  await shot(page, `${label}-${lang}-05-library-narrowed.png`);
  await ctx.close();
}

const isHallsRead = (request) => request.method() === "GET" && new URL(request.url()).pathname === `/api/events/${E2}/halls`;
const hallsReads = (page, sink) =>
  page.on("request", (r) => {
    if (isHallsRead(r)) sink.push(Date.now());
  });
const nextHallsRead = (page) => settles(page.waitForResponse((r) => isHallsRead(r.request()), { timeout: HALLS_POLL_MS + 2000 }));

async function halls(browser, device, label, lang, extras) {
  const tag = `${label} ${lang}`;
  const s = L(lang);
  const form = (page) => page.locator("form.sx-hallform");

  check((await reach("mgrGone", [E1, E2])) === 200, `halls ${tag}: the manager reaches both events`);
  let { ctx, page } = await open(browser, "mgrGone", device, lang);
  await page.goto(`${BASE}/e/${E2}/halls`);
  await page.locator(".sx-hallhead").first().click();
  check(await appears(form(page), 20000), `halls ${tag}: the halls editor opens on the later event`);
  await page.waitForTimeout(1500);
  const changed = Date.now();
  await reach("mgrGone", [E1]);
  const left = await appears(page.getByText(s.eventGone), 20000);
  const took = Date.now() - changed;
  check(
    left && took <= HALLS_LIMIT_MS && (await form(page).count()) === 0,
    `halls ${tag}: the event taken away, the editor says it is not available within ${HALLS_LIMIT_MS / 1000} s`,
    `${left ? took : "never in 20000"} ms`,
  );
  await shot(page, `${label}-${lang}-06-halls-event-gone.png`);
  await ctx.close();

  const demotedMember = `/api/members/${seed.members.mgrDemoted}`;
  check((await adminCall("PATCH", demotedMember, { role: "manager" })) === 200, `halls ${tag}: the second manager is a manager`);
  ({ ctx, page } = await open(browser, "mgrDemoted", device, lang));
  await page.goto(`${BASE}/e/${E2}/halls`);
  await page.locator(".sx-hallhead").first().click();
  await appears(form(page), 20000);
  await page.waitForTimeout(1500);
  await page.route("**/api/me", async (route) => {
    await new Promise((r) => setTimeout(r, ME_LATE_MS));
    await route.continue().catch(() => {});
  });
  const demoted = Date.now();
  check(
    (await adminCall("PATCH", demotedMember, { role: "client" })) === 200,
    `halls ${tag}: the admin makes them a client, "who am I" 12 s late`,
  );
  const formGone = await gone(form(page), 20000);
  const tookGone = Date.now() - demoted;
  const deleteLeft = await page.locator("button.link.danger").count();
  check(
    formGone && tookGone <= HALLS_LIMIT_MS && deleteLeft === 0,
    `halls ${tag}: the hall form and its delete leave within ${HALLS_LIMIT_MS / 1000} s`,
    `${formGone ? tookGone : "never in 20000"} ms`,
  );
  await shot(page, `${label}-${lang}-07-halls-client-held.png`);
  const routed = await appears(page.getByText(s.pageGone), 30000);
  check(routed, `halls ${tag}: once "who am I" answers, the halls page is not available to a client`);
  await shot(page, `${label}-${lang}-08-halls-client-routed.png`);
  await ctx.close();

  ({ ctx, page } = await open(browser, "mgrIdle", device, lang));
  const reads = [];
  hallsReads(page, reads);
  await page.goto(`${BASE}/e/${E2}/halls`);
  await page.locator(".sx-hallhead").first().click();
  await appears(form(page), 20000);
  await page.waitForTimeout(800);
  const typed = lang === "en" ? "Grand hall, not saved yet" : "القاعة الكبرى، لم تحفظ بعد";
  const nameBox = form(page).locator("input.input").first();
  await nameBox.fill(typed);
  let mark = reads.length;
  const polled = await nextHallsRead(page);
  await page.waitForTimeout(ONE_RENDER_MS);
  check(
    polled && (await nameBox.inputValue()) === typed,
    `halls ${tag}: a hall's unsaved name stays across a read that brings the same halls`,
    `${reads.length - mark} reads, value kept ${(await nameBox.inputValue()) === typed}`,
  );
  await shot(page, `${label}-${lang}-09-halls-typing-kept.png`);
  await page.locator(".sx-hallhead", { hasText: lang === "en" ? "Tables hall (sample)" : "قاعة الطاولات (تجريبي)" }).click();
  await page.locator(".sx-ttile").first().click();
  const sheet = page.getByRole("dialog");
  await sheet.waitFor({ timeout: 10000 });
  const tableTyped = lang === "en" ? "Top table, not saved" : "الطاولة الأولى، لم تحفظ";
  const tableBox = sheet.locator("input.input").first();
  await tableBox.fill(tableTyped);
  mark = reads.length;
  const polledSheet = await nextHallsRead(page);
  await page.waitForTimeout(ONE_RENDER_MS);
  check(
    polledSheet && (await sheet.count()) === 1 && (await tableBox.inputValue()) === tableTyped,
    `halls ${tag}: a table sheet's unsaved name stays across a read that brings the same halls`,
    `${reads.length - mark} reads`,
  );
  await shot(page, `${label}-${lang}-10-table-typing-kept.png`);
  await ctx.close();

  if (!extras) return;
  for (const [name, where] of [
    ["door", `/e/${E2}/door`],
    ["cards page", `/e/${E2}/cards`],
  ]) {
    ({ ctx, page } = await open(browser, "mgrIdle", device, lang));
    const seen = [];
    hallsReads(page, seen);
    await page.goto(`${BASE}${where}`);
    await page.locator("main.page").first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(2000);
    const settled = seen.length;
    await page.waitForTimeout(12000);
    check(
      seen.length - settled === 0,
      `halls ${tag}: the ${name} makes no halls read in 12 s idle`,
      `${settled} on opening, ${seen.length - settled} after`,
    );
    await ctx.close();
  }
  ({ ctx, page } = await open(browser, "mgrIdle", device, lang));
  await page.goto(`${BASE}/e/${E2}/halls`);
  await page.locator(".sx-hallhead").first().click();
  await appears(form(page), 20000);
  await page.waitForTimeout(2000);
  const calls = {};
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith("/api/")) return;
    const key = `${r.method()} ${u.pathname.replace(E2, ":event")}`;
    calls[key] = (calls[key] ?? 0) + 1;
  });
  await page.waitForTimeout(60000);
  const total = Object.values(calls).reduce((a, b) => a + b, 0);
  check(
    (calls["GET /api/events/:event/halls"] ?? 0) <= 16,
    `halls ${tag}: requests in one idle minute on the halls page: ${total}`,
    JSON.stringify(calls),
  );
  check(
    (calls["GET /api/events/:event"] ?? 0) <= 1,
    `halls ${tag}: one poll: the event's status comes with the halls read, the event itself is not read again`,
    `${calls["GET /api/events/:event"] ?? 0} event reads`,
  );
  await ctx.close();
}

(async () => {
  const cr = await playwright.chromium.launch();
  const wk = await playwright.webkit.launch();
  try {
    for (const [label, browser, device, lang, extras] of [
      ["desktop", cr, DESK, "ar", true],
      ["desktop", cr, DESK, "en", false],
      ["phone", wk, PHONE, "ar", true],
      ["phone", wk, PHONE, "en", false],
    ]) {
      await directory(browser, device, label, lang);
      await halls(browser, device, label, lang, extras);
    }
  } catch (e) {
    check(
      false,
      "stopped",
      String(e?.message ?? e)
        .split("\n")[0]
        .slice(0, 200),
    );
  } finally {
    await cr.close();
    await wk.close();
  }
  for (const p of problems) note(p);
  end();
})();
