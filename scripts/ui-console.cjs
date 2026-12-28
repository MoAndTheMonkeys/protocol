const path = require("node:path");
const { playwright, PHONE, openContext, watchErrors, outDir } = require("./lib/browser.cjs");
const { localBase, localSql, Client, newPassword, enrolAuthenticator } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const out = outDir(process.argv[2]);
const BASE = localBase(process.argv[3]);
const sql = localSql(BASE);
const SIGN_UP_WINDOW_MS = 61_000;
const { check, end } = proofs();
const problems = [];

async function signUp(email, name) {
  const password = newPassword();
  for (let i = 0; i < 2; i++) {
    const client = new Client(BASE, { ip: null });
    const res = await client.call("POST", "/api/auth/sign-up/email", { email, name, password });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, SIGN_UP_WINDOW_MS));
      continue;
    }
    check(res.status === 200, `sign up ${email}`, String(res.status));
    return { client, password };
  }
  throw new Error("sign-up limited");
}

async function enrolTeam({ client, password }, who, before) {
  await enrolAuthenticator(client, password);
  check(true, `${who} turns on the authenticator step before ${before}`, "200");
  return client.jar();
}

(async () => {
  await sql(`DELETE FROM organization WHERE name LIKE '%(واجهة)%';`);
  await sql(`DELETE FROM "user" WHERE email LIKE '%@console-check.test';`);
  const ownerUp = await signUp("owner@console-check.test", "مالك المنصة (فحص)");
  const supportUp = await signUp("support@console-check.test", "سلمى الاختباري");
  const adminUp = await signUp("ui-admin@console-check.test", "هند التجريبية (فحص)");
  await sql(`UPDATE "user" SET email_verified = 1 WHERE email IN ('owner@console-check.test', 'support@console-check.test');`);
  const ownerC = await enrolTeam(ownerUp, "owner", "the console");
  const supportC = await enrolTeam(supportUp, "support", "the console");
  const adminC = await enrolTeam(adminUp, "the first client admin", "the organisation's screens");

  const browser = await playwright.webkit.launch();
  const open = async (cookies) => {
    const ctx = await openContext(browser, { device: PHONE, base: BASE, cookies });
    const page = await ctx.newPage();
    watchErrors(page, problems);
    return page;
  };
  const shot = async (page, name) => {
    await page.waitForTimeout(600);
    const wide = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
    if (wide > 1) problems.push(`${name}: ${wide}px sideways overflow`);
    await page.screenshot({ path: path.join(out, `${name}.png`) });
  };

  const owner = await open(ownerC);
  await owner.goto(BASE + "/");
  await owner.waitForURL(/\/console\/orgs/);
  check(true, "owner lands on the console");
  await owner.locator(".pagehead-actions button").click();
  await owner.getByLabel("اسم الجهة بالعربية").fill("دار التجربة (واجهة)");
  await owner.getByLabel(/اسم الجهة بالإنجليزية/).fill("Sample House");
  await owner.getByLabel("بريد مسؤول الجهة").first().fill("ui-admin@console-check.test");
  await shot(owner, "01-console-new-org");
  await owner.getByRole("button", { name: "إنشاء الجهة وإرسال الدعوة" }).click();
  const done = owner.locator(".notice.ok");
  await done.waitFor();
  const link = await done.locator("input").inputValue();
  check(/\/invite\//.test(link), "the console gives the first admin's invitation link");
  await owner.keyboard.press("Escape");
  await owner.getByText("بانتظار المسؤول").first().waitFor();
  await shot(owner, "02-console-org-created");
  await owner.locator(".orgcard").first().scrollIntoViewIfNeeded();
  await shot(owner, "03-console-org-list");

  const admin = await open(adminC);
  await admin.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
  await admin.getByRole("button", { name: "قبول الدعوة" }).click();
  await admin.waitForURL(/\/welcome$/, { timeout: 15_000 });
  await admin.locator(".helpbtn").waitFor();
  check(true, "the new admin starts on the guided first run, with the help button");
  await shot(admin, "04-first-run-help");
  await admin.getByRole("button", { name: "ليس الآن" }).click();
  await admin.goto(BASE + "/events");
  await admin.locator(".pill.sample").first().waitFor();
  check(true, "the events list tags the sample event");
  await shot(admin, "05-events-sample-tag");
  await admin.locator("main section .more > button").first().click();
  await admin.getByRole("menuitem", { name: /حذف/ }).click();
  await admin.getByRole("dialog").waitFor();
  await shot(admin, "06-delete-sample-sheet");
  await admin.getByRole("button", { name: "إلغاء" }).click();
  const list = await admin.evaluate(() => fetch("/api/events").then((r) => r.json()));
  const sample = list?.events?.find((e) => e.isSample);
  if (!sample) throw new Error("no sample event in /api/events");
  await admin.goto(`${BASE}/e/${sample.id}`);
  await admin.locator("main .pagehead").filter({ hasText: "تجريبي" }).waitFor();
  check(true, "the sample wedding opens, marked «تجريبي»");
  await shot(admin, "07-sample-guest-list");

  await admin.locator(".helpbtn").waitFor();
  await shot(admin, "08-help-button-top-bar");
  await admin.locator(".helpbtn").click();
  await admin.getByRole("dialog", { name: "فريق الدعم" }).waitFor();
  await admin.getByText("سلمى، نرد عليك هنا").waitFor();
  check(true, "the chat names the support team by first name");
  await shot(admin, "09-chat-open");
  await admin.getByRole("button", { name: "مشكلة في الاستيراد" }).click();
  await admin.locator(".msg.me").filter({ hasText: "مشكلة في الاستيراد" }).waitFor();
  await admin.getByLabel("رسالتك").fill("الملف يتوقف عند الصف العاشر، هل من حل؟ (فحص)");
  const madeUpErrorPicture = path.join(out, "attachment.png");
  const tmp = await browser.newPage({ viewport: { width: 390, height: 300 } });
  await tmp.setContent(
    `<body style="margin:0;font:20px sans-serif;direction:rtl;background:#fff"><div style="margin:30px;padding:20px;border:2px solid #D92D20;border-radius:12px;color:#B42318">تعذر قراءة الصف 10 (صورة فحص)</div></body>`,
  );
  await tmp.screenshot({ path: madeUpErrorPicture });
  await tmp.close();
  await admin.locator('input[type="file"]').setInputFiles(madeUpErrorPicture);
  await admin.locator(".notice.attached").waitFor();
  await shot(admin, "10-chat-picture-attached");
  await admin.getByRole("button", { name: "إرسال" }).click();
  await admin.locator(".msg.me .shot").first().waitFor();
  await admin.waitForTimeout(800);
  check((await admin.locator(".msg.me").count()) === 2, "two messages sent, the picture with the second");
  await shot(admin, "11-chat-sent");

  const support = await open(supportC);
  await support.goto(BASE + "/");
  await support.waitForURL(/\/console\/support/);
  await support.locator(".inbox a.unread").first().waitFor();
  check(true, "support sees the new conversation marked unread, with its organisation");
  await shot(support, "12-support-inbox");
  await support.locator(".inbox a").first().click();
  await support.locator(".convo .msg").nth(1).waitFor();
  await support.locator(".convo .shot").first().waitFor();
  check((await support.locator(".ctxline").count()) >= 1, "support sees the page and version under the user's messages");
  await shot(support, "13-support-thread");
  await support.getByLabel("اكتب ردك").fill("وعليكم السلام، أرسل لنا اسم الملف ونتابع معك الآن.");
  await support.getByRole("button", { name: "إرسال الرد" }).click();
  await support.locator(".convo .msg.me").first().waitFor();
  await shot(support, "14-support-replied");

  await admin.locator(".msg:not(.me) .from").filter({ hasText: "سلمى من فريق الدعم" }).waitFor({ timeout: 15_000 });
  check(true, "the reply arrives in the open chat within a poll, from «سلمى»");
  check((await admin.locator(".msg.me time").filter({ hasText: "قرئت" }).count()) >= 1, "the user's messages show as read");
  await shot(admin, "15-chat-replied");

  await admin.getByRole("dialog", { name: "فريق الدعم" }).getByRole("button", { name: "إغلاق" }).click();
  await support.getByLabel("اكتب ردك").fill("هل وصلك الحل؟");
  await support.getByRole("button", { name: "إرسال الرد" }).click();
  await admin.locator(".helpbtn .badge").waitFor({ timeout: 30_000 });
  check(true, "the help button shows the unread reply");
  await shot(admin, "16-help-badge");

  await owner.reload();
  await owner.getByText("نشطة").first().waitFor();
  await shot(owner, "17-console-org-active");
  await admin.goto(BASE + "/console");
  await admin.getByText("هذه الصفحة غير متاحة لحسابك.").waitFor();
  check(true, "a client admin cannot open the console");
  await shot(admin, "18-client-no-console");

  for (const p of problems) check(false, p);
  await browser.close();
  end();
})().catch((e) => {
  check(false, e.message.split("\n")[0]);
  end();
});
