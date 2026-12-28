import { normalizeArabic } from "./normalize.ts";

export const RANK_CLASSES = ["royal", "minister", "council", "military", "religious", "professional", "none"] as const;
export type RankClass = (typeof RANK_CLASSES)[number];

export type HonorificWord = { text: string; rank: RankClass };

export const HONORIFIC_WORDS: HonorificWord[] = [
  { text: "صاحب السمو الملكي", rank: "royal" },
  { text: "صاحبة السمو الملكي", rank: "royal" },
  { text: "صاحب السمو", rank: "royal" },
  { text: "صاحبة السمو", rank: "royal" },
  { text: "سمو", rank: "royal" },
  { text: "الأمير", rank: "royal" },
  { text: "الأميرة", rank: "royal" },
  { text: "معالي", rank: "minister" },
  { text: "سعادة", rank: "minister" },
  { text: "الفريق أول", rank: "military" },
  { text: "الفريق", rank: "military" },
  { text: "اللواء", rank: "military" },
  { text: "العميد", rank: "military" },
  { text: "العقيد", rank: "military" },
  { text: "المقدم", rank: "military" },
  { text: "الرائد", rank: "military" },
  { text: "النقيب", rank: "military" },
  { text: "سماحة الشيخ", rank: "religious" },
  { text: "فضيلة الشيخ", rank: "religious" },
  { text: "الشيخ", rank: "religious" },
  { text: "الشيخة", rank: "religious" },
  { text: "الدكتور", rank: "professional" },
  { text: "الدكتورة", rank: "professional" },
  { text: "المهندس", rank: "professional" },
  { text: "المهندسة", rank: "professional" },
  { text: "الأستاذ", rank: "professional" },
  { text: "الأستاذة", rank: "professional" },
];

export const HONORIFIC_CHOICES: { label: string; rank: RankClass }[] = [
  { label: "صاحب السمو الملكي الأمير", rank: "royal" },
  { label: "صاحبة السمو الملكي الأميرة", rank: "royal" },
  { label: "صاحب السمو الأمير", rank: "royal" },
  { label: "صاحبة السمو الأميرة", rank: "royal" },
  { label: "معالي", rank: "minister" },
  { label: "معالي الدكتور", rank: "minister" },
  { label: "معالي المهندس", rank: "minister" },
  { label: "معالي الأستاذ", rank: "minister" },
  { label: "سعادة", rank: "minister" },
  { label: "سعادة الدكتور", rank: "minister" },
  { label: "سعادة المهندس", rank: "minister" },
  { label: "سعادة الأستاذ", rank: "minister" },
  { label: "الفريق أول", rank: "military" },
  { label: "الفريق", rank: "military" },
  { label: "اللواء", rank: "military" },
  { label: "العميد", rank: "military" },
  { label: "العقيد", rank: "military" },
  { label: "النقيب", rank: "military" },
  { label: "سماحة الشيخ", rank: "religious" },
  { label: "فضيلة الشيخ", rank: "religious" },
  { label: "الشيخ", rank: "religious" },
  { label: "الدكتور", rank: "professional" },
  { label: "الدكتورة", rank: "professional" },
  { label: "المهندس", rank: "professional" },
  { label: "المهندسة", rank: "professional" },
  { label: "الأستاذ", rank: "professional" },
  { label: "الأستاذة", rank: "professional" },
];

const SHORT_TITLE_FORMS: Record<string, string> = {
  د: "الدكتور",
  "د.": "الدكتور",
  "د/": "الدكتور",
  دكتور: "الدكتور",
  دكتوره: "الدكتورة",
  م: "المهندس",
  "م.": "المهندس",
  "م/": "المهندس",
  مهندس: "المهندس",
  أ: "الأستاذ",
  "أ.": "الأستاذ",
  "أ/": "الأستاذ",
  "ا.": "الأستاذ",
  استاذ: "الأستاذ",
  أستاذ: "الأستاذ",
  استاذه: "الأستاذة",
  شيخ: "الشيخ",
  امير: "الأمير",
  أمير: "الأمير",
};

const rankOrder = (r: RankClass) => RANK_CLASSES.indexOf(r);
const MAX_TITLE_WORDS = 5;
const STAND_IN_NAME = "x";

export function higherRank(a: RankClass, b: RankClass): RankClass {
  return rankOrder(a) <= rankOrder(b) ? a : b;
}

export function splitTitleOnly(title: string): { honorific: string; rank: RankClass; allTitle: boolean } {
  const split = splitHonorific(`${title} ${STAND_IN_NAME}`);
  return { honorific: split.honorific, rank: split.rank, allTitle: split.name === STAND_IN_NAME };
}

export function rankOfHonorific(honorific: string | null | undefined): RankClass {
  if (!honorific) return "none";
  return splitTitleOnly(honorific).rank;
}

export function rankOf(honorific: string | null | undefined, position?: string | null): RankClass {
  let rank = rankOfHonorific(honorific);
  if (position && normalizeArabic(position).includes(normalizeArabic("مجلس الشورى"))) {
    rank = higherRank(rank, "council");
  }
  return rank;
}

export function splitHonorific(raw: string): { honorific: string; name: string; rank: RankClass } {
  let rest = raw.replace(/\s+/g, " ").trim();
  const found: string[] = [];
  const fromShortForm: number[] = [];
  let rank: RankClass = "none";
  for (let titleWord = 0; titleWord < MAX_TITLE_WORDS; titleWord++) {
    const restNorm = normalizeArabic(rest);
    let matched = false;
    for (const w of HONORIFIC_WORDS) {
      const wn = normalizeArabic(w.text);
      const titleAloneIsNoName = restNorm === wn;
      if (titleAloneIsNoName) break;
      if (restNorm.startsWith(wn + " ")) {
        found.push(w.text);
        rank = higherRank(rank, w.rank);
        rest = rest.split(" ").slice(w.text.split(" ").length).join(" ");
        matched = true;
        break;
      }
    }
    if (matched) continue;
    const shortForm = rest.match(/^([^\s/.]+)([./])?\s*(.*)$/);
    if (shortForm) {
      const [, word, mark, after] = shortForm;
      const full = SHORT_TITLE_FORMS[word! + (mark ?? "")] ?? (mark ? undefined : SHORT_TITLE_FORMS[word!]);
      if (full && after && (mark || rest.includes(" "))) {
        fromShortForm.push(found.length);
        found.push(full);
        rank = higherRank(rank, HONORIFIC_WORDS.find((w) => w.text === full)?.rank ?? "professional");
        rest = after.trim();
        continue;
      }
    }
    break;
  }
  if (isWomansName(rest)) for (const i of fromShortForm) found[i] = FEMININE[found[i]!] ?? found[i]!;
  return { honorific: found.join(" "), name: rest, rank };
}

export const isWomansName = (name: string) => /(^|\s)بنت(?=\s|$)/.test(name);

const FEMININE: Record<string, string> = {
  الدكتور: "الدكتورة",
  المهندس: "المهندسة",
  الأستاذ: "الأستاذة",
  الشيخ: "الشيخة",
  الأمير: "الأميرة",
};

export function feminineHonorific(honorific: string): string {
  return honorific
    .split(" ")
    .map((w) => FEMININE[w] ?? w)
    .join(" ");
}
