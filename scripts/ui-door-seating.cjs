const path = require("node:path");
const { playwright, DESK, PHONE, openContext, outDir, readSeed, watchErrors } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const out = outDir(process.argv[2]);
const seed = readSeed();
const BASE = localBase(seed.base);
const STEP_TIMEOUT_MS = 15000;
const DETAIL_MAX = 220;
const LIGHT_PAGE_FOR_COOKIES = "/icon.svg";
const ANSWERED_4XX = /status of 4\d\d/;
const WEBKIT_SELECT_CSP = /Refused to apply a stylesheet|style-src/;
const FAILED_READ = /Failed to load resource|Failed to fetch|Load failed|NetworkError/i;
const GAP_CHIP_STRIPES = [
  [254, 243, 242],
  [255, 255, 255],
];
const RUNS = [
  { tag: "chromium-ar", engine: "chromium", lang: "ar", kind: "laptop" },
  { tag: "chromium-en", engine: "chromium", lang: "en", kind: "laptop" },
  { tag: "webkit-ar", engine: "webkit", lang: "ar", kind: "phone" },
  { tag: "webkit-en", engine: "webkit", lang: "en", kind: "phone" },
].filter((r) => !process.env.ONLY || process.env.ONLY.split(",").includes(r.tag));

const problems = [];
const { check, end } = proofs();
async function step(what, fn) {
  try {
    await fn();
  } catch (e) {
    check(false, what, `stopped: ${String(e.message).split("\n")[0]}`.slice(0, DETAIL_MAX));
  }
}

const W = {
  ar: {
    noneIn: "لم يحضر أحد بعد",
    noMatch: "لا أحد بهذا البحث في هذه القاعة",
    table: (n) => `طاولة ${n}`,
    offline: "انقطع الاتصال",
    liveOff: "لا يوجد اتصال",
    takeOff: "أزله من اللوحة",
    undo: "تراجع",
    two: { phone: "ضع ضيفين", laptop: "اسحب ضيفين" },
    reversed: "الرقم الأول أكبر من الأخير",
    cancel: "إلغاء",
    noUndo: "لا تراجع عن الحذف",
    eleven: "11 طاولة",
    oneSeated: "ضيف واحد مسكن. حذفها يزيله من اللوحة.",
    kept: "ما كتبته باق هنا",
    draft: "قاعة المسودة",
    theirs: "قاعة الزميل",
    stillToCome: "بقي شخص واحد",
    takeOffAll: "احذف وأزل",
  },
  en: {
    noneIn: "Nobody in yet",
    noMatch: "Nobody matches in this hall",
    table: (n) => `Table ${n}`,
    offline: "connection dropped",
    liveOff: "No connection",
    takeOff: "Take off the board",
    undo: "Undo",
    two: { phone: "Put 2 guests", laptop: "Drag 2 guests" },
    reversed: "The first number is bigger than the last",
    cancel: "Cancel",
    noUndo: "cannot be undone",
    eleven: "11 tables",
    oneSeated: "has 1 guest placed. Deleting it takes the guest off the board.",
    kept: "What you typed is still here",
    draft: "Draft hall name",
    theirs: "Teammate hall name",
    stillToCome: "1 person still to come",
    takeOffAll: "Delete and take",
  },
};

async function open(browser, who, run) {
  const ctx = await openContext(browser, {
    device: run.kind === "phone" ? PHONE : DESK,
    lang: run.lang,
    base: BASE,
    cookies: seed.sessions[who],
    pinLanguage: true,
  });
  ctx.setDefaultTimeout(STEP_TIMEOUT_MS);
  const page = await ctx.newPage();
  const label = `${run.tag}/${who}`;
  watchErrors(page, problems, label);
  page.on("console", (m) => {
    const tx = m.text();
    if (m.type() !== "error" || ANSWERED_4XX.test(tx) || WEBKIT_SELECT_CSP.test(tx)) return;
    if (run.offlineOnPurpose && FAILED_READ.test(tx)) return;
    problems.push(`${label} console: ${tx.slice(0, 160)}`);
  });
  await page.goto(`${BASE}${LIGHT_PAGE_FOR_COOKIES}`);
  return { ctx, page };
}
const shot = (target, run, what) => target.screenshot({ path: path.join(out, `${run.engine}-${run.lang}-${what}.png`) }).catch(() => {});
const api = (page, method, p, body) =>
  page.evaluate(
    async ([m, u, b]) => {
      const init = b ? { method: m, headers: { "content-type": "application/json" }, body: JSON.stringify(b) } : { method: m };
      const r = await fetch(u, init);
      return { status: r.status, data: await r.json().catch(() => null) };
    },
    [method, p, body ?? null],
  );
const plain = (s) =>
  String(s ?? "")
    .replace(/[⁦-⁩‎‏]/g, "")
    .replace(/\s+/g, " ")
    .trim();
const textsOf = async (loc) => plain((await loc.allInnerTexts()).join(" "));
const toastShows = (page) => page.locator(".toast").first().waitFor({ timeout: 10000 });
const toastOverStepper = (page) =>
  page.evaluate(() => {
    const toast = [...document.querySelectorAll(".toast")].find((t) => t.getClientRects().length);
    if (!toast) return "none";
    const a = toast.getBoundingClientRect();
    return [...document.querySelectorAll('[role="dialog"] .stepper button')].some((b) => {
      const r = b.getBoundingClientRect();
      return r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top;
    })
      ? "covers"
      : "clear";
  });
const toastOverSheet = (page) =>
  page.evaluate(() => {
    const toast = [...document.querySelectorAll(".toast")].find((t) => t.getClientRects().length);
    const dialogs = [...document.querySelectorAll('[role="dialog"]')];
    if (!toast || !dialogs.length) return toast ? "no sheet" : "none";
    const a = toast.getBoundingClientRect();
    const parts = [...dialogs.at(-1).querySelectorAll("h2, p, button, output")];
    return parts.some((b) => {
      const r = b.getBoundingClientRect();
      return r.width && r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top;
    })
      ? "covers"
      : "clear";
  });
async function closeDialogs(page) {
  for (let i = 0; i < 4 && (await page.getByRole("dialog").count()) > 0; i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
  }
}

async function door(browser, run, ev) {
  const { ctx, page } = await open(browser, "door", run);
  const w = W[run.lang];
  const g = ev.guests;
  const arrivalOf = async (id) => {
    const d = (await api(page, "GET", `/api/events/${ev.id}/door?hallId=${ev.halls.T}`)).data;
    return [...(d?.entries ?? []), ...(d?.noSeat ?? [])].find((e) => e.guestId === id)?.arrival?.seats ?? 0;
  };
  const row = (id) => page.locator(`.sx-doorrow[data-guest="${id}"]`);
  await page.goto(`${BASE}/e/${ev.id}/door`);
  await page.locator(".sx-doorrow").first().waitFor({ timeout: 20000 });
  const chips = page.locator('.seg[role="group"] button');

  await step(`${run.tag} the door's empty "In" count reads in words`, async () => {
    const inChip = plain(await chips.nth(2).innerText());
    check(inChip === w.noneIn, `${run.tag} the door's empty "In" count reads in words`, inChip);
    await shot(page, run, "door-empty-in");
  });

  await step(`${run.tag} a confirmed guest with no seat let in is counted`, async () => {
    await row(g.amal.id).locator(".sx-in").click();
    await row(g.amal.id).and(page.locator(".in")).waitFor({ timeout: 10000 });
    await page.waitForTimeout(300);
    const bar = plain(await page.locator(".sx-doorbar b").first().innerText());
    const inChip = plain(await chips.nth(2).innerText());
    const server = await arrivalOf(g.amal.id);
    check(
      server === 1 && /1/.test(bar) && /1/.test(inChip),
      `${run.tag} a confirmed guest with no seat let in is counted (guests in, the In filter)`,
      `server ${server}, bar "${bar}", chip "${inChip}"`,
    );
    await shot(page, run, "door-noseat-counted");
  });

  await step(`${run.tag} 3 of 4 in, then the last one makes 4 of 4`, async () => {
    const tick = row(g.party.id).locator(".sx-in");
    await tick.click();
    const sheet = page.getByRole("dialog");
    await sheet.locator(".stepper").waitFor({ timeout: 5000 });
    await sheet.locator(".stepper button").first().click();
    check(plain(await sheet.locator("output").innerText()) === "3", `${run.tag} the first sheet lowers to 3`);
    await sheet.locator(".row-actions .btn.primary").click();
    await toastShows(page);
    await page.waitForFunction(
      (id) => document.querySelector(`.sx-doorrow[data-guest="${id}"] .sx-in`)?.textContent?.includes("3/4"),
      g.party.id,
      { timeout: 10000 },
    );
    check((await arrivalOf(g.party.id)) === 3, `${run.tag} the server holds 3 of 4 in`);
    await tick.click();
    await sheet.locator(".stepper").waitFor({ timeout: 5000 });
    await page.waitForTimeout(250);
    const overlap = await toastOverStepper(page);
    check(overlap !== "covers", `${run.tag} no toast over the sheet's minus and plus`, overlap);
    await shot(page, run, "door-second-sheet");
    const ask = await textsOf(sheet.locator(".sub"));
    check(ask.includes(w.stillToCome), `${run.tag} the sheet says one is still to come and asks how many are coming in now`, ask);
    for (let i = 0; i < 6 && plain(await sheet.locator("output").innerText()) !== "1"; i++)
      await sheet.locator(".stepper button").first().click();
    await sheet.locator(".row-actions .btn.primary").click();
    await toastShows(page);
    await page.waitForTimeout(800);
    const server = await arrivalOf(g.party.id);
    const label = plain(await tick.innerText());
    check(server === 4, `${run.tag} answering 1 coming in now saves 4 of 4`, `server ${server}, button "${label}"`);
    await shot(page, run, "door-four-of-four");
    run.offlineOnPurpose = true;
    try {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await ctx.setOffline(true);
      await page.locator(".toast button", { hasText: w.undo }).click();
      const warning = page.getByRole("alert").filter({ hasText: run.lang === "ar" ? "التراجع" : "undo" });
      await warning.waitFor({ timeout: 4000 });
      check(await warning.evaluate((el) => el.getBoundingClientRect().top >= 0), `${run.tag} the undo warning stays in view down the list`);
      await shot(page, run, "door-undo-offline");
      await ctx.setOffline(false);
      await warning.getByRole("button", { name: run.lang === "ar" ? "إعادة المحاولة" : "Try again" }).click();
      await warning.waitFor({ state: "hidden" });
      check((await arrivalOf(g.party.id)) === 3, `${run.tag} retrying a failed undo restores the previous three arrivals`);
    } finally {
      await ctx.setOffline(false);
      run.offlineOnPurpose = false;
    }
  });

  await step(`${run.tag} the search finds the guest with no seat first`, async () => {
    const search = page.locator(".sx-doorsearch input");
    await search.fill("أمل");
    await page.waitForTimeout(400);
    await page.evaluate(() => window.scrollTo(0, 0));
    await search.blur();
    const noMatch = await page.getByText(w.noMatch).count();
    const box = await row(g.amal.id).locator(".who b").boundingBox();
    const vh = page.viewportSize().height;
    check(
      noMatch === 0 && box !== null,
      `${run.tag} a match with no seat shows with no "nobody matches" line`,
      `no-match lines ${noMatch}`,
    );
    check(
      box !== null && box.y + box.height <= vh,
      `${run.tag} the match's name is on screen without scrolling`,
      box ? `name's bottom at ${Math.round(box.y + box.height)} of ${vh}` : "not shown",
    );
    await shot(page, run, "door-search-hamza");
    await search.fill("امل");
    await page.waitForTimeout(400);
    check(await row(g.amal.id).isVisible(), `${run.tag} «امل» without a hamza finds «أمل»`);
    await shot(page, run, "door-search-plain-alef");
    await search.fill("");
  });

  await step(`${run.tag} a seat a teammate gives shows on the open door list within seconds`, async () => {
    await page.goto(`${BASE}/e/${ev.id}/door`);
    await row(g.late.id).waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
    const mgr = await open(browser, "manager", run);
    const t0 = Date.now();
    const placed = await api(mgr.page, "POST", `/api/events/${ev.id}/seating/place`, {
      sessionId: null,
      zoneId: ev.tables["2"],
      items: [{ guestId: g.late.id, version: 0 }],
    });
    await mgr.ctx.close();
    let seen = null;
    while (Date.now() - t0 < 20000) {
      const txt = plain(
        await row(g.late.id)
          .innerText()
          .catch(() => ""),
      );
      if (txt.includes(w.table(2))) {
        seen = Date.now() - t0;
        break;
      }
      await page.waitForTimeout(400);
    }
    check(
      placed.status === 200 && seen !== null && seen <= 12000,
      `${run.tag} the door shows the new seat within 12 s`,
      seen === null ? `not after 20 s (place ${placed.status})` : `${(seen / 1000).toFixed(1)} s`,
    );
    await shot(page, run, "door-new-seat");
  });
  await ctx.close();
}

async function board(browser, run, ev) {
  const { ctx, page } = await open(browser, "manager", run);
  const w = W[run.lang];
  const g = ev.guests;
  const placeOf = async (id) =>
    (await api(page, "GET", `/api/events/${ev.id}/seating`)).data?.places?.find((p) => p.guestId === id) ?? null;
  await page.goto(`${BASE}/e/${ev.id}/seating`);
  await page.locator(".sx-zone").first().waitFor({ timeout: 20000 });

  await step(`${run.tag} undo after take off puts the guest back`, async () => {
    await page.locator(`.sx-zone[data-zone="${ev.tables["3"]}"] .sx-name`, { hasText: g.moved.name }).click();
    await page.getByRole("dialog").getByRole("button", { name: w.takeOff }).click();
    const undo = page.locator(".toast button", { hasText: w.undo });
    await undo.waitFor({ timeout: 10000 });
    await undo.click();
    await page.waitForTimeout(1500);
    const p = await placeOf(g.moved.id);
    const toast = plain(
      await page
        .locator(".toast")
        .first()
        .innerText()
        .catch(() => ""),
    );
    check(
      p?.zoneId === ev.tables["3"],
      `${run.tag} undo after take off puts the guest back at the same table`,
      p ? "" : `off the board; toast "${toast}"`,
    );
    await shot(page, run, "board-undo-take-off");
  });

  await step(`${run.tag} the declined guest's gap chip reads at 4.5:1`, async () => {
    const ratio = await page
      .locator(".sx-name.gap s")
      .first()
      .evaluate((el, stripes) => {
        const rgb = (s) => s.match(/[\d.]+/g).map(Number);
        const lum = ([r, g, b]) => {
          const f = (c) => {
            c /= 255;
            return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const cs = getComputedStyle(el);
        let alpha = parseFloat(cs.opacity);
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) alpha *= parseFloat(getComputedStyle(p).opacity);
        const c = rgb(cs.color);
        alpha *= c[3] ?? 1;
        return Math.min(
          ...stripes.map((bg) => {
            const fg = [0, 1, 2].map((i) => c[i] * alpha + bg[i] * (1 - alpha));
            const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
            return (a + 0.05) / (b + 0.05);
          }),
        );
      }, GAP_CHIP_STRIPES);
    check(ratio >= 4.5, `${run.tag} the declined guest's struck name reads at 4.5:1 or more`, ratio.toFixed(2));
    await shot(page.locator(".sx-name.gap").first(), run, "gap-chip");
  });

  await step(`${run.tag} two guests in words, and placing offline`, async () => {
    const pickLabel = (name) => page.locator("label.sx-pick", { hasText: name });
    if (run.kind === "phone") await page.locator(".sx-fabbar button").click();
    await pickLabel(g.pick1.name).locator("input").check();
    await pickLabel(g.pick2.name).locator("input").check();
    await page.waitForTimeout(200);
    const words =
      run.kind === "phone"
        ? plain(await page.locator(".sx-pickfoot .btn.primary").innerText())
        : plain(await page.locator(".sx-placebar").first().innerText());
    check(words.includes(w.two[run.kind]), `${run.tag} two guests picked read «${w.two[run.kind]}»`, words);
    await shot(page, run, "board-two-guests");
    await pickLabel(g.pick2.name).locator("input").uncheck();
    if (run.kind === "phone") {
      await page.locator(".sx-pickfoot .btn.primary").click();
      await page.locator(".sx-placebar").waitFor();
    }
    run.offlineOnPurpose = true;
    await ctx.setOffline(true);
    const t0 = Date.now();
    await page.locator(`.sx-zone[data-zone="${ev.tables["6"]}"]`).click();
    await toastShows(page);
    const toast = plain(await page.locator(".toast").first().innerText());
    check(toast.includes(w.offline), `${run.tag} a placement offline says the connection dropped`, toast);
    let off = null;
    while (Date.now() - t0 < 12000) {
      if (await page.locator(".sx-live.off").count()) {
        off = Date.now() - t0;
        break;
      }
      await page.waitForTimeout(300);
    }
    const live = plain(await page.locator(".sx-live").first().innerText());
    check(
      off !== null && live.includes(w.liveOff),
      `${run.tag} the live line stops saying live while offline`,
      off === null ? `still "${live}" after 12 s` : `"${live}" after ${(off / 1000).toFixed(1)} s`,
    );
    await shot(page, run, "board-offline");
    await ctx.setOffline(false);
    if (run.kind === "phone")
      await page
        .locator(".sx-placebar button")
        .click()
        .catch(() => {});
    await page.waitForTimeout(1500);
    run.offlineOnPurpose = false;
    check(!(await placeOf(g.pick1.id)), `${run.tag} nothing was placed while offline`);
  });
  await ctx.close();
}

async function halls(browser, run, ev) {
  const { ctx, page } = await open(browser, "manager", run);
  const w = W[run.lang];
  const hallsOf = async (p = page) => (await api(p, "GET", `/api/events/${ev.id}/halls`)).data?.halls ?? [];
  const tablesIn = async (id) => (await hallsOf()).find((h) => h.id === id)?.zones?.length ?? 0;
  const hallThere = async (id) => (await hallsOf()).some((h) => h.id === id);
  const askNoUndo = () => page.getByRole("dialog").filter({ hasText: w.noUndo });
  const card = (id) => page.locator(`.sx-hallcard[data-hall="${id}"]`);
  const openCard = async (id) => {
    if ((await card(id).locator(".sx-hallhead").getAttribute("aria-expanded")) !== "true") await card(id).locator(".sx-hallhead").click();
    await card(id).locator(".sx-zones").waitFor();
  };
  await page.goto(`${BASE}/e/${ev.id}/halls`);
  await page.locator(".sx-hallcard").first().waitFor({ timeout: 20000 });

  await step(`${run.tag} a reversed run of tables says why Apply is off`, async () => {
    await openCard(ev.halls.T);
    const range = card(ev.halls.T).locator("details.sx-trange");
    await range.locator("summary").click();
    const nums = range.locator('input[inputmode="numeric"]');
    await nums.nth(0).fill("9");
    await nums.nth(1).fill("5");
    await page.waitForTimeout(200);
    const why = await textsOf(range.locator(".notice"));
    check(why.includes(w.reversed), `${run.tag} a reversed run of tables says why Apply is off`, why || "no reason shown");
    await shot(range, run, "range-reversed");
    await range.locator("summary").click();
  });

  await step(`${run.tag} a seated table's delete lists this hall's places first`, async () => {
    await card(ev.halls.T).locator('.sx-ttile[data-table="4"]').click();
    await page.getByRole("dialog").first().locator("button.link.danger").click();
    await page.waitForTimeout(400);
    if (await askNoUndo().count()) await askNoUndo().locator("button.btn.danger").click();
    const del = page.getByRole("dialog").filter({ has: page.locator("[data-move]") });
    await del.waitFor({ timeout: 10000 });
    const buttons = await del.locator("[data-move]").count();
    const picker = await del.locator(".sx-movepick select option").count();
    check(
      buttons <= 5 && picker >= 2,
      `${run.tag} the move list holds this hall's tables, other halls by a picker`,
      `${buttons} places, ${picker} halls in the picker`,
    );
    await shot(page, run, "table-delete-move-list");
    await closeDialogs(page);
  });

  await step(`${run.tag} deleting a table asks first, and Cancel keeps it`, async () => {
    await openCard(ev.halls.D);
    await card(ev.halls.D).locator('.sx-ttile[data-table="1"]').click();
    await page.getByRole("dialog").first().locator("button.link.danger").click();
    await page.waitForTimeout(600);
    const asked = await askNoUndo().count();
    const still = await tablesIn(ev.halls.D);
    check(
      asked === 1 && still === 12,
      `${run.tag} deleting a table asks first, naming it, and nothing goes yet`,
      `asked ${asked}, tables ${still}`,
    );
    await shot(page, run, "table-delete-asks");
    if (asked) {
      await askNoUndo().getByRole("button", { name: w.cancel }).click();
      await page.waitForTimeout(300);
      check((await tablesIn(ev.halls.D)) === 12, `${run.tag} Cancel keeps the table`);
      await page.getByRole("dialog").first().locator("button.link.danger").click();
      await askNoUndo().locator("button.btn.danger").click();
      await toastShows(page);
      await page.waitForTimeout(500);
      check((await tablesIn(ev.halls.D)) === 11, `${run.tag} confirmed, the table goes`);
    }
    await closeDialogs(page);
  });

  await step(`${run.tag} deleting a hall asks first, naming its tables, and Cancel keeps it`, async () => {
    await openCard(ev.halls.D);
    await card(ev.halls.D).locator(".sx-zones > button.link.danger").click();
    await page.waitForTimeout(600);
    const toastOver = await toastOverSheet(page);
    check(toastOver !== "covers", `${run.tag} a toast never covers the delete question`, toastOver);
    const asked = await askNoUndo().count();
    const text = asked ? plain(await askNoUndo().innerText()) : "";
    const there = await hallThere(ev.halls.D);
    check(
      asked === 1 && there && text.includes(w.eleven),
      `${run.tag} deleting a hall asks first, naming its tables, and nothing goes yet`,
      asked ? text.slice(0, 140) : `hall still there: ${there}`,
    );
    await shot(page, run, "hall-delete-asks");
    if (asked) {
      await askNoUndo().getByRole("button", { name: w.cancel }).click();
      await page.waitForTimeout(300);
      check(await hallThere(ev.halls.D), `${run.tag} Cancel keeps the hall and its tables`);
      await card(ev.halls.D).locator(".sx-zones > button.link.danger").click();
      await askNoUndo().locator("button.btn.danger").click();
      await toastShows(page);
      await page.waitForTimeout(500);
      check(!(await hallThere(ev.halls.D)), `${run.tag} confirmed, the hall goes`);
    }
    await closeDialogs(page);
  });

  await step(`${run.tag} one seated guest in the singular`, async () => {
    await openCard(ev.halls.O);
    await card(ev.halls.O).locator(".sx-zones > button.link.danger").click();
    await page.waitForTimeout(400);
    if (await askNoUndo().count()) await askNoUndo().locator("button.btn.danger").click();
    const inUse = page.getByRole("dialog").filter({ hasText: w.takeOffAll });
    await inUse.waitFor({ timeout: 10000 });
    const text = plain(await inUse.locator(".sub").first().innerText());
    check(text.includes(w.oneSeated), `${run.tag} a hall with one seated guest says so in the singular`, text);
    await shot(page, run, "hall-one-seated");
    await inUse.getByRole("button", { name: w.cancel }).click();
    await closeDialogs(page);
  });

  await step(`${run.tag} a save refused for a teammate's change keeps the draft`, async () => {
    await openCard(ev.halls.K);
    const form = card(ev.halls.K).locator("form.sx-hallform");
    const name = form.locator("input").first();
    await name.fill(w.draft);
    const admin = await open(browser, "admin", run);
    const k = (await hallsOf(admin.page)).find((h) => h.id === ev.halls.K);
    const saved = await api(admin.page, "PATCH", `/api/events/${ev.id}/halls/${ev.halls.K}`, {
      version: k.version,
      name: w.theirs,
      nameEn: null,
      seats: 120,
    });
    await admin.ctx.close();
    const save = form.locator("button.btn.primary");
    await save.click();
    await form.locator(".notice").waitFor({ timeout: 10000 });
    await page.waitForTimeout(300);
    const value = await name.inputValue();
    const seats = await form.locator("input").nth(2).inputValue();
    const why = plain(await form.locator(".notice").innerText());
    check(
      saved.status === 200 && value === w.draft && seats === "120" && why.includes(w.kept),
      `${run.tag} the refused save keeps the typed name, shows the teammate's 120 seats and says so`,
      `field "${value}", seats ${seats}, note "${why.slice(0, 90)}"`,
    );
    await shot(page, run, "hall-draft-kept");
    await save.click();
    await save.waitFor({ state: "detached", timeout: 8000 }).catch(() => null);
    const stored = (await hallsOf()).find((h) => h.id === ev.halls.K);
    check(
      stored.name === w.draft && stored.seats === 120,
      `${run.tag} saved again, the typed name replaces the teammate's and their seats stay`,
      `stored "${stored.name}", ${stored.seats} seats`,
    );
  });
  await ctx.close();
}

(async () => {
  const browsers = {};
  try {
    for (const run of RUNS) {
      const ev = seed.events[run.tag];
      browsers[run.engine] ??= await playwright[run.engine].launch();
      await door(browsers[run.engine], run, ev);
      await board(browsers[run.engine], run, ev);
      await halls(browsers[run.engine], run, ev);
    }
  } finally {
    for (const browser of Object.values(browsers)) await browser.close();
  }
  check(problems.length === 0, "no page errors or console errors", problems.slice(0, 5).join(" | ").slice(0, DETAIL_MAX));
  end();
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
