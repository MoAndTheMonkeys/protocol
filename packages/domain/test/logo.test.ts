import { describe, expect, it } from "vitest";
import { cleanBranding } from "../src/index.ts";

const TEXT_FILE_NOT_A_PICTURE = "VGhpcyBpcyBhIHRleHQgZmlsZSwgbm90IGEgcGljdHVyZS4K";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const JPEG =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDxOiiivZOE/9k=";
const WEBP = "UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==";
const WEBP_ANIMATED =
  "UklGRogAAABXRUJQVlA4WAoAAAACAAAAAQAAAQAAQU5JTQYAAAAAAAAAAABBTk1GKgAAAAAAAAAAAAEAAAEAAGQAAAJWUDhMEQAAAC8BQAAAB1CPItej/4GI6H8AAEFOTUYqAAAAAAAAAAAAAQAAAQAAZAAAAFZQOEwRAAAALwFAAAAHUI96FLn/gYjofwAA";
const WEBP_ANIMATED_LOSSY =
  "UklGRr4AAABXRUJQVlA4WAoAAAACAAAAAQAAAQAAQU5JTQYAAAAAAAAAAABBTk1GRgAAAAAAAAAAAAEAAAEAAGQAAAJWUDggLgAAADABAJ0BKgIAAgABQCYloAADcAD+8dyP/+xfytfytUv//+9gv/9xn//3Gf/T4ABBTk1GRAAAAAAAAAAAAAEAAAEAAGQAAABWUDggLAAAADQBAJ0BKgIAAgAAACYloAADcAD++TbP//3sF//uM//+4z/63f/XrS3NuIAA";
const WEBP_ANIMATED_EMPTY = "UklGRjwAAABXRUJQVlA4WAoAAAACAAAAAQAAAQAAQU5JTQYAAAAAAAAAAABBTk1GEAAAAAAAAAAAAAAAAAAAAGQAAAA=";
const SVG =
  "PD94bWwgdmVyc2lvbj0iMS4wIj8+CjxzdmcgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIiB2aWV3Qm94PSIwIDAgMTAgMTAiPjxyZWN0IHdpZHRoPSIxMCIgaGVpZ2h0PSIxMCIvPjwvc3ZnPg==";
const SVG_BOM = "77u/ICA8c3ZnIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIvPg==";

const brand = (logo: string | null) => cleanBranding({ nameAr: "جهة تجريبية", primary: "#1E3055", secondary: "#C8963A", logo });

describe("the organisation's logo", () => {
  it("refuses a file whose bytes are not the picture it claims", () => {
    for (const type of ["png", "jpeg", "webp", "svg+xml"]) {
      expect([type, brand(`data:image/${type};base64,${TEXT_FILE_NOT_A_PICTURE}`)]).toEqual([type, { ok: false, error: "logo_not_image" }]);
    }
    expect(brand(`data:image/svg+xml;base64,${PNG}`)).toEqual({ ok: false, error: "logo_not_image" });
    expect(brand("data:image/png;base64,")).toEqual({ ok: false, error: "logo_not_image" });
    expect(brand("data:image/png;base64,!!!not base64!!!")).toEqual({ ok: false, error: "logo_not_image" });
    expect(brand(`data:image/webp;base64,${WEBP_ANIMATED_EMPTY}`)).toEqual({ ok: false, error: "logo_not_image" });
    const pngHeaderWithNoImageData = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91Jpz";
    const pngCutBeforeItsEndChunk = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8=";
    for (const png of [pngHeaderWithNoImageData, pngCutBeforeItsEndChunk]) {
      expect(brand(`data:image/png;base64,${png}`)).toEqual({ ok: false, error: "logo_not_image" });
    }
  });

  it("takes a real PNG, JPEG, WebP or SVG", () => {
    for (const logo of [
      `data:image/png;base64,${PNG}`,
      `data:image/jpeg;base64,${JPEG}`,
      `data:image/webp;base64,${WEBP}`,
      `data:image/webp;base64,${WEBP_ANIMATED}`,
      `data:image/webp;base64,${WEBP_ANIMATED_LOSSY}`,
      `data:image/svg+xml;base64,${SVG}`,
      `data:image/svg+xml;base64,${SVG_BOM}`,
    ]) {
      expect(brand(logo)).toMatchObject({ ok: true, branding: { logo } });
    }
  });

  it.each([
    ["WebP with a zeroed VP8 chunk", "webp", "UklGRhoAAABXRUJQVlA4IA4AAAAAAAAAAAAAAAAAAAAAAA=="],
    ["VP8 with a key frame header and no payload", "webp", "UklGRhYAAABXRUJQVlA4IAoAAAAQAACdASoBAAEA"],
    ["VP8 with zero width", "webp", "UklGRhgAAABXRUJQVlA4IAwAAAAwAACdASoAAAEAAAA="],
    ["VP8 with a truncated first partition", "webp", "UklGRhgAAABXRUJQVlA4IAwAAABwAACdASoBAAEAAAA="],
    ["VP8L with only a header", "webp", "UklGRhIAAABXRUJQVlA4TAUAAAAvAAAAAAA="],
    ["VP8L with a wrong signature", "webp", "UklGRhIAAABXRUJQVlA4TAYAAAAAAAAAAAA="],
    ["VP8L with a wrong version", "webp", "UklGRhIAAABXRUJQVlA4TAYAAAAvAAAAIAA="],
    ["JPEG with a frame but no scan", "jpeg", "/9j/wAARCAACAAIDASIAAhEBAxEB/9k="],
    ["JPEG with a scan header but no scan data", "jpeg", "/9j/wAARCAACAAIDASIAAhEBAxEB/9oADAMBAAIRAxEAPwD/2Q=="],
    ["JPEG cut before its end marker", "jpeg", JPEG.slice(0, -4)],
    ["PNG with only a zlib header in IDAT", "png", "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAAklEQVR42v0bdY4AAAAASUVORK5CYII="],
  ])("refuses %s", (_, type, payload) => {
    expect(brand(`data:image/${type};base64,${payload}`)).toEqual({ ok: false, error: "logo_not_image" });
  });

  it("keeps the stored logo unchecked when the save sends it back unchanged", () => {
    const stored = `data:image/png;base64,${TEXT_FILE_NOT_A_PICTURE}`;
    const keep = cleanBranding({ nameAr: "اسم جديد", primary: "#1E3055", secondary: "#C8963A", logo: stored }, { storedLogo: stored });
    expect(keep).toMatchObject({ ok: true, logoKept: true, branding: { nameAr: "اسم جديد", logo: stored } });
    const other = `data:image/jpeg;base64,${TEXT_FILE_NOT_A_PICTURE}`;
    expect(cleanBranding({ nameAr: "اسم جديد", primary: "#1E3055", secondary: "#C8963A", logo: other }, { storedLogo: stored })).toEqual({
      ok: false,
      error: "logo_not_image",
    });
    expect(
      cleanBranding(
        { nameAr: "اسم جديد", primary: "#1E3055", secondary: "#C8963A", logo: `data:image/png;base64,${PNG}` },
        { storedLogo: stored },
      ),
    ).toMatchObject({ ok: true, logoKept: false });
    expect(brand(stored)).toEqual({ ok: false, error: "logo_not_image" });
  });

  it("refuses a frame inside a frame, however deep", () => {
    const bytes = (text: string) => [...text].map((c) => c.charCodeAt(0));
    const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
    const chunk = (tag: string, body: number[]) => [...bytes(tag), ...u32(body.length), ...body, ...(body.length & 1 ? [0] : [])];
    const webpPictureChunk = [...bytes("VP8L"), 13, 0, 0, 0, 47, 0, 0, 0, 16, 7, 16, 17, 17, 136, 136, 254, 7, 0];
    const base64 = (b: number[]) => {
      const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
      let out = "";
      for (let i = 0; i < b.length; i += 3) {
        const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
        out +=
          abc[n >> 18]! + abc[(n >> 12) & 63]! + (i + 1 < b.length ? abc[(n >> 6) & 63]! : "=") + (i + 2 < b.length ? abc[n & 63]! : "=");
      }
      return out;
    };
    const webp = (body: number[]) => base64([...bytes("RIFF"), ...u32(4 + body.length), ...bytes("WEBP"), ...body]);
    expect(webp(webpPictureChunk)).toBe(WEBP);
    const frame = (inner: number[]) => chunk("ANMF", [...new Array<number>(16).fill(0), ...inner]);
    expect(brand(`data:image/webp;base64,${webp(frame(webpPictureChunk))}`)).toMatchObject({ ok: true });
    expect(brand(`data:image/webp;base64,${webp(frame(frame(webpPictureChunk)))}`)).toEqual({ ok: false, error: "logo_not_image" });
    const depth = 12_000;
    const chunkHeadAndFrameHeadBytes = 8 + 16;
    const head = (inner: number) => [...bytes("ANMF"), ...u32(16 + inner), ...new Array<number>(16).fill(0)];
    const deep = [
      ...Array.from({ length: depth }, (_, d) => head(webpPictureChunk.length + chunkHeadAndFrameHeadBytes * (depth - 1 - d))).flat(),
      ...webpPictureChunk,
    ];
    const logo = `data:image/webp;base64,${webp(deep)}`;
    expect(logo.length).toBeLessThan(400_000);
    expect(brand(logo)).toEqual({ ok: false, error: "logo_not_image" });
  });

  it("still refuses other types and takes no logo", () => {
    expect(brand(`data:image/gif;base64,${PNG}`)).toEqual({ ok: false, error: "logo_invalid" });
    expect(brand(null)).toMatchObject({ ok: true, branding: { logo: null } });
  });
});
