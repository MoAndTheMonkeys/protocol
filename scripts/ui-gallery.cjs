const { playwright, DESK, PHONE, openContext, watchErrors, outDir, shooter, readSeed } = require("./lib/browser.cjs");
const { Client, localBase } = require("./lib/local.cjs");
const { proofs } = require("./lib/report.cjs");
const { passSecondStepInApi } = require("./lib/totp.cjs");

const out = outDir(process.argv[2]);
const only = process.argv[3]?.split(",");
const seed = readSeed();
const BASE = localBase(seed.base);
const EVENT = "ev_demo_wedding";
const E = `/api/events/${EVENT}`;
const RIYADH_OFFSET_MS = 3 * 3600_000;
const { check, note, end } = proofs();
const shoot = shooter(out);
const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="#0F5C4D"/><circle cx="60" cy="60" r="28" fill="none" stroke="#E8C36A" stroke-width="8"/><circle cx="60" cy="60" r="8" fill="#E8C36A"/></svg>`;

async function signIn(key) {
  const account = seed.accounts[key];
  const client = new Client(BASE);
  const r = await client.call("POST", "/api/auth/sign-in/email", { email: account.email, password: account.password });
  if (r.data?.twoFactorRedirect) await passSecondStepInApi(client.call.bind(client), r, seed.accounts.admin.totp);
  return client;
}

async function dressTheEvent(admin) {
  await admin.ok("PUT", "/api/branding", {
    nameAr: "دار النموذج للمناسبات (تجريبي)",
    nameEn: "Dar Al Namuthaj Events (demo)",
    logo: "data:image/svg+xml;base64," + Buffer.from(LOGO).toString("base64"),
    primary: "#0F5C4D",
    secondary: "#E8C36A",
  });
  await admin.ok("PUT", "/api/channels/whatsapp", { provider: "fake", displayNumber: "0520990000" });
  await admin.ok("PUT", "/api/channels/email", { provider: "fake", senderName: "دار النموذج للمناسبات" });
  const event = (await admin.ok("GET", E)).event;
  const today = new Date(Date.now() + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
  await admin.ok("PATCH", E, { version: event.version, nameAr: event.nameAr, nameEn: event.nameEn, venue: event.venue, startsOn: today });
  const guests = (await admin.ok("GET", `${E}/guests`)).guests;
  const session = (await admin.ok("GET", `${E}/halls`)).sessions[0].id;
  const hall = (await admin.ok("POST", `${E}/halls`, { name: "القاعة الرئيسية", nameEn: "Main hall", seats: 60 })).hall;
  const zone = async (name, nameEn, seats, more = {}) =>
    (await admin.ok("POST", `${E}/halls/${hall.id}/zones`, { name, nameEn, seats, ...more })).zone.id;
  const vip = await zone("كبار الشخصيات", "VIP", 12, { numbering: { prefix: "A", from: 1, to: 12 } });
  const family = await zone("العائلة", "Family", 40);
  const garden = await admin.ok("POST", `${E}/halls`, {
    name: "الحديقة",
    nameEn: "Garden",
    tables: { count: 4, seats: 8, word: "طاولة", firstNo: 1, numbered: true },
  });
  const coming = guests.filter((g) => g.status === "confirmed" && g.sessionId === session && g.seats <= 3);
  const places = [...coming.slice(0, 4).map(() => vip), ...coming.slice(4, 11).map(() => family), garden.hall.zones[0].id];
  for (const [i, zoneId] of places.entries()) {
    if (coming[i])
      await admin.call("POST", `${E}/seating/place`, { sessionId: session, zoneId, items: [{ guestId: coming[i].id, version: 0 }] });
  }
  for (const g of coming.slice(0, 5))
    await admin.call("POST", `${E}/arrivals`, { guestId: g.id, sessionId: session, seats: g.seats, version: 0 });
  await admin.ok("POST", `${E}/consent`, { accepted: true });
  const guestIds = guests
    .filter((g) => g.status === "not_called" && g.phone)
    .slice(0, 14)
    .map((g) => g.id);
  await admin.call("POST", `${E}/invitations`, {
    channel: "whatsapp",
    guestIds,
    template: { name: "protocol_invitation_test", language: "ar" },
  });
  const person = (await admin.ok("GET", "/api/people")).people?.[0]?.id;
  const invited = guests.filter((g) => g.seats > 1).slice(0, 2);
  const { links } = await admin.ok("POST", `${E}/card/links`, { guestIds: invited.map((g) => g.id) });
  const [open, answered] = invited.map((g) => new URL(links[g.id]).pathname);
  await new Client(BASE).ok("POST", answered.replace("/a/", "/api/answer/"), { answer: "attend", seats: 2 });
  return { guest: guests[0].id, person, open, answered };
}

const SIGNED_OUT = new Set(["sign-in", "answer", "answer-given"]);

const screensOf = ({ guest, person, open, answered }) => ({
  home: "/",
  events: "/events",
  "event-new": "/events/new",
  dashboard: `/e/${EVENT}/dashboard`,
  guests: `/e/${EVENT}`,
  "guest-open": `/e/${EVENT}?guest=${guest}`,
  "guest-add": `/e/${EVENT}/add`,
  import: `/e/${EVENT}/import`,
  "import-rows": `/e/${EVENT}/import`,
  copy: `/e/${EVENT}/copy`,
  assistant: `/e/${EVENT}/assistant`,
  invitations: `/e/${EVENT}/invitations`,
  answers: `/e/${EVENT}/answers`,
  card: `/e/${EVENT}/card`,
  cards: `/e/${EVENT}/cards`,
  halls: `/e/${EVENT}/halls`,
  seating: `/e/${EVENT}/seating`,
  door: `/e/${EVENT}/door`,
  report: `/e/${EVENT}/report`,
  people: "/people",
  ...(person ? { person: `/people/${person}` } : {}),
  users: "/users",
  settings: "/settings",
  "settings-statuses": "/settings/statuses",
  "settings-categories": "/settings/categories",
  "settings-details": "/settings/details",
  "settings-kinds": "/settings/kinds",
  "settings-information": "/settings/information",
  "settings-sessions": "/settings/sessions",
  "settings-uses": "/settings/uses",
  look: "/setup",
  channels: "/settings/channels",
  start: "/start",
  welcome: "/welcome",
  "sign-in": "/",
  answer: open,
  "answer-given": answered,
});

const INVENTED_SHEET = [
  "م,اللقب,الاسم,المنصب,الجهة,الجوال,الفئة,رقم الطاولة",
  "1,معالي,ماجد بن سالم القصصي,وزير تجريبي,وزارة تجريبية,0520200001,كبار الشخصيات,أ 1",
  "2,سعادة,نورة بنت فهد المثالي,وكيلة,جهة تجريبية,0520200002,كبار الشخصيات,أ 2",
  "3,الأستاذ,سامي بن علي الروائي,مدير عام,شركة تجريبية,0520200003,الأصدقاء والزملاء,ب 1",
  "4,,سامي بن علي الروائي,,شركة تجريبية,0520200003,,ب 1",
  "5,الدكتورة,ريم بنت خالد التمثيلي,مستشارة,جامعة تجريبية,12,فئة أخرى,ب 2",
  "6,,,مدير,شركة تجريبية,0520200006,,",
  "7,المهندس,عمر بن ناصر الكرتوني,مهندس,شركة تجريبية,0520200007,الأصدقاء والزملاء,ب 3",
].join("\n");
const PREPARE = {
  "import-rows": async (page) => {
    await page
      .locator("main input[type=file]")
      .setInputFiles({ name: "invented.csv", mimeType: "text/csv", buffer: Buffer.from(INVENTED_SHEET) });
    await page.locator("table.import-preview").waitFor({ timeout: 20_000 });
  },
};

const faintText = () => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  const seen = new Map();
  const rgba = (color) => {
    if (!seen.has(color)) {
      pen.clearRect(0, 0, 1, 1);
      pen.fillStyle = color;
      pen.fillRect(0, 0, 1, 1);
      seen.set(color, [...pen.getImageData(0, 0, 1, 1).data]);
    }
    return seen.get(color);
  };
  const light = ([r, g, b]) =>
    [r, g, b]
      .map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4))
      .reduce((n, c, i) => n + c * [0.2126, 0.7152, 0.0722][i], 0);
  const behind = (el) => {
    for (let at = el; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.backgroundImage !== "none") return null;
      const color = rgba(style.backgroundColor);
      if (color[3] > 250) return color;
      if (color[3] > 0) return null;
    }
    return [255, 255, 255, 255];
  };
  const faint = new Map();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement;
    const text = walk.currentNode.textContent.trim();
    if (!text || !el || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if (el.closest(":disabled, [aria-disabled=true], svg, option, .sr-only, .skiplink")) continue;
    const style = getComputedStyle(el);
    const ground = behind(el);
    if (!ground) continue;
    const [hi, lo] = [light(rgba(style.color)), light(ground)].sort((a, b) => b - a);
    const size = parseFloat(style.fontSize);
    const large = /^★+$/.test(text) || size >= 24 || (size >= 18.6 && Number(style.fontWeight) >= 700);
    const ratio = (hi + 0.05) / (lo + 0.05);
    if (ratio < (large ? 3 : 4.5)) faint.set(`${el.tagName.toLowerCase()}.${el.className}`, `${ratio.toFixed(2)} «${text.slice(0, 24)}»`);
  }
  return [...faint].slice(0, 6).map(([where, what]) => `${where} ${what}`);
};

const underTheButtons = () => {
  const inner = document.querySelector(".topbar .brand-text em")?.getBoundingClientRect();
  const outer = document.querySelector(".topbar .brand")?.getBoundingClientRect();
  return Boolean(inner && outer && (inner.left < outer.left - 1 || inner.right > outer.right + 1));
};

const signsShown = () =>
  [...document.images]
    .filter((image) => image.checkVisibility({ visibilityProperty: true }) && /^\/icon/.test(new URL(image.src).pathname))
    .map((image) => ({
      width: Math.round(image.getBoundingClientRect().width),
      drawn: image.complete && image.naturalWidth > 0,
      home: image.closest("a")?.getAttribute("href") === "/",
      name: image.closest("a, aside")?.querySelector("b")?.textContent ?? "",
    }));
const SIGN_RULES = {
  home: ["Protocol's sign and name head the menu and lead home", (sign) => sign.home && sign.width >= 40],
  "sign-in": ["the sign and the name open the app", (sign, { device }) => sign.width >= (device === DESK ? 200 : 96)],
};
const GUEST_PAGES = new Set(["answer", "answer-given"]);

const LOOKS = [
  { name: "phone-ar-light", engine: "webkit", device: PHONE, lang: "ar", theme: "light" },
  { name: "desk-en-light", engine: "chromium", device: DESK, lang: "en", theme: "light" },
  { name: "desk-ar-dark", engine: "chromium", device: DESK, lang: "ar", theme: "dark" },
  { name: "phone-en-dark", engine: "webkit", device: PHONE, lang: "en", theme: "dark" },
];

async function walk(browser, look, admin, screens) {
  const problems = [];
  const open = async (cookies) => {
    const ctx = await openContext(browser, { device: look.device, lang: look.lang, base: BASE, cookies, pinLanguage: true });
    await ctx.addInitScript(
      ({ theme, lang }) => {
        localStorage.setItem("protocol:theme", theme);
        localStorage.setItem("answer:lang", lang);
      },
      { theme: look.theme, lang: look.lang },
    );
    const page = await ctx.newPage();
    watchErrors(page, problems, look.name);
    return page;
  };
  const [member, visitor] = await Promise.all([open(admin.jar()), open()]);
  for (const [name, route] of Object.entries(screens)) {
    const page = SIGNED_OUT.has(name) ? visitor : member;
    await page.goto(BASE + route);
    const drawn = await page
      .waitForFunction(() => document.querySelector("main") && !document.querySelector("main .spinner"), null, { timeout: 20_000 })
      .then(() => true)
      .catch(() => false);
    if (drawn) await PREPARE[name]?.(page);
    await page.waitForTimeout(350);
    await shoot(page, `${name}--${look.name}`);
    await shoot(page, `${name}--${look.name}--full`, true);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const faint = await page.evaluate(faintText);
    check(
      drawn && sideways <= 1,
      `${look.name} ${name}: drawn, and nothing scrolls sideways`,
      `${drawn ? "" : "not drawn, "}${sideways}px`,
    );
    const menuButton = page.locator(".topbar .menu-btn");
    const inDrawer = name === "home" && (await menuButton.isVisible());
    if (inDrawer) await menuButton.click();
    const signs = await page.evaluate(signsShown);
    if (SIGN_RULES[name]) {
      const [rule, holds] = SIGN_RULES[name];
      const named = signs[0]?.name === (look.lang === "ar" ? "بروتوكول" : "Protocol");
      check(
        signs.length === 1 && signs[0].drawn && named && holds(signs[0], look),
        `${look.name} ${name}: ${rule}, once`,
        JSON.stringify(signs),
      );
    }
    if (inDrawer) await page.keyboard.press("Escape");
    if (GUEST_PAGES.has(name)) check(signs.length === 0, `${look.name} ${name}: a guest sees no sign of Protocol`, JSON.stringify(signs));
    check(!(await page.evaluate(underTheButtons)), `${look.name} ${name}: the days left show whole in the top bar`);
    check(faint.length === 0, `${look.name} ${name}: every word stands out from its ground`, faint.join(" | "));
  }
  check(problems.length === 0, `${look.name}: no browser error on ${Object.keys(screens).length} screens`, problems.join(" | "));
  await Promise.all([member, visitor].map((page) => page.context().close()));
}

(async () => {
  const admin = await signIn("admin");
  const all = screensOf(await dressTheEvent(admin));
  const screens = only ? Object.fromEntries(Object.entries(all).filter(([name]) => only.includes(name))) : all;
  const browsers = { webkit: await playwright.webkit.launch(), chromium: await playwright.chromium.launch() };
  await Promise.all(LOOKS.map((look) => walk(browsers[look.engine], look, admin, screens)));
  await Promise.all(Object.values(browsers).map((b) => b.close()));
  note(`${Object.keys(screens).length} screens in ${LOOKS.length} looks`);
  end();
})();
