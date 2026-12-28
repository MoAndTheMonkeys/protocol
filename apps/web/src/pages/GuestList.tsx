import { useCallback, useEffect, useMemo, useState } from "react";
import { can, eventActionNeeds, nextEventStatus, type EventStatusAction, type Guest, type GuestPatch, type Role } from "@protocol/domain";
import { t } from "../strings.ts";
import { MoreMenu, Notice, PageHead, type MoreItem } from "../kit.tsx";
import { useMe } from "../lib/data.ts";
import { NO_FILTERS } from "../lib/guestFilters.ts";
import { evName } from "../lib/i18n.ts";
import { linkClick, navigate, useTitle } from "../lib/router.ts";
import { EventUnavailable, Icon, isNotFound, PageError, PageLoading, Sheet } from "../ui.tsx";
import { GuestCard } from "./guests/GuestCard.tsx";
import { GuestRows, rowLook } from "./guests/GuestRow.tsx";
import { ConflictSheet, eventActionWords, EventStatusSheet, ExportSheet, SummarySheet } from "./guests/sheets.tsx";
import { CountLine, ListFilters, SearchAndFilters, SelectLine } from "./guests/Toolbar.tsx";
import { useGuestList, type GuestList as List } from "./guests/useGuestList.ts";
import { useListKeys } from "./guests/useListKeys.ts";
import { GuestMessages, SendSheet } from "./invites/parts.tsx";

type OpenSheet = "summary" | "export" | EventStatusAction | null;
const EVENT_ACTIONS = { close: "check", archive: "inbox", reopen: "undo" } as const;

export function GuestList({ eventId, role }: { eventId: string; role: Role }) {
  const list = useGuestList(eventId, role);
  const { ev, sync, msgs, say, wide, open, readOnly, choosing, canSelect, sifted, setOpenId, toggleOpen, toggleSelected, save } = list;
  const me = useMe();
  const event = ev.data;
  const [sheet, setSheet] = useState<OpenSheet>(null);
  const [conflictId, setConflictId] = useState<string | null>(null);
  const [sendingTo, setSendingTo] = useState<string[] | null>(null);
  const [shownFor, setShownFor] = useState<"look" | "edit">("look");
  useTitle(evName(event) || t.navGuests);

  const look = useMemo(() => event && rowLook(event, canSelect, can(role, "guest.readPhones")), [event, canSelect, role]);
  const { stopped } = msgs;
  const onRow = useCallback(
    (g: Guest, byKeyboard: boolean) => {
      if (choosing && !wide) {
        if (!document.querySelector(`#guest-${CSS.escape(g.id)} input:disabled`)) toggleSelected(g.id);
        return;
      }
      setShownFor(byKeyboard ? "edit" : "look");
      toggleOpen(g.id);
    },
    [choosing, wide, toggleSelected, toggleOpen],
  );
  const closeCard = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setOpenId(null);
  }, [setOpenId]);
  const openId = open?.id ?? null;
  useListKeys({ openId, setOpenId, close: closeCard });
  useEffect(() => {
    if (shownFor === "edit" && openId) document.getElementById("guest-panel")?.focus();
  }, [shownFor, openId]);

  if (ev.isLoading || (sync.query.isLoading && !sync.query.data)) return <PageLoading />;
  if (isNotFound(ev.error, sync.query.error)) return <EventUnavailable />;
  if (!event || !look) return <PageError title={t.navGuests} what={t.loadWhat.guests} onRetry={() => void ev.refetch()} />;

  const conflict = conflictId ? sync.saves[conflictId] : undefined;
  const mayAdd = can(role, "guest.add") && !readOnly;
  const done = (text: string) => {
    setSheet(null);
    say({ text });
  };
  const retry = (base: Guest, changes: GuestPatch) => save(base, changes);
  const allSelected = list.selected.size > 0 && sifted.shown.every((g) => list.selected.has(g.id) || !list.reachable(g));

  const card = open && (
    <GuestCard
      key={open.id}
      g={open}
      event={event}
      role={role}
      readOnly={readOnly}
      save={sync.saves[open.id]}
      draft={list.drafts[open.id]}
      setDraft={list.setDraft}
      onSave={save}
      onRetry={retry}
      onConflict={setConflictId}
      onInvalid={(text) => say({ text })}
      onDelete={() => void list.remove(open)}
      onClose={closeCard}
      messages={
        list.readsMessages && (
          <GuestMessages
            g={open}
            list={msgs.byGuest.get(open.id) ?? []}
            replies={msgs.repliesByGuest.get(open.id) ?? []}
            stopped={stopped.has(open.id)}
            oldLink={msgs.oldLinks.has(open.id)}
            needsCallAt={msgs.query.data?.needsCall[open.id]}
            role={role}
            readOnly={readOnly}
            onSend={() => setSendingTo([open.id])}
            onClear={(cleared) => {
              if (cleared) say({ text: t.needsCallCleared });
              void sync.refresh();
              void msgs.query.refetch();
            }}
            onRevoked={(n) => say({ text: t.revokedLinks(n) })}
            onOldLinkStopped={async (sendNext) => {
              await msgs.query.refetch();
              say({ text: t.oldLinkStopped });
              if (sendNext) setSendingTo([open.id]);
            }}
          />
        )
      }
    />
  );
  const cardName = open ? [open.honorific, open.name].filter(Boolean).join(" ") : "";

  return (
    <main className={`page wide guests${card && wide ? " with-panel" : ""}`}>
      <div className="guests-main">
        <PageHead
          title={t.navGuests}
          parts={[evName(event)]}
          actions={
            <>
              <SearchAndFilters list={list} />
              <MoreMenu items={menuItems(list, event.status, setSheet)} />
              {mayAdd && (
                <a className="btn primary" href={`/e/${eventId}/add`} onClick={linkClick}>
                  <Icon name="plus" />
                  {t.navAdd}
                </a>
              )}
            </>
          }
        />
        {readOnly && <Notice tone="info">{t.eventReadOnly(t.eventStatus[event.status] ?? event.status)}</Notice>}
        <ListFilters list={list} event={event} />
        {choosing ? <SelectLine list={list} /> : <CountLine list={list} />}

        {sync.guests.length === 0 ? (
          <div className="empty">
            <p>{t.noGuests}</p>
            {mayAdd && can(role, "guest.import") && (
              <a className="btn" href={`/e/${eventId}/import`} onClick={linkClick}>
                <Icon name="upload" />
                {t.navImport}
              </a>
            )}
          </div>
        ) : sifted.shown.length === 0 ? (
          <div className="empty">
            <p>{t.noMatch}</p>
            <button type="button" className="btn" onClick={() => list.filter(NO_FILTERS)}>
              {t.filterClear}
            </button>
          </div>
        ) : (
          <div className={`glist${choosing ? " choosing" : ""}`}>
            <div className="ghead">
              {look.selects && (
                <label className="gpick">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    aria-label={t.selectAll}
                    onChange={() => (allSelected ? list.stopSelecting() : list.select(sifted.shown))}
                  />
                </label>
              )}
              <div className="gcols">
                <span className="who">{t.listGuest}</span>
                <span className="c-status">{t.listStatus}</span>
                <span className="c-session">{t.session}</span>
                <span className="c-seats">{t.listSeats}</span>
                <span className="c-type">{t.type}</span>
                <span className="c-stars">{t.stars}</span>
                <span className="c-invite">{t.inviteFilter}</span>
              </div>
              {look.phones && <span className="gcontact">{t.call}</span>}
            </div>
            <ul className="list">
              <GuestRows
                rows={list.rows}
                look={look}
                openId={openId}
                flash={list.flash}
                drafts={list.drafts}
                saves={sync.saves}
                choosing={choosing}
                selected={list.selected}
                latest={msgs.latest}
                stopped={stopped}
                onRow={onRow}
                onSelect={toggleSelected}
              />
            </ul>
          </div>
        )}
        {list.hiddenRows > 0 && (
          <button type="button" className="btn block" onClick={list.showMore}>
            {t.moreNames(list.hiddenRows)}
          </button>
        )}
        {choosing && list.selected.size > 0 && (
          <div className="selbar">
            <b>{t.selectedN(t.guestsN(list.selected.size))}</b>
            <button type="button" className="btn secondary" onClick={() => setSendingTo([...list.selected])}>
              <Icon name="send" size={18} />
              {t.sendInvite}
            </button>
          </div>
        )}
        {event.isSample && <p className="foot">{t.footFake}</p>}
      </div>

      {card && wide && (
        <aside id="guest-panel" className="gpanel" aria-label={cardName} tabIndex={-1}>
          <h2>{cardName}</h2>
          {card}
        </aside>
      )}
      {card && !wide && (
        <Sheet title={cardName} onClose={closeCard} focusDialog>
          {card}
        </Sheet>
      )}

      {sheet === "summary" && <SummarySheet list={list} event={event} onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "export" && <ExportSheet event={event} role={role} onClose={() => setSheet(null)} onDone={done} />}
      {(sheet === "close" || sheet === "archive" || sheet === "reopen") && (
        <EventStatusSheet
          action={sheet}
          event={event}
          onClose={() => setSheet(null)}
          onDone={(text) => {
            setOpenId(null);
            list.stopSelecting();
            done(text);
          }}
        />
      )}
      {!readOnly && conflict?.state === "conflict" && (
        <ConflictSheet
          save={conflict}
          event={event}
          onTheirs={() => {
            sync.setSave(conflict.current.id, null);
            setConflictId(null);
          }}
          onMine={() => {
            save(conflict.current, conflict.mine);
            setConflictId(null);
          }}
          onClose={() => setConflictId(null)}
        />
      )}
      {!readOnly && sendingTo && me.data && (
        <SendSheet
          eventId={eventId}
          guests={sync.guests.filter((g) => sendingTo.includes(g.id))}
          event={event}
          brand={me.data.branding}
          role={role}
          onClose={() => setSendingTo(null)}
          onSent={(text) => {
            setSendingTo(null);
            list.stopSelecting();
            say({ text });
            void msgs.query.refetch();
          }}
        />
      )}
      {list.toast}
    </main>
  );
}

function menuItems(list: List, status: Parameters<typeof nextEventStatus>[0], open: (s: OpenSheet) => void): MoreItem[] {
  const { role, eventId, readOnly, canSelect, sifted } = list;
  const offer = (show: boolean, item: MoreItem) => (show ? [item] : []);
  const imports = can(role, "guest.import") && !readOnly;
  return [
    ...offer(canSelect, { label: t.selectToInvite, icon: "send", run: list.startSelecting }),
    ...offer(imports, { label: t.navImport, icon: "upload", run: () => navigate(`/e/${eventId}/import`) }),
    ...offer(imports && can(role, "people.read"), { label: t.navCopyList, icon: "copy", run: () => navigate(`/e/${eventId}/copy`) }),
    { label: t.summaryCopy, icon: "chat", disabled: sifted.shown.length === 0, run: () => open("summary") },
    ...offer(can(role, "guest.export"), { label: t.exportExcel, icon: "report", run: () => open("export") }),
    { label: t.refresh, icon: "refresh", run: () => void list.sync.refresh() },
    ...(["close", "archive", "reopen"] as const)
      .filter((a) => nextEventStatus(status, a) && can(role, eventActionNeeds(a)))
      .map((a) => ({ label: eventActionWords(a).name, icon: EVENT_ACTIONS[a], run: () => open(a) })),
  ];
}
