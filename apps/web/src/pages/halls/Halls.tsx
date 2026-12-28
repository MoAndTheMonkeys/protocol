import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { isReadOnlyEvent } from "@protocol/domain";
import { t } from "../../strings.ts";
import type { TableWords } from "../../strings-seating-common.ts";
import { api, ApiError } from "../../lib/api.ts";
import { useEvent } from "../../lib/data.ts";
import { evName } from "../../lib/i18n.ts";
import { linkClick, useTitle } from "../../lib/router.ts";
import { rememberedSession, useBoard, useHalls, zoneTitle, type BoardHall, type HallWithZones, type Zone } from "../../lib/seating.ts";
import { ConfirmSheet, Notice, PageHead, useAction } from "../../kit.tsx";
import { EventUnavailable, Icon, isNotFound, PageError, PageLoading, useToast } from "../../ui.tsx";
import { DeleteSheet, type Removal } from "./DeleteSheet.tsx";
import { AskSheet, DeleteLink, GoneNote, OrderButtons } from "./fields.tsx";
import { HallEditor } from "./HallEditor.tsx";
import { NewHall } from "./NewHall.tsx";
import { TablesPanel } from "./TablesPanel.tsx";
import {
  codeOf,
  deletePlace,
  errText,
  hallLine,
  hallName,
  isStale,
  placeOf,
  VenueContext,
  type Ask,
  type Place,
  type Send,
  type Venue,
} from "./venue.ts";
import { NewZone, ZoneEditor } from "./ZoneEditor.tsx";
import "../../styles-halls.css";

type Kept = { kind: "hall"; item: HallWithZones; at: number } | { kind: "zone"; item: Zone; at: number };

function lostFrom(before: HallWithZones[], now: HallWithZones[], openId: string | null): Kept[] {
  const open = before.find((h) => h.id === openId);
  if (!open) return [];
  const still = now.find((h) => h.id === open.id);
  if (!still) return [{ kind: "hall", item: open, at: before.indexOf(open) }];
  if (open.tableWord !== null) return [];
  return open.zones.flatMap((z, at): Kept[] => (still.zones.some((x) => x.id === z.id) ? [] : [{ kind: "zone", item: z, at }]));
}

function withKept<T>(list: readonly T[], kept: readonly { item: T; at: number }[]): T[] {
  const out = [...list];
  for (const k of [...kept].sort((a, b) => a.at - b.at)) out.splice(Math.min(k.at, out.length), 0, k.item);
  return out;
}

export function Halls({ eventId }: { eventId: string }) {
  const ev = useEvent(eventId);
  const halls = useHalls(eventId, { edit: true });
  const qc = useQueryClient();
  const toast = useToast();
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<Removal | null>(null);
  const [sure, setSure] = useState<Place | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [kept, setKept] = useState<Kept[]>([]);
  const [mine, setMine] = useState<ReadonlyMap<string, "sent" | "done">>(() => new Map());
  const deleteAct = useAction();
  const read = halls.data?.halls;
  const [lastRead, setLastRead] = useState(read);
  if (read !== lastRead) {
    setLastRead(read);
    if (openId === null && read?.length === 1) setOpenId(read[0]!.id);
    const lost = read && lastRead ? lostFrom(lastRead, read, openId) : [];
    if (lost.length) setKept([...kept, ...lost]);
  }
  const readOnly = isReadOnlyEvent(halls.data?.eventStatus);
  useEffect(() => {
    if (!readOnly) return;
    setAdding(false);
    setDeleting(null);
    setSure(null);
    setAsk(null);
  }, [readOnly]);
  const sessions = halls.data?.sessions ?? [];
  const session = sessions.find((x) => x.id === rememberedSession(eventId)) ?? sessions[0];
  const board = useBoard(eventId, session?.id ?? null, Boolean(halls.data));
  useTitle(`${t.hallsTitle}: ${evName(ev.data)}`);

  if (ev.isLoading || halls.isLoading) return <PageLoading />;
  if (isNotFound(ev.error, halls.error)) return <EventUnavailable />;
  if (!ev.data || !halls.data) return <PageError title={t.hallsTitle} what={t.loadWhat.halls} onRetry={() => void halls.refetch()} />;

  const list = halls.data.halls;
  const writable = !readOnly;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["halls", eventId] });
    void qc.invalidateQueries({ queryKey: ["board", eventId] });
  };
  const say = (text: string) => toast.show({ text });
  const done = (text: string) => {
    say(text);
    refresh();
  };
  const fail = (e: unknown, w?: TableWords | null) => {
    say(errText(e, w));
    if (isStale(e)) refresh();
  };
  const venue: Venue = { eventId, halls: list, sessions, types: ev.data.types, writable, done, fail, refresh, ask: setAsk };

  const deleteMine: Send = async (p, more) => {
    const id = placeOf(p).id;
    setMine((m) => (m.get(id) === "done" ? m : new Map(m).set(id, "sent")));
    try {
      await deletePlace(eventId, p, more);
      setMine((m) => new Map(m).set(id, "done"));
    } catch (e) {
      setMine((m) => (m.get(id) === "sent" ? new Map([...m].filter(([x]) => x !== id)) : m));
      throw e;
    }
  };
  const deleteFailed = (e: unknown) => (codeOf(e) === "not_found" ? refresh() : fail(e));
  const removeOwn = async (what: Place) => {
    try {
      await deleteMine(what);
      done(what.kind === "hall" ? t.hallDeleted : t.zoneDeleted);
    } catch (e) {
      if (e instanceof ApiError && (e.code === "hall_in_use" || e.code === "zone_in_use"))
        setDeleting({ ...what, guests: Number(e.body.guests) || 0 });
      else deleteFailed(e);
    }
    setSure(null);
  };
  const close = (id: string) => setKept((k) => k.filter((x) => x.item.id !== id && !(x.kind === "zone" && x.item.hallId === id)));
  const move = async (items: { id: string }[], i: number, d: -1 | 1, path: string) => {
    const ids = items.map((x) => x.id);
    [ids[i], ids[i + d]] = [ids[i + d]!, ids[i]!];
    try {
      await api(`/api/events/${eventId}/halls/${path}`, { method: "PUT", body: { ids } });
    } catch (e) {
      fail(e);
    }
    refresh();
  };
  const keptNow = kept.filter((k) => mine.get(k.item.id) !== "done");
  const keptHalls = keptNow.flatMap((k) => (k.kind === "hall" ? [k] : []));
  const sureName = sure && (sure.kind === "hall" ? hallName(sure.hall) : zoneTitle(sure.zone, null));

  return (
    <VenueContext value={venue}>
      <main className="page sx-halls-page">
        <a className="backlink" href={`/e/${eventId}/seating`} onClick={linkClick}>
          <Icon name="back" size={16} />
          {t.seatTitle}
        </a>
        <PageHead
          title={t.hallsTitle}
          parts={[
            sessions.length > 1 && list.length > 0 && `${t.seatSession}: ${session!.name}`,
            t.hallsSummary(
              list.length,
              list.reduce((n, h) => n + h.seats, 0),
            ),
          ]}
          actions={
            writable && (
              <button className="btn primary" onClick={() => setAdding(true)}>
                <Icon name="plus" />
                {t.hallAdd}
              </button>
            )
          }
        />
        {!writable && <Notice tone="info">{t.hallErr.event_closed}</Notice>}

        {withKept(list, keptHalls).map((h) => {
          const at = list.indexOf(h);
          const gone = at < 0;
          const open = gone || openId === h.id;
          const keptZones = keptNow.flatMap((k) => (k.kind === "zone" && k.item.hallId === h.id ? [k] : []));
          const zoneSeats = h.zones.reduce((n, z) => n + z.seats, 0);
          return (
            <section key={h.id} className="card sx-hallcard" data-hall={h.id}>
              <button className="sx-hallhead" aria-expanded={open} onClick={() => setOpenId(open ? "" : h.id)}>
                <span>
                  <b>{hallName(h)}</b>
                  <small>{hallLine(h)}</small>
                </span>
                <HallFill hall={board.query.data?.halls.find((x) => x.id === h.id)} />
                <Icon name="chev" />
              </button>
              {open && (
                <div className="sx-zones">
                  {gone && !mine.has(h.id) && <GoneNote text={t.hallGone} onClose={() => close(h.id)} />}
                  <HallEditor hall={h} locked={gone} />
                  {h.tableWord !== null && !gone && <TablesPanel hall={h} />}
                  {h.tableWord === null && zoneSeats > h.seats && <Notice tone="warn">{t.seatZonesOverHall(zoneSeats, h.seats)}</Notice>}
                  {h.tableWord === null &&
                    withKept(h.zones, keptZones).map((z) => {
                      const zi = h.zones.indexOf(z);
                      return (
                        <ZoneEditor
                          key={z.id}
                          zone={z}
                          locked={gone || zi < 0}
                          gone={zi < 0 && !gone && !mine.has(z.id) ? () => close(z.id) : undefined}
                          first={zi === 0}
                          last={zi === h.zones.length - 1}
                          onMove={(d) => void move(h.zones, zi, d, `${h.id}/zones/order`)}
                          onDelete={() => setSure({ kind: "zone", zone: z })}
                        />
                      );
                    })}
                  {writable && !gone && (
                    <>
                      {h.tableWord === null && <NewZone hallId={h.id} />}
                      {list.length > 1 && (
                        <OrderButtons first={at === 0} last={at === list.length - 1} onMove={(d) => void move(list, at, d, "order")} />
                      )}
                      <DeleteLink label={t.hallDelete} onClick={() => setSure({ kind: "hall", hall: h })} />
                    </>
                  )}
                </div>
              )}
            </section>
          );
        })}
        {list.length === 0 && (
          <div className="empty">
            <p className="sx-nohalls">{t.seatNoHalls}</p>
            <p>{t.hallsNote}</p>
          </div>
        )}

        {writable && adding && (
          <NewHall
            eventId={eventId}
            count={list.length}
            onClose={() => setAdding(false)}
            onSaved={(id) => {
              setAdding(false);
              setOpenId(id);
              done(t.hallAdded);
            }}
          />
        )}
        {writable && sure && (
          <ConfirmSheet
            title={t.deleteAskTitle(sureName!)}
            text={sure.kind === "hall" ? t.hallDeleteAsk(sureName!, hallLine(sure.hall)) : t.placeDeleteAsk(sureName!, sure.zone.seats)}
            confirm={sure.kind === "hall" ? t.hallDelete : t.zoneDelete}
            danger
            act={deleteAct}
            onConfirm={() => removeOwn(sure)}
            onClose={() => setSure(null)}
          />
        )}
        {writable && deleting && (
          <DeleteSheet
            what={deleting}
            send={deleteMine}
            onClose={() => setDeleting(null)}
            onDone={(msg) => {
              setDeleting(null);
              done(msg);
            }}
            onError={(e) => {
              setDeleting(null);
              deleteFailed(e);
            }}
          />
        )}
        {writable && ask && <AskSheet ask={ask} onClose={() => setAsk(null)} onDone={() => setAsk((cur) => (cur === ask ? null : cur))} />}
        {toast.node}
      </main>
    </VenueContext>
  );
}

function HallFill({ hall }: { hall: BoardHall | undefined }) {
  if (!hall) return null;
  const { held, capacity, over } = hall.usage;
  return (
    <span className="sx-hallfill">
      <span className={`progress${over ? " over" : ""}`}>
        <i style={{ width: `${Math.min(100, Math.round((held / Math.max(1, capacity)) * 100))}%` }} />
      </span>
      <em>{t.seatHeldOf(held, capacity)}</em>
    </span>
  );
}
