const assert = require("node:assert/strict");
const { playwright, DEVICE_OF, openContext, outDir, readSeed, shooter } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { openColumns, showAllRows } = require("./lib/importScreen.cjs");

const seed = readSeed();
const base = localBase(seed.base);
const snap = shooter(outDir(process.argv[2]));
let passed = 0;
let failed = 0;
const csv = (rows) => ({ name: "import-fixture.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
const guestSheet = (...names) => ["Full Name,Notes", ...names.map((name) => `${name},Fixture`)];
const undoLabel = { ar: "التراجع عن الاستيراد", en: "Undo the import" };
const guestListLabel = { ar: "قائمة الضيوف", en: "Guest list" };
const uploadLabel = { ar: "اختر ملفا", en: "Choose a file" };
const senderUploadLabel = { ar: "اختر ملف الردود", en: "Choose the answers sheet" };
const saveLabel = { ar: /^احفظ:/, en: /^Save:/ };
const importLabel = { ar: /^استيراد/, en: /^Import [\d]/ };
let eventNumber = 0;

async function api(page, method, url, data, status = 200) {
  const response = await page.request.fetch(base + url, { method, data, headers: { origin: base } });
  assert.equal(response.status(), status, `${method} returned the expected HTTP status`);
  return response.json();
}

async function newEvent(page) {
  const label = `Sheet fixture ${++eventNumber}`;
  const created = await api(page, "POST", "/api/events", { nameAr: label, nameEn: label, startsOn: "2027-01-14" }, 201);
  return created.id;
}

const go = (page, id, route) => page.goto(`${base}/e/${id}/${route}`);
const guests = async (page, id) => (await api(page, "GET", `/api/events/${id}/guests`)).guests;
const upload = (page, labels) => page.locator("input[type=file]").setInputFiles(csv(labels));
const commit = (page, lang) => page.locator("main").getByRole("button", { name: importLabel[lang] }).last();
const undo = (page, lang) => page.getByRole("button", { name: undoLabel[lang], exact: true });
const report = (page) => page.locator("main .notice.ok");

async function pickWithKeyboard(page, label, payload, key, shot) {
  const awaiting = page.waitForEvent("filechooser", { timeout: 8000 }).catch(() => null);
  const focused = page.getByRole("button", { name: label, exact: true }).and(page.locator(":focus"));
  const macSafari = process.platform === "darwin" && page.context().browser().browserType().name() === "webkit";
  const nextControl = macSafari ? "Alt+Tab" : "Tab";
  for (let i = 0; i < 35 && (await focused.count()) === 0; i++) await page.keyboard.press(nextControl);
  assert.equal(await focused.count(), 1, "Tab reached the visible file picker");
  await page.keyboard.press(key);
  const chooser = await awaiting;
  assert.ok(chooser, `${key} opened the native file chooser`);
  await shot();
  await chooser.setFiles(csv(payload));
}

async function runCase(label, fn) {
  try {
    const extra = await fn();
    passed++;
    console.log(`PASS ${label}${extra ? ` (${extra})` : ""}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${label}: ${String(e.message).split("\n")[0]}`);
  }
}

async function run(browser, engine, lang) {
  const ctx = await openContext(browser, { device: DEVICE_OF[engine], lang, base, cookies: seed.sessions.manager, pinLanguage: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(4500);
  const run = (what, fn) => runCase(`${engine} ${lang} ${what}`, fn);
  const shot = (what) => snap(page, `${engine}-${lang}-${what}`);
  try {
    const longEvent = await newEvent(page);
    const prefix = "longunbrokenfixture".repeat(20);
    await go(page, longEvent, "import");
    await upload(page, guestSheet(`${prefix} One`, `${prefix} Two`, "Ordinary fixture"));
    const mapping = page.locator(".import-mapping");
    const preview = page.locator("table.import-preview");
    await preview.waitFor();
    assert.equal(await preview.locator("tbody tr").count(), 2, "The preview opens on the two rows that need a look");
    await openColumns(page);
    await showAllRows(page);
    await preview.locator("tbody tr").nth(2).waitFor();
    await run("a long name without spaces does not stretch the columns", async () => {
      const longestLine = (cell) =>
        cell.evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return Math.max(...Array.from(range.getClientRects(), (r) => r.width));
        });
      const worst = await Promise.all([
        longestLine(mapping.locator(".import-header small").first()),
        longestLine(preview.locator("td.pname b").first()),
      ]);
      assert.ok(
        worst.every((width) => width < 290),
        `Mapping and name column widths stayed below 290px: ${worst.map(Math.round).join(", ")}`,
      );
      await mapping.scrollIntoViewIfNeeded();
      await shot("long-names-mapping");
      await preview.scrollIntoViewIfNeeded();
      await shot("long-names-preview");
      return `columns ${worst.map(Math.round).join("/")}px`;
    });
    await run("rows whose name is too long are marked and left out, and the rest is saved", async () => {
      await preview.scrollIntoViewIfNeeded();
      await shot("too-long-rows-preview");
      const invalid = preview.locator("tr.k-invalid");
      assert.equal(await invalid.count(), 2, "Both overlong rows were marked invalid");
      assert.equal(await invalid.getByText(/200/).count(), 2, "Both rows show the length limit");
      assert.equal(await preview.locator("tr.k-new").count(), 1);
      await commit(page, lang).click();
      await report(page).waitFor();
      const list = await guests(page, longEvent);
      assert.equal(list.length, 1);
      assert.ok(list[0].name === "Ordinary fixture", "Only the valid row was saved");
      const summary = page.locator("main .import-summary");
      assert.match(
        await summary.innerText(),
        lang === "ar" ? /صف جديد واحد|صف واحد جديد|صف جديد/ : /1 new row, no duplicate rows, 2 invalid rows/,
      );
      await shot("too-long-rows-report");
    });

    await run("the import report and its Undo survive a refresh and Back", async () => {
      const id = await newEvent(page);
      await go(page, id, "import");
      await upload(page, guestSheet("Refresh fixture", "Back fixture"));
      await commit(page, lang).click();
      await undo(page, lang).waitFor();
      await page.reload();
      await undo(page, lang).waitFor();
      await shot("report-after-refresh");
      await page.locator("main").getByRole("link", { name: guestListLabel[lang], exact: true }).click();
      await page.waitForURL(`**/e/${id}`);
      await page.goBack();
      await undo(page, lang).waitFor();
      await shot("report-after-back");
      await go(page, id, "import");
      await page.getByRole("link", { name: lang === "ar" ? "تقرير آخر استيراد" : "Last import report" }).click();
      await undo(page, lang).click();
      await page.locator("main .notice.info").waitFor();
      assert.equal((await guests(page, id)).length, 0, "Recovered Undo removed the two saved rows");
      await page.reload();
      await page.locator("main .notice.info").waitFor();
      assert.equal(await undo(page, lang).count(), 0, "Undo stays completed after a second refresh");
    });

    await run("an import whose reply was lost is found again and can be undone", async () => {
      const id = await newEvent(page);
      const endpoint = `**/api/events/${id}/import`;
      await go(page, id, "import");
      await upload(page, guestSheet("Recovery fixture One", "Recovery fixture Two"));
      let written = false;
      await page.route(endpoint, async (route) => {
        const response = await route.fetch();
        written = response.status() === 201;
        await route.abort("failed");
      });
      try {
        await commit(page, lang).click();
        await undo(page, lang).waitFor();
        assert.ok(written, "Worker committed before the response was dropped");
        assert.equal((await guests(page, id)).length, 2);
        await shot("lost-reply-recovered");
        await undo(page, lang).click();
        await page.locator("main .notice.info").waitFor();
        assert.equal((await guests(page, id)).length, 0);
      } finally {
        await page.unroute(endpoint);
      }
    });

    await run("another sheet or another mapping after a failed save starts a new import", async () => {
      const id = await newEvent(page);
      const endpoint = `**/api/events/${id}/import`;
      const lookup = `**/api/events/${id}/imports?jobId=*`;
      const attempts = [];
      const status = page.getByRole("button", { name: lang === "ar" ? "تحقق من النتيجة" : "Check import status" });
      await go(page, id, "import");
      await upload(page, guestSheet("Unverified fixture"));
      await page.route(lookup, (route) => route.abort("failed"));
      await page.route(endpoint, (route) => {
        attempts.push(route.request().postDataJSON().jobId);
        return attempts.length <= 3 ? route.abort("failed") : route.continue();
      });
      try {
        await commit(page, lang).click();
        await status.waitFor();
        await upload(page, ["Full Name,Notes", "Replacement fixture,Remapped fixture"]);
        await page.locator("table.import-preview td.pname").getByText("Replacement fixture").waitFor();
        assert.ok(await commit(page, lang).isEnabled(), "A replacement sheet stays importable after the earlier report read failed");
        assert.equal(await status.count(), 0, "The previous sheet's status banner is gone");
        assert.equal(new URL(page.url()).searchParams.has("report"), false, "The previous report ID left the address");
        await shot("replacement-after-failed-status");

        await page.unroute(lookup);
        await commit(page, lang).click();
        await status.waitFor();
        await commit(page, lang).click();
        await status.waitFor();
        assert.equal(attempts[1], attempts[2], "An unchanged retry keeps its import ID");
        await openColumns(page);
        const columns = page.locator(".import-mapping");
        await columns.getByRole("combobox", { name: "Full Name", exact: true }).selectOption("ignore");
        await columns.getByRole("combobox", { name: "Notes", exact: true }).selectOption("name");
        await page.locator("table.import-preview td.pname").getByText("Remapped fixture").waitFor();
        assert.equal(await status.count(), 0, "The previous mapping's status banner is gone");
        await commit(page, lang).click();
        await undo(page, lang).waitFor();
        assert.equal(new Set(attempts).size, 3, "Both a replacement and a remap use new import IDs");
        const list = await guests(page, id);
        assert.ok(list.length === 1 && list[0].name === "Remapped fixture", "Only the newly reviewed draft was saved");
        await shot("remapped-after-failed-save");
      } finally {
        await page.unrouteAll({ behavior: "wait" });
      }
    });

    await run("leaving a failed import and coming back starts clean", async () => {
      const id = await newEvent(page);
      const endpoint = `**/api/events/${id}/import`;
      await go(page, id, "import");
      await upload(page, guestSheet("Abandoned fixture"));
      await page.route(endpoint, (route) => route.abort("failed"));
      try {
        await commit(page, lang).click();
        await page.getByRole("button", { name: lang === "ar" ? "تحقق من النتيجة" : "Check import status" }).waitFor();
        await page
          .locator("main")
          .getByRole("button", { name: lang === "ar" ? "إلغاء" : "Cancel", exact: true })
          .last()
          .click();
        await page.waitForURL(`**/e/${id}`);
        await page.goBack();
        await page.getByRole("button", { name: uploadLabel[lang], exact: true }).waitFor();
        assert.equal(new URL(page.url()).searchParams.has("report"), false, "Back returned to a clean import address");
      } finally {
        await page.unrouteAll({ behavior: "wait" });
      }
    });

    await run("the guest sheet is picked with the keyboard alone", async () => {
      const id = await newEvent(page);
      await go(page, id, "import");
      await page.getByRole("button", { name: uploadLabel[lang], exact: true }).waitFor();
      await pickWithKeyboard(page, uploadLabel[lang], guestSheet("Keyboard fixture"), "Space", () => shot("guest-focus"));
      await page.locator(".import-preview tr.k-new").waitFor();
    });

    await run("a table is pasted and a file is dropped", async () => {
      const id = await newEvent(page);
      const send = (type, text) =>
        page.evaluate(
          ([kind, table]) => {
            const data = new DataTransfer();
            if (kind === "paste") data.setData("text/plain", table);
            else data.items.add(new File([table], "dropped.csv", { type: "text/csv" }));
            const event = new Event(kind, { bubbles: true, cancelable: true });
            Object.defineProperty(event, kind === "paste" ? "clipboardData" : "dataTransfer", { value: data });
            document.body.dispatchEvent(event);
          },
          [type, text],
        );
      const names = () => page.locator("table.import-preview td.pname b").allInnerTexts();
      await go(page, id, "import");
      await page.getByRole("button", { name: uploadLabel[lang], exact: true }).waitFor();
      await send("paste", "a stray word");
      await page.locator("main .notice.warn").waitFor();
      assert.equal(await page.locator("table.import-preview").count(), 0, "A stray word is not taken as a table");
      await send("paste", 'Full Name\tOrganisation\tPhone\nPasted fixture\t"Office, North"\t0520000001');
      await page.locator("table.import-preview").waitFor();
      assert.deepEqual(await names(), ["Pasted fixture"]);
      assert.equal(await page.locator(".import-mapping").count(), 0, "With every column known, the preview comes first");
      await openColumns(page);
      assert.equal(await page.locator(".import-mapping select").count(), 3, "The columns are one tap back");
      await shot("pasted");
      await commit(page, lang).click();
      await undo(page, lang).waitFor();
      const [saved] = await guests(page, id);
      assert.deepEqual([saved.name, saved.entity, saved.phone], ["Pasted fixture", "Office, North", "0520000001"]);
      await go(page, id, "import");
      await page.getByRole("button", { name: uploadLabel[lang], exact: true }).waitFor();
      await send("drop", "Full Name\nPasted fixture\nDropped fixture");
      await page.locator("table.import-preview tr.k-duplicate").first().waitFor();
      const rowOutsideTheFilter = page.locator("table.import-preview td.pname b").nth(1);
      await rowOutsideTheFilter.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      assert.deepEqual(await names(), ["Pasted fixture"], "The duplicate row comes first");
      await showAllRows(page);
      assert.deepEqual(await names(), ["Pasted fixture", "Dropped fixture"]);
    });

    const senderEvent = await newEvent(page);
    const senderGuest = await api(page, "POST", `/api/events/${senderEvent}/guests`, { name: "Sender fixture" }, 201);
    const senderSheet = ["Full Name,Response,Other Column", "Sender fixture,Confirmed,Declined"];
    await run("the answers sheet is picked with the keyboard alone", async () => {
      await go(page, senderEvent, "answers");
      await page.locator("main input[type=file]").waitFor({ state: "attached" });
      await pickWithKeyboard(page, senderUploadLabel[lang], senderSheet, "Enter", () => shot("answers-focus"));
      await page
        .locator("main .review .why")
        .getByText(/Confirmed/)
        .waitFor();
    });

    await run("Save waits while a changed answers mapping is previewed again", async () => {
      await go(page, senderEvent, "answers");
      await upload(page, senderSheet);
      const rows = page.locator("main .review .why");
      await rows.getByText(/Confirmed/).waitFor();
      const endpoint = `**/api/events/${senderEvent}/answer-imports/preview`;
      let release;
      const held = new Promise((resolve) => {
        release = resolve;
      });
      await page.route(endpoint, async (route) => {
        await held;
        await route.continue();
      });
      const save = page.getByRole("button", { name: saveLabel[lang] });
      try {
        await page.locator("main details:has(.colmap) > summary").click();
        await page.getByRole("combobox", { name: "Response", exact: true }).selectOption("ignore");
        await page.getByRole("combobox", { name: "Other Column", exact: true }).selectOption("answer");
        assert.ok((await save.count()) === 0 || (await save.isDisabled()), "Save is unavailable before the remapped preview");
        assert.equal((await guests(page, senderEvent)).find((g) => g.id === senderGuest.guest.id).status, "not_called");
        await shot("answers-remap-waiting");
        release();
        await rows.getByText(/Declined/).waitFor();
      } finally {
        release();
        await page.unrouteAll({ behavior: "wait" });
      }
      await shot("answers-remapped");
      await save.click();
      await page.locator("main .notice.ok").waitFor();
      assert.equal((await guests(page, senderEvent)).find((g) => g.id === senderGuest.guest.id).status, "declined");
    });
  } finally {
    await ctx.close();
  }
}

(async () => {
  for (const engine of ["chromium", "webkit"]) {
    const browser = await playwright[engine].launch();
    try {
      for (const lang of ["ar", "en"]) {
        await run(browser, engine, lang);
      }
    } finally {
      await browser.close();
    }
  }
})()
  .catch((e) => {
    failed++;
    console.log(`FAIL import walk stopped: ${String(e.message).split("\n")[0]}`);
  })
  .finally(() => {
    console.log(`${passed}/${passed + failed} passed`);
    process.exitCode = failed || !passed ? 1 : 0;
  });
