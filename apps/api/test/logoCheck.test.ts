import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { migratedDb } from "./standInD1.ts";
import { adminApp } from "./adminApp.ts";

const T = 1_800_000_000_000;
const CORRUPT: [string, string][] = [
  ["a PNG signature with no image", "data:image/png;base64,iVBORw0KGgo="],
  ["a PNG with its header and no image data", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91Jpz"],
  ["a PNG cut before its end chunk", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8="],
  ["a PNG whose IHDR has no width", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAAAAAABCAIAAAAAAAAA"],
  ["a JPEG header with no frame", "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2w=="],
  ["a WebP with no VP8 chunk", "data:image/webp;base64,UklGRgwAAABXRUJQSUNDUAAAAAA="],
  ["SVG whose root is never closed", "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjxnPg=="],
  ["SVG whose root is not svg", "data:image/svg+xml;base64,PGh0bWw+PHN2Zy8+PC9odG1sPg=="],
  ["SVG with an unquoted attribute", "data:image/svg+xml;base64,PHN2ZyB3aWR0aD0xMD48L3N2Zz4="],
  [
    "an animated WebP whose frame holds no picture",
    "data:image/webp;base64,UklGRjwAAABXRUJQVlA4WAoAAAACAAAAAQAAAQAAQU5JTQYAAAAAAAAAAABBTk1GEAAAAAAAAAAAAAAAAAAAAGQAAAA=",
  ],
];
const REAL: [string, string][] = [
  ["PNG", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGOUMwhlYGBgYgADAAeXAKdiMyRGAAAAAElFTkSuQmCC"],
  [
    "JPEG",
    "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDxOiiivZOE/9k=",
  ],
  ["WebP", "data:image/webp;base64,UklGRjIAAABXRUJQVlA4ICYAAABwAQCdASoCAAIAAUAmJYgCdAF1AAD++X2/7U/ez8J+g5ZnCvPgAA=="],
  [
    "animated WebP",
    "data:image/webp;base64,UklGRogAAABXRUJQVlA4WAoAAAACAAAAAQAAAQAAQU5JTQYAAAAAAAAAAABBTk1GKgAAAAAAAAAAAAEAAAEAAGQAAAJWUDhMEQAAAC8BQAAAB1CPItej/4GI6H8AAEFOTUYqAAAAAAAAAAAAAQAAAQAAZAAAAFZQOEwRAAAALwFAAAAHUI96FLn/gYjofwAA",
  ],
  [
    "SVG",
    "data:image/svg+xml;base64,PD94bWwgdmVyc2lvbj0iMS4wIj8+CjxzdmcgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIiB2aWV3Qm94PSIwIDAgMTAgMTAiPjxyZWN0IHdpZHRoPSIxMCIgaGVpZ2h0PSIxMCIvPjwvc3ZnPg==",
  ],
];

const SAVED_BEFORE_THE_CHECK_EXISTED = "data:image/png;base64,VGhpcyBpcyBhIHRleHQgZmlsZSwgbm90IGEgcGljdHVyZS4K";
const NEW_BAD = "data:image/jpeg;base64,VGhpcyBpcyBhIHRleHQgZmlsZSwgbm90IGEgcGljdHVyZS4K";
const WEBP_NO_FRAME = "data:image/webp;base64,UklGRhoAAABXRUJQVlA4IA4AAAAAAAAAAAAAAAAAAAAAAA==";

async function setup(storedLogo?: string) {
  const { raw, db, hooks } = migratedDb();
  await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) });
  if (storedLogo) {
    await db
      .insert(s.branding)
      .values({ orgId: "o1", nameAr: "جهة قديمة", nameEn: null, logo: storedLogo, primary: "#1E3055", secondary: "#C8963A", updatedAt: T });
  }
  const app = mountMemberRoutes(adminApp(db));
  const put = async (logo: string | null, change: { nameAr?: string; primary?: string } = {}) => {
    const res = await app.request(
      "/branding",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nameAr: "جهة تجريبية", primary: "#1E3055", secondary: "#C8963A", logo, ...change }),
      },
      {},
    );
    return { status: res.status, error: res.status === 200 ? null : ((await res.json()) as { error: string }).error };
  };
  const row = async () => (await db.select().from(s.branding).where(eq(s.branding.orgId, "o1")))[0];
  const saved = async () => (await row())?.logo ?? null;
  return { raw, hooks, put, row, saved };
}

describe("PUT /branding reads the logo's structure", () => {
  for (const [what, logo] of CORRUPT) {
    it(`refuses ${what}`, async () => {
      const { put, saved } = await setup();
      expect(await put(logo)).toEqual({ status: 400, error: "logo_not_image" });
      expect(await saved()).toBeNull();
    });
  }
  for (const [what, logo] of REAL) {
    it(`takes a real ${what}`, async () => {
      const { put, saved } = await setup();
      expect(await put(logo)).toEqual({ status: 200, error: null });
      expect(await saved()).toBe(logo);
    });
  }
});

describe("PUT /branding with a logo saved before the check", () => {
  it("saves a new name and colour that send the stored logo back unchanged", async () => {
    const { put, row } = await setup(SAVED_BEFORE_THE_CHECK_EXISTED);
    expect(await put(SAVED_BEFORE_THE_CHECK_EXISTED, { nameAr: "اسم جديد", primary: "#2A6F4E" })).toEqual({ status: 200, error: null });
    expect(await row()).toMatchObject({ nameAr: "اسم جديد", primary: "#2A6F4E", logo: SAVED_BEFORE_THE_CHECK_EXISTED });
  });

  it("still refuses a new logo that is not a picture", async () => {
    const { put, row } = await setup(SAVED_BEFORE_THE_CHECK_EXISTED);
    expect(await put(NEW_BAD, { nameAr: "اسم جديد" })).toEqual({ status: 400, error: "logo_not_image" });
    expect(await row()).toMatchObject({ nameAr: "جهة قديمة", logo: SAVED_BEFORE_THE_CHECK_EXISTED });
  });

  it("still refuses a bad logo over a good stored one", async () => {
    const good = REAL[0]![1];
    const { put, saved } = await setup(good);
    expect(await put(SAVED_BEFORE_THE_CHECK_EXISTED)).toEqual({ status: 400, error: "logo_not_image" });
    expect(await saved()).toBe(good);
  });

  it("refuses a header-only WebP and preserves the current logo", async () => {
    const good = REAL[0]![1];
    const { put, saved } = await setup(good);
    expect(await put(WEBP_NO_FRAME)).toEqual({ status: 400, error: "logo_not_image" });
    expect(await saved()).toBe(good);
  });

  it("takes a real picture or no logo in place of the stored one", async () => {
    const first = await setup(SAVED_BEFORE_THE_CHECK_EXISTED);
    expect(await first.put(REAL[0]![1])).toEqual({ status: 200, error: null });
    expect(await first.saved()).toBe(REAL[0]![1]);
    const second = await setup(SAVED_BEFORE_THE_CHECK_EXISTED);
    expect(await second.put(null)).toEqual({ status: 200, error: null });
    expect(await second.saved()).toBeNull();
  });

  it("never writes the unchecked logo over one a teammate saved meanwhile", async () => {
    const { raw, hooks, put, row } = await setup(SAVED_BEFORE_THE_CHECK_EXISTED);
    const good = REAL[0]![1];
    let reads = 0;
    hooks.beforeRead = function aTeammateSavesARealLogoBeforeThisSaveWrites(sql) {
      if (!/^insert into "branding"/i.test(sql) || reads++) return;
      raw.prepare(`update branding set logo = ? where org_id = 'o1'`).run(good);
    };
    expect(await put(SAVED_BEFORE_THE_CHECK_EXISTED, { nameAr: "اسم جديد" })).toEqual({ status: 200, error: null });
    expect(await row()).toMatchObject({ nameAr: "اسم جديد", logo: good });
  });
});
