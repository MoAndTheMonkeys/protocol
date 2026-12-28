import { arabicCountForms as forms, countAr } from "@protocol/domain";

export const assistantAr = {
  assistantTitle: "المساعد: اقتراح ضيوف",
  assistantSub: "يبحث في المصادر العامة ويقترح أسماء مع مصدر كل اسم. لا يضاف أحد قبل موافقتك.",
  assistantRequest: "من تريد أن تدعو؟",
  assistantExamples: ["أعضاء مجلس إدارة الغرفة التجارية في مدينتنا", "رؤساء الجامعات الحكومية", "الرؤساء التنفيذيون لأكبر البنوك"],
  assistantAsk: "ابحث واقترح",
  assistantWorking: "يبحث المساعد في المصادر. قد يستغرق دقيقة.",
  assistantFound: (n: number) => (n === 0 ? "لم يجد المساعد أسماء موثقة" : `وجد المساعد ${countAr(n, forms.nameObject)}. اختر من تضيف:`),
  assistantAdd: (n: number) => `إضافة ${countAr(n, forms.guestOblique)} إلى القائمة`,
  assistantSource: "المصدر",
  assistantOff: "المساعد غير مفعل لهذه الجهة. يفعله مسؤول الجهة من الإعدادات، هوية الجهة.",
  assistantUnavailable: "المساعد غير متاح الآن. استخدم الإضافة اليدوية.",
  assistantMonthlyCap: "بلغ المساعد حد الإنفاق الشهري لهذه الجهة. يعود أول الشهر القادم. استخدم الإضافة اليدوية.",
  assistantDailyCap: "بلغ المساعد حد الطلبات اليومي. حاول غدا أو استخدم الإضافة اليدوية.",
  assistantOnList: "موجود في القائمة",
  assistantAddFailed: (n: number) => `تعذرت إضافة ${countAr(n, forms.guestOblique)}. اضغط الإضافة مرة أخرى.`,
  assistantNoContact: "لا يضيف المساعد أرقاما أو بريدا. يضيفها الفريق بعد التحقق.",
  assistantDetailsTitle: "تفاصيل إلزامية في هذه الفعالية",
  assistantDetailsSub: "اختر قيمها لمن تضيفهم الآن. تعدلها لكل ضيف بعد الإضافة.",
  assistantDetailsMissing: (labels: string) => `أكمل قبل الإضافة: ${labels}`,
};
