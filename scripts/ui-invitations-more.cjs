const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { playwright, DEVICE_OF, outDir, readSeed, shooter, watchErrors } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const CARD_WORDING = 2;
const CARD_WHEN = 3;
const seed = readSeed();
const base = localBase(seed.base);
const out = outDir(process.argv[2]);
const snap = shooter(out);

const words = {
  ar: {
    one: "ضيف واحد",
    two: "ضيفان",
    noGuests: "لا ضيوف",
    consent: /^أؤكد أن/,
    results: /النتائج/,
    email: "البريد",
    fallback: /أرسل بالبريد لمن لم تصله/,
    partial: "أرسل لبعض الضيوف",
    failed: "تعذر",
    cancelled: "ألغي",
    cancel: "إلغاء",
    zero: /أكد الحضور: لا ضيوف، واعتذر: لا ضيوف/,
    allotted: "خصص لكم مقعد واحد",
    attend: "سأحضر",
    change: "تغيير الرد",
    fewer: "إنقاص",
    more: "زيادة",
    allEligible: "كل الضيوف المؤهلين",
    auto: "تلقائي",
    invite: "دعوة الضيوف الجدد",
    also: /ادع أيضا/,
    template: "قالب واتساب للدعوة والتذكير",
    saveRules: "حفظ القواعد",
    title: "العنوان",
    place: "المكان",
    line: "سطر الدعوة",
    save: "احفظ التصميم",
    session: "الجلسة",
    prepare: "جهّز ملف PDF",
    prepareHint: /سيظهر زر التنزيل/,
    eventName: "أمسية اختبار",
    stopOld: "أوقف الرابط القديم وأرسل رابطا جديدا",
    oldWhy: /من وصله الرابط القديم ما زال يستطيع فتحه/,
    oldStopped: "توقف الرابط القديم",
    strayReplies: "ردود لا تخص أي ضيف",
  },
  en: {
    one: "1 guest",
    two: "2 guests",
    noGuests: "No guests",
    consent: /^I confirm that/,
    results: /Results/,
    email: "Email",
    fallback: /Send by email to those it did not reach/,
    partial: "Partially sent",
    failed: "Failed",
    cancelled: "Cancelled",
    cancel: "Cancel",
    zero: /Answered: none attending, none declined/,
    allotted: "One seat is reserved for you",
    attend: "I will attend",
    change: "Change my answer",
    fewer: "Fewer",
    more: "More",
    allEligible: "All eligible guests",
    auto: "Automatic",
    invite: "Invite new guests",
    also: /Also invite everyone/,
    template: "WhatsApp template for invitations and reminders",
    saveRules: "Save the rules",
    title: "Title",
    place: "Place",
    line: "Invitation line",
    save: "Save the design",
    session: "Session",
    prepare: "Prepare the PDF",
    prepareHint: /Download appears/,
    eventName: "Test evening",
    stopOld: "Stop the old link and send a new one",
    oldWhy: /Whoever got the old link can still open it/,
    oldStopped: "Old link stopped",
    strayReplies: "Replies that belong to no guest",
  },
};
const tpl = { name: "protocol_invitation_test", language: "ar" };
const day = new Date(Date.now() + 10 * 86400_000).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const { check, end } = proofs();

async function until(read) {
  for (let i = 0; i < 40; i++) {
    const found = await read();
    if (found) return found;
    await sleep(500);
  }
  return null;
}

async function run(browser, engine, lang, index) {
  const w = words[lang];
  const label = `${engine}-${lang}`;
  const opts = { ...DEVICE_OF[engine], timezoneId: "Asia/Riyadh" };
  const ctx = await browser.newContext(opts);
  const guestCtx = await browser.newContext(opts);
  const problems = [];
  await ctx.addCookies(seed.sessions.admin.map((cookie) => ({ ...cookie, url: base })));
  await ctx.addInitScript((locale) => {
    localStorage.setItem("protocol:lang", locale);
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    window.cardDates = [];
    CanvasRenderingContext2D.prototype.fillText = function (value, ...rest) {
      if (String(value).includes(" · ") && /\d{4}/.test(value)) window.cardDates.push(value);
      return fillText.call(this, value, ...rest);
    };
  }, lang);
  await guestCtx.addInitScript((locale) => localStorage.setItem("answer:lang", locale), lang);
  const page = await ctx.newPage();
  const guestPage = await guestCtx.newPage();
  for (const p of [page, guestPage]) {
    p.setDefaultTimeout(12_000);
    watchErrors(p, problems);
  }
  const see = (ok, what) => check(ok, `${label} ${what}`);
  const shot = (name, subject = page) => snap(subject, `${label}-${name}`, true);
  const request = async (method, route, data) => {
    const r = await ctx.request.fetch(base + route, { method, data, headers: { origin: base } });
    const json = await r.json().catch(() => null);
    if (!r.ok()) throw new Error(`${method} ${route.split("/").at(-1)} returned ${r.status()} (${json?.error ?? "unknown"})`);
    return json;
  };
  const event = async (suffix) => {
    const made = await request("POST", "/api/events", {
      nameAr: `أمسية اختبار ${suffix}`,
      nameEn: `Test evening ${suffix}`,
      startsOn: day,
      venue: "قاعة تجريبية",
    });
    return `/api/events/${made.id}`;
  };
  const open = (e, route) => page.goto(base + e.replace("/api/events", "/e") + "/" + route, { waitUntil: "domcontentloaded" });
  const add = async (e, suffix, extra) => (await request("POST", e + "/guests", { name: `ضيف تجريبي ${suffix}`, ...extra })).guest;
  const outbox = async (find) => (await request("GET", "/api/check/outbox")).outbox.find(find);
  const repliesArriveAt = (await outbox((m) => m.setWebhook)).setWebhook;
  const consent = page.locator(".check.consent");
  const byText = (text) => page.getByText(text, { exact: true });
  const phoneBase = 2000 + (parseInt(seed.run, 36) % 600) * 10;
  const phone = `052099${phoneBase + index}`;
  const email = `invmore-${index}-${seed.run}@check.example`;

  try {
    const e = await event(label);
    const morning = (await request("POST", e + "/sessions", { name: "Morning", startsAt: "10:00" })).sessions.find(
      (s) => s.name === "Morning",
    );
    const ok = await add(e, "1", { phone, seats: 2, sessionId: morning.id });
    const rescue = await add(e, "2", { phone: "0520990599", email, sessionId: morning.id });
    const noMail = await add(e, "3", { phone: "0520990596" });
    await request("POST", e + "/consent", { accepted: true });
    await request("POST", e + "/invitations", { channel: "whatsapp", guestIds: [ok.id, rescue.id, noMail.id], template: tpl });
    const sent = await until(() => outbox((m) => m.channel === "whatsapp" && m.to === "966" + phone.slice(1) && m.result?.ok));
    const answerUrl = JSON.stringify(sent).match(/http:\/\/127\.0\.0\.1:\d+\/a\/[A-Za-z0-9_-]+/)?.[0];
    if (!answerUrl) throw new Error("fake WhatsApp delivery has no answer link");
    await guestPage.goto(answerUrl, { waitUntil: "domcontentloaded" });
    await guestPage.getByRole("button", { name: w.attend, exact: true }).waitFor();
    await request("PATCH", "/api/guests/" + ok.id, { version: ok.version, changes: { seats: 1 } });
    const refused = await guestCtx.request.post(answerUrl.replace("/a/", "/api/answer/"), {
      data: { answer: "attend", seats: 2 },
      headers: { origin: base },
    });
    see(refused.status() === 400 && (await refused.json()).error === "seats_out_of_range", "stale confirmation is refused");
    await guestPage.reload();
    await guestPage.getByText(w.allotted, { exact: true }).waitFor();
    await shot("current-allotment", guestPage);
    await guestPage.getByRole("button", { name: w.attend, exact: true }).click();
    see(
      await until(async () =>
        (await request("GET", e + "/guests")).guests.find((g) => g.id === ok.id && g.status === "confirmed" && g.seats === 1),
      ),
      "the guest confirms one seat",
    );

    await open(e, "invitations");
    await consent.locator("input:enabled").waitFor();
    see(w.consent.test(await consent.innerText()), "manual consent uses the app language");
    await page.getByRole("button", { name: w.email, exact: true }).click();
    see(
      /ديسمبر|يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر/.test(await page.locator(".mail").innerText()) &&
        (await page.locator(".mail").innerText()).includes("10:00"),
      "email preview shows the date in words and the session time",
    );
    await shot("email-preview");
    await page.locator(".outside summary").click();
    const download = page.locator(".snd-download");
    const fits = await download.evaluate((button) => {
      const text = button.querySelector("span").getBoundingClientRect();
      const bounds = button.getBoundingClientRect();
      return (
        text.left - bounds.left > 10 &&
        bounds.right - text.right > 10 &&
        button.querySelector("path").getAttribute("d").startsWith("M12 4v12")
      );
    });
    see(fits, "sender download has padding and a down arrow");
    await shot("sender-sheet");

    const results = page.getByRole("tab", { name: w.results });
    await results.click();
    const fallback = page.getByRole("button", { name: w.fallback });
    await fallback.waitFor();
    see((await fallback.innerText()).includes(lang === "ar" ? w.one : "(1)"), "fallback counts one email-eligible guest");
    await byText(w.partial).waitFor({ timeout: 22_000 });
    see(await byText(w.partial).isVisible(), "mixed batch reports partial success");
    see(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      "the Results summary with both follow-up buttons stays inside the page",
    );
    await shot("partial-batch");
    await fallback.click();
    see((await page.locator(".sendto-line b").first().innerText()).includes(w.one), "the opened form can send to the same count");
    await consent.locator("input").check();
    await page.locator(".sendwhen .btn.primary").click();
    const letter = await until(() => outbox((m) => m.channel === "email" && m.to === email && m.result?.ok));
    see(
      letter?.lines.some((line) => line.includes("10:00") && line.includes("الساعة") && !line.includes(day)),
      "the fake sender receives the same written date and time",
    );
    see(await until(async () => (await fallback.count()) === 0), "fallback disappears once the eligible guest gets email");

    const future = Date.now() + 2 * 3600_000;
    await request("POST", e + "/reminders", { channel: "email", guestIds: [ok.id, rescue.id], runAt: future });
    await results.click();
    const cancel = page.locator(".sendlog").getByRole("button", { name: w.cancel, exact: true });
    await cancel.waitFor({ timeout: 22_000 });
    const plannedTime = (await cancel.locator("..").innerText()).split(" · ")[0];
    await cancel.click();
    const cancelled = page.locator(".sendlog li", { has: byText(w.cancelled) });
    await cancelled.waitFor();
    see(
      (await cancelled.innerText()).includes(w.two) && (await cancelled.innerText()).includes(plannedTime),
      "cancellation keeps the intended audience size and time",
    );
    await shot("cancelled-schedule");
    await request("POST", e + "/reminders", { channel: "email", runAt: future + 3600_000 });
    await cancel.waitFor({ timeout: 22_000 });
    const before = await cancel.locator("../..").innerText();
    await cancel.click();
    await until(async () => (await cancelled.count()) === 2);
    const all = await cancelled.first().innerText();
    see(before.includes(w.allEligible) && all.includes(w.allEligible), "cancelling an all-eligible reminder keeps its audience label");
    await shot("cancelled-all-eligible");

    const findGuest = async () => (await request("GET", e + "/guests")).guests.find((g) => g.id === ok.id);
    const confirmed = await findGuest();
    await request("PATCH", "/api/guests/" + ok.id, { version: confirmed.version, changes: { seats: 4 } });
    const answerButton = (name) => guestPage.getByRole("button", { name, exact: true });
    const editAttendance = async () => {
      await answerButton(w.change).click();
      await answerButton(w.more).waitFor();
    };
    await guestPage.reload();
    await editAttendance();
    await answerButton(w.fewer).click();
    await answerButton(w.fewer).click();
    await answerButton(w.attend).click();
    see(await until(async () => (await findGuest()).seats === 2), "an existing link accepts fewer than the team's raised allotment");
    await editAttendance();
    see(await answerButton(w.more).isEnabled(), "confirming fewer seats keeps the allowance in the open page");
    await guestPage.reload();
    await editAttendance();
    const canReturn = await answerButton(w.more).isEnabled();
    see(canReturn, "the guest can return to the allotment after reopening the link");
    if (canReturn) {
      await answerButton(w.more).click();
      await answerButton(w.more).click();
      see(
        (await guestPage.locator(".stepper output").innerText()) === "4" && (await answerButton(w.more).isDisabled()),
        "the stepper stops at the team's raised allotment",
      );
      await shot("back-to-allotment", guestPage);
      await answerButton(w.attend).click();
      see(await until(async () => (await findGuest()).seats === 4), "the guest can confirm the full allotment again");

      await editAttendance();
      await answerButton(w.fewer).click();
      await answerButton(w.fewer).click();
      await answerButton(w.attend).click();
      await until(async () => (await findGuest()).seats === 2);
      const revoked = await request("POST", "/api/guests/" + ok.id + "/answer-links/revoke", {});
      see(
        revoked.revoked === 1 && (await guestCtx.request.get(answerUrl.replace("/a/", "/api/answer/"))).status() === 404,
        "the old link stops working after the team revokes it",
      );
      const replacement = await request("POST", e + "/card/links", { guestIds: [ok.id] });
      await guestPage.goto(replacement.links[ok.id], { waitUntil: "domcontentloaded" });
      await editAttendance();
      await answerButton(w.more).click();
      await answerButton(w.more).click();
      see(
        (await guestPage.locator(".stepper output").innerText()) === "4" && (await answerButton(w.more).isDisabled()),
        "the replacement card link inherits the allotment after revocation",
      );
      await shot("after-link-reissue", guestPage);
    }

    const mailOnly = await event("mail-" + label);
    const failedMail = await add(mailOnly, "1", { email: `invmore-${label}-0599@check.example` });
    await request("POST", mailOnly + "/consent", { accepted: true });
    await request("POST", mailOnly + "/invitations", { channel: "email", guestIds: [failedMail.id] });
    await open(mailOnly, "invitations");
    await results.click();
    await page.locator(".sendlog li .ms", { hasText: w.failed }).waitFor({ timeout: 22_000 });
    see(await page.locator(".sendlog li .ms", { hasText: w.failed }).isVisible(), "a fully refused batch reports failure");
    see((await fallback.count()) === 0, "an email failure does not offer email fallback");
    see(await page.getByText(w.zero).isVisible(), "the Results summary spells out no answers");
    await shot("failed-email-batch");
    await shot("zero-results");
  } catch (e) {
    see(false, `invitation flow: ${String(e.message).split("\n")[0]}`);
  }

  try {
    const e = await event("old-link-" + label);
    const wrong = `052098${phoneBase + index}`;
    const right = `052097${phoneBase + index}`;
    const guest = await add(e, "1", { phone: wrong });
    await request("POST", e + "/consent", { accepted: true });
    await request("POST", e + "/invitations", { channel: "whatsapp", guestIds: [guest.id], template: tpl });
    const linkTo = async (phone) => {
      const message = await until(() => outbox((m) => m.channel === "whatsapp" && m.to === "966" + phone.slice(1) && m.result?.ok));
      return JSON.stringify(message).match(/http:\/\/127\.0\.0\.1:\d+\/a\/[A-Za-z0-9_-]+/)?.[0];
    };
    const opens = async (link) => (await guestCtx.request.get(link.replace("/a/", "/api/answer/"))).status();
    const oldLink = await linkTo(wrong);
    const current = async () => (await request("GET", e + "/guests")).guests.find((g) => g.id === guest.id);
    const offer = page.getByRole("button", { name: w.stopOld, exact: true });

    await request("PATCH", "/api/guests/" + guest.id, {
      version: (await current()).version,
      changes: { email: `old-link-${index}-${seed.run}@check.example` },
    });
    const openGuest = () => open(e, `?guest=${guest.id}`);
    await openGuest();
    await page.locator(".msgpanel .sendlog li").waitFor();
    see((await offer.count()) === 0, "an email added beside the number offers nothing to stop");
    await request("PATCH", "/api/guests/" + guest.id, { version: (await current()).version, changes: { phone: right } });
    await openGuest();
    await offer.waitFor({ timeout: 22_000 });
    see(await page.getByText(w.oldWhy).isVisible(), "a corrected number says in one sentence that the old link still opens");
    see((await opens(oldLink)) === 200, "nothing stops until a person says so");
    await offer.scrollIntoViewIfNeeded();
    await shot("old-link-offer");
    await offer.click();
    await consent.locator("input:enabled").waitFor();
    see((await opens(oldLink)) === 404, "the button closes the page the wrong number held");
    await shot("old-link-send");
    await consent.locator("input").check();
    await page.locator("dialog .btn.primary, [role=dialog] .btn.primary").last().click();
    see((await opens((await linkTo(right)) ?? oldLink)) === 200, "the corrected number gets a link of its own");
    await openGuest();
    await page.locator(".msgpanel .sendlog li").nth(1).waitFor();
    see(
      (await page.locator(".msgpanel .sendlog").getByText(w.oldStopped).count()) === 1 && (await offer.count()) === 0,
      "the guest's messages mark the stopped one, and the offer is gone",
    );
    await shot("old-link-done");
    const text = { from: "966" + wrong.slice(1), id: `wamid.${guest.id}`, timestamp: "1", type: "text", text: { body: "من أنتم" } };
    const heard = await guestCtx.request.post(repliesArriveAt, {
      data: { object: "whatsapp_business_account", entry: [{ id: "WABA", changes: [{ field: "messages", value: { messages: [text] } }] }] },
    });
    await open(e, "invitations");
    await page.getByRole("tab", { name: w.results }).click();
    await page.getByText(w.strayReplies).waitFor({ timeout: 22_000 });
    see(
      heard.ok() && (await page.locator(".sendlog .reply").count()) === 1 && (await current()).needsCall === false,
      "a text from the old number shows under Results as nobody's, and the guest needs no call",
    );
    see((await page.locator(".sendlog .reply").innerText()).includes(`•••• ${wrong.slice(-4)}`), "the last four digits show who wrote");
    await shot("old-link-stray-reply");
  } catch (e) {
    see(false, `old link flow: ${String(e.message).split("\n")[0]}`);
    await shot("old-link-went");
  }

  try {
    const auto = await event("auto-" + label);
    const autoPhone = `052099${phoneBase + 5 + index}`;
    await add(auto, "1", { phone: autoPhone });
    await open(auto, "invitations");
    await page.getByRole("tab", { name: w.auto }).click();
    const card = page.locator("[data-testid=auto-card]");
    await card.locator(".switch", { hasText: w.invite }).locator("input").check();
    await card.getByText(w.also).click();
    const template = card.locator(".field", { hasText: w.template }).locator("select");
    see(await until(async () => (await template.inputValue()) === tpl.name + "|ar"), "approved template is selected by default");
    see(w.consent.test(await consent.innerText()), "automatic consent uses the app language");
    await card
      .locator("details", { has: page.locator(".field", { hasText: w.template }) })
      .locator("summary")
      .click();
    await shot("approved-template");
    await shot("automatic-consent");
    await consent.locator("input").check();
    await card.getByRole("button", { name: w.saveRules }).click();
    see(await until(async () => (await request("GET", auto + "/auto")).config.template?.name === tpl.name), "the default is saved");
    await ctx.request.get(base + "/cdn-cgi/local/scheduled?cron=" + encodeURIComponent("*/5 * * * *"));
    see(
      await until(() => outbox((m) => m.channel === "whatsapp" && m.to === "966" + autoPhone.slice(1) && m.result?.ok)),
      "the cron sends a phone-only guest a fake WhatsApp invitation",
    );
  } catch (e) {
    see(false, `automatic flow: ${String(e.message).split("\n")[0]}`);
    await shot("automatic-send-went");
  }

  try {
    const e = await event("cards-" + label);
    await request("POST", e + "/sessions", { name: "Morning", startsAt: "10:00" });
    const sessions = (await request("POST", e + "/sessions", { name: "Evening", startsAt: "19:30" })).sessions;
    await open(e, "cards");
    await page.locator(".sx-pdfline").waitFor();
    see(
      (await page.locator(".sx-pdfline").getByText(w.noGuests, { exact: true }).isVisible()) &&
        (await page.locator(".sx-pdfline small").count()) === 0,
      "empty audience has no PDF count",
    );
    await shot("empty-cards");
    for (const session of sessions) await add(e, session.name, { status: "confirmed", sessionId: session.id });
    await open(e, "card");
    await page.locator(".sx-cardcv").waitFor();
    const fieldsOf = (group) => page.locator(".sx-groups button").nth(group).click();
    await fieldsOf(CARD_WORDING);
    const title = await page.getByLabel(w.title, { exact: true }).inputValue();
    await page.getByLabel(w.line, { exact: true }).fill("يسعدنا حضوركم");
    await fieldsOf(CARD_WHEN);
    see(
      title.startsWith("أمسية اختبار") &&
        (await page.getByLabel(w.place, { exact: true }).inputValue()) === "قاعة تجريبية" &&
        (await page.locator('input[type="date"]').inputValue()) === day &&
        (await page.locator('input[type="time"]').inputValue()) === "10:00",
      "a fresh design takes its fields from the event",
    );
    await shot("designer-defaults");
    await page.locator('input[type="time"]').fill("18:00");
    await page.getByRole("button", { name: w.save }).click();
    await until(async () => (await request("GET", e + "/card")).card.layout.time === "18:00");
    await open(e, "cards");
    const prepare = page.getByRole("button", { name: w.prepare });
    await prepare.waitFor();
    see(await page.getByText(w.prepareHint).isVisible(), "the PDF explains the prepare and download steps");
    const downloadCards = async (suffix) => {
      await page.evaluate(() => {
        window.cardDates = [];
      });
      await prepare.click();
      const link = page.locator(".sx-file a[download]");
      const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
      const file = path.join(out, `cards-${label}-${suffix}.pdf`);
      await download.saveAs(file);
      const pdf = fs.readFileSync(file).toString("latin1");
      const times = [...pdf.matchAll(/calendar\.google\.com[^)]*dates=([^&)]*)/g)].map((m) =>
        decodeURIComponent(m[1]).split("/")[0].slice(9),
      );
      return {
        file,
        times,
        name: download.suggestedFilename().normalize("NFC"),
        text: await page.evaluate(() => window.cardDates.join(" ")),
      };
    };
    const all = await downloadCards("all");
    see(
      all.times.sort().join(",") === "070000Z,163000Z" && all.text.includes("10:00") && all.text.includes("7:30"),
      "the mixed PDF prints and links each session time",
    );
    await page.getByLabel(w.session, { exact: true }).selectOption(sessions.find((s) => s.name === "Morning").id);
    const morning = await downloadCards("morning");
    see(
      morning.times.join(",") === "070000Z" && morning.text.includes("10:00") && !morning.text.includes("7:30"),
      "the filtered PDF prints and links the selected session time",
    );
    see(
      morning.name.includes(w.eventName.replace(" ", "-")) && morning.name.includes("Morning") && morning.name !== all.name,
      "downloads name the event and selected session",
    );
    execFileSync("pdftoppm", ["-png", "-r", "75", "-singlefile", morning.file, path.join(out, `${label}-morning-pdf`)]);
    await shot("named-download");
  } catch (e) {
    see(false, `cards flow: ${String(e.message).split("\n")[0]}`);
  }
  see(problems.length === 0, "no page errors");
  await Promise.all([ctx.close(), guestCtx.close()]);
}

(async () => {
  let index = 0;
  for (const engine of ["chromium", "webkit"]) {
    const browser = await playwright[engine].launch();
    try {
      for (const lang of ["ar", "en"]) await run(browser, engine, lang, index++);
    } finally {
      await browser.close();
    }
  }
  end();
})().catch((e) => {
  check(false, "invitations walk stopped", e.message);
  end();
});
