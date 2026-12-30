const { playwright, DESK, PHONE, openContext, watchErrors, outDir, shooter, readSeed } = require("./lib/browser.cjs");
const { localBase, localSql, Client } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { openGuest } = require("./lib/guests.cjs");

const out = outDir(process.argv[2]);
const seed = readSeed();
const BASE = localBase(seed.base);
const E = seed.events;
const shot = shooter(out);
const sql = localSql(BASE);
const { check, note, end } = proofs();
const problems = [];
const accessRefusals = [];
const ROLE_OR_REACH_CHANGES = new Set(["mover", "switcher", "demoted", "promoted", "restorer", "racer", "shifter"]);
const ACCESS_ERRORS = ["forbidden", "forbidden_fields", "no_organisation", "two_factor_required"];
const EVENT_GONE = /هذه الفعالية غير متاحة لحسابك|This event is not available to your account/;
const PAGE_GONE = /هذه الصفحة غير متاحة لحسابك|This page is not available/;
const TWO_STEP = /التحقق بخطوتين|Two-step verification/;
const DOOR_OPENS_ON_THE_DAY = "قائمة الباب تفتح لموظف الباب يوم الفعالية";
const ME_POLL_SEEN_MS = 15000;
const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const EVENT_WORDS = [
  "ضيف تجريبي",
  "حفل تكريم الشركاء",
  "عشاء الافتتاح",
  "ملتقى الإعلام",
  "Partners' honours night",
  "Opening dinner",
  "Media forum",
];

const settles = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const appears = (loc, timeout = 10000) => settles(loc.waitFor({ timeout }));
const textOf = (loc) => loc.innerText({ timeout: 5000 }).catch(() => "");
const pathOf = (page) => new URL(page.url()).pathname;
const apiPath = (r) => new URL(r.url()).pathname;
const menu = (page) => page.locator("nav.sidemenu");
const head = (page, label) => menu(page).locator("button.menu-head", { hasText: label });
const eventGroup = (page) => menu(page).locator('[data-group="event"] > .menu-head');
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const refocus = (page) => page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
const setLastEvent = (page, id) => page.evaluate((e) => localStorage.setItem("protocol:lastEvent", e), id);
const markLoad = (page) =>
  page.evaluate(() => {
    window.__sameLoad = true;
  });
const sameLoad = (page) => page.evaluate(() => window.__sameLoad === true);
const mixed = (page) => page.evaluate(() => window.__mixed);
const twoFactorRefusal = async (r) => r.status() === 403 && (await r.json().catch(() => ({}))).error === "two_factor_required";
const until = async (ok, ms) => {
  for (const stop = Date.now() + ms; Date.now() < stop; await new Promise((r) => setTimeout(r, 100))) if (ok()) return true;
  return ok();
};
const goInApp = (page, to) =>
  page.evaluate((p) => {
    history.pushState(null, "", p);
    window.dispatchEvent(new Event("app:navigate"));
  }, to);

const admin = new Client(BASE);
for (const { name, value } of seed.sessions.admin) admin.cookies.set(name, value);
const adminCall = async (method, p, body) => (await admin.call(method, p, body)).status;
const putEvents = (who, events) => adminCall("PUT", `/api/members/${seed.members[who]}/events`, { events });
const setRole = (who, role) => adminCall("PATCH", `/api/members/${seed.members[who]}`, { role });

async function open(browser, who, device, lang = "ar") {
  const ctx = await openContext(browser, { device, lang, base: BASE, cookies: seed.sessions[who], pinLanguage: lang === "en" });
  await ctx.addInitScript(() => {
    window.__shellPainted = false;
    new MutationObserver(() => {
      if (document.querySelector(".topbar, nav.sidemenu, main.page")) window.__shellPainted = true;
    }).observe(document, { childList: true, subtree: true });
  });
  const page = await ctx.newPage();
  watchErrors(page, problems, `${who}/${lang}`);
  page.on("response", async (r) => {
    if (r.status() !== 403 || !apiPath(r).startsWith("/api/") || ROLE_OR_REACH_CHANGES.has(who)) return;
    const code = (await r.json().catch(() => ({}))).error;
    if (ACCESS_ERRORS.includes(code)) accessRefusals.push(`${who} ${r.request().method()} ${apiPath(r)} ${code}`);
  });
  page.on("console", (m) => {
    if (m.type() === "error" && !/status of 4\d\d|Content Security Policy|Refused to/.test(m.text()))
      problems.push(`${who}/${lang} console: ${m.text().slice(0, 160)}`);
  });
  return { ctx, page };
}

function watchForMixing(ctx, other) {
  return ctx.addInitScript((o) => {
    window.__mixed = [];
    const look = () => {
      const brand = document.querySelector(".topbar .brand b")?.textContent?.trim();
      if (!brand) return;
      const shown = [
        ...[...document.querySelectorAll(".home-event[data-event]")].map((e) => e.dataset.event),
        ...[...document.querySelectorAll('nav.sidemenu a[href^="/e/"]')].map((a) => a.getAttribute("href").split("/")[2]),
      ];
      const asOther = brand === o.name;
      const wrong = shown.filter((id) => (asOther ? o.mainIds.includes(id) : id === o.eventId));
      if (wrong.length && window.__mixed.length < 5) window.__mixed.push(`${brand}: ${[...new Set(wrong)].join(",")}`);
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true });
    setInterval(look, 50);
  }, other);
}

async function holdCalls(page, pick) {
  let release;
  let held = 0;
  const gate = new Promise((r) => {
    release = r;
  });
  const matcher = (url) => pick(new URL(url).pathname);
  const handler = async (route) => {
    if (pick(new URL(route.request().url()).pathname, route.request().method())) {
      held++;
      await gate;
    }
    await route.continue().catch(() => {});
  };
  await page.route(matcher, handler);
  return Object.assign(
    async () => {
      release();
      await page.unroute(matcher, handler);
    },
    { held: () => held },
  );
}
const holdMe = (page) => holdCalls(page, (p) => p === "/api/me");

function requestTrail(page) {
  const from = Date.now();
  const lines = [];
  const kept = (url) => /\/assets\/.+\.js$|\/api\/(me|events)$/.test(new URL(url).pathname);
  const add = (r, what) => kept(r.url()) && lines.push(`${Date.now() - from} ${what} ${new URL(r.url()).pathname}`);
  page.on("request", (r) => add(r, "asked"));
  page.on("requestfinished", (r) => add(r, "done"));
  page.on("requestfailed", (r) => add(r, `failed ${r.failure()?.errorText}`));
  return () => lines.slice(-40).join(", ");
}

const waitingOn = (page) =>
  page.evaluate(() => {
    const spinner = document.querySelector(".auth .app-wait")
      ? "the full-page wait"
      : document.querySelector("main.page .spinner")
        ? "the page wait"
        : "no wait";
    const files = performance
      .getEntriesByType("resource")
      .filter((e) => /\/assets\/(SignIn|auth-client|strings-signin)/.test(e.name))
      .map((e) => `${new URL(e.name).pathname} ${Math.round(e.responseEnd)} ms`);
    return `${spinner} at ${Math.round(performance.now())} ms; enrol files ${files.join(", ") || "none"}`;
  });

async function answerLater(page, address) {
  const calls = [];
  let open = false;
  const handler = async (route) => {
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    const call = { at: Date.now(), release, held: !open };
    calls.push(call);
    if (open) release();
    const res = await route.fetch().catch(() => null);
    await gate;
    await (res ? route.fulfill({ response: res }) : route.abort()).catch(() => {});
  };
  await page.route(`**${address}`, handler);
  const hand = (pick) => {
    for (const c of calls)
      if (c.held && pick(c)) {
        c.held = false;
        c.release();
      }
  };
  return {
    releaseBefore: (t) => hand((c) => c.at < t),
    waitingSince: (t) => calls.filter((c) => c.held && c.at >= t).length,
    stop: async () => {
      open = true;
      hand(() => true);
      await page.unroute(`**${address}`, handler);
    },
  };
}

const delayMe = (page, ms) =>
  page.route("**/api/me", async (route) => {
    await new Promise((r) => setTimeout(r, ms));
    await route.continue().catch(() => {});
  });

const countMe = (ctx) =>
  ctx.addInitScript(() => {
    const real = window.fetch;
    const me = (window.__me = { started: 0, now: 0, max: 0 });
    window.fetch = function (input, init) {
      const url = new URL(typeof input === "string" ? input : input.url, location.href);
      if (url.pathname !== "/api/me") return real.call(this, input, init);
      me.started++;
      me.max = Math.max(me.max, ++me.now);
      const p = real.call(this, input, init);
      p.then(
        () => me.now--,
        () => me.now--,
      );
      return p;
    };
  });

const eventDataIn = (page) =>
  page.evaluate((words) => {
    const text = document.body.innerText;
    return [
      ...words.filter((w) => text.includes(w)),
      ...[...document.querySelectorAll('a[href^="/e/"]')].slice(0, 3).map((a) => a.getAttribute("href")),
      ...[...document.querySelectorAll(".home-event, .funnel, .sx-doorbar")].slice(0, 3).map((el) => el.className),
    ].join(", ");
  }, EVENT_WORDS);

async function openResults(page, lang) {
  await page.getByRole("tab", { name: lang === "en" ? "Results" : "النتائج" }).click({ timeout: 20000 });
  await page.locator(".funnel button").first().waitFor({ timeout: 20000 });
}

async function openDrawer(page, label) {
  if (label !== "phone") return;
  await page.getByRole("button", { name: "Menu" }).click();
  await menu(page).waitFor();
}

async function signOut(page, label, lang) {
  await openDrawer(page, label);
  await menu(page)
    .getByRole("button", { name: lang === "en" ? "Sign out" : "تسجيل الخروج", exact: true })
    .click();
  await page
    .locator('input[type="password"]')
    .waitFor({ timeout: 20000 })
    .catch(() => null);
}

async function everyLinkOpens(page, who) {
  for (let i = 0; i < 6; i++) {
    const closed = menu(page).locator('button.menu-head[aria-expanded="false"]');
    if (!(await closed.count())) break;
    await closed.first().click();
  }
  const hrefs = await menu(page)
    .locator('a.navlink[href^="/"]')
    .evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  const refused = [];
  for (const href of hrefs) {
    await page.goto(BASE + href);
    await page.locator("main").first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(500);
    if (await page.getByText(PAGE_GONE).count()) refused.push(href);
  }
  check(
    refused.length === 0 && hrefs.length > 0,
    `${who}: every one of the menu's ${hrefs.length} links opens its page`,
    refused.join(" "),
  );
}

const homeTotals = (page) =>
  page.locator(".home-totals li").evaluateAll((els) =>
    els.map((el) => ({
      key: el.dataset.total,
      label: el.querySelector("span").innerText,
      value: el.querySelector("b").innerText,
      bottom: Math.round(el.getBoundingClientRect().bottom),
    })),
  );

async function confirmedSeatsAhead() {
  const rows = await Promise.all(
    [E.today, E.soon, E.later, E.undated].map(async (id) => (await admin.ok("GET", `/api/events/${id}/guests`)).guests),
  );
  return rows
    .flat()
    .filter((g) => g.status === "confirmed")
    .reduce((n, g) => n + g.seats, 0);
}

async function nextStepsLand(page) {
  const failed = (await admin.ok("GET", "/api/overview")).events.find((e) => e.id === E.today).invites.failed;
  const more = page.locator(".home-needs button.link", { hasText: "أخرى" });
  if (await more.count()) await more.click();
  const steps = await page.locator(".home-steps a").evaluateAll((as) =>
    as.map((a) => ({
      kind: a.dataset.step,
      href: a.getAttribute("href"),
      count: Number(/\d+/.exec(a.querySelector("b").innerText)?.[0] ?? 0),
    })),
  );
  const said = steps.map((x) => `${x.kind}:${x.count}:${x.href.replace("/e/", "")}`);
  const want = [
    `door:0:${E.today}/door`,
    `undelivered:${failed}:${E.today}/invitations`,
    `to_call:3:${E.today}`,
    `waiting:6:${E.today}`,
    `to_call:14:${E.soon}`,
    `waiting:11:${E.soon}`,
    `to_call:18:${E.later}`,
    "no_date:0:/settings/information",
    `to_call:8:${E.undated}`,
  ];
  check(
    want.every((x) => said.includes(x)) && said.length === want.length + 1,
    "admin: what needs them now is each event's real next step, with its count and its screen",
    said.join(" "),
  );
  await page.locator('.home-steps a[data-step="no_date"]').click();
  await page.waitForURL("**/settings/information");
  const information = page.locator('main form input[type="date"]');
  await information.waitFor({ timeout: 15000 });
  check(
    (await information.inputValue()) === "" && (await page.locator("main form input").first().inputValue()).includes("حفل التخرج"),
    "admin: the missing date's step opens that event's own information form",
  );
  await page.goBack();
  await page.locator(".home-next").waitFor({ timeout: 15000 });
  await page.evaluate(() => localStorage.removeItem("protocol:lastEvent"));
}

async function adminHome(cr) {
  const { ctx, page } = await open(cr, "admin", DESK);
  await page.goto(BASE + "/");
  await page.locator("main.home").waitFor({ timeout: 20000 });
  await page.locator(".home-event").first().waitFor();
  check(pathOf(page) === "/", "admin: home stays on the dashboard, not the last event", pathOf(page));
  check((await eventGroup(page).count()) === 0, "admin: before any event is opened in this browser, the home menu has no event group");
  const totals = await homeTotals(page);
  check(
    totals.map((x) => x.value).join(",") === `4,103,33,62,8,${await confirmedSeatsAhead()}`,
    "admin: totals cover the four real events ahead, seats included",
    totals.map((x) => `${x.key}=${x.value}`).join(","),
  );
  const upcoming = await page.locator(".home-event:not(.compact)").allInnerTexts();
  check(
    upcoming.length === 5 &&
      upcoming[0].includes("حفل تكريم الشركاء") &&
      upcoming[2].includes("فعالية تجريبية للعرض") &&
      upcoming[4].includes("حفل التخرج"),
    "admin: events ahead soonest first with the sample among them, undated last",
    upcoming.join(" | "),
  );
  check(
    (await textOf(page.locator(".home-note"))).includes("الفعالية التجريبية في القائمة أدناه، ولا تدخل في هذه الأرقام"),
    "admin: one line says the sample card is listed but not counted (5 cards, 4 events counted)",
  );
  check(
    (await textOf(page.locator(".home-setup"))).includes("أكملوا إعداد جهتكم 1/3"),
    "admin: the setup card counts the 2 steps done",
    await textOf(page.locator(".home-setup b")),
  );
  const col = await page.evaluate(() => {
    const painter = [document.querySelector(".menu-col"), document.querySelector("nav.sidemenu")].find(
      (x) => x && getComputedStyle(x).backgroundColor !== "rgba(0, 0, 0, 0)",
    );
    const c = painter.getBoundingClientRect();
    return { bottom: Math.round(c.bottom + window.scrollY), page: document.documentElement.scrollHeight };
  });
  check(
    col.page > 900 && col.bottom >= col.page - 1,
    "admin desktop: the menu's background and border run the page's full height",
    `${col.bottom} of ${col.page} px`,
  );
  const today = page.locator(`.home-next[data-event="${E.today}"]`);
  check((await today.locator(".he-figure").innerText()).startsWith("18"), "admin: the next event leads with its 18 confirmed guests");
  await nextStepsLand(page);
  check((await today.locator(".he-days").innerText()) === "اليوم", "admin: today's event says today");
  check(
    (await today.locator(".he-invites").innerText()).includes("أُرسلت 27 رسالة"),
    "admin: invitation progress shows on the event",
    (await today.locator(".he-invites").innerText()).replace(/\s+/g, " "),
  );
  check((await today.locator(".stbar-legend li").count()) >= 5, "admin: the status bar has its legend in the organisation's words");
  check((await page.locator(".home-event.compact").count()) === 2, "admin: past and closed events listed apart");
  const box = await menu(page).boundingBox();
  check(
    Boolean(box) && box.x > 1000 && (await page.locator(".menu-btn").isHidden()),
    "admin desktop: menu always on, on the right in Arabic, no menu button",
    box ? `x=${Math.round(box.x)}` : "hidden",
  );
  await shot(page, "01-admin-home-desktop-ar.png", true);

  await today.locator(".he-name").click();
  await page.waitForURL(`**/e/${E.today}`);
  await menu(page).locator('a[data-menu="guests"]').waitFor();
  check(
    (await head(page, "الضيوف").getAttribute("aria-expanded")) === "true" &&
      (await head(page, "يوم الفعالية").getAttribute("aria-expanded")) === "false",
    "admin: in an event, guests open and the other sub-groups folded",
  );
  await shot(page, "02-admin-event-menu-desktop-ar.png");
  await head(page, "يوم الفعالية").click();
  await head(page, "الضيوف").click();
  await page.reload();
  await menu(page).locator('a[data-menu="seating"]').waitFor();
  check(
    (await head(page, "الضيوف").getAttribute("aria-expanded")) === "false" &&
      (await menu(page).locator('a[data-menu="halls"]').isVisible()),
    "admin: folded and opened groups stay so after a reload",
  );
  await shot(page, "03-admin-groups-kept-desktop-ar.png");
  await page.goto(`${BASE}/e/${E.today}/seating`);
  await menu(page).locator('a[data-menu="seating"]').waitFor();
  await head(page, "يوم الفعالية").click();
  const here = head(page, "يوم الفعالية");
  check(
    (await here.getAttribute("aria-expanded")) === "false" && (await textOf(here.locator(".sr-only"))).includes("فيها الصفحة المفتوحة"),
    "admin: a folded group holding the open page says so in words, not by its dot alone",
    (await here.innerText()).replace(/\s+/g, " "),
  );
  await shot(page, "03b-admin-folded-group-here-desktop-ar.png");
  await here.click();
  await everyLinkOpens(page, "admin");
  await page.goto(BASE + "/");
  await page.locator("main.home").waitFor();
  await appears(eventGroup(page));
  check(
    (await textOf(eventGroup(page))).includes("حفل تكريم الشركاء") &&
      (await menu(page).locator(`a[href="/e/${E.today}/seating"]`).count()) === 1,
    "admin: back home, the menu keeps the last event opened in this browser",
  );
  await shot(page, "03c-admin-home-menu-last-event-desktop-ar.png");
  await ctx.close();
}

async function adminEnglish(cr) {
  {
    const { ctx, page } = await open(cr, "admin", DESK, "en");
    await page.goto(BASE + "/");
    await page.locator("main.home").waitFor({ timeout: 20000 });
    const box = await menu(page).boundingBox();
    check(Boolean(box) && box.x < 10, "admin desktop English: menu on the left", box ? `x=${Math.round(box.x)}` : "hidden");
    await shot(page, "04-admin-home-desktop-en.png", true);
    await ctx.close();
  }
  const { ctx, page } = await open(cr, "admin", { viewport: { width: 1280, height: 900 } }, "en");
  await page.goto(BASE + "/");
  await page.locator(".home-totals b").first().waitFor({ timeout: 20000 });
  const k = await homeTotals(page);
  check(
    k.length === 6 && new Set(k.map((x) => x.bottom)).size === 1 && k.every((x) => /^\d+$/.test(x.value) && x.label.length > 2),
    "admin at 1280 px English: the six numbers sit in one row, each with its label",
    k.map((x) => `${x.label}=${x.value}@${x.bottom}`).join(", "),
  );
  await shot(page, "04b-admin-kpis-1280-en.png");
  await ctx.close();
}

async function adminPhone(wk) {
  const { ctx, page } = await open(wk, "admin", PHONE);
  await page.goto(BASE + "/");
  await page.locator("main.home").waitFor({ timeout: 20000 });
  check(await menu(page).isHidden(), "admin phone: the menu hides until asked");
  check((await sideways(page)) <= 1, "admin phone: the dashboard fits the width", `${await sideways(page)}px extra`);
  await shot(page, "05-admin-home-phone-ar.png", true);
  await page.getByRole("button", { name: "القائمة" }).click();
  await menu(page).waitFor();
  await page.waitForTimeout(200);
  const modal = await page.evaluate(() => ({
    focusIn: Boolean(document.activeElement && document.activeElement.closest("nav.sidemenu")),
    dialog: document.querySelectorAll('.menu-col[role="dialog"][aria-modal="true"]').length,
    inertTop: document.querySelector(".topbar").inert,
    inertPage: Boolean(document.querySelector("main").closest("[inert]")),
  }));
  check(
    modal.focusIn && modal.dialog === 1 && modal.inertTop && modal.inertPage,
    "admin phone: the drawer takes the focus, is a modal dialog, and the page behind is inert",
    JSON.stringify(modal),
  );
  await shot(page, "06-admin-drawer-phone-ar.png");
  await page.keyboard.press("Escape");
  await menu(page).waitFor({ state: "hidden" });
  check(
    (await page.evaluate(() => document.activeElement && document.activeElement.classList.contains("menu-btn"))) &&
      !(await page.evaluate(() => document.querySelector(".topbar").inert)),
    "admin phone: Escape closes the drawer and the focus returns to the menu button",
  );
  await page.getByRole("button", { name: "القائمة" }).click();
  await menu(page).waitFor();
  await menu(page).locator('a[data-menu="events"]').click();
  await page.waitForURL("**/events");
  check(await menu(page).isHidden(), "admin phone: a menu link closes the drawer");
  await page.goto(`${BASE}/e/${E.soon}`);
  await page.getByRole("button", { name: "القائمة" }).click();
  await menu(page).locator('a[data-menu="guests"]').waitFor();
  await shot(page, "07-admin-event-drawer-phone-ar.png");
  await ctx.close();
}

async function narrowedManager(cr) {
  const { ctx, page } = await open(cr, "manager", DESK);
  await page.goto(BASE + "/");
  await page.locator("main.home").waitFor({ timeout: 20000 });
  await page.locator(".home-event").first().waitFor();
  const ids = await page.locator(".home-event").evaluateAll((els) => els.map((e) => e.getAttribute("data-event")));
  check(
    ids.length === 2 && ids.includes(E.soon) && ids.includes(E.later),
    "narrowed manager: the dashboard shows only their two events",
    String(ids.length),
  );
  await shot(page, "08-manager-narrowed-home-desktop-ar.png", true);
  await setLastEvent(page, E.today);
  await page.reload();
  await page.locator(".home-event").first().waitFor();
  await page.waitForTimeout(500);
  check((await eventGroup(page).count()) === 0, "narrowed manager: a last event beyond their reach gives the home menu no event group");
  await setLastEvent(page, E.soon);
  await page.reload();
  await appears(eventGroup(page));
  check(
    (await textOf(eventGroup(page))).includes("عشاء الافتتاح"),
    "narrowed manager: a last event within reach is the home menu's event group",
  );
  await ctx.close();
}

async function openDashboard(cr) {
  const { ctx, page } = await open(cr, "mover", DESK);
  await page.goto(BASE + "/");
  await page.locator(".home-event").first().waitFor({ timeout: 20000 });
  await markLoad(page);
  const cards = () => page.locator(".home-event").evaluateAll((els) => els.map((e) => e.getAttribute("data-event")));
  check(
    (await cards()).length === 2 && (await page.locator(`.home-event[data-event="${E.soon}"] .he-invites`).count()) === 1,
    "open dashboard: a manager sees two events with invitation figures",
  );
  check((await putEvents("mover", [E.soon])) === 200, "open dashboard: the admin narrows them to one event");
  let t0 = Date.now();
  await page
    .waitForFunction(
      (id) => {
        const els = [...document.querySelectorAll(".home-event")];
        return els.length === 1 && els[0].dataset.event === id;
      },
      E.soon,
      { timeout: 25000 },
    )
    .catch(() => null);
  let took = Date.now() - t0;
  check(
    (await cards()).join() === E.soon && took < ME_POLL_SEEN_MS && (await sameLoad(page)),
    "open dashboard: within 15 s, without a reload, only the event still assigned shows",
    `${(took / 1000).toFixed(1)} s`,
  );
  await shot(page, "08b-open-dashboard-narrowed-desktop-ar.png");
  await page.reload();
  await page.locator(".home-event").first().waitFor({ timeout: 20000 });
  await markLoad(page);
  check((await page.locator(".he-invites").count()) >= 1, "open dashboard: still a manager, the invitation figures show");
  check((await setRole("mover", "client")) === 200, "open dashboard: the admin makes them a client");
  t0 = Date.now();
  await page
    .waitForFunction(
      () => document.querySelectorAll(".he-invites").length === 0 && document.querySelectorAll(".home-event").length >= 1,
      null,
      { timeout: 25000 },
    )
    .catch(() => null);
  took = Date.now() - t0;
  check(
    (await page.locator(".he-invites").count()) === 0 && took < ME_POLL_SEEN_MS && (await sameLoad(page)),
    "open dashboard: as a client, the invitation figures go within 15 s without a reload",
    `${(took / 1000).toFixed(1)} s`,
  );
  await shot(page, "08c-open-dashboard-now-client-desktop-ar.png");
  check((await setRole("mover", "door")) === 200, "open dashboard: the admin makes them door staff");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForURL(/\/door$/, { timeout: 25000 }).catch(() => null);
  check(
    pathOf(page) === `/e/${E.soon}/door` && (await page.locator(".home-event").count()) === 0,
    "open dashboard: as door staff, the counts give way to the door list of their next event ahead",
    pathOf(page),
  );
  check(
    (await appears(page.getByText(DOOR_OPENS_ON_THE_DAY))) && (await page.getByText("هذه الفعالية غير متاحة لحسابك").count()) === 0,
    "open dashboard: that door list says it opens on the event day; its 403 is not taken for a lost access",
  );
  await ctx.close();
}

async function coordinator(cr) {
  const { ctx, page } = await open(cr, "coordinator", DESK);
  await page.goto(BASE + "/");
  await page.locator("main.home").waitFor({ timeout: 20000 });
  await page.goto(`${BASE}/e/${E.today}`);
  await menu(page).locator('a[data-menu="guests"]').waitFor();
  check(
    (await menu(page).locator('a[data-menu="import"], a[data-menu="users"], a[data-menu="halls"]').count()) === 0,
    "coordinator: no import, team or halls in the menu",
  );
  await shot(page, "09-coordinator-event-menu-desktop-ar.png");
  await everyLinkOpens(page, "coordinator");
  await ctx.close();
}

async function client(label, browser, device) {
  const { ctx, page } = await open(browser, "client", device);
  await page.goto(BASE + "/");
  await page.locator("main.home").waitFor({ timeout: 20000 });
  await page.locator(".home-event").first().waitFor();
  check(
    (await page.locator(".he-invites").count()) === 0 && (await page.locator('.he-links a[href$="/dashboard"]').count()) > 0,
    `client ${label}: counts without invitation figures, links to the client dashboard`,
  );
  if (label === "desktop") {
    await page.goto(`${BASE}/e/${E.today}/dashboard`);
    await menu(page).locator('a[data-menu="dashboard"]').waitFor();
    check(
      (await menu(page).locator('a[data-menu="guests"], a[data-menu="invitations"], a[data-menu="people"]').count()) === 0,
      "client: no guest list, invitations or directory in the menu",
    );
    await shot(page, "12-client-event-menu-desktop-ar.png");
    await everyLinkOpens(page, "client");
    await page.goto(BASE + "/");
    await page.locator("main.home").waitFor();
    await shot(page, "10-client-home-desktop-ar.png", true);
  } else {
    check((await sideways(page)) <= 1, "client phone: the dashboard fits the width");
    await shot(page, "11-client-home-phone-ar.png", true);
  }
  await ctx.close();
}

async function doorStaff(wk) {
  const { ctx, page } = await open(wk, "door", PHONE);
  const landsOnToday = async (what) => {
    await page.goto(BASE + "/");
    await page.waitForURL(/\/e\/[^/]+\/door$/, { timeout: 20000 }).catch(() => null);
    check(pathOf(page) === `/e/${E.today}/door`, what, pathOf(page));
  };
  await landsOnToday("door staff with no saved event: home opens today's door list, not the event furthest ahead");
  await setLastEvent(page, E.soon);
  await landsOnToday("door staff who last used another event: today's door list still comes first");
  await page.locator("main").first().waitFor();
  await page.waitForTimeout(1500);
  check((await page.getByText(DOOR_OPENS_ON_THE_DAY).count()) === 0, "door staff: the door list opens, not the event-day refusal");
  await shot(page, "13a-door-landing-today-phone-ar.png");
  await page.goto(`${BASE}/e/${E.today}/door`);
  await page.getByRole("button", { name: "القائمة" }).click();
  await menu(page).waitFor();
  const links = await menu(page)
    .locator('a.navlink[href^="/"]')
    .evaluateAll((as) => as.map((a) => a.dataset.menu));
  check(links.join(",") === "events,door", "door staff: the menu offers the events and the door only", links.join(","));
  await shot(page, "13-door-drawer-phone-ar.png");
  await ctx.close();
}

async function wizardExits(cr) {
  const { ctx, page } = await open(cr, "newA", DESK);
  await page.goto(BASE + "/");
  await page.waitForURL("**/welcome", { timeout: 20000 });
  await page.getByText("الخطوة 1 من 3").waitFor({ timeout: 15000 });
  check(
    await page.evaluate(() => window.__shellPainted === false),
    "new admin: neither the dashboard nor the menu paints before the first run opens",
  );
  let exits = 0;
  for (let i = 1; i <= 3; i++) {
    await page.getByText(`الخطوة ${i} من 3`).waitFor({ timeout: 15000 });
    if (await page.getByRole("button", { name: "ليس الآن" }).isVisible()) exits++;
    if (i === 1) await shot(page, "14-wizard-step1-desktop-ar.png");
    await page.getByRole("button", { name: "تخطي", exact: true }).click();
  }
  await page.getByText("جهتكم جاهزة").waitFor({ timeout: 15000 });
  check(exits === 3, "new admin: all 3 wizard steps offer «ليس الآن»", `${exits} of 3`);
  check(
    (await page.getByRole("button", { name: "ليس الآن" }).count()) === 0 &&
      (await page.getByRole("button", { name: "إلى الرئيسية" }).isVisible()),
    "new admin: the done screen offers «إلى الرئيسية» once, without a second «ليس الآن»",
  );
  await shot(page, "15-wizard-done-desktop-ar.png");
  await page.getByRole("button", { name: "إلى الرئيسية" }).click();
  await page.locator("main.home").waitFor({ timeout: 15000 });
  await appears(page.locator(".home-setup"));
  check(
    pathOf(page) === "/" &&
      (await textOf(page.locator(".home-setup"))).includes("أكملوا إعداد جهتكم 0/3") &&
      (await page.locator(".home-empty").isVisible()),
    "new admin: every step skipped, home keeps the setup card at 0/3 beside the empty state",
    await textOf(page.locator(".home-setup b")),
  );
  check((await menu(page).locator('a[data-menu="start"]').count()) === 1, "new admin: with every step skipped, «لنبدأ» stays in the menu");
  await shot(page, "15b-all-skipped-home-desktop-ar.png", true);
  await ctx.close();
}

async function notNow(label, browser, device) {
  const { ctx, page } = await open(browser, "newB", device);
  await page.goto(BASE + "/");
  if (label === "desktop") {
    await page.waitForURL("**/welcome", { timeout: 20000 });
    await page.getByText("الخطوة 1 من 3").waitFor({ timeout: 15000 });
    await page.getByRole("button", { name: "تخطي", exact: true }).click();
    await page.getByText("الخطوة 2 من 3").waitFor({ timeout: 15000 });
    await page.getByRole("button", { name: "ليس الآن" }).click();
  }
  await page.locator("main.home").waitFor({ timeout: 20000 });
  await page.locator(".home-setup").waitFor();
  check(
    pathOf(page) === "/" && (await textOf(page.locator(".home-setup"))).includes("أكملوا إعداد جهتكم 0/3"),
    `new admin ${label}: «ليس الآن» leads home; one step skipped still counts 0/3`,
    await textOf(page.locator(".home-setup b")),
  );
  if (label === "phone") check((await sideways(page)) <= 1, "new admin phone: the dashboard fits the width");
  await shot(page, `16-new-admin-home-${label}-ar.png`, true);
  if (label === "desktop") {
    check((await menu(page).locator('a[data-menu="start"]').count()) === 1, "new admin: «لنبدأ» stays in the menu while the setup is open");
    await page.getByRole("button", { name: "متابعة الإعداد" }).click();
    await page.waitForURL("**/start");
    check(await appears(page.getByText("بقيت 3 خطوات")), "new admin: the checklist counts the skipped step as still to do");
    await shot(page, "17-checklist-exit-desktop-ar.png");
    await page.getByRole("link", { name: "ليس الآن" }).click();
    await page.locator(".home-setup").waitFor({ timeout: 15000 });
    check(pathOf(page) === "/", "new admin: the checklist's «ليس الآن» leads home");
  } else {
    await page.locator(".home-setup").getByRole("button", { name: "إخفاء" }).click();
    await page.locator(".home-setup").waitFor({ state: "detached", timeout: 15000 });
    await page.getByText("أخفينا بطاقة الإعداد").waitFor();
    check(true, "new admin phone: «إخفاء» removes the setup card and says where it comes back");
    await shot(page, "18-new-admin-card-hidden-phone-ar.png");
    await page.goto(BASE + "/settings");
    const show = page.getByRole("button", { name: "أظهر «لنبدأ» في القائمة والرئيسية" });
    if (await appears(show)) {
      await Promise.all([page.waitForResponse((r) => apiPath(r) === "/api/me", { timeout: 15000 }).catch(() => null), show.click()]);
      await page.goto(BASE + "/");
    }
    check(
      await appears(page.locator(".home-setup"), 15000),
      "new admin phone: the Settings button named for the menu and home brings the setup card back",
    );
    await shot(page, "19-new-admin-card-back-phone-ar.png");
  }
  await ctx.close();
}

async function orgSwitch(cr) {
  const { ctx, page } = await open(cr, "switcher", DESK);
  const mainIds = ["today", "soon", "later", "undated", "past", "closed", "sample"].map((k) => E[k]);
  await watchForMixing(ctx, { name: "الجهة الثانية (تجريبي)", eventId: E.other, mainIds });
  await ctx.addInitScript((id) => localStorage.setItem("protocol:lastEvent", id), E.other);
  await page.goto(BASE + "/");
  await page.locator(".home-event").first().waitFor({ timeout: 20000 });
  check(
    (await page.locator(".home-event").count()) === 7 && (await page.locator(`.home-event[data-event="${E.other}"]`).count()) === 0,
    "switch: in the first organisation the dashboard shows its 7 events and not the second's",
  );
  let release = await holdMe(page);
  check(
    (await adminCall("DELETE", `/api/members/${seed.members.switcher}`)) === 200,
    "switch: the admin removes them, so their session moves to the second organisation",
  );
  await refocus(page);
  await page.waitForTimeout(7000);
  check(
    (await page.locator(`.home-event[data-event="${E.other}"]`).count()) === 0 && (await mixed(page)).length === 0,
    "switch: with \"who am I\" held back, the second organisation's event never paints under the first's name",
    (await mixed(page)).join(" | "),
  );
  await shot(page, "20-switch-me-held-desktop-ar.png");
  await release();
  await refocus(page);
  check(
    await settles(
      page.waitForFunction(
        (id) =>
          document.querySelector(".topbar .brand b")?.textContent === "الجهة الثانية (تجريبي)" &&
          document.querySelector(`.home-event[data-event="${id}"]`),
        E.other,
        { timeout: 20000 },
      ),
    ),
    'switch: once "who am I" answers, the second organisation\'s name and event show together',
  );
  await shot(page, "21-switch-second-org-desktop-ar.png");
  await sql(
    [
      `INSERT INTO member (id, organization_id, user_id, role, created_at) SELECT 'mem_shui_${seed.run}_switcher_back', '${seed.orgs.main}', id, 'manager', ${Date.now()} FROM "user" WHERE email = '${seed.emails.switcher}';`,
      `UPDATE session SET active_organization_id = '${seed.orgs.main}' WHERE user_id = (SELECT id FROM "user" WHERE email = '${seed.emails.switcher}');`,
    ].join(" "),
  );
  await page.evaluate(() => {
    window.__mixed = [];
  });
  release = await holdMe(page);
  await refocus(page);
  await page.waitForTimeout(7000);
  check(
    (await mixed(page)).length === 0,
    "switch back: with \"who am I\" held, the first organisation's events never paint under the second's name",
    (await mixed(page)).join(" | "),
  );
  await release();
  await refocus(page);
  await page.waitForFunction((n) => document.querySelectorAll(".home-event").length === n, 7, { timeout: 20000 }).catch(() => null);
  await refocus(page);
  await page.waitForTimeout(3000);
  check(
    (await page.locator(".home-event").count()) === 7 &&
      (await page.locator(`.home-event[data-event="${E.other}"]`).count()) === 0 &&
      (await menu(page).locator(`a[href^="/e/${E.other}"]`).count()) === 0 &&
      (await mixed(page)).length === 0,
    "switch back: the first organisation's 7 events, and neither a cached card nor the menu's last event from the second",
    (await mixed(page)).join(" | "),
  );
  await shot(page, "22-switch-back-first-org-desktop-ar.png", true);
  await ctx.close();
}

async function revoked(label, browser, device, lang) {
  const { ctx, page } = await open(browser, "revoked", device, lang);
  await ctx.addInitScript((id) => localStorage.setItem("protocol:lastEvent", id), E.later);
  if (label === "phone") check((await putEvents("revoked", [E.soon, E.later])) === 200, "revoked phone: the admin gives both events back");
  await page.goto(BASE + "/");
  await page.locator(".home-event").first().waitFor({ timeout: 20000 });
  const laterLinks = () => menu(page).locator(`a[href^="/e/${E.later}"]`).count();
  await openDrawer(page, label);
  check(
    await appears(menu(page).locator(`a[href^="/e/${E.later}"]`).first()),
    `revoked ${label}: the menu keeps their last event while they reach it`,
  );
  if (label === "phone") await page.keyboard.press("Escape");
  check((await putEvents("revoked", [E.soon])) === 200, `revoked ${label}: the admin takes that event away, the tab still open`);
  await page.waitForFunction(() => document.querySelectorAll(".home-event").length === 1, null, { timeout: 25000 }).catch(() => null);
  const atOnce = await laterLinks();
  await openDrawer(page, label);
  await page.waitForTimeout(3000);
  check(
    (await page.locator(".home-event").count()) === 1 &&
      atOnce === 0 &&
      (await laterLinks()) === 0 &&
      (await eventGroup(page).count()) === 0,
    `revoked ${label}: once the dashboard shows the one event left, the menu holds no link or name of the one taken away`,
    `links at once ${atOnce}`,
  );
  await shot(page, `23-revoked-menu-${label}-${lang}.png`);
  if (label === "phone") await page.keyboard.press("Escape");
  await page.goto(BASE + "/events");
  await page.locator(".page").first().waitFor();
  await page.waitForTimeout(1000);
  check(
    (await page.locator(`a[href="/e/${E.later}"]`).count()) === 0 && (await page.locator(`a[href="/e/${E.soon}"]`).count()) >= 1,
    `revoked ${label}: the events list holds only the event left`,
  );
  await ctx.close();
}

async function sampleOnly(label, browser, device, lang) {
  const words = lang === "en" ? "These are the sample event's numbers" : "هذه أرقام الفعالية التجريبية";
  const { ctx, page } = await open(browser, "sampler", device, lang);
  await page.goto(BASE + "/");
  const next = page.locator(".home-next");
  await next.waitFor({ timeout: 20000 });
  const leads = `${await next.getAttribute("data-event")} ${await next.innerText()}`.replace(/\s+/g, " ");
  check(
    leads.startsWith(E.sampleOnly) &&
      leads.includes(lang === "en" ? "No guests yet" : "لا ضيوف بعد") &&
      (await page.locator(".home-event:not(.compact)").count()) === 1 &&
      (await textOf(page.locator(".home-note"))).includes(words) &&
      (await page.locator(".home-event.compact").count()) === 1,
    `sample only ${label} ${lang}: the empty sample ahead is the event shown, and a line says these are the sample's numbers`,
    `${leads} / ${await textOf(page.locator(".home-note"))}`,
  );
  await shot(page, `24-sample-only-${label}-${lang}.png`, true);
  await ctx.close();
}

async function drawerWidened(browser, engine, lang) {
  const { ctx, page } = await open(browser, "admin", { viewport: { width: 1000, height: 800 } }, lang);
  await page.goto(BASE + "/");
  await page.locator("main.home").waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: lang === "en" ? "Menu" : "القائمة" }).click();
  await menu(page).waitFor();
  const state = () =>
    page.evaluate(() => ({
      dialog: document.querySelectorAll('.menu-col[role="dialog"]').length,
      back: document.querySelectorAll(".drawer-back").length,
      inertTop: document.querySelector(".topbar").inert,
      inertPage: Boolean(document.querySelector("main").closest("[inert]")),
      menuShown: getComputedStyle(document.querySelector("nav.sidemenu")).display !== "none",
      btnShown: getComputedStyle(document.querySelector(".menu-btn")).display !== "none",
    }));
  const opened = await state();
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.waitForTimeout(400);
  const wide = await state();
  check(
    opened.dialog === 1 && wide.dialog === 0 && wide.back === 0 && !wide.inertTop && !wide.inertPage && wide.menuShown,
    `drawer ${engine} ${lang}: widened past 1024 px with the drawer open, the page is live again and the menu is the column`,
    JSON.stringify(wide),
  );
  await page
    .locator(".home-next .he-name")
    .first()
    .click({ timeout: 5000 })
    .catch(() => {});
  check(
    await settles(page.waitForURL(/\/e\/[^/]+$/, { timeout: 10000 })),
    `drawer ${engine} ${lang}: a card on the widened page opens its event`,
  );
  await shot(page, `25-drawer-widened-${engine}-${lang}.png`);
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.waitForTimeout(400);
  const narrow = await state();
  check(
    !narrow.menuShown && narrow.btnShown && narrow.dialog === 0 && !narrow.inertPage,
    `drawer ${engine} ${lang}: narrowed again, the drawer stays closed behind its button`,
    JSON.stringify(narrow),
  );
  await ctx.close();
}

async function shrink(label, browser, device, lang) {
  if (label === "phone") check((await putEvents("shrinker", [E.soon, E.later])) === 200, "shrink phone: the admin gives both events back");
  const { ctx, page } = await open(browser, "shrinker", device, lang);
  await ctx.addInitScript((id) => localStorage.setItem("protocol:lastEvent", id), E.later);
  await page.goto(BASE + "/events");
  await page.locator(`a.eventcard[href="/e/${E.later}"]`).waitFor({ timeout: 20000 });
  const laterShown = () => page.evaluate((id) => document.querySelectorAll(`a[href^="/e/${id}"]`).length, E.later);
  const before = await laterShown();
  const release = await holdMe(page);
  check((await putEvents("shrinker", [E.soon])) === 200, `shrink ${label}: the admin takes one event away while "who am I" is held back`);
  await refocus(page);
  await page.waitForTimeout(4000);
  const held = await laterShown();
  check(
    before > 1 && held === 0 && (await page.locator(".notice.err").count()) === 0,
    `shrink ${label} ${lang}: with "who am I" held, the events list and the menu drop every link to the event taken away, without an error`,
    `links before ${before}, held ${held}`,
  );
  await shot(page, `26-shrink-me-held-${label}-${lang}.png`);
  await release();
  await refocus(page);
  await page
    .waitForFunction(
      ([soon, later]) =>
        document.querySelectorAll(`a.eventcard[href="/e/${soon}"]`).length === 1 && !document.querySelector(`a[href^="/e/${later}"]`),
      [E.soon, E.later],
      { timeout: 20000 },
    )
    .catch(() => null);
  check(
    (await laterShown()) === 0 && (await page.locator(`a.eventcard[href="/e/${E.soon}"]`).count()) === 1,
    `shrink ${label} ${lang}: once "who am I" answers, the list holds the one event left and nothing of the other`,
  );
  await ctx.close();
}

async function twoTabs(label, browser, device, lang) {
  const who = label === "phone" ? "leaver2" : "leaver";
  const { ctx, page: first } = await open(browser, who, device, lang);
  const second = await ctx.newPage();
  watchErrors(second, problems, `${who}/${lang} second tab`);
  await second.goto(`${BASE}/e/${E.today}`);
  await second.getByText("ضيف تجريبي").first().waitFor({ timeout: 20000 });
  await first.goto(BASE + "/");
  await first.locator("main.home").waitFor({ timeout: 20000 });
  const release = await holdMe(second);
  const refused = settles(second.waitForResponse((r) => r.status() === 401 && apiPath(r).startsWith("/api/"), { timeout: 20000 }));
  await signOut(first, label, lang);
  await refocus(second);
  const got401 = await refused;
  await second.waitForTimeout(500);
  const left = await eventDataIn(second);
  check(
    got401 && left === "",
    `two tabs ${label} ${lang}: signed out in one tab, the other shows no event data after its first 401, "who am I" held`,
    left || (got401 ? "" : "no 401 seen"),
  );
  await shot(second, `27-two-tabs-after-401-${label}-${lang}.png`);
  await release();
  await refocus(second);
  check(
    await appears(second.locator('input[type="password"]'), 20000),
    `two tabs ${label} ${lang}: once "who am I" answers, the other tab shows the sign-in screen`,
  );
  await ctx.close();
}

async function dropped(label, browser, device, lang) {
  if (label === "phone") check((await putEvents("dropper", [E.soon, E.later])) === 200, "dropped phone: the admin gives the event back");
  const { ctx, page: inv } = await open(browser, "dropper", device, lang);
  const door = await ctx.newPage();
  watchErrors(door, problems, `dropper/${lang} door tab`);
  await inv.goto(`${BASE}/e/${E.soon}/invitations`);
  await openResults(inv, lang);
  const counters = await inv.locator(".funnel button").count();
  await door.goto(`${BASE}/e/${E.soon}/door`);
  await door.locator(".sx-doorbar").waitFor({ timeout: 20000 });
  check(
    counters === 6,
    `dropped ${label} ${lang}: the invitations results show their six counters and the door list its counts`,
    `${counters} counters`,
  );
  const releaseInv = await holdMe(inv);
  const releaseDoor = await holdMe(door);
  check(
    (await putEvents("dropper", [E.later])) === 200,
    `dropped ${label}: the admin takes the event away, both pages open and "who am I" held`,
  );
  const shown = await Promise.all([inv, door].map((page) => appears(page.getByText(EVENT_GONE), 20000)));
  const leftInv = await eventDataIn(inv);
  const leftDoor = await eventDataIn(door);
  check(
    shown[0] && leftInv === "",
    `dropped ${label} ${lang}: the open invitations page says the event is not available, with no counters or results`,
    leftInv,
  );
  check(
    shown[1] && leftDoor === "",
    `dropped ${label} ${lang}: the open door list says the event is not available, with no names or counts`,
    leftDoor,
  );
  await shot(inv, `28-dropped-invitations-${label}-${lang}.png`, true);
  await shot(door, `29-dropped-door-${label}-${lang}.png`, true);
  await releaseInv();
  await releaseDoor();
  await inv.goto(`${BASE}/e/${E.soon}/invitations`);
  check(
    (await appears(inv.getByText(EVENT_GONE), 20000)) && (await inv.locator(".funnel").count()) === 0,
    `dropped ${label} ${lang}: opened again from its address, the invitations page stays unavailable`,
  );
  await ctx.close();
}

async function demoted(label, browser, device, lang) {
  if (label === "phone") check((await setRole("demoted", "manager")) === 200, "demoted phone: the admin makes them a manager again");
  const { ctx, page } = await open(browser, "demoted", device, lang);
  await countMe(ctx);
  await page.goto(`${BASE}/e/${E.soon}/invitations`);
  await openResults(page, lang);
  const counters = await page.locator(".funnel button").count();
  await delayMe(page, 12000);
  await page.waitForFunction(() => window.__me.now === 0, null, { timeout: 15000 }).catch(() => null);
  await page.evaluate(() => {
    window.__me.started = 0;
    window.__me.max = 0;
  });
  const forbidden = page
    .waitForResponse((r) => r.status() === 403 && apiPath(r).startsWith("/api/"), { timeout: 30000 })
    .then(
      () => Date.now(),
      () => 0,
    );
  check(
    counters === 6 && (await setRole("demoted", "client")) === 200,
    `demoted ${label}: six counters on the results, then the admin makes them a client`,
  );
  const at = await forbidden;
  await page.waitForTimeout(1000);
  const left = await eventDataIn(page);
  const shownCounters = await page.locator(".funnel button").count();
  check(
    at > 0 && left === "" && shownCounters === 0,
    `demoted ${label} ${lang}: 1 s after the first 403, no results or counters show, "who am I" 12 s late`,
    at ? `${shownCounters} counters; ${left}` : "no 403 seen",
  );
  await shot(page, `30-demoted-after-403-${label}-${lang}.png`, true);
  await page.waitForTimeout(9000);
  const me = await page.evaluate(() => window.__me);
  check(
    me.max <= 1,
    `demoted ${label} ${lang}: the refusals share one "who am I" read at a time while it is late`,
    `${me.started} started, at most ${me.max} at once`,
  );
  check(
    (await appears(page.getByText(PAGE_GONE), 40000)) && (await page.locator(".funnel").count()) === 0,
    `demoted ${label} ${lang}: once "who am I" answers, the route check says the page is not available to a client`,
  );
  await shot(page, `31-demoted-route-check-${label}-${lang}.png`, true);
  await ctx.close();
}

async function promoted(label, browser, device, lang) {
  if (label === "phone")
    check((await setRole("promoted", "coordinator")) === 200, "promoted phone: the admin makes them a coordinator again");
  const { ctx, page } = await open(browser, "promoted", device, lang);
  await page.goto(`${BASE}/e/${E.today}`);
  await page.getByText("ضيف تجريبي").first().waitFor({ timeout: 20000 });
  const rows = await page.getByText(/ضيف تجريبي/).count();
  const release = await holdMe(page);
  const twoStep = settles(page.waitForResponse(twoFactorRefusal, { timeout: 30000 }));
  check(
    rows > 0 && (await setRole("promoted", "admin")) === 200,
    `promoted ${label}: guest rows show, then the admin makes them an admin`,
    `${rows} rows`,
  );
  const got = await twoStep;
  await page.waitForTimeout(1000);
  const left = await eventDataIn(page);
  check(
    got && left === "",
    `promoted ${label} ${lang}: 1 s after the authenticator step is due, no guest row shows, "who am I" held`,
    got ? left : "no two_factor_required seen",
  );
  await shot(page, `32-promoted-after-403-${label}-${lang}.png`, true);
  await release();
  await refocus(page);
  check(
    await appears(page.getByText(TWO_STEP).first(), 20000),
    `promoted ${label} ${lang}: once "who am I" answers, the authenticator setup opens`,
  );
  await shot(page, `33-promoted-enrol-${label}-${lang}.png`);
  await ctx.close();
}

async function counted(label, browser, device, lang) {
  if (label === "phone") check((await putEvents("counter", [E.soon, E.later])) === 200, "counted phone: the admin gives the event back");
  const { ctx, page } = await open(browser, "counter", device, lang);
  await page.goto(`${BASE}/e/${E.soon}/dashboard`);
  const arrived = page.getByText(/حضر \(ضيوف\)|Arrived \(guests\)/);
  const before = await appears(arrived, 20000);
  const summary = `/api/events/${E.soon}/arrivals/summary`;
  const release = await holdCalls(page, (p) => p.startsWith("/api/") && p !== summary);
  await page.waitForTimeout(5000);
  const refused = settles(page.waitForResponse((r) => r.status() === 404 && apiPath(r) === summary, { timeout: 20000 }));
  check(
    before && (await putEvents("counter", [E.later])) === 200,
    `counted ${label}: the arrival count shows, then the admin takes the event away with every other read held`,
  );
  const got = await refused;
  const shown = await appears(page.getByText(EVENT_GONE), 3000);
  check(
    got && shown && (await arrived.count()) === 0,
    `counted ${label} ${lang}: the arrival count's own 404 makes the dashboard say the event is not available`,
    got ? "" : "no 404 seen",
  );
  await shot(page, `34-counted-after-404-${label}-${lang}.png`, true);
  await release();
  await ctx.close();
}

async function upload(label, browser, device, lang) {
  const who = label === "phone" ? "uploader2" : "uploader";
  const { ctx, page: card } = await open(browser, who, device, lang);
  const other = await ctx.newPage();
  await card.goto(`${BASE}/e/${E.soon}/card`);
  await card.locator('[data-testid="card-bg-file"]').waitFor({ state: "attached", timeout: 20000 });
  const before = await eventDataIn(card);
  await other.goto(BASE + "/");
  await other.locator("main.home").waitFor({ timeout: 20000 });
  const release = await holdCalls(card, (p, method) => p.startsWith("/api/") && !(method === "PUT" && p.endsWith("/card/background")));
  await card.waitForTimeout(5000);
  await signOut(other, label, lang);
  const refused = settles(card.waitForResponse((r) => r.status() === 401 && apiPath(r).endsWith("/card/background"), { timeout: 20000 }));
  await card
    .locator('[data-testid="card-bg-file"]')
    .setInputFiles({ name: "background.png", mimeType: "image/png", buffer: ONE_PIXEL_PNG });
  const got = await refused;
  await card.waitForTimeout(500);
  const left = await eventDataIn(card);
  check(
    before !== "" && got && left === "",
    `upload ${label} ${lang}: the card background's 401 after signing out elsewhere leaves no card or event link, every other read held`,
    got ? left : "no 401 seen",
  );
  await shot(card, `35-upload-after-401-${label}-${lang}.png`, true);
  await release();
  await refocus(card);
  check(
    await appears(card.locator('input[type="password"]'), 20000),
    `upload ${label} ${lang}: once "who am I" answers, the sign-in screen shows`,
  );
  await ctx.close();
}

async function restored(label, browser, device, lang) {
  if (label === "phone")
    check(
      (await setRole("restorer", "manager")) === 200 && (await putEvents("restorer", [E.soon, E.later])) === 200,
      "restored phone: the admin makes them a manager of both events again",
    );
  const { ctx, page } = await open(browser, "restorer", device, lang);
  const eventGone = page.getByText(EVENT_GONE);
  await page.goto(`${BASE}/e/${E.soon}`);
  await page.getByText("ضيف تجريبي").first().waitFor({ timeout: 20000 });
  check(
    (await putEvents("restorer", [E.later])) === 200 && (await appears(eventGone, 20000)),
    `restored ${label} ${lang}: the event taken away, the open guest list says it is not available`,
  );
  check(
    (await putEvents("restorer", [E.soon, E.later])) === 200 && (await appears(page.getByText("ضيف تجريبي").first(), 30000)),
    `restored ${label} ${lang}: the event given back, the same tab shows its guest list again`,
  );
  await goInApp(page, `/e/${E.soon}/halls`);
  await page.locator(".sx-hallhead").first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(1000);
  const releaseMe = await holdMe(page);
  const releaseList = await holdCalls(page, (p) => p === "/api/events");
  check(
    (await setRole("restorer", "coordinator")) === 200,
    `restored ${label}: the admin makes them a coordinator, "who am I" and the events list held`,
  );
  let sawGone = false;
  const watcher = setInterval(() => {
    eventGone.count().then(
      (n) => {
        if (n) sawGone = true;
      },
      () => {},
    );
  }, 100);
  const forbidden = settles(page.waitForResponse((r) => r.status() === 403 && r.request().method() === "PATCH", { timeout: 20000 }));
  if ((await page.locator(".sx-hallhead").first().getAttribute("aria-expanded")) === "false")
    await page.locator(".sx-hallhead").first().click();
  await page.locator("form.sx-hallform input.input").first().fill("القاعة الكبرى (تجريبي)");
  await page.locator("form.sx-hallform button.btn.primary").first().click();
  const got = await forbidden;
  await page.waitForTimeout(3000);
  await releaseMe();
  await refocus(page);
  const routeCheck = await appears(page.getByText(PAGE_GONE), 20000);
  await goInApp(page, `/e/${E.soon}`);
  const opened = await appears(page.getByText("ضيف تجريبي").first(), 20000);
  clearInterval(watcher);
  check(
    got && !sawGone && routeCheck && opened,
    `restored ${label} ${lang}: a manager's action refused to the coordinator never says the event is unavailable; with the list held, its guest list opens`,
    got ? `unavailable seen ${sawGone}, halls refused ${routeCheck}, guest list ${opened}` : "no 403 seen",
  );
  await shot(page, `36-restored-coordinator-${label}-${lang}.png`, true);
  await releaseList();
  await ctx.close();
}

async function raced(label, browser, device, lang) {
  if (label === "phone") check((await setRole("racer", "manager")) === 200, "raced phone: the admin makes them a manager again");
  const { ctx, page } = await open(browser, "racer", device, lang);
  const trail = requestTrail(page);
  const guestRows = page.locator("main.page li.guest");
  await page.goto(`${BASE}/e/${E.soon}`);
  await guestRows.first().waitFor({ timeout: 20000 });
  const rows = await guestRows.count();
  const star = (await openGuest(page)).locator(".starpick button").first();
  await star.waitFor({ timeout: 10000 });
  const guestReads = [`/api/events/${E.soon}/guests`, `/api/events/${E.soon}/messages`];
  const releasePolls = await holdCalls(page, (p) => guestReads.includes(p));
  const releaseList = await holdCalls(page, (p) => p === "/api/events");
  const me = await answerLater(page, "/api/me");
  const polling = await until(() => releasePolls.held() > 0, 15000);
  check(
    rows === 40 && polling && (await setRole("racer", "coordinator")) === 200,
    `raced ${label}: the guest list shows its 40 rows and its next poll is held, then the admin makes them a coordinator`,
    `${rows} rows, poll held ${polling}`,
  );
  const first = page
    .waitForResponse((r) => r.status() === 403 && r.request().method() === "PATCH", { timeout: 15000 })
    .then(
      (r) => r.json().then((b) => b.error),
      () => "",
    );
  const clickedAt = Date.now();
  await star.click();
  const code = await first;
  await page.waitForTimeout(500);
  me.releaseBefore(clickedAt);
  const asked = await until(() => me.waitingSince(clickedAt) > 0, 8000);
  const hidden = await guestRows.count();
  check(
    code === "forbidden_fields" && asked && hidden === 0,
    `raced ${label} ${lang}: a coordinator's refused star holds the page back, a "who am I" read started after it on its way`,
    `${code || "no 403 seen"}; ${hidden} rows; read waiting ${asked}`,
  );
  await page.evaluate(() => {
    window.__rowsSeen = 0;
    setInterval(() => {
      window.__rowsSeen = Math.max(window.__rowsSeen, document.querySelectorAll("main.page li.guest").length);
    }, 30);
  });
  const second = settles(page.waitForResponse(twoFactorRefusal, { timeout: 15000 }));
  check((await setRole("racer", "admin")) === 200, `raced ${label}: the admin makes them an admin, that read still on its way`);
  await releasePolls();
  const got = await second;
  await page.waitForTimeout(1000);
  me.releaseBefore(Date.now());
  await page.waitForTimeout(3000);
  const seen = await page.evaluate(() => window.__rowsSeen);
  check(
    got && seen === 0,
    `raced ${label} ${lang}: after the authenticator step's refusal, the answer of a "who am I" read started before it never shows the guest list again`,
    got ? `${seen} rows` : "no two_factor_required seen",
  );
  await shot(page, `37-raced-second-refusal-${label}-${lang}.png`, true);
  await me.stop();
  await releaseList();
  const enrol = await appears(page.getByText(TWO_STEP).first(), 20000);
  const seenAll = await page.evaluate(() => window.__rowsSeen);
  check(
    enrol && seenAll === 0,
    `raced ${label} ${lang}: once a read started after it answers, the authenticator setup opens, no guest row shown on the way`,
    enrol ? `${seenAll} rows seen` : `${seenAll} rows seen; ${await waitingOn(page)}; requests ${trail()}`,
  );
  await shot(page, `38-raced-enrol-${label}-${lang}.png`);
  await ctx.close();
}

const feedRows = (page) => page.locator("ul.feed li");
const noUpdates = (page) => page.getByText(/لا تحديثات بعد|No updates yet/);

async function shifted(label, browser, device, lang) {
  const reset = await setRole("shifter", "manager");
  const { ctx, page } = await open(browser, "shifter", device, lang);
  await page.goto(`${BASE}/e/${E.soon}/dashboard`);
  await feedRows(page).first().waitFor({ timeout: 20000 });
  const team = await feedRows(page).count();
  await goInApp(page, `/e/${E.soon}/invitations`);
  await openResults(page, lang);
  await delayMe(page, 1500);
  const forbidden = settles(
    page.waitForResponse((r) => r.status() === 403 && apiPath(r).startsWith(`/api/events/${E.soon}`), { timeout: 30000 }),
  );
  check(
    reset === 200 && team === 30 && (await setRole("shifter", "client")) === 200,
    `shifted ${label}: the dashboard showed 30 team activity rows; on the invitations results, the admin makes them a client`,
    `${team} rows`,
  );
  const routeCheck = (await forbidden) && (await appears(page.getByText(PAGE_GONE), 40000));
  const releaseFeed = await holdCalls(page, (p) => p === `/api/events/${E.soon}/activity`);
  await goInApp(page, `/e/${E.soon}/dashboard`);
  const opened = await appears(page.locator("main h1"), 20000);
  await page.waitForTimeout(500);
  const shown = await feedRows(page).count();
  check(
    routeCheck && opened && shown === 0,
    `shifted ${label} ${lang}: once "who am I" says client, the event's dashboard opened again shows no team activity from the cache`,
    `route check ${routeCheck}, dashboard ${opened}, ${shown} rows`,
  );
  await shot(page, `39-shifted-dashboard-again-${label}-${lang}.png`, true);
  await releaseFeed();
  check(
    (await appears(noUpdates(page), 15000)) && (await feedRows(page).count()) === 0,
    `shifted ${label} ${lang}: then the client's own feed shows, with no team activity`,
  );
  await ctx.close();
}

async function watched(label, browser, device, lang) {
  const reset = await setRole("shifter", "manager");
  const { ctx, page } = await open(browser, "shifter", device, lang);
  await page.goto(`${BASE}/e/${E.soon}/dashboard`);
  await feedRows(page).first().waitFor({ timeout: 20000 });
  const team = await feedRows(page).count();
  const releaseFeed = await holdCalls(page, (p) => p === `/api/events/${E.soon}/activity`);
  await page.evaluate(
    (word) => {
      window.__asClient = -1;
      setInterval(() => {
        if ((document.querySelector("nav.sidemenu .who")?.textContent ?? "").includes(word))
          window.__asClient = Math.max(window.__asClient, document.querySelectorAll("ul.feed li").length);
      }, 30);
    },
    lang === "en" ? "Client" : "العميل",
  );
  check(
    reset === 200 && team === 30 && (await setRole("shifter", "client")) === 200,
    `watched ${label}: the open dashboard shows 30 team activity rows, then the admin makes them a client, the activity read held`,
    `${team} rows`,
  );
  const asClient = await settles(page.waitForFunction(() => window.__asClient >= 0, null, { timeout: 25000 }));
  await page.waitForTimeout(2000);
  const shown = await page.evaluate(() => window.__asClient);
  check(
    asClient && shown === 0,
    `watched ${label} ${lang}: once "who am I" says client, the open dashboard shows no team activity row`,
    asClient ? `${shown} rows` : "the menu never named a client",
  );
  await shot(page, `40-watched-client-${label}-${lang}.png`, true);
  await releaseFeed();
  check(
    (await appears(noUpdates(page), 15000)) && (await feedRows(page).count()) === 0,
    `watched ${label} ${lang}: then the client's own feed shows, with no team activity`,
  );
  await ctx.close();
}

(async () => {
  const cr = await playwright.chromium.launch();
  const wk = await playwright.webkit.launch();
  const PAIR = [
    ["desktop", cr, DESK, "ar"],
    ["phone", wk, PHONE, "en"],
  ];
  try {
    await adminHome(cr);
    await adminEnglish(cr);
    await adminPhone(wk);
    await narrowedManager(cr);
    await openDashboard(cr);
    await coordinator(cr);
    await client("desktop", cr, DESK);
    await client("phone", wk, PHONE);
    await doorStaff(wk);
    await wizardExits(cr);
    await notNow("desktop", cr, DESK);
    await notNow("phone", wk, PHONE);
    await orgSwitch(cr);
    for (const walk of [revoked, sampleOnly]) for (const profile of PAIR) await walk(...profile);
    await drawerWidened(cr, "chromium", "en");
    await drawerWidened(wk, "webkit", "ar");
    for (const walk of [shrink, twoTabs, dropped, demoted, promoted, counted, upload, restored, raced, shifted, watched])
      for (const profile of PAIR) await walk(...profile);
    check(
      accessRefusals.length === 0,
      "every other account browsed its pages without one 403 about access",
      accessRefusals.slice(0, 5).join(" | "),
    );
  } catch (e) {
    check(false, "stopped", e.message.split("\n")[0]);
  } finally {
    await cr.close();
    await wk.close();
  }
  for (const p of problems) note(p);
  end();
})();
