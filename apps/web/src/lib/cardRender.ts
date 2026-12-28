import type { Branding, CardFont, CardLayout } from "@protocol/domain";

export const CW = 1080;
export const CH = 1600;

const FONTS: { id: CardFont; family: string; file?: string }[] = [
  { id: "plex", family: "IBM Plex Sans Arabic" },
  { id: "cairo", family: "Cairo", file: "Cairo-VF.woff2" },
  { id: "messiri", family: "El Messiri", file: "ElMessiri-VF.woff2" },
  { id: "kufi", family: "Noto Kufi Arabic", file: "NotoKufiArabic-VF.woff2" },
];
export const familyOf = (id: CardFont) => (FONTS.find((f) => f.id === id) ?? FONTS[0]!).family;

const loaded = new Map<string, Promise<void>>();
export function loadFont(id: CardFont): Promise<void> {
  const f = FONTS.find((x) => x.id === id) ?? FONTS[0]!;
  if (!loaded.has(f.id)) {
    loaded.set(
      f.id,
      (async () => {
        if (f.file) {
          const face = new FontFace(f.family, `url(/fonts/${f.file})`, { weight: "100 900" });
          await face.load();
          document.fonts.add(face);
        }
        await Promise.all([document.fonts.load(`700 40px "${f.family}"`), document.fonts.load(`400 40px "${f.family}"`)]);
      })().catch(() => {
        loaded.delete(f.id);
      }),
    );
  }
  return loaded.get(f.id)!;
}

export type CardWords = {
  dir: "rtl" | "ltr";
  locale: string;
  dear: string;
  reply: string;
  map: string;
  calendar: string;
  admits: (n: number) => string;
  personal: string;
  am: string;
  pm: string;
  guestName: string;
  seat: string;
  seats: string;
  sep: string;
  samplePlace: string;
};
export type CardGuest = { honorific: string | null; name: string; seats: number; place?: string | null } | null;
export type LinkBox = { x: number; y: number; w: number; h: number; href: string; label: string };
type CardLinks = { answer: string | null };

const pickText = (t: { ar: string; en: string | null }, lang: "ar" | "en") => (lang === "en" ? t.en || t.ar : t.ar);
export const guestLine = (g: CardGuest) => (g ? [g.honorific, g.name].filter(Boolean).join(" ") : "");

const RIYADH_UTC_OFFSET_HOURS = 3;
const CALENDAR_EVENT_HOURS = 3;

function calendarLink(d: CardLayout, lang: "ar" | "en"): string | null {
  if (!d.date) return null;
  const [y, m, day] = d.date.split("-").map(Number);
  const [hh, mm] = (d.time ?? "19:00").split(":").map(Number);
  const start = new Date(Date.UTC(y!, (m ?? 1) - 1, day ?? 1, (hh ?? 19) - RIYADH_UTC_OFFSET_HOURS, mm ?? 0));
  const end = new Date(start.getTime() + CALENDAR_EVENT_HOURS * 3600e3);
  const f = (x: Date) =>
    x
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  const p = new URLSearchParams({
    action: "TEMPLATE",
    text: pickText(d.title, lang),
    dates: `${f(start)}/${f(end)}`,
    location: pickText(d.place, lang),
  });
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}

function whenText(d: CardLayout, w: CardWords): string {
  const parts: string[] = [];
  if (d.date) {
    const [y, m, day] = d.date.split("-").map(Number);
    const dt = new Date(Date.UTC(y!, (m ?? 1) - 1, day ?? 1, 12));
    parts.push(
      new Intl.DateTimeFormat(w.locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(dt),
    );
  }
  if (d.time) {
    const [hh, mm] = d.time.split(":").map(Number);
    const h12 = (((hh ?? 0) + 11) % 12) + 1;
    parts.push(`${h12}:${String(mm ?? 0).padStart(2, "0")} ${(hh ?? 0) < 12 ? w.am : w.pm}`);
  }
  return parts.join(" · ");
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBackground(ctx: CanvasRenderingContext2D, d: CardLayout, b: Branding, upload: HTMLImageElement | null) {
  const p = b.primary;
  const s = b.secondary;
  if (d.background === "upload" && upload) {
    const r = Math.max(CW / upload.width, CH / upload.height);
    const w = upload.width * r;
    const h = upload.height * r;
    ctx.drawImage(upload, (CW - w) / 2, (CH - h) / 2, w, h);
    const g = ctx.createLinearGradient(0, 0, 0, CH);
    g.addColorStop(0, "rgba(0,0,0,.15)");
    g.addColorStop(0.45, "rgba(0,0,0,.55)");
    g.addColorStop(1, "rgba(0,0,0,.8)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CW, CH);
    return;
  }
  ctx.fillStyle = d.background === "art3" ? "#14161C" : d.background === "art2" ? "#1B1430" : p;
  ctx.fillRect(0, 0, CW, CH);
  if (d.background === "brand" || d.background === "upload") {
    ctx.strokeStyle = s;
    ctx.lineWidth = 4;
    rr(ctx, 48, 48, CW - 96, CH - 96, 28);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    rr(ctx, 66, 66, CW - 132, CH - 132, 20);
    ctx.stroke();
    ctx.globalAlpha = 0.08;
    for (let i = 0; i < 9; i++) {
      ctx.beginPath();
      ctx.arc(CW / 2, CH + 200, 300 + i * 120, Math.PI, 2 * Math.PI);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else if (d.background === "art1") {
    ctx.globalAlpha = 0.14;
    ctx.strokeStyle = s;
    ctx.lineWidth = 3;
    for (let row = 0; row < 3; row++)
      for (let i = -1; i < 6; i++) {
        const x = i * 210 + (row % 2) * 105;
        const y = 1100 + row * 170;
        const w = 170;
        const h = 260;
        ctx.beginPath();
        ctx.moveTo(x, y + h);
        ctx.lineTo(x, y + 90);
        ctx.quadraticCurveTo(x, y, x + w / 2, y - 30);
        ctx.quadraticCurveTo(x + w, y, x + w, y + 90);
        ctx.lineTo(x + w, y + h);
        ctx.stroke();
      }
    ctx.globalAlpha = 1;
    const g = ctx.createRadialGradient(CW / 2, 420, 40, CW / 2, 420, 900);
    g.addColorStop(0, "rgba(255,255,255,.18)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CW, CH);
  } else if (d.background === "art2") {
    const g = ctx.createLinearGradient(0, 0, 0, CH);
    g.addColorStop(0, "#3A2C6B");
    g.addColorStop(0.6, "#1B1430");
    g.addColorStop(1, "#0D0A18");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CW, CH);
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = "#FFE7B3";
    for (let i = 0; i < 9; i++) {
      ctx.beginPath();
      ctx.moveTo(CW / 2, -100);
      ctx.lineTo(i * 150 - 60, CH);
      ctx.lineTo(i * 150 + 10, CH);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else if (d.background === "art3") {
    const r = (n: number) => {
      const x = Math.sin(n * 12.9898) * 43758.5453;
      return x - Math.floor(x);
    };
    ctx.fillStyle = "#fff";
    for (let i = 0; i < 260; i++) {
      ctx.globalAlpha = 0.25 + r(i + 7) * 0.6;
      ctx.beginPath();
      ctx.arc(r(i) * CW, r(i + 99) * CH * 0.8, r(i + 3) * 2.4 + 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = s;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(120, CH - 220);
    ctx.lineTo(CW - 120, CH - 220);
    ctx.stroke();
  }
}

function drawLogo(ctx: CanvasRenderingContext2D, b: Branding, logo: HTMLImageElement | null, family: string, lang: "ar" | "en") {
  const cx = CW / 2;
  let y = 150;
  if (logo) {
    const h = 130;
    const w = Math.min(320, (logo.width / logo.height) * h);
    ctx.save();
    rr(ctx, cx - w / 2 - 14, y - 70, w + 28, h + 28, 22);
    ctx.fillStyle = "rgba(255,255,255,.92)";
    ctx.fill();
    ctx.drawImage(logo, cx - w / 2, y - 56, w, h);
    ctx.restore();
    y += 140;
  }
  ctx.fillStyle = "rgba(255,255,255,.95)";
  ctx.font = `700 30px "${family}", sans-serif`;
  ctx.fillText(lang === "en" ? b.nameEn || b.nameAr : b.nameAr, cx, y);
}

function fitName(
  ctx: CanvasRenderingContext2D,
  text: string,
  family: string,
  maxW: number,
  big: number,
): { lines: string[]; size: number } {
  const words = text.split(/\s+/).filter(Boolean);
  const fits = (lines: string[]) => lines.every((l) => ctx.measureText(l).width <= maxW);
  const split = (n: number): string[] | null => {
    if (words.length < n) return null;
    let best: string[] | null = null;
    let bestW = Infinity;
    const tryCuts = (start: number, left: number, acc: string[]) => {
      if (left === 1) {
        const lines = [...acc, words.slice(start).join(" ")];
        const w = Math.max(...lines.map((l) => ctx.measureText(l).width));
        if (w < bestW) {
          bestW = w;
          best = lines;
        }
        return;
      }
      for (let i = start + 1; i <= words.length - left + 1; i++) tryCuts(i, left - 1, [...acc, words.slice(start, i).join(" ")]);
    };
    tryCuts(0, n, []);
    return best;
  };
  for (let s = big; s >= 12; s -= 2) {
    ctx.font = `700 ${s}px "${family}", sans-serif`;
    if (fits([text])) return { lines: [text], size: s };
    if (s <= Math.round(big * 0.8)) {
      const two = split(2);
      if (two && fits(two)) return { lines: two, size: s };
    }
    if (s <= Math.round(big * 0.6)) {
      const three = split(3);
      if (three && fits(three)) return { lines: three, size: s };
    }
  }
  return { lines: [text], size: 12 };
}

function pieces(ctx: CanvasRenderingContext2D, word: string, maxW: number): string[] {
  if (ctx.measureText(word).width <= maxW) return [word];
  const out: string[] = [];
  let cur = "";
  for (const ch of Array.from(word)) {
    if (cur && ctx.measureText(cur + ch).width > maxW) {
      out.push(cur);
      cur = ch;
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const w of para.split(" ")) {
      const cut = pieces(ctx, w, maxW);
      if (cut.length > 1) {
        if (line) out.push(line);
        out.push(...cut.slice(0, -1));
        line = cut.at(-1)!;
        continue;
      }
      const t = line ? `${line} ${w}` : w;
      if (ctx.measureText(t).width > maxW && line) {
        out.push(line);
        line = w;
      } else line = t;
    }
    if (line) out.push(line);
  }
  return out;
}

export type DrawInput = {
  font: CardFont;
  layout: CardLayout;
  brand: Branding;
  guest: CardGuest;
  lang: "ar" | "en";
  words: CardWords;
  upload: HTMLImageElement | null;
  logo: HTMLImageElement | null;
  links: CardLinks;
};

function textBlock(ctx: CanvasRenderingContext2D, x: DrawInput, family: string, gold: string, top: number, draw: boolean): number {
  const { layout: d, guest: g, words: w, lang } = x;
  const text = (s: string, at: number) => {
    if (draw) ctx.fillText(s, CW / 2, at);
  };
  let y = top;
  ctx.fillStyle = gold;
  ctx.font = `700 64px "${family}", sans-serif`;
  for (const line of wrap(ctx, pickText(d.title, lang), CW - 200)) {
    text(line, y + 60);
    y += 84;
  }
  y += 30;
  ctx.fillStyle = "rgba(255,255,255,.9)";
  ctx.font = `400 34px "${family}", sans-serif`;
  text(w.dear, y + 30);
  y += 56;

  const name = g ? guestLine(g) : w.guestName;
  const fit = fitName(ctx, name, family, CW - 220, Math.round((76 * d.nameSize) / 100));
  ctx.fillStyle = "#fff";
  ctx.font = `700 ${fit.size}px "${family}", sans-serif`;
  const ny = y + d.nameOffset;
  fit.lines.forEach((line, i) => text(line, ny + fit.size + i * fit.size * 1.25));
  y += fit.size * (fit.lines.length * 1.25) + 40;
  const seat = d.showPlace ? (g && g.place !== undefined ? g.place : w.samplePlace) : null;
  if (seat) {
    ctx.fillStyle = gold;
    ctx.font = `700 38px "${family}", sans-serif`;
    for (const line of wrap(ctx, seat, CW - 240)) {
      text(line, y + 30);
      y += 52;
    }
    y += 18;
  }

  ctx.fillStyle = "rgba(255,255,255,.92)";
  ctx.font = `400 36px "${family}", sans-serif`;
  for (const line of wrap(ctx, pickText(d.line, lang), CW - 240)) {
    text(line, y + 36);
    y += 54;
  }
  y += 30;
  if (draw) {
    ctx.strokeStyle = gold;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(CW / 2 - 120, y);
    ctx.lineTo(CW / 2 + 120, y);
    ctx.stroke();
  }
  y += 30;
  const when = whenText(d, w);
  if (when) {
    ctx.fillStyle = gold;
    ctx.font = `700 38px "${family}", sans-serif`;
    text(when, y + 38);
    y += 60;
  }
  const place = pickText(d.place, lang);
  if (place) {
    ctx.fillStyle = "rgba(255,255,255,.9)";
    ctx.font = `400 34px "${family}", sans-serif`;
    for (const line of wrap(ctx, place, CW - 240)) {
      text(line, y + 34);
      y += 50;
    }
    y += 30;
  }
  if (g && g.seats > 1) {
    ctx.fillStyle = "rgba(255,255,255,.9)";
    ctx.font = `400 30px "${family}", sans-serif`;
    text(w.admits(g.seats), y + 20);
    y += 50;
  }
  return y;
}

export function drawCard(canvas: HTMLCanvasElement, x: DrawInput, scale = 1): LinkBox[] {
  const { layout: d, brand: b, words: w, lang } = x;
  canvas.width = Math.round(CW * scale);
  canvas.height = Math.round(CH * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const family = familyOf(x.font);
  ctx.direction = w.dir;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  drawBackground(ctx, d, b, d.background === "upload" ? x.upload : null);
  drawLogo(ctx, b, x.logo, family, lang);

  const gold = d.background === "upload" ? "#F3D98B" : b.secondary;
  const blockH = 820;
  const set = d.position === "top" ? 330 : d.position === "bottom" ? CH - blockH - 120 : (CH - blockH) / 2 + 60;
  const buttonsBandTop = CH - 150 - 20;
  const end = textBlock(ctx, x, family, gold, set, false);
  const top = end > buttonsBandTop ? Math.max(x.logo ? 300 : 120, set - (end - buttonsBandTop)) : set;
  const y = textBlock(ctx, x, family, gold, top, true);

  const cal = d.showCalendar ? calendarLink(d, lang) : null;
  const btns = [
    { label: w.reply, href: x.links.answer, strong: true },
    { label: w.map, href: d.mapUrl, strong: false },
    { label: w.calendar, href: cal, strong: false },
  ].filter((bt) => bt.strong || bt.href);
  const bw = 270;
  const bh = 84;
  const gap = 24;
  const total = bw * btns.length + gap * (btns.length - 1);
  const by = Math.min(CH - 150, y + 20);
  const boxes: LinkBox[] = [];
  btns.forEach((bt, i) => {
    const bx = w.dir === "rtl" ? (CW + total) / 2 - (i + 1) * bw - i * gap : (CW - total) / 2 + i * (bw + gap);
    rr(ctx, bx, by, bw, bh, 42);
    if (bt.strong) {
      ctx.fillStyle = gold;
      ctx.fill();
      ctx.fillStyle = b.primary;
    } else {
      ctx.strokeStyle = "rgba(255,255,255,.85)";
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fillStyle = "#fff";
    }
    ctx.font = `700 32px "${family}", sans-serif`;
    ctx.fillText(bt.label, bx + bw / 2, by + 54);
    if (bt.href) boxes.push({ x: bx, y: by, w: bw, h: bh, href: bt.href, label: bt.label });
  });
  ctx.fillStyle = "rgba(255,255,255,.6)";
  ctx.font = `400 24px "${family}", sans-serif`;
  ctx.fillText(w.personal, CW / 2, CH - 64);
  return boxes;
}

export function loadImage(src: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => resolve(null);
    i.src = src;
  });
}

export const logoFor = (b: Branding) =>
  b.logo && /^data:image\/(png|jpe?g|webp)/i.test(b.logo) ? loadImage(b.logo) : Promise.resolve(null);
