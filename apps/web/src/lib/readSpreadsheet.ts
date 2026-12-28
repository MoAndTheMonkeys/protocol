const ARABIC_LETTERS = /(?:(?=\p{L})\p{Script=Arabic}\p{M}*){2}/u;

function utf16Encoding(bytes: Uint8Array): "utf-16le" | "utf-16be" | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
}

function decodeCsv(bytes: Uint8Array): string | undefined {
  const utf16 = utf16Encoding(bytes);
  if (utf16) return new TextDecoder(utf16).decode(bytes);
  if (bytes.includes(0)) return;

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    const arabic = new TextDecoder("windows-1256").decode(bytes);
    return ARABIC_LETTERS.test(arabic) && !arabicInsideLatin(arabic) ? arabic : undefined;
  }
}

function arabicInsideLatin(text: string): boolean {
  const chars = [...text];
  const latin = (ch: string | undefined) => ch !== undefined && /[A-Za-z]/.test(ch);
  let arabic = 0;
  let touching = 0;
  chars.forEach((ch, i) => {
    if (!/\p{Script=Arabic}/u.test(ch) || !/\p{L}/u.test(ch)) return;
    arabic++;
    if (latin(chars[i - 1]) || latin(chars[i + 1])) touching++;
  });
  return touching * 5 >= arabic;
}

export async function readSpreadsheet(file: File, read: typeof import("xlsx").read, { rawCsv = false } = {}) {
  const buffer = await file.arrayBuffer();
  if (!/\.csv$/i.test(file.name) && file.type !== "text/csv") return read(buffer, { type: "array", cellDates: false });
  const text = decodeCsv(new Uint8Array(buffer));
  return text === undefined ? read(buffer, { type: "array", raw: rawCsv }) : read(text, { type: "string", raw: rawCsv });
}

export function preloadSpreadsheetReader(): void {
  import("xlsx").catch(() => {});
}
