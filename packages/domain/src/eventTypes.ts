import { catalogueDetail, type DetailDef, type DetailTemplate } from "./details.ts";
import { isHexColor } from "./contrast.ts";
import { normalizeArabic, oneLine } from "./normalize.ts";

export type EventKindTemplate = {
  key: string;
  nameAr: string;
  nameEn: string;
  sessions: string[];
  categories: string[];
  details: string[];
};

export const EVENT_KINDS: EventKindTemplate[] = [
  {
    key: "wedding",
    nameAr: "حفل زفاف",
    nameEn: "Wedding",
    sessions: ["الاستقبال", "الحفل", "العشاء"],
    categories: ["كبار الشخصيات", "أهل العريس", "أهل العروس", "الأصدقاء والزملاء"],
    details: ["side", "seating_zone", "companions"],
  },
  {
    key: "premiere",
    nameAr: "عرض أول لفيلم",
    nameEn: "Film premiere",
    sessions: ["السجادة الحمراء", "العرض", "الحفل الختامي"],
    categories: ["كبار الشخصيات", "فريق الفيلم", "الإعلام والمؤثرون", "الرعاة", "الضيوف"],
    details: ["media_outlet", "seating_zone", "car_plate"],
  },
  {
    key: "match",
    nameAr: "مباراة رياضية",
    nameEn: "Sports match",
    sessions: ["الوصول", "المباراة", "التتويج"],
    categories: ["كبار الشخصيات", "الفرق المشاركة", "الإعلام", "الرعاة", "الضيوف"],
    details: ["seating_zone", "team", "media_outlet"],
  },
  {
    key: "awards",
    nameAr: "حفل جوائز",
    nameEn: "Awards gala",
    sessions: ["السجادة الحمراء", "الحفل", "الحفل اللاحق"],
    categories: ["كبار الشخصيات", "المرشحون", "المقدمون", "الإعلام", "الرعاة", "الضيوف"],
    details: ["nominee_category", "media_outlet", "seating_zone"],
  },
  {
    key: "official",
    nameAr: "مناسبة رسمية",
    nameEn: "Official ceremony",
    sessions: ["الاستقبال", "الحفل الرسمي", "المأدبة"],
    categories: ["كبار الشخصيات", "الوفود", "الضيوف"],
    details: ["seating_zone", "car_plate", "reserved_parking"],
  },
  {
    key: "conference",
    nameAr: "مؤتمر أو منتدى",
    nameEn: "Conference or forum",
    sessions: ["التسجيل", "الجلسة الافتتاحية", "ورش العمل"],
    categories: ["المتحدثون", "كبار الشخصيات", "المشاركون", "الإعلام", "الرعاة"],
    details: ["media_outlet", "arrival_date"],
  },
];

export type EventKindData = {
  id: string;
  key: string | null;
  nameAr: string;
  nameEn: string | null;
  sessions: string[];
  categories: string[];
  details: string[];
  sort: number;
  archived: boolean;
};

export const CATEGORY_COLORS = ["#B07A1E", "#2F6FB0", "#A23B72", "#3E8E5A", "#8E44AD", "#C0392B", "#16A085", "#5D6D7E"];

export type CategoryData = { id: string; name: string; nameEn: string | null; color: string; sort: number; archived: boolean };

export const CATEGORY_NAMES_EN: Record<string, string> = {
  "كبار الشخصيات": "VIPs",
  "أهل العريس": "Groom's family",
  "أهل العروس": "Bride's family",
  "الأصدقاء والزملاء": "Friends and colleagues",
  "فريق الفيلم": "Film crew",
  "الإعلام والمؤثرون": "Media and influencers",
  الرعاة: "Sponsors",
  الضيوف: "Guests",
  "الفرق المشاركة": "Teams",
  الإعلام: "Media",
  المرشحون: "Nominees",
  المقدمون: "Presenters",
  جهات: "Organisations",
  الوفود: "Delegations",
  "أصحاب المعالي": "Excellencies",
  المتحدثون: "Speakers",
  المشاركون: "Participants",
};

export function knownCategoryEn(name: string): string | null {
  for (const [ar, en] of Object.entries(CATEGORY_NAMES_EN)) if (sameName(ar, name)) return en;
  return null;
}

export function categoryName(c: { name: string; nameEn?: string | null }, en: boolean): string {
  if (!en) return c.name;
  return c.nameEn?.trim() || knownCategoryEn(c.name) || c.name;
}

export const sameName = (a: string, b: string) => normalizeArabic(a) === normalizeArabic(b);

export function cleanNames(input: unknown, max: number, maxLen = 80): string[] {
  const out: string[] = [];
  for (const raw of Array.isArray(input) ? input : []) {
    const n = oneLine(raw, maxLen);
    if (n && !out.some((x) => sameName(x, n))) out.push(n);
    if (out.length >= max) break;
  }
  return out;
}

export function cleanCategory(
  input: unknown,
): { ok: true; name: string; nameEn: string | null; color: string | null } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "category_not_object" };
  const c = input as Record<string, unknown>;
  const name = oneLine(c.name, 80);
  if (!name) return { ok: false, error: "name_required" };
  if (c.color !== undefined && c.color !== null && !isHexColor(c.color)) return { ok: false, error: "color_invalid" };
  const nameEn = "nameEn" in c ? oneLine(c.nameEn, 80) || null : knownCategoryEn(name);
  return { ok: true, name, nameEn, color: typeof c.color === "string" ? c.color.toUpperCase() : null };
}

export function nextColor(used: string[]): string {
  const u = new Set(used.map((c) => c.toUpperCase()));
  return CATEGORY_COLORS.find((c) => !u.has(c)) ?? CATEGORY_COLORS[used.length % CATEGORY_COLORS.length]!;
}

export function cleanKind(
  input: unknown,
): { ok: true; kind: Omit<EventKindData, "id" | "key" | "sort" | "archived"> } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "kind_not_object" };
  const k = input as Record<string, unknown>;
  const nameAr = oneLine(k.nameAr, 80);
  if (!nameAr) return { ok: false, error: "name_required" };
  const details = (Array.isArray(k.details) ? k.details : [])
    .map((x) => oneLine(x, 40))
    .filter(Boolean)
    .slice(0, 30);
  return {
    ok: true,
    kind: {
      nameAr,
      nameEn: oneLine(k.nameEn, 80) || null,
      sessions: cleanNames(k.sessions, 12),
      categories: cleanNames(k.categories, 20),
      details: [...new Set(details)],
    },
  };
}

export function starterKinds(): Omit<EventKindData, "id" | "archived">[] {
  return EVENT_KINDS.map((k, i) => ({
    key: k.key,
    nameAr: k.nameAr,
    nameEn: k.nameEn,
    sessions: k.sessions,
    categories: k.categories,
    details: k.details,
    sort: i,
  }));
}

export type ProposedCategory = { name: string; nameEn?: string | null; color: string; id: string | null };
export type ProposedDetail = { key: string; id: string | null; template: DetailTemplate | null; labelAr: string };

export function proposeSetup(
  kinds: Pick<EventKindData, "sessions" | "categories" | "details">[],
  library: { categories: CategoryData[]; details: DetailDef[] },
): { sessions: string[]; categories: ProposedCategory[]; details: ProposedDetail[] } {
  const names = cleanNames(kinds.length ? kinds.flatMap((k) => k.categories) : GENERAL_CATEGORIES, 40);
  const used: string[] = [];
  const categories = names.map((name) => {
    const hit = library.categories.find((c) => sameName(c.name, name));
    if (hit) {
      used.push(hit.color);
      return { name: hit.name, nameEn: hit.nameEn, color: hit.color, id: hit.id };
    }
    return { name, color: "", id: null };
  });
  for (const c of categories) {
    if (!c.color) {
      c.color = nextColor([...used, ...library.categories.map((x) => x.color)]);
      used.push(c.color);
    }
  }
  const details: ProposedDetail[] = [];
  for (const key of [...new Set(kinds.flatMap((k) => k.details))]) {
    const def = library.details.find((d) => d.key === key && !d.archived);
    if (def) details.push({ key, id: def.id, template: null, labelAr: def.labelAr });
    else {
      const t = catalogueDetail(key);
      if (t) details.push({ key, id: null, template: t, labelAr: t.labelAr });
    }
  }
  return { sessions: kinds[0]?.sessions ?? [], categories, details };
}

export const GENERAL_CATEGORIES = ["كبار الشخصيات", "الضيوف", "الإعلام"];
