const path = require("node:path");
const { playwright, DESK, PHONE, openContext, watchErrors, outDir, shooter, readSeed } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { closeFilters, closeGuest, openFilters, openGuest } = require("./lib/guests.cjs");

const out = outDir(process.argv[2]);
const shot = shooter(out);
const seed = readSeed();
const BASE = localBase(seed.base);
const E = seed.events;
const { check, note: info, end } = proofs();
const problems = [];
let combo = "";
const prove = (ok, what, detail = "") => check(ok, `${combo}  ${what}`, detail);
const ARABIC = /[\u0600-\u06FF]/;

async function open(browser, who, device, lang) {
  const ctx = await openContext(browser, { device, lang, base: BASE, cookies: seed.sessions[who], pinLanguage: lang === "en" });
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
  await page.waitForTimeout(400);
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

const choicesOff = (r) => `${r.n} choices${r.bad.length ? `; off: ${r.bad.join("; ")}` : ""}`;
const selectLooks = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("main select")]
      .filter((s) => s.getClientRects().length)
      .map((s) => getComputedStyle(s).webkitAppearance || getComputedStyle(s).appearance),
  );

const rowsOut = (page) =>
  page.evaluate(() => {
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    const bad = [];
    let n = 0;
    for (const row of document.querySelectorAll(".filters, .seg")) {
      if (!vis(row)) continue;
      const c = row.getBoundingClientRect();
      for (const k of row.children) {
        if (!vis(k)) continue;
        n++;
        const r = k.getBoundingClientRect();
        if (r.left < c.left - 1 || r.right > c.right + 1 || r.left < -1 || r.right > innerWidth + 1)
          bad.push(
            `${(k.innerText || k.getAttribute("aria-label") || "").trim().slice(0, 30)} [${Math.round(r.left)},${Math.round(r.right)}] in [${Math.round(c.left)},${Math.round(c.right)}]`,
          );
      }
    }
    return { n, bad };
  });
const sizes = (page, sel) =>
  page.evaluate(
    (s) =>
      [...document.querySelectorAll(s)]
        .filter((el) => el.getClientRects().length)
        .map((el) => {
          const r = el.getBoundingClientRect();
          return {
            w: Math.round(r.width * 10) / 10,
            h: Math.round(r.height * 10) / 10,
            t: (el.getAttribute("aria-label") || el.innerText || "").trim().slice(0, 24),
          };
        }),
    sel,
  );
const under = (list, minW, minH) => list.filter((x) => x.w < minW - 0.5 || x.h < minH - 0.5);
const fmt = (list) =>
  list
    .slice(0, 6)
    .map((x) => `${x.t || "?"} ${x.w}x${x.h}`)
    .join("; ");

const dotsAtLineStart = (page) =>
  page.evaluate(() => {
    const bad = [];
    let items = 0;
    let visibleSepdots = 0;
    for (const box of document.querySelectorAll(".meta, .he-invites")) {
      if (!box.getClientRects().length) continue;
      visibleSepdots += [...box.querySelectorAll(".sepdot")].filter(
        (s) => s.getClientRects().length && s.getBoundingClientRect().width > 0,
      ).length;
      const rtl = getComputedStyle(box).direction === "rtl";
      const c = box.getBoundingClientRect();
      const kids = [...box.children].filter((k) => k.getClientRects().length && !k.classList.contains("sepdot"));
      for (const k of kids) {
        const after = getComputedStyle(k, "::after");
        if (after.content === "none" || after.content === "normal" || after.position !== "absolute") continue;
        items++;
        const r = k.getBoundingClientRect();
        const dotX = rtl ? r.right + 7 : r.left - 7;
        const first = !kids.some(
          (o) =>
            o !== k &&
            Math.abs(o.getBoundingClientRect().top - r.top) < 6 &&
            (rtl ? o.getBoundingClientRect().left > r.right - 1 : o.getBoundingClientRect().right < r.left + 1),
        );
        const inside = dotX > c.left && dotX < c.right;
        const clip = /clip|hidden/.test(getComputedStyle(box).overflowX);
        if (first && (inside || !clip))
          bad.push(
            `${k.innerText.trim().slice(0, 24)} first on its line, dot at ${Math.round(dotX)} in [${Math.round(c.left)},${Math.round(c.right)}]`,
          );
        if (!first && !inside) bad.push(`${k.innerText.trim().slice(0, 24)} mid-line, dot outside`);
      }
    }
    return { items, visibleSepdots, bad };
  });

async function run(browser, engine, device, lang) {
  combo = `${engine}-${lang}`;
  const isPhone = engine === "webkit";
  const words =
    lang === "en"
      ? {
          guests: "Guest list",
          noGuests: "No guests yet",
          noSeats: "No seats",
          report: "Report",
          load: "Could not load the guest list.",
          attended: "Not recorded",
          retry: "Try again",
          conference: "Conference or forum",
          reportTitle: "Executive report",
          dashTitle: "Dashboard",
          print: "Print or save as PDF",
          eventStep: "First event",
        }
      : {
          guests: "قائمة الضيوف",
          noGuests: "لا ضيوف بعد",
          noSeats: "لا مقاعد",
          report: "التقرير",
          load: "تعذر تحميل قائمة الضيوف.",
          attended: "لم يسجل",
          retry: "إعادة المحاولة",
          conference: "مؤتمر أو منتدى",
          reportTitle: "التقرير التنفيذي",
          dashTitle: "لوحة المتابعة",
          print: "طباعة أو حفظ PDF",
          eventStep: "أول فعالية",
        };
  const { ctx, page } = await open(browser, "admin", device, lang);

  await go(page, `/e/${E.full}`, "li.guest");
  await step("guest list rows", async () => {
    await openFilters(page);
    const r = await rowsOut(page);
    prove(
      r.bad.length === 0 && r.n > 0,
      "every filter and category choice of the guest list is inside its row and the screen",
      choicesOff(r),
    );
    await crop(page.locator(".filters"), `${engine}-${lang}-guest-filters.png`);
    await crop(page.locator("main .cats"), `${engine}-${lang}-guest-categories.png`);
  });
  await step("selects drawn by the app", async () => {
    const a = await selectLooks(page);
    prove(
      a.length > 0 && a.every((x) => x === "none"),
      "the guest list's dropdowns are drawn by the app, not the browser",
      `${a.length} selects: ${[...new Set(a)].join(",")}`,
    );
    await crop(page.locator(".filters"), `${engine}-${lang}-guest-dropdowns.png`);
  });
  if (isPhone)
    await step("guest filters 44", async () => {
      const s = await sizes(page, ".filtersheet select, .filterbtn, .cats button, .stbar-legend button");
      prove(
        s.length > 0 && under(s, 44, 44).length === 0,
        "guest list filters are 44 px tall at least",
        under(s, 44, 44).length ? fmt(under(s, 44, 44)) : `${s.length} controls, smallest ${Math.min(...s.map((x) => x.h))} tall`,
      );
      await closeFilters(page);
      await openGuest(page);
      const b = await sizes(page, ".gcard .btn.small");
      await closeGuest(page);
      await openFilters(page);
      prove(
        b.length > 0 && under(b, 0, 44).length === 0,
        "the standard small button is 44 px tall on a phone",
        under(b, 0, 44).length ? fmt(under(b, 0, 44)) : `${b.length} buttons`,
      );
    });
  await closeFilters(page);
  await step("report shortcut", async () => {
    const txt = (await page.locator(".topbar a.btn.small").innerText()).trim();
    prove(txt === words.report, "the top bar's report shortcut reads a whole name", txt);
    await crop(page.locator(".topbar"), `${engine}-${lang}-topbar.png`);
    await go(page, "/", "main h1.title");
    const fit = await page.evaluate(() => {
      const b = document.querySelector(".topbar .brand b");
      return {
        sh: b.scrollHeight,
        ch: b.clientHeight,
        sw: b.scrollWidth,
        cw: b.clientWidth,
        txt: b.textContent,
        lines: Math.round(b.clientHeight / parseFloat(getComputedStyle(b).lineHeight)),
      };
    });
    prove(
      fit.sh <= fit.ch + 1 && fit.sw <= fit.cw + 1,
      "the organisation's name is shown whole in the top bar on Home",
      `${fit.txt}: ${fit.lines} line(s), ${fit.cw}x${fit.ch}, content ${fit.sw}x${fit.sh}`,
    );
    await crop(page.locator(".topbar"), `${engine}-${lang}-topbar-home.png`);
    await go(page, `/e/${E.full}`, "li.guest");
  });
  if (lang === "en")
    await step("updated time", async () => {
      await page.locator(".sync .when").filter({ hasText: /\d/ }).first().waitFor({ timeout: 10000 });
      const w = (await page.locator(".sync .when").first().innerText()).trim();
      prove(/\b\d{2}:\d{2}\b/.test(w) && !/(^|\D)\d:\d{2}/.test(w), "the English update time has two-digit 24-hour form", w);
      await crop(page.locator(".sync"), `${engine}-${lang}-updated.png`);
    });
  if (lang === "en")
    await step("category chip order", async () => {
      const r = await page.evaluate(() => {
        const btn = [...document.querySelectorAll("main .cats button")].find((x) => /العائلة/.test(x.textContent));
        if (!btn) return null;
        const text = [...btn.childNodes].find((n) => n.nodeType === 3);
        const range = document.createRange();
        range.selectNodeContents(text);
        const t = range.getBoundingClientRect();
        const b = btn.querySelector("b").getBoundingClientRect();
        return { gap: Math.round(b.left - t.right), label: btn.innerText.replace(/\s+/g, " ") };
      });
      prove(
        r && r.gap >= 3,
        'the count follows the Arabic category name with a space (not "13العائلة")',
        r ? `${r.label}, gap ${r.gap}px` : "no chip",
      );
      await crop(page.locator("main .cats button", { hasText: "العائلة" }), `${engine}-${lang}-category-chip.png`);
    });
  await step("meta separators", async () => {
    await go(page, "/", ".he-invites");
    const d = await dotsAtLineStart(page);
    prove(
      d.visibleSepdots === 0 && d.bad.length === 0 && d.items > 0,
      "no separator ends or starts a line on Home's events",
      `${d.items} separated items${d.bad.length ? `; ${d.bad.slice(0, 3).join("; ")}` : ""}`,
    );
    await crop(page.locator(".home-event").first(), `${engine}-${lang}-event-meta.png`);
  });

  if (!isPhone) {
    await step("skip link", async () => {
      await page.evaluate(() => {
        document.activeElement?.blur();
        window.scrollTo(0, 0);
      });
      await page.keyboard.press("Tab");
      const first = await page.evaluate(() => {
        const a = document.activeElement;
        const r = a.getBoundingClientRect();
        return { cls: a.className, text: a.textContent, top: r.top, bottom: r.bottom };
      });
      prove(
        /skiplink/.test(first.cls) && first.top >= 0 && first.bottom <= 900,
        "the first Tab stop is a visible skip link",
        `${first.text} at ${Math.round(first.top)}`,
      );
      await shot(page, `${engine}-${lang}-skip-link.png`);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      const next = await page.evaluate(() => ({
        inMain: Boolean(document.activeElement?.closest("#content main")),
        tag: document.activeElement?.tagName,
        label: document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent?.slice(0, 30),
      }));
      prove(next.inMain, "after the skip link, the next Tab lands on the page's own first control", `${next.tag} ${next.label}`);
    });
  }
  await step("help chat escape", async () => {
    await page.locator(".topbar .helpbtn").focus();
    await page.keyboard.press("Enter");
    await page.locator(".chat").waitFor({ timeout: 15000 });
    await page.waitForTimeout(300);
    await page.keyboard.press("Escape");
    await page.locator(".chat").waitFor({ state: "detached", timeout: 5000 });
    const f = await page.evaluate(() => ({
      help: Boolean(document.activeElement?.closest(".helpbtn")),
      tag: document.activeElement?.tagName,
      cls: document.activeElement?.className,
    }));
    prove(f.help, "Escape closes the help chat and gives the focus back to the Help button", `${f.tag}.${f.cls}`);
    await crop(page.locator(".topbar"), `${engine}-${lang}-focus-back.png`);
  });

  await step("error state", async () => {
    const p = await ctx.newPage();
    await p.route("**/api/events/**", (route) =>
      new URL(route.request().url()).pathname === `/api/events/${E.full}`
        ? route.fulfill({ status: 500, body: "{}", contentType: "application/json" })
        : route.continue(),
    );
    await go(p, `/e/${E.full}`, ".notice.err");
    const title = (
      await p
        .locator("main h1.title")
        .innerText()
        .catch(() => "")
    ).trim();
    const box = (await p.locator(".notice.err").innerText()).replace(/\s+/g, " ").trim();
    const again = (box.match(/try again|حاول|المحاولة/gi) || []).length;
    prove(
      title === words.guests && box.startsWith(words.load) && again === 1,
      "a failed read keeps the page title, says what could not load, and offers one retry",
      `${title} | ${box}`,
    );
    await shot(p, `${engine}-${lang}-error-guests.png`);
    await p.close();
  });

  for (const [where, title] of [
    ["report", words.reportTitle],
    ["dashboard", words.dashTitle],
  ])
    await step(`${where} guests failed`, async () => {
      const p = await ctx.newPage();
      const guestsPath = `/api/events/${E.full}/guests`;
      let fail = true;
      await p.route("**/api/events/**", (route) =>
        fail && new URL(route.request().url()).pathname === guestsPath
          ? route.fulfill({ status: 500, body: "{}", contentType: "application/json" })
          : route.continue(),
      );
      await go(p, `/e/${E.full}/${where}`, ".notice.err, .kpi");
      const h1 = (
        await p
          .locator("main h1")
          .first()
          .innerText()
          .catch(() => "")
      ).trim();
      const box = (
        await p
          .locator(".notice.err")
          .first()
          .innerText()
          .catch(() => "no failure shown")
      )
        .replace(/\s+/g, " ")
        .trim();
      const figures = await p.locator(".kpi").count();
      const print = await p.getByRole("button", { name: words.print }).count();
      prove(
        h1 === title && box.startsWith(words.load) && figures === 0 && print === 0,
        `the ${where} under a failed guests read: its title, what failed, no figure, no Print`,
        `${h1} | ${box} | ${figures} figures, ${print} Print`,
      );
      await shot(p, `${engine}-${lang}-${where}-guests-failed.png`);
      if (!(await p.locator(".notice.err button").count())) {
        prove(false, `the ${where}'s retry reads the guest list again`, "no retry on screen");
        await p.close();
        return;
      }
      fail = false;
      const asked = p
        .waitForRequest((r) => new URL(r.url()).pathname === guestsPath, { timeout: 5000 })
        .then(
          () => true,
          () => false,
        );
      await p.locator(".notice.err button").click();
      const reread = await asked;
      await p.locator(".kpi").first().waitFor({ timeout: 15000 });
      const printNow = await p.getByRole("button", { name: words.print }).count();
      prove(
        reread && printNow === (where === "report" ? 1 : 0),
        `the ${where}'s retry reads the guest list again, then shows its figures`,
        `${reread ? "read again" : "not read again"}, ${printNow} Print`,
      );
      await p.close();
    });

  await step("events list", async () => {
    await go(page, "/events", ".eventcard");
    const card = page
      .locator(".eventitem, .eventcard")
      .filter({ hasText: lang === "en" ? "Empty test event" : "فعالية فارغة للاختبار" })
      .first();
    const txt = (await card.innerText()).replace(/\s+/g, " ");
    prove(
      txt.includes(words.noGuests) && !/(^|\s)0\s/.test(txt),
      "an event with no guests says so in words on the events list",
      txt.slice(0, 120),
    );
    await crop(card, `${engine}-${lang}-events-empty.png`);
  });
  await step("dashboard", async () => {
    await go(page, `/e/${E.empty}/dashboard`, ".kpi");
    const s = (await page.locator('[data-kpi="seats"] small').innerText()).trim();
    prove(s === words.noSeats, "the empty event's dashboard says no seats in words", s);
    await crop(page.locator(".kpis"), `${engine}-${lang}-dashboard-empty.png`);
  });
  await step("people failed read", async () => {
    const p = await ctx.newPage();
    await p.route("**/api/people?**", (route) => route.fulfill({ status: 500, body: "{}", contentType: "application/json" }));
    await p.route("**/api/people", (route) => route.fulfill({ status: 500, body: "{}", contentType: "application/json" }));
    await go(p, "/people", ".notice.err");
    const sub = (await p.locator("main p.sub").first().innerText()).trim();
    prove(!/\d/.test(sub), "the people page shows no count beside a failed read", sub);
    await shot(p, `${engine}-${lang}-people-error.png`);
    await p.close();
  });

  if (seed.person)
    await step("person tile", async () => {
      await go(page, `/people/${seed.person}`, ".statline");
      const tile = (await page.locator(".statline > div").nth(3).locator("b").innerText()).trim();
      prove(tile === words.attended, "the attendance tile shows a word, not a lone dot", tile);
      await crop(page.locator(".statline"), `${engine}-${lang}-person-tiles.png`);
      if (isPhone) {
        const s = await sizes(page, "a.backlink");
        prove(s.length > 0 && under(s, 0, 44).length === 0, "the person page's back link is 44 px tall", fmt(s));
      }
    });

  await step("seating picker", async () => {
    await go(page, `/e/${E.full}/seating`, "main h1.title");
    await page.waitForTimeout(800);
    const pickerBehindPlaceGuestsButton = !(await page.locator(".sx-picker .filters").count());
    if (pickerBehindPlaceGuestsButton) await page.locator(".sx-fabbar button").click();
    await page.locator(".sx-picker .filters").waitFor({ timeout: 10000 });
    const r = await rowsOut(page);
    prove(r.bad.length === 0, "every filter of the seating picker is inside its row and the screen", choicesOff(r));
    await crop(page.locator(".sx-picker .filters"), `${engine}-${lang}-seating-filters.png`);
  });
  if (isPhone)
    await step("halls back link", async () => {
      await go(page, `/e/${E.full}/halls`, "main h1.title");
      const s = await sizes(page, "a.backlink");
      prove(s.length > 0 && under(s, 0, 44).length === 0, "the halls page's back link is 44 px tall", fmt(s));
    });

  await step("new send", async () => {
    await go(page, `/e/${E.full}/invitations`, "main h1.title");
    const tab = page.locator('[role="tab"]').first();
    if ((await tab.getAttribute("aria-pressed")) !== "true") await tab.click();
    await page.locator(".sendto .link").first().click();
    await page.locator(".sendto .seg").first().waitFor({ timeout: 15000 });
    const r = await rowsOut(page);
    prove(r.bad.length === 0, 'every choice of New send ("To whom?" and the rest) is inside its row and the screen', choicesOff(r));
    await crop(page.locator(".sendto"), `${engine}-${lang}-new-send-who.png`);
  });

  await step("cards filters", async () => {
    await go(page, `/e/${E.full}/cards`, "main h1.title");
    await page.locator(".filters select").first().waitFor({ timeout: 15000 });
    const s = await sizes(page, ".filters select");
    const min = isPhone ? 44 : 36;
    prove(
      s.length > 0 && under(s, 0, min).length === 0,
      `the cards page's filters are ${min} px tall at least`,
      under(s, 0, min).length ? fmt(under(s, 0, min)) : `${s.length} selects, smallest ${Math.min(...s.map((x) => x.h))}`,
    );
    await crop(page.locator(".filters"), `${engine}-${lang}-cards-filters.png`);
  });

  await step("settings", async () => {
    await go(page, "/settings/categories", ".libitem");
    await page.locator(".setlist-tools button").click();
    const s = await sizes(page, ".libitem .ord button");
    const [mw, mh] = isPhone ? [44, 44] : [24, 24];
    prove(
      s.length > 0 && under(s, mw, mh).length === 0,
      `the settings reorder arrows are ${mw}x${mh} at least`,
      under(s, mw, mh).length ? fmt(under(s, mw, mh)) : `${s.length} arrows, ${s[0].w}x${s[0].h}`,
    );
    await crop(page.locator(".libitem").first(), `${engine}-${lang}-settings-arrows.png`);
    if (lang === "en") {
      const names = await page.locator(".libitem .grow b").allInnerTexts();
      prove(
        names.includes("VIPs") && names.includes("Media"),
        "in English the library reads the built-in English names, as the guest list does",
        names.join(", "),
      );
    }
    await page.locator(".setlist-tools button").click();
    await page.locator(".lib-open").first().click();
    await page.locator(".colorpick button").first().waitFor({ timeout: 10000 });
    const labels = await page.locator(".colorpick button").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")));
    prove(
      labels.length > 0 && labels.every((l) => l && !l.startsWith("#") && !/\d/.test(l)),
      "the colour choices are read out by name",
      labels.join(", "),
    );
    await crop(page.locator(".colorpick"), `${engine}-${lang}-colour-names.png`);
    await page.keyboard.press("Escape");
  });

  await step("create event", async () => {
    await go(page, "/events/new", "form.card");
    await page.locator("form .seg button", { hasText: words.conference }).click();
    await page.locator(".create-more > summary").click();
    await page.waitForTimeout(400);
    const chips = await page.locator(".xchip bdi").allInnerTexts();
    const labels = await page.locator("form .switch bdi").allInnerTexts();
    if (lang === "en") {
      prove(
        chips.length > 0 && chips.every((x) => !ARABIC.test(x)),
        "in English, a kind's categories read their English names",
        chips.join(", "),
      );
      prove(
        labels.length > 0 && labels.every((x) => !ARABIC.test(x)),
        "in English, a kind's guest details read their English labels",
        labels.join(", "),
      );
      const ph = await page.evaluate(() => {
        const i = document.querySelector('input[list="lib-categories"]');
        const cs = getComputedStyle(i);
        const c = document.createElement("canvas").getContext("2d");
        c.font = `${cs.fontSize} ${cs.fontFamily}`;
        return {
          need: Math.ceil(c.measureText(i.placeholder).width),
          room: i.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
          ph: i.placeholder,
        };
      });
      prove(ph.need <= ph.room, "the new category placeholder fits its field", `${ph.ph}: ${ph.need} of ${Math.round(ph.room)} px`);
      const sessions = await page.locator("form textarea").first().inputValue();
      info(
        `${combo}  the kind's session names (a session has one name, so an English screen shows the Arabic one)  (${sessions.replace(/\n/g, " / ")})`,
      );
    }
    await crop(page.locator("form .chips"), `${engine}-${lang}-create-event-chips.png`);
    await crop(
      page
        .locator("form .field")
        .filter({ has: page.locator(".switch") })
        .first(),
      `${engine}-${lang}-create-event-details.png`,
    );
    if (isPhone) {
      const s = await sizes(page, ".xchip button");
      prove(s.length > 0 && under(s, 44, 44).length === 0, "a category's remove button is 44x44 on a phone", fmt(s.length ? [s[0]] : []));
    }
  });

  if (lang === "en")
    await step("kinds summary", async () => {
      await go(page, "/settings/kinds", ".setlist");
      const lines = await page.locator(".setlist small").allInnerTexts();
      const cat = lines.find((l) => /categor.*VIPs/i.test(l)) ?? "";
      prove(
        cat.includes("VIPs") && !/\.\.\.\s*[\u0600-\u06FF]/.test(cat),
        "the kinds list names the categories in English where known, Arabic ones isolated, the ellipsis at the end",
        cat,
      );
      await crop(page.locator(".setlist").first(), `${engine}-${lang}-kinds.png`);
    });

  await step("first run categories", async () => {
    await go(page, "/events/new", "form.card");
    await page.locator(".create-more > summary").click();
    await page.locator(".xchip").first().waitFor();
    const labels = await page.locator(".xchip button").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")));
    await go(page, "/start", ".ck-list");
    await page.locator(".ck-item", { hasText: words.eventStep }).click();
    await page.locator(".kind", { hasText: words.conference }).click();
    const chips = await page.locator(".kindbrings bdi").allInnerTexts();
    if (lang === "en")
      prove(
        chips.includes("VIPs") &&
          chips.includes("Media") &&
          labels.some((l) => /^Remove [A-Z]/.test(l)) &&
          !labels.some((l) => /[\u0600-\u06FF]/.test(l)),
        "the first event step names known categories in English, and so do the remove buttons of a new event",
        `${chips.join(", ")} | ${labels.join(", ")}`,
      );
    else
      prove(
        chips.includes("كبار الشخصيات") && !chips.some((x) => /[A-Za-z]/.test(x)),
        "the first event step names the categories in Arabic on the Arabic screen",
        chips.join("، "),
      );
    await crop(page.locator(".kindbrings"), `${engine}-${lang}-first-run-categories.png`);
    await page.keyboard.press("Escape");
  });

  if (lang === "ar")
    await step("channels", async () => {
      await go(page, "/settings/channels", "main h1.title");
      const body = await page.locator("main").innerText();
      prove(!/sandbox/i.test(body), "the Arabic channels screen has no «(sandbox)»");
    });

  await step("users and door selects", async () => {
    for (const [p, ready, name] of [
      ["/users", "main h1.title", "users"],
      [`/e/${E.full}/door`, "main h1.title", "door"],
      [`/e/${E.full}/add`, "main select", "add-guest"],
    ]) {
      await go(page, p, ready);
      await page.waitForTimeout(500);
      const a = await selectLooks(page);
      prove(
        a.every((x) => x === "none"),
        `the ${name} page's dropdowns are drawn by the app`,
        `${a.length} selects`,
      );
      if (a.length) await crop(page.locator("main select").first(), `${engine}-${lang}-${name}-select.png`);
    }
  });
  await ctx.close();

  await step("answer page", async () => {
    const c2 = await openContext(browser, { device, lang });
    const p = await c2.newPage();
    await go(p, `/a/${seed.token}`, ".ans-lang");
    if (isPhone) {
      const s = await sizes(p, ".ans-lang, .ans-foot button");
      prove(s.length > 0 && under(s, 44, 44).length === 0, "the answer page's language switch and footer button are 44 px tall", fmt(s));
    }
    await crop(p.locator(".ans-head"), `${engine}-${lang}-answer-lang.png`);
    await c2.close();
  });

  if (lang === "ar")
    await step("privacy", async () => {
      const c2 = await browser.newContext({ ...device });
      const p = await c2.newPage();
      await p.goto(BASE + "/privacy");
      const t = await p.locator("body").innerText();
      prove(!/[\u0660-\u0669]/.test(t) && /آخر تحديث: \d{1,2} \S+ \d{4}/.test(t), "the privacy page writes its date in Latin digits");
      await crop(p.locator("p.meta").first(), `${engine}-${lang}-privacy-date.png`);
      await c2.close();
    });

  if (lang === "en")
    await step("first run preview", async () => {
      const { ctx: c3, page: p } = await open(browser, "fresh", device, lang);
      await go(p, "/welcome", ".minipreview");
      await p.locator('.grid2 input[dir="ltr"]').fill("Second Test Organisation");
      await p.waitForTimeout(200);
      const name = (await p.locator(".minipreview .mp-top b").innerText()).trim();
      prove(name === "Second Test Organisation", "the first run's preview shows the English name on an English screen", name);
      await crop(p.locator(".minipreview"), `${engine}-${lang}-first-run-preview.png`);
      await c3.close();
    });

  if (lang === "en")
    await step("console", async () => {
      const { ctx: c4, page: p } = await open(browser, "owner", device, lang);
      await go(p, "/console", ".orgcard");
      const card = p.locator(".orgcard").filter({ hasText: "Sample House for Events and Occasions" }).first();
      const title = (await card.locator(".orghead b").innerText()).trim();
      const sub = (await card.locator(".meta[dir]").first().innerText()).trim();
      prove(
        title === "Sample House for Events and Occasions" && ARABIC.test(sub),
        "the English console shows the English name once and the Arabic name under it",
        `${title} | ${sub}`,
      );
      await crop(card, `${engine}-${lang}-console-card.png`);
      await c4.close();
    });
}

(async () => {
  for (const [engine, device] of [
    ["chromium", DESK],
    ["webkit", PHONE],
  ]) {
    const browser = await playwright[engine].launch();
    for (const lang of ["ar", "en"]) await run(browser, engine, device, lang);
    await browser.close();
  }
  for (const p of problems) check(false, "page problem", p);
  end();
})();
