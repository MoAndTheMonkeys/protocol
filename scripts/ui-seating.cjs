const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { playwright, DESK, PHONE, openContext, outDir, readSeed, shooter, watchErrors } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const out = outDir(process.argv[2]);
const seed = readSeed();
const BASE = localBase(seed.base);
const STEP_TIMEOUT_MS = 30000;
const LIGHT_PAGE_FOR_COOKIES = "/icon.svg";
const ANSWERED_4XX = /status of 4\d\d/;
const WEBKIT_SELECT_CSP = /Refused to apply a stylesheet|style-src/;
const A4_ROWS_FIRST_PAGE = 18;
const A4_ROWS_PER_PAGE = 22;
const problems = [];
const proof = proofs();
const maskNumbers = (detail) => detail && String(detail).replace(/\d{7,}/g, (m) => `x${m.slice(-4)}`);
const check = (ok, what, detail = "") => proof.check(ok, what, maskNumbers(detail));
const shot = shooter(out);
async function until(done, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end && !(await done())) await new Promise((r) => setTimeout(r, 200));
}
const settles = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const { E1, E2 } = seed.events;
const { S1 } = seed.sessionIds;
const Z = seed.zones;

async function open(browser, who, lang, kind = "phone") {
  const ctx = await openContext(browser, {
    device: kind === "phone" ? PHONE : DESK,
    lang,
    base: BASE,
    cookies: seed.sessions[who],
    pinLanguage: true,
    acceptDownloads: true,
  });
  ctx.setDefaultTimeout(STEP_TIMEOUT_MS);
  const page = await ctx.newPage();
  const label = `${who}/${lang}/${kind}`;
  watchErrors(page, problems, label);
  page.on("console", (m) => {
    const tx = m.text();
    if (m.type() === "error" && !ANSWERED_4XX.test(tx) && !WEBKIT_SELECT_CSP.test(tx))
      problems.push(`${label} console: ${tx.slice(0, 160)}`);
  });
  await page.goto(`${BASE}${LIGHT_PAGE_FOR_COOKIES}`);
  return { ctx, page };
}
const api = (page, method, p, body) =>
  page.evaluate(
    async ([m, u, b]) => {
      const init = b ? { method: m, headers: { "content-type": "application/json" }, body: JSON.stringify(b) } : { method: m };
      const r = await fetch(u, init);
      return { status: r.status, data: await r.json().catch(() => null) };
    },
    [method, p, body ?? null],
  );
const apiGet = (page, p) => api(page, "GET", p);
async function noOverflow(page, label) {
  const w = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  check(w.s <= w.c + 1, `${label}: no sideways overflow`, `${w.s} > ${w.c}`.replace(/^(\d+) > \1$/, ""));
}
async function dirOk(page, lang, label) {
  const dir = await page.locator("html").getAttribute("dir");
  check(dir === (lang === "en" ? "ltr" : "rtl"), `${label}: reads ${lang === "en" ? "left to right" : "right to left"}`, dir);
}
const board = (page) => apiGet(page, `/api/events/${E1}/seating?sessionId=${S1}`);
const hallsOf = async (page) => (await apiGet(page, `/api/events/${E1}/halls`)).data.halls;
const placeOf = async (page, guestId) => (await board(page)).data?.places?.find((p) => p.guestId === guestId) ?? null;
const zoneUsage = async (page, zoneId) =>
  (await board(page)).data?.halls?.flatMap((h) => h.zones).find((z) => z.id === zoneId)?.usage ?? null;
async function unplacedSingleSeatGuests(page, typeId) {
  const [g, b] = await Promise.all([apiGet(page, `/api/events/${E1}/guests`), board(page)]);
  const placed = new Set((b.data?.places ?? []).map((p) => p.guestId));
  return g.data.guests.filter(
    (x) => x.typeId === typeId && x.status === "confirmed" && x.sessionId === S1 && !placed.has(x.id) && x.seats === 1,
  );
}
const zoneBlock = (page, zoneId) => page.locator(`.sx-zone[data-zone="${zoneId}"]`);
async function confirmDelete(page) {
  const ask = page.getByRole("dialog").filter({ hasText: /لا تراجع عن الحذف|cannot be undone/ });
  await ask.locator("button.btn.danger").click();
  await ask.waitFor({ state: "detached" });
}
async function openZone(page, id) {
  await page.locator(`.sx-zonerow[data-zone="${id}"] .sx-zonehead`).click();
}
const waitToast = (page) => page.locator(".toast").first().waitFor({ timeout: 10000 });
async function boardReady(page) {
  await page.goto(`${BASE}/e/${E1}/seating`);
  await page.locator(".sx-zone").first().waitFor({ timeout: 20000 });
}
async function pickOnPhone(page, name) {
  await page.locator(".sx-fabbar button").click();
  const sheet = page.getByRole("dialog");
  await sheet.locator(".sx-picker .search input").fill(name);
  await sheet.locator(".sx-pick", { hasText: name }).locator("input").check();
  return sheet;
}
const inventedPortraitPng = (page) =>
  page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 900;
    c.height = 1200;
    const x = c.getContext("2d");
    const g = x.createLinearGradient(0, 0, 0, 1200);
    g.addColorStop(0, "#C9D6E3");
    g.addColorStop(1, "#8DA2B8");
    x.fillStyle = g;
    x.fillRect(0, 0, 900, 1200);
    x.fillStyle = "#D8A982";
    x.beginPath();
    x.ellipse(450, 500, 150, 190, 0, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = "#fff";
    x.font = "700 60px sans-serif";
    x.textAlign = "center";
    x.fillText("TEST", 450, 1100);
    return c.toDataURL("image/png").split(",")[1];
  });

async function halls(browser, lang) {
  const { ctx, page } = await open(browser, "admin", lang);
  await page.goto(`${BASE}/e/${E1}/halls`);
  await page.locator(".sx-hallcard").first().waitFor({ timeout: 20000 });
  await dirOk(page, lang, `${lang} halls`);
  check((await page.locator(".sx-hallcard").count()) === 2, `${lang} halls: both halls listed`);
  await shot(page, `${lang}-10-halls.png`, true);
  await noOverflow(page, `${lang} halls`);
  if (lang !== "ar") return ctx.close();
  const hall2 = `.sx-hallcard[data-hall="${seed.halls.H2}"]`;
  await page.locator(`${hall2} .sx-hallhead`).click();
  await page.locator(`${hall2} .sx-zones > button.btn.small.outline`).click();
  const nz = page.locator(".sx-zonerow.new");
  await nz.locator("input").first().fill("شرفة تجريبية");
  await nz.locator('input[inputmode="numeric"]').first().fill("10");
  await nz.locator("button.btn.primary").click();
  await waitToast(page);
  await page.waitForTimeout(800);
  const added = (await hallsOf(page)).find((x) => x.id === seed.halls.H2).zones.find((z) => z.name === "شرفة تجريبية");
  check(Boolean(added) && added.seats === 10, `${lang} halls: a zone is added with its seats`);
  await shot(page, `${lang}-11-halls-zone-added.png`, true);
  await openZone(page, added.id);
  await page.locator(`.sx-zonerow[data-zone="${added.id}"] .link.danger`).click();
  await confirmDelete(page);
  await page.waitForTimeout(1200);
  const h2 = (await hallsOf(page)).find((x) => x.id === seed.halls.H2);
  check(!h2.zones.some((z) => z.id === added.id), `${lang} halls: an empty zone is deleted once confirmed`);
  const g = (await unplacedSingleSeatGuests(page, seed.types.GUESTS)).at(-1);
  await api(page, "POST", `/api/events/${E1}/seating/place`, {
    sessionId: S1,
    zoneId: Z.front,
    items: [{ guestId: g.id, version: 0 }],
  });
  await page.reload();
  await page.locator(`${hall2} .sx-hallhead`).click();
  await openZone(page, Z.front);
  await page.locator(`.sx-zonerow[data-zone="${Z.front}"] .link.danger`).click();
  await confirmDelete(page);
  const sheet = page.getByRole("dialog");
  await sheet.waitFor({ timeout: 10000 });
  await shot(page, `${lang}-12-zone-delete-sheet.png`);
  await sheet.locator(`[data-move="${Z.back}"]`).click();
  await sheet.locator("button.btn.primary").click();
  await waitToast(page);
  await page.waitForTimeout(800);
  const p = await placeOf(page, g.id);
  check(p?.zoneId === Z.back, `${lang} halls: deleting a zone with a guest moves them to the chosen zone`, p?.zoneId);
  await page.locator(`${hall2} .sx-order button`).first().click();
  await page.waitForTimeout(1000);
  check((await hallsOf(page))[0].id === seed.halls.H2, `${lang} halls: a hall moves up in the order`);
  await page.locator(`.sx-hallcard[data-hall="${seed.halls.H1}"] .sx-hallhead`).click();
  await page.locator(`.sx-hallcard[data-hall="${seed.halls.H1}"] .sx-order button`).first().click();
  await page.waitForTimeout(1000);
  check((await hallsOf(page))[0].id === seed.halls.H1, `${lang} halls: and back`);
  await ctx.close();
}

async function boardPhone(browser, lang) {
  const { ctx, page } = await open(browser, "admin", lang);
  if (lang === "en") {
    const b = await board(page);
    const placedMedia = b.data.places.find((p) => p.zoneId === Z.media && !p.gap);
    const g = (await apiGet(page, `/api/events/${E1}/guests`)).data.guests.find((x) => x.id === placedMedia.guestId);
    await api(page, "PATCH", `/api/guests/${g.id}`, { version: g.version, changes: { status: "declined" } });
    seed.guests.gap2 = { id: g.id, name: g.name };
  }
  await boardReady(page);
  await dirOk(page, lang, `${lang} board (phone)`);
  check((await zoneBlock(page, Z.vip).locator(".sx-sn").count()) > 0, `${lang} board: a numbered zone shows seat numbers on the names`);
  const gap = lang === "ar" ? seed.guests.gap : seed.guests.gap2;
  check(
    await page.locator(".sx-name.gap", { hasText: gap.name }).isVisible(),
    `${lang} board: a guest who declined after being placed is a striped gap`,
  );
  check(await page.locator(".notice.warn").first().isVisible(), `${lang} board: the gaps line shows`);
  await shot(page, `${lang}-20-board-phone.png`, true);
  await noOverflow(page, `${lang} board (phone)`);

  const g = (await unplacedSingleSeatGuests(page, seed.types.GUESTS))[0];
  const sheet = await pickOnPhone(page, g.name);
  await shot(page, `${lang}-21-picker-phone.png`);
  await sheet.locator(".sx-pickfoot button").click();
  await page.locator(".sx-placebar").waitFor({ timeout: 5000 });
  await shot(page, `${lang}-22-tap-a-zone.png`);
  await zoneBlock(page, Z.guests).locator(".sx-zhead").click();
  await waitToast(page);
  check((await placeOf(page, g.id))?.zoneId === Z.guests, `${lang} phone: tap a zone places the selected guest there`);
  await page.locator(".sx-name", { hasText: g.name }).first().waitFor({ timeout: 8000 });
  check(true, `${lang} phone: the name shows in the zone`);

  const del = seed.guests.delegation;
  await (await pickOnPhone(page, del.name)).locator(".sx-pickfoot button").click();
  await zoneBlock(page, Z.vip).locator(".sx-zhead").click();
  const over = page.getByRole("dialog");
  await over.locator("button.btn.danger").waitFor({ timeout: 5000 });
  check(true, `${lang} phone: placing past the zone's seats asks first`);
  await shot(page, `${lang}-23-over-capacity-ask.png`);
  await over.locator("button.btn.danger").click();
  await waitToast(page);
  await page.locator(".notice.err[role=alert]").first().waitFor({ timeout: 8000 });
  check(true, `${lang} phone: a red warning stays on the board`);
  check(await zoneBlock(page, Z.vip).evaluate((el) => el.classList.contains("isover")), `${lang} phone: the zone is marked over`);
  const u = await zoneUsage(page, Z.vip);
  check(u?.over > 0, `${lang} phone: the server holds the zone as over`, JSON.stringify(u));
  const dp = await placeOf(page, del.id);
  check(dp?.zoneId === Z.vip && dp.guest.seats === 8, `${lang} phone: the delegation moved whole (one place, 8 seats)`);
  await shot(page, `${lang}-24-over-capacity-warning.png`, true);
  await page.locator(".sx-name", { hasText: del.name }).first().click();
  await page.getByRole("dialog").locator(".row-actions .btn").last().click();
  await waitToast(page);
  await page.waitForTimeout(4500);
  check((await page.locator(".notice.err[role=alert]").count()) === 0, `${lang} phone: once solved, the red warning goes`);
  check(!(await placeOf(page, del.id)), `${lang} phone: taken off the board`);

  await page.locator(".sx-name.gap", { hasText: gap.name }).click();
  const gs = page.getByRole("dialog");
  await gs.locator(".notice.warn").waitFor({ timeout: 5000 });
  const toastHeight = await page.locator(".toast").evaluateAll((xs) => Math.max(0, ...xs.map((x) => x.getBoundingClientRect().height)));
  check(toastHeight < 130, `${lang} phone: a toast over a sheet keeps its own height`, `${toastHeight} px`);
  await shot(page, `${lang}-25-gap-sheet.png`);
  await gs.locator("button.btn.primary").click();
  const fill = (await unplacedSingleSeatGuests(page, seed.types.MEDIA))[0] ?? (await unplacedSingleSeatGuests(page, seed.types.GUESTS))[0];
  const ps = page.getByRole("dialog");
  await ps.locator(".sx-picker .search input").fill(fill.name);
  await ps.locator(".sx-pick", { hasText: fill.name }).locator("input").check();
  await ps.locator(".sx-pickfoot button").click();
  await waitToast(page);
  await page.waitForTimeout(800);
  check(
    !(await placeOf(page, gap.id)) && (await placeOf(page, fill.id))?.zoneId === Z.media,
    `${lang} phone: the gap is filled with another guest in the same zone`,
  );
  await shot(page, `${lang}-26-gap-filled.png`, true);
  await noOverflow(page, `${lang} board after placing (phone)`);
  await ctx.close();
}

async function suggestion(page, lang) {
  const before = await board(page);
  const placedBefore = new Set(before.data.places.map((p) => p.guestId));
  const overBefore = new Map(before.data.halls.flatMap((h) => h.zones).map((z) => [z.id, z.usage.over]));
  const typeOf = new Map((await apiGet(page, `/api/events/${E1}/guests`)).data.guests.map((g) => [g.id, g.typeId]));
  await page.locator(".sx-pickpanel .sx-suggest").click();
  const ask = page.getByRole("dialog");
  check((await ask.locator(".sx-plan li").count()) > 0, `${lang} laptop: the category suggestion lists where guests would go`);
  await shot(page, `${lang}-34-suggest-by-category.png`);
  check((await board(page)).data.places.length === placedBefore.size, `${lang} laptop: nothing is placed before the person confirms`);
  await ask.locator(".btn.primary").click();
  await ask.waitFor({ state: "detached" });
  await waitToast(page);
  const after = await board(page);
  const zones = after.data.halls.flatMap((h) => h.zones);
  const fresh = after.data.places.filter((p) => !placedBefore.has(p.guestId));
  check(
    fresh.length > 0 && fresh.every((p) => zones.find((z) => z.id === p.zoneId).typeId === typeOf.get(p.guestId)),
    `${lang} laptop: confirmed, each guest sits in a zone of their own category`,
    `${fresh.length} placed`,
  );
  check(
    zones.every((z) => z.usage.over <= overBefore.get(z.id)),
    `${lang} laptop: the suggestion puts no zone over its seats`,
  );
  await page.locator(".toast button").click();
  await until(async () => (await board(page)).data.places.length === placedBefore.size);
  check((await board(page)).data.places.length === placedBefore.size, `${lang} laptop: one undo takes the whole suggestion back`);
}

async function boardLaptop(browser, lang) {
  const { ctx, page } = await open(browser, "admin", lang, "laptop");
  const mate = lang === "ar" ? await open(browser, "manager", lang, "laptop") : null;
  await boardReady(page);
  if (mate) await boardReady(mate.page);
  check(await page.locator(".sx-pickpanel").isVisible(), `${lang} laptop: the picker stays beside the board`);
  await shot(page, `${lang}-30-board-laptop.png`);
  await noOverflow(page, `${lang} board (laptop)`);
  const search = page.locator(".sx-pickpanel .search input");
  const [a, b] = await unplacedSingleSeatGuests(page, seed.types.GUESTS);
  await search.fill(a.name);
  await page.locator(".sx-pick", { hasText: a.name }).locator("input").check();
  await zoneBlock(page, Z.guests).locator(".sx-zhead").click();
  await waitToast(page);
  check((await placeOf(page, a.id))?.zoneId === Z.guests, `${lang} laptop: click a zone places the selected guest`);
  if (mate) {
    check(
      await settles(mate.page.locator(".sx-name", { hasText: a.name }).first().waitFor({ timeout: 12000 })),
      `${lang}: live sync, a teammate's board shows the new place within seconds`,
    );
    await shot(mate.page, `${lang}-31-live-sync-teammate.png`);
  }
  if (mate) {
    await mate.page.locator(".sx-pickpanel .search input").fill(b.name);
    await mate.page.locator(".sx-pick", { hasText: b.name }).locator("input").check();
  }
  await search.fill(b.name);
  await page.locator(".sx-pick", { hasText: b.name }).dragTo(zoneBlock(page, Z.guests));
  await waitToast(page).catch(() => null);
  await page.waitForTimeout(600);
  check((await placeOf(page, b.id))?.zoneId === Z.guests, `${lang} laptop: drag onto a zone places the guest`);
  if (mate) {
    await mate.page.locator(".sx-name", { hasText: b.name }).first().waitFor({ timeout: 12000 });
    await zoneBlock(mate.page, Z.media).locator(".sx-zhead").click();
    await waitToast(mate.page);
    check(
      (await placeOf(page, b.id))?.zoneId === Z.guests,
      `${lang}: a guest picked before a teammate seated them stays where the teammate put them`,
    );
    check((await mate.page.locator(".sx-pick input:checked").count()) === 0, `${lang}: the refused pick is let go`);
  }
  await search.fill("");
  const cat = lang === "ar" ? seed.types.FAMILY : seed.types.GUESTS;
  const zone = lang === "ar" ? Z.family : Z.guests;
  await page.locator(".sx-pickpanel select").first().selectOption(cat);
  await page.waitForTimeout(300);
  const n = await page.locator(".sx-pickpanel .sx-pick").count();
  await page.locator(".sx-pickpanel .sx-pickcount .link").click();
  const on = await page.locator(".sx-pickpanel .sx-pick input:checked").count();
  check(n > 1 && on === n, `${lang} laptop: select-all selects every guest the filter shows`, `${on}/${n}`);
  await shot(page, `${lang}-32-select-all.png`);
  const ids = await page.evaluate(
    async ([e, s, t]) => {
      const g = await (await fetch(`/api/events/${e}/guests`)).json();
      const b2 = await (await fetch(`/api/events/${e}/seating?sessionId=${s}`)).json();
      const placed = new Set(b2.places.map((p) => p.guestId));
      return g.guests.filter((x) => x.typeId === t && x.status === "confirmed" && x.sessionId === s && !placed.has(x.id)).map((x) => x.id);
    },
    [E1, S1, cat],
  );
  await zoneBlock(page, zone).locator(".sx-zhead").click();
  await waitToast(page);
  await page.waitForTimeout(600);
  const after = await board(page);
  check(
    ids.length > 1 && ids.every((id) => after.data.places.find((p) => p.guestId === id)?.zoneId === zone),
    `${lang} laptop: the group goes into the zone together`,
    `${ids.length} guests`,
  );
  await shot(page, `${lang}-33-board-laptop-after.png`);
  if (lang === "en") await suggestion(page, lang);
  if (mate) await mate.ctx.close();
  await ctx.close();
}

async function photo(browser, lang) {
  const { ctx, page } = await open(browser, "admin", lang);
  const pid = seed.guests.vipPlaced.personId;
  await page.goto(`${BASE}/people/${pid}`);
  await page.locator(".sx-photo").waitFor({ timeout: 20000 });
  await dirOk(page, lang, `${lang} person page`);
  const openPhoto = () => page.locator(".sx-photo-open").click();
  if (lang === "en") {
    await openPhoto();
    await page.locator(".sx-photobtns .btn.danger").click();
    await waitToast(page);
    await page.waitForTimeout(500);
    check((await apiGet(page, `/api/people/${pid}/photo`)).status === 404, `${lang} photo: remove takes the photo away`);
  }
  const b64 = await inventedPortraitPng(page);
  await openPhoto();
  await page
    .locator('[data-testid="photo-file"]')
    .setInputFiles({ name: "test.png", mimeType: "image/png", buffer: Buffer.from(b64, "base64") });
  const crop = page.locator(".sx-crop");
  await crop.waitFor({ timeout: 10000 });
  const box = await crop.boundingBox();
  await page.mouse.move(box.x + 140, box.y + 140);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 100, { steps: 5 });
  await page.mouse.up();
  await shot(page, `${lang}-40-photo-crop.png`);
  await page.getByRole("dialog").locator(".row-actions .btn.primary").click();
  await waitToast(page);
  await page.waitForTimeout(800);
  const dims = await page.evaluate(async (u) => {
    const r = await fetch(u);
    if (!r.ok) return { status: r.status };
    const bmp = await createImageBitmap(await r.blob());
    return { status: r.status, type: r.headers.get("content-type"), w: bmp.width, h: bmp.height, cache: r.headers.get("cache-control") };
  }, `/api/people/${pid}/photo`);
  check(
    dims.status === 200 && dims.type === "image/jpeg" && dims.w === 512 && dims.h === 512,
    `${lang} photo: saved as a 512 x 512 square JPEG`,
    JSON.stringify(dims),
  );
  check(dims.cache === "no-store", `${lang} photo: served with no-store`);
  check(await page.locator(".sx-photo img.sx-av").isVisible(), `${lang} photo: shows on the person page`);
  await shot(page, `${lang}-41-person-photo.png`, true);
  await noOverflow(page, `${lang} person page`);
  await boardReady(page);
  check((await page.locator(".sx-zone img").count()) === 0, `${lang} board: names only, no photos on the board`);
  await page.locator(".sx-name", { hasText: seed.guests.vipPlaced.name }).first().click();
  check(
    await settles(page.getByRole("dialog").locator("img.sx-av").waitFor({ timeout: 8000 })),
    `${lang} board: the photo shows when the name is tapped`,
  );
  await shot(page, `${lang}-42-board-tap-photo.png`);
  await ctx.close();
}

async function doorPrint(browser, lang) {
  const { ctx, page } = await open(browser, "admin", lang, "laptop");
  await page.goto(`${BASE}/e/${E1}/door/print`);
  await page.locator("article.sx-a4").first().waitFor({ timeout: 20000 });
  await dirOk(page, lang, `${lang} door print`);
  const d = (await apiGet(page, `/api/events/${E1}/door?hallId=${seed.halls.H1}&sessionId=${S1}`)).data;
  const listPages = d.entries.length <= A4_ROWS_FIRST_PAGE ? 1 : 1 + Math.ceil((d.entries.length - A4_ROWS_FIRST_PAGE) / A4_ROWS_PER_PAGE);
  const expect = listPages + Math.max(1, Math.ceil(d.noSeat.length / A4_ROWS_PER_PAGE));
  const pages = await page.locator("article.sx-a4").count();
  check(
    pages === expect,
    `${lang} door print: ${expect} A4 pages for ${d.entries.length} guests and ${d.noSeat.length} with no seat yet`,
    `${pages}`,
  );
  check(
    (await page.locator("article.sx-a4").last().getAttribute("data-kind")) === "noseat",
    `${lang} door print: the last page is "no seat yet"`,
  );
  const rows = await page.locator("article.sx-a4[data-kind=list] tbody tr").count();
  check(rows === d.entries.length, `${lang} door print: every placed guest is on the list`, `${rows}/${d.entries.length}`);
  const html = await page.content();
  const leaked = seed.phones.filter((p) => html.includes(p) || html.includes(p.slice(1)) || html.includes(`966${p.slice(1)}`));
  const text = await page.locator("body").innerText();
  check(
    !leaked.length && !/\d{7,}/.test(text),
    `${lang} door print: no whole phone number anywhere in the page`,
    leaked.length ? `${leaked.length} found` : "",
  );
  check(text.includes(`•••• ${seed.guests.vipPlaced.last4}`), `${lang} door print: the last 4 digits show`);
  check(
    (await page.locator("article.sx-a4 tbody tr", { hasText: seed.guests.vipPlaced.name }).locator("img.sx-av").count()) === 1,
    `${lang} door print: the guest's photo is on the list`,
  );
  const zones = await page.locator("article.sx-a4[data-kind=list] tbody tr td.zn").allInnerTexts();
  check(zones.length > 0, `${lang} door print: sorted by zone (zone column filled)`);
  await shot(page, `${lang}-50-door-print.png`);
  await page.locator("article.sx-a4").last().scrollIntoViewIfNeeded();
  await shot(page, `${lang}-51-door-print-last-page.png`);
  await page.emulateMedia({ media: "print" });
  await shot(page, `${lang}-52-door-print-media.png`, true);
  await page.emulateMedia({ media: "screen" });
  await noOverflow(page, `${lang} door print`);
  await ctx.close();
  const p2 = await open(browser, "admin", lang);
  await p2.page.goto(`${BASE}/e/${E1}/door/print`);
  await p2.page.locator("article.sx-a4").first().waitFor({ timeout: 20000 });
  const scaledToScreen = () => document.querySelector(".sx-a4wrap").getBoundingClientRect().width <= window.innerWidth;
  await p2.page.waitForFunction(scaledToScreen, null, { timeout: 5000 }).catch(() => {});
  await noOverflow(p2.page, `${lang} door print (phone)`);
  await shot(p2.page, `${lang}-53-door-print-phone.png`);
  await p2.ctx.close();
}

async function doorPhone(browser, lang) {
  const { ctx, page } = await open(browser, "door", lang);
  await page.goto(`${BASE}/e/${E1}`);
  const landed = await settles(page.waitForURL(`**/e/${E1}/door`, { timeout: 15000 }));
  check(landed, `${lang} door staff: opening the event lands on the door list`, landed ? "" : page.url());
  await page.locator(".sx-doorrow").first().waitFor({ timeout: 20000 });
  await dirOk(page, lang, `${lang} door (phone)`);
  await shot(page, `${lang}-60-door-phone.png`);
  await noOverflow(page, `${lang} door (phone)`);
  const html = await page.content();
  check(!seed.phones.some((p) => html.includes(p) || html.includes(p.slice(1))), `${lang} door (phone): no whole phone number in the page`);
  const search = page.locator(".sx-doorsearch input");
  if (lang === "ar") {
    await search.fill(seed.guests.vipPlaced.last4);
    await page.waitForTimeout(300);
    const rows = page.locator(".sx-doorlist .sx-doorrow");
    check(
      (await rows.count()) >= 1 && (await rows.first().innerText()).includes(seed.guests.vipPlaced.name),
      `${lang} door: search by the last 4 digits finds the guest`,
    );
    await rows.first().locator(".sx-in").click();
    await waitToast(page);
    await page.waitForTimeout(500);
    check(await rows.first().evaluate((el) => el.classList.contains("in")), `${lang} door: the «حضر» tick marks the guest in`);
    await shot(page, `${lang}-61-door-ticked.png`);
  } else {
    const name = seed.guests.vipPlaced.name;
    await search.fill(name.split(" ")[0]);
    await page.waitForTimeout(300);
    const row = page.locator(".sx-doorrow", { hasText: name });
    check(await row.isVisible(), `${lang} door: search by name finds the guest`);
    await row.locator(".sx-in").click();
    await page.getByRole("dialog").getByRole("button", { name: "Take the arrival back" }).click();
    await waitToast(page);
    await page.waitForTimeout(500);
    check(!(await row.evaluate((el) => el.classList.contains("in"))), `${lang} door: a tick is taken back (0 seats)`);
    await row.locator(".sx-in").click();
    await waitToast(page);
    await shot(page, `${lang}-61-door-ticked.png`);
  }
  await page.locator(".topbar .iconbtn").first().click();
  const links = await page.locator('nav.sidemenu a.navlink[href^="/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  check(
    links.length > 0 && links.every((h) => h === "/events" || h === `/e/${E1}/door`),
    `${lang} door staff: the menu holds only the events and the door`,
    links.join(" "),
  );
  await shot(page, `${lang}-63-door-menu.png`);
  for (const p of [`/e/${E1}/seating`, `/e/${E1}/card`, "/people", `/e/${E1}/dashboard`]) {
    await page.goto(`${BASE}${p}`);
    await page.locator(".page").first().waitFor({ timeout: 10000 });
    check((await page.locator(".sx-zone, .sx-cardcv, .peoplelist, .kpis").count()) === 0, `${lang} door staff: ${p} shows nothing`);
  }
  for (const p of [
    `/api/events/${E1}/guests`,
    `/api/events/${E1}/seating?sessionId=${S1}`,
    "/api/people",
    `/api/events/${E1}/card`,
    `/api/events/${E1}/report`,
  ]) {
    const r = await apiGet(page, p);
    check(r.status === 403 || r.status === 404, `${lang} door staff: ${p.replace(E1, "E1")} is refused`, String(r.status));
  }
  await page.goto(`${BASE}/e/${E2}/door`);
  await page.locator(".notice.info").first().waitFor({ timeout: 10000 });
  check((await page.locator(".sx-doorrow").count()) === 0, `${lang} door staff: another day's door list does not open`);
  await shot(page, `${lang}-64-door-other-day.png`);
  await page.goto(`${BASE}/events`);
  await page.locator(".eventcard").first().waitFor({ timeout: 10000 });
  await shot(page, `${lang}-65-door-events.png`);
  await ctx.close();
}

async function client(browser, lang) {
  const { ctx, page } = await open(browser, "client", lang);
  await page.goto(`${BASE}/e/${E1}/seating`);
  await page.locator(".sx-totals").waitFor({ timeout: 20000 });
  check(
    (await page.locator(".sx-name, .sx-pick, .sx-fabbar").count()) === 0,
    `${lang} client: the board shows totals only (no names, no picker)`,
  );
  const html = await page.content();
  check(
    ![seed.guests.gap.name, seed.guests.vipPlaced.name, seed.guests.family.name].some((n) => html.includes(n)) &&
      !seed.phones.some((p) => html.includes(p)),
    `${lang} client: no guest name or phone in the page`,
  );
  const totals = await board(page);
  check(totals.status === 200 && totals.data.places === undefined, `${lang} client: the server sends totals without places`);
  await shot(page, `${lang}-70-client-totals.png`, true);
  await noOverflow(page, `${lang} client totals`);
  await page.goto(`${BASE}/e/${E1}/dashboard`);
  const k = page.locator('[data-kpi="arrived"] b');
  await k.waitFor({ timeout: 20000 });
  check(Number(await k.innerText()) >= 1, `${lang} client: the dashboard counts arrivals`, await k.innerText());
  await shot(page, `${lang}-71-client-dashboard.png`, true);
  await ctx.close();
}

async function coordinator(browser, lang) {
  const { ctx, page } = await open(browser, "coord", lang);
  await boardReady(page);
  check((await page.locator(".sx-fabbar, .sx-pickpanel").count()) === 0, `${lang} coordinator: the board is read only (no picker)`);
  await page.locator(".sx-name", { hasText: seed.guests.vipPlaced.name }).first().click();
  check(
    (await page.getByRole("dialog").locator("img.sx-av").count()) === 1 &&
      (await page.getByRole("dialog").locator(".sx-movegrid").count()) === 0,
    `${lang} coordinator: sees the photo on tap, no move buttons`,
  );
  await page.goto(`${BASE}/e/${E1}/card`);
  await page.locator("canvas.sx-cardcv").waitFor({ timeout: 20000 });
  check(await page.locator(".sx-controls input").first().isDisabled(), `${lang} coordinator: reads the card design, cannot change it`);
  await ctx.close();
}

async function cards(browser, lang) {
  const { ctx, page } = await open(browser, "admin", lang, "laptop");
  await page.goto(`${BASE}/e/${E1}/card`);
  await page.locator("canvas.sx-cardcv").waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);
  await dirOk(page, lang, `${lang} card designer`);
  check(
    (await page.locator(".sx-previewpick select").first().inputValue()) === "long",
    `${lang} card designer: the preview opens on the longest name`,
  );
  const painted = await page.locator("canvas.sx-cardcv").evaluate((c) => {
    const d = c.getContext("2d").getImageData(c.width / 2, c.height / 2, 1, 1).data;
    return d[3] > 0;
  });
  check(painted, `${lang} card designer: the card is drawn`);
  await shot(page, `${lang}-80-card-designer.png`);
  await noOverflow(page, `${lang} card designer`);
  if (lang === "ar") {
    await page.locator(".sx-groups button").last().click();
    await page.locator(".sx-position button").nth(2).click();
    await page.locator(".sx-savebar .btn.primary").click();
    await waitToast(page);
    const card = (await apiGet(page, `/api/events/${E1}/card`)).data.card;
    check(card.layout.position === "bottom" && card.version >= 2, `${lang} card designer: the set position is saved`);
    await page.locator(".sx-position button").nth(1).click();
    await page.locator(".sx-savebar .btn.primary").click();
    await waitToast(page);
  }
  await page.goto(`${BASE}/e/${E1}/cards`);
  await page.locator(".sx-pdfcard").waitFor({ timeout: 20000 });
  await page.locator(".filters select").first().selectOption(seed.types.VIP);
  await page.waitForTimeout(500);
  await page.locator(".sx-pdfline .btn.primary").click();
  const file = page.locator(".sx-file").first();
  await file.waitFor({ timeout: 120000 });
  const pagesShown = Number(await file.getAttribute("data-pages"));
  const [pdfDl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), file.locator("a[download]").first().click()]);
  const f = path.join(out, `${lang}-cards.pdf`);
  await pdfDl.saveAs(f);
  const info = execFileSync("pdfinfo", [f]).toString();
  const n = Number(/Pages:\s+(\d+)/.exec(info)?.[1]);
  const vip = (await apiGet(page, `/api/events/${E1}/guests`)).data.guests.filter(
    (g) => g.typeId === seed.types.VIP && g.status === "confirmed",
  );
  check(
    n === vip.length && n === pagesShown,
    `${lang} cards: the PDF opens with one page per guest of the filtered list`,
    `${n} pages, ${vip.length} guests`,
  );
  const raw = fs.readFileSync(f).toString("latin1");
  const annots = [...raw.matchAll(/\/Annots \[([^\]]*)\]/g)].map((m) => (m[1].match(/ 0 R/g) ?? []).length);
  check(
    annots.length === n && annots.every((k) => k === 3),
    `${lang} cards: each page has 3 links (reply, map, calendar)`,
    annots.slice(0, 5).join(","),
  );
  const uris = [...raw.matchAll(/\/URI \(([^)]*)\)/g)].map((m) => m[1]);
  const replies = uris.filter((u) => /\/a\/[A-Za-z0-9_-]{20,}$/.test(u));
  check(replies.length === n && new Set(replies).size === n, `${lang} cards: each page has the guest's own answer link`);
  check(
    uris.some((u) => u.startsWith("https://maps.example.com/")) && uris.some((u) => u.startsWith("https://calendar.google.com/")),
    `${lang} cards: the map and calendar links are there`,
  );
  const tok = replies[0].split("/a/")[1];
  check(
    (await apiGet(page, `/api/answer/${tok}`)).status === 200,
    `${lang} cards: an answer link from the PDF opens the guest's answer page`,
  );
  try {
    execFileSync("pdftoppm", ["-png", "-r", "60", "-f", "1", "-l", "1", f, path.join(out, `${lang}-81-card-pdf-page`)]);
    check(true, `${lang} cards: poppler renders the first page`);
  } catch (e) {
    check(false, `${lang} cards: poppler renders the first page`, e.message.slice(0, 80));
  }
  await shot(page, `${lang}-82-cards-pdf.png`, true);
  await page.evaluate(() => Object.defineProperty(navigator, "canShare", { value: undefined, configurable: true }));
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), page.locator(".sx-shareline .btn").click()]);
  const jp = path.join(out, `${lang}-83-card-picture.jpg`);
  await dl.saveAs(jp);
  const head = fs.readFileSync(jp).subarray(0, 3);
  check(
    dl.suggestedFilename() === "card.jpg" && head[0] === 0xff && head[1] === 0xd8,
    `${lang} cards: one guest's card downloads as a JPEG picture`,
  );
  await noOverflow(page, `${lang} cards for a list`);
  await ctx.close();
  const p2 = await open(browser, "admin", lang);
  await p2.page.goto(`${BASE}/e/${E1}/card`);
  await p2.page.locator("canvas.sx-cardcv").waitFor({ timeout: 20000 });
  await p2.page.waitForTimeout(1500);
  await shot(p2.page, `${lang}-84-card-designer-phone.png`);
  await noOverflow(p2.page, `${lang} card designer (phone)`);
  await p2.page.goto(`${BASE}/e/${E1}/cards`);
  await p2.page.locator(".sx-pdfcard").waitFor({ timeout: 20000 });
  await noOverflow(p2.page, `${lang} cards for a list (phone)`);
  await p2.ctx.close();
}

(async () => {
  const browser = await playwright.webkit.launch();
  try {
    for (const walk of [halls, boardPhone, boardLaptop, photo, doorPrint, doorPhone, client, coordinator, cards])
      for (const lang of ["ar", "en"]) await walk(browser, lang);
  } catch (e) {
    check(false, "the run finished", e.message.split("\n")[0].slice(0, 200));
  } finally {
    await browser.close();
  }
  check(problems.length === 0, "no page errors", problems.slice(0, 5).join(" | "));
  proof.end();
})();
