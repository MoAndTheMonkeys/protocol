import { createContext, useContext } from "react";
import type { GuestType } from "@protocol/domain";
import { t } from "../../strings.ts";
import type { TableWords } from "../../strings-seating-common.ts";
import { api, ApiError } from "../../lib/api.ts";
import { pick } from "../../lib/i18n.ts";
import { typedText, type Hall, type HallWithZones, type SessionLite, type Zone } from "../../lib/seating.ts";

export type Ask = { text: string; run: () => Promise<void> };
export type Place = { kind: "hall"; hall: HallWithZones } | { kind: "zone"; zone: Zone };
export type Send = (p: Place, more?: Record<string, unknown>) => Promise<unknown>;

export type Venue = {
  eventId: string;
  halls: HallWithZones[];
  sessions: SessionLite[];
  types: GuestType[];
  writable: boolean;
  done: (text: string) => void;
  fail: (e: unknown, w?: TableWords | null) => void;
  refresh: () => void;
  ask: (a: Ask) => void;
};
export const VenueContext = createContext<Venue | null>(null);
export const useVenue = () => useContext(VenueContext)!;

export const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : "");
export const isBelowHeld = (e: unknown): e is ApiError => codeOf(e) === "seats_below_held";
export const isStale = (e: unknown) => ["stale", "source_gone", "order_invalid", "version_required"].includes(codeOf(e));
export const currentOf = <T extends object>(e: unknown): T | null => {
  const current = e instanceof ApiError && e.code === "stale" ? e.body.current : null;
  return current && typeof current === "object" ? (current as T) : null;
};

export function errText(e: unknown, w?: TableWords | null): string {
  const code = codeOf(e);
  const taken = e instanceof ApiError && code === "name_taken" ? (e.body.taken as { no: number | null; name: string } | null) : null;
  if (typeof taken?.name === "string") return t.zoneNameTakenBy(typedText(taken.name), typeof taken.no === "number" ? taken.no : null);
  return (w ? t.tablesErr(w)[code] : undefined) ?? (t.hallErr as Record<string, string>)[code] ?? t.errorGeneric;
}

export const hallName = (h: { name: string; nameEn: string | null }) => pick(h.name, h.nameEn);
export const wordsOf = (h: Pick<Hall, "tableWord" | "tableWordEn"> | undefined): TableWords | null =>
  h && h.tableWord !== null ? t.tw(h.tableWord, h.tableWordEn) : null;
export function hallLine(h: HallWithZones) {
  const w = wordsOf(h);
  return w ? t.hallTablesLine(h.zones.length, h.seats, w) : t.hallLine(h.zones.length, h.seats);
}

export const placeOf = (p: Place) => (p.kind === "hall" ? p.hall : p.zone);
export const deletePlace = (eventId: string, p: Place, more: Record<string, unknown> = {}) =>
  api(`/api/events/${eventId}/${p.kind === "hall" ? "halls" : "zones"}/${placeOf(p).id}`, {
    method: "DELETE",
    body: { version: placeOf(p).version, ...more },
  });
