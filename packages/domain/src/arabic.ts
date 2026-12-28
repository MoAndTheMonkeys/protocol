export type CountForms = { one: string; two: string; few: string; many: string; other: string };

export function countAr(n: number, w: CountForms): string {
  if (n === 1) return w.one;
  if (n === 2) return w.two;
  const lastTwoDigits = n % 100;
  if (lastTwoDigits >= 3 && lastTwoDigits <= 10) return `${n} ${w.few}`;
  if (lastTwoDigits >= 11) return `${n} ${w.many}`;
  return `${n} ${w.other}`;
}

export const seatsAr = (n: number) => countAr(n, { one: "مقعد واحد", two: "مقعدان", few: "مقاعد", many: "مقعدا", other: "مقعد" });
export const seatsOrNoneAr = (n: number) => (n === 0 ? "لا مقاعد" : seatsAr(n));

export const freeSeatsAr = (n: number) =>
  n <= 0
    ? "لا مقاعد شاغرة"
    : countAr(n, { one: "مقعد واحد شاغر", two: "مقعدان شاغران", few: "مقاعد شاغرة", many: "مقعدا شاغرا", other: "مقعد شاغر" });

export const occupiedSeatsAr = (n: number) =>
  n <= 0
    ? "لا مقاعد مشغولة"
    : countAr(n, { one: "مقعد واحد مشغول", two: "مقعدان مشغولان", few: "مقاعد مشغولة", many: "مقعدا مشغولا", other: "مقعد مشغول" });

export const guestsAccAr = (n: number) => countAr(n, { one: "ضيفا واحدا", two: "ضيفين", few: "ضيوف", many: "ضيفا", other: "ضيف" });
