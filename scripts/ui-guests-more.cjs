const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { playwright, DEVICE_OF, openContext, outDir, readSeed, shooter, watchErrors } = require("./lib/browser.cjs");
const { Client, localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { closeFilters, closeGuest, guestRow, openFilters, openGuest, pickFromMenu } = require("./lib/guests.cjs");

const seed = readSeed();
const base = localBase(seed.base);
const out = outDir(process.argv[2]);
const shot = shooter(out);
const { check, note, end } = proofs();

const C = seed.names.coordinator;
const G = { confirm: "ضيف أكده المنسق", decline: "ضيف اعتذر عنه المنسق", self: "ضيف أجاب بنفسه" };
const words = {
  ar: {
    confirmed: "مؤكد",
    declined: "يعتذر",
    seatsDown: "إنقاص مقعد",
    teamConfirmed: `أكد ${C} من الفريق حضور ${G.confirm}`,
    teamDeclined: `سجل ${C} من الفريق اعتذار ${G.decline}`,
    clientConfirmed: `أكد الفريق حضور ${G.confirm}`,
    clientDeclined: `سجل الفريق اعتذار ${G.decline}`,
    guestConfirmed: `أكد ${G.self} الحضور`,
    wrongConfirmed: `أكد ${G.confirm} الحضور`,
    wrongDeclined: `اعتذر ${G.decline}`,
    above: "المخصص 3 مقاعد فقط",
    filter: "فوق المخصص",
    aboveLine: "المؤكد أكثر من المخصص. المؤكد: 5 مقاعد، والمخصص في رابط الرد: 3 مقاعد. يبقى المؤكد كما هو حتى يغير الفريق المقاعد.",
    oneName: "اسم واحد",
    export: "تصدير Excel",
    exportWithout: "بدون أرقام الجوال والبريد",
    category: "إعلام تجريبي",
    otherCategory: "Test media",
  },
  en: {
    confirmed: "Confirmed",
    declined: "Declined",
    seatsDown: "One seat fewer",
    teamConfirmed: `${C} from the team confirmed ${G.confirm}'s attendance`,
    teamDeclined: `${C} from the team marked ${G.decline} as declined`,
    clientConfirmed: `The team confirmed ${G.confirm}'s attendance`,
    clientDeclined: `The team marked ${G.decline} as declined`,
    guestConfirmed: `${G.self} confirmed`,
    wrongConfirmed: `${G.confirm} confirmed`,
    wrongDeclined: `${G.decline} declined`,
    above: "Only 3 seats allotted",
    filter: "Above allotment",
    aboveLine:
      "Confirmed above the allotment: 5 seats confirmed, 3 seats allotted on the answer link. The confirmed seats stay until the team changes them.",
    oneName: "1 name",
    export: "Export to Excel",
    exportWithout: "Without phone numbers and email",
    category: "Test media",
    otherCategory: "إعلام تجريبي",
  },
};

const sessionClient = (cookies, ip) => {
  const client = new Client(base, { ip });
  client.cookies = new Map(cookies.map((c) => [c.name, c.value]));
  return client;
};
const adminApi = sessionClient(seed.sessions.admin, seed.ips.admin);
const guestNow = async (eventId, id) => (await adminApi.call("GET", `/api/events/${eventId}/guests`)).data.guests.find((g) => g.id === id);
async function until(test, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

const visit = async (page, route) => {
  await page.goto(base + route, { waitUntil: "networkidle" });
  await page.locator(".page").first().waitFor();
};
const shows = (locator, timeout = 4000) =>
  locator
    .first()
    .waitFor({ timeout })
    .then(
      () => true,
      () => false,
    );
const feedLines = async (page) => (await page.locator("ul.feed li > span").allTextContents()).map((s) => s.trim());

async function variant(pages, engine, lang, w) {
  const key = `${engine}-${lang}`;
  const v = seed.variants[key];
  const tag = (what) => `${engine}-${lang}-${what}`;
  const { coordinator, manager, client, admin } = pages;

  await visit(coordinator, `/e/${v.event}`);
  for (const [k, button] of [
    ["confirm", w.confirmed],
    ["decline", w.declined],
  ]) {
    const card = await openGuest(coordinator, v.guests[k].name);
    await card.locator(".statusgrid").getByRole("button", { name: button, exact: true }).click();
    const want = k === "confirm" ? "confirmed" : "declined";
    check(
      await until(async () => (await guestNow(v.event, v.guests[k].id))?.status === want),
      `${key} the coordinator's "${want}" is saved`,
    );
    await closeGuest(coordinator);
  }
  await visit(manager, `/e/${v.event}/dashboard`);
  await shows(manager.locator("ul.feed li", { hasText: G.decline }), 12_000);
  const team = await feedLines(manager);
  check(
    team.includes(w.teamConfirmed),
    `${key} the manager's dashboard names the coordinator and the team for the confirmation`,
    team.find((x) => x.includes(G.confirm)) ?? "no line",
  );
  check(
    team.includes(w.teamDeclined),
    `${key} the manager's dashboard names the coordinator and the team for the apology`,
    team.find((x) => x.includes(G.decline)) ?? "no line",
  );
  check(
    !team.includes(w.wrongConfirmed) && !team.includes(w.wrongDeclined),
    `${key} the manager's dashboard never credits the guest with the coordinator's change`,
  );
  check(
    team.includes(w.guestConfirmed),
    `${key} a guest's own answer through the link still reads as the guest's`,
    team.find((x) => x.includes(G.self)) ?? "no line",
  );
  await manager.locator("ul.feed").first().scrollIntoViewIfNeeded();
  await shot(manager, tag("manager-dashboard"));

  await visit(client, `/e/${v.event}/dashboard`);
  await shows(client.locator("ul.feed li", { hasText: G.decline }), 12_000);
  const theirs = await feedLines(client);
  check(
    theirs.includes(w.clientConfirmed) && theirs.includes(w.clientDeclined),
    `${key} the client's dashboard says the team made both changes`,
    theirs.filter((x) => x.includes(G.confirm) || x.includes(G.decline)).join(" | ") || "no line",
  );
  check(
    !theirs.some((x) => x.includes(C)) && !theirs.includes(w.wrongDeclined) && !theirs.includes(w.wrongConfirmed),
    `${key} the client's dashboard names no member and never credits the guest`,
  );
  check(theirs.includes(w.guestConfirmed), `${key} the client still reads the guest's own answer as the guest's`);
  await client.locator("ul.feed").first().scrollIntoViewIfNeeded();
  await shot(client, tag("client-dashboard"));

  await visit(admin, `/e/${v.event}`);
  const above = guestRow(admin, v.guests.above.name);
  await above.waitFor();
  const flag = above.locator("[data-above-allotment]");
  check(
    (await flag.count()) === 1 && (await flag.innerText()).trim() === w.above,
    `${key} the row says only 3 seats are allotted`,
    (await flag.innerText().catch(() => "none")).trim(),
  );
  check(
    (await guestRow(admin, v.guests.within.name).locator("[data-above-allotment]").count()) === 0,
    `${key} a guest who answered fewer seats than allotted is not flagged`,
  );
  const stored = await guestNow(v.event, v.guests.above.id);
  check(
    stored?.status === "confirmed" && stored.seats === 5 && stored.allotment === 3,
    `${key} nothing stored changed (confirmed 5, links 3)`,
    `${stored?.status} ${stored?.seats} ${stored?.allotment}`,
  );
  const chip = admin.locator(".filters button.chip", { hasText: w.filter });
  await openFilters(admin);
  check(
    (await chip.count()) === 1 && (await chip.locator("b").innerText()).trim() === "1",
    `${key} the list offers a filter for guests above the allotment, with its count`,
  );
  await shot(admin, tag("allotment-filter-sheet"));
  await closeFilters(admin);
  await above.scrollIntoViewIfNeeded();
  await shot(admin, tag("allotment-row"));
  await openFilters(admin);
  await chip.click();
  await closeFilters(admin);
  const secondRow = admin.locator("li.guest").nth(1);
  await secondRow.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  const shownNames = (await admin.locator("li.guest .name").allTextContents()).map((s) => s.trim());
  check(
    shownNames.length === 1 &&
      shownNames[0] === v.guests.above.name &&
      (await admin.locator(".sync .count").innerText()).includes(w.oneName),
    `${key} the filter shows only the guest above the allotment`,
    shownNames.join(", "),
  );
  await shot(admin, tag("allotment-filtered"), true);
  const card = await openGuest(admin, v.guests.above.name);
  const warning = card.locator(".notice.warn");
  check(
    (await warning.count()) === 1 && (await warning.innerText()).trim() === w.aboveLine,
    `${key} the open card gives both numbers and leaves the decision to the team`,
    (await warning.innerText().catch(() => "none")).trim(),
  );
  await warning.scrollIntoViewIfNeeded();
  await shot(admin, tag("allotment-card"));
  const row = guestRow(admin, v.guests.above.name);
  const down = card.locator(".stepper").getByRole("button", { name: w.seatsDown, exact: true });
  await down.click();
  await down.click();
  const cut = await until(async () => {
    const g = await guestNow(v.event, v.guests.above.id);
    return g?.seats === 3 && g.allotment === 3;
  });
  await until(async () => (await chip.locator("b").count()) === 0);
  check(
    cut && (await chip.count()) === 1 && (await chip.locator("b").count()) === 0 && !/\d/.test(await chip.innerText()),
    `${key} with the filter on, the last guest set to 3 seats leaves the chip to clear it, with no "0"`,
    (await chip.innerText().catch(() => "none")).trim(),
  );
  await shot(admin, tag("allotment-filter-empty"));
  check((await card.isVisible()) && (await row.count()) === 0, `${key} the open card stays while its guest leaves the filtered list`);
  await closeGuest(admin);
  await chip.click();
  await row.waitFor();
  check(
    (await shows(chip, 300).then((x) => !x)) &&
      (await row.locator("[data-above-allotment]").count()) === 0 &&
      (await (await openGuest(admin, v.guests.above.name)).locator(".notice.warn").count()) === 0,
    `${key} once the team sets 3 seats the flag, the card line and the filter go`,
  );
  await row.scrollIntoViewIfNeeded();
  await shot(admin, tag("allotment-team-decided"));

  await visit(admin, `/e/${v.event}`);
  const mediaRow = guestRow(admin, v.guests.media.name);
  check(
    (await mediaRow.locator(".typetag").innerText()).trim() === w.category,
    `${key} the list names the re-enabled category in the screen's language`,
  );
  await mediaRow.scrollIntoViewIfNeeded();
  await shot(admin, tag("category-language-list"));
  await pickFromMenu(admin, w.export);
  const exported = admin.waitForResponse((r) => r.url().endsWith(`/events/${v.event}/export`) && r.request().method() === "POST");
  const download = admin.waitForEvent("download");
  await admin.getByRole("dialog").getByRole("button", { name: w.exportWithout }).click();
  const rows = (await (await exported).json()).rows;
  const xlsx = path.join(out, `${tag("category-language-workbook")}.xlsx`);
  await (await download).saveAs(xlsx);
  const worksheet = execFileSync("unzip", ["-p", xlsx, "xl/worksheets/sheet1.xml"], { encoding: "utf8" });
  const cell = rows.find((r) => r.name === v.guests.media.name)?.type;
  check(
    cell === w.category && worksheet.includes(w.category) && !worksheet.includes(w.otherCategory),
    `${key} the downloaded workbook's category cell matches the list`,
    String(cell),
  );
}

(async () => {
  const problems = [];
  for (const engine of ["chromium", "webkit"]) {
    const browser = await playwright[engine].launch({ headless: true });
    try {
      for (const [lang, w] of Object.entries(words)) {
        const contexts = [];
        try {
          const pages = {};
          for (const who of ["coordinator", "manager", "client", "admin"]) {
            const ctx = await openContext(browser, {
              device: DEVICE_OF[engine],
              lang,
              base,
              cookies: seed.sessions[who],
              pinLanguage: true,
              acceptDownloads: true,
            });
            contexts.push(ctx);
            const page = await ctx.newPage();
            page.setDefaultTimeout(10_000);
            watchErrors(page, problems, `${engine}-${lang} ${who}`);
            pages[who] = page;
          }
          await variant(pages, engine, lang, w);
        } catch (e) {
          check(false, `${engine}-${lang} stopped`, e.message.split("\n")[0]);
        } finally {
          for (const ctx of contexts) await ctx.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  for (const p of problems) note(p);
  end();
})();
