import { useState } from "react";
import { t } from "../../strings.ts";
import { ApiError } from "../../lib/api.ts";
import { fmtEventDate } from "../../lib/format.ts";
import { isEn, pick } from "../../lib/i18n.ts";
import { linkClick } from "../../lib/router.ts";
import { useHalls, zoneTitle, type DoorEntry, type Hall, type Zone } from "../../lib/seating.ts";
import { Notice } from "../../kit.tsx";
import { EventUnavailable, isNotFound, PageError, PageLoading } from "../../ui.tsx";
import { Pick } from "../seating/bits.tsx";

function useRemembered(key: string) {
  const [id, setId] = useState(() => localStorage.getItem(key));
  const keep = (next: string) => {
    localStorage.setItem(key, next);
    setId(next);
  };
  return [id, keep] as const;
}

export function useDoorChoice(eventId: string) {
  const halls = useHalls(eventId);
  const [hallId, setHallId] = useRemembered(`protocol:doorHall:${eventId}`);
  const [sessionId, setSessionId] = useRemembered(`protocol:doorSession:${eventId}`);
  const list = halls.data?.halls ?? [];
  const sessions = halls.data?.sessions ?? [];
  const hall = list.find((h) => h.id === hallId) ?? list[0] ?? null;
  const session = sessions.find((x) => x.id === sessionId) ?? sessions[0] ?? null;
  const pickers = (
    <div className="sx-pickers">
      <Pick label={t.seatHall} value={hall?.id ?? ""} onPick={setHallId} options={list.map((h) => [h.id, pick(h.name, h.nameEn)])} />
      {session && <Pick label={t.seatSession} value={session.id} onPick={setSessionId} options={sessions.map((x) => [x.id, x.name])} />}
    </div>
  );
  return { halls, hall, session, pickers };
}

function Closed({ error }: { error: unknown }) {
  const day = error instanceof ApiError && error.code === "not_event_day" ? (error.body.startsOn as string | null) : null;
  return (
    <main className="page">
      <h1 className="title">{t.doorTitle}</h1>
      <Notice tone="info">{day ? t.doorNotToday(fmtEventDate(day)) : t.doorNoDate}</Notice>
      <a className="btn" href="/events" onClick={linkClick}>
        {t.eventsTitle}
      </a>
    </main>
  );
}
export const isClosedDay = (e: unknown) => e instanceof ApiError && e.status === 403 && e.code === "not_event_day";

export const cardWords = () => t.cardWords[isEn ? "en" : "ar"];
export const zoneLabel = (e: DoorEntry, zone: Zone | undefined, hall: Hall | undefined) =>
  zone ? zoneTitle(zone, hall) : e.zoneName ? pick(e.zoneName, e.zoneNameEn) : t.doorNoSeat;

export function doorStop(choice: ReturnType<typeof useDoorChoice>, doorError: unknown, title: string, what: string) {
  if (choice.halls.isLoading) return <PageLoading />;
  if (isClosedDay(choice.halls.error)) return <Closed error={choice.halls.error} />;
  if (isNotFound(choice.halls.error)) return <EventUnavailable />;
  if (choice.halls.isError) return <PageError title={title} what={what} onRetry={() => void choice.halls.refetch()} />;
  if (!choice.hall)
    return (
      <main className="page">
        <h1 className="title">{title}</h1>
        <p className="empty">{t.seatNoHalls}</p>
      </main>
    );
  if (isClosedDay(doorError)) return <Closed error={doorError} />;
  return null;
}
