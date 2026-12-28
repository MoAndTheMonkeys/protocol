export type SampleTypeKey = "vip" | "groom" | "bride" | "friends";
export type SampleStatus = "confirmed" | "declined" | "no_answer" | "not_called" | "tentative";
export type SampleGuest = {
  honorific: string | null;
  name: string;
  position: string | null;
  entity: string | null;
  phone: string;
  type: SampleTypeKey;
  status: SampleStatus;
  session: number | null;
  seats: number;
  stars: number;
};

export function sampleRng(seed = 7): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MEN = [
  "فيصل",
  "خالد",
  "سعود",
  "عبدالله",
  "محمد",
  "تركي",
  "نايف",
  "بدر",
  "ماجد",
  "سلطان",
  "عبدالرحمن",
  "فهد",
  "طلال",
  "مشعل",
  "عمر",
  "يوسف",
  "هشام",
  "زياد",
  "أنس",
  "راكان",
  "حمد",
  "سامي",
  "وليد",
  "ناصر",
  "إبراهيم",
  "عادل",
  "منصور",
  "صالح",
  "حسام",
  "رائد",
];
const WOMEN = [
  "نورة",
  "سارة",
  "ريم",
  "لمى",
  "هيفاء",
  "دانة",
  "أمل",
  "منيرة",
  "جواهر",
  "لطيفة",
  "شهد",
  "رنا",
  "هند",
  "مها",
  "غادة",
  "عبير",
  "وعد",
  "ليان",
];
const FATHERS = ["عمر", "سعد", "حمد", "ناصر", "صالح", "عبدالله", "فهد", "خالد", "سليمان", "محمد", "إبراهيم", "علي", "حسن", "يوسف"];
const FAMILIES = [
  "الافتراضي",
  "النموذجي",
  "المثالي",
  "الاختباري",
  "التوضيحي",
  "التخيلي",
  "الرقمي",
  "التمثيلي",
  "القصصي",
  "الروائي",
  "المسرحي",
  "التدريبي",
  "التعليمي",
  "الكرتوني",
  "الشكلي",
  "البرمجي",
  "السينمائي",
  "الأسطوري",
  "الحكائي",
  "الوهمي",
  "المفترض",
  "التقريبي",
];
const ENTITIES = [
  "جهة حكومية تجريبية",
  "هيئة تجريبية",
  "شركة فعاليات تجريبية",
  "مؤسسة ثقافية تجريبية",
  "مجموعة قابضة تجريبية",
  "شركة تقنية تجريبية",
  "جامعة تجريبية",
  "مستشفى تجريبي",
  "غرفة تجارية تجريبية",
  "مكتب محاماة تجريبي",
  "صحيفة تجريبية",
  "بنك تجريبي",
];

const PROFILES: {
  honorific: string;
  position: string;
  count: number;
  stars: [number, number];
  seats: [number, number];
  type: SampleTypeKey;
}[] = [
  { honorific: "معالي المهندس", position: "رئيس مجلس إدارة جهة تجريبية", count: 2, stars: [5, 5], seats: [3, 6], type: "vip" },
  { honorific: "معالي", position: "رئيس جهة حكومية تجريبية", count: 4, stars: [5, 5], seats: [2, 4], type: "vip" },
  { honorific: "معالي الدكتور", position: "نائب رئيس جهة تجريبية", count: 4, stars: [4, 5], seats: [2, 3], type: "vip" },
  { honorific: "سعادة", position: "وكيل جهة حكومية تجريبية", count: 6, stars: [4, 5], seats: [1, 3], type: "vip" },
  { honorific: "الدكتور", position: "عضو مجلس استشاري تجريبي", count: 4, stars: [4, 4], seats: [1, 2], type: "vip" },
  { honorific: "اللواء", position: "قائد قطاع تجريبي", count: 3, stars: [4, 4], seats: [1, 3], type: "vip" },
  { honorific: "العميد", position: "مدير إدارة تجريبية", count: 4, stars: [3, 4], seats: [1, 2], type: "groom" },
  { honorific: "فضيلة الشيخ", position: "إمام وخطيب", count: 3, stars: [4, 4], seats: [1, 2], type: "groom" },
  { honorific: "الشيخ", position: "شيخ قبيلة تجريبية", count: 4, stars: [3, 4], seats: [6, 12], type: "groom" },
  { honorific: "الدكتور", position: "استشاري", count: 12, stars: [2, 3], seats: [1, 3], type: "bride" },
  { honorific: "الدكتورة", position: "أستاذة جامعية", count: 8, stars: [2, 3], seats: [1, 2], type: "bride" },
  { honorific: "المهندس", position: "مدير مشاريع", count: 14, stars: [2, 3], seats: [1, 3], type: "friends" },
  { honorific: "الأستاذ", position: "رجل أعمال", count: 22, stars: [1, 3], seats: [1, 4], type: "groom" },
  { honorific: "الأستاذة", position: "سيدة أعمال", count: 10, stars: [1, 3], seats: [1, 3], type: "bride" },
  { honorific: "", position: "", count: 80, stars: [0, 2], seats: [1, 4], type: "friends" },
];

export const SAMPLE_TYPES: { key: SampleTypeKey; name: string; color: string }[] = [
  { key: "vip", name: "كبار الشخصيات", color: "#B07A1E" },
  { key: "groom", name: "أهل العريس", color: "#2F6FB0" },
  { key: "bride", name: "أهل العروس", color: "#A23B72" },
  { key: "friends", name: "الأصدقاء والزملاء", color: "#3E8E5A" },
];
export const SAMPLE_SESSIONS: string[] = ["الاستقبال", "الحفل", "العشاء"];
export const SAMPLE_NAMES = { MEN, WOMEN, FATHERS, FAMILIES, ENTITIES };

export function makeSampleGuests(seed = 7): SampleGuest[] {
  const r = sampleRng(seed);
  const pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const between = ([a, b]: readonly [number, number]): number => a + Math.floor(r() * (b - a + 1));
  const used = new Set<string>();
  const guests: SampleGuest[] = [];
  let phoneN = 1;
  for (const prof of PROFILES) {
    for (let i = 0; i < prof.count; i++) {
      const female = /ة$/.test(prof.honorific) || (prof.honorific === "" && r() < 0.35);
      let name: string;
      do {
        name = `${pick(female ? WOMEN : MEN)} ${female ? "بنت" : "بن"} ${pick(FATHERS)} ${pick(FAMILIES)}`;
      } while (used.has(name));
      used.add(name);
      const x = r();
      const status: SampleStatus =
        x < 0.46 ? "confirmed" : x < 0.56 ? "declined" : x < 0.72 ? "no_answer" : x < 0.95 ? "not_called" : "tentative";
      const y = r();
      const session = status === "confirmed" || status === "tentative" ? (y < 0.15 ? 0 : y < 0.75 ? 1 : 2) : y < 0.5 ? null : 1;
      guests.push({
        honorific: prof.honorific || null,
        name,
        position: prof.position || null,
        entity: prof.position && !/تجريبي/.test(prof.position) ? pick(ENTITIES) : null,
        phone: `0520${String(100000 + phoneN++).slice(-6)}`,
        type: prof.type,
        status,
        session,
        seats: between(prof.seats),
        stars: between(prof.stars),
      });
    }
  }
  return guests;
}

export const SAMPLE_MARK = "تجريبي";
const SAMPLE_EVENT_LEAD_DAYS = 21;
export const SAMPLE_EVENT = {
  nameAr: `حفل زفاف (${SAMPLE_MARK})`,
  nameEn: "Wedding (sample)",
  venue: "قاعة تجريبية، الرياض",
  sessionTimes: ["19:00", "20:30", "22:00"],
};

export type SampleProject = {
  event: { nameAr: string; nameEn: string; venue: string; startsOn: string };
  sessions: { name: string; startsAt: string; sort: number }[];
  types: { key: SampleTypeKey; name: string; color: string; sort: number }[];
  guests: (Omit<SampleGuest, "phone"> & { phone: null; email: null })[];
};

export function sampleProject(today: string, seed = 7): SampleProject {
  const d = new Date(`${today}T12:00:00Z`);
  const startsOn = Number.isNaN(d.getTime())
    ? today
    : new Date(d.getTime() + SAMPLE_EVENT_LEAD_DAYS * 86_400_000).toISOString().slice(0, 10);
  return {
    event: { nameAr: SAMPLE_EVENT.nameAr, nameEn: SAMPLE_EVENT.nameEn, venue: SAMPLE_EVENT.venue, startsOn },
    sessions: SAMPLE_SESSIONS.map((name, i) => ({ name, startsAt: SAMPLE_EVENT.sessionTimes[i] ?? "", sort: i })),
    types: SAMPLE_TYPES.map((t, i) => ({ ...t, sort: i })),
    guests: makeSampleGuests(seed).map((g) => ({ ...g, phone: null, email: null })),
  };
}
