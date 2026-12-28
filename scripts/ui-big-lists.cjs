const fs = require("node:fs");
const path = require("node:path");
const { playwright, DEVICE_OF, openContext, outDir, readSeed, shooter, watchErrors } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const out = outDir(process.argv[2]);
const seed = readSeed();
const BASE = localBase(seed.base);
const shot = shooter(out);
const report = proofs();
const RUNS = Number(process.env.RUNS || 3);
const LIMIT = 2000;
const E = seed.eventId;
const PROFILES = ["chromium-ar", "chromium-en", "webkit-ar", "webkit-en"];
const OWN_PART_LIMIT_MS = 1000;
const results = [];
const problems = [];
const emit = (o) => console.log(JSON.stringify(o));
const check = (tag, name, ok, detail = "") => report.check(ok, `${tag}  ${name}`, detail ? String(detail).slice(0, 300) : "");
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor((s.length - 1) / 2)];
};

const READY = ([sign, name]) => {
  const main = document.querySelector("main");
  if (
    !main ||
    main.offsetParent === null ||
    document.querySelector("main .spinner, main [aria-busy=true]") ||
    (main.innerText ?? "").trim().length <= 20
  )
    return false;
  if (sign === "file") return Boolean(document.querySelector("main input[type=file]"));
  if (sign === "list") return document.querySelectorAll("main li.guest").length > 0 && main.innerText.includes(name);
  if (sign === "preview")
    return Boolean(document.querySelector("main .funnel")) && document.querySelectorAll("main ul.list li.guest").length > 0;
  return true;
};
const CSP = /style-src|Refused to apply/;

const whereTimeWent = (page) =>
  page
    .evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      const short = (u) => u.replace(location.origin, "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "E");
      return {
        now: Math.round(performance.now()),
        html: nav ? Math.round(nav.responseEnd) : null,
        domReady: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
        reads: performance
          .getEntriesByType("resource")
          .filter((e) => /\/api\/|\/assets\/[^/]+\.js$/.test(e.name))
          .map((e) => [short(e.name), Math.round(e.startTime), Math.round(e.responseEnd)]),
      };
    })
    .catch(() => null);

const differingPixelsInBrowser = (page, pairs) =>
  page.evaluate(async (pairs) => {
    const pixels = async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      return { w: img.width, h: img.height, d: g.getImageData(0, 0, img.width, img.height).data };
    };
    const found = [];
    for (const [a, b] of pairs) {
      const [x, y] = [await pixels(a), await pixels(b)];
      let n = 0;
      if (x.w !== y.w || x.h !== y.h) n = -1;
      else
        for (let i = 0; i < x.d.length; i += 4)
          if (x.d[i] !== y.d[i] || x.d[i + 1] !== y.d[i + 1] || x.d[i + 2] !== y.d[i + 2] || x.d[i + 3] !== y.d[i + 3]) n++;
      found.push({ size: `${x.w}x${x.h}`, differing: n });
    }
    return found;
  }, pairs);

async function run(profileName) {
  const [engine, lang] = profileName.split("-");
  const tag = profileName;
  const browser = await playwright[engine].launch({ headless: true });
  const newContext = async () => {
    const ctx = await openContext(browser, { device: DEVICE_OF[engine], lang, base: BASE, cookies: seed.cookies, pinLanguage: true });
    ctx.setDefaultTimeout(60000);
    return ctx;
  };
  const watch = (page, log) => {
    watchErrors(page, problems, `${tag}:`);
    page.on("console", (m) => {
      log.push({ type: m.type(), text: m.text().slice(0, 300), at: Date.now() });
      if (m.type() === "error" && !CSP.test(m.text()) && !/status of 4\d\d/.test(m.text()))
        problems.push(`${tag}: console: ${m.text().slice(0, 200)}`);
    });
  };
  const ready = (page, sign) => page.waitForFunction(READY, [sign, seed.firstName], { polling: "raf", timeout: 60000 });
  const time = async (step, page, act, sign, name) => {
    const t = Date.now();
    try {
      await act();
      await ready(page, sign);
      const ms = Date.now() - t;
      results.push({ tag, step, ms });
      emit({ tag, step, ms });
      if (ms >= LIMIT) emit({ tag, step, slow: await whereTimeWent(page) });
      if (name) await shot(page, `${engine}-${lang}-${name}`);
      return ms;
    } catch (e) {
      problems.push(`${tag}: ${step}: ${e.message.split("\n")[0]}`);
      await shot(page, `${engine}-${lang}-stopped`);
      return null;
    }
  };

  {
    const ctx = await newContext();
    const page = await ctx.newPage();
    const log = [];
    watch(page, log);
    const seen = [];
    for (const [step, url] of [
      ["home", "/"],
      ["guest list", `/e/${E}`],
      ["import", `/e/${E}/import`],
      ["answers", `/e/${E}/answers`],
      ["events", "/events"],
    ]) {
      const from = log.length;
      await page.goto(BASE + url);
      await ready(page, step === "guest list" ? "list" : "main").catch(() => {});
      await page.waitForTimeout(600);
      const selects = await page.locator("select").count();
      seen.push({
        step,
        selects,
        refused: log
          .slice(from)
          .filter((l) => CSP.test(l.text))
          .map((l) => l.text),
      });
    }
    const refused = seen.reduce((n, s) => n + s.refused.length, 0);
    if (engine === "webkit")
      check(
        tag,
        "WebKit: no style-src refusal but its own select's, at most one per <select>, with no screenshot taken",
        seen.every((s) => s.refused.length <= s.selects),
        JSON.stringify(seen.map((s) => [s.step, s.selects, s.refused.length])),
      );
    else check(tag, "Chromium: no style-src refusal on five screens", refused === 0, JSON.stringify(seen.filter((s) => s.refused.length)));

    const drawSelects = async (p) => {
      await p.goto(`${BASE}/e/${E}`);
      await ready(p, "list");
      await p.waitForTimeout(400);
      const shots = [];
      for (const el of await p.locator("main select").all()) shots.push(await el.screenshot({ animations: "disabled" }));
      return shots;
    };
    const mine = await drawSelects(page);
    const unsafeInline = await ctx.newPage();
    const openLog = [];
    unsafeInline.on("console", (m) => openLog.push(m.text()));
    await unsafeInline.route(
      (u) => !u.pathname.startsWith("/api/") && !u.pathname.startsWith("/assets/"),
      async (route) => {
        if (route.request().resourceType() !== "document") return route.continue();
        const resp = await route.fetch();
        const policy = resp.headers()["content-security-policy"];
        const headers = {
          ...resp.headers(),
          "content-security-policy": policy.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'"),
        };
        await route.fulfill({ response: resp, headers });
      },
    );
    const theirs = await drawSelects(unsafeInline);
    const diff = await differingPixelsInBrowser(
      unsafeInline,
      mine.map((b, i) => [b.toString("base64"), theirs[i]?.toString("base64") ?? b.toString("base64")]),
    );
    const openRefused = openLog.filter((l) => CSP.test(l)).length;
    check(
      tag,
      "the guest list's selects look the same with the refused sheet applied ('unsafe-inline')",
      mine.length > 0 && mine.length === theirs.length && diff.every((d) => d.differing === 0),
      JSON.stringify({ selects: mine.length, diff, refusedWithUnsafeInline: openRefused }),
    );
    await shot(unsafeInline, `${engine}-${lang}-guest-list-unsafe-inline`);
    await shot(page, `${engine}-${lang}-guest-list-policy`);

    await page.goto(`${BASE}/events`);
    await ready(page, "main");
    await page.waitForTimeout(400);
    const from = log.length;
    await shot(page, `${engine}-${lang}-events`);
    await page.waitForTimeout(400);
    const afterShot = log
      .slice(from)
      .filter((l) => CSP.test(l.text))
      .map((l) => l.text);
    emit({
      tag,
      csp: {
        screens: seen.map((s) => ({ step: s.step, selects: s.selects, refused: s.refused.length })),
        sample: seen.find((s) => s.refused.length)?.refused[0] ?? null,
        selectPixels: diff,
        refusedWithUnsafeInline: openRefused,
        afterOneScreenshot: afterShot.length,
      },
    });
    fs.writeFileSync(
      path.join(out, `${engine}-${lang}-console.json`),
      JSON.stringify(
        {
          screens: seen,
          selectPixels: diff,
          refusedWithUnsafeInline: openLog.filter((l) => CSP.test(l)),
          afterOneScreenshot: afterShot,
          all: log,
        },
        null,
        1,
      ),
    );
    await ctx.close();
  }

  for (let i = 1; i <= RUNS; i++) {
    for (const [label, id] of [
      ["empty event", seed.emptyEventId],
      ["3000 guests", E],
    ]) {
      const ctx = await newContext();
      const page = await ctx.newPage();
      watch(page, []);
      await time(
        `import screen, first open (cold), ${label}`,
        page,
        () => page.goto(`${BASE}/e/${id}/import`),
        "file",
        i === 1 && label === "3000 guests" ? "import-cold" : null,
      );
      await ctx.close();
    }
  }

  const ctx = await newContext();
  const page = await ctx.newPage();
  watch(page, []);
  for (let i = 1; i <= RUNS; i++) {
    await time("import screen, open", page, () => page.goto(`${BASE}/e/${E}/import`), "file", i === 1 ? "import" : null);
    await time("guest list, open", page, () => page.goto(`${BASE}/e/${E}`), "list", i === 1 ? "guest-list" : null);
    await time("answers screen, open", page, () => page.goto(`${BASE}/e/${E}/answers`), "file", i === 1 ? "answers" : null);
    await page.evaluate(() => performance.clearResourceTimings());
    const t0 = await page.evaluate(() => performance.now());
    const previewP = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/answer-imports/preview"), {
      timeout: 120000,
    });
    const ms = await time(
      "answers preview, 3000 rows",
      page,
      () =>
        page
          .locator("main input[type=file]")
          .setInputFiles({ name: `answers-${i}.csv`, mimeType: "text/csv", buffer: Buffer.from(seed.answersCsv) }),
      "preview",
      i === 1 ? "preview" : null,
    );
    const pr = await previewP.catch(() => null);
    if (ms !== null && pr) {
      const split = await page.evaluate((start) => {
        const r = performance.getEntriesByType("resource");
        const pre = r.find((e) => e.name.endsWith("/answer-imports/preview"));
        const xlsx = r.find((e) => /\/assets\/xlsx-[^/]+\.js$/.test(e.name));
        return {
          requestStartsAfterPick: pre ? Math.round(pre.startTime - start) : null,
          server: pre ? Math.round(pre.responseEnd - pre.startTime) : null,
          drawnAfterAnswer: pre ? Math.round(performance.now() - pre.responseEnd) : null,
          xlsxChunk: xlsx ? Math.round(xlsx.responseEnd - xlsx.startTime) : 0,
          bytes: pre ? pre.decodedBodySize || pre.transferSize || null : null,
          rowsDrawn: document.querySelectorAll("main ul.list li.guest").length,
        };
      }, t0);
      const body = await pr.json().catch(() => null);
      results.push({ tag, step: "answers preview split", total: ms, ...split, summary: body?.summary });
      emit({ tag, step: "answers preview split", ms, ...split, change: body?.summary?.change });
    }
    if (ms !== null && i === 1) {
      const rows = page.locator("main ul.list li.guest");
      const drawn = await rows.count();
      const more = page.locator("main .preview-more button");
      const offered = await more.count();
      const save = (await page.locator("main .row-actions .btn.primary").last().textContent())?.trim() ?? "";
      const footer = offered ? ((await page.locator("main .preview-more small").textContent()) ?? "").trim() : "";
      const footerOk = footer.includes(lang === "ar" ? "إلا ما اخترته" : "only ticked conflicts change");
      let next = drawn;
      if (offered) {
        await page.locator("main .preview-more").screenshot({ path: path.join(out, `${engine}-${lang}-preview-more.png`) });
        await more.click();
        await page.waitForFunction((n) => document.querySelectorAll("main ul.list li.guest").length > n, drawn);
        next = await rows.count();
      }
      check(
        tag,
        "the preview draws 200 rows of the group, 200 more on request, and the save covers all 3000",
        drawn === 200 && offered === 1 && next === 400 && save.includes("3000"),
        `${drawn} drawn, show-more ${offered}, ${next} after one tap, save button «${save}»`,
      );
      check(tag, "the preview's footer says only ticked conflicts change", footerOk, `«${footer}»`);
    }
  }
  const mine = results.filter((r) => r.tag === tag && typeof r.ms === "number");
  for (const step of [...new Set(mine.map((r) => r.step))]) {
    const ms = mine.filter((r) => r.step === step).map((r) => r.ms);
    check(
      tag,
      `${step}: median under ${LIMIT} ms`,
      median(ms) < LIMIT,
      `runs ${ms.join(", ")} ms, median ${median(ms)}, slowest ${Math.max(...ms)}`,
    );
  }
  const own = results
    .filter((r) => r.tag === tag && r.step === "answers preview split" && typeof r.server === "number")
    .map((r) => r.total - r.server);
  if (own.length)
    check(
      tag,
      "answers preview: the screen's own part (all but the server's request) under 1000 ms in every run",
      Math.max(...own) < OWN_PART_LIMIT_MS,
      `runs ${own.join(", ")} ms`,
    );
  await ctx.close();
  await browser.close();
}

(async () => {
  for (const p of PROFILES) {
    try {
      await run(p);
    } catch (e) {
      report.check(false, `${p}: stopped`, e.message.split("\n")[0]);
    }
  }
  if (problems.length) report.check(false, "page problems", problems.join(" | "));
  report.end();
})();
