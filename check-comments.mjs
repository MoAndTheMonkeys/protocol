import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import ts from "typescript";

const TOOL_PRAGMAS = [/^\/\/\/\s*<reference\s/, /^\/\/\s*@vitest-environment\s/, /^\/\*\s*@vite-ignore\s*\*\/$/];
const SCRIPT_KINDS = {
  ts: ts.ScriptKind.TS,
  mts: ts.ScriptKind.TS,
  cts: ts.ScriptKind.TS,
  tsx: ts.ScriptKind.TSX,
  js: ts.ScriptKind.JS,
  mjs: ts.ScriptKind.JS,
  cjs: ts.ScriptKind.JS,
  jsx: ts.ScriptKind.JSX,
  json: ts.ScriptKind.JSON,
  jsonc: ts.ScriptKind.JSON,
};
const RELEASE_OF_A_PINNED_ACTION = /^# v\d+(\.\d+)*$/;
const HASH_LINE_FILES = new Set(["_headers", "_redirects"]);

function scriptComments(text, kind) {
  const file = ts.createSourceFile("file", text, ts.ScriptTarget.Latest, true, kind);
  const found = new Map();
  const take = (ranges) => {
    for (const r of ranges ?? []) found.set(r.pos, { start: r.pos, end: r.end, whole: null });
  };
  const visit = (node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    if (ts.isJsxExpression(node) && !node.expression) {
      const inner = text.slice(node.getStart(file) + 1, node.end - 1).trim();
      if (inner) {
        found.set(node.getStart(file), { start: node.getStart(file), end: node.end, whole: true });
        return;
      }
    }
    const children = node.getChildren(file);
    if (children.length === 0) {
      if (node.kind !== ts.SyntaxKind.JsxText) {
        take(ts.getLeadingCommentRanges(text, node.pos));
        take(ts.getTrailingCommentRanges(text, node.end));
      }
      return;
    }
    children.forEach(visit);
  };
  visit(file);
  take(ts.getLeadingCommentRanges(text, file.endOfFileToken.pos));
  return [...found.values()].filter((c) => !TOOL_PRAGMAS.some((p) => p.test(text.slice(c.start, c.end).trim())));
}

function cssComments(text) {
  const found = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      for (i++; i < text.length && text[i] !== ch && text[i] !== "\n"; i++) if (text[i] === "\\") i++;
    } else if (ch === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      const end = close < 0 ? text.length : close + 2;
      found.push({ start: i, end });
      i = end - 1;
    }
  }
  return found;
}

function patternComments(text, pattern) {
  return [...text.matchAll(pattern)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

function commentsIn(path, text) {
  const name = path.split("/").pop();
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  if (HASH_LINE_FILES.has(name)) return patternComments(text, /^[ \t]*#.*$/gm);
  if (ext === "css") return cssComments(text);
  if (ext === "html") return patternComments(text, /<!--[\s\S]*?-->/g);
  if (ext === "yml" || ext === "yaml")
    return patternComments(text, /(?<=^|[ \t])#.*$/gm).filter((c) => !RELEASE_OF_A_PINNED_ACTION.test(text.slice(c.start, c.end)));
  if (ext in SCRIPT_KINDS) return scriptComments(text, SCRIPT_KINDS[ext]);
  return null;
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function stripped(text, comments) {
  let out = text;
  for (const c of [...comments].sort((a, b) => b.start - a.start)) {
    const lineStart = out.lastIndexOf("\n", c.start - 1) + 1;
    const nextBreak = out.indexOf("\n", c.end);
    const lineEnd = nextBreak < 0 ? out.length : nextBreak;
    const before = out.slice(lineStart, c.start);
    const after = out.slice(c.end, lineEnd);
    if (!before.trim() && !after.trim()) {
      out = out.slice(0, lineStart) + out.slice(nextBreak < 0 ? lineEnd : lineEnd + 1);
    } else {
      out = out.slice(0, c.start).replace(/[ \t]+$/, after.trim() ? " " : "") + out.slice(c.end).replace(/^[ \t]+/, "");
    }
  }
  return out;
}

const args = process.argv.slice(2);
const strip = args.includes("--strip");
const scope = args.filter((a) => a !== "--strip");
if (scope.length === 0) {
  console.error("usage: node check-comments.mjs [--strip] <file or folder>...");
  process.exit(2);
}
const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z", "--", ...scope], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean);
const hits = [];
for (const path of files) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    continue;
  }
  const comments = commentsIn(path, text);
  if (!comments || comments.length === 0) continue;
  if (strip) {
    writeFileSync(path, stripped(text, comments));
    continue;
  }
  for (const c of comments) {
    hits.push(`${path}:${lineOf(text, c.start)}: ${text.slice(c.start, c.end).split("\n")[0].trim().slice(0, 120)}`);
  }
}
if (strip) process.exit(0);
if (hits.length > 0) {
  console.log(hits.join("\n"));
  console.log(
    `\n${hits.length} comments. Make the code say it with a name, a type or a test title; an outside constraint goes in docs/NOTES.md, naming the code it explains.`,
  );
  process.exit(1);
}
