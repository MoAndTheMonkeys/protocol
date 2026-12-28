import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { proofs } from "./lib/report.cjs";

const TLA_TOOLS = {
  version: "1.7.4",
  url: "https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar",
  sha256: "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88",
};
const MINIMUM_JAVA = 11;
const USAGE = `usage: node scripts/model-check.mjs [--sensitivity] [--log <dir>]

Checks the TLA+ models in models/ with TLC and prints PASS or FAIL per model.
--sensitivity  also runs each model with one of the code's checks taken out, and expects TLC to find the counterexample
--log <dir>    keeps each TLC run's full output in that folder
Java ${MINIMUM_JAVA} or later: TLC_JAVA, else JAVA_HOME, else java on PATH. tla2tools.jar ${TLA_TOOLS.version} is cached in the system temp folder.`;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const models = join(root, "models");
const args = process.argv.slice(2);
if (args.includes("--help")) {
  console.log(USAGE);
  process.exit(0);
}
const sensitivity = args.includes("--sensitivity");
const { check, note, end } = proofs();
const logDir = args.includes("--log") ? resolve(args[args.indexOf("--log") + 1] ?? "") : null;

const shipped = [
  { model: "Access", expect: "pass" },
  { model: "Seats", expect: "pass" },
  { model: "Seats", expect: "pass", setting: "Numbered", value: "FALSE" },
  { model: "History", expect: "pass" },
];
const withoutCheck = (model, setting, value, violated) => ({ model, expect: "violation", setting, value, violated });
const variants = [
  withoutCheck("Access", "Unchecked", '{"org"}', "NoRequestBeyondAccess"),
  withoutCheck("Access", "Unchecked", '{"live"}', "NoRequestBeyondAccess"),
  withoutCheck("Access", "Unchecked", '{"reach"}', "NoRequestBeyondAccess"),
  withoutCheck("Seats", "Unchecked", '{"at"}', "VersionsOnlyGrow"),
  withoutCheck("Seats", "Unchecked", '{"partyAsRead"}', "SeatsWithinParty"),
  withoutCheck("Seats", "Unchecked", '{"fits"}', "ZoneNotOverUnlessAgreed"),
  withoutCheck("Seats", "Unchecked", '{"seatsFree"}', "NoSeatGivenTwice"),
  withoutCheck("History", "NonAtomic", "TRUE", "OneLinePerLandedChange"),
];
const runs = sensitivity ? [...shipped, ...variants] : shipped;

function javaCommand() {
  if (process.env.TLC_JAVA) return process.env.TLC_JAVA;
  if (process.env.JAVA_HOME) {
    const fromHome = join(process.env.JAVA_HOME, "bin", process.platform === "win32" ? "java.exe" : "java");
    if (existsSync(fromHome)) return fromHome;
  }
  return "java";
}

function javaMajor(java) {
  const r = spawnSync(java, ["-version"], { encoding: "utf8" });
  if (r.error) return null;
  const m = /version "(\d+)(?:\.(\d+))?/.exec(`${r.stderr}${r.stdout}`);
  if (!m) return null;
  return m[1] === "1" ? Number(m[2]) : Number(m[1]);
}

const sha256Of = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

async function tlaTools() {
  const folder = join(tmpdir(), "protocol-tla");
  const jar = join(folder, `tla2tools-${TLA_TOOLS.version}.jar`);
  if (existsSync(jar) && sha256Of(jar) === TLA_TOOLS.sha256) return jar;
  mkdirSync(folder, { recursive: true });
  const res = await fetch(TLA_TOOLS.url, { redirect: "follow" });
  if (!res.ok) throw new Error(`download of tla2tools.jar failed: ${res.status}`);
  const partial = `${jar}.${process.pid}.part`;
  writeFileSync(partial, Buffer.from(await res.arrayBuffer()));
  const got = sha256Of(partial);
  if (got !== TLA_TOOLS.sha256) {
    rmSync(partial, { force: true });
    throw new Error(`tla2tools.jar has SHA-256 ${got}, expected ${TLA_TOOLS.sha256}`);
  }
  renameSync(partial, jar);
  return jar;
}

function configFor(run, scratch) {
  const shippedConfig = join(models, `${run.model}.cfg`);
  if (!run.setting) return shippedConfig;
  const text = readFileSync(shippedConfig, "utf8");
  const line = new RegExp(`^(\\s*${run.setting}\\s*=\\s*).*$`, "m");
  if (!line.test(text)) throw new Error(`${run.model}.cfg has no ${run.setting}`);
  const variant = join(scratch, `${run.model}-${run.setting}-${run.value.replace(/\W/g, "")}.cfg`);
  writeFileSync(variant, text.replace(line, `$1${run.value}`));
  return variant;
}

function specBesideItsConfig(run, scratch) {
  const spec = join(models, `${run.model}.tla`);
  if (!run.setting) return spec;
  const copy = join(scratch, `${run.model}.tla`);
  copyFileSync(spec, copy);
  return copy;
}

const nameOf = (run) => (run.setting ? `${run.model} with ${run.setting} = ${run.value}` : run.model);

function checkModel(java, jar, run, scratch) {
  const started = performance.now();
  const meta = mkdtempSync(join(scratch, "states-"));
  const r = spawnSync(
    java,
    [
      `-Djava.io.tmpdir=${scratch}`,
      "-XX:+UseParallelGC",
      "-cp",
      jar,
      "tlc2.TLC",
      "-deadlock",
      "-workers",
      "auto",
      "-metadir",
      meta,
      "-config",
      configFor(run, scratch),
      specBesideItsConfig(run, scratch),
    ],
    { cwd: scratch, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  if (logDir) writeFileSync(join(logDir, `${nameOf(run).replace(/\W+/g, "-")}.log`), out);
  const distinct = [...out.matchAll(/([\d,]+) distinct states found/g)].at(-1)?.[1].replaceAll(",", "") ?? "?";
  const clean = /Model checking completed\. No error has been found\./.test(out);
  const violated = /Error: (?:Invariant|Action property) (\w+) is violated/.exec(out)?.[1] ?? null;
  const ok = run.expect === "pass" ? clean && r.status === 0 : violated === run.violated;
  const found = clean
    ? "no error"
    : violated
      ? `${violated} violated`
      : `TLC exit ${r.status}: ${out.split("\n").find((l) => /Error/.test(l)) ?? "no result"}`;
  const wanted = run.expect === "pass" ? "no error" : `${run.violated} violated`;
  check(ok, `${nameOf(run)}: ${found}, ${distinct} distinct states, ${seconds} s`, ok ? "" : `expected ${wanted}`);
}

const java = javaCommand();
const major = javaMajor(java);
if (major === null || major < MINIMUM_JAVA) {
  console.error(`TLC needs Java ${MINIMUM_JAVA} or later; ${java} is ${major ?? "missing"}. Set TLC_JAVA or JAVA_HOME.`);
  process.exit(2);
}
if (logDir) mkdirSync(logDir, { recursive: true });
const jar = await tlaTools();
const scratch = mkdtempSync(join(tmpdir(), "protocol-model-check-"));
const started = performance.now();
try {
  for (const run of runs) checkModel(java, jar, run, scratch);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
note(`${runs.length} runs in ${((performance.now() - started) / 1000).toFixed(1)} s`);
end();
