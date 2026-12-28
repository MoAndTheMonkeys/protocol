import { arabicCountForms as forms, countAr, seatsOrNoneAr } from "@protocol/domain";

export type AnswerStrings = {
  lang: "ar" | "en";
  dir: "rtl" | "ltr";
  switchTo: string;
  dearTitle: string;
  invitedTo: string;
  seatsAllotted: (n: number) => string;
  seatsN: (n: number) => string;
  attend: string;
  decline: string;
  howMany: string;
  upTo: (n: number) => string;
  seatsDown: string;
  seatsUp: string;
  seatsChanged: string;
  back: string;
  confirmedTitle: string;
  declinedTitle: string;
  declinedSub: string;
  change: string;
  closedTitle: string;
  closedYour: (a: string) => string;
  closedNone: string;
  answerName: Record<string, string>;
  stopAsk: string;
  stopConfirmTitle: string;
  stopConfirmBody: (org: string) => string;
  stopConfirm: string;
  stoppedTitle: string;
  stoppedBody: (org: string) => string;
  stoppedNote: string;
  privateNote: string;
  sourceCode: string;
  notFoundTitle: string;
  notFoundBody: string;
  tooMany: string;
  error: string;
  retry: string;
  loading: string;
  chooseSession: string;
  sessionAt: (time: string) => string;
  yourSession: (name: string) => string;
  pickSession: string;
  addToCalendar: string;
  openMap: string;
  noteSend: string;
  noteLabel: string;
  notePlaceholder: string;
  noteSent: string;
};

export const answerStrings: Record<"ar" | "en", AnswerStrings> = {
  ar: {
    lang: "ar",
    dir: "rtl",
    switchTo: "English",
    dearTitle: "حضرة",
    invitedTo: "يسرنا دعوتكم لحضور",
    seatsAllotted: (n) => `خصص لكم ${seatsOrNoneAr(n)}`,
    seatsN: (n) => `${seatsOrNoneAr(n)} باسمكم.`,
    attend: "سأحضر",
    decline: "أعتذر",
    howMany: "كم شخصا سيحضر؟",
    upTo: (n) => `معكم، حتى ${countAr(n, forms.seatOblique)}`,
    seatsDown: "إنقاص",
    seatsUp: "زيادة",
    seatsChanged: "تغيّر عدد المقاعد المخصصة لكم. اختاروا من العدد الجديد.",
    back: "رجوع",
    confirmedTitle: "شكرا، أكدنا حضوركم",
    declinedTitle: "شكرا لإبلاغنا",
    declinedSub: "نأسف لغيابكم.",
    change: "تغيير الرد",
    closedTitle: "انتهى وقت الرد على هذه الدعوة",
    closedYour: (a) => `ردكم المسجل: ${a}`,
    closedNone: "لم يسجل لكم رد.",
    answerName: { attend: "سأحضر", decline: "أعتذر" },
    stopAsk: "لا أرغب في رسائل أخرى",
    stopConfirmTitle: "إيقاف الرسائل؟",
    stopConfirmBody: (org) => `لن تصلكم رسائل أخرى من ${org} عبر واتساب أو البريد. يبقى ردكم كما هو.`,
    stopConfirm: "أوقف الرسائل",
    stoppedTitle: "أوقفنا الرسائل",
    stoppedBody: (org) => `لن تصلكم رسائل أخرى من ${org} عبر واتساب أو البريد.`,
    stoppedNote: "أوقفتم الرسائل. ما زال بإمكانكم الرد من هنا.",
    privateNote: "هذه الصفحة خاصة بكم، لا تشاركوها.",
    sourceCode: "الشيفرة المصدرية",
    notFoundTitle: "الرابط غير صالح",
    notFoundBody: "انتهت صلاحية هذا الرابط أو ألغي. تواصلوا مع الجهة التي دعتكم.",
    tooMany: "محاولات كثيرة. انتظروا دقيقة ثم حاولوا.",
    error: "حدث خطأ. حاولوا مرة أخرى.",
    retry: "إعادة المحاولة",
    loading: "جار التحميل",
    chooseSession: "اختاروا الجلسة",
    sessionAt: (time) => `تبدأ ${time}`,
    yourSession: (name) => `جلستكم: ${name}`,
    pickSession: "اختاروا جلسة للمتابعة.",
    addToCalendar: "أضف إلى التقويم",
    openMap: "الموقع على الخريطة",
    noteSend: "إرسال الرسالة",
    noteLabel: "رسالة للمضيف (اختياري)",
    notePlaceholder: "مثل: أعتذر لسفري، وأتمنى لكم حفلا سعيدا",
    noteSent: "وصلت رسالتكم إلى المضيف.",
  },
  en: {
    lang: "en",
    dir: "ltr",
    switchTo: "العربية",
    dearTitle: "Dear",
    invitedTo: "We are pleased to invite you to",
    seatsAllotted: (n) => (n === 1 ? "One seat is reserved for you" : `${n} seats are reserved for you`),
    seatsN: (n) => (n === 1 ? "One seat in your name." : `${n} seats in your name.`),
    attend: "I will attend",
    decline: "I cannot attend",
    howMany: "How many will attend?",
    upTo: (n) => `Including you, up to ${n}`,
    seatsDown: "Fewer",
    seatsUp: "More",
    seatsChanged: "Your seat allotment changed. Please choose again.",
    back: "Back",
    confirmedTitle: "Thank you, your attendance is confirmed",
    declinedTitle: "Thank you for letting us know",
    declinedSub: "We are sorry you cannot attend.",
    change: "Change my answer",
    closedTitle: "Answers to this invitation are closed",
    closedYour: (a) => `Your answer: ${a}`,
    closedNone: "No answer was recorded.",
    answerName: { attend: "Attending", decline: "Not attending" },
    stopAsk: "I do not want more messages",
    stopConfirmTitle: "Stop messages?",
    stopConfirmBody: (org) => `You will get no more messages from ${org} on WhatsApp or email. Your answer stays as it is.`,
    stopConfirm: "Stop messages",
    stoppedTitle: "Messages stopped",
    stoppedBody: (org) => `You will get no more messages from ${org} on WhatsApp or email.`,
    stoppedNote: "You stopped messages. You can still answer here.",
    privateNote: "This page is yours alone. Please do not share it.",
    sourceCode: "Source code",
    notFoundTitle: "This link does not work",
    notFoundBody: "It has expired or was withdrawn. Please contact the organisation that invited you.",
    tooMany: "Too many tries. Please wait a minute and try again.",
    error: "Something went wrong. Please try again.",
    retry: "Try again",
    loading: "Loading",
    chooseSession: "Choose your session",
    sessionAt: (time) => `Starts ${time}`,
    yourSession: (name) => `Your session: ${name}`,
    pickSession: "Choose a session to continue.",
    addToCalendar: "Add to calendar",
    openMap: "Find it on the map",
    noteSend: "Send the message",
    noteLabel: "A message for your host (optional)",
    notePlaceholder: "For example: I am travelling, and wish you a wonderful evening",
    noteSent: "Your message has reached your host.",
  },
};
