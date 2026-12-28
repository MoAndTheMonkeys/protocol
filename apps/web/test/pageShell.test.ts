import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Rolldown } from "vite";
import { headersFor, inlineEarlyScript, preloadFiles, readSiteSettings, scriptHash, sitePage, sourceLinks } from "../build/pageShell.ts";

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const EARLY = read("../early.js");
const page = inlineEarlyScript(read("../index.html"), EARLY);
const site = readSiteSettings(new URL("../", import.meta.url));
const headers = headersFor(read("../headers.txt"), EARLY, ["staging.example.com"]);

const rulesOf = (file: string) =>
  file
    .split(/\n(?=\S)/)
    .map((block) => block.trim().split("\n"))
    .map(([url, ...lines]) => ({ url, lines: lines.map((l) => l.trim()) }));

describe("the page shell", () => {
  it("carries the early reads inside the page, so they start with no request of their own", () => {
    const inline = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1];
    expect(inline).toBe(EARLY);
    expect(page).not.toContain("/assets/early.js");
  });

  it("lets the security policy run that inline script and no other", () => {
    const policy = rulesOf(headers)
      .find((r) => r.url === "/*")!
      .lines.find((l) => l.startsWith("Content-Security-Policy:"))!;
    expect(policy).toContain(`script-src 'self' ${scriptHash(EARLY)};`);
    expect(policy).not.toContain("unsafe-inline");
  });

  it("keeps built files for a year, since every name under /assets/ carries its content's hash", () => {
    expect(rulesOf(headers).find((r) => r.url === "/assets/*")?.lines).toEqual(["Cache-Control: public, max-age=31536000, immutable"]);
  });

  it("marks staging's pages noindex and leaves production's alone", () => {
    const robots = rulesOf(headers).filter((r) => r.lines.some((l) => l.startsWith("X-Robots-Tag:")));
    expect(robots.map((r) => r.url)).toEqual(["https://staging.example.com/*"]);
  });

  it("fills the about and privacy pages with the operator's name, address and date, as text", () => {
    const own = {
      ...site,
      operator: "Sample <Events>",
      contactEmail: "hello@sample.example",
      privacyUpdated: "2026-12-05",
      sourceUrl: "https://code.example/ours",
    };
    const pages = ["about", "privacy"].map((name) => sitePage(read(`../site/${name}.html`), own));
    for (const html of pages) {
      expect(html).toContain("mailto:hello@sample.example");
      expect(html).not.toContain("_SLOT");
    }
    expect(pages[0]).toContain('href="https://code.example/ours"');
    expect(pages[1]).toContain("operated by Sample &lt;Events>");
    expect(pages[1]).toContain("5 ديسمبر 2026");
    expect(pages[1]).toContain("5 December 2026");
  });

  it("shows guests the source link only where the code was changed", () => {
    const ours = "https://github.com/MoAndTheMonkeys/protocol";
    expect(sourceLinks(ours)).toEqual({ __SOURCE_URL__: JSON.stringify(ours), __CHANGED_SOURCE_URL__: "null" });
    const changed = JSON.stringify("https://code.example/changed");
    expect(sourceLinks("https://code.example/changed")).toEqual({ __SOURCE_URL__: changed, __CHANGED_SOURCE_URL__: changed });
  });

  it("names each language's words files and the guest list's code for the page, leaving out what the page already loads", () => {
    const chunk = (fileName: string, facadeModuleId: string | null, imports: string[] = []) =>
      ({ type: "chunk", fileName, facadeModuleId, imports }) as unknown as Rolldown.OutputChunk;
    const bundle = Object.fromEntries(
      [
        chunk("assets/app-1.js", "/repo/apps/web/src/main.tsx", ["assets/rules-1.js"]),
        chunk("assets/rules-1.js", null),
        chunk("assets/strings-ar-1.js", "/repo/apps/web/src/strings-ar.ts", ["assets/rules-1.js", "assets/forms-1.js"]),
        chunk("assets/forms-1.js", null),
        chunk("assets/strings-en-1.js", "C:\\repo\\apps\\web\\src\\strings-en.ts", ["assets/rules-1.js"]),
        chunk("assets/GuestList-1.js", "/repo/apps/web/src/pages/GuestList.tsx", ["assets/app-1.js", "assets/parts-1.js"]),
        chunk("assets/parts-1.js", null, ["assets/forms-1.js"]),
      ].map((c) => [c.fileName, c]),
    );
    const files = preloadFiles(bundle, new Set(["assets/app-1.js", "assets/rules-1.js"]));
    expect(files).toEqual({
      ar: ["/assets/strings-ar-1.js", "/assets/forms-1.js"],
      en: ["/assets/strings-en-1.js"],
      list: ["/assets/GuestList-1.js", "/assets/parts-1.js", "/assets/forms-1.js"],
    });
    const tag = /<script data-preload='([^']*)'>/.exec(inlineEarlyScript(read("../index.html"), EARLY, files))?.[1];
    expect(JSON.parse(tag!)).toEqual(files);
  });

  it("refuses a page or a template it cannot fill", () => {
    expect(() => inlineEarlyScript("<html></html>", EARLY)).toThrow();
    expect(() => headersFor("/*\n  X-Frame-Options: DENY", EARLY, [])).toThrow();
  });
});
