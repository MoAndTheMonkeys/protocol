const { join } = require("node:path");
const { playwright, DEVICE_OF, openContext, watchErrors, outDir } = require("./lib/browser.cjs");
const { localBase, localSql, Client, signUp, enrolAuthenticator, runId } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");

const out = outDir(process.argv[2]);
const base = localBase(process.argv[3]);
const run = runId();
const { check, end } = proofs();
const errors = [];
const OWNER = "owner@console-check.test";

async function signup(email, name) {
  const client = new Client(base);
  const { password } = await signUp(client, email, name);
  return { client, password, email };
}

async function ownerSession() {
  const sql = localSql(base);
  await sql(`DELETE FROM "user" WHERE email = '${OWNER}'`);
  const owner = await signup(OWNER, "Console operator (sample)");
  await sql(`UPDATE "user" SET email_verified = 1 WHERE email = '${OWNER}'`);
  await enrolAuthenticator(owner.client, owner.password);
  return owner.client;
}

const copy = {
  ar: {
    next: "التالي",
    add: "أضف",
    step: (n) => `الخطوة ${n} من 3`,
    category: "فئة جديدة",
    kind: "نوع جديد",
    admin: "مسؤول الجهة",
    door: "موظف الباب",
    person: "أضف شخصا",
    event: "أنشئ الفعالية",
    eventName: "اسم الفعالية",
    done: "جهتكم جاهزة",
    open: "افتح الفعالية",
    logo: /الشعار كبير/,
    libraryError: "تعذر تحميل مكتبة الجهة.",
    duplicate: "الاسم مستخدم من قبل",
    share: /لم ترسل الدعوة بالبريد/,
    pending: /3 دعوات بانتظار القبول/,
    phone: "أرقام الهواتف",
    title: "لنبدأ",
    invite: "إنشاء رابط الدعوة",
    remove: "إزالة",
    cancel: "إلغاء",
    member: "صاحب هذا البريد عضو في الفريق بالفعل.",
    cancelled: /أُلغيت هذه الدعوة/,
    removed: /من الفريق\./,
    removeFailed: /تعذرت إزالة العضو/,
    noOrg: "لا توجد جهة متاحة",
    menu: /القائمة/,
    copy: "رابط الدعوة",
    invitePerson: "دعوة مستخدم",
    ownKind: "نوع خاص بكم",
    cancelFailed: "لم تُلغَ الدعوة.",
    retry: "إعادة المحاولة",
  },
  en: {
    next: "Next",
    add: "Add",
    step: (n) => `Step ${n} of 3`,
    category: "New category",
    kind: "New kind",
    admin: "Organisation admin",
    door: "Door staff",
    person: "Add a person",
    event: "Create the event",
    eventName: "Event name",
    done: "Your organisation is ready",
    open: "Open the event",
    logo: /The logo is too large/,
    libraryError: "Could not load the organisation's library.",
    duplicate: "The name is in use already",
    share: /The invitation was not emailed/,
    pending: /3 invitations awaiting acceptance/,
    phone: "phone numbers",
    title: "Get started",
    invite: "Create the invitation link",
    remove: "Remove",
    cancel: "Cancel",
    member: "This email address already belongs to someone on the team.",
    cancelled: /This invitation was cancelled/,
    removed: /was removed from the team/,
    removeFailed: /member could not be removed/,
    noOrg: "No organisation available",
    menu: /menu/i,
    copy: "Invitation link",
    invitePerson: "Invite a user",
    ownKind: "Your own kind",
    cancelFailed: "The invitation could not be cancelled.",
    retry: "Try again",
  },
};

const btn = (scope, name) => scope.getByRole("button", { name, exact: true });
const settles = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const appears = (locator, timeout = 2400) => settles(locator.waitFor({ state: "visible", timeout }));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2XQAAAAASUVORK5CYII=", "base64");
const LOGO_LIMIT_PASSED = Buffer.alloc(6 * 1024 * 1024);
const snap = (target, name, fullPage = false) => target.screenshot({ path: join(out, `${name}.png`), fullPage, animations: "disabled" });

async function walk(browser, engine, lang, owner) {
  const L = copy[lang];
  const phone = engine === "webkit";
  const label = `${engine}-${lang}`;
  const suffix = `${run}-${label}`;
  const prove = (ok, detail) => check(ok, `${label} ${detail}`);
  const context = (client) =>
    openContext(browser, { device: DEVICE_OF[engine], lang, base, cookies: client?.jar(), pinLanguage: lang === "en" });
  const shot = (target, what, fullPage = false) => snap(target, `${label}-${what}`, fullPage);
  const tracked = async (ctx) => {
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    watchErrors(page, errors, label);
    return page;
  };
  const accept = (client, link) => client.ok("POST", `/api/invitations/${new URL(link).pathname.split("/").at(-1)}/accept`, {});

  const admin = await signup(`admin-${suffix}@check.example`, "Setup admin (sample)");
  const org = await owner.ok("POST", "/api/console/orgs", { nameAr: "جهة اختبار", nameEn: `Setup ${suffix}`, adminEmail: admin.email });
  await accept(admin.client, org.inviteLink);
  await enrolAuthenticator(admin.client, admin.password);
  const member = await signup(`member-${suffix}@check.example`, "Test coordinator");
  const memberInvite = await admin.client.ok("POST", "/api/invitations", { email: member.email, role: "coordinator" });
  await accept(member.client, memberInvite.link);
  const ctx = await context(admin.client);
  const page = await tracked(ctx);
  const step = (n) => page.getByText(L.step(n), { exact: true });

  await page.goto(org.inviteLink);
  prove(await appears(step(1), 8000), "the signed-in invitee opens first run from their used link");
  await page.goto(base + "/welcome?from=history");
  await step(1).waitFor();
  await page.goBack();
  if (prove((await appears(step(1), 8000)) && new URL(page.url()).pathname === "/welcome", "Back from step 1 stays in first run")) {
    await shot(page, "back-at-first-run");
  }

  async function failedRead(path, recovered, what) {
    const routes = "**/api/{config,library}";
    const failRead = (route) => route.fulfill({ status: 500, json: { error: "test_failure" } });
    await page.route(routes, failRead);
    await page.waitForLoadState("networkidle");
    await page.goto(base + path);
    const notice = page.locator(".notice.err");
    const retry = notice.getByRole("button").first();
    const visible = await appears(retry, 4000);
    prove(visible && (await notice.innerText()).includes(L.libraryError), `${path} gives an error with retry`);
    if (visible) await shot(page, `library-error-${what}`);
    await page.unroute(routes, failRead);
    if (visible) await retry.click();
    else await page.reload({ waitUntil: "networkidle" });
    prove(await appears(recovered, 8000), `${path} recovers when the library answers`);
  }

  await page.goto(base + "/privacy", { waitUntil: "networkidle" });
  await failedRead("/welcome", page.locator(".logo-box"), "welcome");
  const logo = page.locator('input[type="file"]');
  await logo.setInputFiles({ name: "large.png", mimeType: "image/png", buffer: Buffer.concat([png, LOGO_LIMIT_PASSED]) });
  await page.getByText(L.logo).waitFor();
  await logo.setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
  await page.locator('.logo-box img[src^="data:image/png"]').waitFor();
  if (prove(!(await page.getByText(L.logo).isVisible()), "a valid logo clears the size error")) await shot(page, "logo-accepted");
  await btn(page, L.next).click();
  await step(2).waitFor();
  await page.evaluate(() => history.back());
  if (prove(await appears(step(1)), "browser Back stays in the wizard on the previous step")) await shot(page, "back-in-wizard");
  await page.evaluate(() => history.forward());
  if (!(await appears(step(2)))) {
    await page.goto(base + "/welcome");
    await step(2).waitFor();
  }
  const offered = await page.locator(".team-row select").first().locator("option").allTextContents();
  const hasRoles = offered.includes(L.admin) && offered.includes(L.door);
  if (prove(hasRoles && (await page.getByText(L.phone, { exact: false }).isVisible()), "team has all roles and identifies phone numbers"))
    await shot(page, "team-roles");
  const addresses = [0, 1, 2].map((i) => `invite-${i}-${suffix}@check.example`);
  for (const [i, email] of addresses.entries()) {
    if (i > 0) await btn(page, L.person).click();
    const input = page.locator('.wz-body input[type="email"]').nth(i);
    await input.fill(email);
    if (hasRoles && i < 2) {
      const role = i === 0 ? L.admin : L.door;
      await page.locator(".team-row select").nth(i).selectOption({ label: role });
    }
  }
  await btn(page, L.next).click();
  await step(3).waitFor();
  const invites = (await admin.client.ok("GET", "/api/members")).invitations;
  const links = await page.locator(".team-invites input").evaluateAll((inputs) => inputs.map((input) => input.value));
  const firstLink = await page
    .locator(".team-invites input")
    .first()
    .boundingBox({ timeout: 800 })
    .catch(() => null);
  if (
    prove(
      links.length === 3 &&
        links.every((url) => invites.some((i) => url === `${base}/invite/${i.id}`)) &&
        (await page.getByText(L.share).count()) === 3 &&
        firstLink &&
        firstLink.y + firstLink.height < page.viewportSize().height,
      "all three skipped emails show their own links and the first is visible without scrolling",
    )
  )
    await shot(page, "invitation-links");
  prove(
    invites.some((i) => i.email === addresses[0] && i.role === "admin") &&
      invites.some((i) => i.email === addresses[1] && i.role === "door"),
    "invitations use the chosen admin and door roles",
  );
  const awardsOnly = phone && lang === "ar";
  const kindName = lang === "ar" ? (awardsOnly ? "حفل جوائز" : "مؤتمر أو منتدى") : "Conference or forum";
  await page.locator("button.kind", { hasText: kindName }).click();
  const brought = page.locator(".kindbrings .brings", { has: page.locator("i") }).locator("bdi");
  const categoryLabels = await brought.allTextContents();
  const expectedLabels =
    lang === "ar"
      ? awardsOnly
        ? ["كبار الشخصيات", "المرشحون", "المقدمون", "الإعلام", "الرعاة", "الضيوف"]
        : ["المتحدثون", "كبار الشخصيات", "المشاركون", "الإعلام", "الرعاة"]
      : ["Speakers", "VIPs", "Participants", "Media", "Sponsors"];
  prove(
    categoryLabels.length === expectedLabels.length && expectedLabels.every((name) => categoryLabels.includes(name)),
    `the event step shows the kind's own categories in ${lang === "en" ? "English" : "Arabic"}, and no sample wedding ones (${categoryLabels.join(", ")})`,
  );
  await shot(page.locator(".wz-body"), "wizard-category-language");
  const library = await admin.client.ok("GET", "/api/library");
  prove(
    library.categories.some((c) => c.name === "أهل العروس" && !c.archived),
    "sample categories are still available to existing events",
  );
  const custom = "Graduation (sample)";
  await btn(page, L.ownKind).click();
  await page.getByRole("textbox", { name: L.kind }).fill(custom);
  await shot(page, "custom-kind", true);
  await page.getByRole("textbox", { name: L.eventName, exact: true }).fill("First event (sample)");
  await btn(page, L.event).click();
  await page.getByRole("heading", { name: L.done }).waitFor();
  if (
    prove(
      await page.locator(".summary").getByText(L.pending).isVisible(),
      "summary counts pending invitations separately from team members",
    )
  )
    await shot(page, "first-run-summary", true);
  await btn(page, L.open).click();
  await page.waitForURL(/\/e\/[^/]+$/);
  const { kinds, categories } = await admin.client.ok("GET", "/api/library");
  prove(
    kinds.some((k) => k.nameAr === custom && !k.archived),
    "the kind typed for the first event is kept in the library",
  );

  if (!categories.some((c) => c.name === "جهات" && !c.archived)) await admin.client.ok("POST", "/api/library/categories", { name: "جهات" });
  await page.goto(base + "/settings/categories");
  const duplicateName = lang === "en" ? "Organisations" : "جهات";
  const rows = page.locator(".setlist .libitem b", { hasText: duplicateName });
  await rows.first().waitFor();
  await page.getByRole("textbox", { name: L.category }).fill(duplicateName);
  await btn(page, L.add).click();
  const refused = (await appears(page.getByText(L.duplicate, { exact: true }))) && (await rows.count()) === 1;
  prove(refused, `a category's name, or its English name, is refused as a duplicate (${duplicateName})`);
  await shot(page, "duplicate-category");

  for (const setupStep of ["team", "event"]) {
    await admin.client.ok("POST", "/api/settings/setup", { step: setupStep, state: null });
  }
  await failedRead("/start", page.locator(".ck-list"), "start");
  await page.locator(".ck-hero").getByText("1/3", { exact: true }).waitFor();
  if (phone) await page.getByRole("button", { name: L.menu }).first().click();
  const start = page.locator('nav a[href="/start"]').filter({ hasText: L.title }).first();
  const icon = await start
    .locator("svg path")
    .getAttribute("d")
    .catch(() => null);
  if (prove(Boolean(icon) && icon !== "M5 12l5 5 9-10", "unfinished setup uses an icon other than a check mark"))
    await shot(page, "unfinished-setup-menu");

  await verifyMembers({ page, admin, member, org, context, tracked, shot, prove, L, phone, suffix });
  await page.waitForLoadState("networkidle");
  await ctx.close();
}

async function verifyMembers({ page, admin, member, org, context, tracked, shot, prove, L, phone, suffix }) {
  const memberCtx = await context(member.client);
  const memberPage = await tracked(memberCtx);
  await memberPage.goto(`${base}/e/${org.sampleEventId}`);
  await memberPage.locator("main").waitFor();
  await page.waitForLoadState("networkidle");
  await page.goto(base + "/users");
  const row = page.locator("tr", { hasText: member.email });
  await row.waitFor();
  if (phone) {
    await row.scrollIntoViewIfNeeded();
    const fits = await row.evaluate((el) => {
      const controls = [...el.querySelectorAll(".role-select, .access-btn, .danger, td:first-child")];
      return (
        controls.length === 4 &&
        controls.every((control) => {
          const bounds = control.getBoundingClientRect();
          return bounds.left >= 0 && bounds.right <= innerWidth;
        }) &&
        document.documentElement.scrollWidth <= innerWidth
      );
    });
    if (prove(fits, "role, events, Remove, and identity fit on the phone together")) {
      await shot(page.locator(".members-table").first(), "members");
    }
  }
  await btn(page, L.invitePerson).click();
  const inviteForm = page.getByRole("dialog").locator("form");
  await inviteForm.locator('input[type="email"]').fill(member.email);
  await btn(page, L.invite).click();
  if (prove(await appears(inviteForm.getByText(L.member)), "inviting a member shows a localised reason"))
    await shot(page, "already-member");
  const cancelledEmail = `pending.invitation-${suffix}@sample-house.example`;
  const cancelled = await admin.client.ok("POST", "/api/invitations", { email: cancelledEmail, role: "client" });
  await page.waitForLoadState("networkidle");
  await page.reload();
  const pendingRow = page.locator("tr", { hasText: cancelledEmail });
  const cancel = btn(pendingRow, L.cancel);
  await cancel.waitFor();
  if (phone) {
    const fits = await pendingRow.evaluate((row) => {
      const fields = row.querySelectorAll("td, td button");
      return (
        getComputedStyle(row).display === "grid" &&
        fields.length === 6 &&
        [...fields].every((field) => {
          const { left, right, height } = field.getBoundingClientRect();
          return left >= 0 && right <= innerWidth && field.scrollWidth <= field.clientWidth && (field.tagName !== "BUTTON" || height >= 44);
        }) &&
        document.documentElement.scrollWidth <= innerWidth
      );
    });
    if (prove(fits && (await btn(pendingRow, L.copy).isVisible()), "the address, role, events, Copy and Cancel fit on the phone")) {
      await shot(pendingRow, "pending-invitation-card");
    }
  }
  const invitationApi = `**/api${new URL(cancelled.link).pathname.replace("/invite/", "/invitations/")}`;
  const failCancel = (route) =>
    route.request().method() === "DELETE" ? route.fulfill({ status: 500, json: { error: "test_failure" } }) : route.continue();
  await page.route(invitationApi, failCancel);
  await cancel.click();
  const notice = pendingRow.getByRole("alert");
  const retry = btn(notice, L.retry);
  const showsFailure = (await appears(retry, 8000)) && (await notice.innerText()).includes(L.cancelFailed);
  if (prove(showsFailure && (await pendingRow.isVisible()), "an unsuccessful cancellation keeps its row and offers Retry")) {
    await shot(pendingRow, "cancel-error-with-retry");
  }
  await page.unroute(invitationApi, failCancel);
  await (showsFailure ? retry : cancel).click();
  prove(await settles(pendingRow.waitFor({ state: "hidden", timeout: 8000 })), "Retry cancels the invitation");
  const invitee = await context();
  const invitePage = await tracked(invitee);
  await invitePage.goto(cancelled.link);
  if (prove(await appears(invitePage.getByText(L.cancelled), 8000), "cancelled invitations ask the invitee to get a new one"))
    await shot(invitePage, "cancelled-invitation");
  await invitee.close();

  let deletes = 0;
  let rejectDelete = true;
  await page.route("**/api/members/*", (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    deletes++;
    return rejectDelete ? route.fulfill({ status: 500, json: { error: "test_failure" } }) : route.continue();
  });
  const dialog = page.getByRole("dialog");
  const remove = row.locator(".danger");
  await remove.click();
  const asks = await appears(dialog);
  if (
    prove(
      asks && deletes === 0 && (await dialog.textContent()).includes(member.email),
      "Remove asks for confirmation and names the account before sending DELETE",
    )
  )
    await shot(page, "remove-confirmation");
  if (asks) {
    await btn(dialog, L.cancel).click();
    prove(deletes === 0 && (await row.isVisible()), "cancelling preserves membership");
    await remove.click();
    await btn(dialog, L.remove).click();
    if (
      prove(
        (await appears(dialog.getByText(L.removeFailed))) && (await row.isVisible()),
        "a failed removal is explained and can be retried",
      )
    )
      await shot(page, "remove-error");
    rejectDelete = false;
    await btn(dialog, L.remove).click();
    const reported = await appears(page.getByRole("status").getByText(L.removed));
    const gone = await settles(row.waitFor({ state: "hidden", timeout: 8000 }));
    prove(reported && gone, "a successful retry removes the member and reports it");
  } else {
    prove(false, "a failed removal is explained and can be retried");
    rejectDelete = false;
    await remove.click();
    await row.waitFor({ state: "hidden" });
  }
  await memberPage.waitForLoadState("networkidle");
  await memberPage.reload();
  if (prove(await appears(memberPage.getByRole("heading", { name: L.noOrg })), "the removed member sees neutral access wording"))
    await shot(memberPage, "no-access");
  await memberCtx.close();
}

(async () => {
  try {
    const owner = await ownerSession();
    for (const engine of ["chromium", "webkit"]) {
      const browser = await playwright[engine].launch();
      try {
        for (const lang of ["ar", "en"]) {
          try {
            await walk(browser, engine, lang, owner);
          } catch (error) {
            check(false, `${engine}-${lang} ${error.message.split("\n", 1)[0]}`);
          }
        }
      } finally {
        await browser.close();
      }
    }
  } catch (error) {
    check(false, "stopped", error.message.split("\n", 1)[0]);
  }
  for (const error of errors) check(false, `PAGE ERROR ${error}`);
  end();
})();
