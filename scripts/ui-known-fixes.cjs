const { playwright, DEVICE_OF, openContext, watchErrors, outDir, shooter, readSeed } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const shot = shooter(outDir(process.argv[2]));
const seed = readSeed();
const BASE = localBase(seed.base);
const C = seed.cards;
const { check, end } = proofs();
const until = async (fn, ms = 6000) => {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await new Promise((r) => setTimeout(r, 100))) if (await fn()) return true;
  return Boolean(await fn());
};
const sameSet = (a, b) => a.length === b.length && b.every((x) => a.includes(x));

const WORDS = {
  ar: {
    results: "النتائج",
    auto: "تلقائي",
    scheduled: "مجدول",
    cancel: "إلغاء",
    cancelledState: "ألغي",
    cancelledToast: "ألغي الإرسال المجدول",
    turnedOff: "أوقفت قواعد الإرسال التلقائي",
    revoke: "إلغاء روابط الرد",
    revokedToast: "روابط الرد الملغاة: رابط واحد",
    followedUp: "تمت المتابعة",
    sendAgain: "أعد الإرسال",
  },
  en: {
    results: "Results",
    auto: "Automatic",
    scheduled: "Scheduled",
    cancel: "Cancel",
    cancelledState: "Cancelled",
    cancelledToast: "The scheduled send was cancelled",
    turnedOff: "Automatic sending rules turned off",
    revoke: "Cancel the answer links",
    revokedToast: "Cancelled 1 answer link",
    followedUp: "Followed up",
    sendAgain: "Send again",
  },
};

function recordCanvasWords() {
  const setTransform = CanvasRenderingContext2D.prototype.setTransform;
  CanvasRenderingContext2D.prototype.setTransform = function (...args) {
    this.canvas.drawn = [];
    return setTransform.call(this, ...args);
  };
  const fillText = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
    (this.canvas.drawn ??= []).push(String(text));
    return fillText.call(this, text, ...args);
  };
}

async function open(browser, engine, lang) {
  const ctx = await openContext(browser, { device: DEVICE_OF[engine], lang, base: BASE, cookies: seed.sessions.admin, pinLanguage: true });
  await ctx.addInitScript(recordCanvasWords);
  const page = await ctx.newPage();
  const problems = [];
  watchErrors(page, problems);
  page.on("console", (m) => {
    if (m.type() === "error" && !/status of 4\d\d|Refused to apply a stylesheet/.test(m.text()))
      problems.push(`console: ${m.text().slice(0, 160)}`);
  });
  return { ctx, page, problems };
}

async function cards(page, label) {
  await page.goto(`${BASE}/e/${C.id}/cards`, { waitUntil: "networkidle" });
  const filters = page.locator(".sx-cardsend .filters select");
  const chooser = page.locator(".sx-shareline select");
  await chooser.locator("option").first().waitFor({ state: "attached", timeout: 15000 });
  const picked = () => chooser.locator("option").evaluateAll((xs) => xs.map((x) => x.value));
  const drawnFor = (name) =>
    page
      .locator(".sx-thumbs canvas")
      .evaluateAll((xs, n) => xs.filter((x) => x.getAttribute("aria-label")?.includes(n)).flatMap((x) => x.drawn ?? []), name);
  check((await filters.nth(2).inputValue()) === "all", `${label} cards: every session is selected`);
  const g = C.guests;
  for (const [key, hallId, ids, seat, otherSeat] of [
    ["main-hall", C.halls.main, [g.t1, g.t3, g.t4], "Q22", "R32"],
    ["small-hall", C.halls.small, [g.t2, g.t4], "R32", "Q22"],
  ]) {
    await filters.nth(3).selectOption(hallId);
    const listed = await until(async () => sameSet(await picked(), ids));
    check(
      listed,
      `${label} cards, every session, ${key}: each guest seated there in any session is listed once`,
      listed ? "" : JSON.stringify(await picked()),
    );
    const printed = await until(async () => (await drawnFor("TEST-04")).some((x) => x.includes(seat)));
    const words = await drawnFor("TEST-04");
    const printedAlone = printed && !words.some((x) => x.includes(otherSeat));
    check(
      printedAlone,
      `${label} cards, every session, ${key}: TEST-04's card prints its seat ${seat} in that hall`,
      printedAlone ? "" : JSON.stringify(words),
    );
    if (key === "main-hall") {
      const t3 = await until(async () => (await drawnFor("TEST-03")).some((x) => x.includes("P11")));
      check(
        t3,
        `${label} cards, every session, ${key}: TEST-03 (second session only) prints P11`,
        t3 ? "" : JSON.stringify(await drawnFor("TEST-03")),
      );
    }
    await shot(page, `${label}-cards-${key}`, true);
  }
}

async function readOnly(page, label, lang, r) {
  const w = WORDS[lang];
  const tag = `${label} ${r.status} event`;
  await page.goto(`${BASE}/e/${r.id}/invitations`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: w.results }).click();
  const row = page.locator(".sendlog li", { hasText: w.scheduled });
  await row
    .first()
    .waitFor({ timeout: 15000 })
    .catch(() => undefined);
  const cancel = row.getByRole("button", { name: w.cancel, exact: true });
  check((await cancel.count()) === 1, `${tag}: the scheduled send offers «${w.cancel}»`);
  await shot(page, `${label}-${r.status}-1-results`, true);
  if (await cancel.count()) {
    await cancel.click();
    check(await until(() => page.getByText(w.cancelledToast).isVisible()), `${tag}: cancelling says «${w.cancelledToast}»`);
    check(
      await until(async () => (await page.locator(".sendlog li", { hasText: w.cancelledState }).count()) >= 1 && (await row.count()) === 0),
      `${tag}: the send now reads «${w.cancelledState}»`,
    );
    await shot(page, `${label}-${r.status}-2-cancelled`, true);
  }

  await page.getByRole("tab", { name: w.auto }).click();
  const card = page.locator("[data-testid=auto-card]");
  await card.waitFor({ timeout: 15000 });
  const off = card.getByTestId("auto-off");
  await off.waitFor({ timeout: 5000 }).catch(() => undefined);
  check((await off.count()) === 1, `${tag}: the automatic card offers to switch the rules off`);
  await shot(page, `${label}-${r.status}-3-auto`, true);
  if (await off.count()) {
    await off.click();
    check(await until(() => page.getByText(w.turnedOff).isVisible()), `${tag}: switching off says «${w.turnedOff}»`);
    check(await until(async () => (await off.count()) === 0), `${tag}: with every rule off the button goes`);
    await shot(page, `${label}-${r.status}-4-auto-off`, true);
  }

  await page.goto(`${BASE}/e/${r.id}`, { waitUntil: "networkidle" });
  await page
    .getByRole("button", { name: new RegExp(r.guestName) })
    .first()
    .click();
  const panel = page.locator(".msgpanel");
  await panel.waitFor({ timeout: 15000 });
  await panel
    .locator(".notice.warn")
    .waitFor({ timeout: 5000 })
    .catch(() => undefined);
  const revoke = panel.getByRole("button", { name: w.revoke });
  check((await revoke.count()) === 1, `${tag}: the guest's messages offer «${w.revoke}»`);
  check(
    (await panel.locator(".notice.warn").count()) === 1 && (await panel.getByRole("button", { name: w.followedUp }).count()) === 0,
    `${tag}: «needs a call» shows without «${w.followedUp}»`,
  );
  check((await panel.getByRole("button", { name: w.sendAgain }).count()) === 0, `${tag}: sending again stays hidden`);
  await panel.scrollIntoViewIfNeeded();
  await shot(page, `${label}-${r.status}-5-guest`, true);
  if (await revoke.count()) {
    await revoke.click();
    check(await until(() => page.getByText(w.revokedToast).isVisible()), `${tag}: revoking says «${w.revokedToast}»`);
    await shot(page, `${label}-${r.status}-6-revoked`, true);
  }

  const get = (p) => page.request.get(BASE + p, { headers: { origin: BASE } });
  const sends = await (await get(`/api/events/${r.id}/sends`)).json();
  check(sends.sends?.find((x) => x.id === r.sendId)?.state === "cancelled", `${tag}: the server holds the send as cancelled`);
  const auto = await (await get(`/api/events/${r.id}/auto`)).json();
  const c = auto.config ?? {};
  check(auto.config && !(c.invite.on || c.remind.on || c.fallback.on || c.details.on), `${tag}: the server holds every rule off`);
  check((await get(`/api/answer/${r.token}`)).status() === 404, `${tag}: the revoked answer link answers 404`);
}

(async () => {
  let profile = 0;
  for (const [kind, engine] of [
    ["chromium-1440x900", "chromium"],
    ["webkit-iphone15", "webkit"],
  ]) {
    const browser = await playwright[engine].launch();
    try {
      for (const lang of ["ar", "en"]) {
        const label = `${kind}-${lang}`;
        const readOnlyEvent = seed.readOnly[profile++];
        try {
          const { ctx, page, problems } = await open(browser, engine, lang);
          await page.goto(`${BASE}/`);
          check(
            (await page.locator("html").getAttribute("dir")) === (lang === "en" ? "ltr" : "rtl"),
            `${label}: ${lang === "en" ? "LTR" : "RTL"}`,
          );
          await cards(page, label);
          await readOnly(page, label, lang, readOnlyEvent);
          check(problems.length === 0, `${label}: no page errors`, problems.join(" | "));
          await ctx.close();
        } catch (e) {
          check(false, `${label}: run`, e.message.slice(0, 200));
        }
      }
    } finally {
      await browser.close();
    }
  }
  end();
})();
