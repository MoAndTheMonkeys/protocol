const { randomBytes } = require("node:crypto");
const { totp } = require("./totp.cjs");

const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

const LOCAL_WORKER = "a local Worker (http://127.0.0.1:<port>)";

function localBase(value, usage) {
  const base = String(value ?? "")
    .trim()
    .replace(/\/$/, "");
  if (LOOPBACK.test(base)) return base;
  console.error(base ? `${base} is not ${LOCAL_WORKER}; never a deployed one.` : `No address given: ${LOCAL_WORKER}.`);
  if (usage) console.error(`usage: ${usage}`);
  process.exit(2);
}

const runId = () => `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
const newPassword = () => randomBytes(18).toString("base64url");

let addressesGiven = 0;
const ownAddress = () => {
  addressesGiven++;
  return `10.${100 + (process.pid % 100)}.${Math.floor(addressesGiven / 250) % 250}.${(addressesGiven % 250) + 1}`;
};

class Client {
  cookies = new Map();
  constructor(base, { ip = ownAddress(), timeoutMs = 60_000 } = {}) {
    this.base = base;
    this.ip = ip;
    this.timeoutMs = timeoutMs;
  }
  async call(method, path, body, extraHeaders = {}) {
    return this.send(
      method,
      path,
      body === undefined ? undefined : JSON.stringify(body),
      body === undefined ? null : "application/json",
      extraHeaders,
    );
  }
  upload(method, path, bytes, type = "image/jpeg") {
    return this.send(method, path, bytes, type);
  }
  async send(method, path, payload, type, extraHeaders = {}) {
    const headers = { origin: this.base, ...(this.ip ? { "cf-connecting-ip": this.ip } : {}), ...extraHeaders };
    if (type) headers["content-type"] = type;
    if (this.cookies.size) headers.cookie = this.cookieHeader();
    const res = await fetch(this.base + path, {
      method,
      headers,
      body: payload,
      redirect: "manual",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const setCookies = res.headers.getSetCookie?.() ?? [];
    for (const c of setCookies) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      const value = pair.slice(i + 1);
      if (!value || /max-age=0/i.test(c)) this.cookies.delete(pair.slice(0, i));
      else this.cookies.set(pair.slice(0, i), value);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.toString("utf8");
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = text.slice(0, 200);
    }
    return { status: res.status, data, text, buf, headers: res.headers, setCookies };
  }
  async ok(method, path, body) {
    const r = await this.call(method, path, body);
    if (r.status < 200 || r.status > 299) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
    return r.data;
  }
  cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  jar() {
    return [...this.cookies].map(([name, value]) => ({ name, value }));
  }
}

function localSql(base) {
  const explorer = `${base}/cdn-cgi/local/explorer/api/d1/database`;
  let uuid = null;
  return async function sql(command) {
    if (!uuid) {
      const list = await (await fetch(explorer)).json();
      uuid = list?.result?.find((d) => d.name === "DB")?.uuid;
      if (!uuid) throw new Error("no local D1 named DB on this Worker");
    }
    const res = await (
      await fetch(`${explorer}/${uuid}/raw`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sql: command }),
      })
    ).json();
    if (!res?.success || res.result?.some((r) => r.success === false))
      throw new Error(`local SQL failed: ${JSON.stringify(res?.errors ?? res).slice(0, 200)}`);
    return res.result.map((r) => r.results?.rows ?? []);
  };
}

async function signUp(client, email, name, password = newPassword()) {
  const r = await client.call("POST", "/api/auth/sign-up/email", { email, password, name });
  if (r.status !== 200) throw new Error(`sign up ${email}: ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
  return { email, password, name };
}

async function makeOrganisation(sql, { id, name, slug, members }) {
  const now = Date.now();
  const q = (s) => String(s).replace(/'/g, "''");
  await sql(
    [
      `INSERT INTO organization (id, name, slug, created_at) VALUES ('${q(id)}', '${q(name)}', '${q(slug)}', ${now});`,
      ...members.map(
        ({ email, role, memberId }, i) =>
          `INSERT INTO member (id, organization_id, user_id, role, created_at) SELECT '${q(memberId ?? `mem_${id}_${i}`)}', '${q(id)}', id, '${q(role)}', ${now} FROM "user" WHERE email = '${q(email)}';`,
      ),
    ].join(" "),
  );
}

async function enrolAuthenticator(client, password) {
  const enabled = await client.call("POST", "/api/auth/two-factor/enable", { password });
  if (enabled.status !== 200) throw new Error(`two-factor enable: ${enabled.status}`);
  const verified = await client.call("POST", "/api/auth/two-factor/verify-totp", { code: totp(enabled.data.totpURI) });
  if (verified.status !== 200) throw new Error(`two-factor verify: ${verified.status}`);
  return enabled.data.totpURI;
}

const firstValue = async (sql, command) => (await sql(command)).at(-1)?.[0]?.[0] ?? null;

module.exports = {
  enrolAuthenticator,
  firstValue,
  localBase,
  runId,
  newPassword,
  Client,
  localSql,
  signUp,
  makeOrganisation,
};
