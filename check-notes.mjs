import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const [notesPath, ...scope] = process.argv.slice(2);
if (!notesPath || scope.length === 0) {
  console.error("usage: node check-notes.mjs <notes file> <file or folder>...");
  process.exit(2);
}

const CODE_NAME = /^\.?[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*(\(\))?$/;
const FILE_HEADING = /^###\s+(.+?)\s*$/;
const words = new Set();
const wordsByFile = [];
const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z", "--", ...scope], { encoding: "utf8" })
  .split("\0")
  .filter((f) => f && !/\.(png|jpe?g|svg|woff2?|ico)$/i.test(f));
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  const own = new Set();
  for (const word of text.match(/[A-Za-z_$][\w$-]*/g) ?? []) {
    own.add(word);
    for (const part of word.split("-")) own.add(part);
  }
  for (const word of own) words.add(word);
  wordsByFile.push(own);
}

const pathsOfHeading = (heading) => {
  const [first, ...siblings] = heading.split(/,\s*/);
  return [first, ...siblings.map((name) => (name.includes("/") ? name : join(dirname(first), name).replaceAll("\\", "/")))];
};

const globToPattern = (glob) => new RegExp(`^${glob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*")}$`);
const fileExists = (path) => (path.includes("*") ? files.some((f) => globToPattern(path).test(f)) : existsSync(path));

const missing = [];
readFileSync(notesPath, "utf8")
  .split("\n")
  .forEach((line, i) => {
    const where = `${notesPath}:${i + 1}`;
    const heading = FILE_HEADING.exec(line);
    if (heading)
      for (const path of pathsOfHeading(heading[1])) if (!fileExists(path)) missing.push(`${where}: heading \`${path}\` (no such file)`);
    for (const [, token] of line.matchAll(/`([^`\n]+)`/g)) {
      if (!CODE_NAME.test(token)) continue;
      const parts = token.replace(/^\./, "").replace(/\(\)$/, "").split(".");
      const absent = parts.filter((p) => !words.has(p));
      if (absent.length) missing.push(`${where}: \`${token}\` (${absent.join(", ")} not found)`);
      else if (parts.length > 1 && !wordsByFile.some((own) => parts.every((p) => own.has(p))))
        missing.push(`${where}: \`${token}\` (its parts are in no one file together)`);
    }
  });
if (missing.length) {
  console.log(missing.join("\n"));
  console.log(`\n${missing.length} names in the notes match no code. A note goes when its code goes; fix the name or delete the note.`);
  process.exit(1);
}
