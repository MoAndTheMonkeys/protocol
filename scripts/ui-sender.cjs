const fs = require("node:fs");
const path = require("node:path");
const { playwright, openContext, outDir, readSeed, shooter, watchErrors } = require("./lib/browser.cjs");
const { localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { pickFromMenu } = require("./lib/guests.cjs");

const out = outDir(process.argv[2]);
const seed = readSeed();
const BASE = localBase(seed.base);
const shot = shooter(out);
const problems = [];
const { check: record, end } = proofs();
const maskNumbers = (text, limit) =>
  String(text)
    .replace(/\d{7,}/g, (m) => "x".repeat(m.length - 4) + m.slice(-4))
    .slice(0, limit);
const check = (ok, what, detail = "") => record(ok, what, detail && maskNumbers(detail, 200));
const E = seed.event;
const G = seed.guests;

async function open(browser, who, lang) {
  const ctx = await openContext(browser, {
    lang,
    base: BASE,
    cookies: seed.sessions[who],
    pinLanguage: lang === "en",
    acceptDownloads: true,
  });
  const page = await ctx.newPage();
  watchErrors(page, problems, `${who}/${lang}`);
  page.on("console", (m) => {
    if (m.type() === "error" && !/status of 4\d\d|Refused to apply a stylesheet/.test(m.text()))
      problems.push(`${who}/${lang} console: ${m.text().slice(0, 160)}`);
  });
  return { ctx, page };
}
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

const L = {
  ar: {
    card: "عبر جهة إرسال خارجية",
    all: "الكل",
    change: "تغيير",
    stopped: "طلبوا إيقاف الرسائل",
    noPhone: "بلا رقم جوال صالح",
    english: "English",
    download: "تنزيل ملف جهة الإرسال",
    exported: "صُدّر ملف جهة الإرسال",
    results: "النتائج",
    prepared: "أُعدّ ولم يُسلَّم بعد",
    handOff: "سُلّم لجهة الإرسال",
    cancel: "إلغاء هذا التصدير",
    handedToast: "سُجّل تسليم الملف لجهة الإرسال",
    cancelled: "ألغي التصدير",
    cancelledToast: "ألغي التصدير وأوقفت روابط الرد فيه",
    cancelTheRest: "إلغاء دعوات البقية",
    oneAnswered: "وصل رد ضيف واحد من هذا الملف",
    restCancelledToast: "ألغيت دعوة ضيف واحد وأوقف رابط الرد فيها. بقيت دعوة ضيف واحد لأن الرد وصل.",
    oneKept: "بقيت دعوة ضيف واحد لأن الرد وصل قبل الإلغاء.",
    notHandedOver: "في ملف لم يُسلَّم",
    notInvitedYet: "لم يدع بعد",
    toWhom: "إلى من؟",
    heldByTheSheet: "استثنينا من هم في ملف لجهة الإرسال لم يُسلَّم بعد (7 ضيوف). ألغ ذلك الملف لدعوتهم بطريقة أخرى.",
    namesOfTwo: "عرض الأسماء واستثناء بعضهم (ضيفان)",
    sendToNobody: "أرسل إلى الضيوف (لا ضيوف)",
    automatic: "تلقائي",
    inviteNewGuests: "دعوة الضيوف الجدد",
    alsoInvite: "ادع أيضا من لم يدع بعد",
    alsoInviteTwo: "ادع أيضا من لم يدع بعد (ضيفان)",
    newSend: "إرسال جديد",
    selectToInvite: "تحديد للدعوة",
    selectNotInvited: "من لم يدع",
    selectedSeven: "محدد: 7 ضيوف",
    sendInvite: "إرسال دعوة",
    cancelWord: "إلغاء",
    remind: "ذكّر من لم يجب",
    sentOutside: "أرسلت عبر جهة خارجية",
    importLink: "استيراد ردود جهة الإرسال",
    title: "ردود جهة الإرسال",
    groups: { change: "سيتغير", conflict: "تعارض", unclear: "غير واضح", not_found: "غير موجود" },
    tick: "اعتمد رد جهة الإرسال",
    save: "احفظ:",
    doneTitle: "حفظت الردود",
    undo: "تراجع عن هذا الاستيراد",
    needsCall: "يحتاج اتصالا",
    flagNote: "سيعلم «يحتاج اتصالا»",
    teachConfirm: "تأكيدا",
    words: "كلمات الرد",
  },
  en: {
    card: "Through an outside sender",
    all: "All",
    change: "Change",
    stopped: "asked to stop messages",
    noPhone: "without a usable mobile number",
    english: "English",
    download: "Download the sender's sheet",
    exported: "Sender's sheet exported",
    results: "Results",
    prepared: "Prepared, not handed over yet",
    handOff: "Handed to the sender",
    cancel: "Cancel this export",
    handedToast: "The handoff to the sender is recorded",
    cancelled: "Export cancelled",
    cancelledToast: "The export is cancelled and its answer links no longer work",
    cancelTheRest: "Cancel the other invitations",
    oneAnswered: "An answer came back from 1 guest of this sheet",
    restCancelledToast:
      "Cancelled for 1 guest, and their answer links no longer work. The invitation of 1 guest stays: their answer came back.",
    oneKept: "The invitation of 1 guest stays: their answer came back before the cancel.",
    notHandedOver: "In a sheet not handed over",
    remind: "Remind those who did not answer",
    sentOutside: "Sent through an outside sender",
    importLink: "Import the sender's answers",
    title: "Answers from the outside sender",
    groups: { change: "Will change", conflict: "Conflict", unclear: "Unclear", not_found: "Not found" },
    tick: "Take the sender's answer",
    save: "Save:",
    doneTitle: "Answers saved",
    undo: "Undo this import",
    needsCall: "Needs a call",
    flagNote: "Will be marked",
    teachConfirm: "Confirmed",
    words: "Answer words",
  },
};

async function openCard(page, T) {
  const card = page.locator("details.outside");
  await card.getByRole("heading", { name: T.card }).waitFor({ timeout: 20000 });
  if (!(await card.evaluate((el) => el.open))) await card.locator("summary").click();
  return card;
}

async function exportCard(page, lang) {
  const T = L[lang];
  await page.goto(`${BASE}/e/${E}/invitations`);
  await page.getByRole("heading", { name: T.card }).waitFor({ timeout: 20000 });
  const dir = await page.locator("html").getAttribute("dir");
  check(
    dir === (lang === "en" ? "ltr" : "rtl"),
    `${lang}: the Invitations page reads ${lang === "en" ? "left to right" : "right to left"}`,
    dir,
  );
  await page.locator(".sendto").getByRole("button", { name: T.change, exact: true }).click();
  await page.getByRole("button", { name: T.all, exact: true }).first().click();
  const card = await openCard(page, T);
  await card.scrollIntoViewIfNeeded();
  const inFile = await card.locator(".sendto-line b").textContent();
  check(
    inFile === (lang === "ar" ? "في الملف: 7 ضيوف" : "In the sheet: 7 guests"),
    `${lang}: the sender card counts 7 guests in the sheet (no number and "do not message" left out)`,
    inFile,
  );
  check(
    (await card.getByText(T.stopped).isVisible()) && (await card.getByText(T.noPhone).isVisible()),
    `${lang}: it says who is left out and why`,
  );
  if (lang === "en") await card.getByRole("button", { name: T.english, exact: true }).click();
  await shot(page, `${lang}-01-export-card.png`);
  const [dl] = await Promise.all([
    page.waitForEvent("download", { timeout: 20000 }),
    page.getByText(T.exported).waitFor({ timeout: 20000 }),
    card.getByRole("button", { name: new RegExp(T.download) }).click(),
  ]);
  const file = path.join(out, `${lang}-export-${lang}-headers.xlsx`);
  await dl.saveAs(file);
  check(
    fs.statSync(file).size > 1000 && /^sender-.*\.xlsx$/.test(dl.suggestedFilename()),
    `${lang}: the sender's sheet downloads as an Excel file`,
    dl.suggestedFilename(),
  );
  check(true, `${lang}: a notice confirms the export`);
  const made = card.locator(".sendlog li").first();
  await made.getByText(T.prepared).waitFor({ timeout: 15000 });
  check(
    (await made.getByRole("button", { name: T.handOff, exact: true }).isVisible()) &&
      (await made.getByRole("button", { name: T.cancel, exact: true }).isVisible()),
    `${lang}: the new export reads "${T.prepared}" and offers "${T.handOff}" and "${T.cancel}"`,
  );
  await made.scrollIntoViewIfNeeded();
  await shot(page, `${lang}-02-exported-prepared.png`);
  return card;
}

async function theSheetHoldsItsGuests(page) {
  const T = L.ar;
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("button", { name: T.notInvitedYet, exact: true }).click();
  const who = page.locator("section.sendto", { has: page.getByRole("heading", { name: T.toWhom }) });
  const note = who.getByText(T.heldByTheSheet);
  await note.waitFor({ timeout: 15000 });
  const willGet = await who.locator(".sendto-line b").textContent();
  const leftOut = await who.locator(".sendto-out").textContent();
  check(
    willGet === "لا ضيوف" && leftOut.endsWith(": 9 ضيوف"),
    "ar: with a sheet not handed over, the not invited audience sends to none of its 7 guests, and says why and what to do",
    `${willGet} / ${leftOut}`,
  );
  check(
    await who.getByRole("button", { name: T.namesOfTwo, exact: true }).isVisible(),
    "ar: the names to choose from are the two guests no sheet holds",
  );
  check(await page.getByRole("button", { name: T.sendToNobody }).isDisabled(), "ar: the send button counts nobody and is off");
  await page.getByText(T.exported).waitFor({ state: "hidden", timeout: 15000 });
  await who.scrollIntoViewIfNeeded();
  await shot(page, "ar-02-send-step-held-by-sheet.png");

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("tab", { name: T.automatic }).click();
  const rules = page.locator("[data-testid=auto-card]");
  const inviteRule = rules.locator(".switch", { hasText: T.inviteNewGuests }).locator("input");
  await inviteRule.check();
  const offer = rules.locator("label.check", { hasText: T.alsoInvite });
  await offer.waitFor({ timeout: 15000 });
  check(
    (await offer.innerText()).trim() === T.alsoInviteTwo,
    "ar: automatic sending offers to invite the two guests no sheet holds, not the sheet's seven",
    await offer.innerText(),
  );
  await inviteRule.uncheck();

  await page.goto(`${BASE}/e/${E}`);
  await page.getByText(G.g1.name).first().waitFor({ timeout: 20000 });
  await pickFromMenu(page, T.selectToInvite);
  const selecting = page.locator(".selectline");
  await selecting.getByRole("button", { name: T.selectNotInvited, exact: true }).click();
  await page.waitForTimeout(400);
  check((await page.locator(".selbar").count()) === 0, "ar: on the guest list, selecting the not invited takes no guest of the sheet");
  await selecting.getByRole("button", { name: T.all, exact: true }).click();
  const picked = page.locator(".selbar");
  await picked.getByText(T.selectedSeven).waitFor({ timeout: 15000 });
  await picked.getByRole("button", { name: T.sendInvite }).click();
  const sendSheet = page.getByRole("dialog");
  await sendSheet.getByText(T.heldByTheSheet).waitFor({ timeout: 15000 });
  check(
    await sendSheet.getByRole("button", { name: T.sendToNobody }).isVisible(),
    "ar: the sheet's guests picked by hand are left out of the send, with the same note, and the send button counts nobody",
  );
  await shot(page, "ar-02-picked-by-hand-held-by-sheet.png");
  await sendSheet.getByRole("button", { name: T.cancelWord, exact: true }).click();
  await selecting.getByRole("button", { name: T.cancelWord, exact: true }).click();
  await page.goto(`${BASE}/e/${E}/invitations`);
  await page.getByRole("heading", { name: T.card }).waitFor({ timeout: 20000 });
}

async function resultsTab(page, lang, who) {
  const T = L[lang];
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("tab", { name: new RegExp(T.results) }).click();
  await page.getByText(T.notHandedOver).first().waitFor({ timeout: 15000 });
  check(
    (await page.getByText(T.notHandedOver).count()) >= 6 && (await page.getByText(T.sentOutside).count()) === 0,
    `${lang}: before the handoff the results read "${T.notHandedOver}", and nobody as sent`,
    `${await page.getByText(T.notHandedOver).count()} / ${await page.getByText(T.sentOutside).count()}`,
  );
  check(
    (await page.getByRole("button", { name: new RegExp(T.remind) }).count()) === 0,
    `${lang}: nobody is offered for a reminder while the sheet is only prepared`,
  );
  await shot(page, `${lang}-03-results-prepared.png`, true);
  const exported = page.locator(".sendlog li", { hasText: T.prepared }).first();
  await exported.scrollIntoViewIfNeeded();
  await exported.getByRole("button", { name: T.handOff, exact: true }).click();
  await page.getByText(T.handedToast).waitFor({ timeout: 15000 });
  await page.locator(".sendlog li", { hasText: T.prepared }).first().waitFor({ state: "hidden", timeout: 15000 });
  const handed = page.locator(".sendlog li", { hasText: seed.names[who] }).filter({ hasText: T.handOff }).first();
  await handed.waitFor({ timeout: 15000 });
  check(
    (await handed.getByRole("button").count()) === 0,
    `${lang}: after the tap the export reads "${T.handOff}" with who confirmed it, and offers no action`,
    (await handed.textContent()) ?? "",
  );
  await page.getByText(T.handedToast).waitFor({ state: "hidden", timeout: 15000 });
  await handed.scrollIntoViewIfNeeded();
  await shot(page, `${lang}-03-results-handed-off.png`);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByText(T.sentOutside).first().waitFor({ timeout: 15000 });
  check(
    await page.getByRole("button", { name: new RegExp(T.remind) }).isEnabled(),
    `${lang}: once handed off, the guests who did not answer are offered for a reminder`,
  );
  check(
    (await page.getByText(T.sentOutside).count()) >= 6,
    `${lang}: the results show "${T.sentOutside}"`,
    String(await page.getByText(T.sentOutside).count()),
  );
  check(await page.getByRole("link", { name: T.importLink }).isVisible(), `${lang}: the results link to the answers import`);
  await shot(page, `${lang}-03-results.png`);
  await page.goto(`${BASE}/e/${E}`);
  await page.getByText(G.g1.name).first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);
  check(
    (await page.getByText(T.sentOutside).count()) >= 1,
    `${lang}: the guest list shows the message state`,
    String(await page.getByText(T.sentOutside).count()),
  );
  await shot(page, `${lang}-04-guest-list-sent.png`);
}

async function partlyAnsweredExport(browser, who, lang, [answers, waits]) {
  const { ctx, page } = await open(browser, who, lang);
  const T = L[lang];
  await page.goto(`${BASE}/e/${E}/invitations`);
  await page.getByRole("heading", { name: T.card }).waitFor({ timeout: 20000 });
  const made = await api(page, "POST", `/api/events/${E}/sender-export`, { guestIds: [answers.id, waits.id], links: true, lang });
  const token = made.data?.rows?.[0]?.link?.split("/a/")[1];
  const answered = await fetch(`${BASE}/api/answer/${token}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ answer: "attend" }),
  });
  check(made.status === 201 && answered.status === 200, `${lang}: a sheet of two guests is made and one of them answers from the link`);
  await page.goto(`${BASE}/e/${E}/invitations`);
  const card = await openCard(page, T);
  const line = card.locator(".sendlog li").first();
  await line.getByText(T.oneAnswered).waitFor({ timeout: 20000 });
  check(
    (await line.getByRole("button", { name: T.handOff, exact: true }).isVisible()) &&
      (await line.getByRole("button", { name: T.cancelTheRest, exact: true }).isVisible()) &&
      (await line.getByText(T.prepared).isVisible()),
    `${lang}: an export with one answer back says so, still reads "${T.prepared}", and offers "${T.handOff}" and "${T.cancelTheRest}"`,
    (await line.textContent()) ?? "",
  );
  await line.scrollIntoViewIfNeeded();
  await shot(page, `${lang}-04-export-partly-answered.png`);
  await line.getByRole("button", { name: T.cancelTheRest, exact: true }).click();
  await page.getByText(T.restCancelledToast).waitFor({ timeout: 15000 });
  await line.getByText(T.oneKept).waitFor({ timeout: 15000 });
  check(
    (await line.getByText(T.cancelled).isVisible()) && (await line.getByRole("button").count()) === 0,
    `${lang}: after the cancel the export reads "${T.cancelled}", says whose invitation stays, and offers no action`,
    (await line.textContent()) ?? "",
  );
  const left = ((await api(page, "GET", `/api/events/${E}/messages`)).data?.messages ?? []).filter(
    (m) => m.channel === "outside" && m.batchId === made.data?.exportId,
  );
  check(
    left.length === 1 && left[0].state === "answered" && left[0].guestId === answers.id,
    `${lang}: the cancel removed the prepared invitation and kept the answered one`,
    JSON.stringify(left.map((m) => m.state)),
  );
  await page.getByText(T.restCancelledToast).waitFor({ state: "hidden", timeout: 15000 });
  await line.scrollIntoViewIfNeeded();
  await shot(page, `${lang}-04-export-partly-cancelled.png`);
  await ctx.close();
}

async function upload(page, lang, file) {
  const T = L[lang];
  await page.goto(`${BASE}/e/${E}/answers`);
  await page.getByRole("heading", { name: T.title }).waitFor({ timeout: 20000 });
  await shot(page, `${lang}-05-answers-empty.png`);
  await page.locator("input[type=file]").setInputFiles(file);
  await page.locator(".funnel").waitFor({ timeout: 20000 });
  await page.waitForTimeout(600);
}

async function arabic(browser) {
  const { ctx, page } = await open(browser, "manager", "ar");
  const T = L.ar;
  await exportCard(page, "ar");
  await theSheetHoldsItsGuests(page);
  const r = await api(page, "PATCH", `/api/guests/${G.g3.id}`, { version: 1, changes: { status: "confirmed" } });
  check(r.status === 200, "ar: setup, a caller confirms one guest after the export", String(r.status));
  await resultsTab(page, "ar", "manager");
  await upload(page, "ar", {
    name: "returned-outside-sender-ar.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(seed.sheets.arXlsx, "base64"),
  });
  const selects = page.locator(".colmap select");
  const vals = await selects.evaluateAll((els) => els.map((e) => e.value));
  check(
    JSON.stringify(vals) === JSON.stringify(["ignore", "phone", "name", "answer", "delivery"]),
    "ar: the columns are proposed from the Arabic headers (title row skipped)",
    JSON.stringify(vals),
  );
  await shot(page, "ar-06-mapping-preview.png");
  const count = async (k) => (await page.locator(".funnel button", { hasText: T.groups[k] }).locator("b").textContent())?.trim();
  check(
    (await count("change")) === "3" &&
      (await count("conflict")) === "1" &&
      (await count("unclear")) === "2" &&
      (await count("not_found")) === "1",
    "ar: the preview groups: 3 change, 1 conflict, 2 unclear, 1 not found",
    `${await count("change")} ${await count("conflict")} ${await count("unclear")} ${await count("not_found")}`,
  );
  await page.locator(".funnel button", { hasText: T.groups.change }).click();
  await shot(page, "ar-07-group-change.png", true);
  await page.locator(".funnel button", { hasText: T.groups.unclear }).click();
  check((await page.getByText(T.flagNote).count()) === 2, "ar: unclear and failed rows say they will be flagged for a call");
  await shot(page, "ar-08-group-unclear.png", true);
  await page.locator(".funnel button", { hasText: T.groups.not_found }).click();
  check(
    !(await page.content()).includes("520997777") && (await page.getByText("7777").count()) >= 1,
    "ar: a row shows only the number's last 4 digits",
  );
  await shot(page, "ar-09-group-not-found.png");
  await page.locator(".funnel button", { hasText: T.groups.conflict }).click();
  const before = await page.getByRole("button", { name: new RegExp(T.save) }).textContent();
  await shot(page, "ar-10-group-conflict.png", true);
  await page.getByLabel(T.tick).check();
  const after = await page.getByRole("button", { name: new RegExp(T.save) }).textContent();
  check(before !== after, "ar: ticking the conflict adds it to the save", `${before} / ${after}`);
  await page.getByRole("button", { name: new RegExp(T.save) }).click();
  await page.getByRole("heading", { name: T.doneTitle }).waitFor({ timeout: 20000 });
  check(await page.getByText("4").first().isVisible(), "ar: the commit reports its changes");
  await shot(page, "ar-11-done.png");
  const g3 = await api(page, "GET", `/api/events/${E}/guests`);
  const list = g3.data?.guests ?? [];
  const by = (id) => list.find((g) => g.id === id);
  check(
    by(G.g1.id)?.status === "confirmed" &&
      by(G.g2.id)?.status === "declined" &&
      by(G.g3.id)?.status === "declined" &&
      by(G.g6.id)?.status === "confirmed",
    "ar: the statuses changed, the ticked conflict too",
  );
  check(
    by(G.g4.id)?.needsCall && by(G.g5.id)?.needsCall && by(G.g4.id)?.status === "not_called",
    "ar: the unclear and failed guests need a call, status unchanged",
  );
  await page.goto(`${BASE}/e/${E}`);
  await page.getByText(G.g4.name).first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);
  check(
    (await page.getByText(T.needsCall).count()) >= 2,
    "ar: the guest list shows «يحتاج اتصالا»",
    String(await page.getByText(T.needsCall).count()),
  );
  await shot(page, "ar-12-guest-list-after.png", true);
  await page.goto(`${BASE}/e/${E}/answers`);
  await page.getByRole("button", { name: T.undo }).first().waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: T.undo }).first().click();
  await page.locator(".notice.info").waitFor({ timeout: 20000 });
  const after2 = (await api(page, "GET", `/api/events/${E}/guests`)).data?.guests ?? [];
  check(
    after2.find((g) => g.id === G.g1.id)?.status === "not_called" && !after2.find((g) => g.id === G.g4.id)?.needsCall,
    "ar: undo puts the statuses back and lifts the flags",
  );
  await shot(page, "ar-13-undone.png", true);
  await ctx.close();
}

async function english(browser) {
  const { ctx, page } = await open(browser, "admin", "en");
  const T = L.en;
  const card = await exportCard(page, "en");
  const draft = card.locator(".sendlog li").first();
  await draft.getByRole("button", { name: T.cancel, exact: true }).click();
  await page.getByText(T.cancelledToast).waitFor({ timeout: 15000 });
  await card.locator(".sendlog li").first().getByText(T.cancelled).waitFor({ timeout: 15000 });
  check(
    (await card.locator(".sendlog li").first().getByRole("button").count()) === 0,
    `en: a cancelled export reads "${T.cancelled}" and offers no action`,
  );
  check(
    (await card.locator(".sendlog li", { hasText: seed.names.manager }).filter({ hasText: T.handOff }).count()) === 1,
    "en: the export handed off earlier stays listed as handed off, with who confirmed it",
  );
  const left = await api(page, "GET", `/api/events/${E}/messages`);
  check(
    (left.data?.messages ?? []).filter((m) => m.channel === "outside" && m.state === "prepared").length === 0,
    "en: the cancelled export leaves no prepared invitation behind",
  );
  await card.locator(".sendlog li").first().scrollIntoViewIfNeeded();
  await shot(page, "en-02-export-cancelled.png");
  await upload(page, "en", { name: "returned-en.csv", mimeType: "text/csv", buffer: Buffer.from(seed.sheets.enCsv, "base64") });
  const vals = await page.locator(".colmap select").evaluateAll((els) => els.map((e) => e.value));
  check(
    JSON.stringify(vals) === JSON.stringify(["phone", "name", "answer", "delivery"]),
    "en: the columns are proposed from the English headers of a CSV",
    JSON.stringify(vals),
  );
  await shot(page, "en-06-mapping-preview.png");
  await page.locator(".funnel button", { hasText: T.groups.unclear }).click();
  await shot(page, "en-07-group-unclear.png", true);
  const teach = page.getByRole("button", { name: T.teachConfirm, exact: true });
  check((await teach.count()) === 1, "en: an admin may count the unclear '1' as a confirmation");
  await teach.click();
  await page.waitForTimeout(1200);
  const change = (await page.locator(".funnel button", { hasText: T.groups.change }).locator("b").textContent())?.trim();
  check(change === "3", "en: after the new word the preview reads it as a change", change);
  await page.locator(".funnel button", { hasText: T.groups.change }).click();
  await shot(page, "en-08-after-word.png", true);
  await page.locator("details summary", { hasText: T.words }).click();
  check(await page.locator("details .chip", { hasText: "1" }).isVisible(), "en: the answer words card lists the new word");
  await shot(page, "en-09-words.png", true);
  await page.getByRole("button", { name: new RegExp(T.save) }).click();
  await page.getByRole("heading", { name: T.doneTitle }).waitFor({ timeout: 20000 });
  await shot(page, "en-10-done.png");
  await page.getByRole("button", { name: T.undo }).click();
  await page.locator(".notice").last().waitFor({ timeout: 20000 });
  await shot(page, "en-11-undone.png");
  await ctx.close();
}

(async () => {
  const browser = await playwright.webkit.launch();
  try {
    await arabic(browser);
    await english(browser);
    await partlyAnsweredExport(browser, "manager", "ar", [G.g1, G.g2]);
    await partlyAnsweredExport(browser, "admin", "en", [G.g3, G.g4]);
  } catch (e) {
    check(false, "walkthrough stopped", e.message.split("\n")[0]);
  } finally {
    await browser.close();
  }
  check(problems.length === 0, "no page errors", problems.join(" | "));
  end();
})();
