const path = require("node:path");
const { playwright, DEVICE_OF, openContext, watchErrors, outDir, shooter, readSeed } = require("./lib/browser.cjs");
const { Client, localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { closeGuest, guestRow, openGuest } = require("./lib/guests.cjs");

const seed = readSeed();
const base = localBase(seed.base);
const out = outDir(process.argv[2]);
const shot = shooter(out);
const { check, note, end } = proofs();

const words = {
  ar: {
    confirmed: "مؤكد",
    declined: "يعتذر",
    tentative: "مبدئي",
    readOnly: "الفعالية مغلقة: القائمة للقراءة فقط.",
    teamLine: `غير الحالة: ${seed.names.coordinator} من الفريق`,
    guestSelf: "الضيف نفسه",
    mateLine: /عدل زميلك هذا الضيف قبل لحظات: «مؤكد»\. لم يحفظ اختيارك «يعتذر»/,
    mateTitle: "عدل زميلك هذا الضيف قبل لحظات",
    keepMine: "اعتمد قيمتي",
    guestLine: /أجاب الضيف نفسه عبر رابط الرد: «مؤكد»\. لم يحفظ اختيارك «يعتذر»/,
    guestTitle: "أجاب الضيف نفسه قبل لحظات",
    guestCol: "رد الضيف",
    colleague: "قيمة الزميل",
    keepGuest: "أبق رد الضيف",
    failLine: "لم يحفظ «مبدئي». اضغط لإعادة المحاولة",
    saved: /^حفظ/,
    sortLabel: "الترتيب",
    category: "الفئة",
    foot: "بيانات تجريبية: الأسماء والأرقام غير حقيقية",
    more: "أظهر 10 أسماء أخرى",
    oneName: "اسم واحد",
    dupOk: "شخص آخر، أضفه",
    dupOld: "الاسم مختلف، أضفه",
    fullName: "الاسم الكامل",
  },
  en: {
    confirmed: "Confirmed",
    declined: "Declined",
    tentative: "Tentative",
    readOnly: "This event is closed: the list is read only.",
    teamLine: `Status set by the team: ${seed.names.coordinator}`,
    guestSelf: "by the guest",
    mateLine: /A teammate changed this guest a moment ago: "Confirmed"\. Your "Declined" was not saved/,
    mateTitle: "A teammate changed this guest a moment ago",
    keepMine: "Keep my value",
    guestLine: /The guest answered through the answer link: "Confirmed"\. Your "Declined" was not saved/,
    guestTitle: "The guest answered a moment ago",
    guestCol: "Guest's answer",
    colleague: "Teammate's value",
    keepGuest: "Keep the guest's answer",
    failLine: '"Tentative" not saved. Tap to try again',
    saved: /^Saved/,
    sortLabel: "Order",
    category: "Category",
    foot: "Sample data: the names and numbers are not real",
    more: "Show 10 more names",
    oneName: "1 name",
    dupOk: "It is a different person, add",
    dupOld: "الاسم مختلف، أضفه",
    fullName: "Full name",
  },
};

function signedIn(who, ip) {
  const client = new Client(base, { ip });
  for (const { name, value } of seed.sessions[who]) client.cookies.set(name, value);
  return client;
}
const clients = { admin: signedIn("admin", "127.0.0.9"), manager: signedIn("manager", seed.managerIp) };
const as = (who, method, route, body) => clients[who].call(method, `/api${route}`, body);
const answer = (ip, token, body) => new Client(base, { ip }).call("POST", `/api/answer/${token}`, body);
const guestNow = async (eventId, id) => (await as("admin", "GET", `/events/${eventId}/guests`)).data.guests.find((g) => g.id === id);

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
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
const GUESTS_READ = /\/api\/events\/[^/]+\/guests(\?.*)?$/;
const holdReads = (page) => page.route(GUESTS_READ, (route) => route.abort());
const releaseReads = (page) => page.unroute(GUESTS_READ);
async function besideButtons(card, line) {
  const grid = await card.locator(".statusgrid").boundingBox();
  const box = await line.boundingBox();
  return Boolean(grid && box && box.y >= grid.y + grid.height - 2 && box.y - (grid.y + grid.height) < 40);
}

const WIDTHS_FROM_SMALL_PHONE_TO_LAPTOP = [390, 430, 440, 480, 600, 700, 820, 1024, 1280];
async function widthsWhereTheTitleIsCovered(page) {
  const own = page.viewportSize();
  const covered = [];
  for (const width of WIDTHS_FROM_SMALL_PHONE_TO_LAPTOP) {
    await page.setViewportSize({ width, height: own.height });
    const free = await page.locator(".guests .pagehead").evaluate((head) => {
      const text = document.createRange();
      text.selectNodeContents(head.querySelector(".title"));
      const title = text.getBoundingClientRect();
      return [...head.querySelectorAll("button, .search")].every((other) => {
        const box = other.getBoundingClientRect();
        return title.right <= box.left + 1 || box.right <= title.left + 1 || title.bottom <= box.top + 1 || box.bottom <= title.top + 1;
      });
    });
    if (!free) covered.push(width);
  }
  await page.setViewportSize(own);
  return covered;
}

async function variant(page, engine, lang, w) {
  const key = `${engine}-${lang}`;
  const v = seed.variants[key];
  const tag = (what) => `${engine}-${lang}-${what}`;

  await visit(page, `/e/${v.event}`);
  await page.locator("li.guest").first().waitFor();
  check((await page.getByText(w.foot).count()) === 0, `${key} a real event's guest list has no sample-data line`);
  await shot(page, tag("real-list"), true);
  const covered = await widthsWhereTheTitleIsCovered(page);
  check(covered.length === 0, `${key} no button covers the list's title, from a small phone to a laptop`, covered.join(", ") || "clear");

  const names = async () => (await page.locator("li.guest .name").allTextContents()).map((s) => s.trim());
  const sort = page.getByLabel(w.sortLabel, { exact: true });
  const pill = page.locator(".sortpick").filter({ has: sort });
  await pill.scrollIntoViewIfNeeded();
  const order = await pill.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const arrow = getComputedStyle(element, "::after");
    const fromEnd = parseFloat(arrow.insetInlineEnd) + parseFloat(arrow.width) / 2;
    const x = arrow.direction === "rtl" ? box.left + fromEnd : box.right - fromEnd;
    return {
      height: box.height,
      x,
      y: box.top + box.height / 2,
      visible:
        arrow.content === '""' &&
        arrow.visibility === "visible" &&
        arrow.display !== "none" &&
        parseFloat(arrow.opacity) > 0 &&
        parseFloat(arrow.width) > 0 &&
        parseFloat(arrow.borderRightWidth) > 0 &&
        parseFloat(arrow.borderBottomWidth) > 0,
    };
  });
  await pill.screenshot({ path: path.join(out, `${tag("order-picker")}.png`) });
  let activated = false;
  if (order.visible && Number.isFinite(order.x)) {
    if (engine === "webkit") await page.touchscreen.tap(order.x, order.y);
    else await page.mouse.click(order.x, order.y);
    activated = await sort.evaluate(
      (element) => element === document.activeElement || (CSS.supports("selector(:open)") && element.matches(":open")),
    );
    if (activated) await pill.screenshot({ path: path.join(out, `${tag("order-picker-active")}.png`) });
    await page.keyboard.press("Escape");
  }
  check(
    order.visible && activated && (engine !== "webkit" || order.height >= 44),
    `${key} the order picker shows an arrow and activates from its arrow area, with a 44 px target on the phone`,
    `${order.height}px high, arrow ${order.visible ? "visible" : "missing"}, select ${activated ? "activated" : "inactive"}`,
  );
  const all = Object.values(v.guests).map((g) => g.name);
  check(
    (await sort.inputValue()) === "importance" && (await names())[0] === v.guests.cat.name,
    `${key} importance first stays the default order`,
    (await names())[0],
  );
  await sort.selectOption("name");
  const byName = [...all].sort(new Intl.Collator("ar").compare);
  check(
    JSON.stringify(await names()) === JSON.stringify(byName),
    `${key} by name puts the list in Arabic order`,
    (await names()).join(" | "),
  );
  await shot(page, tag("by-name"));
  await sort.selectOption("recent");
  const list = (await as("admin", "GET", `/events/${v.event}/guests`)).data.guests;
  const newest = [...list].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  check(
    (await names())[0] === newest.name,
    `${key} recently changed first puts the last change on top`,
    `${(await names())[0]} / ${newest.name}`,
  );
  await sort.selectOption("importance");

  const p = v.phone;
  const typed = `+966 ${p.slice(1, 3)} ${p.slice(3, 6)} ${p.slice(6)}`;
  await page.locator("input[type=search]").fill(typed);
  await page.waitForTimeout(300);
  const found = await names();
  check(
    found.length === 1 && found[0] === v.guests.phone.name && (await page.locator(".sync").innerText()).includes(w.oneName),
    `${key} "${typed}" finds the guest whose phone is kept as local digits`,
    found.join(" | "),
  );
  await shot(page, tag("formatted-phone-search"));
  await page.locator("input[type=search]").fill("");
  await page.waitForTimeout(200);

  let card = await openGuest(page, v.guests.team.name);
  const teamLine = card.locator(".msgpanel .savestate").filter({ hasText: w.teamLine });
  const said = await shows(teamLine, 6000);
  const panel = await card.locator(".msgpanel").innerText();
  check(
    said && !panel.includes("caller") && !panel.includes(w.guestSelf),
    `${key} the line names the team and the member, not the guest, no raw key`,
    panel
      .split("\n")
      .filter((l) => l.includes(lang === "ar" ? "الحالة" : "Status"))
      .join(" / "),
  );
  await card.scrollIntoViewIfNeeded();
  await shot(page, tag("team-line"));
  await closeGuest(page);

  card = await openGuest(page, v.guests.cat.name);
  const catGroup = card.getByRole("group", { name: w.category, exact: true });
  await catGroup.getByRole("button", { name: v.types.sponsors[lang], exact: true }).click();
  const savedCat = await shows(card.locator(".savestate").filter({ hasText: w.saved }), 6000);
  const afterCat = await guestNow(v.event, v.guests.cat.id);
  check(
    savedCat &&
      afterCat.typeId === v.types.sponsors.id &&
      afterCat.version === 2 &&
      (await guestRow(page, v.guests.cat.name).locator(".typetag").innerText()).includes(v.types.sponsors[lang]),
    `${key} the category moves on the row, saved on the version shown`,
    `${afterCat.typeId === v.types.sponsors.id ? "sponsors" : afterCat.typeId} v${afterCat.version}`,
  );
  await catGroup.scrollIntoViewIfNeeded();
  await shot(page, tag("category-changed"));
  await closeGuest(page);

  card = await openGuest(page, v.guests.race.name);
  await holdReads(page);
  const raceBefore = await guestNow(v.event, v.guests.race.id);
  const mate = await as("manager", "PATCH", `/guests/${v.guests.race.id}`, {
    version: raceBefore.version,
    changes: { status: "confirmed" },
  });
  await card.locator(".statusgrid").getByRole("button", { name: w.declined, exact: true }).click();
  const mateInline = card.locator(".statusgrid + .statusnote .savestate");
  const mateShown = await shows(mateInline.filter({ hasText: w.mateLine }), 8000);
  check(
    mate.status === 200 && mateShown && (await besideButtons(card, mateInline)),
    `${key} beside the status buttons, the teammate's value and the one not saved`,
    mateShown ? await mateInline.innerText() : "no line",
  );
  await mateInline.scrollIntoViewIfNeeded();
  await shot(page, tag("inline-both-values"));
  await releaseReads(page);
  await mateInline.click();
  const mateSheet = page.getByRole("dialog", { name: w.mateTitle });
  await mateSheet.waitFor();
  const mateTable = await mateSheet.locator("table").innerText();
  check(
    mateTable.includes(w.confirmed) && mateTable.includes(w.declined),
    `${key} the conflict sheet shows both values`,
    mateTable.replace(/\s+/g, " "),
  );
  await shot(page, tag("teammate-conflict-sheet"));
  await mateSheet.getByRole("button", { name: w.keepMine, exact: true }).click();
  await shows(card.locator(".savestate").filter({ hasText: w.saved }), 6000);
  const raceAfter = await guestNow(v.event, v.guests.race.id);
  check(raceAfter.status === "declined", `${key} keeping one's own value saves it; nothing was dropped silently`, raceAfter.status);
  await closeGuest(page);

  card = await openGuest(page, v.guests.link.name);
  await holdReads(page);
  const morning = v.sessions["الحفل الصباحي"];
  const ans = await answer("127.0.0.77", v.token, { answer: "attend", seats: 2, sessionId: morning });
  await card.locator(".statusgrid").getByRole("button", { name: w.declined, exact: true }).click();
  const guestInline = card.locator(".statusgrid + .statusnote .savestate");
  const guestShown = await shows(guestInline.filter({ hasText: w.guestLine }), 8000);
  check(
    ans.status === 200 && guestShown && (await besideButtons(card, guestInline)),
    `${key} beside the status buttons, the guest's own answer named as the guest's`,
    guestShown ? await guestInline.innerText() : `answer ${ans.status}, no line`,
  );
  await guestInline.scrollIntoViewIfNeeded();
  await shot(page, tag("inline-guest-answer"));
  await releaseReads(page);
  await guestInline.click();
  const guestSheet = page.getByRole("dialog", { name: w.guestTitle });
  await guestSheet.waitFor();
  const head = await guestSheet.locator("thead").innerText();
  const body = await guestSheet.locator("tbody").innerText();
  const primary = (await guestSheet.locator(".btn.primary").innerText()).trim();
  check(
    head.includes(w.guestCol) && !head.includes(w.colleague),
    `${key} the sheet calls it the guest's answer, not a colleague's value`,
    head.replace(/\s+/g, " "),
  );
  check(
    body.includes(w.confirmed) && body.includes("2") && body.includes("الحفل الصباحي"),
    `${key} the sheet shows the guest's status, seats and session`,
    body.replace(/\s+/g, " "),
  );
  check(primary === w.keepGuest, `${key} the first choice keeps the guest's answer`, primary);
  await shot(page, tag("guest-answer-sheet"));
  await guestSheet.locator(".btn.primary").click();
  await guestSheet.waitFor({ state: "detached" });
  const linkAfter = await guestNow(v.event, v.guests.link.id);
  check(
    linkAfter.status === "confirmed" && linkAfter.seats === 2 && linkAfter.sessionId === morning && linkAfter.answerVia === "link",
    `${key} keeping it leaves the guest's answer as the guest gave it`,
    `${linkAfter.status}, ${linkAfter.seats} seats, ${linkAfter.answerVia}`,
  );
  await closeGuest(page);

  card = await openGuest(page, v.guests.noted.name);
  await holdReads(page);
  const ans2 = await answer("127.0.0.78", v.notedToken, { answer: "attend", seats: 2, sessionId: morning });
  const afterAnswer = await guestNow(v.event, v.guests.noted.id);
  const mateNote = await as("manager", "PATCH", `/guests/${v.guests.noted.id}`, {
    version: afterAnswer.version,
    changes: { notes: "ملاحظة الزميل بعد الرد" },
  });
  await card.locator(".statusgrid").getByRole("button", { name: w.declined, exact: true }).click();
  const notedInline = card.locator(".statusgrid + .statusnote .savestate");
  const notedShown = await shows(notedInline.filter({ hasText: w.guestLine }), 8000);
  check(
    ans2.status === 200 && mateNote.status === 200 && notedShown && (await besideButtons(card, notedInline)),
    `${key} after a teammate's note, the line still names the guest's own answer`,
    notedShown ? await notedInline.innerText() : `answer ${ans2.status}, note ${mateNote.status}, no line`,
  );
  await notedInline.scrollIntoViewIfNeeded();
  await shot(page, tag("after-note-inline"));
  await releaseReads(page);
  await notedInline.click();
  const notedSheet = page.getByRole("dialog", { name: w.guestTitle });
  const notedOpen = await shows(notedSheet, 5000);
  const notedHead = notedOpen ? await notedSheet.locator("thead").innerText() : "";
  const notedBody = notedOpen ? await notedSheet.locator("tbody").innerText() : "";
  const notedPrimary = notedOpen ? (await notedSheet.locator(".btn.primary").innerText()).trim() : "";
  check(
    notedOpen &&
      notedHead.includes(w.guestCol) &&
      !notedHead.includes(w.colleague) &&
      notedBody.includes(w.confirmed) &&
      notedBody.includes("2") &&
      notedBody.includes("الحفل الصباحي") &&
      notedPrimary === w.keepGuest,
    `${key} the sheet is the guest's, with seats and session, and keeps the answer first`,
    `${notedHead.replace(/\s+/g, " ")} | ${notedBody.replace(/\s+/g, " ")} | ${notedPrimary}`,
  );
  await shot(page, tag("after-note-sheet"));
  if (notedOpen) {
    await notedSheet.locator(".btn.primary").click();
    await notedSheet.waitFor({ state: "detached" });
  } else {
    await page.keyboard.press("Escape");
  }
  const notedAfter = await guestNow(v.event, v.guests.noted.id);
  check(
    notedAfter.status === "confirmed" &&
      notedAfter.seats === 2 &&
      notedAfter.sessionId === morning &&
      notedAfter.answerVia === "link" &&
      notedAfter.notes === "ملاحظة الزميل بعد الرد",
    `${key} keeping it leaves the guest's answer and the teammate's note`,
    `${notedAfter.status}, ${notedAfter.seats} seats, ${notedAfter.answerVia}`,
  );
  await closeGuest(page);

  card = await openGuest(page, v.guests.fail.name);
  await page.context().setOffline(true);
  await card.locator(".statusgrid").getByRole("button", { name: w.tentative, exact: true }).click();
  const failInline = card.locator(".statusgrid + .statusnote .savestate");
  const failShown = await shows(failInline.filter({ hasText: w.failLine }), 10_000);
  check(
    failShown && (await besideButtons(card, failInline)),
    `${key} a status that did not save says so beside the status buttons`,
    failShown ? await failInline.innerText() : "no line",
  );
  await failInline.evaluate((line) => line.scrollIntoView({ block: "center" }));
  await shot(page, tag("offline-status"));
  await page.context().setOffline(false);
  const laterNote = "ملاحظة بعد انقطاع";
  await card.locator("textarea").fill(laterNote);
  await card.locator("textarea").blur();
  let noteSaved = false;
  for (let i = 0; i < 20 && !noteSaved; i++) {
    await page.waitForTimeout(250);
    noteSaved = (await guestNow(v.event, v.guests.fail.id)).notes === laterNote;
  }
  await page.waitForTimeout(500);
  check(noteSaved && (await failInline.isVisible()), `${key} a note that saves keeps the unsaved status waiting beside its buttons`);
  await failInline.click();
  const retried = await shows(card.locator(".savestate").filter({ hasText: w.saved }), 8000);
  const failAfter = await guestNow(v.event, v.guests.fail.id);
  check(retried && failAfter.status === "tentative", `${key} the retry beside the buttons saves it`, failAfter.status);
  await closeGuest(page);

  await visit(page, `/e/${v.event}/invitations`);
  await page.waitForTimeout(500);
  check((await page.getByText(w.foot).count()) === 0, `${key} a real event's invitations page has no sample-data line`);
  await visit(page, "/people");
  await page.waitForTimeout(800);
  check((await page.getByText(w.foot).count()) === 0, `${key} the people directory of real and sample events has no sample-data line`);
  await visit(page, `/e/${seed.sample}`);
  await page.locator("li.guest").first().waitFor();
  const sampleFoot = await shows(page.getByText(w.foot));
  check(sampleFoot, `${key} the sample event's guest list still says its data is invented`);
  await shot(page, tag("sample-list"), true);

  await visit(page, `/e/${v.event}/add`);
  await page.getByLabel(w.fullName, { exact: true }).fill(v.guests.cat.name);
  const dup = await shows(page.getByRole("button", { name: w.dupOk, exact: true }), 5000);
  check(dup && (await page.getByText(w.dupOld).count()) === 0, `${key} the override reads "${w.dupOk}" beside the same name`);
  await shot(page, tag("duplicate-override"));

  await visit(page, `/e/${seed.long}`);
  await page.locator("li.guest").first().waitFor();
  const more = page.getByRole("button", { name: w.more, exact: true });
  const moreShown = await shows(more, 6000);
  check(moreShown && (await page.locator("li.guest").count()) === 150, `${key} the button after 150 rows says "${w.more}"`);
  if (moreShown) {
    await more.scrollIntoViewIfNeeded();
    await shot(page, tag("more-button"));
    await more.click();
    check((await page.locator("li.guest").count()) === 160 && (await more.count()) === 0, `${key} it shows the other 10 and goes`);
  }

  await visit(page, `/e/${v.notesEvent}`);
  card = await openGuest(page, v.noteGuest.name);
  const editable = await card.locator("textarea").inputValue();
  const closeAt = Date.now();
  const closed = await as("manager", "POST", `/events/${v.notesEvent}/status`, { action: "close" });
  const turned = await shows(page.getByText(w.readOnly, { exact: true }), 20_000);
  const closeMs = Date.now() - closeAt;
  check(closed.status === 200 && turned && closeMs < 6000, `${key} a teammate's close reaches the open list within 6 s`, seconds(closeMs));
  const readNote = await card
    .locator(".readnote")
    .innerText()
    .catch(() => "");
  check(
    editable === v.noteGuest.notes && readNote === v.noteGuest.notes && (await card.locator("textarea").count()) === 0,
    `${key} the closed event shows the saved note, read only`,
    readNote || "no note shown",
  );
  await card.scrollIntoViewIfNeeded();
  await shot(page, tag("closed-note"));
  const coveredWhenClosed = await widthsWhereTheTitleIsCovered(page);
  check(coveredWhenClosed.length === 0, `${key} nothing covers a closed list's title either`, coveredWhenClosed.join(", ") || "clear");
  const openAt = Date.now();
  const reopened = await as("admin", "POST", `/events/${v.notesEvent}/status`, { action: "reopen" });
  const back = await shows(card.locator("textarea"), 20_000);
  const openMs = Date.now() - openAt;
  check(
    reopened.status === 200 && back && openMs < 6000 && (await card.locator("textarea").inputValue()) === v.noteGuest.notes,
    `${key} a reopen reaches the open list within 6 s and the note is editable again`,
    seconds(openMs),
  );
  await shot(page, tag("reopened"));
  return { key, closeMs, openMs };
}

(async () => {
  const timings = [];
  const problems = [];
  for (const engine of ["chromium", "webkit"]) {
    const browser = await playwright[engine].launch();
    try {
      for (const [lang, w] of Object.entries(words)) {
        if (process.env.ONLY && !process.env.ONLY.split(",").some((only) => `${engine}-${lang}`.includes(only))) continue;
        const ctx = await openContext(browser, { device: DEVICE_OF[engine], lang, base, cookies: seed.sessions.admin, pinLanguage: true });
        try {
          const page = await ctx.newPage();
          page.setDefaultTimeout(10_000);
          watchErrors(page, problems, `${engine}-${lang}`);
          timings.push(await variant(page, engine, lang, w));
        } catch (e) {
          check(false, `${engine}-${lang} stopped`, e.message.split("\n")[0]);
        } finally {
          await ctx.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  note(
    `time for a teammate's close and reopen to reach the open list: ${timings.map((x) => `${x.key} ${seconds(x.closeMs)}, ${seconds(x.openMs)}`).join("; ")}`,
  );
  for (const p of problems) note(`browser problem, not counted: ${p}`);
  end();
})();
