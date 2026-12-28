const { strict: assert } = require("node:assert");
const { randomBytes } = require("node:crypto");
const { playwright, DEVICE_OF, openContext, outDir, shooter } = require("./lib/browser.cjs");
const { Client, localBase, localSql, makeOrganisation, signUp } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const [out, engine, language] = process.argv.slice(2);
if (!["chromium", "webkit"].includes(engine) || !["ar", "en"].includes(language)) {
  throw new Error("Specify a screenshot directory, browser and language");
}
const base = localBase(process.env.BASE);
const shot = shooter(outDir(out));
const sql = localSql(base);
const { check, end } = proofs();

const DAY_MS = 86_400_000;
const POLL_LIMIT_MS = 2000;
const run = randomBytes(6).toString("hex");
const orgA = `purge-a-${run}`;
const orgB = `purge-b-${run}`;
const expired = `expired-${run}`;
const live = `live-${run}`;
const history = `import-${run}`;
const email = `poll-${run}@check.example`;
const label = language === "ar" ? "فعالية الاختبار" : "Test event";

async function main() {
  const client = new Client(base);
  await signUp(client, email, "Test account");
  await makeOrganisation(sql, { id: orgA, name: "Test org A", slug: orgA, members: [] });
  await makeOrganisation(sql, { id: orgB, name: "Test org B", slug: orgB, members: [{ email, role: "coordinator", memberId: live }] });
  const now = Date.now();
  const starts = new Date(now + 7 * DAY_MS).toISOString().slice(0, 10);
  await sql(`
    INSERT INTO event (id, org_id, name_ar, name_en, starts_on, deleted_at) VALUES
      ('${expired}', '${orgA}', 'فعالية محذوفة', 'Deleted event', '${starts}', ${now - 31 * DAY_MS}),
      ('${live}', '${orgB}', 'فعالية الاختبار', 'Test event', '${starts}', NULL);
    INSERT INTO answer_import (id, org_id, event_id) VALUES ('${history}', '${orgA}', '${expired}');
    WITH RECURSIVE nums(n) AS (VALUES (1) UNION ALL SELECT n+1 FROM nums WHERE n<3000)
    INSERT INTO guest (id, org_id, event_id, name, name_key)
      SELECT '${run}-g'||n, '${orgA}', '${expired}', 'Test record', 'test' FROM nums;
    WITH RECURSIVE nums(n) AS (VALUES (1) UNION ALL SELECT n+1 FROM nums WHERE n<30000)
    INSERT INTO answer_import_change (id, org_id, import_id, guest_id, kind)
      SELECT '${run}-c'||n, '${orgA}', '${history}', '${run}-g'||(1+(n-1)%3000), 'status' FROM nums;
    WITH RECURSIVE nums(n) AS (VALUES (1) UNION ALL SELECT n+1 FROM nums WHERE n<60000)
    INSERT INTO activity (id, org_id, event_id, action, field, at)
      SELECT '${run}-a'||n, '${orgA}', '${expired}', 'update', 'status', n FROM nums;
  `);
  const browser = await playwright[engine].launch();
  try {
    const ctx = await openContext(browser, {
      device: DEVICE_OF[engine],
      lang: language,
      base,
      cookies: client.jar(),
      pinLanguage: true,
      baseURL: base,
    });
    const page = await ctx.newPage();
    await page.goto("/events");
    await page.locator(".eventcard").getByText(label, { exact: true }).waitFor();
    const timings = [];
    const poll = async () => {
      const sample = await page.evaluate(async () => {
        const start = performance.now();
        const response = await fetch("/api/me");
        return { ms: Math.round(performance.now() - start), status: response.status, org: (await response.json()).org?.id };
      });
      timings.push(sample);
      assert.equal(sample.status, 200);
      assert.equal(sample.org, orgB);
    };
    await poll();
    const scheduled = fetch(`${base}/cdn-cgi/local/scheduled?cron=${encodeURIComponent("*/5 * * * *")}`);
    for (let i = 0; i < 5; i++) await poll();
    const reply = await scheduled;
    assert.ok(reply.ok && (await reply.text()) === "ok", `scheduled status ${reply.status}`);
    const max = Math.max(...timings.map((sample) => sample.ms));
    assert.ok(max < POLL_LIMIT_MS, `second organisation polled in ${max} ms`);
    const rows = (
      await sql(`SELECT
        (SELECT count(*) FROM event WHERE id = '${expired}') AS expired,
        (SELECT count(*) FROM event WHERE id = '${live}') AS live,
        (SELECT count(*) FROM guest WHERE event_id = '${expired}') AS guests,
        (SELECT count(*) FROM answer_import_change WHERE import_id = '${history}') AS changes,
        (SELECT count(*) FROM activity WHERE event_id = '${expired}') AS history`)
    ).at(-1);
    assert.deepEqual(rows, [[0, 1, 0, 0, 0]], "expired event and children gone, live event remains");
    await page.reload();
    await page.locator(".eventcard").getByText(label, { exact: true }).waitFor();
    await shot(page, `${engine}-${language}-other-organisation`);
    return `${engine} ${language}: purge complete, other organisation's event still opens, ${timings.length} polls returned 200, max ${max} ms`;
  } finally {
    await browser.close();
  }
}

main()
  .then(
    (what) => check(true, what),
    (error) => {
      check(false, `${engine} ${language}: ${String(error.message).split("\n")[0]}`);
      console.error(error);
    },
  )
  .finally(end);
