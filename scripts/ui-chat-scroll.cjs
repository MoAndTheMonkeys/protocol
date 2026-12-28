const path = require("node:path");
const { playwright, PHONE, openContext, watchErrors, outDir } = require("./lib/browser.cjs");
const { localBase, localSql, Client, signUp, makeOrganisation, enrolAuthenticator, runId } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const [outArg, kind, baseArg] = process.argv.slice(2);
if (!["chromium", "webkit"].includes(kind)) throw new Error("usage: <out dir> <chromium|webkit> <base>");
const out = outDir(outArg);
const BASE = localBase(baseArg);
const RUN = runId();
const sql = localSql(BASE);
const { check, end } = proofs();

async function account(email, name) {
  const client = new Client(BASE);
  const { password } = await signUp(client, email, name);
  return { client, password };
}

(async () => {
  await sql(`DELETE FROM organization WHERE slug LIKE 'chat-scroll-%'; DELETE FROM "user" WHERE email LIKE '%@chat-scroll.test';`);
  const adminEmail = `admin-${RUN}@chat-scroll.test`;
  const admin = await account(adminEmail, "ريم المسؤولة (تجريبي)");
  const support = await account("support@chat-scroll.test", "سلمى الدعم (تجريبي)");
  await makeOrganisation(sql, {
    id: `org_chat_scroll_${RUN}`,
    name: "جهة تجريبية",
    slug: `chat-scroll-${RUN}`,
    members: [{ email: adminEmail, role: "admin", memberId: `mem_chat_scroll_${RUN}` }],
  });
  await sql(`UPDATE "user" SET email_verified = 1 WHERE email = 'support@chat-scroll.test';`);
  await enrolAuthenticator(admin.client, admin.password);
  await enrolAuthenticator(support.client, support.password);
  await admin.client.call("POST", "/api/settings/setup", { wizard: "done" }).catch(() => null);

  const browser = await playwright[kind].launch();
  const device = kind === "chromium" ? { viewport: { width: 1280, height: 800 } } : PHONE;
  const errors = [];
  const open = async (who) => {
    const ctx = await openContext(browser, { device, base: BASE, cookies: who.client.jar() });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10_000);
    watchErrors(page, errors);
    return page;
  };
  let n = 0;
  const step = async (page, name, act) => {
    const before = errors.length;
    try {
      await act();
    } catch (e) {
      errors.push(`step stopped: ${e.message.split("\n")[0]}`);
    }
    await page.waitForTimeout(800);
    const shown = await page.evaluate(() => document.getElementById("root")?.childElementCount ?? 0).catch(() => 0);
    const fresh = errors.slice(before);
    check(
      shown > 0 && fresh.length === 0,
      `${kind}: ${name}, the page stays on screen with no page error`,
      fresh.join("; ") || `${shown} element(s) in #root`,
    );
    await page.screenshot({ path: path.join(out, `${kind}-${String(++n).padStart(2, "0")}-${name.replace(/[^a-z0-9]+/gi, "-")}.png`) });
  };

  const a = await open(admin);
  await a.goto(BASE + "/events");
  await a.locator(".helpbtn").waitFor();
  const probe = await a.evaluate(() => Object.prototype.toString.call(document.body.scrollIntoView({ block: "end" })));
  console.log(`INFO  ${kind} ${browser.version()}: scrollIntoView returns ${probe}`);

  const chat = a.getByRole("dialog", { name: "فريق الدعم" });
  const openChat = async () => {
    await a.goto(BASE + "/events");
    await a.locator(".helpbtn").click();
    await chat.waitFor();
  };
  const closesWith = (how, close) =>
    step(a, `help chat closes with ${how}`, async () => {
      await openChat();
      await chat.locator(".msg.me").first().waitFor();
      await close();
      await chat.waitFor({ state: "detached" });
    });
  await step(a, "help chat sends a message", async () => {
    await openChat();
    await a.getByLabel("رسالتك").fill("رسالة فحص: هل يمكن تعديل موعد الحفل؟");
    await a.getByRole("button", { name: "إرسال", exact: true }).click();
    await chat.locator(".msg.me").first().waitFor();
  });
  await closesWith("Escape", () => a.keyboard.press("Escape"));
  const chatCoversTopBar = kind === "webkit";
  if (!chatCoversTopBar) await closesWith("the help button", () => a.locator(".helpbtn").click());
  await closesWith("its close button", () => chat.getByRole("button", { name: "إغلاق" }).click());

  const s = await open(support);
  let thread = "";
  await step(s, "console thread takes a reply", async () => {
    await s.goto(BASE + "/console/support");
    await s.locator(".inbox a").first().click();
    await s.locator(".convo .msg").first().waitFor();
    thread = s.url();
    await s.getByLabel("اكتب ردك").fill("وعليكم السلام، نتابع معك الآن (فحص).");
    await s.getByRole("button", { name: "إرسال الرد" }).click();
    await s.locator(".convo .msg.me").first().waitFor();
  });
  await step(s, "console thread closes to the inbox", async () => {
    await s.goto(thread || BASE + "/console/support");
    await s.locator(".convo .msg").first().waitFor();
    await s.getByRole("link", { name: "كل المحادثات" }).click();
    await s.locator(".inbox").waitFor();
  });

  await browser.close();
  end();
})().catch((e) => {
  check(false, e.message.split("\n")[0]);
  end();
});
