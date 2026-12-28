const { createHmac } = require("node:crypto");

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const PERIOD_MS = 30_000;
const DIGITS = 6;

function keyBytes(keyOrUri) {
  const raw = String(keyOrUri).trim();
  const secret = raw.startsWith("otpauth://") ? (new URL(raw).searchParams.get("secret") ?? "") : raw;
  let bits = "";
  for (const ch of secret.toUpperCase().replace(/[\s=-]/g, "")) {
    const v = BASE32.indexOf(ch);
    if (v < 0) throw new Error("the authenticator key is not base32");
    bits += v.toString(2).padStart(5, "0");
  }
  const bytes = bits.match(/.{8}/g);
  if (!bytes || bytes.length < 10) throw new Error("the authenticator key is too short");
  return Buffer.from(bytes.map((b) => parseInt(b, 2)));
}

function totp(keyOrUri, at = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / PERIOD_MS)));
  const h = createHmac("sha1", keyBytes(keyOrUri)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 10 ** DIGITS).padStart(DIGITS, "0");
}

function keyFromEnv(...names) {
  for (const n of [...names, "TOTP"]) if (process.env[n]?.trim()) return process.env[n].trim();
  return undefined;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForFreshCode(lastSafeMsInPeriod) {
  const into = Date.now() % PERIOD_MS;
  if (into > lastSafeMsInPeriod) await sleep(PERIOD_MS - into + 200);
}

async function signInState(page, timeout) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const state = await page
      .evaluate(() => {
        if (location.pathname === "/two-factor") return "code";
        if (!document.getElementById("root")?.children.length) return "wait";
        return document.querySelector("input[type=password]") ? "wait" : "in";
      })
      .catch(() => "wait");
    if (state !== "wait") return state;
    await page.waitForTimeout(250);
  }
  throw new Error("the sign-in did not finish");
}

async function finishSignInInBrowser(page, key, envName = "ADMIN_TOTP", timeout = 20000) {
  if ((await signInState(page, timeout)) === "in") return false;
  if (!key) throw new Error(`the app asks for the authenticator code: set ${envName} (or TOTP) to the account's authenticator key`);
  const field = page.locator("input[autocomplete=one-time-code]");
  await field.waitFor({ timeout });
  await waitForFreshCode(27_000);
  await field.fill(totp(key));
  await page.click("form button.btn.primary");
  await page.waitForFunction(() => location.pathname !== "/two-factor", null, { timeout }).catch(() => {});
  if ((await signInState(page, timeout)) !== "in") throw new Error("the authenticator code was not accepted");
  return true;
}

async function passSecondStepInApi(call, signInAnswer, key, envName = "ADMIN_TOTP") {
  if (!signInAnswer?.data?.twoFactorRedirect) return null;
  if (!key) throw new Error(`the API asks for the authenticator code: set ${envName} (or TOTP) to the account's authenticator key`);
  await waitForFreshCode(28_000);
  return call("POST", "/api/auth/two-factor/verify-totp", { code: totp(key) });
}

module.exports = { totp, keyFromEnv, finishSignInInBrowser, passSecondStepInApi };
