const fs = require("node:fs");
const { playwright, PHONE, openContext, watchErrors, outDir, shooter } = require("./lib/browser.cjs");
const { proofs } = require("./lib/report.cjs");
const { localBase } = require("./lib/local.cjs");
const { finishSignInInBrowser, keyFromEnv } = require("./lib/totp.cjs");
const { guestCard, openGuest } = require("./lib/guests.cjs");

const BASE = localBase(process.env.BASE, "BASE=<local Worker address> node scripts/ui-conflict.cjs <out dir> < passwords");
const ADMIN_KEY = keyFromEnv("ADMIN_TOTP");
const EVENT = "ev_demo_wedding";
const out = outDir(process.argv[2]);
const [adminPw, coordPw] = fs.readFileSync(0, "utf8").split("\n");
const shot = shooter(out);
const { check, note, end } = proofs();
const problems = [];
const CONFLICT = "عدل زميلك هذا الضيف قبل لحظات";

(async () => {
  const browser = await playwright.webkit.launch();
  async function open(label, email, pw) {
    const ctx = await openContext(browser, { device: PHONE });
    const page = await ctx.newPage();
    watchErrors(page, problems, label);
    await page.goto(BASE + "/");
    await page.fill("input[type=email]", email);
    await page.fill("input[type=password]", pw);
    await page.click("form button.btn.primary");
    await finishSignInInBrowser(page, ADMIN_KEY);
    return page;
  }
  const guestOf = (page, id) =>
    page.evaluate(
      async ([ev, gid]) => (await (await fetch(`/api/events/${ev}/guests`)).json()).guests.find((g) => g.id === gid),
      [EVENT, id],
    );
  const teammatePatch = (page, g, changes) =>
    page.evaluate(
      async ([gid, version, ch]) => {
        const r = await fetch(`/api/guests/${gid}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ version, changes: ch }),
        });
        return { status: r.status, body: await r.json() };
      },
      [g.id, g.version, changes],
    );

  try {
    const A = await open("admin phone", "admin@demo.example", adminPw);
    const B = await open("coordinator phone", "coordinator@demo.example", coordPw);

    const list = await B.evaluate(async (ev) => (await (await fetch(`/api/events/${ev}/guests`)).json()).guests, EVENT);
    const target = list.find((g) => g.status === "not_called" && g.seats < 400);
    await A.goto(`${BASE}/e/${EVENT}`);
    await A.waitForSelector("li.guest", { timeout: 20000 });
    await A.fill("input[type=search]", target.name);
    await A.waitForTimeout(800);
    await openGuest(A);
    await A.waitForTimeout(500);

    const isPoll = (url) => url.pathname === `/api/events/${EVENT}/guests` && url.searchParams.has("since");
    const holdPolls = async () => {
      let release = () => undefined;
      const held = new Promise((r) => (release = r));
      await A.route(isPoll, async (route) => {
        await held;
        await route.continue();
      });
      return async () => {
        release();
        await A.unrouteAll({ behavior: "wait" });
      };
    };
    const releaseSeatPolls = await holdPolls();
    const b1 = await teammatePatch(B, target, { status: "confirmed" });
    await A.getByRole("button", { name: "زيادة مقعد" }).first().click();
    await A.waitForTimeout(2500);
    const seatConflict = await guestCard(A).locator(".savestate", { hasText: CONFLICT }).count();
    await releaseSeatPolls();
    const after1 = await guestOf(B, target.id);
    check(
      b1.status === 200 && seatConflict > 0 && after1.seats === target.seats && after1.status === "confirmed",
      "seats: a teammate's change made meanwhile shows as a conflict and is kept",
      `teammate ${b1.status}, seats ${after1.seats}, status ${after1.status}`,
    );
    await shot(A, "conflict-1-seats");

    const screenCatchesUpMs = 5000;
    await A.waitForTimeout(screenCatchesUpMs);
    const shown = await guestOf(A, target.id);
    const releaseDeletePolls = await holdPolls();
    const b2 = await teammatePatch(B, shown, { status: "declined" });
    await guestCard(A).locator("button.danger").first().click();
    await A.waitForTimeout(2000);
    const delConflict = await A.locator(".toast", { hasText: CONFLICT }).count();
    await releaseDeletePolls();
    const after2 = await guestOf(B, target.id);
    check(
      b2.status === 200 && delConflict > 0 && after2 && !after2.deleted && after2.status === "declined",
      "delete: a teammate's change made meanwhile shows as a conflict and the guest stays",
      `teammate ${b2.status}, on list ${Boolean(after2)}, status ${after2?.status}`,
    );
    await shot(A, "conflict-2-delete");

    const last = await guestOf(B, target.id);
    const back = await teammatePatch(B, last, { status: target.status });
    check(back.status === 200, "guest put back", String(back.status));
  } catch (e) {
    check(false, "conflict check stopped", e.message.split("\n")[0]);
  }
  await browser.close();
  for (const p of problems) note(`browser problem: ${p}`);
  end();
})();
