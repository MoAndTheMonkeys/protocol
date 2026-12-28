import { useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  aheadAndEarlier,
  can,
  daysLeft,
  doorOpenFor,
  isReadOnlyEvent,
  normalizeArabic,
  riyadhDay,
  type EventSummary,
  type Role,
} from "@protocol/domain";
import { t } from "../strings.ts";
import { EventLine, SamplePill } from "../figures.tsx";
import { accessLost } from "../lib/access.ts";
import { api, ApiError } from "../lib/api.ts";
import { useEvents } from "../lib/data.ts";
import { fmtDateTime, fmtEventDate } from "../lib/format.ts";
import { evName } from "../lib/i18n.ts";
import { linkClick, useTitle } from "../lib/router.ts";
import { ConfirmSheet, MoreMenu, Notice, PageHead, useAction } from "../kit.tsx";
import { ErrorBox, Icon, Loading, SepLine, Sheet, useToast } from "../ui.tsx";

const readListsAgain = (qc: QueryClient) =>
  Promise.all([qc.invalidateQueries({ queryKey: ["events"] }), qc.invalidateQueries({ queryKey: ["deletedEvents"] })]);

export function Events({ role, narrowed = false }: { role: Role; narrowed?: boolean }) {
  useTitle(t.eventsTitle);
  const events = useEvents();
  const qc = useQueryClient();
  const toast = useToast();
  const act = useAction();
  const [deleting, setDeleting] = useState<EventSummary | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [q, setQ] = useState("");

  const restore = async (id: string) => {
    await api(`/api/events/${id}/restore`, { method: "POST" });
    await readListsAgain(qc);
  };
  async function remove(e: EventSummary) {
    await api(`/api/events/${e.id}`, { method: "DELETE" });
    if (localStorage.getItem("protocol:lastEvent") === e.id) localStorage.removeItem("protocol:lastEvent");
    setDeleting(null);
    await readListsAgain(qc);
    toast.show({
      text: t.eventDeleted,
      action: { label: t.undo, run: () => void restore(e.id).catch(() => toast.show({ text: t.errorGeneric })) },
    });
  }

  const qn = normalizeArabic(q);
  const found = (events.data ?? []).filter(
    (e) => !qn || normalizeArabic([e.nameAr, e.nameEn, e.venue].filter(Boolean).join(" ")).includes(qn),
  );
  const { upcoming, earlier } = aheadAndEarlier(found, riyadhDay(Date.now()));
  const doorOnly = !can(role, "dashboard.read") && can(role, "door.read");
  const groups = [
    { title: t.homeUpcoming, events: upcoming },
    { title: t.eventsPast, events: earlier.filter((e) => !isReadOnlyEvent(e.status)) },
    { title: t.eventsClosed, events: earlier.filter((e) => isReadOnlyEvent(e.status)) },
  ].filter((g) => g.events.length > 0);

  return (
    <main className="page">
      <PageHead
        title={t.eventsTitle}
        parts={narrowed ? [t.eventsNarrowed] : []}
        actions={
          <>
            {can(role, "event.create") && (
              <a className="btn primary" href="/events/new" onClick={linkClick}>
                <Icon name="plus" />
                {t.newEvent}
              </a>
            )}
            {can(role, "event.delete") && (
              <MoreMenu items={[{ label: t.deletedEventsTitle, icon: "trash", run: () => setShowDeleted(true) }]} />
            )}
          </>
        }
      />
      {(events.data?.length ?? 0) > 1 && (
        <label className="search">
          <Icon name="search" />
          <input
            type="search"
            placeholder={t.eventsSearch}
            aria-label={t.eventsSearch}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoComplete="off"
          />
        </label>
      )}
      {(events.isLoading || accessLost(events.error)) && <Loading />}
      {events.isError && !accessLost(events.error) && <ErrorBox what={t.loadWhat.events} onRetry={() => events.refetch()} />}
      {events.data?.length === 0 && <p className="empty">{narrowed ? t.eventsNarrowedEmpty : t.eventsEmpty}</p>}
      {events.data && events.data.length > 0 && found.length === 0 && <p className="empty">{t.noMatch}</p>}
      {groups.map((g) => (
        <section key={g.title}>
          <h2 className="section-title">{g.title}</h2>
          <div className="eventlines">
            {g.events.map((e) => (
              <EventLine
                key={e.id}
                event={e}
                role={role}
                note={
                  doorOnly &&
                  !doorOpenFor(role, e.startsOn, Date.now()) && (
                    <span className="pill door-day">{e.startsOn ? t.doorOpensOn(fmtEventDate(e.startsOn)) : t.doorNoDate}</span>
                  )
                }
              >
                {can(role, "event.delete") && (
                  <MoreMenu
                    label={`${t.moreActions}: ${evName(e)}`}
                    items={[{ label: t.eventDelete, icon: "trash", danger: true, run: () => (act.clear(), setDeleting(e)) }]}
                  />
                )}
              </EventLine>
            ))}
          </div>
        </section>
      ))}
      {showDeleted && (
        <Sheet title={t.deletedEventsTitle} onClose={() => setShowDeleted(false)}>
          <DeletedEvents restore={restore} onRestored={(name) => toast.show({ text: t.eventRestored(name) })} />
        </Sheet>
      )}
      {deleting && (
        <ConfirmSheet
          title={t.eventDeleteTitle(evName(deleting))}
          text={t.eventDeleteBody}
          confirm={
            <>
              <Icon name="trash" />
              {t.eventDeleteYes}
            </>
          }
          danger
          act={act}
          onConfirm={() => remove(deleting)}
          onClose={() => setDeleting(null)}
        />
      )}
      {toast.node}
    </main>
  );
}

type DeletedEvent = {
  id: string;
  nameAr: string;
  nameEn: string | null;
  startsOn: string | null;
  isSample: boolean;
  deletedAt: number;
  purgeAt: number;
  guestCount: number;
};

function DeletedEvents({ restore, onRestored }: { restore: (id: string) => Promise<void>; onRestored: (name: string) => void }) {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["deletedEvents"],
    queryFn: () => api<{ retentionDays: number; events: DeletedEvent[] }>("/api/events/deleted"),
  });
  const act = useAction((e) => (e instanceof ApiError && e.status === 404 ? t.restoreGone : t.errorGeneric));
  async function putBack(e: DeletedEvent) {
    if (await act.run(() => restore(e.id))) onRestored(evName(e));
    else await qc.invalidateQueries({ queryKey: ["deletedEvents"] });
  }
  return (
    <section className="deleted-events">
      <p className="sub">{t.deletedEventsSub(list.data?.retentionDays ?? 30)}</p>
      {list.isLoading && <Loading />}
      {list.isError && <ErrorBox onRetry={() => list.refetch()} />}
      {list.data?.events.length === 0 && <p className="empty">{t.deletedEventsEmpty}</p>}
      {act.error && <Notice tone="err">{act.error}</Notice>}
      {list.data?.events.map((e) => (
        <div key={e.id} className="libitem">
          <span className="grow">
            <b>
              {evName(e)}
              {e.isSample && <SamplePill />}
            </b>
            <SepLine as="small" className="" parts={[t.deletedOn(fmtDateTime(e.deletedAt)), t.guestsCount(e.guestCount)]} />
            <small>{t.daysLeftN(daysLeft(e.deletedAt, Date.now()))}</small>
          </span>
          <button type="button" className="btn small" disabled={act.busy} onClick={() => void putBack(e)}>
            {t.restore}
          </button>
        </div>
      ))}
    </section>
  );
}
