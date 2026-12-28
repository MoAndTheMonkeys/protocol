type LoadWhat = {
  account: string;
  guests: string;
  dashboard: string;
  report: string;
  seating: string;
  halls: string;
  door: string;
  doorPrint: string;
  cardDesign: string;
  cards: string;
  invitations: string;
  answers: string;
  channels: string;
  home: string;
  library: string;
  settings: string;
  people: string;
  person: string;
  team: string;
  events: string;
  auto: string;
  whatsapp: string;
  list: string;
};

const loadWhatAr: LoadWhat = {
  account: "حسابك",
  guests: "قائمة الضيوف",
  dashboard: "لوحة المتابعة",
  report: "التقرير",
  seating: "لوحة الجلوس",
  halls: "القاعات والطاولات",
  door: "قائمة الباب",
  doorPrint: "قائمة الباب للطباعة",
  cardDesign: "تصميم البطاقة",
  cards: "البطاقات",
  invitations: "الدعوات",
  answers: "ردود المرسل",
  channels: "قنوات الإرسال",
  home: "أرقام فعالياتكم",
  library: "مكتبة الجهة",
  settings: "الإعدادات",
  people: "دليل الأشخاص",
  person: "بيانات هذا الشخص",
  team: "فريق العمل",
  events: "قائمة الفعاليات",
  auto: "الإرسال التلقائي",
  whatsapp: "رقم واتساب المشترك",
  list: "هذه القائمة",
};

export const designAr = {
  skipToContent: "انتقل إلى محتوى الصفحة",
  reportShort: "التقرير",
  loadFailed: (what: string) => `تعذر تحميل ${what}.`,
  loadWhat: loadWhatAr,
  attendedNone: "لم يسجل",
  colorName: {
    "#B07A1E": "ذهبي",
    "#2F6FB0": "أزرق",
    "#A23B72": "أرجواني",
    "#3E8E5A": "أخضر",
    "#8E44AD": "بنفسجي",
    "#C0392B": "أحمر",
    "#16A085": "فيروزي",
    "#5D6D7E": "رمادي",
  } as Record<string, string>,
  colorOther: "لون آخر",
};
