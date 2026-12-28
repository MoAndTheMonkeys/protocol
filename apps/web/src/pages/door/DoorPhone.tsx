import { useEffect, useRef, useState } from "react";
import { can, isReadOnlyEvent } from "@protocol/domain";
import { t } from "../../strings.ts";
import { ApiError } from "../../lib/api.ts";
import type { Me } from "../../lib/data.ts";
import { arrivalTotal, doorCounts, doorSearch } from "../../lib/door.ts";
import { fmtTime } from "../../lib/format.ts";
import { linkClick, useTitle } from "../../lib/router.ts";
import { markArrival, placeText, typedText, useDoor, type DoorEntry, type DoorList } from "../../lib/seating.ts";
import { Notice } from "../../kit.tsx";
import { ErrorBox, Icon, Loading, SepLine, Sheet, useToast } from "../../ui.tsx";
import { Avatar, CatDot, fullName, LiveLine, liveFailed } from "../seating/bits.tsx";
import { cardWords, doorStop, isClosedDay, useDoorChoice, zoneLabel } from "./choice.tsx";
import "../../styles-door.css";

type Show = "all" | "waiting" | "in";
const seatsIn = (e: DoorEntry) => e.arrival?.seats ?? 0;
const ROWS_DRAWN = 200;
const NO_SEAT_ROWS_DRAWN = 100;

export function DoorPhone({ eventId, me }: { eventId: string; me: Me }) {
  const choice = useDoorChoice(eventId);
  const sessionId = choice.session?.id ?? null;
  const door = useDoor(eventId, choice.hall?.id ?? null, sessionId);
  const d = door.query.data;
  const readOnly = isReadOnlyEvent(d?.event.status);
  const canTick = !!d && can(me.role!, "arrival.mark") && !readOnly;
  const toast = useToast(canTick);
  const search = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [ask, setAsk] = useState<DoorEntry | null>(null);
  const [undo, setUndo] = useState<{ before: DoorEntry; version: number; sessionId: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useTitle(t.doorTitle);
  useEffect(() => {
    if (!canTick) setAsk(null);
  }, [canTick]);

  const stop = doorStop(choice, door.query.error, t.doorTitle, t.loadWhat.door);
  if (stop) return stop;
  const counts = doorCounts(d);
  const matches = doorSearch(q);
  const keep = (e: DoorEntry) => (show === "all" || (show === "in") === seatsIn(e) > 0) && matches(e);
  const rows = (d?.entries ?? []).filter(keep);
  const waitingRows = (d?.noSeat ?? []).filter(keep);
  const narrowed = q.trim() !== "" || show !== "all";
  const asked = ask && (counts.all.find((e) => e.guestId === ask.guestId) ?? ask);
  const unconfirmed =
    undo &&
    undo.sessionId === sessionId &&
    counts.all.find((e) => e.guestId === undo.before.guestId && e.arrival?.version === undo.version);

  const openSheet = (e: DoorEntry) => {
    setAsk(e);
    toast.show(null);
  };
  const send = (e: DoorEntry, seats: number, version: number) => markArrival(eventId, { guestId: e.guestId, sessionId, seats, version });

  async function takeBack(e: DoorEntry, version: number) {
    setBusy(e.guestId);
    try {
      door.setArrival(e.guestId, (await send(e, seatsIn(e), version)).arrival);
      setUndo(null);
    } catch (error) {
      const refused = error instanceof ApiError ? error : null;
      setUndo(null);
      if (refused?.code === "event_closed") toast.show({ text: t.hallErr.event_closed });
      else if (isClosedDay(error)) toast.show({ text: t.doorNoDate });
      else if (refused?.status === 409 && refused.body.current !== undefined) {
        const current = refused.body.current as DoorEntry["arrival"];
        door.setArrival(e.guestId, current);
        if ((current?.seats ?? 0) !== seatsIn(e)) toast.show({ text: t.doorStale });
      } else setUndo({ before: e, version, sessionId });
      void door.query.refetch();
    } finally {
      setBusy(null);
    }
  }

  async function admit(e: DoorEntry, seats: number) {
    if (!canTick) return;
    setBusy(e.guestId);
    setAsk(null);
    const version = e.arrival?.version ?? 0;
    door.setArrival(e.guestId, { guestId: e.guestId, seats, at: Date.now(), version });
    try {
      const { arrival } = await send(e, seats, version);
      door.setArrival(e.guestId, arrival);
      toast.show({
        text: seats === 0 ? t.doorUndone(fullName(e)) : t.doorAdmitted(fullName(e), seats, e.seats),
        action: { label: t.undo, run: () => void takeBack(e, arrival.version) },
      });
    } catch (err) {
      const refused = err instanceof ApiError ? err : null;
      if (refused?.status === 409 && refused.body.current !== undefined) {
        const current = (refused.body.current as DoorEntry["arrival"]) ?? null;
        door.setArrival(e.guestId, current);
        const left = e.seats - (current?.seats ?? 0);
        toast.show({
          text: t.doorStale,
          action: left > 0 ? { label: t.doorStaleAgain, run: () => openSheet({ ...e, arrival: current }) } : undefined,
        });
      } else {
        door.setArrival(e.guestId, e.arrival);
        toast.show({ text: refused?.code === "event_closed" ? t.hallErr.event_closed : isClosedDay(err) ? t.doorNoDate : t.errorGeneric });
        void door.query.refetch();
      }
    } finally {
      setBusy(null);
    }
  }

  const row = (e: DoorEntry) => (
    <DoorRow
      key={e.guestId}
      e={e}
      d={d!}
      busy={busy === e.guestId}
      onTick={canTick ? () => (e.seats > 1 || seatsIn(e) > 0 ? openSheet(e) : void admit(e, 1)) : undefined}
    />
  );
  const waiting = counts.guests - counts.guestsIn;
  const filters: [Show, string, number][] = [
    ["all", counts.guests ? t.doorAll : t.seatGuestsN(0), counts.guests],
    ["waiting", counts.guests && !waiting ? t.doorAllIn : t.doorWaiting, waiting],
    ["in", counts.guestsIn ? t.doorIn : t.doorNoneIn, counts.guestsIn],
  ];

  return (
    <main className="page sx-doorphone">
      <div className="sx-doorhead">
        <h1 className="title">{t.doorTitle}</h1>
        {choice.pickers}
        <a className="iconbtn" href={`/e/${eventId}/door/print`} aria-label={t.doorPrintNav} title={t.doorPrintNav} onClick={linkClick}>
          <Icon name="print" />
        </a>
      </div>
      <label className="search sx-doorsearch">
        <Icon name="search" />
        <input
          ref={search}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t.doorSearch}
          aria-label={t.doorSearchLabel}
          inputMode="search"
          autoFocus
        />
        {q && (
          <button
            type="button"
            aria-label={t.doorSearchClear}
            onClick={() => {
              setQ("");
              search.current?.focus();
            }}
          >
            <Icon name="x" />
          </button>
        )}
      </label>
      {readOnly && <Notice tone="info">{t.hallErr.event_closed}</Notice>}
      {canTick && undo && unconfirmed && (
        <Notice tone="err">
          {t.doorUndoUnknown(fullName(unconfirmed), seatsIn(unconfirmed))}
          <div className="row-actions">
            <button type="button" className="btn small" disabled={!!busy} onClick={() => void takeBack(undo.before, undo.version)}>
              {t.retry}
            </button>
            <button type="button" className="link" onClick={() => setUndo(null)}>
              {t.close}
            </button>
          </div>
        </Notice>
      )}
      {!d ? (
        door.query.isError ? (
          <ErrorBox what={t.loadWhat.door} onRetry={() => void Promise.all([choice.halls.refetch(), door.query.refetch()])} />
        ) : (
          <Loading />
        )
      ) : (
        <>
          <div className="sx-doorbar">
            <div className="progress">
              <i style={{ width: `${counts.seats ? Math.round((counts.seatsIn / counts.seats) * 100) : 0}%` }} />
            </div>
            <SepLine
              parts={[
                <b>{counts.seats ? t.doorSeatsInOf(counts.seatsIn, counts.seats) : t.seatCount(0)}</b>,
                <LiveLine at={d.readAt} failed={liveFailed(door.query)} />,
              ]}
            />
          </div>
          <div className="seg sx-doorshow" role="group" aria-label={t.doorShow}>
            {filters.map(([key, label, n]) => (
              <button key={key} aria-pressed={show === key} onClick={() => setShow(key)}>
                {label}
                {n > 0 && <b>{n}</b>}
              </button>
            ))}
          </div>
          <ul className="sx-doorlist">
            {rows.slice(0, ROWS_DRAWN).map(row)}
            {narrowed && waitingRows.slice(0, NO_SEAT_ROWS_DRAWN).map(row)}
          </ul>
          {rows.length > ROWS_DRAWN && <p className="empty">{t.doorMore(rows.length - ROWS_DRAWN)}</p>}
          {narrowed
            ? rows.length + waitingRows.length === 0 && <p className="empty">{t.doorNoMatch}</p>
            : rows.length === 0 && <p className="empty">{t.doorEmpty}</p>}
          {narrowed && waitingRows.length > 0 && <p className="sx-note">{t.doorNoSeatNote}</p>}
          {!narrowed && waitingRows.length > 0 && (
            <>
              <h2 className="section-title">{t.doorNoSeatTitle}</h2>
              <p className="sx-note">{t.doorNoSeatNote}</p>
              <ul className="sx-doorlist">{waitingRows.slice(0, NO_SEAT_ROWS_DRAWN).map(row)}</ul>
            </>
          )}
        </>
      )}
      {canTick && asked && (
        <AdmitSheet key={asked.guestId} e={asked} busy={busy === asked.guestId} onAdmit={admit} onClose={() => setAsk(null)} />
      )}
      {toast.node}
    </main>
  );
}

function DoorRow({ e, d, busy, onTick }: { e: DoorEntry; d: DoorList; busy: boolean; onTick?: () => void }) {
  const zone = d.zones.find((z) => z.id === e.zoneId);
  const place = zoneLabel(e, zone, d.hall);
  const here = seatsIn(e);
  return (
    <li className={`sx-doorrow${here ? " in" : ""}`} data-guest={e.guestId}>
      {e.photoUrl && <Avatar name={e.name} photoUrl={e.photoUrl} size={48} />}
      <div className="who">
        <b>{fullName(e)}</b>
        {e.position && <small>{e.position}</small>}
        <small>
          <CatDot color={d.types.find((x) => x.id === e.typeId)?.color} />
          {zone?.label && `${typedText(zone.label)} · `}
          {zone ? placeText({ name: place, tableNo: zone.tableNo }, e.seatNos, cardWords()) : place}
          {e.seats > 1 && ` ${`· ${t.seatsN(e.seats)}`.replaceAll(" ", "\u00a0")}`}
          {e.last4 && (
            <span className="ph" dir="ltr">
              •••• {e.last4}
            </span>
          )}
        </small>
      </div>
      {onTick && (
        <button
          className={`sx-in${here ? " on" : ""}`}
          disabled={busy}
          onClick={onTick}
          aria-label={here ? t.doorChange(fullName(e)) : t.doorAdmit(fullName(e))}
        >
          {here > 0 && <Icon name="check" size={20} />}
          {!here ? t.doorIn : here < e.seats ? `${here}/${e.seats}` : e.arrival?.at ? fmtTime(e.arrival.at) : t.doorIn}
        </button>
      )}
    </li>
  );
}

function AdmitSheet({
  e,
  busy,
  onAdmit,
  onClose,
}: {
  e: DoorEntry;
  busy: boolean;
  onAdmit: (e: DoorEntry, seats: number) => Promise<void>;
  onClose: () => void;
}) {
  const already = seatsIn(e);
  const left = Math.max(0, e.seats - already);
  const [part, setPart] = useState(Math.max(1, left));
  const now = Math.min(part, Math.max(1, left));
  return (
    <Sheet title={fullName(e)} onClose={onClose}>
      {already > 0 && (
        <p className="sub sx-doorsofar">
          <Icon name="check" size={16} />
          {t.doorInNow(already, e.seats)}
        </p>
      )}
      {left > 0 && (
        <>
          <p className="sub">{already > 0 ? t.doorLeftAsk(left) : t.doorHowMany(e.seats)}</p>
          <div className="stepper sx-center">
            <button onClick={() => setPart(now - 1)} disabled={now <= 1} aria-label={t.fewer}>
              <Icon name="minus" />
            </button>
            <output aria-live="polite">{now}</output>
            <button onClick={() => setPart(now + 1)} disabled={now >= left} aria-label={t.more}>
              <Icon name="plus" />
            </button>
          </div>
          <div className="row-actions">
            <button className="btn primary block" disabled={busy} onClick={() => void onAdmit(e, arrivalTotal(already, now, e.seats))}>
              {t.doorAdmitN(now)}
            </button>
          </div>
        </>
      )}
      {already > 0 && (
        <div className="row-actions">
          <button className="btn block" disabled={busy} onClick={() => void onAdmit(e, 0)}>
            {t.doorTakeBack}
          </button>
        </div>
      )}
    </Sheet>
  );
}
