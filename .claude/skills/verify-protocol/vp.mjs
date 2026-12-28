#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { totp } from "../../../scripts/lib/totp.cjs";
import { CHECKS, FEATURES } from "./checks.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SELF = path
  .relative(ROOT, fileURLToPath(import.meta.url))
  .split(path.sep)
  .join("/");
const SCRIPTS = path.join(ROOT, "scripts");
const API = path.join(ROOT, "apps", "api");
const WEB = path.join(ROOT, "apps", "web");
const WRANGLER = path.join(API, "node_modules", "wrangler", "bin", "wrangler.js");
const VITE = path.join(WEB, "node_modules", "vite", "bin", "vite.js");
const REMOTE = {
  host: process.env.VP_REMOTE,
  repo: process.env.VP_REMOTE_REPO || "protocol",
  worktrees: process.env.VP_REMOTE_WORKTREES || ".cache/protocol-verify",
};
const DEFAULT_MINUTES = 15;
const SETS = { core: ["core"], main: ["core", "main"] };

const HELP = `vp: verify Protocol on local Workers with invented data

  vp list                      every check, its set, its feature and kind
  vp doctor                    read only: is this checkout ready to run checks?
  vp run <names...> [options]  names: a check, a feature, or a set: "core" (pull requests), "main" (a push to main), "all"
      --jobs <n>               checks at once (default 1)
      --shard <k>/<n>          only every n-th of the named checks, starting at the k-th (CI runs core as 1/2 and 2/2)
      --evidence <dir>         where logs and screenshots go (default evidence/verify/<run id>)
      --no-build               keep apps/web/dist as it is
      --keep                   keep the run's temp folder (local databases) for a look
  vp serve <check>             that check's Worker, seeded and left running, to write a script against it
  vp demo                      try the app: its address, the demo accounts and their passwords, until Ctrl-C
      --no-build               keep apps/web/dist as it is
  vp remote run <names...> [options]   send this commit to another machine, run it there, bring the evidence back
  vp remote wait <run id>      follow a run on the other machine again after the session dropped, and bring its evidence back
  vp remote stop <run id>      stop a run on the other machine, with its Workers
  vp remote clean              remove this branch's worktree on the other machine

vp remote reads its settings from the environment:
  VP_REMOTE                    the machine, as ssh knows it (required), for example me@build-box
  VP_REMOTE_REPO               its checkout, from the home folder (default protocol)
  VP_REMOTE_WORKTREES          where it keeps the runs' worktrees, from the home folder (default .cache/protocol-verify)
`;

const log = (line) => process.stdout.write(line + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
const git = (...args) => (spawnSync("git", args, { cwd: ROOT, encoding: "utf8" }).stdout ?? "").trim();

function select(names) {
  if (!names.length) throw new Error('name a check, a feature, or a set: "core", "main" or "all" (vp list)');
  const picked = new Set();
  for (const name of names) {
    const found =
      name === "all"
        ? CHECKS
        : SETS[name]
          ? CHECKS.filter((c) => SETS[name].includes(c.set))
          : CHECKS.filter((c) => c.id === name || c.feature === name);
    if (!found.length) throw new Error(`"${name}" is no check, feature or set (vp list)`);
    for (const c of found) picked.add(c);
  }
  return CHECKS.filter((c) => picked.has(c));
}

function parseShard(value) {
  const match = /^(\d+)\/(\d+)$/.exec(String(value));
  const [k, n] = match ? [Number(match[1]), Number(match[2])] : [0, 0];
  if (k < 1 || n < 1 || k > n) throw new Error(`--shard takes k/n with 1 <= k <= n, not "${value}"`);
  return { k, n };
}

function parseArgs(argv) {
  const opts = { names: [], jobs: 1, build: true, keep: false, evidence: null, runId: null, shard: { k: 1, n: 1 } };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--jobs") opts.jobs = Math.max(1, Number(argv[++i]) || 1);
    else if (a === "--evidence") opts.evidence = path.resolve(argv[++i]);
    else if (a === "--run-id") opts.runId = argv[++i];
    else if (a === "--shard") opts.shard = parseShard(argv[++i]);
    else if (a === "--no-build") opts.build = false;
    else if (a === "--keep") opts.keep = true;
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else opts.names.push(a);
  }
  return opts;
}

const live = new Set();
const childEnv = { CI: "1", NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" };

function stopTree(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
  else signalGroupIfAlive(child.pid, "SIGTERM");
}

function signalGroupIfAlive(pid, signal) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}

async function stop(child) {
  stopTree(child);
  for (let i = 0; i < 50 && child.exitCode === null && child.signalCode === null; i++) await sleep(100);
  if (child.exitCode === null && child.signalCode === null && process.platform !== "win32") signalGroupIfAlive(child.pid, "SIGKILL");
  live.delete(child);
}

function node(args, { cwd = ROOT, env = {}, input = "", tee = null, keepStdout = false, minutes = DEFAULT_MINUTES, onLine = null } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd,
      env: { ...process.env, ...childEnv, ...env },
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
    });
    live.add(child);
    const stream = tee ? fs.createWriteStream(tee, { flags: "a" }) : null;
    const kept = [];
    let rest = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      stopTree(child);
    }, minutes * 60_000);
    const take = (chunk) => {
      stream?.write(chunk);
      if (!onLine) return;
      const text = rest + chunk.toString("utf8");
      const parts = text.split("\n");
      rest = parts.pop();
      for (const line of parts) onLine(line);
    };
    child.stdout.on("data", (chunk) => (keepStdout ? kept.push(chunk) : take(chunk)));
    child.stderr.on("data", take);
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    child.on("close", (code) => {
      clearTimeout(timer);
      live.delete(child);
      if (rest && onLine) onLine(rest);
      const done = () => resolve({ code: code ?? 1, stdout: Buffer.concat(kept).toString("utf8"), timedOut });
      if (stream) stream.end(done);
      else done();
    });
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function template(run, env) {
  const key = env ?? "default";
  run.templates[key] ??= (async () => {
    const dir = path.join(run.scratch, `template-${key}`);
    const args = [WRANGLER, "d1", "migrations", "apply", "DB", ...(env ? ["--env", env] : []), "--local", "--persist-to", dir];
    const r = await node(args, { cwd: API, tee: path.join(run.evidence, `migrate-${key}.log`) });
    if (r.code !== 0) throw new Error(`migrations failed (${key}): see migrate-${key}.log`);
    return dir;
  })();
  return run.templates[key];
}

const environmentsOf = (checks) => [...new Set(checks.filter((c) => c.worker !== false).map((c) => c.worker?.env))];

async function servesTheApp(base) {
  try {
    const config = await fetch(`${base}/api/config`);
    const page = config.ok ? await fetch(`${base}/`) : null;
    return Boolean(page?.ok && (await page.text()).includes('id="root"'));
  } catch {
    return false;
  }
}

async function startWorker(run, check, ctx) {
  fs.cpSync(await template(run, check.worker?.env), ctx.state, { recursive: true });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const vars = { BETTER_AUTH_URL: base, BETTER_AUTH_SECRET: randomBytes(32).toString("base64url"), ...check.worker?.vars };
  const varsFile = path.join(ctx.scratch, "worker.env");
  fs.writeFileSync(
    varsFile,
    Object.entries(vars)
      .map(([k, v]) => `${k}=${fill(v, { ...ctx, base })}\n`)
      .join(""),
  );
  const args = [WRANGLER, "dev", ...(check.worker?.env ? ["--env", check.worker.env] : [])];
  args.push("--local", "--ip", "127.0.0.1", "--port", String(port), "--local-upstream", `127.0.0.1:${port}`);
  args.push("--inspector-port", String(await freePort()), "--persist-to", ctx.state, "--env-file", varsFile);
  args.push("--test-scheduled", "--show-interactive-dev-session=false");
  const out = fs.openSync(path.join(ctx.evidence, "worker.log"), "a");
  const child = spawn(process.execPath, args, {
    cwd: API,
    env: { ...process.env, ...childEnv, WRANGLER_REGISTRY_PATH: path.join(ctx.scratch, "registry") },
    detached: process.platform !== "win32",
    stdio: ["ignore", out, out],
  });
  fs.closeSync(out);
  live.add(child);
  for (let i = 0; i < 240; i++) {
    if (child.exitCode !== null) break;
    if (await servesTheApp(base)) return { child, base };
    await sleep(250);
  }
  await stop(child);
  throw new Error("the local Worker did not become ready: see worker.log");
}

function fill(value, ctx) {
  return String(value).replace(/\{(base|out|scratch|verifyToken|appSecret)\}/g, (_, k) => ctx[k]);
}
const fillAll = (object, ctx) => Object.fromEntries(Object.entries(object ?? {}).map(([k, v]) => [k, fill(v, ctx)]));
const resolveEnv = (env, seed, ctx) => fillAll(typeof env === "function" ? env(seed) : env, ctx);

async function runSeed(check, ctx) {
  if (!check.seed) return null;
  const demo = check.seed === "demo";
  const script = demo ? "demo-local-seed.mjs" : check.seed.script;
  const args = demo
    ? [ctx.base, ctx.state, ...(check.worker?.env ? [check.worker.env] : []), ...(check.seedFlags ?? [])]
    : check.seed.args.map((a) => fill(a, ctx));
  const r = await node([path.join(SCRIPTS, script), ...args], {
    env: fillAll(check.seedEnv, ctx),
    tee: path.join(ctx.evidence, "seed.log"),
    keepStdout: true,
  });
  if (r.code !== 0) throw new Error(`the seed ${script} failed: see seed.log`);
  return r.stdout;
}

function contextFor(run, check) {
  const ctx = {
    scratch: path.join(run.scratch, check.id),
    evidence: path.join(run.evidence, check.id),
    core: run.core,
    verifyToken: randomBytes(18).toString("base64url"),
    appSecret: randomBytes(18).toString("base64url"),
  };
  ctx.state = path.join(ctx.scratch, "state");
  fs.mkdirSync(ctx.scratch, { recursive: true });
  fs.mkdirSync(ctx.evidence, { recursive: true });
  return ctx;
}

async function launch(run, check, ctx) {
  const worker = check.worker === false ? null : await startWorker(run, check, ctx);
  ctx.base = worker?.base;
  try {
    for (const step of check.prepare ?? []) {
      const [script, ...args] = step.map((a) => fill(a, ctx));
      const r = await node([path.join(SCRIPTS, script), ...args], { tee: path.join(ctx.evidence, "prepare.log") });
      if (r.code !== 0) throw new Error(`${script} failed: see prepare.log`);
    }
  } catch (e) {
    if (worker) await stop(worker.child);
    throw e;
  }
  return worker;
}

function commandFor(check, one, seedOut, ctx) {
  const seed = seedOut && (check.seed === "demo" || typeof check.env === "function") ? JSON.parse(seedOut) : null;
  return {
    args: [path.join(SCRIPTS, check.script), ...one.args.map((a) => fill(a, ctx))],
    env: { ...resolveEnv(check.env, seed, ctx), ...(ctx.core ? check.coreEnv : null) },
    input: typeof check.stdin === "function" ? check.stdin(JSON.parse(seedOut)) : check.stdin === "seed" ? seedOut : "",
  };
}

const secondsSince = (t) => Math.round((Date.now() - t) / 1000);

async function runCheck(run, check) {
  const started = Date.now();
  const result = {
    id: check.id,
    feature: check.feature,
    kind: check.kind,
    script: check.script,
    ok: false,
    passed: 0,
    failed: 0,
    failures: [],
    phases: {},
  };
  let phase = started;
  const lap = (name) => {
    result.phases[name] = secondsSince(phase);
    phase = Date.now();
  };
  const ctx = contextFor(run, check);
  const runLog = path.join(ctx.evidence, "run.log");
  let worker = null;
  try {
    worker = await launch(run, check, ctx);
    lap("worker");
    let seedOut = await runSeed(check, ctx);
    lap("seed");
    const codes = [];
    for (const [i, one] of check.runs.entries()) {
      if (one.reseed && i > 0) seedOut = await runSeed(check, ctx);
      ctx.out = path.join(ctx.evidence, "shots", one.label ?? "");
      if (one.label) fs.appendFileSync(runLog, `=== ${one.label}\n`);
      const { args, env, input } = commandFor(check, one, seedOut, ctx);
      const r = await node(args, {
        env,
        input,
        tee: runLog,
        minutes: check.minutes ?? DEFAULT_MINUTES,
        onLine: (line) => {
          if (/^PASS\b/.test(line)) result.passed++;
          else if (/^(FAIL|PROBLEM)\b/.test(line) || /^(NOTE\s+)?[\w/ -]*\bstopped\b/.test(line)) {
            result.failed++;
            result.failures.push((one.label ? `[${one.label}] ` : "") + line.slice(0, 400));
          }
        },
      });
      codes.push(r.code);
      if (r.timedOut) result.failures.push(`stopped after ${check.minutes ?? DEFAULT_MINUTES} minutes`);
    }
    lap("script");
    result.exit = codes.join(",");
    result.ok = codes.every((c) => c === 0) && result.failed === 0;
    if (!result.ok && !result.failures.length) result.failures.push(`exit ${result.exit} with no FAIL line: see run.log`);
  } catch (e) {
    result.failures.push(e.message);
  } finally {
    if (worker) await stop(worker.child);
    if (!run.keep) fs.rmSync(ctx.scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  result.seconds = secondsSince(started);
  return result;
}

const strayVars = () => fs.readdirSync(API).filter((f) => /^\.dev\.vars|^\.env/.test(f));

function doctor(browsers = true) {
  const rows = [];
  const say = (ok, what, detail = "") => rows.push({ ok, line: `${ok ? "ok  " : "FAIL"}  ${what}${detail ? `: ${detail}` : ""}` });
  const major = Number(process.versions.node.split(".")[0]);
  say(major >= 24, "Node 24 or later (the scripts import TypeScript)", process.versions.node);
  say(fs.existsSync(WRANGLER) && fs.existsSync(VITE), "packages installed", "pnpm install --frozen-lockfile");
  const stray = strayVars();
  say(!stray.length, "no settings file in apps/api", stray.length ? `move ${stray.join(", ")} away: a local Worker would load it` : "");
  if (browsers) {
    say(
      process.platform !== "win32",
      "Linux or macOS for browser checks (the proofs are written for Playwright there; from Windows: vp remote run ...)",
      process.platform,
    );
    try {
      const pw = createRequire(path.join(SCRIPTS, "x.cjs"))(process.env.PLAYWRIGHT || "playwright");
      for (const engine of ["chromium", "webkit"]) {
        const exe = pw[engine].executablePath();
        say(
          fs.existsSync(exe),
          `Playwright ${engine}`,
          fs.existsSync(exe) ? "" : "node node_modules/playwright/cli.js install chromium webkit",
        );
      }
    } catch {
      say(false, "Playwright", "pnpm install --frozen-lockfile");
    }
    for (const tool of ["pdfinfo", "pdftoppm", "pdftotext", "unzip", "npx"]) {
      const found = spawnSync(process.platform === "win32" ? "where" : "which", [tool]).status === 0;
      say(found, `${tool} on PATH`, found ? "" : "poppler-utils and unzip");
    }
  }
  say(true, "commit", git("rev-parse", "--short", "HEAD") + (git("status", "--porcelain") ? " with uncommitted changes" : ""));
  return rows;
}

function cmdList() {
  for (const feature of FEATURES) {
    log(feature);
    for (const c of CHECKS.filter((x) => x.feature === feature))
      log(`  ${(c.set ?? "").padEnd(5)} ${c.id.padEnd(24)} ${c.kind.padEnd(8)} scripts/${c.script}`);
  }
  const count = (name) => CHECKS.filter((c) => SETS[name].includes(c.set)).length;
  log(`\n${CHECKS.length} checks; ${count("core")} in "core" (pull requests), ${count("main")} in "main" (a push to main, core included)`);
}

function cmdDoctor() {
  const rows = doctor();
  for (const r of rows) log(r.line);
  return rows.every((r) => r.ok) ? 0 : 1;
}

async function openRun(opts, needsBuild, codeOnCtrlC = 130) {
  const id = opts.runId ?? `${stamp()}-${git("rev-parse", "--short", "HEAD")}`;
  const run = {
    id,
    keep: opts.keep,
    core: opts.names.every((name) => name === "core"),
    templates: {},
    scratch: fs.mkdtempSync(path.join(os.tmpdir(), "vp-")),
    evidence: opts.evidence ?? path.join(ROOT, "evidence", "verify", id),
  };
  fs.mkdirSync(run.evidence, { recursive: true });
  childEnv.WRANGLER_LOG_PATH = path.join(run.scratch, "wrangler-logs");
  const builds = path.join(API, ".wrangler", "tmp");
  const before = new Set(fs.existsSync(builds) ? fs.readdirSync(builds) : []);
  run.close = async () => {
    for (const child of [...live]) await stop(child);
    if (!run.keep) fs.rmSync(run.scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    if (process.platform === "win32" && fs.existsSync(builds))
      for (const name of fs.readdirSync(builds))
        if (!before.has(name)) fs.rmSync(path.join(builds, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  run.leaving = false;
  const leave = () => {
    if (run.leaving) return;
    run.leaving = true;
    void run.close().then(() => process.exit(codeOnCtrlC));
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, leave);
  for (const stream of [process.stdout, process.stderr]) stream.on("error", leave);
  if (opts.build && needsBuild) {
    const built = await node([VITE, "build"], { cwd: WEB, tee: path.join(run.evidence, "build.log") });
    if (built.code !== 0) throw new Error("the web build failed: see build.log");
  }
  if (needsBuild && !fs.existsSync(path.join(WEB, "dist", "index.html")))
    throw new Error("apps/web/dist is missing: run without --no-build");
  return run;
}

function blocked(browsers) {
  const failed = doctor(browsers).filter((r) => !r.ok);
  for (const r of failed) log(r.line);
  return failed.length > 0;
}

async function cmdRun(argv) {
  const opts = parseArgs(argv);
  const checks = select(opts.names).filter((_, i) => i % opts.shard.n === opts.shard.k - 1);
  if (!checks.length) {
    log(`shard ${opts.shard.k}/${opts.shard.n} of ${opts.names.join(" ")} has no checks`);
    return 0;
  }
  if (blocked(checks.some((c) => c.kind === "browser"))) return 2;
  const started = Date.now();
  const results = [];
  const run = await openRun(
    opts,
    checks.some((c) => c.worker !== false),
  );
  try {
    const shard = opts.shard.n > 1 ? ` (shard ${opts.shard.k}/${opts.shard.n}: ${checks.map((c) => c.id).join(", ")})` : "";
    log(`run ${run.id}: ${checks.length} checks${shard}, ${opts.jobs} at once, evidence in ${run.evidence}`);
    environmentsOf(checks)
      .reduce((before, env) => before.then(() => template(run, env)), Promise.resolve())
      .catch(() => {});
    for (const c of checks) if (run.core && c.coreEnv) log(`  ${c.id} runs with ${JSON.stringify(c.coreEnv)}`);
    const queue = [...checks];
    const worker = async () => {
      for (let check = queue.shift(); check; check = queue.shift()) {
        const r = await runCheck(run, check);
        results.push(r);
        const phases = Object.entries(r.phases)
          .map(([name, s]) => `${name} ${s}`)
          .join(", ");
        log(
          `${r.ok ? "PASS" : "FAIL"}  ${r.id.padEnd(24)} ${String(r.passed).padStart(4)} passed ${String(r.failed).padStart(3)} failed ${String(r.seconds).padStart(5)} s  (${phases})`,
        );
        for (const f of r.failures) log(`        ${f}`);
      }
    };
    await Promise.all(Array.from({ length: Math.min(opts.jobs, checks.length) }, worker));
  } finally {
    await run.close();
  }
  results.sort((a, b) => CHECKS.findIndex((c) => c.id === a.id) - CHECKS.findIndex((c) => c.id === b.id));
  const bad = results.filter((r) => !r.ok);
  const total = {
    run: run.id,
    commit: git("rev-parse", "HEAD"),
    seconds: Math.round((Date.now() - started) / 1000),
    checks: results.length,
    failedChecks: bad.length,
    passed: results.reduce((n, r) => n + r.passed, 0),
    failed: results.reduce((n, r) => n + r.failed, 0),
  };
  fs.writeFileSync(path.join(run.evidence, "summary.json"), JSON.stringify({ ...total, results }, null, 1) + "\n");
  const table = results.map(
    (r) => `${r.ok ? "PASS" : "FAIL"}  ${r.feature.padEnd(22)} ${r.id.padEnd(24)} ${r.passed} passed, ${r.failed} failed, ${r.seconds} s`,
  );
  const tail = `${total.checks - bad.length} of ${total.checks} checks passed (${total.passed} lines passed, ${total.failed} failed) in ${total.seconds} s, commit ${total.commit.slice(0, 7)}`;
  fs.writeFileSync(path.join(run.evidence, "summary.txt"), [...table, "", tail, ""].join("\n"));
  log(`\n${tail}`);
  return bad.length ? 1 : 0;
}

async function cmdServe(argv) {
  const opts = parseArgs(argv);
  const [check, ...more] = select(opts.names);
  if (more.length || check.worker === false) throw new Error("vp serve takes one check that has a Worker");
  if (blocked(false)) return 2;
  const run = await openRun(opts, true);
  try {
    const ctx = contextFor(run, check);
    await launch(run, check, ctx);
    const seedOut = await runSeed(check, ctx);
    const seedFile = path.join(ctx.scratch, "seed.json");
    if (seedOut) fs.writeFileSync(seedFile, seedOut, { mode: 0o600 });
    ctx.out = path.join(ctx.evidence, "shots");
    const { args, env } = commandFor(check, check.runs[0], seedOut, ctx);
    const settings = Object.entries(env).map(([k, v]) => `${k}=${/TOTP|PASSWORD|SECRET|TOKEN/.test(k) ? "<in the seed file>" : v}`);
    const shown = args.map((a) => (path.isAbsolute(a) && !path.relative(ROOT, a).startsWith("..") ? path.relative(ROOT, a) : a));
    log(`serving ${check.id} at ${ctx.base} (Ctrl-C stops it and deletes its data)`);
    log(`the script: ${[...settings, "node", ...shown].join(" ")}${seedOut ? ` < ${seedFile}` : ""}`);
    await new Promise(() => setInterval(() => {}, 60_000));
  } finally {
    await run.close();
  }
}

const DEMO = { id: "demo", worker: { env: "staging" }, seed: "demo", seedFlags: ["--to-try-out"] };
const DEMO_ROLES = {
  admin: ["Admin", "everything: the events, the team, the settings, the senders"],
  manager: ["Event manager", "every event: the guest list, the import, invitations, seating, the report"],
  coordinator: ["Coordinator", "the guest list, to call guests and set their answers"],
  coordinator2: ["Coordinator", "the same, to try two people on one guest"],
  door: ["Door staff", "the door list of today's wedding, to let guests in"],
  client: ["Client", "the dashboard and the report, with no phone number or email"],
};

function showDemo(base, accounts) {
  log(`\nProtocol is running at ${base}\n`);
  for (const [key, { email, password }] of Object.entries(accounts)) {
    const [role, sees] = DEMO_ROLES[key];
    log(`${role}: ${sees}\n    ${email}\n    ${password}`);
  }
  log(`\nThe admin also needs a 6-digit code. Add this key to an authenticator app, or use the code below.\n    ${accounts.admin.totp}`);
  const showCode = () =>
    log(`    code now: ${totp(accounts.admin.totp)} (it changes every 30 seconds; press Enter to print the current one)`);
  showCode();
  process.stdin.on("data", showCode);
  log("\nThe people are invented, and the WhatsApp and mail senders are fakes: nothing leaves this machine.");
  log("Ctrl-C stops the app and deletes its data.");
}

async function cmdDemo(argv) {
  const opts = parseArgs(argv);
  if (opts.names.length) throw new Error("vp demo takes no names");
  if (blocked(false)) return 2;
  log(`${opts.build ? "Building the web app and starting it" : "Starting the app"} on this machine. This can take a minute or two.`);
  const run = await openRun(opts, true, 0);
  try {
    const ctx = contextFor(run, DEMO);
    const worker = await launch(run, DEMO, ctx);
    showDemo(ctx.base, JSON.parse(await runSeed(DEMO, ctx)).accounts);
    await new Promise((resolve) => worker.child.once("close", resolve));
    const CTRL_C_REACHES_THE_WORKER_FIRST_MS = 1000;
    await sleep(CTRL_C_REACHES_THE_WORKER_FIRST_MS);
    if (run.leaving) return 0;
    throw new Error(`the app stopped by itself: see ${path.join(ctx.evidence, "worker.log")}`);
  } finally {
    await run.close();
  }
}

function cmdRemote(argv) {
  if (!REMOTE.host)
    throw new Error(
      'set VP_REMOTE to the machine to run on, as ssh knows it, for example VP_REMOTE=me@build-box (SKILL.md, "On another machine")',
    );
  const [sub, ...rest] = argv;
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  const sha = git("rev-parse", "HEAD");
  const slug = (branch === "HEAD" ? sha.slice(0, 10) : branch).replace(/[^A-Za-z0-9._-]+/g, "-");
  const tree = `$HOME/${REMOTE.worktrees}/verify-${slug}`;
  const ssh = (script) => spawnSync("ssh", ["-o", "BatchMode=yes", REMOTE.host, script], { stdio: "inherit" }).status ?? 1;
  const opts = parseArgs(rest);
  const [id] = opts.names;
  const dir = (run) => `${tree}/evidence/verify/${run}`;
  const follow = (run) => {
    const local = opts.evidence ?? path.join(ROOT, "evidence", "verify", run);
    const code = ssh(`cd "${dir(run)}" && tail --pid="$(cat pid.txt)" -n +1 -f console.txt; exit "$(cat exit.txt 2>/dev/null || echo 1)"`);
    fs.mkdirSync(local, { recursive: true });
    const fetched = spawnSync(
      "bash",
      [
        "-c",
        `ssh -o BatchMode=yes ${REMOTE.host} 'tar -C "${dir(run)}" -czf - .' | tar -xzf - -C "$1"`,
        "vp",
        local.split(path.sep).join("/"),
      ],
      { stdio: "inherit" },
    );
    log(fetched.status === 0 ? `evidence: ${local}` : `the evidence stayed on ${REMOTE.host}: ${dir(run)}`);
    if (fetched.status === 0 && !fs.existsSync(path.join(local, "exit.txt")))
      log(`the run has not ended on ${REMOTE.host}: vp remote wait ${run}`);
    return code;
  };
  if (sub === "clean")
    return ssh(
      `cd "$HOME/${REMOTE.repo}" && git worktree remove --force "${tree}" && git update-ref -d refs/verify/${slug}; git worktree prune`,
    );
  if (sub === "wait" && id) return follow(id);
  if (sub === "stop" && id)
    return ssh(
      `cd "${dir(id)}" && pid="$(cat pid.txt)" && { kill -TERM -- "-$pid" 2>/dev/null; while pgrep -s "$pid" >/dev/null; do sleep 1; done; echo stopped; }`,
    );
  if (sub !== "run") throw new Error("vp remote run <names...> | vp remote wait <run id> | vp remote stop <run id> | vp remote clean");
  select(opts.names);
  if (git("status", "--porcelain")) throw new Error("commit first: the other machine runs a commit, not the working folder");
  const run = `${stamp()}-${sha.slice(0, 7)}`;
  const push = spawnSync("git", ["push", "--force", "--quiet", `${REMOTE.host}:${REMOTE.repo}`, `${sha}:refs/verify/${slug}`], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (push.status !== 0) throw new Error(`could not send the commit to ${REMOTE.host}:${REMOTE.repo} (SKILL.md, "On another machine")`);
  const flags = [`--jobs ${opts.jobs}`, opts.build ? "" : "--no-build", `--run-id ${run}`].join(" ");
  const started = ssh(
    [
      "set -e",
      `cd "$HOME/${REMOTE.repo}"`,
      `if [ -d "${tree}" ]; then git -C "${tree}" checkout --quiet --force --detach ${sha}; else git worktree add --quiet --detach "${tree}" ${sha}; fi`,
      `cd "${tree}"`,
      "corepack pnpm install --frozen-lockfile --reporter=silent",
      "node node_modules/playwright/cli.js install chromium webkit >/dev/null",
      `mkdir -p "${dir(run)}"`,
      `setsid nohup sh -c 'node ${SELF} run ${opts.names.join(" ")} ${flags}; echo $? > "${dir(run)}/exit.txt"' > "${dir(run)}/console.txt" 2>&1 < /dev/null &`,
      `echo $! > "${dir(run)}/pid.txt"`,
    ].join("\n"),
  );
  if (started !== 0) throw new Error(`could not start the run on ${REMOTE.host}`);
  log(
    `run ${run} on ${REMOTE.host}. If this session drops, the run goes on there: "vp remote wait ${run}" follows it again, "vp remote stop ${run}" stops it.`,
  );
  return follow(run);
}

const [command, ...argv] = process.argv.slice(2);
try {
  if (command === "list") cmdList();
  else if (command === "doctor") process.exitCode = cmdDoctor();
  else if (command === "run") process.exitCode = await cmdRun(argv);
  else if (command === "demo") process.exitCode = await cmdDemo(argv);
  else if (command === "serve") process.exitCode = await cmdServe(argv);
  else if (command === "remote") process.exitCode = cmdRemote(argv);
  else log(HELP);
} catch (e) {
  console.error(`vp: ${e.message}`);
  process.exitCode = 2;
}
