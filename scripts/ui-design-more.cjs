const path = require("node:path");
const { playwright, DESK, PHONE, openContext, watchErrors, outDir, shooter, readSeed } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const out = outDir(process.argv[2]);
const shot = shooter(out);
const seed = readSeed();
const BASE = localBase(seed.base);
const E = seed.events;
const PROFILES = {
  desk: { engine: "chromium", ctx: DESK, touch: false },
  phone: { engine: "webkit", ctx: PHONE, touch: true },
  small: {
    engine: "chromium",
    ctx: { viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    touch: true,
  },
  tab: {
    engine: "webkit",
    ctx: { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    touch: true,
  },
};
const { check, end } = proofs();
const problems = [];
let combo = "";
const prove = (ok, what, detail = "") => check(ok, `${combo}  ${what}`, detail);

async function open(browser, who, profile, lang) {
  const ctx = await openContext(browser, {
    device: PROFILES[profile].ctx,
    lang,
    base: BASE,
    cookies: who ? seed.sessions[who] : undefined,
    pinLanguage: true,
  });
  const page = await ctx.newPage();
  watchErrors(page, problems, `${combo} ${who}`);
  page.on("console", (m) => {
    if (m.type() === "error" && !/status of [45]\d\d|Content Security Policy|Refused to/.test(m.text()))
      problems.push(`${combo} ${who} console: ${m.text().slice(0, 160)}`);
  });
  return { ctx, page };
}
const go = async (page, p, ready) => {
  await page.goto(BASE + p);
  if (ready) await page.locator(ready).first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(500);
};
const crop = async (loc, name) => {
  try {
    await loc.first().screenshot({ path: path.join(out, name) });
  } catch (e) {
    problems.push(`${combo} crop ${name}: ${e.message.slice(0, 120)}`);
  }
};
async function step(what, fn) {
  try {
    await fn();
  } catch (e) {
    prove(false, what, `threw: ${e.message.split("\n")[0].slice(0, 160)}`);
  }
}
const box = (page, sel) =>
  page.evaluate((s) => {
    const el = [...document.querySelectorAll(s)].find((x) => x.getClientRects().length);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 };
  }, sel);
const fmt = (b) => (b ? `${b.w}x${b.h}` : "none");
const plain = (s) => s.replace(/\s+/g, " ").trim();

const sepLines = (page, sel) =>
  page.evaluate((s) => {
    const lines = [];
    for (const box of document.querySelectorAll(s)) {
      if (!box.getClientRects().length) continue;
      const cs = getComputedStyle(box);
      const rtl = cs.direction === "rtl";
      const c = box.getBoundingClientRect();
      const parts = [...box.children].filter((k) => k.getClientRects().length);
      const bad = [];
      const tops = new Set();
      parts.forEach((k, i) => {
        const r = k.getBoundingClientRect();
        tops.add(Math.round(r.top / 4));
        if (i === 0) return;
        const after = getComputedStyle(k, "::after");
        if (after.content === "none" || after.position !== "absolute") {
          bad.push(`part ${i + 1} has no dot`);
          return;
        }
        const dotX = rtl ? r.right + 6 : r.left - 6;
        const first = !parts.some(
          (o, j) =>
            j !== i &&
            Math.abs(o.getBoundingClientRect().top - r.top) < 6 &&
            (rtl ? o.getBoundingClientRect().left > r.right - 1 : o.getBoundingClientRect().right < r.left + 1),
        );
        const inside = dotX > c.left && dotX < c.right;
        const clip = /clip|hidden/.test(cs.overflowX);
        if (first && (inside || !clip)) bad.push(`"${k.innerText.trim().slice(0, 24)}" starts a line with its dot showing`);
        if (!first && !inside) bad.push(`"${k.innerText.trim().slice(0, 24)}" mid-line without its dot`);
      });
      lines.push({
        text: box.innerText.replace(/\s+/g, " ").trim().slice(0, 90),
        dotsInText: (box.innerText.match(/·/g) || []).length,
        parts: parts.length,
        rows: tops.size,
        bad,
      });
    }
    return lines;
  }, sel);

const scheduleAReminder = (page) =>
  page.evaluate(async (path) => {
    const post = (route, body) =>
      fetch(path + route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    await post("/consent", { accepted: true });
    const made = await post("/reminders", { channel: "email", runAt: Date.now() + 86_400_000 });
    if (!made.ok) throw new Error(`scheduling a reminder answered ${made.status}`);
  }, `/api/events/${E.full}`);

async function run(browser, profile, lang) {
  const P = PROFILES[profile];
  const engine = P.engine;
  combo = `${profile}-${engine}-${lang}`;
  const tag = profile === "desk" || profile === "phone" ? `${engine}-${lang}` : `${engine}-${lang}-${profile}`;
  const main = profile === "desk" || profile === "phone";
  const en = lang === "en";

  await step("sign-in privacy link", async () => {
    const { ctx, page } = await open(browser, null, profile, lang);
    await go(page, "/", ".auth-foot");
    const b = await box(page, '.auth-foot a[href="/privacy"]');
    if (P.touch) prove(b && b.w >= 44 && b.h >= 44, "the sign-in page's Privacy link is 44x44 at least on touch", fmt(b));
    else prove(b && b.h < 30, "on the desk the Privacy link keeps its small inline size", fmt(b));
    const source = await box(page, '.auth-foot a[href^="https://"]');
    prove(source && (!P.touch || (source.w >= 44 && source.h >= 44)), "the sign-in page links to the source code", fmt(source));
    await crop(page.locator(".auth-foot"), `${tag}-signin-privacy.png`);
    await ctx.close();
  });

  const { ctx, page } = await open(browser, "admin", profile, lang);

  await step("source link in the menu", async () => {
    await go(page, "/", ".topbar");
    if (await page.locator(".menu-btn").isVisible()) await page.locator(".menu-btn").click();
    const source = page.locator('a.navlink[href^="https://"]');
    await source.scrollIntoViewIfNeeded();
    prove(await source.isVisible(), "the signed-in menu links to the source code");
    await page.screenshot({ path: path.join(out, `${tag}-menu-source.png`) });
  });

  await step("seats field", async () => {
    await go(page, `/e/${E.full}/add`, ".stepper input");
    const b = await box(page, ".seats .stepper input");
    if (P.touch) prove(b && b.h >= 44 && b.w >= 44, "the add guest seats field is 44 px tall at least on touch", fmt(b));
    else prove(b && b.h < 40, "on the desk the seats field keeps its size", fmt(b));
    await crop(page.locator(".seats").first(), `${tag}-seats-field.png`);
  });
  await step("top bar organisation link", async () => {
    for (const [where, p, ready] of [
      ["event", `/e/${E.full}`, "li.guest"],
      ["home", "/", "main h1.title"],
    ]) {
      await go(page, p, ready);
      const b = await box(page, ".topbar a.brand");
      const bar = await box(page, ".topbar");
      if (P.touch)
        prove(b && b.h >= 44, `the top bar's organisation link is 44 px tall at least on touch (${where})`, `${fmt(b)}, bar ${fmt(bar)}`);
      else prove(b && b.h < 44, `on the desk the organisation link keeps its size (${where})`, `${fmt(b)}, bar ${fmt(bar)}`);
    }
  });

  await step("top bar name on an event page", async () => {
    for (const [where, p, ready] of [
      ["event", `/e/${E.full}`, "li.guest"],
      ["seating", `/e/${E.full}/seating`, "main h1.title"],
      ["home", "/", "main h1.title"],
    ]) {
      await go(page, p, ready);
      const fit = await page.evaluate(() => {
        const b = document.querySelector(".topbar .brand b");
        const help = document.querySelector(".topbar .helpbtn");
        const word = help?.querySelector(".helpword");
        const r = help?.getBoundingClientRect();
        return {
          txt: b.textContent,
          sh: b.scrollHeight,
          ch: b.clientHeight,
          sw: b.scrollWidth,
          cw: b.clientWidth,
          lines: Math.round(b.clientHeight / parseFloat(getComputedStyle(b).lineHeight)),
          help: help
            ? {
                label: help.getAttribute("aria-label"),
                w: Math.round(r.width),
                h: Math.round(r.height),
                word: word ? getComputedStyle(word).display !== "none" : null,
              }
            : null,
          bar: Math.round(document.querySelector(".topbar").getBoundingClientRect().height),
        };
      });
      prove(
        fit.sh <= fit.ch + 1 && fit.sw <= fit.cw + 1,
        `the organisation's name is whole in the top bar (${where})`,
        `${fit.txt}: ${fit.lines} line(s), ${fit.cw}x${fit.ch}, content ${fit.sw}x${fit.sh}, bar ${fit.bar} tall`,
      );
      if (fit.help)
        prove(
          Boolean(fit.help.label) && fit.help.w >= 44 && fit.help.h >= 44,
          `the Help button keeps its name and a 44 px target (${where})`,
          `${fit.help.label}, ${fit.help.w}x${fit.help.h}, word ${fit.help.word ? "shown" : "hidden"}`,
        );
      if (profile === "desk" || profile === "tab")
        prove(fit.help?.word === true, `with room to spare the Help button still shows its word (${where})`);
      await crop(page.locator(".topbar"), `${tag}-topbar-${where}.png`);
    }
  });

  await step("subtitles", async () => {
    await scheduleAReminder(page);
    for (const [where, p, ready, sel] of [
      ["guests", `/e/${E.full}`, "li.guest", "main .pagehead .sepline"],
      ["dashboard", `/e/${E.full}/dashboard`, ".kpi", "main .sepline"],
      ["seating", `/e/${E.full}/seating`, "main .sepline", "main .sepline"],
      ["report", `/e/${E.full}/report`, ".kpi", ".rhead .sepline, .report .note.sepline"],
      ["door", `/e/${E.full}/door`, ".sx-doorbar", "main .sepline"],
      ["halls", `/e/${E.full}/halls`, "main h1.title", "main .sepline"],
      ["invitations", `/e/${E.full}/invitations`, "main h1.title", ".sendlog .sepline"],
      ["card-designer", `/e/${E.full}/card`, "main h1.title", "main .sepline"],
      ["cards", `/e/${E.full}/cards`, "main h1.title", "main .sepline"],
      ["home", "/", "main h1.title", "main > .sepline"],
    ]) {
      await go(page, p, ready);
      if (where === "invitations") {
        await page.getByRole("tab", { name: en ? /Results/ : /النتائج/ }).click();
        await page.locator(sel).first().waitFor({ timeout: 15000 });
      }
      const lines = await sepLines(page, sel);
      const bad = lines.flatMap((l) => [...l.bad, ...(l.dotsInText ? [`${l.dotsInText} "·" left in the text`] : [])]);
      prove(
        lines.length > 0 && bad.length === 0,
        `no subtitle line starts or ends with a separator (${where})`,
        `${lines.map((l) => `${l.parts} parts on ${l.rows} row(s): ${l.text}`).join(" | ")}${bad.length ? `; ${bad.join("; ")}` : ""}`,
      );
      await crop(page.locator(sel.split(",")[0]), `${tag}-subtitle-${where}.png`);
      if (where === "report") await shot(page, `${tag}-report-page.png`, true);
    }
  });

  if (main) {
    await step("copy from an empty event", async () => {
      await go(page, `/e/${E.full}/copy`, ".srcevent");
      await page
        .locator(".srcevent", { hasText: en ? "Empty test event" : "فعالية فارغة للاختبار" })
        .first()
        .click();
      const pill = page.locator(".copycounts .pill.new");
      await pill.waitFor({ timeout: 15000 });
      const txt = plain(await pill.innerText());
      prove(
        txt === (en ? "No one will be added" : "لن يضاف أحد"),
        "copying from an event with no names says no one will be added, in words",
        txt,
      );
      const cards = await sepLines(page, ".srcevent .sepline");
      const bad = cards.flatMap((l) => [...l.bad, ...(l.dotsInText ? [`"·" left in "${l.text}"`] : [])]);
      prove(
        cards.length > 0 && bad.length === 0,
        "the copy sheet's event cards keep each dot with its part",
        `${cards.length} cards${bad.length ? `; ${bad.join("; ")}` : ""}`,
      );
      await crop(page.locator(".copycounts"), `${tag}-copy-none.png`);
      await shot(page, `${tag}-copy-sheet.png`);
    });
    await step("new send for an empty event", async () => {
      await go(page, `/e/${E.empty}/invitations`, "main h1.title");
      const names = page.locator("main button.link", { hasText: en ? "Show the names" : "عرض الأسماء" }).first();
      await names.waitFor({ timeout: 15000 });
      const a = plain(await names.innerText());
      await page.locator(".outside summary").click();
      const dl = page.locator(".snd-download").first();
      const b = (await dl.count()) ? plain(await dl.innerText()) : "";
      prove(!/\d/.test(a) && a.includes(en ? "no guests" : "لا ضيوف"), "New send's names link says no guests in words", a);
      prove(b !== "" && !/\d/.test(b) && b.includes(en ? "no guests" : "لا ضيوف"), "the sender's sheet button says no guests in words", b);
      await crop(names, `${tag}-new-send-names.png`);
      if (await dl.count()) await crop(dl, `${tag}-sender-sheet.png`);
    });

    await step("details before the event", async () => {
      await go(page, `/e/${E.full}/invitations`, "main h1.title");
      await page
        .getByRole("tab", { name: en ? "Automatic" : "تلقائي" })
        .or(page.getByRole("button", { name: en ? "Automatic" : "تلقائي", exact: true }))
        .first()
        .click();
      const sw = page
        .getByRole("checkbox", { name: en ? /Details before the event/ : /تفاصيل الحضور قبل الفعالية/ })
        .or(page.getByRole("switch", { name: en ? /Details before the event/ : /تفاصيل الحضور قبل الفعالية/ }))
        .first();
      await sw.waitFor({ timeout: 15000 });
      if (!(await sw.isChecked().catch(() => false))) await sw.click();
      const field = page.getByLabel(en ? "Hours before the event" : "كم ساعة قبل الفعالية", { exact: true }).first();
      await field.waitFor({ timeout: 10000 });
      const want = en
        ? { 1: "1 hour before the event", 2: "2 hours before the event", 24: "24 hours before the event" }
        : { 1: "قبل الفعالية بساعة واحدة", 2: "قبل الفعالية بساعتين", 24: "قبل الفعالية بـ24 ساعة" };
      for (const v of [1, 2, 24]) {
        await field.fill(String(v));
        await page.waitForTimeout(300);
        const line = await page.evaluate(
          (re) => document.body.innerText.split("\n").find((l) => new RegExp(re).test(l)) ?? "",
          en ? "before the event, confirmed" : "قبل الفعالية ب.* يصل المؤكدين",
        );
        prove(line.includes(want[v]) && !/بـ\s/.test(line), `the hint at ${v} hour(s) reads "${want[v]}"`, line.slice(0, 70));
        if (v !== 24)
          await crop(page.getByText(en ? /before the event, confirmed/ : /قبل الفعالية ب.* يصل المؤكدين/).first(), `${tag}-hours-${v}.png`);
      }
    });
  }
  await ctx.close();

  if (main) {
    await step("table delete sheet", async () => {
      const { ctx: c2, page: p } = await open(browser, "manager", profile, lang);
      await go(p, `/e/${E.full}/halls`, ".sx-hallcard");
      const card = p.locator(`.sx-hallcard[data-hall="${seed.hall}"]`);
      if ((await card.locator(".sx-hallhead").getAttribute("aria-expanded")) !== "true") await card.locator(".sx-hallhead").click();
      await card.locator(".sx-zones").waitFor();
      const close = async () => {
        for (let i = 0; i < 4 && (await p.getByRole("dialog").count()) > 0; i++) {
          await p.keyboard.press("Escape");
          await p.waitForTimeout(250);
        }
      };
      const want = {
        4: en
          ? {
              line: "Table 4 has 1 guest placed. Move the guest to another table, or take the guest off the board.",
              move: "Move the guest and delete the table",
            }
          : { line: "في «طاولة 4» ضيف واحد مسكن. انقله إلى طاولة أخرى، أو أزله من اللوحة.", move: "انقله واحذف الطاولة" },
        5: en
          ? {
              line: "Table 5 has 2 guests placed. Move them to another table, or take them off the board.",
              move: "Move them and delete the table",
            }
          : { line: "في «طاولة 5» ضيفان مسكنان. انقلهما إلى طاولة أخرى، أو أزلهما من اللوحة.", move: "انقلهما واحذف الطاولة" },
      };
      for (const no of [4, 5]) {
        await card.locator(`.sx-ttile[data-table="${no}"]`).click();
        await p.getByRole("dialog").first().locator("button.link.danger").click();
        await p.waitForTimeout(500);
        const ask = p.getByRole("dialog").filter({ hasText: en ? "cannot be undone" : "لا تراجع عن الحذف" });
        if (await ask.count()) await ask.locator("button.btn.danger").click();
        const sheet = p.getByRole("dialog").filter({ has: p.locator("[data-move]") });
        await sheet.waitFor({ timeout: 10000 });
        const line = plain(await sheet.locator("p.sub").first().innerText());
        const move = plain(await sheet.locator("button.btn.primary").first().innerText());
        prove(
          line === want[no].line,
          `the delete sheet's first line agrees with ${no === 4 ? "one seated guest" : "two seated guests"}`,
          line,
        );
        prove(move === want[no].move, `the move button agrees with ${no === 4 ? "one guest" : "two guests"}`, move);
        await shot(p, `${tag}-table-${no}-delete-sheet.png`);
        await close();
      }
      await c2.close();
    });

    await step("door opens label", async () => {
      const { ctx: c3, page: p } = await open(browser, "door", profile, lang);
      await go(p, "/events", ".door-day");
      const pill = await p.evaluate(() => {
        const el = document.querySelector(".door-day");
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const range = document.createRange();
        range.selectNodeContents(el);
        const rows = new Set([...range.getClientRects()].map((x) => Math.round(x.top))).size;
        const t = range.getBoundingClientRect();
        return {
          w: Math.round(r.width),
          h: Math.round(r.height),
          radius: parseFloat(cs.borderTopLeftRadius),
          rows,
          text: el.textContent,
          inset: Math.round(Math.min(t.left - r.left, r.right - t.right)),
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth,
        };
      });
      const r = Math.min(pill.radius, pill.h / 2);
      const ok = pill.rows === 1 ? r >= pill.h / 2 - 0.5 : r <= 12.5 && pill.inset >= 8;
      prove(
        ok && pill.sw <= pill.cw,
        pill.rows === 1
          ? "the Door opens label fits one line, a round pill"
          : "the wrapped Door opens label is a rounded rectangle, its words clear of the corners",
        `${pill.text}: ${pill.rows} line(s), ${pill.w}x${pill.h}, corner ${r}px, text ${pill.inset}px from the side, page ${pill.sw}/${pill.cw}`,
      );
      await crop(p.locator(".eventcard").filter({ has: p.locator(".door-day") }), `${tag}-door-opens.png`);
      await c3.close();
    });
  }
}

(async () => {
  const only = process.env.PROFILES ? process.env.PROFILES.split(",") : Object.keys(PROFILES);
  for (const engine of ["chromium", "webkit"]) {
    const profiles = only.filter((p) => PROFILES[p].engine === engine);
    if (!profiles.length) continue;
    const browser = await playwright[engine].launch();
    for (const profile of profiles) for (const lang of ["ar", "en"]) await run(browser, profile, lang);
    await browser.close();
  }
  for (const p of problems) check(false, "page problem", p);
  end();
})();
