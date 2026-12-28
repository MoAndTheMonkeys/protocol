import { useEffect, useState, type ReactNode } from "react";
import { can, isReadOnlyEvent } from "@protocol/domain";
import { t } from "../../strings.ts";
import { useEvent, type Me } from "../../lib/data.ts";
import { evName, pick } from "../../lib/i18n.ts";
import { linkClick, useTitle } from "../../lib/router.ts";
import { namedByNumber, rememberedSession, rememberSession, useBoard, zoneTitle, type Board } from "../../lib/seating.ts";
import { Notice, PageHead } from "../../kit.tsx";
import { EventUnavailable, Icon, isNotFound, Kpi, PageError, PageLoading, type IconName } from "../../ui.tsx";
import { LiveLine, liveFailed, Pick } from "./bits.tsx";
import { BoardView } from "./BoardView.tsx";
import { ZoneGroups } from "./groups.tsx";
import { ZoneHead } from "./zones.tsx";

function HeadLink({ href, icon, label }: { href: string; icon: IconName; label: string }) {
  return (
    <a className="btn small" href={href} onClick={linkClick}>
      <Icon name={icon} />
      <span>{label}</span>
    </a>
  );
}

export function Seating({ eventId, me }: { eventId: string; me: Me }) {
  const role = me.role!;
  const ev = useEvent(eventId);
  const sessions = ev.data?.sessions ?? [];
  const [sessionId, setSessionId] = useState(() => rememberedSession(eventId));
  const session = (sessions.find((x) => x.id === sessionId) ?? sessions[0])?.id ?? null;
  const board = useBoard(eventId, session, Boolean(ev.data));
  useTitle(`${t.seatTitle}: ${evName(ev.data)}`);
  useEffect(() => {
    if (session) rememberSession(eventId, session);
  }, [eventId, session]);

  if (ev.isLoading || (board.query.isLoading && !board.query.data)) return <PageLoading />;
  if (isNotFound(ev.error, board.query.error)) return <EventUnavailable />;
  if (!ev.data || !board.query.data)
    return (
      <PageError
        title={t.seatTitle}
        what={t.loadWhat.seating}
        onRetry={() => {
          void ev.refetch();
          void board.query.refetch();
        }}
      />
    );
  const b = board.query.data;
  const writable = !isReadOnlyEvent(b.event.status);
  const canSetUp = can(role, "venue.manage");
  const head = (
    <>
      <PageHead
        title={t.seatTitle}
        parts={[<LiveLine at={b.syncedAt} failed={liveFailed(board.query)} />]}
        actions={
          <div className="sx-actions">
            {canSetUp && (
              <HeadLink href={`/e/${eventId}/halls`} icon="building" label={t.hallsNav(b.halls.some((h) => h.tableWord !== null))} />
            )}
            {can(role, "door.read") && <HeadLink href={`/e/${eventId}/door/print`} icon="print" label={t.doorPrintNav} />}
          </div>
        }
      />
      {!writable && <Notice tone="info">{t.seatReadOnly}</Notice>}
    </>
  );
  const sessionPick = sessions.length > 1 && (
    <Pick label={t.seatSession} value={session!} onPick={setSessionId} options={sessions.map((x) => [x.id, x.name])} />
  );
  if (b.halls.length > 0 && can(role, "seating.read"))
    return (
      <BoardView
        key={session ?? "none"}
        eventId={eventId}
        b={b}
        board={board}
        session={session}
        types={ev.data.types}
        canPlace={can(role, "seating.place") && writable}
        head={head}
        sessionPick={sessionPick}
      />
    );
  return (
    <main className="page wide sx-seat">
      {head}
      {sessionPick}
      {b.halls.length > 0 ? <Totals b={b} /> : <NoHalls addHref={writable && canSetUp ? `/e/${eventId}/halls` : null} />}
    </main>
  );
}

function NoHalls({ addHref }: { addHref: string | null }): ReactNode {
  return (
    <>
      <p className="empty">{t.seatNoHalls}</p>
      {addHref && (
        <div className="row-actions">
          <a className="btn primary" href={addHref} onClick={linkClick}>
            <Icon name="plus" />
            {t.hallAdd}
          </a>
        </div>
      )}
    </>
  );
}

function Totals({ b }: { b: Board }) {
  const { capacity, held, guests, free, arrived } = b.totals;
  return (
    <>
      <div className="kpis sx-totals">
        <Kpi label={t.seatTotalSeats} value={capacity} />
        <Kpi label={t.seatTotalHeld} value={held} note={t.seatGuestsN(guests)} />
        <Kpi label={t.seatTotalFree} value={free < 0 ? <span className="over">{free}</span> : free} />
        <Kpi label={t.seatTotalArrived} value={arrived} />
      </div>
      {b.halls.map((h) => (
        <section key={h.id}>
          <h2 className="section-title">
            {pick(h.name, h.nameEn)}{" "}
            <span className={`sx-n${h.usage.over ? " over" : ""}`} dir="ltr">
              {h.usage.held}/{h.usage.capacity}
            </span>
          </h2>
          <div className={`sx-blocks${h.tableWord !== null ? " tables" : ""}`}>
            <ZoneGroups zones={h.zones}>
              {(z) => (
                <div className={`sx-zone${z.usage.over ? " isover" : ""}`}>
                  <ZoneHead z={z} name={zoneTitle(z, h)} badge={!namedByNumber(z, h)} />
                </div>
              )}
            </ZoneGroups>
          </div>
        </section>
      ))}
    </>
  );
}
