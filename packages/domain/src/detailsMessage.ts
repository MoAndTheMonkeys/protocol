import { seatsAr } from "./arabic.ts";
import { mailWhen } from "./sends.ts";

export type DetailsFacts = {
  nameAr: string;
  startsOn: string | null;
  time: string | null;
  venue: string | null;
  mapUrl: string | null;
  seats: number;
  session: string | null;
};

function detailLines(f: DetailsFacts, appointment: string | null): string[] {
  return [
    ...(appointment ? [`الموعد: ${appointment}`] : []),
    ...(f.session ? [`الجلسة: ${f.session}`] : []),
    ...(f.venue ? [`المكان: ${f.venue}`] : []),
    ...(f.mapUrl ? [`الموقع على الخريطة: ${f.mapUrl}`] : []),
    `المقاعد: ${seatsAr(f.seats)}`,
  ];
}

export function detailsText(orgName: string, guestName: string, f: DetailsFacts, link: string): string {
  const appointment = f.startsOn ? `${f.startsOn}${f.time ? ` الساعة ${f.time}` : ""}` : null;
  return [
    `${orgName}: يسعدنا حضور ${guestName} ${f.nameAr}. تفاصيل الحضور:`,
    ...detailLines(f, appointment),
    `دعوتكم وتعديل الرد: ${link}`,
  ].join("\n");
}

export function detailsLetter(orgName: string, guestName: string, f: DetailsFacts) {
  return {
    subject: `تفاصيل حضور ${f.nameAr}`,
    lines: [
      `${guestName}،`,
      `${orgName} يسعدها حضوركم في ${f.nameAr}. هذه تفاصيل الحضور:`,
      ...detailLines(f, mailWhen(f.startsOn, f.time)),
    ],
    buttonLabel: "دعوتكم وتعديل الرد",
    after: ["هذا الرابط خاص بكم، فنرجو عدم مشاركته."],
    footerLabel: `إيقاف رسائل ${orgName}`,
  };
}
