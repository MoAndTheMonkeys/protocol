export const PICTURE_MAX_BYTES = 2 * 1024 * 1024;

export const PICTURE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type PictureType = (typeof PICTURE_TYPES)[number];

export function sniffPicture(bytes: Uint8Array): PictureType | null {
  const at = (i: number) => bytes[i] ?? -1;
  const ascii = (from: number, text: string) => [...text].every((ch, i) => at(from + i) === ch.charCodeAt(0));
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => at(i) === b)) return "image/png";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  return null;
}

export type PictureError = "picture_empty" | "picture_too_large" | "picture_type";

export function checkPicture(bytes: Uint8Array): { ok: true; type: PictureType; size: number } | { ok: false; error: PictureError } {
  if (!bytes.length) return { ok: false, error: "picture_empty" };
  if (bytes.length > PICTURE_MAX_BYTES) return { ok: false, error: "picture_too_large" };
  const type = sniffPicture(bytes);
  if (!type) return { ok: false, error: "picture_type" };
  return { ok: true, type, size: bytes.length };
}

export type LogoError = "logo_invalid" | "logo_not_image";

const LOGO_MAX_CHARS = 400_000;
const FROM_CHAR_CODE_BATCH = 8192;

export function checkLogo(logo: string): { ok: true } | { ok: false; error: LogoError } {
  const m = /^data:image\/(png|jpeg|webp|svg\+xml);base64,/.exec(logo);
  if (!m || logo.length > LOGO_MAX_CHARS) return { ok: false, error: "logo_invalid" };
  const bytes = fromBase64(logo.slice(m[0].length));
  if (!bytes?.length) return { ok: false, error: "logo_not_image" };
  if (m[1] !== "svg+xml") {
    const type = sniffPicture(bytes);
    return type && holdsImage(bytes, type) ? { ok: true } : { ok: false, error: "logo_not_image" };
  }
  let text = "";
  for (let i = 0; i < bytes.length; i += FROM_CHAR_CODE_BATCH) text += String.fromCharCode(...bytes.subarray(i, i + FROM_CHAR_CODE_BATCH));
  return svgRootClosed(text) ? { ok: true } : { ok: false, error: "logo_not_image" };
}

const u16be = (b: Uint8Array, i: number) => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
const u16le = (b: Uint8Array, i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
const u32be = (b: Uint8Array, i: number) =>
  (((b[i] ?? 0) << 24) >>> 0) + ((b[i + 1] ?? 0) << 16) + ((b[i + 2] ?? 0) << 8) + (b[i + 3] ?? 0);
const u32le = (b: Uint8Array, i: number) =>
  (b[i] ?? 0) + ((b[i + 1] ?? 0) << 8) + ((b[i + 2] ?? 0) << 16) + (((b[i + 3] ?? 0) << 24) >>> 0);
const asciiAt = (b: Uint8Array, i: number, text: string) => [...text].every((ch, k) => b[i + k] === ch.charCodeAt(0));
const JPEG_START_OF_FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function holdsImage(b: Uint8Array, type: PictureType): boolean {
  if (type === "image/png") return pngWhole(b);
  if (type === "image/webp") return webpFrame(b, 12, b.length);
  return jpegWhole(b);
}

function jpegWhole(b: Uint8Array): boolean {
  let frame = false;
  let scan = false;
  for (let i = 2; i + 1 < b.length;) {
    if (b[i] !== 0xff) return false;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd9) return scan;
    if (marker === 0x01) {
      i += 2;
      continue;
    }
    const length = u16be(b, i + 2);
    const end = i + 2 + length;
    if (length < 2 || end > b.length) return false;
    if (marker !== undefined && JPEG_START_OF_FRAME_MARKERS.has(marker)) {
      const components = b[i + 9] ?? 0;
      if (components === 0 || length !== 8 + 3 * components || u16be(b, i + 5) === 0 || u16be(b, i + 7) === 0) return false;
      frame = true;
    }
    if (marker === 0xda) {
      const components = b[i + 4] ?? 0;
      if (!frame || components === 0 || length !== 6 + 2 * components) return false;
      const next = jpegScanEnd(b, end);
      if (next < 0) return false;
      scan = true;
      i = next;
    } else {
      i = end;
    }
  }
  return false;
}

function jpegScanEnd(b: Uint8Array, from: number): number {
  let data = false;
  for (let i = from; i + 1 < b.length; i++) {
    if (b[i] !== 0xff) {
      data = true;
      continue;
    }
    const marker = b[i + 1]!;
    if (marker === 0xff) continue;
    if (marker === 0x00) {
      data = true;
      i++;
      continue;
    }
    if (marker >= 0xd0 && marker <= 0xd7) {
      i++;
      continue;
    }
    return data ? i : -1;
  }
  return -1;
}

const MIN_ZLIB_STREAM_BYTES = 8;
const ANMF_FRAME_HEADER_BYTES = 16;

function pngWhole(b: Uint8Array): boolean {
  if (b.length < 33 || u32be(b, 8) !== 13 || !asciiAt(b, 12, "IHDR") || u32be(b, 16) === 0 || u32be(b, 20) === 0) return false;
  let dataBytes = 0;
  for (let i = 8; i + 12 <= b.length;) {
    const size = u32be(b, i);
    if (i + 12 + size > b.length) return false;
    if (asciiAt(b, i + 4, "IDAT")) dataBytes += size;
    if (asciiAt(b, i + 4, "IEND")) return size === 0 && dataBytes >= MIN_ZLIB_STREAM_BYTES;
    i += 12 + size;
  }
  return false;
}

function webpFrame(b: Uint8Array, from: number, to: number, inFrame = false): boolean {
  for (let i = from; i + 8 <= to;) {
    const size = u32le(b, i + 4);
    const end = i + 8 + size;
    if (end > to) return false;
    const payload = i + 8;
    if (asciiAt(b, i, "VP8 ") && vp8KeyFrame(b, payload, size)) return true;
    if (asciiAt(b, i, "VP8L") && size > 5 && b[payload] === 0x2f && vp8lVersionIsZero(b[payload + 4]!)) return true;
    if (!inFrame && asciiAt(b, i, "ANMF") && size > ANMF_FRAME_HEADER_BYTES && webpFrame(b, payload + ANMF_FRAME_HEADER_BYTES, end, true))
      return true;
    i = end + (size & 1);
  }
  return false;
}

const vp8lVersionIsZero = (fourthHeaderByte: number) => fourthHeaderByte < 0x20;

function vp8KeyFrame(b: Uint8Array, from: number, size: number): boolean {
  if (size <= 10) return false;
  const tag = u32le(b, from) & 0xffffff;
  const firstPartition = tag >>> 5;
  return (
    (tag & 1) === 0 &&
    firstPartition > 0 &&
    firstPartition < size - 10 &&
    b[from + 3] === 0x9d &&
    b[from + 4] === 0x01 &&
    b[from + 5] === 0x2a &&
    (u16le(b, from + 6) & 0x3fff) > 0 &&
    (u16le(b, from + 8) & 0x3fff) > 0
  );
}

const UTF8_BOM_READ_AS_LATIN1 = /^\xEF\xBB\xBF/;

function svgRootClosed(raw: string): boolean {
  let text = raw.replace(UTF8_BOM_READ_AS_LATIN1, "");
  const prolog = /^\s*(<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>|<\?[\s\S]*?\?>)/;
  for (let m = prolog.exec(text); m; m = prolog.exec(text)) text = text.slice(m[0].length);
  const open = /^\s*<svg(?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*(\/?)>/.exec(text);
  if (!open) return false;
  const rest = text.slice(open[0].length);
  const onlyTail = (s: string) => /^(?:\s|<!--[\s\S]*?-->)*$/.test(s);
  if (open[1] === "/") return onlyTail(rest);
  return /<\/svg\s*>(?:\s|<!--[\s\S]*?-->)*$/.test(rest);
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_VALUE = new Map([...B64].map((ch, i) => [ch, i]));

function fromBase64(text: string): Uint8Array | null {
  const body = text.replace(/=+$/, "");
  if (body.length % 4 === 1 || !/^[A-Za-z0-9+/]*$/.test(body)) return null;
  const out = new Uint8Array(Math.floor((body.length * 3) / 4));
  let acc = 0;
  let bits = 0;
  let n = 0;
  for (const ch of body) {
    acc = ((acc << 6) | B64_VALUE.get(ch)!) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, n);
}

export function declaredTooLarge(contentLength: string | null | undefined): boolean {
  const n = Number(contentLength);
  return Number.isFinite(n) && n > PICTURE_MAX_BYTES;
}

export function pictureKey(orgId: string, kind: "person" | "card", ownerId: string, fresh: string): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);
  return `orgs/${safe(orgId)}/${kind === "person" ? "people" : "cards"}/${safe(ownerId)}/${safe(fresh)}`;
}
