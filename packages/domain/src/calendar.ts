export type CalendarInput = {
  uid: string;
  title: string;
  date: string | null;
  time?: string | null;
  venue?: string | null;
  note?: string | null;
  durationMinutes?: number;
  stamp: Date;
};

export function icsText(s: string): string {
  const backslash = String.fromCharCode(92);
  return s
    .split(backslash)
    .join(backslash + backslash)
    .replace(/;/g, backslash + ";")
    .replace(/,/g, backslash + ",")
    .replace(/\r?\n/g, backslash + "n");
}

const ICS_LINE_MAX_BYTES = 75;
const ICS_FOLD_PREFIX = " ";
const DEFAULT_DURATION_MINUTES = 120;

export function utf8Bytes(ch: string): number {
  const c = ch.codePointAt(0) ?? 0;
  return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
}

export function foldLine(line: string): string {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = utf8Bytes(ch);
    const limit = out.length === 0 ? ICS_LINE_MAX_BYTES : ICS_LINE_MAX_BYTES - ICS_FOLD_PREFIX.length;
    if (bytes + n > limit) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n" + ICS_FOLD_PREFIX);
}

const pad = (n: number) => String(n).padStart(2, "0");
const utcStamp = (d: Date) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

export function icsEvent(e: CalendarInput): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e.date ?? "");
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = `${m[1]}${m[2]}${m[3]}`;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//answer-page//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT"];
  lines.push(`UID:${icsText(e.uid)}`, `DTSTAMP:${utcStamp(e.stamp)}`);
  const t = /^(\d{2}):(\d{2})$/.exec(e.time ?? "");
  if (t) {
    const start = new Date(Date.UTC(y, mo - 1, d, Number(t[1]), Number(t[2])));
    const end = new Date(start.getTime() + (e.durationMinutes ?? DEFAULT_DURATION_MINUTES) * 60_000);
    const floatingLocalTime = (x: Date) =>
      `${x.getUTCFullYear()}${pad(x.getUTCMonth() + 1)}${pad(x.getUTCDate())}T${pad(x.getUTCHours())}${pad(x.getUTCMinutes())}00`;
    lines.push(`DTSTART:${floatingLocalTime(start)}`, `DTEND:${floatingLocalTime(end)}`);
  } else {
    const next = new Date(Date.UTC(y, mo - 1, d + 1));
    lines.push(
      `DTSTART;VALUE=DATE:${day}`,
      `DTEND;VALUE=DATE:${next.getUTCFullYear()}${pad(next.getUTCMonth() + 1)}${pad(next.getUTCDate())}`,
    );
  }
  lines.push(`SUMMARY:${icsText(e.title)}`);
  if (e.venue) lines.push(`LOCATION:${icsText(e.venue)}`);
  if (e.note) lines.push(`DESCRIPTION:${icsText(e.note)}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
