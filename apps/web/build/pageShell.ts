import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { Plugin, Rolldown } from "vite";

const EARLY_TAG = '<script src="/assets/early.js"></script>';
const HASH_SLOT = "EARLY_SCRIPT_HASH";
const PRELOADS = {
  ar: /[\\/]src[\\/]strings-ar\.ts$/,
  en: /[\\/]src[\\/]strings-en\.ts$/,
  list: /[\\/]src[\\/]pages[\\/]GuestList\.tsx$/,
};

export type PreloadFiles = Record<keyof typeof PRELOADS, string[]>;

export const scriptHash = (source: string): string => `'sha256-${createHash("sha256").update(source, "utf8").digest("base64")}'`;

const escapeAttribute = (value: string) => value.replaceAll("&", "&amp;").replaceAll("'", "&#39;");

export function inlineEarlyScript(html: string, early: string, preload?: PreloadFiles): string {
  if (!html.includes(EARLY_TAG)) throw new Error(`index.html has no ${EARLY_TAG}`);
  const attribute = preload ? ` data-preload='${escapeAttribute(JSON.stringify(preload))}'` : "";
  return html.replace(EARLY_TAG, () => `<script${attribute}>${early}</script>`);
}

export type SiteSettings = {
  operator: string;
  contactEmail: string;
  privacyUpdated: string;
  sourceUrl: string;
  noindexHosts: string[];
};

const ORIGINAL_SOURCE_URL = "https://github.com/MoAndTheMonkeys/protocol";

const SITE_PAGES = ["about", "privacy"] as const;

const settingsIn = <T>(folder: URL, file: string) => JSON.parse(readFileSync(new URL(file, folder), "utf8")) as T;
const exampleSettings = (folder: URL) => settingsIn<SiteSettings>(folder, "site.json");

export function readSiteSettings(folder: URL): SiteSettings {
  const example = exampleSettings(folder);
  if (!existsSync(new URL("site.deploy.json", folder))) return example;
  const own = settingsIn<Omit<SiteSettings, "sourceUrl"> & Partial<SiteSettings>>(folder, "site.deploy.json");
  return { ...own, sourceUrl: own.sourceUrl ?? example.sourceUrl };
}

export function sourceLinks(sourceUrl: string): { __SOURCE_URL__: string; __CHANGED_SOURCE_URL__: string } {
  return {
    __SOURCE_URL__: JSON.stringify(sourceUrl),
    __CHANGED_SOURCE_URL__: JSON.stringify(sourceUrl === ORIGINAL_SOURCE_URL ? null : sourceUrl),
  };
}

export const sourceLinksOf = (folder: URL) => sourceLinks(readSiteSettings(folder).sourceUrl);

const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

const writtenDate = (date: string, language: "ar" | "en") =>
  new Intl.DateTimeFormat(`${language === "ar" ? "ar-SA" : "en-GB"}-u-ca-gregory-nu-latn`, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).formatToParts(new Date(`${date}T00:00:00Z`));

const dateText = (date: string, language: "ar" | "en") =>
  (["day", "month", "year"] as const).map((type) => writtenDate(date, language).find((p) => p.type === type)!.value).join(" ");

export function sitePage(template: string, site: SiteSettings): string {
  return template
    .replaceAll("CONTACT_EMAIL_SLOT", escapeHtml(site.contactEmail))
    .replaceAll("SOURCE_URL_SLOT", escapeHtml(site.sourceUrl))
    .replaceAll("OPERATOR_SLOT", escapeHtml(site.operator))
    .replaceAll("PRIVACY_DATE_AR_SLOT", dateText(site.privacyUpdated, "ar"))
    .replaceAll("PRIVACY_DATE_EN_SLOT", dateText(site.privacyUpdated, "en"));
}

export function headersFor(template: string, early: string, noindexHosts: readonly string[]): string {
  if (!template.includes(HASH_SLOT)) throw new Error(`the headers template has no ${HASH_SLOT}`);
  const closed = noindexHosts.map((host) => `\nhttps://${host}/*\n  X-Robots-Tag: noindex, nofollow\n`);
  return template.replace(HASH_SLOT, scriptHash(early)) + closed.join("");
}

export function preloadFiles(bundle: Rolldown.OutputBundle, alreadyInPage: ReadonlySet<string>): PreloadFiles {
  const chunks = Object.values(bundle).filter((c): c is Rolldown.OutputChunk => c.type === "chunk");
  const byFile = new Map(chunks.map((c) => [c.fileName, c]));
  const filesOf = (test: RegExp) => {
    const root = chunks.find((c) => c.facadeModuleId && test.test(c.facadeModuleId));
    if (!root) throw new Error(`no chunk holds ${test}`);
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file) || alreadyInPage.has(file)) return;
      seen.add(file);
      for (const next of byFile.get(file)?.imports ?? []) visit(next);
    };
    visit(root.fileName);
    return [...seen].map((f) => `/${f}`);
  };
  return { ar: filesOf(PRELOADS.ar), en: filesOf(PRELOADS.en), list: filesOf(PRELOADS.list) };
}

const filesInPage = (html: string) => new Set([...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]!));

export function pageShell(folder: URL): Plugin {
  const read = (file: string) => readFileSync(new URL(file, folder), "utf8");
  const early = () => read("early.js");
  const page = (name: string) => sitePage(read(`site/${name}.html`), readSiteSettings(folder));
  return {
    name: "protocol-page-shell",
    enforce: "post",
    transformIndexHtml: {
      order: "post",
      handler: (html, ctx) => inlineEarlyScript(html, early(), ctx.bundle ? preloadFiles(ctx.bundle, filesInPage(html)) : undefined),
    },
    configureServer(server) {
      for (const name of SITE_PAGES)
        server.middlewares.use(`/${name}`, (_req, res) => {
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(page(name));
        });
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "_headers",
        source: headersFor(read("headers.txt"), early(), readSiteSettings(folder).noindexHosts),
      });
      for (const name of SITE_PAGES) this.emitFile({ type: "asset", fileName: `${name}.html`, source: page(name) });
    },
  };
}
