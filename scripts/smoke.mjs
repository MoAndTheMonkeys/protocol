import { Client, localBase } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const BASE = localBase(process.argv[2], "node scripts/smoke.mjs <local Worker address>");
const RUN = Date.now().toString(36);
const { check, note, end } = proofs();
const visitor = () => new Client(BASE, { ip: null });

const page = await fetch(BASE + "/");
check(page.status === 200 && (await page.text()).includes('id="root"'), "home page serves the app", String(page.status));
const deep = await fetch(BASE + "/e/some-event/report");
check(deep.status === 200, "deep link falls back to the app", String(deep.status));
const csp = page.headers.get("content-security-policy") ?? "";
check(csp.includes("frame-ancestors 'none'"), "security headers on the page", csp ? "csp set" : "no csp");

const anon = visitor();
const cfg = await anon.call("GET", "/api/config");
check(cfg.status === 200, "config answers", JSON.stringify(cfg.data));
const me0 = await anon.call("GET", "/api/me");
check(me0.status === 200 && me0.data.user === null, "signed out: /api/me has no user");
const ev0 = await anon.call("GET", "/api/events");
check(ev0.status === 401, "signed out: events refused", String(ev0.status));

const email = `smoke-${RUN}@example.com`;
const password = `Smoke-${RUN}-pass!`;
const u = visitor();
const up = await u.call("POST", "/api/auth/sign-up/email", { email, password, name: "Smoke Test" });
check(up.status === 200, "sign up", String(up.status));
const me1 = await u.call("GET", "/api/me");
check(me1.data?.user?.email === email && me1.data.org === null, "signed in: user, no organisation", JSON.stringify(me1.data?.org));
const ev1 = await u.call("GET", "/api/events");
check(ev1.status === 403, "no organisation: events refused", String(ev1.status));
const badOrigin = await u.call("POST", "/api/events", { nameAr: "x" }, { origin: "https://evil.example" });
check(badOrigin.status === 403, "write from another site refused", String(badOrigin.status));
await u.call("POST", "/api/auth/sign-out", {});
const me2 = await u.call("GET", "/api/me");
check(me2.data?.user === null, "signed out again");

const again = visitor();
const si = await again.call("POST", "/api/auth/sign-in/email", { email, password });
check(si.status === 200, "sign in", String(si.status));

const statuses = [];
for (let i = 0; i < 14; i++) {
  const r = await visitor().call("POST", "/api/auth/sign-in/email", { email, password: "wrong-" + i });
  statuses.push(r.status);
}
check(statuses.includes(429), "sign-in rate limit answers 429", statuses.join(","));

if (cfg.data?.googleEnabled) {
  const g = await visitor().call("POST", "/api/auth/sign-in/social", { provider: "google", callbackURL: "/" });
  const url = g.data?.url ?? "";
  check(url.startsWith("https://accounts.google.com/"), "Google sign-in starts at accounts.google.com", String(g.status));
  check(decodeURIComponent(url).includes(`${BASE}/api/auth/callback/google`), "Google return address is this site");
}

note(`test user: ${email}`);
end();
