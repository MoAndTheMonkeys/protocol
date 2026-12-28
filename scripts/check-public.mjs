import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PRIVATE_WORDS = join(ROOT, "internal", "public-denylist.txt");
const NOBODY = "(?:me|user|runner|you|public|shared|<[^>]*>)(?![\\w.-])";
const TEST_DOMAINS = "(?:[a-z0-9-]+\\.)*(?:example|test|invalid)(?:\\.[a-z]+)?|users\\.noreply\\.github\\.com|anthropic\\.com";
const TEXT_PATTERNS = [
  ["a Windows user folder", new RegExp(`\\b[a-z]:[\\\\/]+[u]sers[\\\\/]+(?!${NOBODY}|[<{%$\\\\[])[\\w.-]+`, "i")],
  ["a Mac or Linux home folder", new RegExp(`(?<![\\w.:*])/(?:[U]sers|[h]ome)/(?!${NOBODY}|[<{$\\\\[(])[\\w.-]+`)],
  ["an email address", new RegExp(`\\b[\\w.%+-]+@(?!(?:${TEST_DOMAINS})\\b)(?:[a-z0-9-]+\\.)+[a-z]{2,}\\b`, "i")],
  [
    "a key",
    /-----[B]EGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|sk-[\w-]{20,}|re_[A-Za-z0-9]{8,}_[\w]{16,}|AKIA[0-9A-Z]{16})\b/,
  ],
  ["a Cloudflare database id", /"database_id":\s*"(?!0{8}-)[0-9a-f-]{36}"/],
];
const NAME_PATTERNS = [
  ["a recording", /\.(mp4|mov|mkv|webm|avi|wav|mp3|m4a)$/i],
  ["a database, a spreadsheet or a log", /\.(db|sqlite3?|xlsx?|csv|log)$/i],
  ["a key or settings file", /(^|\/)(\.env|\.dev\.vars|wrangler\.deploy\.|site\.deploy\.)|\.(pem|key|p12|pfx)$/i],
  ["a picture outside docs/images", /^(?!docs\/images\/|apps\/web\/public\/).*\.(png|jpe?g|gif|webp|bmp|heic|ico)$/i],
];
const WRITTEN_BY_TOOLS = ["pnpm-lock.yaml"];
const MADE_UP_ADDRESSES = new Map([
  ["packages/domain/test/domain.test.ts", 3],
  ["packages/domain/test/smartImport.test.ts", 2],
  ["apps/api/test/channels.test.ts", 7],
]);

const git = (...args) => execFileSync("git", ["-C", ROOT, ...args], { maxBuffer: 1 << 28 });
const names = (out) => out.toString("utf8").split("\0").filter(Boolean);
const privateWords = existsSync(PRIVATE_WORDS)
  ? readFileSync(PRIVATE_WORDS, "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
  : [];
const wholeWord = (word, flags) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, `${flags}u`);
const patternOf = (line) =>
  line.startsWith("csre:")
    ? new RegExp(line.slice(5), "u")
    : line.startsWith("re:")
      ? new RegExp(line.slice(3), "iu")
      : line.startsWith("cs:")
        ? wholeWord(line.slice(3), "")
        : wholeWord(line, "i");
const wordPatterns = privateWords.map((line) => ["a word on the private list", patternOf(line)]);

const hits = [];
function checkText(where, text, madeUpAddresses = 0, patterns = [...TEXT_PATTERNS, ...wordPatterns]) {
  let left = madeUpAddresses;
  text.split("\n").forEach((line, i) => {
    for (const [what, pattern] of patterns) {
      if (!pattern.test(line)) continue;
      if (what === "an email address" && left-- > 0) continue;
      hits.push(`${where}:${i + 1}: ${what}: ${line.trim().slice(0, 160)}`);
    }
  });
}
function checkFile(where, name, data) {
  for (const [what, pattern] of NAME_PATTERNS) if (pattern.test(name)) hits.push(`${where}: ${what}`);
  checkText(`${where} (its name)`, name);
  if (WRITTEN_BY_TOOLS.includes(name) || data.subarray(0, 8192).includes(0)) return;
  checkText(where, data.toString("utf8"), MADE_UP_ADDRESSES.get(name));
}
function checkCommits(range) {
  const seen = new Set();
  for (const sha of git("rev-list", "--reverse", range).toString().split("\n").filter(Boolean)) {
    const at = sha.slice(0, 9);
    checkText(`commit ${at} (who made it)`, git("show", "-s", "--format=%an <%ae>%n%cn <%ce>", sha).toString(), 0, wordPatterns);
    checkText(`commit ${at}`, git("show", "-s", "--format=%B", sha).toString());
    for (const entry of names(git("ls-tree", "-r", "-z", sha))) {
      if (seen.has(entry)) continue;
      seen.add(entry);
      const [meta, name] = entry.split("\t");
      checkFile(`${at}:${name}`, name, git("cat-file", "blob", meta.split(" ")[2]));
    }
  }
}

const [flag, range] = process.argv.slice(2);
if (flag === "--commits") checkCommits(range);
else
  for (const name of names(git("ls-files", "-z", "--cached", "--others", "--exclude-standard")))
    if (existsSync(join(ROOT, name))) checkFile(name, name, readFileSync(join(ROOT, name)));
for (const hit of hits) console.log(hit);
console.log(
  `check-public: ${hits.length} found ${privateWords.length ? `(with ${privateWords.length} private words)` : "(no private word list here, patterns only)"}`,
);
process.exitCode = hits.length ? 1 : 0;
