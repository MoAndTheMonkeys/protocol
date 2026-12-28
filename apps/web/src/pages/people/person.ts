import type { Person, Status } from "@protocol/domain";
import { listSep } from "../../lib/i18n.ts";

export type HistoryItem = {
  guestId: string;
  oldLink: boolean;
  eventId: string;
  eventName: string;
  eventNameEn: string | null;
  startsOn: string | null;
  eventStatus: string;
  isSample: boolean;
  status: Status;
  seats: number;
  stars: number;
  typeName: string | null;
  typeNameEn: string | null;
  typeColor: string | null;
  sessionName: string | null;
  open: boolean;
};
export type PersonAnswer = {
  person: Person;
  photo?: { url: string } | null;
  history: HistoryItem[];
  counts: { invited: number; confirmed: number; declined: number; attended: number | null };
  open: number;
  kept: number;
};

export const postOf = (p: { position: string | null; entity: string | null }) => [p.position, p.entity].filter(Boolean).join(listSep);
