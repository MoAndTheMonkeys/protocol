import { arabicCountForms as forms, countAr, firstStrongIsolate as iso } from "@protocol/domain";

const dupWhatAr = (by: readonly string[]) => (by.length > 1 ? "الاسم والجوال نفسهما" : by[0] === "phone" ? "الجوال نفسه" : "الاسم نفسه");
const quotedAr = (cols: string[]) => cols.map((c) => `«${c}»`).join(" و");
export const smartAr = {
  importAiSwitch: "الذكاء الاصطناعي في الاستيراد",
  importAiSwitchHint: "يقترح ربط الأعمدة وترتيب الصفوف في الملفات غير المرتبة. لا يُحفظ اقتراح قبل مراجعتك.",
  importAiWhatTitle: "ما الذي يخرج من التطبيق وإلى أين",
  importAiWhat: [
    "لربط الأعمدة: عناوين الأعمدة وخمسة صفوف على الأكثر بكل أعمدتها كما كُتبت، أي الأسماء والمناصب والملاحظات وغيرها. وقد يكون في الصف أكثر من ضيف، ويُحسب سطر العنوان أو عنوان القسم صفا. ومعها أسماء الفئات والجلسات وتفاصيل الضيف عندكم، وأول 20 خيارا من كل تفصيل.",
    "لترتيب الصفوف: نص الصفوف التي ترتبها فقط، أي الأسماء والألقاب والمناصب والجهات والفئات والجلسات والمقاعد والملاحظات، وعنوان القسم الذي يقع تحته الصف، وأي عمود آخر تختلط فيه هذه البيانات. ومعها أسماء الفئات والجلسات عندكم.",
    "لا يُخفى قبل الإرسال إلا البريد والأرقام التي فيها تسع خانات أو أكثر، ومنها أرقام الجوال.",
    "يُرسل إلى خدمة Claude من شركة Anthropic، وتعمل خارج المملكة. هذا نقل لبيانات شخصية خارج المملكة بموجب نظام حماية البيانات الشخصية: لا تفعّله قبل موافقة جهتكم كتابيا.",
    "كل استخدام يُسجل بتكلفته ويُحسب من حد الإنفاق الشهري نفسه للمساعد.",
  ],

  smartReading: "يقرأ الذكاء الاصطناعي ترتيب الملف",
  smartMapped: (headerRow: number, sections: boolean) =>
    `رتب الذكاء الاصطناعي الربط: العناوين في الصف ${headerRow}${sections ? "، وعناوين الأقسام صارت فئة الصفوف تحتها" : ""}. راجع الربط قبل المتابعة.`,
  smartUseRules: "العودة إلى الربط المعتاد",
  smartSection: "القسم",
  smartTidying: (done: number, total: number) => `يرتب ${done} من ${total}`,
  smartReviewTitle: "اقتراحات الذكاء الاصطناعي",
  smartReviewSub: (changed: number, total: number) =>
    changed
      ? `اقترح تغييرات على ${countAr(changed, forms.rowOblique)} من ${total}. اقبل أو ارفض كل صف، والمعاينة تتبع اختيارك.`
      : `لم يقترح تغييرا على أي صف (${countAr(total, forms.row)}).`,
  smartAcceptAll: "قبول الكل",
  smartRejectAll: "رفض الكل",
  smartAccepted: "مقبول",
  smartRejected: "مرفوض",
  smartRow: (n: number) => `الصف ${n}`,
  smartOld: "كما في الملف",
  smartNew: "الاقتراح",
  smartChange: {
    honorific: "اللقب",
    name: "الاسم",
    position: "المنصب",
    entity: "الجهة",
    category: "الفئة",
    session: "الجلسة",
    seats: "المقاعد",
    notes: "ملاحظات",
    split: "شخصان في خلية واحدة",
    not_a_guest: "ليس ضيفا",
    unclear: "غير متأكد",
  } as Record<string, string>,
  smartReason: {
    two_people: "في الخلية شخصان",
    no_name: "لا اسم واضح",
    not_a_guest: "صف ليس ضيفا",
    category: "الفئة غير واضحة",
    seats: "العدد غير واضح",
    name: "الاسم غير واضح",
    other: "",
  } as Record<string, string>,
  smartGuarded: "رفض التطبيق جزءا من الاقتراح لأنه غير موجود في الصف.",
  smartNoAnswer: "لم يصل اقتراح لهذا الصف، فبقي كما قرأته القواعد.",
  smartKept: "بقي الصف كما في الملف. احذفه بعد الاستيراد إن لم يكن ضيفا.",
  smartCost: (usd: string) => `تكلفة الذكاء الاصطناعي لهذا الملف: ${usd}`,
  smartDownload: "تنزيل الملف المرتب بنموذجنا",
  smartFileName: "قائمة-الضيوف-مرتبة.xlsx",
  smartFallback: {
    import_ai_off: "الذكاء الاصطناعي في الاستيراد غير مفعل لجهتكم، فيظهر الربط المعتاد.",
    not_configured: "الذكاء الاصطناعي غير متاح الآن، فيظهر الربط المعتاد.",
    rate_limited: "طلبات كثيرة في وقت قصير. حاول بعد دقائق، ويظهر الربط المعتاد الآن.",
    monthly_cap: "بلغت جهتكم حد الإنفاق الشهري للذكاء الاصطناعي، فيظهر الربط المعتاد حتى أول الشهر القادم.",
    timeout: "تأخر رد الذكاء الاصطناعي، فيظهر الربط المعتاد.",
    refused: "اعتذر الذكاء الاصطناعي عن هذا الملف، فيظهر الربط المعتاد.",
    no_answer: "لم يصل رد صالح من الذكاء الاصطناعي، فيظهر الربط المعتاد.",
    upstream: "خدمة الذكاء الاصطناعي غير متاحة الآن، فيظهر الربط المعتاد.",
    bad_request: "تعذر إرسال هذا الملف للذكاء الاصطناعي، فيظهر الربط المعتاد.",
    event_closed: "الفعالية مغلقة، فلا استيراد إليها.",
    generic: "تعذر الوصول إلى الذكاء الاصطناعي، فيظهر الربط المعتاد.",
  } as Record<string, string>,
  smartTidyStopped: (n: number) => `توقف الترتيب بعد ${countAr(n, forms.rowOblique)}. بقية الصفوف كما قرأتها القواعد.`,

  aiRead: "اقرأ الجدول بالذكاء الاصطناعي",
  aiReadHint: (n: number) =>
    `يجد صف العناوين والأعمدة، ويفصل الألقاب والمناصب عن الأسماء، ويقسم الخلية التي فيها شخصان، ويرتب ${countAr(n, forms.rowObject)}. تراجع كل تغيير قبل الاستيراد.`,
  aiReadOff: "قراءة الجدول بالذكاء الاصطناعي غير مفعلة لجهتكم.",
  aiReadOffAdmin:
    "تجد العناوين والأعمدة وترتب الأسماء والألقاب. تراجع أنت كل تغيير قبل الاستيراد. يُرسل نص صفوف الملف (الأسماء والألقاب والمناصب والجهات والملاحظات وبقية الأعمدة)، ولا يُخفى منه إلا البريد والأرقام التي فيها تسع خانات أو أكثر، إلى خدمة Claude من Anthropic خارج المملكة. هذا نقل لبيانات شخصية خارج المملكة بموجب نظام حماية البيانات الشخصية، فلا تفعّلها قبل موافقة جهتكم كتابيا.",
  aiReadTurnOn: "تفعيلها من هوية الجهة",
  aiReadOffOther: "يفعلها مسؤول الجهة من الإعدادات، هوية الجهة.",

  importCancelTitle: "إلغاء الاستيراد؟",
  importCancelBody: "يُترك هذا الملف وما اخترته فيه، وتعود إلى قائمة الضيوف. لم يُحفظ شيء بعد.",
  importCancelReading: "يتوقف الذكاء الاصطناعي عن قراءة الجدول، ولا يُرسل إليه شيء بعد الإلغاء.",
  importCancelConfirm: "إلغاء الاستيراد",
  importCancelKeep: "متابعة الاستيراد",

  previewMore: (step: number, left: number) => `أظهر ${countAr(step, forms.rowObject)} أيضا (بقي ${countAr(left, forms.row)})`,
  previewShowing: (shown: number, total: number) => `يظهر ${shown} من ${total}. العدّ والاستيراد يشملان كل الصفوف.`,
  answersPreviewShowing: (shown: number, total: number) =>
    `يظهر ${shown} من ${total}. العدّ يشمل كل الصفوف، ولا يُحفظ من التعارضات إلا ما اخترته.`,
  dupSameRow: (by: readonly string[], row: number) => `${dupWhatAr(by)} في الصف ${row} من هذا الملف`,
  dupSameGuest: (by: readonly string[], name: string) => `${dupWhatAr(by)} لضيف في القائمة: ${name}`,

  nameNew: "حقل جديد باسم…",
  nameNewLocked: "حقل جديد باسم… (لمسؤول الجهة)",
  nameNewLoading: "حقل جديد باسم… (تُحمّل تفاصيل الضيف)",
  nameNewFull: (max: number) => `حقل جديد باسم… (${max} على الأكثر)`,
  nameNewLibraryFull: "حقل موجود باسمه… (تفاصيل الضيف في حدها)",
  nameNewLoadFailed: "حقل جديد باسم… (تعذر تحميل تفاصيل الضيف)",
  nameWhyLocked: "تسمية حقل جديد لعمود لمسؤول الجهة فقط، لأنها تضيف إلى تفاصيل الضيف في الجهة كلها.",
  nameWhyLoading: "تسمية حقل جديد متاحة بعد تحميل تفاصيل الضيف.",
  nameWhyFull: (max: number) =>
    `عدد الحقول المسماة في هذا الاستيراد بلغ الحد (${countAr(max, forms.field)}). اربط بقية الأعمدة بحقول موجودة أو تجاهلها.`,
  nameWhyLibraryFull: (max: number) =>
    `في تفاصيل الضيف في جهتكم ${countAr(max, forms.field)} مع ما سُمّي هنا، وهذا الحد. يُربط عمود بحقل موجود فيها باسمه، ولا يُضاف حقل جديد.`,
  nameWhyLoadFailed: "تعذر تحميل تفاصيل الضيف، فلا تسمية لحقل جديد الآن.",
  nameTitle: "حقل جديد من هذا العمود",
  nameLabel: "اسم الحقل",
  nameHint:
    "يُضاف إلى تفاصيل الضيف في جهتكم نصا عاديا، ويظهر في قائمة هذه الفعالية بعد الاستيراد. تغير نوعه أو تخفيه من الإعدادات. لا يُحفظ شيء قبل الاستيراد.",
  nameHintFull:
    "تفاصيل الضيف في جهتكم في حدها: اكتب اسم حقل موجود فيها، فيُربط به العمود ويظهر في هذه الفعالية بعد الاستيراد. لا يُحفظ شيء قبل الاستيراد.",
  nameUse: "ربط العمود بهذا الحقل",
  nameEmpty: "اكتب اسما للحقل.",
  nameTooLong: (max: number) => `الاسم أطول من ${countAr(max, forms.character)}. اختصره.`,
  nameFixed: (label: string, field: string) => `«${label}» اسم حقل ثابت (${field}). اختره من القائمة أو اكتب اسما آخر.`,
  nameTakenBy: (label: string, col: string) => `«${label}» مربوط بالعمود «${col}» في هذا الملف. اكتب اسما آخر.`,
  nameNeedsRoom: (label: string, max: number) =>
    `لا حقل باسم «${label}» في تفاصيل الضيف، وهي في حدها (${countAr(max, forms.field)})، فلا يُضاف حقل جديد. اكتب اسم حقل موجود، أو اربط العمود بغيره.`,
  nameExisting: (label: string, kind: string | null) =>
    kind
      ? `«${label}» موجود في تفاصيل الضيف (${kind})، فرُبط العمود به. ما لا يناسبه من القيم يظهر في المعاينة ولا يُستورد.`
      : `«${label}» موجود في تفاصيل الضيف، فرُبط العمود به.`,
  namedPending: (labels: string[]) => `تفاصيل تُضاف إلى هذه الفعالية عند الاستيراد: ${labels.map((l) => `«${l}»`).join("، ")}`,
  detailMisfit: (kind: string) => `لا يناسب حقلا من نوع ${kind}، فلا يُستورد.`,
  takenBy: (col: string) => `(العمود «${col}»)`,
  namedAdded: (labels: string[]) => `صار من تفاصيل الضيف في هذه الفعالية: ${labels.map((l) => `«${l}»`).join("، ")}`,
  namedOff: "وأُخفي عن هذه الفعالية ما أضافه الاستيراد من تفاصيل الضيف.",
  skippedDuplicate: (n: number) => `تخطينا ${countAr(n, forms.rowObject)} لوجود الضيوف في القائمة.`,
  skippedDetail: (n: number, label: string) => `تخطينا ${countAr(n, forms.rowObject)} لأن قيمة «${label}» لا تناسب نوعه.`,
  skippedRequired: (n: number, label: string) => `تخطينا ${countAr(n, forms.rowObject)} لأن «${label}» إلزامي بلا قيمة.`,
  skippedOther: (n: number) => `صفوف تخطيناها لعدم صلاحيتها: ${countAr(n, forms.row)}.`,
  skippedLongName: (n: number) => `صفوف تخطيناها لأن الأسماء أطول من الحد: ${countAr(n, forms.row)}.`,
  readError: (failed: string, kept: string | null) =>
    kept
      ? `تعذرت قراءة الملف «${iso(failed)}»، وما زال الاستيراد من «${iso(kept)}» كما كان.`
      : `تعذرت قراءة الملف «${iso(failed)}». اختر ملف Excel أو CSV.`,
  commitClash: (label: string, cols: string[]) =>
    cols.length < 2
      ? `عمودان في هذا الملف يقعان الآن في حقل واحد هو «${label}». اربط أحدهما بحقل آخر أو تجاهله، ثم استورد.`
      : cols.length === 2
        ? `العمودان ${quotedAr(cols)} يقعان الآن في حقل واحد هو «${label}». اربط أحدهما بحقل آخر أو تجاهله، ثم استورد.`
        : `الأعمدة ${quotedAr(cols)} تقع الآن في حقل واحد هو «${label}». اترك واحدا منها فيه واربط الباقي بحقول أخرى أو تجاهلها، ثم استورد.`,
  commitRefused: {
    event_closed: "الفعالية مغلقة، فلا يُستورد إليها شيء.",
    import_conflict: "تغيرت تفاصيل الضيف أثناء الاستيراد. اضغط الاستيراد مرة أخرى.",
    import_payload_changed: "رقم الاستيراد مرتبط بمحاولة أخرى. راجع هذه المعاينة ثم اضغط استيراد مجددا.",
    too_many_details: "تفاصيل الضيف في جهتكم بلغت حدها، فلا يُضاف حقل جديد. اربط العمود بحقل موجود أو تجاهله.",
    detail_unknown: "حقل اخترته لعمود لم يعد في تفاصيل الضيف. اختر للعمود حقلا آخر.",
    named_details_invalid: "تعذر استخدام الحقول الجديدة التي سُمّيت هنا. راجع الأعمدة وحاول مرة أخرى.",
  } as Record<string, string>,
};
