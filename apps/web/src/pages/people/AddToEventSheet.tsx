import { useState } from "react";
import { isReadOnlyEvent, type EventSummary, type Person } from "@protocol/domain";
import { t } from "../../strings.ts";
import { api, ApiError } from "../../lib/api.ts";
import { useEvents, useEventStatus } from "../../lib/data.ts";
import { fmtEventDate } from "../../lib/format.ts";
import { evName } from "../../lib/i18n.ts";
import { Notice, useAction } from "../../kit.tsx";
import { Loading, SepLine, Sheet } from "../../ui.tsx";
import type { HistoryItem } from "./person.ts";

function refusal(e: unknown) {
  const code = e instanceof ApiError ? e.code : "";
  return code === "already_on_event" ? t.alreadyThere : code.startsWith("detail_required") ? t.addNeedsDetail : t.errorGeneric;
}

export function AddToEventSheet({
  person,
  history,
  onClose,
  onAdded,
}: {
  person: Person;
  history: HistoryItem[];
  onClose: () => void;
  onAdded: (eventName: string) => void;
}) {
  const events = useEvents();
  const act = useAction(refusal);
  const [closedEvent, setClosedEvent] = useState<EventSummary | null>(null);
  const refused = useEventStatus(closedEvent?.id ?? null);
  const closedLine =
    closedEvent && (refused.data && !isReadOnlyEvent(refused.data.status) ? t.closedAttempt : t.addToClosed(evName(closedEvent)));
  const error = closedLine || act.error;
  const open = (events.data ?? []).filter((e) => !isReadOnlyEvent(e.status));

  async function add(e: EventSummary) {
    setClosedEvent(null);
    try {
      await api(`/api/people/${person.id}/add`, { method: "POST", body: { eventId: e.id }, eventId: e.id });
      onAdded(evName(e));
    } catch (x) {
      if (!(x instanceof ApiError && x.code === "event_closed")) throw x;
      setClosedEvent(e);
    }
  }

  return (
    <Sheet title={t.addToEventTitle(person.name)} onClose={() => !act.busy && onClose()}>
      <p className="sub">{t.addToEventNote}</p>
      {events.isLoading ? (
        <Loading />
      ) : open.length === 0 ? (
        <p className="empty">{t.noOpenEvents}</p>
      ) : (
        <div className="srclist">
          {open.map((e) => {
            const already = history.some((h) => h.eventId === e.id);
            return (
              <button
                key={e.id}
                type="button"
                className="srcevent"
                disabled={already || act.busy}
                onClick={() => void act.run(() => add(e))}
              >
                <b>{evName(e)}</b>
                {already ? (
                  <small>{t.alreadyThere}</small>
                ) : (
                  <SepLine as="small" className="" parts={[fmtEventDate(e.startsOn), t.guestsCount(e.guestCount)]} />
                )}
              </button>
            );
          })}
        </div>
      )}
      {error && <Notice tone="err">{error}</Notice>}
      <div className="sheet-foot">
        <button type="button" className="btn" autoFocus onClick={onClose} disabled={act.busy}>
          {t.cancel}
        </button>
      </div>
    </Sheet>
  );
}
