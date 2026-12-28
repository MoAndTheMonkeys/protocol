const assert = require("node:assert/strict");
const { playwright, DEVICE_OF, openContext, outDir, readSeed, shooter } = require("./lib/browser.cjs");
const { localBase, localSql } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { openColumns } = require("./lib/importScreen.cjs");

const seed = readSeed();
const base = localBase(seed.base);
const snap = shooter(outDir(process.argv[2]));
const sql = localSql(base);
const { check, end } = proofs();

const labels = {
  ar: {
    answersSaved: "حفظت الردود",
    senderSave: /^احفظ:/,
    senderUndo: "تراجع عن هذا الاستيراد",
    undoFailed: /تعذر التراجع/,
    undoneTag: "تم التراجع",
    unverified: /تعذر تأكيد الحفظ/,
  },
  en: {
    answersSaved: "Answers saved",
    senderSave: /^Save:/,
    senderUndo: "Undo this import",
    undoFailed: /Could not undo/,
    undoneTag: "Undone",
    unverified: /Could not verify the save/,
  },
};
let eventNumber = 0;

async function api(page, method, url, data, status = 200) {
  const response = await page.request.fetch(base + url, { method, data, headers: { origin: base } });
  assert.equal(response.status(), status, `${method} returned the expected HTTP status`);
  return response.json();
}

async function newEvent(page) {
  const name = `Import fixture ${++eventNumber}`;
  return (await api(page, "POST", "/api/events", { nameAr: name, nameEn: name, startsOn: "2027-01-14" }, 201)).id;
}

const WINDOWS_1256_GUESTS = Buffer.from(
  "c7e1c7d3e320c7e1dfc7e3e12cc7e1cce6c7e10ad6eddd20c7cecac8c7d120c32c3532303030303330310ad6eddd20c7cecac8c7d120c82c353230303030333032",
  "hex",
);
const clearSaveRateLimit = () => sql("DELETE FROM hit_counter");
const upload = (page, csv) =>
  page.locator("input[type=file]").setInputFiles({ name: "fixture.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
const guests = async (page, id) => (await api(page, "GET", `/api/events/${id}/guests`)).guests;

async function runProfile(browser, engine, lang) {
  await clearSaveRateLimit();
  const context = await openContext(browser, { device: DEVICE_OF[engine], lang, base, cookies: seed.sessions.manager, pinLanguage: true });
  const L = labels[lang];

  async function run(scenario, steps) {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.setDefaultNavigationTimeout(30000);
    const shot = (what) => snap(page, `${engine}-${lang}-${what}`, true);
    const label = `${engine} ${lang} ${scenario}`;
    try {
      await steps(page, shot);
      check(true, label);
    } catch (error) {
      check(false, label, String(error.message).split("\n")[0]);
    } finally {
      await page.close();
    }
  }

  try {
    await run("Windows-1256 guest CSV reads as Arabic in the preview", async (page, shot) => {
      const id = await newEvent(page);
      await page.goto(`${base}/e/${id}/import`, { waitUntil: "domcontentloaded" });
      await upload(page, WINDOWS_1256_GUESTS);
      const preview = page.locator("table.import-preview tbody tr");
      for (const name of ["ضيف اختبار أ", "ضيف اختبار ب"]) await preview.getByText(name, { exact: true }).waitFor();
      await openColumns(page);
      await page.getByRole("combobox", { name: "الاسم الكامل", exact: true }).waitFor();
      assert.equal(await preview.count(), 2);
      await shot("windows-1256-guests");
    });

    for (const delivered of [true, false]) {
      await run(
        delivered
          ? "answers saved with their reply lost are found again, and so is their Undo"
          : "answers that never arrived are sent again under the same job",
        async (page, shot) => {
          const id = await newEvent(page);
          const answerImports = `/api/events/${id}/answer-imports`;
          const readStatus = async () => (await guests(page, id))[0]?.status;
          await api(page, "POST", `/api/events/${id}/import`, { rows: [{ name: "Answer fixture", status: "not_called", seats: 1 }] }, 201);
          await page.goto(`${base}/e/${id}/answers`, { waitUntil: "domcontentloaded" });
          await upload(page, "Full Name,Response\nAnswer fixture,Confirmed");
          const save = page.getByRole("button", { name: L.senderSave });
          let firstSubmission;
          let status;
          await page.route(base + answerImports, async (route) => {
            if (route.request().method() !== "POST" || firstSubmission) return route.continue();
            firstSubmission = route.request().postDataJSON();
            if (delivered) status = (await route.fetch()).status();
            await route.abort("failed");
          });
          await save.click();
          if (delivered) {
            await page.getByRole("heading", { name: L.answersSaved }).waitFor();
            assert.equal(status, 201, "The Worker accepted the original POST before its reply was dropped");
          } else {
            await page.getByRole("alert").filter({ hasText: L.unverified }).waitFor();
            assert.equal(await readStatus(), "not_called", "An undelivered save leaves the guest's status alone");
            const retry = page.waitForRequest((request) => request.url() === base + answerImports && request.method() === "POST");
            await save.click();
            assert.equal((await retry).postDataJSON().jobId, firstSubmission.jobId, "Retry sends the original job ID");
            await page.getByRole("heading", { name: L.answersSaved }).waitFor();
          }
          assert.equal(await save.count(), 0);
          assert.equal(await readStatus(), "confirmed");
          const undo = page.getByRole("button", { name: L.senderUndo });
          assert.equal(await undo.isEnabled(), true);
          await shot(delivered ? "recovered-report" : "retried-report");
          const undoUrl = `${base}${answerImports}/${firstSubmission.jobId}/undo`;
          let undoStatus;
          if (delivered) {
            await page.route(undoUrl, async (route) => {
              undoStatus = (await route.fetch()).status();
              await route.abort("failed");
            });
            await undo.click();
            await page.locator("main .notice.info").filter({ hasText: L.undoneTag }).first().waitFor();
            assert.equal(undoStatus, 200, "The Worker finished the Undo before its reply was dropped");
            assert.equal(await page.getByText(L.undoFailed).count(), 0, "No failure is shown for an Undo that landed");
            await shot("undo-reply-lost");
          } else {
            const undone = page.waitForResponse((response) => response.url() === undoUrl);
            await undo.click();
            assert.equal((await undone).status(), 200, "Undo finished successfully");
          }
          await undo.waitFor({ state: "hidden" });
          assert.equal(await readStatus(), "not_called", "Undo restored the guest's status");
          const replay = await api(page, "POST", answerImports, firstSubmission);
          assert.ok(replay.undoneAt, "A replay returns the already-undone report");
          assert.equal(await readStatus(), "not_called");
          assert.equal((await api(page, "GET", answerImports)).imports.length, 1);
        },
      );
    }

    await run("Undo rolls back and stays available after a database error", async (page, shot) => {
      const id = await newEvent(page);
      assert.match(id, /^[\da-f-]{36}$/);
      const answerImports = `/api/events/${id}/answer-imports`;
      const rows = ["Status fixture", "Call fixture"].map((name) => ({ name, status: "not_called", seats: 1 }));
      await api(page, "POST", `/api/events/${id}/import`, { rows }, 201);
      await page.goto(`${base}/e/${id}/answers`, { waitUntil: "domcontentloaded" });
      await upload(page, "Full Name,Response\nStatus fixture,Confirmed\nCall fixture,Unclear");
      await page.getByRole("button", { name: L.senderSave }).click();
      await page.getByRole("heading", { name: L.answersSaved }).waitFor();

      const [entry] = (await api(page, "GET", answerImports)).imports;
      const lookup = `${answerImports}?jobId=${entry.id}`;
      const undo = page.getByRole("button", { name: L.senderUndo });
      const undoUrl = `${base}${answerImports}/${entry.id}/undo`;
      const trigger = `test_sender_undo_${id.replaceAll("-", "")}`;
      await sql(`CREATE TRIGGER ${trigger} BEFORE UPDATE OF needs_call_at ON guest
        WHEN OLD.event_id = '${id}' AND OLD.needs_call_at IS NOT NULL AND NEW.needs_call_at IS NULL
        BEGIN SELECT RAISE(ABORT, 'fixture Undo failure'); END`);
      try {
        const failed = page.waitForResponse((response) => response.url() === undoUrl);
        await undo.click();
        assert.equal((await failed).status(), 500);
        await page.getByRole("status").filter({ hasText: L.undoFailed }).waitFor();
        assert.equal((await api(page, "GET", lookup)).report.undoneAt, null);
        const current = await guests(page, id);
        assert.equal(current.filter((guest) => guest.status === "confirmed").length, 1);
        assert.equal(current.filter((guest) => guest.needsCall).length, 1);
        assert.ok(await undo.isEnabled());
        await shot("undo-can-retry");
      } finally {
        await sql(`DROP TRIGGER ${trigger}`);
      }
      const retried = page.waitForResponse((response) => response.url() === undoUrl);
      await undo.click();
      assert.equal((await retried).status(), 200);
      assert.ok((await api(page, "GET", lookup)).report.undoneAt);
      assert.ok((await guests(page, id)).every((guest) => guest.status === "not_called" && !guest.needsCall));
    });
  } finally {
    await context.close();
  }
}

(async () => {
  for (const engine of ["chromium", "webkit"]) {
    const browser = await playwright[engine].launch();
    try {
      for (const lang of ["ar", "en"]) await runProfile(browser, engine, lang);
    } finally {
      await browser.close();
    }
  }
  end();
})().catch((error) => {
  check(false, "answers import walk stopped", error.message);
  end();
});
