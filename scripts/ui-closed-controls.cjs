const { playwright, DEVICE_OF, cutByNavigation, openContext, outDir, readSeed, shooter } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { closeGuest, menuNames, openGuest, pickFromMenu } = require("./lib/guests.cjs");

const seed = readSeed();
const base = localBase(seed.base);
const snap = shooter(outDir(process.argv[2]));
const { check, end } = proofs();

const words = {
  ar: {
    results: "النتائج",
    newSend: "إرسال جديد",
    remind: /^ذكّر من لم يجب \(/,
    resend: /^أرسل بالبريد لمن لم تصله الرسالة \(/,
    send: /^أرسل إلى /,
    categories: "فئات الضيوف",
    details: "تفاصيل الضيف",
    information: "بيانات الفعالية",
    picker: "الفعالية",
    session: "اسم الجلسة",
    answerSession: "يختار الضيف جلسته في صفحة الرد",
    reorder: "ترتيب القائمة",
    down: "أسفل",
    add: "أضف",
    settingsClosed: /الفعالية مغلقة، ف(?:إعداداتها|جلساتها) للقراءة فقط\./,
    unavailable: "هذه الصفحة غير متاحة لحسابك.",
    importTitle: "استيراد قائمة من Excel",
    navGuests: "قائمة الضيوف",
    routeClosed: {
      add: "الفعالية مغلقة، فلا يضاف إليها ضيف.",
      import: "الفعالية مغلقة، فلا يُستورد إليها شيء.",
      assistant: "الفعالية مغلقة، فلا يضاف إليها ضيف.",
      copy: /مغلقة، فلا ينسخ إليها أحد\./,
    },
    reopen: "إعادة فتح الفعالية",
    addHall: "أضف قاعة",
    hall: "اسم القاعة",
    makePdf: "جهّز ملف PDF",
    addPerson: "أضف إلى فعالية",
    answersClosed: "الفعالية مغلقة: الردود للقراءة فقط.",
    select: "تحديد للدعوة",
    selectAll: "الكل",
    closeEvent: "إغلاق الفعالية",
    openEvent: "اختبار البطاقات",
  },
  en: {
    results: "Results",
    newSend: "New send",
    remind: /^Remind those who did not answer \(/,
    resend: /^Send by email to those it did not reach \(/,
    send: /^Send to /,
    categories: "Guest categories",
    details: "Guest details",
    information: "Event information",
    picker: "Event",
    session: "Session name",
    answerSession: "Guests choose their session on the answer page",
    reorder: "Reorder the list",
    down: "Down",
    add: "Add",
    settingsClosed: /The event is closed, so its (?:settings|sessions) are read only\./,
    unavailable: "This page is not available to your account.",
    importTitle: "Import a list from Excel",
    navGuests: "Guest list",
    routeClosed: {
      add: "The event is closed, so no guest can be added to it.",
      import: "The event is closed, so nothing is imported into it.",
      assistant: "The event is closed, so no guest can be added to it.",
      copy: /is closed, so no one is copied into it\./,
    },
    reopen: "Open the event again",
    addHall: "Add a hall",
    hall: "Hall name",
    makePdf: "Prepare the PDF",
    addPerson: "Add to an event",
    answersClosed: "The event is closed: answers are read only.",
    select: "Select to invite",
    selectAll: "All",
    closeEvent: "Close the event",
    openEvent: "Cards test",
  },
};

const button = (page, name) => page.getByRole("button", { name, exact: typeof name === "string" });
const enabled = async (locator) => {
  const controls = await locator.filter({ visible: true }).all();
  return (await Promise.all(controls.map((control) => control.isEnabled()))).filter(Boolean).length;
};
const tab = (page, name) => page.getByRole("tab", { name });
const shot = (page, label) => snap(page, label, true);
const visit = async (page, route) => {
  await page.goto(base + route, { waitUntil: "networkidle" });
  await page.locator(".page").waitFor();
};
const openEventSettings = async (page, w, section, id) => {
  await visit(page, `/settings/${section}`);
  await page.getByRole("combobox", { name: w.picker, exact: true }).selectOption(id);
};

async function invitations(page, w, id, label, open) {
  await visit(page, `/e/${id}/invitations`);
  await tab(page, w.results).click();
  const reminder = button(page, w.remind);
  const resend = button(page, w.resend);
  check((await enabled(reminder)) === Number(open), `${label} Results reminder`);
  check((await enabled(resend)) === Number(open), `${label} Results email fallback`);
  if (open) {
    await reminder.click();
    check((await tab(page, w.newSend).getAttribute("aria-selected")) === "true", `${label} reminder opens New send`);
    await tab(page, w.results).click();
    await resend.click();
    check((await tab(page, w.newSend).getAttribute("aria-selected")) === "true", `${label} email fallback opens New send`);
    await page.locator(".consent input").check();
    check((await enabled(button(page, w.send))) === 1, `${label} eligible send can submit`);
  } else {
    await shot(page, `${label}-results`);
    await tab(page, w.newSend).click();
    check((await enabled(button(page, w.send))) === 0, `${label} New send cannot submit`);
  }
}

async function settings(page, w, id, label, open) {
  for (const pane of ["uses", "sessions"]) {
    await openEventSettings(page, w, pane, id);
    const switches = page.locator("main label.switch input");
    await switches.first().waitFor();
    check((await enabled(switches)) === (open ? await switches.count() : 0), `${label} Settings ${pane} switches`);
    if (pane === "sessions") {
      const nameInput = page.getByRole("textbox", { name: w.session, exact: true });
      check((await nameInput.isEnabled()) === open, `${label} Settings session name`);
      if (await nameInput.isEnabled()) await nameInput.fill("TEST-SESSION");
      check((await enabled(button(page, w.add))) === Number(open), `${label} Settings session add`);
      check((await enabled(page.locator(".lib-open"))) > 0 === open, `${label} Settings session edit`);
      const reorder = button(page, w.reorder);
      if (open) await reorder.click();
      check((await enabled(open ? button(page, w.down) : reorder)) > 0 === open, `${label} Settings session reorder`);
    }
    check((await page.getByText(w.settingsClosed).count()) === Number(!open), `${label} Settings ${pane} closed explanation`);
    if (!open) await shot(page, `${label}-${pane}`);
  }
  await openEventSettings(page, w, "information", id);
  const info = page.getByRole("form", { name: w.information });
  await info.waitFor();
  check((await enabled(info.locator("input"))) === (open ? 4 : 0), `${label} Settings event information inputs`);
  check((await page.getByText(w.settingsClosed).count()) === Number(!open), `${label} Settings event information closed explanation`);
  await visit(page, "/settings/categories");
  await page.locator(".lib-open").first().waitFor();
  check((await enabled(page.locator(".lib-open"))) > 0, `${label} organisation library still editable`);
}

async function setStatus(page, id, action) {
  const change = await page.request.post(`${base}/api/events/${id}/status`, { headers: { origin: base }, data: { action } });
  if (!change.ok()) throw new Error(`${action} fixture: ${change.status()}`);
}

async function lateClosure(page, w, id, label) {
  const usesOf = (name) => page.getByRole("region", { name, exact: true }).locator("label.switch input").first();
  for (const [section, endpoint, control] of [
    ["uses", "categories", usesOf(w.categories)],
    ["uses", "details", usesOf(w.details)],
    ["sessions", "answer-options", page.getByRole("checkbox", { name: new RegExp(w.answerSession) })],
    ["sessions", "sessions", button(page, w.add)],
  ]) {
    await openEventSettings(page, w, section, id);
    if (endpoint === "sessions") await page.getByRole("textbox", { name: w.session, exact: true }).fill("TEST-RACE");
    const url = `${base}/api/events/${id}/${endpoint}`;
    let status;
    let code;
    const closeBeforeSave = async (route) => {
      await setStatus(page, id, "close");
      const response = await route.fetch();
      status = response.status();
      code = (await response.json()).error;
      await route.fulfill({ response });
    };
    await page.route(url, closeBeforeSave, { times: 1 });
    let failure = null;
    try {
      await control.click();
      const toast = page.locator(endpoint === "sessions" ? ".notice" : ".toast").getByText(w.settingsClosed);
      await toast.waitFor({ timeout: 2000 }).catch(() => {});
      check(
        status === 409 && code === "event_closed" && (await toast.count()) === 1,
        `${label} late ${endpoint} save explains the server 409`,
      );
    } catch (error) {
      failure = error;
    }
    await page.unroute(url, closeBeforeSave);
    if (status === 409) await setStatus(page, id, "reopen");
    if (failure) throw failure;
  }
}

async function blockedWhileLoading(page, w, id, label) {
  let release;
  let started;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  const readStarted = new Promise((resolve) => {
    started = resolve;
  });
  await page.route(
    `${base}/api/events`,
    async (route) => {
      started();
      await hold;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await page.goto(`${base}/e/${id}/import`, { waitUntil: "domcontentloaded" });
    await readStarted;
    const pageHeading = page.getByRole("heading", { name: w.importTitle, exact: true });
    const exposed = await pageHeading.waitFor({ timeout: 2000 }).then(
      () => true,
      () => false,
    );
    check(!exposed, `${label} direct import does not open before event status arrives`);
  } finally {
    release();
  }
  await page.getByText(w.routeClosed.import).waitFor();
}

async function closeWhileSelecting(page, w, id, label) {
  await visit(page, `/e/${id}`);
  await pickFromMenu(page, w.select);
  await button(page.locator(".selectline"), w.selectAll).click();
  await page.locator(".selbar").waitFor();
  const lifecycle = async (name) => {
    await pickFromMenu(page, name);
    await button(page.getByRole("dialog"), name).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
  };
  await lifecycle(w.closeEvent);
  check(
    (await page.locator(".selbar,.selectline,.choosing,.gpick").count()) === 0,
    `${label} closing from the Guest list clears invitation selection controls`,
  );
  await lifecycle(w.reopen);
}

async function sweep(page, w, event, label) {
  const { id, guestName, personId } = event;
  const root = `/e/${id}`;
  await visit(page, root);
  const card = await openGuest(page, guestName);
  const readsOnly = (await card.locator(".msgpanel").isVisible()) && (await enabled(card.locator(".statusgrid button"))) === 0;
  await closeGuest(page);
  check(
    readsOnly && (await page.locator(`a[href="${root}/add"]`).count()) === 0 && (await menuNames(page)).includes(w.reopen),
    `${label} Guest list reads rows and permits reopening`,
  );

  for (const route of ["add", "import", "assistant", "copy"]) {
    await visit(page, `${root}/${route}`);
    const said = page.getByText(w.routeClosed[route]).filter({ visible: true });
    await said.first().waitFor();
    check(
      (await said.count()) === 1 && (await page.getByText(w.unavailable, { exact: true }).count()) === 0,
      `${label} /${route} direct route says the event is closed`,
    );
    const scope = route === "copy" ? page.getByRole("dialog") : page.locator("main");
    check(
      (await scope.locator(`a[href="${root}"]`).filter({ hasText: w.navGuests }).count()) === 1,
      `${label} /${route} direct route links to the guest list`,
    );
    const editor = scope
      .locator(
        {
          add: "form",
          import: "xpath=.",
          assistant: "form",
          copy: "fieldset",
        }[route],
      )
      .first();
    const controls = editor.locator(
      {
        add: "input, textarea, select, button[type=submit]",
        import: "input[type=file], .import-drop, .import-paste",
        assistant: "textarea, button",
        copy: "select, button, input",
      }[route],
    );
    check(
      (await controls.count()) > 0 &&
        (await enabled(controls)) === 0 &&
        (route !== "copy" || (await scope.locator(".sheet-foot .primary").isDisabled())),
      `${label} /${route} direct route draft controls are unusable`,
    );
  }

  await visit(page, `${root}/halls`);
  const hall = page.getByRole("textbox", { name: w.hall, exact: true });
  check((await hall.first().isDisabled()) && (await enabled(button(page, w.addHall))) === 0, `${label} Halls fields and add`);
  await visit(page, `${root}/seating`);
  check(
    (await page.locator(".sx-seat").isVisible()) && (await page.locator(".sx-pickpanel,.sx-seat.withfab").count()) === 0,
    `${label} Seating placement tools hidden`,
  );
  await visit(page, `${root}/door`);
  check(
    (await page.locator(".sx-in").count()) === 0 && (await page.locator(`main a[href="${root}/door/print"]`).isVisible()),
    `${label} Door arrival hidden, print available`,
  );
  await visit(page, `${root}/door/print`);
  check(await page.locator(`main a[href="${root}/door"]`).isVisible(), `${label} Door print view`);
  await visit(page, `${root}/card`);
  check(await page.getByTestId("card-bg-file").isDisabled(), `${label} Card design read only`);
  await visit(page, `${root}/cards`);
  check(await button(page, w.makePdf).isDisabled(), `${label} Card PDF cannot mint reply links`);
  await visit(page, `${root}/answers`);
  check(
    (await page.getByText(w.answersClosed, { exact: true }).isVisible()) && (await page.locator("main input[type=file]").count()) === 0,
    `${label} Sender answer import read only`,
  );
  await visit(page, `/people/${personId}`);
  await button(page, w.addPerson).click();
  const choices = page.getByRole("dialog").locator(".srclist button");
  await choices.first().waitFor();
  check(
    (await choices.count()) === 1 && (await choices.first().getByText(w.openEvent).isVisible()),
    `${label} People offers only the open event as a destination`,
  );
  await visit(page, "/");
  check(
    (await page.locator(`main .home-event a[href="${root}"]`).isVisible()) &&
      (await page.locator(`main a[href="${root}/add"], main a[href="${root}/import"]`).count()) === 0,
    `${label} Home links to event reading`,
  );
}

(async () => {
  for (const [engine, browserName] of [
    ["chromium-1440x900", "chromium"],
    ["webkit-iphone15", "webkit"],
  ]) {
    const browser = await playwright[browserName].launch({ headless: true });
    try {
      for (const [lang, w] of Object.entries(words)) {
        const label = `${engine}-${lang}`;
        const ctx = await openContext(browser, {
          device: DEVICE_OF[browserName],
          lang,
          base,
          cookies: seed.sessions.admin,
          pinLanguage: true,
        });
        try {
          const page = await ctx.newPage();
          const pageErrors = [];
          const conflicts = [];
          page.on("pageerror", (error) => cutByNavigation(error.message) || pageErrors.push(error.message));
          page.on("response", (res) => {
            if (res.status() === 409 && new URL(res.url()).pathname.startsWith("/api/")) conflicts.push(new URL(res.url()).pathname);
          });
          for (const status of ["closed", "archived"]) {
            const event = seed.readOnly.find((entry) => entry.status === status);
            const caseLabel = `${label}-${status}`;
            await invitations(page, w, event.id, caseLabel, false);
            await settings(page, w, event.id, caseLabel, false);
            await sweep(page, w, event, caseLabel);
          }
          await invitations(page, w, seed.cards.id, `${label}-open`, true);
          await settings(page, w, seed.cards.id, `${label}-open`, true);
          await blockedWhileLoading(page, w, seed.readOnly[0].id, label);
          await closeWhileSelecting(page, w, seed.cards.id, label);
          check(conflicts.length === 0, `${label} no 409 while using known-state screens`);
          await lateClosure(page, w, seed.cards.id, label);
          check(pageErrors.length === 0, `${label} no page errors ${pageErrors.join(" | ")}`);
        } catch (error) {
          check(false, `${label} ${error.message}`);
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
  check(false, "closed controls walk stopped", error.message);
  end();
});
