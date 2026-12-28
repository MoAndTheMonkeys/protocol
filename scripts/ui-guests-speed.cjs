const { playwright, DESK, openContext, outDir, readSeed, shooter, watchErrors } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const seed = readSeed();
const BASE = localBase(seed.base);
const shot = shooter(outDir(process.argv[2]));
const { check, note, end } = proofs();
const CPU_SLOWDOWN = 4;
const IDLE_SECONDS = 15;
const FIRST_ROWS = 150;
const CONFIRMED = { from: 200, to: 400 };
const LIMITS_MS = { keystroke: 100, search: 400, filter: 400, firstOpen: 200, nextOpen: 200, idlePerSecond: 25 };
const ANDROID = { viewport: { width: 393, height: 660 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)];

const actAndTime = ({ act, value, rows, count }) =>
  new Promise((done, fail) => {
    const counted = () => document.querySelector("main .sync .count").textContent;
    const before = counted();
    const isShown = () => (count === "same" ? true : count ? counted().includes(count) : counted() !== before);
    const started = performance.now();
    if (act === "type") {
      const input = document.querySelector("main input[type=search]");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    } else if (act === "filter") {
      const tap = document.querySelector("main .stbar-legend button[aria-pressed]:has(.st-confirmed)");
      const select = [...document.querySelectorAll("main select")].find((s) => [...s.options].some((o) => o.value === "confirmed"));
      if (tap) tap.click();
      else {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    } else document.querySelectorAll("main li.guest button.row")[value].click();
    let painted = 0;
    let shown = 0;
    const look = () => {
      const now = performance.now() - started;
      painted ||= now;
      if (!shown && (act === "open" || isShown())) shown = now;
      const ready = !shown
        ? false
        : act === "open"
          ? document.querySelector(".statusgrid")
          : document.querySelectorAll("main li.guest").length === rows;
      if (ready) done({ painted, shown, settled: now });
      else if (now > 20_000) fail(new Error(`${act} ${value} never settled`));
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(() => requestAnimationFrame(look));
  });

const confirmSome = (page) =>
  page.evaluate(
    async ({ list, from, to }) => {
      const { guests } = await (await fetch(list)).json();
      const due = guests
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(from, to)
        .filter((g) => g.status !== "confirmed");
      const save = async (g) => {
        const body = JSON.stringify({ version: g.version, changes: { status: "confirmed" } });
        const r = await fetch(`/api/guests/${g.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body });
        if (!r.ok) throw new Error(`confirming a guest answered ${r.status}`);
      };
      while (due.length) await Promise.all(due.splice(0, 10).map(save));
    },
    { list: `/api/events/${seed.eventId}/guests`, ...CONFIRMED },
  );

async function measure(browser, name, device) {
  const problems = [];
  const ctx = await openContext(browser, { device, lang: "ar", base: BASE, cookies: seed.cookies, pinLanguage: true });
  const page = await ctx.newPage();
  watchErrors(page, problems, name);
  await page.goto(`${BASE}/e/${seed.eventId}`);
  await page.waitForFunction((n) => document.querySelectorAll("main li.guest").length === n, FIRST_ROWS, { timeout: 60_000 });
  await confirmSome(page);
  await page.waitForTimeout(3000);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
  const spent = async () => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    return (name) => 1000 * metrics.find((m) => m.name === name).value;
  };
  const busy = async () => (await spent())("TaskDuration");
  const time = async (step) => {
    const from = await spent();
    const took = await page.evaluate(actAndTime, step);
    const to = await spent();
    const parts = ["ScriptDuration", "RecalcStyleDuration", "LayoutDuration"].map((n) => `${n} ${Math.round(to(n) - from(n))}`);
    note(
      `${name} ${step.act} "${step.value}": painted ${Math.round(took.painted)}, results ${Math.round(took.shown)}, all rows ${Math.round(took.settled)} ms, ${parts.join(", ")}`,
    );
    return took;
  };

  const before = await busy();
  await page.waitForTimeout(IDLE_SECONDS * 1000);
  const idlePerSecond = ((await busy()) - before) / IDLE_SECONDS;

  const words = "تحميل 01";
  const keys = [];
  for (let i = 1; i <= words.length; i++)
    keys.push(
      await time({
        act: "type",
        value: words.slice(0, i),
        ...(i === words.length ? { rows: 100, count: "100" } : { rows: FIRST_ROWS, count: "same" }),
      }),
    );
  await time({ act: "type", value: "", rows: FIRST_ROWS });
  const filter = await time({ act: "filter", value: "confirmed", rows: FIRST_ROWS });
  const firstOpen = await time({ act: "open", value: 2 });
  const nextOpens = [];
  for (const value of [3, 4, 5]) {
    await page
      .locator("main li.guest button.row")
      .nth(value - 1)
      .evaluate((row) => row.click());
    await page.locator(".statusgrid").waitFor({ state: "detached" });
    nextOpens.push(await time({ act: "open", value }));
  }
  await shot(page, `speed-${name}`);

  const got = {
    keystroke: median(keys.map((k) => k.painted)),
    search: Math.max(...keys.map((k) => k.shown)),
    filter: filter.shown,
    firstOpen: firstOpen.settled,
    nextOpen: median(nextOpens.map((o) => o.settled)),
    idlePerSecond,
  };
  for (const [what, ms] of Object.entries(got))
    check(
      ms <= LIMITS_MS[what],
      `${name}, ${seed.count} guests, ${CPU_SLOWDOWN}x slower CPU: ${what}`,
      `${ms.toFixed(1)} ms, limit ${LIMITS_MS[what]}`,
    );
  check(problems.length === 0, `${name}: no page error`, problems.join(" | "));
  await ctx.close();
}

(async () => {
  const browser = await playwright.chromium.launch();
  for (const [name, device] of [
    ["desk", DESK],
    ["phone", ANDROID],
  ])
    await measure(browser, name, device).catch((e) => check(false, `${name} stopped`, e.message.split("\n")[0]));
  await browser.close();
  note(
    "keystroke: the letter painted; search: the slowest letter with its results shown; firstOpen: the first guest opened, nextOpen: the ones after; idlePerSecond: main thread work per second at rest",
  );
  end();
})();
