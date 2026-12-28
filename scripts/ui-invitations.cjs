const fs = require("node:fs");
const { playwright, openContext, outDir, shooter, watchErrors } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { finishSignInInBrowser, keyFromEnv } = require("./lib/totp.cjs");
const { menuNames, openGuest, pickFromMenu } = require("./lib/guests.cjs");

const BASE = localBase(process.env.BASE, "BASE=<local Worker address> node scripts/ui-invitations.cjs <out dir> < accounts");
const ADMIN_KEY = keyFromEnv("ADMIN_TOTP");
const EVENT = "ev_demo_wedding";
const out = outDir(process.argv[2]);
const [adminEmail, adminPw, coordEmail, coordPw] = fs
  .readFileSync(0, "utf8")
  .split("\n")
  .map((x) => x.trim());
const RUN = Date.now().toString(36).slice(-5);
const digits = String(Date.now()).slice(-3);
const SETTLE_MS = 600;
const { check, end } = proofs();
const problems = [];
const snap = shooter(out);
const shot = async (p, name, full = false) => {
  await p.waitForTimeout(SETTLE_MS);
  await snap(p, name, full);
};
const fits = async (p, what) => {
  const wide = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(wide <= 1, `${what} fits the phone width`, `${wide}px extra`);
};
const api = (page, method, url, body) =>
  page.evaluate(
    async ([m, u, b]) => {
      const r = await fetch(u, {
        method: m,
        headers: b ? { "content-type": "application/json" } : {},
        body: b ? JSON.stringify(b) : undefined,
      });
      return { status: r.status, data: await r.json().catch(() => null) };
    },
    [method, url, body],
  );
const titleDrawn = (p) => p.waitForFunction(() => document.title !== "", null, { timeout: 5000 }).catch(() => undefined);

async function signIn(p, email, pw) {
  await p.goto(BASE + "/");
  await p.fill("input[type=email]", email);
  await p.fill("input[type=password]", pw);
  await p.click("form button.btn.primary");
  await finishSignInInBrowser(p, ADMIN_KEY);
}

(async () => {
  const browser = await playwright.webkit.launch();
  const page = await (await openContext(browser)).newPage();
  watchErrors(page, problems);

  await signIn(page, adminEmail, adminPw);
  const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="#0F5C4D"/><circle cx="60" cy="50" r="26" fill="none" stroke="#E8C36A" stroke-width="8"/><circle cx="60" cy="50" r="7" fill="#E8C36A"/><text x="60" y="104" font-size="15" text-anchor="middle" fill="#FFFFFF" font-family="sans-serif">دار النموذج</text></svg>`;
  const look = await api(page, "PUT", "/api/branding", {
    nameAr: "دار النموذج للمناسبات (تجريبي)",
    nameEn: "Dar Al Namuthaj Events (demo)",
    logo: "data:image/svg+xml;base64," + Buffer.from(logoSvg).toString("base64"),
    primary: "#0F5C4D",
    secondary: "#E8C36A",
    assistantEnabled: true,
  });
  check(look.status === 200, "an invented client look is set for this run");

  await page.goto(BASE + "/settings/channels");
  await page.getByText("واتساب عبر 360dialog").waitFor({ timeout: 20000 });
  check(await page.getByText("غير مربوط").first().isVisible(), "channels: WhatsApp shows not connected");
  await shot(page, "01-channels-not-connected", true);
  await fits(page, "channels page");
  await page.getByText("مرسل تجريبي (بيئة التجربة فقط").click();
  await page.getByRole("button", { name: "ربط واتساب" }).click();
  await page.getByRole("button", { name: "فصل واتساب" }).waitFor({ timeout: 20000 });
  check(await page.getByText("مربوط", { exact: true }).isVisible(), "channels: the fake sender connects and shows connected");
  await page.getByText("مرسل بريد تجريبي").click();
  await page.locator('section[aria-labelledby="mail-h"] input.input').fill("جهة تجريبية للدعوات");
  await page.getByRole("button", { name: "حفظ اسم المرسل" }).click();
  await page.getByText("تم الحفظ").waitFor({ timeout: 10000 });
  await shot(page, "02-channels-connected", true);
  const chans = await api(page, "GET", "/api/channels");
  check(
    chans.data?.whatsapp?.provider === "fake" &&
      chans.data?.email?.provider === "fake" &&
      chans.data?.email?.senderName === "جهة تجريبية للدعوات",
    "channels: saved as the fake senders with the sender name",
  );

  const n = (i) => `0520${digits}${String(i).padStart(3, "0")}`;
  const add = async (name, extra) => (await api(page, "POST", `/api/events/${EVENT}/guests`, { name, ...extra })).data.guest;
  const G1 = await add(`ضيف فحص الشاشات أ ${RUN}`, { honorific: "الأستاذ", phone: n(201), seats: 3 });
  const G2 = await add(`ضيف فحص الشاشات ب ${RUN}`, { phone: n(202) });
  const G3 = await add(`ضيف فحص الشاشات ج ${RUN}`, { phone: n(203), seats: 2 });
  const G4 = await add(`ضيف فحص الشاشات د ${RUN}`, { phone: `0520${digits.slice(0, 2)}0599`, email: `screens-d-${RUN}@example.com` });
  const G5 = await add(`ضيف فحص الشاشات هـ ${RUN}`, { email: `screens-e-${RUN}@example.com` });
  check(
    [G1, G2, G3, G4, G5].every((g) => g?.id),
    "five invented test guests added",
  );

  await page.goto(BASE + `/e/${EVENT}`);
  await page.locator("input[type=search]").fill(`فحص الشاشات`);
  await page.locator("li.guest").nth(5).waitFor({ state: "detached", timeout: 20000 });
  check((await page.locator("li.guest").count()) === 5, "list: the five test guests found");
  await pickFromMenu(page, "تحديد للدعوة");
  await page.getByRole("button", { name: "من لم يدع" }).click();
  await page.locator(".selbar").waitFor();
  check((await page.locator(".selbar").innerText()).includes("5"), "from the guest list: «من لم يدع» picks all five");
  await shot(page, "03-list-send-selected");
  await fits(page, "guest list in select mode");
  await page.getByRole("button", { name: "إرسال دعوة" }).click();
  const sheet = page.locator(".sheet");
  await sheet.waitFor();
  await sheet.locator(".wa-bubble").waitFor({ timeout: 20000 });
  const bubble = await sheet.locator(".wa-text").innerText();
  check(
    bubble.includes("حفل زفاف (تجريبي)") && bubble.includes(`ضيف فحص الشاشات`),
    "from the guest list: the preview fills the approved template with the guest and the event",
  );
  check(await sheet.getByRole("button", { name: /رسالة نصية/ }).isDisabled(), "from the guest list: SMS is shown and greyed");
  await sheet.locator(".tpl summary").click();
  check(
    (await sheet.getByText("protocol_invitation_test").isVisible()) && (await sheet.getByRole("radio").nth(1).isDisabled()),
    "from the guest list: the approved template is chosen, the pending one cannot be",
  );
  await shot(page, "04-list-send-sheet");
  const sendBtn = sheet.getByRole("button", { name: /أرسل إلى/ });
  check(await sendBtn.isDisabled(), "from the guest list: sending waits for the consent box");
  await sheet.locator(".check.consent").scrollIntoViewIfNeeded();
  check(
    (await sheet.innerText()).includes("ضيف واحد بلا رقم جوال صالح") === false &&
      (await sheet.innerText()).includes("أرسل بالبريد لمن ليس لهم جوال"),
    "from the guest list: the guest without a phone goes by email instead",
  );
  check((await sheet.innerText()).includes("تحسب رسائل واتساب على حساب جهتكم"), "from the guest list: the WhatsApp cost note shows");
  await sheet.locator(".check.consent input").check();
  await shot(page, "05-list-send-consent");
  check(
    (await sendBtn.innerText()).includes("5"),
    "from the guest list: five will be sent (four WhatsApp, one email)",
    await sendBtn.innerText(),
  );
  await sendBtn.click();
  await page.locator(".toast").waitFor({ timeout: 20000 });
  check((await page.locator(".toast").innerText()).includes("بدأ الإرسال"), "from the guest list: the send starts and says so");
  let msgs;
  for (let i = 0; i < 30; i++) {
    msgs = (await api(page, "GET", `/api/events/${EVENT}/messages`)).data;
    const mine = msgs.messages.filter((m) => [G1, G2, G3, G4, G5].some((g) => g.id === m.guestId));
    if (mine.length >= 5 && mine.every((m) => ["sent", "failed"].includes(m.state))) break;
    await page.waitForTimeout(2000);
  }
  await page.waitForTimeout(5500);
  await shot(page, "06-list-send-sent-states");
  const pills = await page.locator("li.guest .ms").allInnerTexts();
  check(
    pills.filter((x) => x.includes("أرسلت")).length >= 4 && pills.some((x) => x.includes("لم تصل")),
    "rows: four sent and one not delivered",
    pills.join(","),
  );

  const outbox = (await api(page, "GET", "/api/check/outbox")).data.outbox;
  const hookPath = outbox.find((o) => o.setWebhook).setWebhook.replace(BASE, "");
  const wa = (g) => "966" + g.phone.slice(1);
  const sentTo = (g) => outbox.find((o) => o.channel === "whatsapp" && o.to === wa(g) && o.type === "template");
  const ts = () => String(Math.floor(Date.now() / 1000));
  const wrap = (value) => ({ object: "whatsapp_business_account", entry: [{ id: "WABA", changes: [{ field: "messages", value }] }] });
  const o3 = sentTo(G3);
  const o2 = sentTo(G2);
  await api(
    page,
    "POST",
    hookPath,
    wrap({
      statuses: [
        { id: o3.result.providerMessageId, status: "delivered", timestamp: ts() },
        { id: o3.result.providerMessageId, status: "read", timestamp: ts() },
      ],
    }),
  );
  const reply = (id, body) =>
    api(
      page,
      "POST",
      hookPath,
      wrap({
        messages: [
          {
            from: wa(G2),
            id: `wamid.ui.${RUN}.${id}`,
            timestamp: ts(),
            type: "text",
            text: { body },
            context: { id: o2.result.providerMessageId },
          },
        ],
      }),
    );
  await reply(2, "هل يمكن أن يحضر معي ابني؟");
  const tokenA = sentTo(G1)
    .components.find((c) => c.type === "body")
    .parameters[2].text.split("/a/")[1];
  await page.reload();
  await page.locator("input[type=search]").fill(`فحص الشاشات`);
  await page.locator("li.guest").first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(5500);
  check((await page.locator("li.guest .flag").count()) === 1, "rows: the free-text reply flags «يحتاج اتصالا»");
  check(
    (await page.locator("li.guest .ms").allInnerTexts()).some((x) => x.includes("قرئت")),
    "rows: a read message shows «قرئت»",
  );
  await shot(page, "07-rows-replies");

  await openGuest(page, `ضيف فحص الشاشات ب`);
  await page.locator(".msgpanel").waitFor();
  check(
    (await page.locator(".msgpanel").innerText()).includes("هل يمكن أن يحضر معي ابني؟"),
    "details: the guest's own words are shown for the caller",
  );
  await page.locator(".msgpanel").scrollIntoViewIfNeeded();
  await shot(page, "08-details-history");
  const followUp = page.getByRole("button", { name: "تمت المتابعة" });
  const later = "وأين المدخل؟";
  await page.route(
    "**/needs-call/clear",
    async (route) => {
      await reply("later", later);
      await route.continue();
    },
    { times: 1 },
  );
  await followUp.click();
  await page.locator(".msgpanel").getByRole("alert").waitFor({ timeout: 10000 });
  await page.locator(".msgpanel").getByText(later).waitFor({ timeout: 10000 });
  check(
    (await followUp.isVisible()) && !(await page.getByText("أزيلت علامة الاتصال").count()),
    "details: the newer question still needs a call",
  );
  await shot(page, "08-later-reply");
  await followUp.click();
  await page.getByText("أزيلت علامة الاتصال").waitFor({ timeout: 10000 });
  await page.waitForTimeout(5000);
  check((await page.locator("li.guest .flag").count()) === 0, "details: «تمت المتابعة» clears the flag");

  const gp = await (await openContext(browser)).newPage();
  watchErrors(gp, problems, "answer");
  await gp.goto(`${BASE}/a/${tokenA}`);
  await gp.getByRole("button", { name: "سأحضر" }).waitFor({ timeout: 20000 });
  await titleDrawn(gp);
  const bodyText = await gp.locator("body").innerText();
  const title = await gp.title();
  check(!/بروتوكول|protocol/i.test(bodyText + title), "answer: no product name anywhere on the page or its title", title);
  check(
    bodyText.replace(/[\u2068\u2069]/g, "").includes(`الأستاذ ضيف فحص الشاشات أ`) && bodyText.includes("حتى 3 مقاعد"),
    "answer: the guest's honorific, name and the seats offered",
  );
  check(
    bodyText.includes("دار النموذج للمناسبات (تجريبي)") && title === "دار النموذج للمناسبات (تجريبي)",
    "answer: the organisation's own name and look",
    title,
  );
  await shot(gp, "09-answer-open", true);
  await fits(gp, "answer page");
  check(await gp.getByRole("button", { name: "زيادة" }).isDisabled(), "answer: never more seats than offered");
  await gp.getByRole("button", { name: "إنقاص" }).click();
  await shot(gp, "10-answer-seats", true);
  await gp.getByRole("button", { name: "سأحضر" }).click();
  await gp.getByText("شكرا، أكدنا حضوركم").waitFor({ timeout: 15000 });
  check((await gp.locator("body").innerText()).includes("مقعدان باسمكم"), "answer: confirmed with 2 of 3 seats");
  await shot(gp, "11-answer-confirmed", true);
  await gp.getByRole("button", { name: "English" }).click();
  await gp.getByText("Thank you, your attendance is confirmed").waitFor();
  check((await gp.evaluate(() => document.documentElement.dir)) === "ltr", "answer: the English switch turns the page left to right");
  await shot(gp, "12-answer-confirmed-en", true);
  await gp.getByRole("button", { name: "Change my answer" }).click();
  await gp.getByRole("button", { name: "I cannot attend" }).waitFor();
  await shot(gp, "13-answer-open-en", true);
  await gp.getByRole("button", { name: "I cannot attend" }).click();
  await gp.getByText("Thank you for letting us know").waitFor({ timeout: 15000 });
  await shot(gp, "14-answer-declined-en", true);
  await gp.getByRole("button", { name: "العربية" }).click();
  await gp.getByText("شكرا لإبلاغنا").waitFor();
  await shot(gp, "15-answer-declined", true);
  await gp.getByRole("button", { name: "لا أرغب في رسائل أخرى" }).click();
  await gp.getByRole("button", { name: "أوقف الرسائل" }).click();
  await gp.getByText("أوقفنا الرسائل").waitFor({ timeout: 15000 });
  await shot(gp, "16-answer-stopped", true);
  await gp.goto(`${BASE}/a/${tokenA}?stop=1`);
  await gp.waitForTimeout(1500);
  check(
    !(await gp
      .getByRole("button", { name: "أوقف الرسائل" })
      .isVisible()
      .catch(() => false)),
    "answer: an already stopped guest is not asked again",
  );
  await gp.goto(`${BASE}/a/${"x".repeat(32)}`);
  await gp.getByText("الرابط غير صالح").waitFor({ timeout: 15000 });
  await shot(gp, "17-answer-bad-link", true);
  await gp.goto(`${BASE}/a/closedcheck-token-local-only-0001`);
  await gp.getByText("انتهى وقت الرد على هذه الدعوة").waitFor({ timeout: 15000 });
  check(
    !(await gp
      .getByRole("button", { name: "سأحضر" })
      .isVisible()
      .catch(() => false)),
    "answer: a closed event shows no answer buttons",
  );
  await shot(gp, "18-answer-closed", true);
  const g1now = (await api(page, "GET", `/api/events/${EVENT}/guests`)).data.guests.find((g) => g.id === G1.id);
  check(
    g1now.status === "declined" && g1now.seats === 2 && g1now.answerVia === "link",
    "the guest's answers changed the list by themselves",
    `${g1now.status} ${g1now.seats}`,
  );

  await page.goto(BASE + `/e/${EVENT}/invitations`);
  await page.getByRole("heading", { name: "الدعوات" }).waitFor({ timeout: 20000 });
  await page.locator(".compose").waitFor();
  await page.waitForTimeout(1500);
  await shot(page, "19-page-send-compose");
  await fits(page, "Invitations page");
  await page.getByRole("button", { name: "في وقت أحدده" }).click();
  await page.locator(".sendwhen").scrollIntoViewIfNeeded();
  await page.locator(".sendwhen").locator(".check.consent input").check();
  await shot(page, "20-page-send-later");
  const schedBtn = page.getByRole("button", { name: /^جدول الإرسال إلى / });
  const schedText = await schedBtn.innerText();
  await schedBtn.click();
  await page.locator(".toast").waitFor({ timeout: 20000 });
  check(
    (await page.locator(".toast").innerText()).includes("جدولنا الإرسال"),
    "from the Invitations page: a send at a set time is scheduled",
    schedText,
  );
  await page.getByText("مجدول").first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(1200);
  await shot(page, "21-page-send-results", true);
  const results1 = await page.locator(".funnel").innerText();
  check(/أرسلت/.test(results1) && /لم تصل/.test(results1), "from the Invitations page: the results count sent and not delivered");
  check(
    (await page.getByRole("button", { name: /أرسل بالبريد لمن لم تصله/ }).isVisible()) &&
      (await page.getByRole("button", { name: /ذكّر من لم يجب/ }).isVisible()),
    "from the Invitations page: «remind» and «resend by email» are offered",
  );
  await page.getByRole("button", { name: "إلغاء" }).first().click();
  await page.getByText("ألغي الإرسال المجدول").waitFor({ timeout: 10000 });
  await page.waitForTimeout(1500);
  check(await page.getByText("ألغي", { exact: true }).first().isVisible(), "from the Invitations page: a scheduled send can be cancelled");
  await page.getByRole("button", { name: /أرسل بالبريد لمن لم تصله/ }).click();
  await page.locator(".compose").waitFor();
  check(
    await page
      .locator(".channels button[aria-pressed=true]")
      .innerText()
      .then((x) => x.includes("البريد")),
    "from the Invitations page: «resend by email» opens a new email send to those not reached",
  );
  await page.waitForTimeout(800);
  await shot(page, "22-page-send-resend-email");

  const cp = await (await openContext(browser)).newPage();
  await signIn(cp, coordEmail, coordPw);
  await cp.goto(BASE + `/e/${EVENT}`);
  await cp.locator("input[type=search]").fill(`فحص الشاشات`);
  await cp.locator("li.guest").first().waitFor({ timeout: 20000 });
  await cp.waitForTimeout(5500);
  check(
    !(await menuNames(cp)).includes("تحديد للدعوة") && (await cp.locator("li.guest .ms").count()) > 0,
    "coordinator: sees message states, cannot send",
  );
  await shot(cp, "23-coordinator-list");
  await cp.goto(BASE + `/e/${EVENT}/invitations`);
  await cp.getByText("تتابع هنا نتائج الإرسال").waitFor({ timeout: 20000 });
  check((await cp.getByRole("tab", { name: "إرسال جديد" }).count()) === 0, "coordinator: the Invitations page shows results only");
  await cp.goto(BASE + "/settings/channels");
  await cp.getByText("هذه الصفحة غير متاحة لحسابك").waitFor({ timeout: 20000 });
  check(true, "coordinator: channel settings are not available");

  await browser.close();
  if (problems.length) check(false, "browser problems", problems.join(" | "));
  end();
})().catch((e) => {
  check(
    false,
    "invitation screens check stopped",
    String(e.message)
      .replace(/\/a\/[A-Za-z0-9_-]{20,}/g, "/a/<token>")
      .replace(/\/hooks\/whatsapp\/[^\s"']+/g, "/hooks/whatsapp/<secret>"),
  );
  end();
});
