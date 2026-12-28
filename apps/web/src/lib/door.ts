import { normalizeArabic } from "@protocol/domain";
import type { DoorEntry, DoorList } from "./seating.ts";

export const arrivalTotal = (alreadyIn: number, comingNow: number, party: number) =>
  Math.min(Math.max(1, party), Math.max(0, alreadyIn) + Math.max(0, comingNow));

export function doorCounts(list: Pick<DoorList, "entries" | "noSeat"> | undefined) {
  const all = list ? [...list.entries, ...list.noSeat] : [];
  return {
    all,
    guests: all.length,
    guestsIn: all.filter((e) => (e.arrival?.seats ?? 0) > 0).length,
    seats: all.reduce((n, e) => n + e.seats, 0),
    seatsIn: all.reduce((n, e) => n + (e.arrival?.seats ?? 0), 0),
  };
}

export function doorSearch(q: string): (e: Pick<DoorEntry, "honorific" | "name" | "last4">) => boolean {
  const qq = normalizeArabic(q);
  if (!qq) return () => true;
  const digits = /^\d{1,4}$/.test(qq);
  return (e) => normalizeArabic([e.honorific, e.name].filter(Boolean).join(" ")).includes(qq) || (digits && (e.last4 ?? "").includes(qq));
}
