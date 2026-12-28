import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  checkLogo,
  cleanStatusWords,
  normalizeArabic,
  STANDARD_STATUS_WORDS,
  STANDARD_STATUS_WORDS_EN,
  STATUSES,
} from "../../src/index.ts";
import { RUNS, arabicWord } from "./gen.ts";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function toB64WithoutDomOrNodeTypes(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = [18, 12, 6, 0].map((shift) => B64[(n >> shift) & 63]!);
    out += chars
      .slice(0, Math.min(4, bytes.length - i + 1))
      .join("")
      .padEnd(4, "=");
  }
  return out;
}
function fromB64(text: string): Uint8Array {
  const bits = [...text.replace(/=+$/, "")].map((ch) => B64.indexOf(ch).toString(2).padStart(6, "0")).join("");
  return Uint8Array.from({ length: Math.floor(bits.length / 8) }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2));
}
const KEY_FRAME_START_CODE_AT = 3;
const dataUrl = (type: string, bytes: Uint8Array) => `data:image/${type};base64,${toB64WithoutDomOrNodeTypes(bytes)}`;
const ascii = (text: string) => [...text].map((ch) => ch.charCodeAt(0));
const u32le = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

function stillWebpOfOneChunk(chunk: string, payload: number[]): Uint8Array {
  const body = [...ascii(chunk), ...u32le(payload.length), ...payload, ...(payload.length % 2 ? [0] : [])];
  return Uint8Array.from([...ascii("RIFF"), ...u32le(4 + body.length), ...ascii("WEBP"), ...body]);
}

const STILL_PICTURES_FROM_AN_IMAGE_LIBRARY: [string, Uint8Array][] = [
  ["png", fromB64("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=")],
  ["webp", fromB64("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==")],
];

describe("only a real image is stored as a logo", () => {
  it("takes the real pictures these properties cut", () => {
    for (const [type, bytes] of STILL_PICTURES_FROM_AN_IMAGE_LIBRARY) expect(checkLogo(dataUrl(type, bytes))).toEqual({ ok: true });
  });

  it("refuses bytes that are not a picture, whatever type the file claims", () => {
    fc.assert(
      fc.property(fc.constantFrom("png", "jpeg", "webp", "svg+xml"), fc.uint8Array({ minLength: 1, maxLength: 200 }), (type, bytes) => {
        expect(checkLogo(dataUrl(type, bytes))).toEqual({ ok: false, error: "logo_not_image" });
      }),
      RUNS,
    );
  });

  it("refuses a WebP whose lossy frame lacks the key frame start code 9d 01 2a, however long its bytes", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 1, maxLength: 80 }),
        fc.constantFrom(0x00, 0x9c, 0xff),
        (payload, notStartCode) => {
          const frame = [...payload, 0, 0, 0, 0, 0, 0];
          frame[KEY_FRAME_START_CODE_AT] = notStartCode;
          expect(checkLogo(dataUrl("webp", stillWebpOfOneChunk("VP8 ", frame)))).toEqual({ ok: false, error: "logo_not_image" });
        },
      ),
      RUNS,
    );
  });

  it("refuses a WebP that is a key frame's header with no picture after it", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 0x3fff }), fc.integer({ min: 1, max: 0x3fff }), (width, height) => {
        const keyFrameTagStartCodeAndSizeOnly = [
          0x10,
          0x00,
          0x00,
          0x9d,
          0x01,
          0x2a,
          width & 0xff,
          width >>> 8,
          height & 0xff,
          height >>> 8,
        ];
        expect(checkLogo(dataUrl("webp", stillWebpOfOneChunk("VP8 ", keyFrameTagStartCodeAndSizeOnly)))).toEqual({
          ok: false,
          error: "logo_not_image",
        });
      }),
      RUNS,
    );
  });

  it("refuses a still picture cut anywhere before its end, at least two bytes short", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...STILL_PICTURES_FROM_AN_IMAGE_LIBRARY),
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        ([type, bytes], at) => {
          const cutBeforeThePaddingByte = bytes.subarray(0, Math.max(1, Math.floor(at * (bytes.length - 1))));
          expect(checkLogo(dataUrl(type, cutBeforeThePaddingByte))).toEqual({ ok: false, error: "logo_not_image" });
        },
      ),
      RUNS,
    );
  });
});

const englishLabelAsAnEnglishScreenSendsIt = (word: string) =>
  fc
    .tuple(fc.boolean(), fc.constantFrom("", " ", "  "), fc.constantFrom(" ", "  "))
    .map(([upper, pad, inner]) => `${pad}${(upper ? word.toUpperCase() : word.toLowerCase()).replace(/ /g, inner)}${pad}`);

const standardAr = new Set(STATUSES.map((s) => normalizeArabic(STANDARD_STATUS_WORDS[s])));

describe("the organisation's status words are the Arabic screens' words", () => {
  it("never stores a status's English label, and keeps every Arabic word the admin set", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(
          arabicWord.filter((w) => !standardAr.has(normalizeArabic(w))),
          { minLength: STATUSES.length, maxLength: STATUSES.length, selector: normalizeArabic },
        ),
        fc.array(fc.boolean(), { minLength: STATUSES.length, maxLength: STATUSES.length }),
        fc.tuple(...STATUSES.map((s) => englishLabelAsAnEnglishScreenSendsIt(STANDARD_STATUS_WORDS_EN[s]))),
        (own, fromEnglish, typed) => {
          const sent: Record<string, string> = {};
          const kept: Record<string, string> = {};
          STATUSES.forEach((s, i) => {
            if (fromEnglish[i]) sent[s] = typed[i]!;
            else kept[s] = sent[s] = own[i]!;
          });
          expect(cleanStatusWords(sent, STANDARD_STATUS_WORDS, STANDARD_STATUS_WORDS_EN)).toEqual({ ok: true, words: kept });
        },
      ),
      RUNS,
    );
  });
});
