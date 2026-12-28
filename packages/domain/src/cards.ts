import { cleanTime } from "./sessions.ts";

export const CARD_FONTS = ["plex", "cairo", "messiri", "kufi"] as const;
export type CardFont = (typeof CARD_FONTS)[number];

export const CARD_BACKGROUNDS = ["brand", "art1", "art2", "art3", "upload"] as const;
export type CardBackground = (typeof CARD_BACKGROUNDS)[number];

export const CARD_POSITIONS = ["top", "middle", "bottom"] as const;
export type CardPosition = (typeof CARD_POSITIONS)[number];

export const NAME_SIZE = { min: 70, max: 130, step: 5, default: 100 } as const;
export const NAME_OFFSET = { min: -40, max: 40, default: 0 } as const;

const MAX_CHARS = { title: 120, line: 400, place: 160, url: 500 } as const;
const CONTROLS_EXCEPT_LINE_FEED = /[^\P{Cc}\n\u0080-\u009F]/gu;

export type CardText = { ar: string; en: string | null };

export type CardLayout = {
  background: CardBackground;
  title: CardText;
  line: CardText;
  place: CardText;
  date: string | null;
  time: string | null;
  mapUrl: string | null;
  showCalendar: boolean;
  showPlace: boolean;
  position: CardPosition;
  nameSize: number;
  nameOffset: number;
};

export type CardDesign = { font: CardFont; layout: CardLayout };

export const DEFAULT_CARD_LAYOUT: CardLayout = {
  background: "brand",
  title: { ar: "", en: null },
  line: { ar: "", en: null },
  place: { ar: "", en: null },
  date: null,
  time: null,
  mapUrl: null,
  showCalendar: true,
  showPlace: false,
  position: "middle",
  nameSize: NAME_SIZE.default,
  nameOffset: NAME_OFFSET.default,
};

export const DEFAULT_CARD_DESIGN: CardDesign = { font: "plex", layout: DEFAULT_CARD_LAYOUT };

export function initialCardLayout(event: {
  nameAr: string;
  nameEn: string | null;
  venue: string | null;
  startsOn: string | null;
  time: string | null;
}): CardLayout {
  return {
    ...DEFAULT_CARD_LAYOUT,
    title:
      cleanText({ ar: event.nameAr.slice(0, MAX_CHARS.title), en: event.nameEn?.slice(0, MAX_CHARS.title) }, MAX_CHARS.title) ??
      DEFAULT_CARD_LAYOUT.title,
    place: cleanText({ ar: event.venue?.slice(0, MAX_CHARS.place) }, MAX_CHARS.place) ?? DEFAULT_CARD_LAYOUT.place,
    date: event.startsOn && isDate(event.startsOn) ? event.startsOn : null,
    time: cleanTime(event.time),
  };
}

export function cardForSession(
  layout: CardLayout,
  sessions: readonly { id: string; startsAt: string | null }[],
  selectedSessionId: string | null,
  guestSessionId: string | null,
): CardLayout {
  const sessionId = selectedSessionId ?? guestSessionId;
  const time = sessions.find((session) => session.id === sessionId)?.startsAt;
  return time ? { ...layout, time } : layout;
}

export type CardError = { error: "design_invalid"; field: string };

const LAYOUT_KEYS = new Set(Object.keys(DEFAULT_CARD_LAYOUT));
const TEXT_KEYS = new Set(["ar", "en"]);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === "string" && (list as readonly string[]).includes(v);
const isPlain = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

function cleanText(v: unknown, max: number): CardText | null {
  if (v === undefined) return { ar: "", en: null };
  if (!isPlain(v) || Object.keys(v).some((k) => !TEXT_KEYS.has(k))) return null;
  const ar = v.ar === undefined || v.ar === null ? "" : v.ar;
  const en = v.en === undefined || v.en === null ? null : v.en;
  if (typeof ar !== "string" || (en !== null && typeof en !== "string")) return null;
  const clean = (s: string) => s.replace(CONTROLS_EXCEPT_LINE_FEED, "").trim();
  const a = clean(ar);
  const e = en === null ? null : clean(en) || null;
  if (a.length > max || (e?.length ?? 0) > max) return null;
  return { ar: a, en: e };
}

export function cleanMapUrl(v: unknown): { ok: true; url: string | null } | { ok: false } {
  if (v === undefined || v === null || v === "") return { ok: true, url: null };
  if (typeof v !== "string" || v.length > MAX_CHARS.url || /[\s<>"'`\\]/.test(v)) return { ok: false };
  const m = /^https:\/\/([^/?#]+)([/?#].*)?$/i.exec(v);
  if (!m || m[1]!.includes("@")) return { ok: false };
  const host = m[1]!.replace(/:\d{1,5}$/, "");
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(host)) return { ok: false };
  return { ok: true, url: `https://${m[1]!.toLowerCase()}${m[2] ?? ""}` };
}

const isDate = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
};

export function cleanCardDesign(input: unknown): { ok: true; design: CardDesign } | ({ ok: false } & CardError) {
  const bad = (field: string) => ({ ok: false as const, error: "design_invalid" as const, field });
  if (!isPlain(input)) return bad("design");
  for (const k of Object.keys(input)) if (k !== "font" && k !== "layout") return bad(k);
  const font = input.font === undefined ? DEFAULT_CARD_DESIGN.font : input.font;
  if (!oneOf(CARD_FONTS, font)) return bad("font");
  const raw = input.layout === undefined ? {} : input.layout;
  if (!isPlain(raw)) return bad("layout");
  for (const k of Object.keys(raw)) if (!LAYOUT_KEYS.has(k)) return bad(`layout.${k}`);
  const d = DEFAULT_CARD_LAYOUT;
  const background = raw.background === undefined ? d.background : raw.background;
  if (!oneOf(CARD_BACKGROUNDS, background)) return bad("layout.background");
  const title = cleanText(raw.title, MAX_CHARS.title);
  if (!title) return bad("layout.title");
  const line = cleanText(raw.line, MAX_CHARS.line);
  if (!line) return bad("layout.line");
  const place = cleanText(raw.place, MAX_CHARS.place);
  if (!place) return bad("layout.place");
  const date = raw.date === undefined || raw.date === null || raw.date === "" ? null : raw.date;
  if (date !== null && (typeof date !== "string" || !isDate(date))) return bad("layout.date");
  const rawTime = raw.time === undefined || raw.time === null || raw.time === "" ? null : raw.time;
  const time = rawTime === null ? null : typeof rawTime === "string" ? cleanTime(rawTime) : null;
  if (rawTime !== null && !time) return bad("layout.time");
  const map = cleanMapUrl(raw.mapUrl);
  if (!map.ok) return bad("layout.mapUrl");
  const showCalendar = raw.showCalendar === undefined ? d.showCalendar : raw.showCalendar;
  if (typeof showCalendar !== "boolean") return bad("layout.showCalendar");
  const showPlace = raw.showPlace === undefined ? d.showPlace : raw.showPlace;
  if (typeof showPlace !== "boolean") return bad("layout.showPlace");
  const position = raw.position === undefined ? d.position : raw.position;
  if (!oneOf(CARD_POSITIONS, position)) return bad("layout.position");
  const nameSize = raw.nameSize === undefined ? d.nameSize : raw.nameSize;
  if (
    typeof nameSize !== "number" ||
    !Number.isInteger(nameSize) ||
    nameSize < NAME_SIZE.min ||
    nameSize > NAME_SIZE.max ||
    nameSize % NAME_SIZE.step !== 0
  )
    return bad("layout.nameSize");
  const nameOffset = raw.nameOffset === undefined ? d.nameOffset : raw.nameOffset;
  if (typeof nameOffset !== "number" || !Number.isInteger(nameOffset) || nameOffset < NAME_OFFSET.min || nameOffset > NAME_OFFSET.max)
    return bad("layout.nameOffset");
  return {
    ok: true,
    design: {
      font,
      layout: { background, title, line, place, date, time, mapUrl: map.url, showCalendar, showPlace, position, nameSize, nameOffset },
    },
  };
}

export function readCardLayout(text: string | null | undefined): CardLayout {
  if (!text) return DEFAULT_CARD_LAYOUT;
  try {
    const res = cleanCardDesign({ layout: JSON.parse(text) });
    return res.ok ? res.design.layout : DEFAULT_CARD_LAYOUT;
  } catch {
    return DEFAULT_CARD_LAYOUT;
  }
}
