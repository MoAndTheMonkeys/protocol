import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as D from "../packages/domain/src/index.ts";
import { hindi, inventedName } from "./lib/demo.mjs";

const requireWeb = createRequire(new URL("../apps/web/package.json", import.meta.url));
const requireApi = createRequire(new URL("../apps/api/package.json", import.meta.url));
const XLSX = requireWeb("xlsx");

const [cmd, outDir, arg3, arg4] = process.argv.slice(2);
if (!cmd || !outDir) {
  console.error("usage: smart-import-proof.mjs build|run|report <abs out dir> ...");
  process.exit(2);
}

const SECTION = "القسم";
const SPEND_CAP_MICROS = 4_000_000;
const CLAUDE_API = "https://api.anthropic.com";
const NO_SERVER_FALLBACK = new Set(["claude-haiku-5-5"]);

function writeXlsx(path, aoa, merges = []) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  if (merges.length) ws["!merges"] = merges;
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, "الضيوف");
  XLSX.writeFile(wb, path);
}

const P = (h, n, p = "", e = "", c = "", seats = null, notes = "", s = "") => ({ h, n, p, e, c, s, seats, notes });

function groupedSheet() {
  const ctx = { categories: ["كبار الشخصيات", "الوفود", "الضيوف"], sessions: ["الاستقبال", "الحفل"], details: [] };
  const rows = [];
  const add = (cells, people) => rows.push({ cells, people });
  const section = (t) => rows.push({ section: t });
  section("كبار الشخصيات");
  add(
    ["١", "معالي الدكتور فهد بن سالم الافتراضي - نائب رئيس الهيئة", "هيئة النموذج للتطوير (تجريبية)", hindi("0521230001"), "", "٢"],
    [P("معالي الدكتور", "فهد بن سالم الافتراضي", "نائب رئيس الهيئة", "هيئة النموذج للتطوير (تجريبية)", "كبار الشخصيات", 2)],
  );
  add(
    ["٢", "معالي الأستاذ خالد بن ناصر النموذجي، رئيس مجلس الإدارة", "مجموعة النموذج (تجريبية)", hindi("0525230002") + " مكتب", "", "١"],
    [P("معالي الأستاذ", "خالد بن ناصر النموذجي", "رئيس مجلس الإدارة", "مجموعة النموذج (تجريبية)", "كبار الشخصيات", 1, "مكتب")],
  );
  add(
    ["٣", "معالي سعود بن حمد المثالي / رئيس الجهة", "جهة تجريبية", "0521230003", "يصل متأخرا", "٣"],
    [P("معالي", "سعود بن حمد المثالي", "رئيس الجهة", "جهة تجريبية", "كبار الشخصيات", 3, "يصل متأخرا")],
  );
  add(
    ["٤", "صاحب السمو الأمير مثال بن نموذج الاختباري - رئيس اللجنة الفخرية", "", hindi("0521230004"), "", "٤"],
    [P("صاحب السمو الأمير", "مثال بن نموذج الاختباري", "رئيس اللجنة الفخرية", "", "كبار الشخصيات", 4)],
  );
  add(
    [
      "٥",
      "سعادة الأستاذ ناصر بن علي التوضيحي وسعادة الأستاذ سلطان بن فهد التخيلي",
      "هيئة المثال (تجريبية)",
      "0521230005 / 0521230006",
      "",
      "٢",
    ],
    [
      P("سعادة الأستاذ", "ناصر بن علي التوضيحي", "", "هيئة المثال (تجريبية)", "كبار الشخصيات", null),
      P("سعادة الأستاذ", "سلطان بن فهد التخيلي", "", "هيئة المثال (تجريبية)", "كبار الشخصيات", null),
    ],
  );
  add(
    ["٦", "معالي المهندس بدر بن صالح الرقمي - وكيل الجهة للشؤون الفنية", "جهة تجريبية", hindi("0521230007"), "", ""],
    [P("معالي المهندس", "بدر بن صالح الرقمي", "وكيل الجهة للشؤون الفنية", "جهة تجريبية", "كبار الشخصيات", null)],
  );
  add(
    ["٧", "سعادة اللواء ماجد بن سليمان التمثيلي، قائد القطاع التجريبي", "", "0521230008 (السكرتير)", "", "١"],
    [P("سعادة اللواء", "ماجد بن سليمان التمثيلي", "قائد القطاع التجريبي", "", "كبار الشخصيات", 1, "السكرتير")],
  );
  add(
    ["٨", "معالي الدكتورة هند بنت فهد القصصي - عضو مجلس الأمناء", "جامعة تجريبية", hindi("0521230009"), "", "٢"],
    [P("معالي الدكتورة", "هند بنت فهد القصصي", "عضو مجلس الأمناء", "جامعة تجريبية", "كبار الشخصيات", 2)],
  );
  rows.push({ blank: true });
  section("الوفود");
  add(
    ["٩", "الأستاذ عبدالله بن محمد الروائي - ممثل الجهة", "شركة المثال للفعاليات", hindi("0521230010"), "يحضر مع مرافق", "٣"],
    [P("الأستاذ", "عبدالله بن محمد الروائي", "ممثل الجهة", "شركة المثال للفعاليات", "الوفود", 3, "يحضر مع مرافق")],
  );
  add(
    ["١٠", "م. يوسف بن خالد المسرحي / مدير العلاقات العامة", "مؤسسة المثال الثقافية", "0521230011", "", "٢"],
    [P("المهندس", "يوسف بن خالد المسرحي", "مدير العلاقات العامة", "مؤسسة المثال الثقافية", "الوفود", 2)],
  );
  add(
    ["١١", "د. ريم بنت سعد التدريبي - مديرة البرامج", "مجموعة النموذج القابضة", hindi("0521230012") + " واتساب فقط", "", "١"],
    [P("الدكتورة", "ريم بنت سعد التدريبي", "مديرة البرامج", "مجموعة النموذج القابضة", "الوفود", 1, "واتساب فقط")],
  );
  add(
    ["١٢", "وفد شركة النموذج للتقنية", "شركة النموذج للتقنية", "0521230013", "خمسة أشخاص، الأسماء لاحقا", "٥"],
    [P("", "وفد شركة النموذج للتقنية", "", "شركة النموذج للتقنية", "الوفود", 5, "خمسة أشخاص، الأسماء لاحقا")],
  );
  add(
    ["١٣", "الأستاذ هشام بن إبراهيم التعليمي، المدير التنفيذي", "غرفة تجارية تجريبية", "", "", "٢"],
    [P("الأستاذ", "هشام بن إبراهيم التعليمي", "المدير التنفيذي", "غرفة تجارية تجريبية", "الوفود", 2)],
  );
  add(
    ["١٤", "أ. منيرة بنت علي الكرتوني", "بنك تجريبي", hindi("0521230014"), "", ""],
    [P("الأستاذة", "منيرة بنت علي الكرتوني", "", "بنك تجريبي", "الوفود", null)],
  );
  add(
    ["١٥", "المهندس زياد بن حسن الشكلي - مدير المشاريع والمهندس رائد بن يوسف البرمجي", "شركة المثال للفعاليات", "0521230015", "", "٢"],
    [
      P("المهندس", "زياد بن حسن الشكلي", "مدير المشاريع", "شركة المثال للفعاليات", "الوفود", null),
      P("المهندس", "رائد بن يوسف البرمجي", "", "شركة المثال للفعاليات", "الوفود", null),
    ],
  );
  rows.push({ blank: true });
  section("الضيوف");
  add(["١٦", "الشيخ سعد بن راشد السينمائي", "", hindi("0521230016"), "", "١"], [P("الشيخ", "سعد بن راشد السينمائي", "", "", "الضيوف", 1)]);
  add(
    ["١٧", "د. سارة بنت خالد الأسطوري", "مستشفى تجريبي", "0521230017", "", ""],
    [P("الدكتورة", "سارة بنت خالد الأسطوري", "", "مستشفى تجريبي", "الضيوف", null)],
  );
  add(
    ["١٨", "الأستاذ وليد بن صالح الحكائي - كاتب", "صحيفة تجريبية", hindi("0521230018"), "", "٢"],
    [P("الأستاذ", "وليد بن صالح الحكائي", "كاتب", "صحيفة تجريبية", "الضيوف", 2)],
  );
  add(["١٩", "عادل بن حمد الوهمي", "", "0521230019 - المنزل", "", "١"], [P("", "عادل بن حمد الوهمي", "", "", "الضيوف", 1, "المنزل")]);
  add(
    ["٢٠", "العقيد منصور بن سليمان المفترض", "", hindi("0521230020"), "", "١"],
    [P("العقيد", "منصور بن سليمان المفترض", "", "", "الضيوف", 1)],
  );
  add(
    ["٢١", "أ. لمى بنت ناصر التقريبي وأ. دانة بنت ناصر التقريبي", "", "0521230021", "", "٢"],
    [P("الأستاذة", "لمى بنت ناصر التقريبي", "", "", "الضيوف", null), P("الأستاذة", "دانة بنت ناصر التقريبي", "", "", "الضيوف", null)],
  );
  add(
    ["٢٢", "الأستاذ حسام بن فهد الافتراضي، رجل أعمال", "", hindi("0521230022"), "", "١"],
    [P("الأستاذ", "حسام بن فهد الافتراضي", "رجل أعمال", "", "الضيوف", 1)],
  );
  add(
    ["٢٣", "فضيلة الشيخ صالح بن عبدالله النموذجي - إمام وخطيب", "", "0521230023", "", "١"],
    [P("فضيلة الشيخ", "صالح بن عبدالله النموذجي", "إمام وخطيب", "", "الضيوف", 1)],
  );
  add(
    ["٢٤", "مها بنت سعد المثالي", "", "", "رقمها عند المنظم", "١"],
    [P("", "مها بنت سعد المثالي", "", "", "الضيوف", 1, "رقمها عند المنظم")],
  );

  const aoa = [
    ["قائمة المدعوين لحفل الافتتاح (نسخة تجريبية)", "", "", "", "", ""],
    [],
    ["م", "بيانات المدعو", "", "التواصل", "", "الحضور"],
    ["م", "الاسم والمنصب", "الجهة", "الجوال", "ملاحظات", "العدد"],
  ];
  const merges = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 5 } },
    { s: { r: 2, c: 1 }, e: { r: 2, c: 2 } },
    { s: { r: 2, c: 3 }, e: { r: 2, c: 4 } },
  ];
  const truthRows = [];
  for (const r of rows) {
    if (r.blank) {
      aoa.push([]);
      continue;
    }
    if (r.section) {
      merges.push({ s: { r: aoa.length, c: 0 }, e: { r: aoa.length, c: 5 } });
      aoa.push([r.section, "", "", "", "", ""]);
      continue;
    }
    aoa.push(r.cells);
    truthRows.push({ row: aoa.length, kind: "guest", people: r.people });
  }
  return {
    file: "grouped-sheet.xlsx",
    aoa,
    merges,
    ctx,
    mapping: { headerRow: 4, sectionRows: true, columns: { 0: "ignore", 1: "name", 2: "entity", 3: "phone", 4: "notes", 5: "seats" } },
    rows: truthRows,
  };
}

function englishSheet() {
  const ctx = { categories: ["كبار الشخصيات", "الإعلام", "الشركاء", "الضيوف"], sessions: ["Gala Dinner", "Award Ceremony"], details: [] };
  const C = { VIP: "كبار الشخصيات", Media: "الإعلام", Partner: "الشركاء", Guest: "الضيوف" };
  const rows = [
    [
      [
        "1",
        "Dr.",
        "Hannah Testbrook",
        "Chief Medical Officer",
        "Sample Health Group (demo)",
        "+966 52 123 0101",
        "hannah@demo.example",
        "VIP",
        "2",
        "",
      ],
      [P("Dr.", "Hannah Testbrook", "Chief Medical Officer", "Sample Health Group (demo)", C.VIP, 2)],
    ],
    [
      ["2", "", "Mr. Daniel Testford", "Managing Director", "Sample Partners (demo)", "0521230102", "", "Partner", "1", ""],
      [P("Mr.", "Daniel Testford", "Managing Director", "Sample Partners (demo)", C.Partner, 1)],
    ],
    [
      ["3", "Ms.", "Laura Samplewell", "Editor", "The Demo Gazette", "+966521230103 (assistant)", "", "Media", "one", ""],
      [P("Ms.", "Laura Samplewell", "Editor", "The Demo Gazette", C.Media, 1, "assistant")],
    ],
    [
      ["4", "", "Mr. Omar Testhill & Mrs. Lina Testhill", "", "", "0521230104", "", "Guest", "two", ""],
      [P("Mr.", "Omar Testhill", "", "", C.Guest, null), P("Mrs.", "Lina Testhill", "", "", C.Guest, null)],
    ],
    [
      ["5", "H.E.", "Ambassador Victor Testwood", "Ambassador", "Embassy of Demoland", "", "", "VIP", "3", "Arrives at 8"],
      [P("H.E.", "Victor Testwood", "Ambassador", "Embassy of Demoland", C.VIP, 3, "Arrives at 8")],
    ],
    [
      ["6", "Eng.", "Sami Altajrib", "Project Lead", "Sample Events (demo)", "0521230106", "", "Partner", "2", ""],
      [P("Eng.", "Sami Altajrib", "Project Lead", "Sample Events (demo)", C.Partner, 2)],
    ],
    [
      ["7", "", "Prof. Ingrid Testdale", "Dean of Arts", "Demo University", "0521230107", "", "VIP", "1", "Gala Dinner only"],
      [P("Prof.", "Ingrid Testdale", "Dean of Arts", "Demo University", C.VIP, 1, "Gala Dinner only", "Gala Dinner")],
    ],
    [
      ["8", "Mr.", "Tom Teststone", "Photographer", "Demo Press Agency", "05 2123 0108", "", "media", "1", ""],
      [P("Mr.", "Tom Teststone", "Photographer", "Demo Press Agency", C.Media, 1)],
    ],
    [
      ["9", "", "الأستاذ سامي بن علي الكرتوني", "مدير التسويق", "شركة النموذج للتقنية", hindi("0521230109"), "", "Partner", "2", ""],
      [P("الأستاذ", "سامي بن علي الكرتوني", "مدير التسويق", "شركة النموذج للتقنية", C.Partner, 2)],
    ],
    [
      ["10", "Mrs.", "Claire Samplebank", "", "", "0521230110", "", "Guest", "1", "Vegetarian"],
      [P("Mrs.", "Claire Samplebank", "", "", C.Guest, 1, "Vegetarian")],
    ],
    [
      ["11", "", "Dr. Rashid Altajribi, Head of Research", "", "Demo Research Centre", "0521230111", "", "VIP", "1", ""],
      [P("Dr.", "Rashid Altajribi", "Head of Research", "Demo Research Centre", C.VIP, 1)],
    ],
    [
      ["12", "Ms.", "Priya Samplebrook", "Correspondent", "Demo News 24", "0521230112", "", "Press", "1", ""],
      [P("Ms.", "Priya Samplebrook", "Correspondent", "Demo News 24", C.Media, 1)],
    ],
    [
      ["13", "Mr.", "Lukas Samplefield", "CFO", "Sample Partners (demo)", "0521230113", "", "Partner", "", ""],
      [P("Mr.", "Lukas Samplefield", "CFO", "Sample Partners (demo)", C.Partner, null)],
    ],
    [
      ["14", "", "Ahmed Alnamudhaj and Yousef Alnamudhaj", "", "", "0521230114", "", "Guest", "2", "brothers"],
      [P("", "Ahmed Alnamudhaj", "", "", C.Guest, null, "brothers"), P("", "Yousef Alnamudhaj", "", "", C.Guest, null, "brothers")],
    ],
    [
      ["15", "Dr.", "Mei Sampleside", "Curator", "Demo Museum", "0521230115", "", "Guest", "1", "Award Ceremony"],
      [P("Dr.", "Mei Sampleside", "Curator", "Demo Museum", C.Guest, 1, "Award Ceremony", "Award Ceremony")],
    ],
    [
      ["16", "", "Sheikh Faisal Altajrib", "Chairman", "Sample Holding (demo)", "0521230116", "", "VIP", "4", ""],
      [P("Sheikh", "Faisal Altajrib", "Chairman", "Sample Holding (demo)", C.VIP, 4)],
    ],
    [
      ["17", "Mr.", "Ben Samplegrove", "Reporter", "Demo Radio", "0521230117", "", "Media", "1", ""],
      [P("Mr.", "Ben Samplegrove", "Reporter", "Demo Radio", C.Media, 1)],
    ],
    [
      ["18", "Ms.", "Sofia Testcrest", "Head of Partnerships", "Sample Health Group (demo)", "0521230118", "", "Sponsor", "2", ""],
      [P("Ms.", "Sofia Testcrest", "Head of Partnerships", "Sample Health Group (demo)", C.Partner, 2)],
    ],
  ];
  const aoa = [["S/N", "Title", "Full Name", "Designation", "Organisation", "Mobile", "Email", "Guest Type", "Pax", "Remarks"]];
  const truthRows = [];
  for (const [cells, people] of rows) {
    aoa.push(cells);
    truthRows.push({ row: aoa.length, kind: "guest", people });
  }
  return {
    file: "english.xlsx",
    aoa,
    merges: [],
    ctx,
    mapping: {
      headerRow: 1,
      sectionRows: false,
      columns: {
        0: "ignore",
        1: "honorific",
        2: "name",
        3: "position",
        4: "entity",
        5: "phone",
        6: "email",
        7: "type",
        8: "seats",
        9: "notes",
      },
    },
    rows: truthRows,
  };
}

function detailsSheet() {
  const details = [
    {
      id: "det_zone",
      labelAr: "منطقة الجلوس",
      labelEn: "Seating zone",
      kind: "choice",
      choices: ["المنصة", "الصف الأول", "القاعة الرئيسية", "الشرفة"],
    },
    { id: "det_media", labelAr: "الوسيلة الإعلامية", labelEn: "Media outlet", kind: "text", choices: [] },
    { id: "det_comp", labelAr: "أسماء المرافقين", labelEn: "Companions' names", kind: "text", choices: [] },
    { id: "det_park", labelAr: "موقف خاص", labelEn: "Reserved parking", kind: "yesno", choices: [] },
  ];
  const ctx = { categories: ["الممثلون", "الإعلام", "الرعاة", "كبار الشخصيات"], sessions: ["العرض الأول", "العرض الثاني"], details };
  const C = { a: "الممثلون", m: "الإعلام", s: "الرعاة", v: "كبار الشخصيات" };
  const rows = [
    [
      ["1", "الأستاذ فيصل بن سعد الافتراضي", "ممثل", "", "الصف الأول", "", "لا", "الأول", "0521230201"],
      [P("الأستاذ", "فيصل بن سعد الافتراضي", "", "", C.a, null, "", "العرض الأول")],
    ],
    [
      ["2", "ريم بنت خالد النموذجي", "ممثلة", "", "الصف الأول", "والدتها", "لا", "الأول", "0521230202"],
      [P("", "ريم بنت خالد النموذجي", "", "", C.a, null, "", "العرض الأول")],
    ],
    [
      ["3", "أ. نايف بن حمد المثالي", "صحفي", "صحيفة تجريبية", "الشرفة", "", "لا", "الثاني", hindi("0521230203")],
      [P("الأستاذ", "نايف بن حمد المثالي", "", "", C.m, null, "", "العرض الثاني")],
    ],
    [
      ["4", "سعادة الأستاذ طلال بن ناصر الاختباري", "راعي", "", "المنصة", "سائقه الخاص", "نعم", "الأول", "0521230204"],
      [P("سعادة الأستاذ", "طلال بن ناصر الاختباري", "", "", C.s, null, "", "العرض الأول")],
    ],
    [
      ["5", "معالي الدكتور عبدالرحمن بن صالح التوضيحي", "VIP", "", "المنصة", "مدير مكتبه", "نعم", "الأول", "0521230205"],
      [P("معالي الدكتور", "عبدالرحمن بن صالح التوضيحي", "", "", C.v, null, "", "العرض الأول")],
    ],
    [
      ["6", "شهد بنت علي التخيلي", "مصورة", "قناة تجريبية", "الشرفة", "", "لا", "الثاني", "0521230206"],
      [P("", "شهد بنت علي التخيلي", "", "", C.m, null, "", "العرض الثاني")],
    ],
    [
      ["7", "المهندس مشعل بن فهد الرقمي", "راعي", "", "القاعة الرئيسية", "", "نعم", "الثاني", "0521230207"],
      [P("المهندس", "مشعل بن فهد الرقمي", "", "", C.s, null, "", "العرض الثاني")],
    ],
    [
      ["8", "عمر بن يوسف التمثيلي", "ممثل", "", "الصف الأول", "", "لا", "الأول", "0521230208"],
      [P("", "عمر بن يوسف التمثيلي", "", "", C.a, null, "", "العرض الأول")],
    ],
    [
      ["9", "د. لطيفة بنت سليمان القصصي", "ضيف شرف", "", "المنصة", "", "نعم", "الأول", "0521230209"],
      [P("الدكتورة", "لطيفة بنت سليمان القصصي", "", "", C.v, null, "", "العرض الأول")],
    ],
    [
      ["10", "أنس بن محمد الروائي", "إعلامي", "إذاعة تجريبية", "الشرفة", "", "لا", "الأول", "0521230210"],
      [P("", "أنس بن محمد الروائي", "", "", C.m, null, "", "العرض الأول")],
    ],
    [
      ["11", "الأستاذة جواهر بنت حسن المسرحي", "ممثلة", "", "الصف الأول", "ابنتها", "لا", "الثاني", "0521230211"],
      [P("الأستاذة", "جواهر بنت حسن المسرحي", "", "", C.a, null, "", "العرض الثاني")],
    ],
    [
      ["12", "سلطان بن عبدالله التدريبي", "الراعي الرسمي", "", "المنصة", "", "نعم", "الأول", "0521230212"],
      [P("", "سلطان بن عبدالله التدريبي", "", "", C.s, null, "", "العرض الأول")],
    ],
    [
      ["13", "صاحب السمو الأمير نموذج بن مثال التعليمي", "VIP", "", "المنصة", "مرافقان", "نعم", "الأول", "0521230213"],
      [P("صاحب السمو الأمير", "نموذج بن مثال التعليمي", "", "", C.v, null, "", "العرض الأول")],
    ],
    [
      ["14", "هيفاء بنت فهد الكرتوني", "مذيعة", "قناة تجريبية", "الشرفة", "", "لا", "الثاني", "0521230214"],
      [P("", "هيفاء بنت فهد الكرتوني", "", "", C.m, null, "", "العرض الثاني")],
    ],
    [
      ["15", "راكان بن صالح الشكلي", "ممثل", "", "القاعة الرئيسية", "", "لا", "الثاني", "0521230215"],
      [P("", "راكان بن صالح الشكلي", "", "", C.a, null, "", "العرض الثاني")],
    ],
  ];
  const aoa = [["#", "الضيف", "الدور", "القناة / الصحيفة", "المنطقة", "المرافقون", "موقف", "العرض", "جوال"]];
  const truthRows = [];
  for (const [cells, people] of rows) {
    aoa.push(cells);
    truthRows.push({
      row: aoa.length,
      kind: "guest",
      people,
      details: { det_media: cells[3], det_zone: cells[4], det_comp: cells[5], det_park: cells[6] === "نعم" },
    });
  }
  return {
    file: "custom-details.xlsx",
    aoa,
    merges: [],
    ctx,
    mapping: {
      headerRow: 1,
      sectionRows: false,
      columns: {
        0: "ignore",
        1: "name",
        2: "type",
        3: "detail:det_media",
        4: "detail:det_zone",
        5: "detail:det_comp",
        6: "detail:det_park",
        7: "session",
        8: "phone",
      },
    },
    rows: truthRows,
  };
}

function heldOutSheet() {
  const r = D.sampleRng(2027);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const ctx = { categories: ["كبار الشخصيات", "الوفود", "الإعلام", "الضيوف"], sessions: ["الحفل", "العشاء"], details: [] };
  const TITLES = [
    ["معالي", "معالي", "معالي"],
    ["سعادة", "سعادة", "سعادة"],
    ["د.", "الدكتور", "الدكتورة"],
    ["م.", "المهندس", "المهندسة"],
    ["أ.", "الأستاذ", "الأستاذة"],
    ["اللواء", "اللواء", null],
    ["معالي الدكتور", "معالي الدكتور", "معالي الدكتورة"],
    ["", "", ""],
    ["", "", ""],
  ];
  const POSITIONS = ["", "", "مدير عام", "رئيس مجلس الإدارة", "وكيل الجهة", "مستشار", "مدير العلاقات العامة", "عضو اللجنة"];
  const NOTES = ["مكتب", "السكرتير", "واتساب فقط"];
  const SEPS = [" - ", "، ", " / "];
  const person = () => {
    const woman = r() < 0.3;
    let t = pick(TITLES);
    while (woman && t[2] === null) t = pick(TITLES);
    const name = inventedName(pick, woman);
    return { typed: t[0], h: woman ? t[2] : t[1], name };
  };
  const aoa = [
    ["كشف دعوات الحفل السنوي (نسخة تجريبية)", "", "", "", "", ""],
    [],
    ["م", "الاسم الكامل والمنصب", "الجهة", "رقم التواصل", "العدد", "ملاحظات"],
  ];
  const merges = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 5 } }];
  const truthRows = [];
  let n = 0;
  for (const cat of ctx.categories) {
    aoa.push([]);
    merges.push({ s: { r: aoa.length, c: 0 }, e: { r: aoa.length, c: 5 } });
    aoa.push([cat, "", "", "", "", ""]);
    for (let i = 0; i < 30; i++) {
      n++;
      const pair = r() < 0.08;
      const a = person();
      const b = pair ? person() : null;
      const pos = pair ? "" : pick(POSITIONS);
      const sep = pick(SEPS);
      const typed = (p) => (p.typed ? p.typed + " " : "") + p.name;
      const nameCell = b ? `${typed(a)} و${typed(b)}` : typed(a) + (pos ? sep + pos : "");
      const ent = r() < 0.5 ? pick(D.SAMPLE_NAMES.ENTITIES) : "";
      const phone = `052099${String(n).padStart(4, "0")}`;
      const note = r() < 0.15 ? pick(NOTES) : "";
      const phoneCell = (r() < 0.4 ? hindi(phone) : phone) + (note ? ` (${note})` : "");
      const seats = 1 + Math.floor(r() * 4);
      const seatsCell = r() < 0.5 ? hindi(seats) : String(seats);
      const remark = r() < 0.1 ? "يصل متأخرا" : "";
      aoa.push([hindi(n), nameCell, ent, phoneCell, seatsCell, remark]);
      const notes = [note, remark].filter(Boolean).join(" ");
      const people = b
        ? [P(a.h, a.name, "", ent, cat, null, notes), P(b.h, b.name, "", ent, cat, null, notes)]
        : [P(a.h, a.name, pos, ent, cat, seats, notes)];
      truthRows.push({ row: aoa.length, kind: "guest", people, notesLoose: true });
    }
  }
  return {
    file: "held-out.xlsx",
    aoa,
    merges,
    ctx,
    mapping: { headerRow: 3, sectionRows: true, columns: { 0: "ignore", 1: "name", 2: "entity", 3: "phone", 4: "seats", 5: "notes" } },
    rows: truthRows,
  };
}

function demoSheet(src) {
  const wb = XLSX.read(readFileSync(src));
  const ws = wb.Sheets[wb.SheetNames[0]];
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "", blankrows: true });
  const ctx = { categories: D.SAMPLE_TYPES.map((t) => t.name), sessions: D.SAMPLE_SESSIONS, details: [] };
  const truthRows = [];
  for (let i = 3; i < aoa.length; i++) {
    const c = aoa[i];
    if (!c.some((x) => String(x).trim())) continue;
    const nameCell = String(c[1]).trim();
    if (!/\p{L}.*\p{L}/u.test(nameCell)) {
      truthRows.push({ row: i + 1, kind: "no_name", people: [] });
      continue;
    }
    const sp = D.splitHonorific(nameCell);
    const n = D.parseCount(c[6]);
    const cat = ctx.categories.includes(String(c[5]).trim()) ? String(c[5]).trim() : "";
    truthRows.push({
      row: i + 1,
      kind: "guest",
      noSeatsCheck: n !== null && n > 500,
      noCategoryCheck: !cat,
      people: [P(sp.honorific, sp.name, String(c[2]).trim(), String(c[3]).trim(), cat, n && n <= 500 ? n : null, String(c[8]).trim())],
    });
  }
  return {
    file: "demo-messy.xlsx",
    aoa: null,
    ctx,
    mapping: {
      headerRow: 3,
      sectionRows: false,
      columns: { 0: "ignore", 1: "name", 2: "position", 3: "entity", 4: "phone", 5: "type", 6: "seats", 7: "status", 8: "notes" },
    },
    rows: truthRows,
  };
}

function build() {
  mkdirSync(outDir, { recursive: true });
  const demoSrc = arg3;
  const sheets = [];
  if (demoSrc && existsSync(demoSrc)) {
    copyFileSync(demoSrc, join(outDir, "demo-messy.xlsx"));
    sheets.push(demoSheet(demoSrc));
  } else console.warn("no demo sheet given (seed-demo.mjs sheet makes one), skipped:", demoSrc ?? "none");
  for (const s of [groupedSheet(), englishSheet(), detailsSheet(), heldOutSheet()]) {
    writeXlsx(join(outDir, s.file), s.aoa, s.merges);
    sheets.push(s);
  }
  const truth = sheets.map(({ aoa, merges, ...rest }) => rest);
  writeFileSync(join(outDir, "truth.json"), JSON.stringify(truth, null, 1));
  for (const s of truth)
    console.log(
      s.file,
      "guest rows:",
      s.rows.filter((r) => r.kind === "guest").length,
      "people:",
      s.rows.reduce((n, r) => n + r.people.length, 0),
    );
}

function parseJsonOrNull(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function readGrid(path) {
  const wb = XLSX.read(readFileSync(path));
  const ws = wb.Sheets[wb.SheetNames[0]];
  const ref = XLSX.utils.decode_range(ws["!ref"]);
  const range = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: ref.e });
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "", blankrows: true, range });
}

async function callModel(client, model, effort, system, user, schema, maxTokens) {
  const params = {
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user", content: user }],
    output_config: { effort, format: { type: "json_schema", schema } },
  };
  const t0 = Date.now();
  const res = NO_SERVER_FALLBACK.has(model)
    ? await client.messages.create(params)
    : await client.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
  const ms = Date.now() - t0;
  const text = res.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  const json = parseJsonOrNull(text);
  return { ms, stop: res.stop_reason, servedBy: res.model, inTok: res.usage.input_tokens, outTok: res.usage.output_tokens, json };
}

async function run() {
  const runs = String(arg3)
    .split(",")
    .map((x) => {
      const [model, effort] = x.split(":");
      return { model, effort: effort ?? arg4 ?? "low" };
    });
  for (const r of runs) if (!D.isSmartModel(r.model)) throw new Error("model must be one of " + D.SMART_MODELS.join(", "));
  await Promise.all(runs.map((r) => runOne(r.model, r.effort)));
}

async function runOne(model, effort) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  const Anthropic = requireApi("@anthropic-ai/sdk").default;
  const client = new Anthropic({
    apiKey: process.env.ANTHROPIC_API_KEY,
    authToken: null,
    baseURL: CLAUDE_API,
    maxRetries: 1,
    timeout: 300_000,
  });
  const truth = JSON.parse(readFileSync(join(outDir, "truth.json"), "utf8"));
  const results = [];
  let spentMicros = 0;
  for (const t of truth) {
    if (spentMicros > SPEND_CAP_MICROS) {
      console.warn("over $4: stopping");
      break;
    }
    const grid = readGrid(join(outDir, t.file));
    const ctx = t.ctx;
    const calls = [];
    const sample = D.mapSample(grid);
    const m = await callModel(client, model, effort, D.MAP_SYSTEM, D.mapUserContent(sample, ctx), D.mapSchema(ctx), 8000);
    calls.push({
      kind: "map",
      ms: m.ms,
      stop: m.stop,
      servedBy: m.servedBy,
      inTok: m.inTok,
      outTok: m.outTok,
      costMicros: D.smartCostMicros(model, m.inTok, m.outTok),
    });
    const layout = m.stop === "end_turn" ? D.checkMapAnswer(m.json, sample, ctx) : null;
    console.log(t.file, "map", m.ms, "ms", m.stop, layout ? "ok" : "REFUSED BY CHECKS", JSON.stringify(m.json));
    const result = { file: t.file, model, effort, mapAnswer: m.json, layout, sampleRows: sample.rows.length, tidy: [], calls };
    if (layout) {
      const laid = D.applyLayout(grid, layout, { columnName: (i) => `عمود ${i}`, sectionHeader: SECTION });
      const alsoHeaders = Object.keys(layout.alsoHolds)
        .map((c) => laid.headers[Number(c)])
        .filter(Boolean);
      for (let i = 0; i < laid.rows.length; i += D.TIDY_BATCH) {
        const batch = laid.rows.slice(i, i + D.TIDY_BATCH);
        const sent = D.tidyInput(batch, laid.mapping, alsoHeaders);
        const leaked = sent.some((r) => Object.values(r.cells).some(D.leaksContact));
        const tc = await callModel(
          client,
          model,
          effort,
          D.TIDY_SYSTEM,
          D.tidyUserContent(sent, ctx, D.tidyColumns(sent, laid.mapping)),
          D.tidySchema(ctx),
          16000,
        );
        calls.push({
          kind: "tidy",
          rows: batch.length,
          ms: tc.ms,
          stop: tc.stop,
          servedBy: tc.servedBy,
          inTok: tc.inTok,
          outTok: tc.outTok,
          costMicros: D.smartCostMicros(model, tc.inTok, tc.outTok),
          leaked,
        });
        const checked =
          tc.stop === "end_turn"
            ? D.checkTidyAnswer(tc.json, sent, ctx)
            : sent.map((s) => ({ id: s.id, people: [], unclear: true, reason: "other", noAnswer: true, guards: ["call_" + tc.stop] }));
        result.tidy.push(...checked.map((c) => ({ ...c, sent: sent.find((s) => s.id === c.id) })));
        console.log(t.file, "tidy", batch.length, "rows", tc.ms, "ms", tc.stop, "in", tc.inTok, "out", tc.outTok);
      }
      result.laidRows = laid.rows.map((r) => ({ row: r.row, section: r.section, cells: r.cells }));
      result.mapping = laid.mapping;
    }
    spentMicros += calls.reduce((n, c) => n + c.costMicros, 0);
    results.push(result);
  }
  const file = join(outDir, `results-${model}-${effort}-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(results, null, 1));
  console.log("written", file, "spent $", (spentMicros / 1e6).toFixed(4));
}

const words = (s) =>
  D.normalizeArabic(String(s ?? ""))
    .replace(/[.,،؛:;\/\\()\[\]"'«»\-_&+|]+/g, " ")
    .replace(/(^|\s)ابن(?=\s|$)/g, "$1بن")
    .split(" ")
    .filter(Boolean)
    .join(" ");
const wordSet = (s) =>
  [
    ...new Set(
      words(s)
        .split(" ")
        .filter((w) => w && w !== "و"),
    ),
  ]
    .sort()
    .join(" ");
const canonTitle = (h) => {
  const s = String(h ?? "").trim();
  if (!s) return "";
  const sp = D.splitHonorific(s + " x");
  return sp.name === "x" ? words(sp.honorific) : words(s).replace(/\./g, "");
};

function finalFor(result, truthSheet, sheetRow) {
  const ctx = truthSheet.ctx;
  const types = ctx.categories.map((name, i) => ({ id: "t" + i, name }));
  const sessions = ctx.sessions.map((name, i) => ({ id: "s" + i, name }));
  const laid = result.laidRows?.find((r) => r.row === sheetRow);
  if (!laid) return { rows: [], smart: null };
  const base = D.mapRow(laid.cells, result.mapping, sheetRow, {
    types,
    sessions,
    details: ctx.details.map((d, i) => ({
      ...d,
      key: d.id,
      required: false,
      show: { list: true, filter: true, import: true, report: false },
      sort: i,
      archived: false,
    })),
  });
  const tidy = result.tidy.find((t) => t.id === sheetRow);
  const smart = D.proposeRow(base, tidy, laid.cells, result.mapping, { types, sessions });
  const rows = D.chooseRows([smart], () => true);
  const nameOf = (id, list) => list.find((x) => x.id === id)?.name ?? "";
  return { smart, base, rows: rows.map((r) => ({ ...r, category: nameOf(r.typeId, types), session: nameOf(r.sessionId, sessions) })) };
}

function rulesFor(truthSheet, grid) {
  const ctx = truthSheet.ctx;
  const hr = D.ruleHeaderRow(grid);
  const header = grid[hr - 1] ?? [];
  const width = Math.max(...grid.map((r) => r.length));
  const headers = Array.from({ length: width }, (_, i) => String(header[i] ?? "").trim() || `عمود ${i + 1}`);
  const mapping = D.proposeMapping(headers, ctx.details);
  const columns = Object.fromEntries(headers.map((h, i) => [i, mapping[h]]));
  return { headerRow: hr, columns, sectionRows: false };
}

function grade() {
  const truth = JSON.parse(readFileSync(join(outDir, "truth.json"), "utf8"));
  const files = readdirSync(outDir)
    .filter((f) => f.startsWith("results-") && f.endsWith(".json"))
    .sort();
  const report = [];
  {
    let cols = 0,
      ok = 0,
      hdr = 0,
      sec = 0;
    for (const t of truth) {
      const grid = readGrid(join(outDir, t.file));
      const r = rulesFor(t, grid);
      for (const [c, target] of Object.entries(t.mapping.columns)) {
        cols++;
        if ((r.columns[c] ?? "ignore") === target) ok++;
      }
      if (r.headerRow === t.mapping.headerRow) hdr++;
      if (r.sectionRows === t.mapping.sectionRows) sec++;
    }
    report.push({
      run: "rules only",
      mapping: `${ok}/${cols} (${((ok / cols) * 100).toFixed(1)}%)`,
      headerRow: `${hdr}/${truth.length}`,
      sectionRows: `${sec}/${truth.length}`,
    });
  }
  for (const f of files) {
    const results = JSON.parse(readFileSync(join(outDir, f), "utf8"));
    const g = {
      run: f.replace(/^results-|\.json$/g, ""),
      cols: 0,
      colsOk: 0,
      hdrOk: 0,
      secOk: 0,
      sheets: 0,
      people: 0,
      field: {
        honorific: [0, 0],
        name: [0, 0],
        position: [0, 0],
        entity: [0, 0],
        category: [0, 0],
        session: [0, 0],
        seats: [0, 0],
        notes: [0, 0],
      },
      splitsExpected: 0,
      splitsOk: 0,
      lost: 0,
      notGuestOk: 0,
      notGuest: 0,
      falseChanges: 0,
      invented: 0,
      guards: {},
      unclear: 0,
      ms: 0,
      costMicros: 0,
      rows: 0,
      leaked: 0,
      refusals: 0,
      fallbacks: 0,
      mistakes: [],
    };
    for (const r of results) {
      const t = truth.find((x) => x.file === r.file);
      if (!t) continue;
      g.sheets++;
      for (const c of r.calls) {
        g.ms += c.ms;
        g.costMicros += c.costMicros;
        if (c.leaked) g.leaked++;
        if (c.stop === "refusal") g.refusals++;
        if (c.servedBy && c.servedBy !== r.model) g.fallbacks++;
      }
      g.rows += t.rows.length;
      for (const [c, target] of Object.entries(t.mapping.columns)) {
        g.cols++;
        const got = r.layout?.columns?.[c] ?? "ignore";
        if (got === target) g.colsOk++;
        else g.mistakes.push(`${r.file} column ${c}: ${got} (expected ${target})`);
      }
      if (r.layout?.headerRow === t.mapping.headerRow) g.hdrOk++;
      else g.mistakes.push(`${r.file} header row ${r.layout?.headerRow} (expected ${t.mapping.headerRow})`);
      if ((r.layout?.sectionRows ?? false) === t.mapping.sectionRows) g.secOk++;
      else g.mistakes.push(`${r.file} sectionRows ${r.layout?.sectionRows}`);
      for (const tr of t.rows) {
        const fin = finalFor(r, t, tr.row);
        for (const ch of fin.smart?.guards ?? []) {
          g.guards[ch] = (g.guards[ch] ?? 0) + 1;
          if (ch.startsWith("invented")) g.invented++;
        }
        if (fin.smart?.unclear) g.unclear++;
        if (tr.kind !== "guest") {
          g.notGuest++;
          if (fin.rows.every((x) => x.problems.includes("missing_name")) || fin.smart?.proposed?.length === 0) g.notGuestOk++;
          else g.mistakes.push(`${r.file} row ${tr.row}: not a guest, read as ${fin.rows.map((x) => x.name).join(" + ")}`);
          continue;
        }
        const got = fin.rows.filter((x) => !x.problems.includes("missing_name"));
        if (!got.length) {
          g.lost++;
          g.mistakes.push(`${r.file} row ${tr.row}: LOST`);
          continue;
        }
        if (tr.people.length === 2) {
          g.splitsExpected++;
          if (got.length === 2 && tr.people.every((p, i) => words(p.n) === words(got[i]?.name))) g.splitsOk++;
          else g.mistakes.push(`${r.file} row ${tr.row}: split expected, got ${got.map((x) => x.name).join(" + ")}`);
        }
        tr.people.forEach((p, i) => {
          const x = got[i];
          g.people++;
          const base = i === 0 ? fin.base : null;
          const checks = {
            honorific: [canonTitle(p.h), canonTitle(x?.honorific), base && canonTitle(base.honorific)],
            name: [words(p.n), words(x?.name), base && words(base.name)],
            position: [words(p.p), words(x?.position), base && words(base.position)],
            entity: [words(p.e), words(x?.entity), base && words(base.entity)],
            category: tr.noCategoryCheck
              ? null
              : [p.c, x?.category ?? "", base && (t.ctx.categories[Number(String(base.typeId).slice(1))] ?? "")],
            session: [p.s, x?.session ?? "", null],
            seats: tr.noSeatsCheck ? null : [p.seats ?? (tr.people.length === 2 ? null : 1), x?.seats ?? null, base?.seats ?? null],
            notes: tr.notesLoose
              ? [wordSet(p.notes), wordSet(x?.notes), base && wordSet(base.notes)]
              : [words(p.notes), words(x?.notes), base && words(base.notes)],
          };
          for (const [k, v] of Object.entries(checks)) {
            if (!v) continue;
            let [want, have, ruled] = v;
            if (k === "seats" && want === null) {
              g.field[k][1]++;
              g.field[k][0]++;
              continue;
            }
            g.field[k][1]++;
            if (want === have) g.field[k][0]++;
            else {
              g.mistakes.push(`${r.file} row ${tr.row}${tr.people.length > 1 ? "/" + (i + 1) : ""} ${k}: «${have}» (expected «${want}»)`);
              if (ruled !== null && ruled === want) g.falseChanges++;
            }
          }
        });
      }
    }
    const pct = (a, b) => (b ? ((a / b) * 100).toFixed(1) + "%" : "-");
    const per100 = (v) => (g.rows ? (v * 100) / g.rows : 0);
    report.push({
      run: g.run,
      sheets: g.sheets,
      mapping: `${g.colsOk}/${g.cols} (${pct(g.colsOk, g.cols)})`,
      headerRow: `${g.hdrOk}/${g.sheets}`,
      sectionRows: `${g.secOk}/${g.sheets}`,
      ...Object.fromEntries(Object.entries(g.field).map(([k, [a, b]]) => [k, `${a}/${b} (${pct(a, b)})`])),
      splits: `${g.splitsOk}/${g.splitsExpected}`,
      notGuest: `${g.notGuestOk}/${g.notGuest}`,
      lost: g.lost,
      falseChanges: g.falseChanges,
      inventedRefused: g.invented,
      guards: g.guards,
      unclear: g.unclear,
      leakedInSent: g.leaked,
      refusals: g.refusals,
      fallbacks: g.fallbacks,
      seconds: (g.ms / 1000).toFixed(1),
      secondsPer100: (per100(g.ms) / 1000).toFixed(1),
      costUsd: (g.costMicros / 1e6).toFixed(4),
      costPer100Usd: (per100(g.costMicros) / 1e6).toFixed(4),
      mistakes: g.mistakes,
    });
  }
  writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 1));
  for (const r of report) {
    const { mistakes, ...rest } = r;
    console.log(JSON.stringify(rest));
    if (mistakes?.length) console.log("  mistakes:\n   " + mistakes.join("\n   "));
  }
}

if (cmd === "build") build();
else if (cmd === "run") await run();
else if (cmd === "report") grade();
