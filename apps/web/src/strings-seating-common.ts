import { countAr } from "@protocol/domain";
import type { CardWords } from "./lib/cardRender.ts";

export const plural = (n: number, one: string, two: string, few: string, many: string, other = many) =>
  countAr(n, { one, two, few, many, other });

export type TableWords = {
  known: boolean;
  n: (count: number) => string;
  two: string;
  title: string;
  some: string;
  the: string;
  one: string;
};

export const neutralWords = (w: string, n: (k: number) => string): TableWords => ({
  known: false,
  n,
  two: n(2),
  title: w,
  some: w,
  the: w,
  one: w,
});

export type TableWordsFor = (word: string | null, wordEn: string | null) => TableWords;

export const cardWords: Record<"ar" | "en", CardWords> = {
  ar: {
    dir: "rtl",
    locale: "ar-SA-u-nu-latn-ca-gregory",
    dear: "حضرة",
    reply: "تأكيد الحضور",
    map: "الموقع",
    calendar: "أضف للتقويم",
    admits: (n) => (n === 2 ? "الدعوة لشخصين" : `الدعوة لـ ${plural(n, "شخص واحد", "شخصين", "أشخاص", "شخصا", "شخص")}`),
    personal: "دعوة شخصية",
    am: "صباحا",
    pm: "مساء",
    guestName: "اسم الضيف",
    seat: "مقعد",
    seats: "مقاعد",
    sep: "، ",
    samplePlace: "طاولة 3، مقعد 4",
  },
  en: {
    dir: "ltr",
    locale: "en-GB",
    dear: "Dear",
    reply: "Reply",
    map: "Map",
    calendar: "Add to calendar",
    admits: (n) => `This invitation admits ${n}`,
    personal: "Personal invitation",
    am: "AM",
    pm: "PM",
    guestName: "Guest name",
    seat: "seat",
    seats: "seats",
    sep: ", ",
    samplePlace: "Table 3, seat 4",
  },
};
