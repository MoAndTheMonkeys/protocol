const assert = require("node:assert/strict");
const { playwright, DEVICE_OF, openContext, outDir, shooter, readSeed } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");

const seed = readSeed();
const base = localBase(seed.base);
const shot = shooter(outDir(process.argv[2]));

const count = 3000;
const sheet = {
  name: "guest-fixtures.csv",
  mimeType: "text/csv",
  buffer: Buffer.from(["Full Name,Notes", ...Array.from({ length: count }, (_, i) => `Guest fixture ${i + 1},Fixture`)].join("\n")),
};
const labels = {
  ar: { save: /^استيراد 3000/, copy: /^انسخ 3000/, all: "كل المدعوين", undo: "التراجع عن الاستيراد" },
  en: { save: /^Import 3000/, copy: /^Copy 3000/, all: "Everyone invited", undo: "Undo the import" },
};

async function json(response, status) {
  assert.equal(response.status(), status);
  return response.json();
}

async function run(browser, engine, lang) {
  const context = await openContext(browser, {
    device: DEVICE_OF[engine],
    lang,
    base,
    cookies: seed.sessions.manager,
    pinLanguage: true,
  });
  try {
    const page = await context.newPage();
    const t = labels[lang];
    const event = async (name) =>
      (
        await json(
          await page.request.post(`${base}/api/events`, {
            headers: { origin: base },
            data: { nameAr: name, nameEn: name, startsOn: "2027-01-14" },
          }),
          201,
        )
      ).id;
    const guests = async (id) => (await json(await page.request.get(`${base}/api/events/${id}/guests`), 200)).guests;
    const screenshot = (step, tab = page) => shot(tab, `${engine}-${lang}-${step}`);
    const action = async (route, button, status, tab = page, commitOnly = false) => {
      const [response] = await Promise.all([
        tab.waitForResponse(
          (r) =>
            r.url() === `${base}/api${route}` &&
            r.request().method() === "POST" &&
            (!commitOnly || r.request().postDataJSON().commit === true),
        ),
        button.click(),
      ]);
      return json(response, status);
    };
    const fixture = `${engine} ${lang}`;
    const sourceName = `Fixture source ${fixture}`;
    const source = await event(sourceName);
    const target = await event(`Fixture target ${fixture}`);

    await page.goto(`${base}/e/${source}/import`);
    await page.locator("input[type=file]").setInputFiles(sheet);
    const saved = await action(`/events/${source}/import`, page.getByRole("button", { name: t.save }).last(), 201);
    assert.equal(saved.added, count);
    const undo = page.getByRole("button", { name: t.undo, exact: true });
    await undo.waitFor();
    await screenshot("import");

    const copyPage = await context.newPage();
    await copyPage.goto(`${base}/e/${target}/copy`);
    const dialog = copyPage.getByRole("dialog");
    await dialog.locator(".srcevent").filter({ hasText: sourceName }).click();
    await dialog.getByRole("button", { name: t.all, exact: true }).click();
    const copied = await action(`/events/${target}/copy`, dialog.getByRole("button", { name: t.copy }), 201, copyPage, true);
    assert.equal(copied.added, count);
    await copyPage.locator(".toast").waitFor();
    await screenshot("copy", copyPage);
    await copyPage.close();

    assert.equal((await action(`/imports/${saved.jobId}/undo`, undo, 200)).removed, count);
    assert.equal((await guests(source)).length, 0);
    assert.equal((await guests(target)).length, count);
    await undo.waitFor({ state: "hidden" });
    await screenshot("undo");
    console.log(`PASS ${fixture}: imported 3000, copied 3000, undid 3000, copy stayed live`);
  } finally {
    await context.close();
  }
}

(async () => {
  for (const engine of ["chromium", "webkit"]) {
    const browser = await playwright[engine].launch();
    try {
      for (const lang of ["ar", "en"]) await run(browser, engine, lang);
    } finally {
      await browser.close();
    }
  }
})().catch((error) => {
  console.error(String(error.message));
  process.exitCode = 1;
});
