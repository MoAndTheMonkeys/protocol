import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { failReasonOf } from "../src/lib/failText.ts";
import { answerLine } from "../src/lib/guestList.ts";
import type { WordsUnit } from "../src/strings.ts";
import { ar as arCore } from "../src/strings-ar.ts";
import { en as enCore } from "../src/strings-en.ts";
import { ALL_WORDS_UNITS, unitWords } from "./words.ts";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
const files: string[] = [];
(function walk(dir: string) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else if (/\.tsx?$/.test(name)) files.push(relative(SRC, full).split("\\").join("/"));
  }
})(SRC);
const text = Object.fromEntries(files.map((f) => [f, readFileSync(join(SRC, f), "utf8")]));
const isWords = (f: string) => /^strings[-.]/.test(f);
const target = (from: string, spec: string) => {
  const to = posix.normalize(posix.join(posix.dirname(from), spec));
  return spec.startsWith(".") && to in text ? to : null;
};
const statics = (f: string) =>
  [...text[f]!.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm)].flatMap(
    (m) => target(f, m[1]!) ?? [],
  );
const dynamics = (f: string) => [...text[f]!.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)].flatMap((m) => target(f, m[1]!) ?? []);
const closure = (roots: string[], stop: Set<string> = new Set()) => {
  const seen = new Set<string>();
  const todo = [...roots];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f) || stop.has(f)) continue;
    seen.add(f);
    todo.push(...statics(f));
  }
  return seen;
};
const FIRST = closure(["main.tsx"]);

const SCREEN = /screen\(\s*\(\) => import\("([^"]+)"\),\s*"(\w+)"(?:,\s*\[([^\]]*)\])?\s*,?\s*\)/g;
const screens = files.flatMap((f) =>
  [...text[f]!.matchAll(SCREEN)].map((m) => ({
    at: f,
    page: target(f, m[1]!)!,
    name: m[2]!,
    words: (m[3] ?? "").split(",").flatMap((w) => /"(\w+)"/.exec(w)?.[1] ?? []) as WordsUnit[],
  })),
);
const screenCalls = files.reduce((n, f) => n + (isWords(f) || f === "screen.tsx" ? 0 : [...text[f]!.matchAll(/\bscreen\(/g)].length), 0);

const unitOf = new Map<string, WordsUnit>();
for (const unit of ALL_WORDS_UNITS) for (const key of Object.keys(unitWords.ar[unit])) unitOf.set(key, unit);
const keysRead = (f: string) => new Set([...text[f]!.matchAll(/\bt\.(\w+)/g)].map((m) => m[1]!));
const unitsRead = (modules: Iterable<string>) => {
  const read = new Map<WordsUnit, string>();
  for (const f of modules) if (!isWords(f)) for (const key of keysRead(f)) if (unitOf.has(key)) read.set(unitOf.get(key)!, `${f} t.${key}`);
  return read;
};
const lazyReach = (root: string) => {
  const reach = new Set<string>();
  const todo = [root];
  while (todo.length) {
    for (const f of closure([todo.pop()!], FIRST)) {
      if (reach.has(f)) continue;
      reach.add(f);
      todo.push(...dynamics(f).filter((d) => !FIRST.has(d)));
    }
  }
  return reach;
};

describe("each screen's words load with its screen", () => {
  it("every screen() names its page and its words in a form this check reads", () => {
    expect(screens.length).toBe(screenCalls);
    for (const s of screens) expect(s.page, `${s.at} ${s.name}`).toBeTruthy();
  });

  it("the first load holds no words unit's module", () => {
    const unitFiles = ALL_WORDS_UNITS.flatMap((unit) => [`strings-${unit}.ts`, `strings-${unit}-en.ts`]);
    for (const f of unitFiles) expect(text[f], f).toBeDefined();
    expect(unitFiles.filter((f) => FIRST.has(f))).toEqual([]);
  });

  it("the first load reads only words in the first load", () => {
    expect([...unitsRead(FIRST)]).toEqual([]);
  });

  it("each screen declares every words unit its code reads", () => {
    const missing = screens.flatMap((s) =>
      [...unitsRead(lazyReach(s.page))]
        .filter(([unit]) => !s.words.includes(unit))
        .map(([unit, where]) => `${s.name} needs "${unit}" (${where})`),
    );
    expect(missing).toEqual([]);
  });

  it("code loaded later outside a screen reads only words in the first load", () => {
    const pages = new Set(screens.map((s) => s.page));
    const roots = [...FIRST].flatMap(dynamics).filter((d) => !FIRST.has(d) && !pages.has(d) && !isWords(d));
    const read = roots.flatMap((r) => [...unitsRead(lazyReach(r))].map(([unit, where]) => `${r} reads "${unit}" (${where})`));
    expect(read).toEqual([]);
  });

  it("code hands the words object only to helpers whose words are in the first load", () => {
    const handed = files.flatMap((f) => (isWords(f) ? [] : [...text[f]!.matchAll(/(?<![.\w])(\w+)\(\s*t\s*[,)]/g)].map((m) => m[1]!)));
    expect([...new Set(handed)].sort()).toEqual(["answerLine", "failReasonOf"]);
    expect(failReasonOf(arCore, { errorCode: null, auto: null, heldRetry: null })).toBe(arCore.failOther);
    expect(answerLine(enCore, "link", null)).toBe(enCore.answeredBy(enCore.viaName.link!));
  });

  it("no key is in two places, so a unit never overwrites another's words", () => {
    for (const lang of ["ar", "en"] as const) {
      const seen = new Map<string, string>(Object.keys(lang === "ar" ? arCore : enCore).map((k) => [k, "core"]));
      const twice: string[] = [];
      for (const unit of ALL_WORDS_UNITS)
        for (const key of Object.keys(unitWords[lang][unit])) {
          if (seen.has(key)) twice.push(`${lang} ${key}: ${seen.get(key)} and ${unit}`);
          seen.set(key, unit);
        }
      expect(twice).toEqual([]);
    }
  });

  it("each unit has the same keys in Arabic and English", () => {
    expect(Object.keys(enCore).sort()).toEqual(Object.keys(arCore).sort());
    for (const unit of ALL_WORDS_UNITS)
      expect(Object.keys(unitWords.en[unit]).sort(), unit).toEqual(Object.keys(unitWords.ar[unit]).sort());
  });
});
