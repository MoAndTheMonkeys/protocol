const { playwright, DEVICE_OF, cutByNavigation, openContext, outDir, readSeed, shooter } = require("./lib/browser.cjs");
const { Client, localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { closeGuest, guestCard, menuNames, openGuest } = require("./lib/guests.cjs");

const seed = readSeed();
const base = localBase(seed.base);
const snap = shooter(outDir(process.argv[2]));
const { check, end } = proofs();

const words = {
  ar: {
    confirmed: "مؤكد",
    notes: "ملاحظات",
    saveFailed: "لم يحفظ. اضغط لإعادة المحاولة",
    saved: /^حفظ/,
    saveClosed: /لم يحفظ لأن الفعالية مغلقة/,
    readOnly: "الفعالية مغلقة: القائمة للقراءة فقط.",
    closeEvent: "إغلاق الفعالية",
    fullName: "الاسم الكامل",
    addGuest: "إضافة الضيف",
    navGuests: "قائمة الضيوف",
    ask: "ابحث واقترح",
    aiRead: "اقرأ الجدول بالذكاء الاصطناعي",
    sessions: "الجلسات",
    edit: "تعديل",
    sessionName: "اسم الجلسة",
    save: "حفظ",
    sessionsClosed: "الفعالية مغلقة، فجلساتها للقراءة فقط.",
    addClosed: "الفعالية مغلقة، فلا يضاف إليها ضيف.",
    belowNotSaved: "ما أدناه لم يحفظ.",
    importCommit: /^استيراد /,
    importClosed: "الفعالية مغلقة، فلا يُستورد إليها شيء.",
    importNothing: "لا ضيوف للاستيراد",
    source: "فعالية سابقة للنسخ",
    copyConfirmed: "المؤكدون",
    copyDo: /^انسخ /,
    copyClosed: /مغلقة، فلا ينسخ إليها أحد\./,
    copyUndoClosed: "الفعالية مغلقة، فلا تراجع عن النسخ.",
    undo: "تراجع",
    addPerson: "أضف إلى فعالية",
    addToClosed: /مغلقة، فلم يضف إليها\./,
    cardSave: "احفظ التصميم",
    cardSaved: "حفظ التصميم",
    cardClosed: "الفعالية مغلقة، فتصميم بطاقتها للقراءة فقط.",
    cardRoleReadOnly: "تقرأ التصميم فقط. يعدله المسؤول ومدير الفعاليات.",
    sndCommit: /^احفظ: /,
    sndUndo: "تراجع عن هذا الاستيراد",
    sndClosed: "الفعالية مغلقة: الردود للقراءة فقط.",
    sndUndoFailed: "تعذر التراجع. حاول مرة أخرى.",
    generic: /حدث خطأ\. حاول مرة أخرى\.|تعذر تحميل/,
    unavailable: "هذه الصفحة غير متاحة لحسابك.",
    noteUnsaved: "الملاحظة غير محفوظة.",
    whenLater: "في وقت أحدده",
    hallClosed: "الفعالية مغلقة.",
    boardClosed: "الفعالية مغلقة: اللوحة للقراءة فقط.",
  },
  en: {
    confirmed: "Confirmed",
    notes: "Notes",
    saveFailed: "Not saved. Tap to try again",
    saved: /^Saved/,
    saveClosed: /Not saved because the event is closed/,
    readOnly: "This event is closed: the list is read only.",
    closeEvent: "Close the event",
    fullName: "Full name",
    addGuest: "Add the guest",
    navGuests: "Guest list",
    ask: "Search and suggest",
    aiRead: "Read the sheet with AI",
    sessions: "Sessions",
    edit: "Edit",
    sessionName: "Session name",
    save: "Save",
    sessionsClosed: "The event is closed, so its sessions are read only.",
    addClosed: "The event is closed, so no guest can be added to it.",
    belowNotSaved: "What is below was not saved.",
    importCommit: /^Import \d/,
    importClosed: "The event is closed, so nothing is imported into it.",
    importNothing: "No guests to import",
    source: "Past event to copy",
    copyConfirmed: "Those who confirmed",
    copyDo: /^Copy \d/,
    copyClosed: /is closed, so no one is copied into it\./,
    copyUndoClosed: "The event is closed, so the copy cannot be undone.",
    undo: "Undo",
    addPerson: "Add to an event",
    addToClosed: /is closed, so they were not added to it\./,
    cardSave: "Save the design",
    cardSaved: "Design saved",
    cardClosed: "The event is closed, so its card design is read only.",
    cardRoleReadOnly: "You can read the design. Admins and event managers change it.",
    sndCommit: /^Save: /,
    sndUndo: "Undo this import",
    sndClosed: "The event is closed: answers are read only.",
    sndUndoFailed: "Could not undo. Try again.",
    generic: /Something went wrong\. Please try again\.|Could not load/,
    unavailable: "This page is not available to your account.",
    noteUnsaved: "Note not saved.",
    whenLater: "At a time I choose",
    hallClosed: "The event is closed.",
    boardClosed: "The event is closed: the board is read only.",
  },
};

const sessionClient = (cookies, ip) => {
  const client = new Client(base, { ip });
  client.cookies = new Map(cookies.map((c) => [c.name, c.value]));
  return client;
};
const teammate = sessionClient(seed.sessions.teammate, seed.teammateIp);
const admin = sessionClient(seed.sessions.admin, null);
async function mate(method, route, body, want) {
  const r = await teammate.call(method, `/api${route}`, body);
  if (r.status !== want) throw new Error(`teammate ${method} ${route}: ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
  return r.data;
}
let made = 0;
async function freshEvent(guests = []) {
  made++;
  const nameAr = `اختبار ${made}`;
  const nameEn = `TEST late ${made}`;
  const { id } = await mate("POST", "/events", { nameAr, nameEn, startsOn: seed.today }, 201);
  const ids = {};
  for (const g of guests) ids[g.name] = (await mate("POST", `/events/${id}/guests`, g, 201)).guest.id;
  return { id, nameAr, nameEn, ids };
}
const closeEvent = (id) => mate("POST", `/events/${id}/status`, { action: "close" }, 200);
const reopenEvent = (id) => admin.ok("POST", `/api/events/${id}/status`, { action: "reopen" });

const button = (scope, name) => scope.getByRole("button", { name, exact: typeof name === "string" });
const shot = (page, label) => snap(page, label, true);
const visit = async (page, route) => {
  await page.goto(base + route, { waitUntil: "networkidle" });
  await page.locator(".page").first().waitFor();
};
const refocus = async (page) => {
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(400);
};
const waiting = (promise) => {
  promise.catch(() => {});
  return promise;
};
const answerOf = (page, pathname, method) =>
  waiting(page.waitForResponse((r) => new URL(r.url()).pathname === pathname && r.request().method() === method));
async function closedOnTheWay(page, eventId, path, method, act) {
  const matches = (url) => (typeof path === "string" ? url.pathname === path : path.test(url.pathname));
  let closing;
  const closeFirst = async (route) => {
    if (route.request().method() !== method) return route.fallback();
    await (closing ??= closeEvent(eventId));
    await route.continue();
  };
  await page.route(matches, closeFirst);
  const answer = waiting(page.waitForResponse((r) => matches(new URL(r.url())) && r.request().method() === method));
  await act();
  return (await answer).status();
}
const settle = async (page) => {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
};
const canSee = (locator, timeout = 3000) =>
  locator
    .first()
    .waitFor({ timeout })
    .then(
      () => true,
      () => false,
    );
const shows = (scope, text) => canSee(scope.getByText(text).filter({ visible: true }));
const absent = async (scope, text) => (await scope.getByText(text).filter({ visible: true }).count()) === 0;
const undoAnswer = (page, pattern) => waiting(page.waitForResponse((r) => pattern.test(new URL(r.url()).pathname)));
const pickCsv = (page, name, text) =>
  page
    .locator("main input[type=file]")
    .first()
    .setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
const EVENT_READ_OUTAGE_MS = 20_000;
const untilEnabled = async (page, locator) => {
  await locator.waitFor();
  for (let i = 0; i < 40 && !(await locator.isEnabled()); i++) await page.waitForTimeout(250);
  if (!(await locator.isEnabled())) throw new Error("control stayed disabled");
};
const pickSource = async (page, dialog, w) => {
  await dialog.locator(".srcevent").filter({ hasText: w.source }).click();
  await untilEnabled(page, button(dialog, w.copyDo));
  await settle(page);
};

async function guestListStatus(page, w, label) {
  const ev = await freshEvent([{ name: "TEST-ROW-1" }]);
  await visit(page, `/e/${ev.id}`);
  await button(page, /TEST-ROW-1/)
    .first()
    .click();
  const status = await closedOnTheWay(page, ev.id, `/api/guests/${ev.ids["TEST-ROW-1"]}`, "PATCH", () =>
    button(page.locator(".statusgrid"), w.confirmed).click(),
  );
  await settle(page);
  const row = guestCard(page);
  check(status === 409, `${label} status change after a teammate closed the event gets 409`);
  check(
    (await shows(row, w.saveClosed)) && (await row.locator(".savestate").innerText()).includes(w.confirmed),
    `${label} guest row says the status was not saved because the event is closed, and which`,
  );
  check(await absent(row, w.saveFailed), `${label} guest row offers no retry that cannot succeed`);
  check(await shows(page, w.readOnly), `${label} guest list turns read only without leaving the tab`);
  await closeGuest(page);
  check(
    !(await menuNames(page)).includes(w.closeEvent) && (await page.locator(`a[href="/e/${ev.id}/add"]`).count()) === 0,
    `${label} guest list stops offering close and add guest`,
  );
  await openGuest(page, "TEST-ROW-1");
  await refocus(page);
  check(await shows(row, w.saveClosed), `${label} the unsaved status line stays after coming back to the tab`);
  await shot(page, `${label}-guest-status`);
}

async function guestListNote(page, w, label) {
  const ev = await freshEvent([{ name: "TEST-ROW-2" }]);
  await visit(page, `/e/${ev.id}`);
  await button(page, /TEST-ROW-2/)
    .first()
    .click();
  const note = guestCard(page).locator("textarea");
  await note.fill("TEST-NOTE-OPEN");
  const first = answerOf(page, `/api/guests/${ev.ids["TEST-ROW-2"]}`, "PATCH");
  await note.blur();
  check((await first).status() === 200, `${label} open event: a note saves`);
  await settle(page);
  check(await shows(guestCard(page).locator(".savestate"), w.saved), `${label} open event: the row says saved`);
  await note.fill("TEST-NOTE-LATE");
  const status = await closedOnTheWay(page, ev.id, `/api/guests/${ev.ids["TEST-ROW-2"]}`, "PATCH", () => note.blur());
  await settle(page);
  const row = guestCard(page);
  check(status === 409, `${label} note after a teammate closed the event gets 409`);
  check(
    (await shows(row, w.saveClosed)) && (await shows(row, "TEST-NOTE-LATE")),
    `${label} the typed note stays on screen, marked not saved`,
  );
  await refocus(page);
  check(
    (await shows(row, "TEST-NOTE-LATE")) && (await shows(row, w.saveClosed)),
    `${label} the typed note is still marked after coming back to the tab`,
  );
  await shot(page, `${label}-guest-note`);
}

const cardFonts = (page) => page.locator(".sx-groups button").nth(1).click();

async function passiveNote(page, w, label) {
  const ev = await freshEvent([{ name: "TEST-ROW-PASSIVE" }]);
  const add = await page.context().newPage();
  const card = await page.context().newPage();
  await visit(add, `/e/${ev.id}/add`);
  await visit(card, `/e/${ev.id}/card`);
  await cardFonts(card);
  await card.locator(".sx-fonts button").nth(1).click();
  await page.bringToFront();
  await visit(page, `/e/${ev.id}`);
  await button(page, /TEST-ROW-PASSIVE/)
    .first()
    .click();
  const row = guestCard(page);
  await row.locator("textarea").fill("TEST-NOTE-UNBLURRED");
  const writes = [];
  const count = (req) => {
    if (req.method() === "PATCH") writes.push(req.url());
  };
  page.on("request", count);
  try {
    await closeEvent(ev.id);
    const [closed, addClosed, cardClosed] = await Promise.all([
      canSee(page.getByText(w.readOnly), 17_000),
      canSee(add.getByText(w.addClosed), 17_000),
      canSee(card.getByText(w.cardClosed), 17_000),
    ]);
    check(closed && addClosed && cardClosed, `${label} idle guest list, Add and Card turn read only before any interaction`);
    if (!closed) {
      await page.waitForTimeout(14_000);
      await refocus(page);
    }
    check(
      (await shows(page, w.readOnly)) &&
        (await shows(row, w.saveClosed)) &&
        (await shows(row, "TEST-NOTE-UNBLURRED")) &&
        writes.length === 0,
      `${label} unblurred note stays marked unsaved and sends no PATCH`,
    );
    await shot(page, `${label}-idle-note`);
    await reopenEvent(ev.id);
    const reopened =
      closed &&
      (
        await Promise.all([
          canSee(row.locator("textarea"), 17_000),
          canSee(add.getByLabel(w.fullName, { exact: true }).and(add.locator("input:enabled")), 17_000),
          canSee(button(card, w.cardSave).and(card.locator("button:enabled")), 17_000),
        ])
      ).every(Boolean);
    check(
      reopened && (await row.locator("textarea").inputValue()) === "TEST-NOTE-UNBLURRED",
      `${label} idle editors reopen and the preserved note is editable`,
    );
    check(reopened && (await shows(row, w.noteUnsaved)) && writes.length === 0, `${label} reopened note stays marked unsaved until a save`);
    await shot(page, `${label}-reopened-note`);
  } finally {
    page.off("request", count);
    await Promise.all([add.close(), card.close()]);
  }
}

async function siblingEditors(page, w, label) {
  const ev = await freshEvent([{ name: "TEST-SIBLING", status: "confirmed" }]);
  const card = await page.context().newPage();
  card.setDefaultTimeout(5000);
  try {
    await visit(card, `/e/${ev.id}/card`);
    await cardFonts(card);
    await card.locator(".sx-fonts button").nth(1).click();
    await visit(page, `/e/${ev.id}/add`);
    const name = page.getByLabel(w.fullName, { exact: true });
    await name.fill("TEST-SIBLING-ADD");
    const status = await closedOnTheWay(page, ev.id, `/api/events/${ev.id}/guests`, "POST", () => button(page, w.addGuest).click());
    check(status === 409, `${label} sibling test sees real Add refusal`);
    const cardClosed =
      (await shows(card, w.cardClosed)) &&
      (await button(card, w.cardSave).count()) === 0 &&
      (await card.locator(".sx-fonts button").nth(1).isDisabled());
    check(cardClosed, `${label} sibling Card becomes read only from Add refusal`);
    await shot(card, `${label}-sibling-card`);
    await reopenEvent(ev.id);
    await refocus(page);
    await untilEnabled(page, button(page, w.addGuest));
    check(
      (await name.inputValue()) === "TEST-SIBLING-ADD" && (await absent(page, w.addClosed)),
      `${label} reopened Add keeps the draft and clears the closed error`,
    );
    check(
      cardClosed &&
        (await canSee(card.getByRole("button", { name: w.cardSave }).and(card.locator("button:enabled")))) &&
        (await absent(card, w.cardClosed)),
      `${label} sibling Card becomes editable when Add sees reopen`,
    );
    await shot(page, `${label}-reopened-add`);
  } finally {
    await card.close();
  }
}

async function siblingSeating(page, w, label) {
  const ev = await freshEvent();
  await mate("POST", `/events/${ev.id}/halls`, { name: "TEST-HALL", seats: 30 }, 201);
  const halls = await page.context().newPage();
  const board = await page.context().newPage();
  const draft = halls.locator(".sx-hallform input").first();
  const eventReads = [];
  try {
    await visit(halls, `/e/${ev.id}/halls`);
    await draft.fill("TEST-HALL-DRAFT");
    await visit(board, `/e/${ev.id}/seating`);
    for (const tab of [halls, board]) {
      await tab.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      tab.on("request", (request) => {
        if (new URL(request.url()).pathname === `/api/events/${ev.id}`) eventReads.push(request.url());
      });
    }
    await visit(page, `/e/${ev.id}/add`);
    await closeEvent(ev.id);
    await refocus(page);
    check(
      (await shows(halls, w.hallClosed)) &&
        (await shows(board, w.boardClosed)) &&
        (await draft.isDisabled()) &&
        (await draft.inputValue()) === "TEST-HALL-DRAFT",
      `${label} hidden Halls and Seating close through their own reads and Halls keeps the draft`,
    );
    await shot(halls, `${label}-sibling-halls-closed`);
    await reopenEvent(ev.id);
    await refocus(page);
    await untilEnabled(halls, draft);
    await board.getByText(w.boardClosed).waitFor({ state: "hidden" });
    check(
      (await draft.inputValue()) === "TEST-HALL-DRAFT" && eventReads.length === 0,
      `${label} sibling Halls and Seating reopen without a detail read`,
    );
  } finally {
    await Promise.all([halls.close(), board.close()]);
  }
}

async function blockEventRead(page, eventId) {
  const url = `${base}/api/events/${eventId}`;
  const start = Date.now();
  const abort = (route) => route.abort();
  await page.route(url, abort);
  return async () => {
    await page.waitForTimeout(Math.max(0, EVENT_READ_OUTAGE_MS - (Date.now() - start)));
    await page.unroute(url, abort);
  };
}

async function editorOutage(page, w, label, invitations) {
  const ev = await freshEvent([{ name: "TEST-ROW-OUTAGE" }]);
  await visit(page, `/e/${ev.id}${invitations ? "/invitations" : ""}`);
  const draft = invitations ? page.locator("input[type=datetime-local]") : guestCard(page).locator("textarea");
  const value = invitations ? "2031-01-03T10:00" : "TEST-NOTE-OUTAGE";
  await (invitations ? button(page, w.whenLater) : button(page, /TEST-ROW-OUTAGE/).first()).click();
  await draft.fill(value);
  const resume = await blockEventRead(page, ev.id);
  await refocus(page);
  await page.waitForTimeout(1800);
  check(
    (await draft.inputValue().catch(() => null)) === value && (await absent(page, w.generic)),
    `${label} ${invitations ? "Invitations" : "guest list"} keeps the draft through a failed event read and retry`,
  );
  await shot(page, `${label}-${invitations ? "invitations" : "guest-list"}-during-outage`);
  await resume();
  const recovered = answerOf(page, `/api/events/${ev.id}`, "GET");
  await refocus(page);
  check(
    (await recovered).ok() && (await draft.inputValue().catch(() => null)) === value,
    `${label} ${invitations ? "Invitations" : "guest list"} recovers with the draft in place`,
  );
}

async function sessionDraft(page, w, label) {
  const ev = await freshEvent();
  await mate("POST", `/events/${ev.id}/sessions`, { name: "TEST-SESSION" }, 201);
  await visit(page, `/e/${ev.id}`);
  await visit(page, "/settings/sessions");
  await page.locator(".lib-open").filter({ hasText: "TEST-SESSION" }).click();
  const editor = page.locator("form.rowform");
  const name = editor.getByLabel(w.sessionName);
  await name.fill("TEST-SESSION-DRAFT");
  const status = await closedOnTheWay(page, ev.id, /\/sessions\/[^/]+$/, "PATCH", () => button(editor, w.save).click());
  check(status === 409, `${label} session rename gets real 409`);
  await settle(page);
  check(
    (await shows(page, w.sessionsClosed)) &&
      (await shows(editor, w.belowNotSaved)) &&
      (await name.isDisabled()) &&
      (await name.inputValue()) === "TEST-SESSION-DRAFT" &&
      (await button(editor, w.save).isDisabled()),
    `${label} Settings keeps the unsaved rename in its read-only editor`,
  );
  await shot(page, `${label}-session-draft`);
  await reopenEvent(ev.id);
  await refocus(page);
  check(
    (await canSee(editor.locator("input:enabled").first())) && (await name.inputValue()) === "TEST-SESSION-DRAFT",
    `${label} the session draft can be edited again after reopen`,
  );
}

async function addGuest(page, w, label, submit) {
  const ev = await freshEvent();
  await visit(page, `/e/${ev.id}/add`);
  const name = page.getByLabel(w.fullName, { exact: true });
  await name.fill("TEST-ADD-LATE");
  const kind = submit ? "submit" : "refocus";
  if (submit) {
    const status = await closedOnTheWay(page, ev.id, `/api/events/${ev.id}/guests`, "POST", () => button(page, w.addGuest).click());
    check(status === 409, `${label} add guest ${kind}: the server refuses with 409`);
    await settle(page);
  } else {
    await closeEvent(ev.id);
    await refocus(page);
  }
  check(
    (await absent(page, w.unavailable)) && (await absent(page, w.generic)),
    `${label} add guest ${kind}: no unavailable page, no generic error`,
  );
  check(await shows(page, w.addClosed), `${label} add guest ${kind}: says the event is closed`);
  check(
    (await page.locator(`main a[href="/e/${ev.id}"]`).filter({ hasText: w.navGuests }).count()) === 1,
    `${label} add guest ${kind}: links to the guest list`,
  );
  check(
    (await name.inputValue().catch(() => "")) === "TEST-ADD-LATE" && (await shows(page, w.belowNotSaved)),
    `${label} add guest ${kind}: the typed guest stays, marked not saved`,
  );
  check(await button(page, w.addGuest).isDisabled(), `${label} add guest ${kind}: cannot submit again`);
  await shot(page, `${label}-add-${kind}`);
}

async function importSheet(page, w, label, submit) {
  const ev = await freshEvent();
  await visit(page, `/e/${ev.id}/import`);
  await pickCsv(page, "late.csv", "Name,Phone\nTEST-IMPORT-1,0525230001\nTEST-IMPORT-2,0525230002\n");
  const commit = button(page, w.importCommit);
  await untilEnabled(page, commit);
  const kind = submit ? "submit" : "refocus";
  if (submit) {
    const status = await closedOnTheWay(page, ev.id, `/api/events/${ev.id}/import`, "POST", () => commit.click());
    check(status === 409, `${label} import ${kind}: the server refuses with 409`);
    await settle(page);
  } else {
    await closeEvent(ev.id);
    await refocus(page);
  }
  check(
    (await absent(page, w.unavailable)) && (await absent(page, w.generic)),
    `${label} import ${kind}: no unavailable page, no generic error`,
  );
  check(await shows(page, w.importClosed), `${label} import ${kind}: says the event is closed`);
  check(
    (await shows(page, "TEST-IMPORT-1")) && (submit || (await shows(page, w.belowNotSaved))),
    `${label} import ${kind}: the read sheet stays on screen${submit ? "" : ", marked not imported"}`,
  );
  check(await commit.isDisabled(), `${label} import ${kind}: cannot import again`);
  const ai = button(page, w.aiRead);
  check(
    (await ai.isDisabled()) && (await page.locator("main select:enabled").count()) === 0,
    `${label} import ${kind}: AI and mapping controls are disabled`,
  );
  await shot(page, `${label}-import-${kind}`);
}

async function importNaming(page, w, label) {
  const ev = await freshEvent();
  await visit(page, `/e/${ev.id}/import`);
  await pickCsv(page, "late.csv", "Name,Test column\nTEST-IMPORT-NAME,Example\n");
  await page.getByLabel("Test column", { exact: true }).selectOption("name:new");
  const dialog = page.getByRole("dialog");
  const name = dialog.locator("input");
  await name.fill("TEST-DETAIL-DRAFT");
  await closeEvent(ev.id);
  await refocus(page);
  check(
    (await shows(dialog, w.belowNotSaved)) &&
      (await name.inputValue()) === "TEST-DETAIL-DRAFT" &&
      (await name.isDisabled()) &&
      (await dialog.locator("button[type=submit]").isDisabled()),
    `${label} Import holds the named detail draft read only after close`,
  );
  await shot(page, `${label}-import-name`);
}

async function assistant(page, w, label) {
  const ev = await freshEvent();
  await visit(page, `/e/${ev.id}/assistant`);
  const prompt = page.locator("main textarea");
  await prompt.fill("TEST-ASSISTANT-PROMPT");
  await closeEvent(ev.id);
  await refocus(page);
  check(
    (await absent(page, w.unavailable)) &&
      (await shows(page, w.addClosed)) &&
      (await page.locator(`main a[href="/e/${ev.id}"]`).filter({ hasText: w.navGuests }).count()) === 1,
    `${label} assistant refocus: says the event is closed and links to the guest list`,
  );
  check(
    (await prompt.isDisabled()) && (await prompt.inputValue()) === "TEST-ASSISTANT-PROMPT" && (await shows(page, w.belowNotSaved)),
    `${label} assistant keeps the typed prompt marked unsaved`,
  );
  await shot(page, `${label}-assistant`);
}

async function assistantProposal(page, w, label) {
  const ev = await freshEvent();
  const url = "**/api/assistant/find";
  await page.route(
    url,
    (route) =>
      route.fulfill({
        json: {
          requestId: "test-closed-proposal",
          summary: "",
          costUsd: 0,
          proposals: [
            {
              honorific: "",
              name: "TEST-PROPOSAL",
              position: "",
              entity: "",
              sourceUrl: "https://example.test",
              sourceTitle: "Example",
              sourceDate: "",
            },
          ],
        },
      }),
    { times: 1 },
  );
  try {
    await visit(page, `/e/${ev.id}/assistant`);
    await page.locator("main textarea").fill("TEST-ASSISTANT-PROPOSAL");
    await button(page, w.ask).click();
    const checkbox = page.locator(".proposal input[type=checkbox]");
    await checkbox.waitFor();
    const status = await closedOnTheWay(page, ev.id, "/api/assistant/find", "POST", () => button(page, w.ask).click());
    check(status === 409, `${label} Assistant search on a stale tab gets real 409`);
    check(
      (await shows(page, w.belowNotSaved)) &&
        (await checkbox.count()) === 1 &&
        (await checkbox.isChecked()) &&
        (await checkbox.isDisabled()),
      `${label} Assistant keeps the selected proposal read only and marked unsaved after a refused search`,
    );
    await shot(page, `${label}-assistant-proposal`);
  } finally {
    await page.unroute(url);
  }
}

async function copyInto(page, w, label) {
  const ev = await freshEvent();
  const previews = [];
  const listen = (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === `/api/events/${ev.id}/copy`)
      previews.push({ at: Date.now(), body: req.postDataJSON() });
  };
  page.on("request", listen);
  try {
    await visit(page, `/e/${ev.id}/copy`);
    const dialog = page.getByRole("dialog");
    await pickSource(page, dialog, w);
    await button(dialog, w.copyConfirmed).click();
    await settle(page);
    check(
      previews.every((p) => p.body.sourceEventId !== ev.id),
      `${label} copy preview never asks with the destination as its source`,
    );
    await closeEvent(ev.id);
    const closedAt = Date.now();
    await refocus(page);
    check(
      !previews.some((p) => p.at >= closedAt),
      `${label} coming back to the tab does not ask the closed destination for a preview again`,
    );
    check(
      (await absent(page, w.unavailable)) && (await shows(dialog, w.copyClosed)),
      `${label} copy refocus: says the destination is closed, no unavailable page`,
    );
    check((await button(dialog, w.copyConfirmed).getAttribute("aria-pressed")) === "true", `${label} copy refocus: the choices made stay`);
    await shot(page, `${label}-copy-refocus`);
  } finally {
    page.off("request", listen);
  }
}

async function copySubmit(page, w, label) {
  const ev = await freshEvent();
  await visit(page, `/e/${ev.id}/copy`);
  const dialog = page.getByRole("dialog");
  const go = button(dialog, w.copyDo);
  await pickSource(page, dialog, w);
  const reads = [];
  const listen = (req) => {
    if (req.method() === "GET" && new URL(req.url()).pathname === `/api/events/${seed.source}`) reads.push(req.url());
  };
  page.on("request", listen);
  const status = await closedOnTheWay(page, ev.id, `/api/events/${ev.id}/copy`, "POST", () => go.click());
  check(status === 409, `${label} copy confirm after the destination closed gets 409`);
  await settle(page);
  check((await shows(dialog, w.copyClosed)) && (await absent(page, w.generic)), `${label} copy confirm: says the destination is closed`);
  check(reads.length === 0, `${label} copy refusal does not reread its open source event`);
  page.off("request", listen);
  check(
    (await shows(dialog, w.belowNotSaved)) &&
      (await dialog
        .getByRole("link", { name: w.navGuests })
        .getAttribute("href")
        .catch(() => "")) === `/e/${ev.id}`,
    `${label} copy marks its draft unsaved and links to the selected destination`,
  );
  check(
    (await dialog.locator(".srcevent:enabled, .seg button:enabled, .carry input:enabled").count()) === 0 && (await go.isDisabled()),
    `${label} copy locks the draft controls`,
  );
  await shot(page, `${label}-copy-submit`);
}

async function copyUndo(page, w, label) {
  const ev = await freshEvent();
  await visit(page, `/e/${ev.id}/copy`);
  const dialog = page.getByRole("dialog");
  const go = button(dialog, w.copyDo);
  await pickSource(page, dialog, w);
  const copied = answerOf(page, `/api/events/${ev.id}/copy`, "POST");
  await go.click();
  check((await copied).ok(), `${label} open event: the copy goes in`);
  const toast = page.locator(".toast");
  await toast.waitFor();
  const status = await closedOnTheWay(page, ev.id, /\/api\/imports\/[^/]+\/undo$/, "POST", () => button(toast, w.undo).click());
  check(status === 409, `${label} copy undo after the event closed gets 409`);
  await settle(page);
  check((await shows(page, w.copyUndoClosed)) && (await absent(page, w.generic)), `${label} copy undo: says the event is closed`);
  await shot(page, `${label}-copy-undo`);
}

async function addPerson(page, w, label) {
  const ev = await freshEvent();
  await visit(page, `/people/${seed.personId}`);
  await button(page, w.addPerson).click();
  const dialog = page.getByRole("dialog");
  const choice = dialog
    .locator(".srclist button")
    .filter({ has: page.getByText(label.endsWith("-ar") ? ev.nameAr : ev.nameEn, { exact: true }) });
  await choice.waitFor();
  await choice.scrollIntoViewIfNeeded();
  const status = await closedOnTheWay(page, ev.id, `/api/people/${seed.personId}/add`, "POST", () => choice.click());
  check(status === 409, `${label} adding a person to an event that just closed gets 409`);
  await settle(page);
  check((await shows(dialog, w.addToClosed)) && (await absent(page, w.generic)), `${label} People: says the event is closed`);
  await shot(page, `${label}-people-add`);
}

async function cardDesign(page, w, label) {
  const ev = await freshEvent([{ name: "TEST-CARD", status: "confirmed" }]);
  await visit(page, `/e/${ev.id}/card`);
  const fonts = page.locator(".sx-fonts button");
  await cardFonts(page);
  await fonts.first().waitFor();
  await fonts.nth(1).click();
  const saved = answerOf(page, `/api/events/${ev.id}/card`, "PUT");
  await button(page, w.cardSave).click();
  check((await saved).status() === 200 && (await shows(page.locator(".toast"), w.cardSaved)), `${label} open event: the design saves`);
  await fonts.nth(2).click();
  const status = await closedOnTheWay(page, ev.id, `/api/events/${ev.id}/card`, "PUT", () => button(page, w.cardSave).click());
  check(status === 409, `${label} card design save after a teammate closed the event gets 409`);
  await settle(page);
  check((await shows(page, w.cardClosed)) && (await absent(page, w.generic)), `${label} card design: says the event is closed`);
  check(
    (await fonts.nth(2).getAttribute("aria-pressed")) === "true" && (await shows(page, w.belowNotSaved)),
    `${label} card design: the unsaved choice stays, marked not saved`,
  );
  await shot(page, `${label}-card`);
}

const ANSWERS_UNDO = /\/answer-imports\/[^/]+\/undo$/;
async function senderUndo(page, w, label, outage = false) {
  const ev = await freshEvent([{ name: "TEST-SND", phone: "0525112233" }]);
  await visit(page, `/e/${ev.id}/answers`);
  await pickCsv(page, "answers.csv", "Mobile Number,Guest Name,Response\n0525112233,TEST-SND,Yes\n");
  const commit = button(page, w.sndCommit);
  await commit.waitFor();
  await page.waitForFunction(() => !document.querySelector("main .spinner"));
  await settle(page);
  await commit.click();
  const undo = button(page, w.sndUndo);
  await undo.waitFor();
  const resume = outage ? await blockEventRead(page, ev.id) : null;
  const status = await closedOnTheWay(page, ev.id, ANSWERS_UNDO, "POST", () => undo.click());
  check(status === 409, `${label} sender answers undo after a teammate closed the event gets 409`);
  if (resume) {
    check(
      (await shows(page, w.sndClosed)) && (await undo.count()) === 0 && (await absent(page, w.generic)),
      `${label} Sender Answers hides Undo and explains the 409 while the event read is unavailable`,
    );
    await shot(page, `${label}-sender-during-outage`);
    await resume();
    check(
      (await shows(page, w.sndClosed)) && (await absent(page, w.generic)),
      `${label} Sender Answers keeps the saved import on screen throughout the outage`,
    );
  }
  await settle(page);
  check(
    (await shows(page, w.sndClosed)) && (await absent(page, w.sndUndoFailed)),
    `${label} sender answers undo: says the event is closed`,
  );
  check((await undo.count()) === 0, `${label} sender answers: undo no longer offered`);
  await shot(page, `${label}-sender-undo`);
  await reopenEvent(ev.id);
  await refocus(page);
  check((await canSee(undo)) && (await absent(page, w.sndClosed)), `${label} sender Undo returns on reopen and clears the closed error`);
  if (await undo.count()) {
    const accepted = undoAnswer(page, ANSWERS_UNDO);
    await undo.click();
    check((await accepted).ok(), `${label} reopened sender Undo succeeds`);
  }
}

async function openAdd(page, w, label) {
  const ev = await freshEvent();
  await visit(page, `/e/${ev.id}/add`);
  await page.getByLabel(w.fullName, { exact: true }).fill("TEST-ADD-OPEN");
  const answer = answerOf(page, `/api/events/${ev.id}/guests`, "POST");
  await button(page, w.addGuest).click();
  check((await answer).status() === 201, `${label} open event: add guest saves`);
  await page.waitForURL(`${base}/e/${ev.id}`);
  check(
    (await button(page, /TEST-ADD-OPEN/).count()) === 1 && (await absent(page, w.readOnly)),
    `${label} open event: the guest is on the list, which stays editable`,
  );
}

async function cardWording(page, browser, profile, lang, w, label) {
  const ev = await freshEvent();
  const coord = await openContext(browser, { device: profile, lang, base, cookies: seed.sessions.coordinator, pinLanguage: true });
  try {
    const readOnlyPage = await coord.newPage();
    const route = `/e/${ev.id}/card`;
    await visit(readOnlyPage, route);
    check(
      (await shows(readOnlyPage, w.cardRoleReadOnly)) && (await absent(readOnlyPage, w.cardClosed)),
      `${label} open Card explains the coordinator's read-only role`,
    );
    await closeEvent(ev.id);
    await visit(page, route);
    check(
      (await shows(page, w.cardClosed)) &&
        (await absent(page, w.cardRoleReadOnly)) &&
        (await page.getByTestId("card-bg-file").isDisabled()),
      `${label} closed Card gives the admin the closure reason`,
    );
    await shot(page, `${label}-card-closed-wording`);
    await refocus(readOnlyPage);
    check(
      (await shows(readOnlyPage, w.cardClosed)) && (await absent(readOnlyPage, w.cardRoleReadOnly)),
      `${label} closed Card gives the coordinator the closure reason`,
    );
    await mate("POST", `/events/${ev.id}/status`, { action: "archive" }, 200);
    await visit(page, route);
    check(
      (await shows(page, w.cardClosed)) && (await absent(page, w.cardRoleReadOnly)),
      `${label} archived Card gives the admin the closure reason`,
    );
  } finally {
    await coord.close();
  }
}

async function importWording(page, w, label) {
  const ev = await freshEvent([{ name: "TEST-ALREADY-IMPORTED", phone: "0525112244" }]);
  await visit(page, `/e/${ev.id}/import`);
  await pickCsv(page, "duplicates.csv", "Name,Phone\nTEST-ALREADY-IMPORTED,0525112244\n");
  await page.locator(".import-preview").getByText("TEST-ALREADY-IMPORTED", { exact: true }).waitFor();
  const zero = button(page, /^(?:Import|استيراد) 0(?:\s|$)/);
  const nothing = button(page, w.importNothing);
  check(
    (await canSee(nothing)) && (await nothing.isDisabled()) && (await zero.count()) === 0,
    `${label} duplicate-only Import has a disabled action without a zero count`,
  );
  await closeEvent(ev.id);
  await refocus(page);
  check(
    (await shows(page, w.importClosed)) && (await canSee(nothing)) && (await nothing.isDisabled()) && (await zero.count()) === 0,
    `${label} closed Import keeps the empty action disabled without a zero count`,
  );
  await shot(page, `${label}-import-empty-wording`);
}

(async () => {
  for (const [engine, browserName] of [
    ["chromium-1440x900", "chromium"],
    ["webkit-iphone15", "webkit"],
  ]) {
    const profile = DEVICE_OF[browserName];
    const browser = await playwright[browserName].launch({ headless: true });
    try {
      for (const [lang, w] of Object.entries(words)) {
        const label = `${engine}-${lang}`;
        if (process.env.LATE_CLOSE_PROFILE && !label.includes(process.env.LATE_CLOSE_PROFILE)) continue;
        const ctx = await openContext(browser, { device: profile, lang, base, cookies: seed.sessions.admin, pinLanguage: true });
        try {
          const page = await ctx.newPage();
          page.setDefaultTimeout(10_000);
          const pageErrors = [];
          page.on("pageerror", (error) => cutByNavigation(error.message) || pageErrors.push(error.message));
          for (const [name, run] of [
            ["guest status", () => guestListStatus(page, w, label)],
            ["guest note", () => guestListNote(page, w, label)],
            ["idle note", () => passiveNote(page, w, label)],
            ["sibling editors", () => siblingEditors(page, w, label)],
            ["sibling seating", () => siblingSeating(page, w, label)],
            ["session draft", () => sessionDraft(page, w, label)],
            ["add refocus", () => addGuest(page, w, label, false)],
            ["add submit", () => addGuest(page, w, label, true)],
            ["import refocus", () => importSheet(page, w, label, false)],
            ["import submit", () => importSheet(page, w, label, true)],
            ["import naming", () => importNaming(page, w, label)],
            ["assistant", () => assistant(page, w, label)],
            ["assistant proposal", () => assistantProposal(page, w, label)],
            ["copy refocus", () => copyInto(page, w, label)],
            ["copy submit", () => copySubmit(page, w, label)],
            ["copy undo", () => copyUndo(page, w, label)],
            ["people add", () => addPerson(page, w, label)],
            ["card design", () => cardDesign(page, w, label)],
            ["sender undo", () => senderUndo(page, w, label)],
            ["sender outage", () => senderUndo(page, w, label, true)],
            ["guest list outage", () => editorOutage(page, w, label, false)],
            ["invitations outage", () => editorOutage(page, w, label, true)],
            ["open add", () => openAdd(page, w, label)],
            ["card wording", () => cardWording(page, browser, profile, lang, w, label)],
            ["import wording", () => importWording(page, w, label)],
          ]) {
            if (process.env.LATE_CLOSE_CASE && !process.env.LATE_CLOSE_CASE.split(",").some((part) => name.includes(part))) continue;
            try {
              await run();
            } catch (error) {
              check(false, `${label} ${name}: ${error.message.split("\n")[0]}`);
              await shot(page, `${label}-${name.replace(/ /g, "-")}-error`);
            }
          }
          check(pageErrors.length === 0, `${label} no page errors ${pageErrors.join(" | ")}`);
        } finally {
          await ctx.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  end();
})().catch((error) => {
  check(false, "late close walk stopped", error.message);
  end();
});
