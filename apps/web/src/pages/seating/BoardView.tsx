import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { GuestType } from "@protocol/domain";
import { t } from "../../strings.ts";
import { useGuests } from "../../lib/data.ts";
import { pick, typeName } from "../../lib/i18n.ts";
import { namedByNumber, seatByCategory, zoneTitle, type Board, type BoardZone, type SeatPlan, type useBoard } from "../../lib/seating.ts";
import { ConfirmSheet, Notice, useAction } from "../../kit.tsx";
import { Icon, Sheet } from "../../ui.tsx";
import { CatDot, fullName, NEUTRAL_DOT, useWide } from "./bits.tsx";
import { ZoneGroups } from "./groups.tsx";
import { GuestSheet } from "./GuestSheet.tsx";
import { FRESH_FILTER, Picker, type PickFilter } from "./Picker.tsx";
import { NOT_SEATED, usePlacing, type Seated } from "./usePlacing.ts";
import { ZoneBlock } from "./zones.tsx";

const TRAY_NAMES = 40;
const wordsOf = (h: { tableWord: string | null; tableWordEn: string | null } | undefined) =>
  h && h.tableWord !== null ? t.tw(h.tableWord, h.tableWordEn) : null;

export function BoardView({
  eventId,
  b,
  board,
  session,
  types,
  canPlace,
  head,
  sessionPick,
}: {
  eventId: string;
  b: Board;
  board: ReturnType<typeof useBoard>;
  session: string | null;
  types: GuestType[];
  canPlace: boolean;
  head: ReactNode;
  sessionPick: ReactNode;
}) {
  const wide = useWide();
  const guests = useGuests(canPlace ? eventId : null);
  const hallKey = `protocol:seatHall:${eventId}`;
  const [hallId, setHallId] = useState(() => sessionStorage.getItem(hallKey));
  const hall = b.halls.find((h) => h.id === hallId) ?? b.halls[0]!;
  useEffect(() => sessionStorage.setItem(hallKey, hall.id), [hallKey, hall.id]);
  const [chosen, setChosen] = useState<Seated[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [target, setTarget] = useState<{ zone: BoardZone; replace: string } | null>(null);
  const [plan, setPlan] = useState<SeatPlan<BoardZone> | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState<PickFilter>(FRESH_FILTER);
  const planAct = useAction();
  const letGo = () => {
    setChosen([]);
    setPlacing(false);
    setTarget(null);
    setListOpen(false);
    setPlan(null);
  };
  const guestById = useMemo(() => new Map(guests.guests.map((g) => [g.id, g])), [guests.guests]);
  const { places } = b;
  const sel = chosen.map((x) => x.guestId);
  const asChosen = (ids: string[]) =>
    ids.map((guestId) => chosen.find((x) => x.guestId === guestId) ?? { guestId, version: places[guestId]?.version ?? NOT_SEATED });
  const setSel = (ids: string[]) => setChosen(asChosen(ids));
  const hallOf = (z: { hallId: string }) => b.halls.find((h) => h.id === z.hallId);
  const zoneName = (z: BoardZone) => zoneTitle(z, hallOf(z));
  const seats = usePlacing({ eventId, sessionId: session, board, places, guestById, canPlace, nameOf: zoneName, onPlaced: letGo });
  const { pending, setPending } = seats;
  useEffect(() => {
    if (canPlace) return;
    setPending(null);
    letGo();
  }, [canPlace, setPending]);

  const typeOf = (typeId: string | null) => types.find((x) => x.id === typeId);
  const colorOf = (typeId: string | null) => typeOf(typeId)?.color ?? null;
  const allZones = b.halls.flatMap((h) => h.zones);
  const zoneById = (id: string | undefined) => allZones.find((z) => z.id === id);
  const w = wordsOf(hall);
  const inZone = (zoneId: string) =>
    Object.values(places)
      .filter((p) => p.zoneId === zoneId)
      .sort(
        (a, c) =>
          (a.seatNos[0] ?? "").localeCompare(c.seatNos[0] ?? "", "en", { numeric: true }) || a.guest.name.localeCompare(c.guest.name, "ar"),
      );
  const gapCount = hall.zones.reduce((n, z) => n + inZone(z.id).filter((p) => p.gap).length, 0);

  const q = f.q.trim().toLowerCase();
  const thisSession = guests.guests
    .filter((g) => g.status !== "declined" && (!session || !g.sessionId || g.sessionId === session))
    .sort((a, c) => c.stars - a.stars || a.name.localeCompare(c.name, "ar"));
  const waiting = thisSession.filter((g) => g.status === "confirmed" && !places[g.id]);
  const candidates = thisSession.filter(
    (g) =>
      (f.status === "all" || g.status === "confirmed") &&
      (f.type === "all" || g.typeId === f.type) &&
      g.stars >= f.stars &&
      (!f.unplaced || !places[g.id]) &&
      (!q || fullName(g).toLowerCase().includes(q) || (g.position ?? "").toLowerCase().includes(q)),
  );
  const suggested = canPlace && !target ? seatByCategory(waiting, allZones) : [];
  const suggestedGuests = suggested.reduce((n, x) => n + x.ids.length, 0);

  const active = canPlace && (placing || (wide && sel.length > 0));
  const placeInto = (zone: BoardZone) => seats.tryPlace(chosen, zone, target?.zone.id === zone.id ? target.replace : undefined);
  const footer = target
    ? { label: t.seatPlaceIn(zoneName(target.zone)), run: () => seats.tryPlace(chosen, target.zone, target.replace) }
    : {
        label: sel.length ? t.seatPutOn(sel.length, seats.seatsOfAll(sel)) : t.seatSelectSome,
        run: () => {
          setListOpen(false);
          setPlacing(true);
        },
      };
  const listTitle = target ? t.seatFillIn(zoneName(target.zone)) : wide ? t.seatToPlace : t.seatPlaceGuests;
  const picker = canPlace && (
    <Picker
      f={f}
      setF={setF}
      candidates={candidates}
      sel={sel}
      setSel={setSel}
      types={types}
      placeNameOf={(id) => {
        const zone = zoneById(places[id]?.zoneId);
        return zone ? zoneName(zone) : null;
      }}
      draggable={wide}
      loading={guests.query.isLoading}
      top={
        suggestedGuests > 0 && (
          <button className="btn small block sx-suggest" onClick={() => setPlan(suggested)}>
            <Icon name="spark" size={18} />
            {t.seatSuggest(suggestedGuests)}
          </button>
        )
      }
      place={!wide || target ? { ...footer, disabled: !sel.length || seats.busy } : undefined}
    />
  );
  const opened = open ? places[open] : undefined;
  const openedZone = zoneById(opened?.zoneId);

  return (
    <main className={`page wide sx-seat${canPlace && !wide ? " withfab" : ""}`}>
      {head}
      <div className="sx-where">
        {sessionPick}
        <div className="sx-halls" role="group" aria-label={t.seatHall}>
          {b.halls.map((x) => (
            <button key={x.id} aria-pressed={hall.id === x.id} onClick={() => setHallId(x.id)}>
              <span>{pick(x.name, x.nameEn)}</span>
              <b className={`sx-n${x.usage.over || x.usage.overZones.length ? " over" : ""}`} dir="ltr">
                {x.usage.held}/{x.usage.capacity}
              </b>
            </button>
          ))}
        </div>
      </div>

      {hall.zones
        .filter((z) => z.usage.over > 0)
        .map((z) => (
          <Notice key={z.id} tone="err">
            <b>{t.seatOverTitle}</b> {t.seatOverLine(zoneName(z), z.usage.held, z.seats, z.usage.over, w)}
          </Notice>
        ))}
      {hall.usage.zonesOverHall && <Notice tone="warn">{t.seatZonesOverHall(hall.usage.zoneSeats, hall.seats)}</Notice>}
      {gapCount > 0 && <Notice tone="warn">{t.seatGapsLine(gapCount, canPlace)}</Notice>}

      <div className={wide && canPlace ? "sx-split" : undefined}>
        {wide && canPlace && (
          <aside className="sx-pickpanel card">
            <h2 className="section-title">
              {listTitle}
              {target && (
                <button className="link" onClick={() => setTarget(null)}>
                  {t.cancel}
                </button>
              )}
            </h2>
            {picker}
          </aside>
        )}
        <section aria-label={t.seatBoard}>
          {active && (
            <div className="sx-placebar" role="status">
              <span>{(wide ? t.seatDragHint : t.seatTapZone)(sel.length, seats.seatsOfAll(sel), w)}</span>
              <button className="btn small" onClick={letGo}>
                {t.cancel}
              </button>
            </div>
          )}
          <div className={`sx-blocks${hall.tableWord !== null ? " tables" : ""}`}>
            <ZoneGroups zones={hall.zones}>
              {(z) => (
                <ZoneBlock
                  z={z}
                  name={zoneName(z)}
                  badge={!namedByNumber(z, hall)}
                  list={inZone(z.id)}
                  chosen={sel}
                  colorOf={colorOf}
                  onOpen={setOpen}
                  onPlace={active ? () => placeInto(z) : undefined}
                  onDropIds={(ids) => seats.tryPlace(asChosen(ids), z)}
                />
              )}
            </ZoneGroups>
            {hall.zones.length === 0 && <p className="empty">{t.seatNoZones(w)}</p>}
          </div>
          <div className="sx-legend" aria-label={t.seatLegend}>
            {types.map((c) => (
              <span key={c.id}>
                <CatDot color={c.color} />
                {typeName(c)}
              </span>
            ))}
            <span>
              <i className="sx-dot gapk" aria-hidden="true" />
              {t.seatGapKey}
            </span>
          </div>
        </section>
      </div>

      {canPlace && !wide && !placing && (
        <div className="sx-tray">
          <div className="sx-fabbar">
            <button className="btn primary" aria-label={t.seatPlaceGuests} onClick={() => setListOpen(true)}>
              {t.seatNotPlaced} <span className="sx-count">{waiting.length}</span>
            </button>
          </div>
          <div className="sx-traynames" role="group" aria-label={t.seatToPlace}>
            {waiting.slice(0, TRAY_NAMES).map((g) => (
              <button
                key={g.id}
                className="sx-name"
                style={{ "--c": colorOf(g.typeId) ?? NEUTRAL_DOT } as CSSProperties}
                onClick={() => {
                  setSel([g.id]);
                  setPlacing(true);
                }}
              >
                <span className="sx-name-line">
                  <i aria-hidden="true" />
                  <span>{g.name}</span>
                  {g.seats > 1 && <em>×{g.seats}</em>}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      {listOpen && !wide && canPlace && (
        <Sheet
          title={listTitle}
          onClose={() => {
            setListOpen(false);
            setTarget(null);
          }}
        >
          {picker}
        </Sheet>
      )}
      {canPlace && plan && (
        <ConfirmSheet
          title={t.seatSuggestTitle}
          text={t.seatSuggestAsk}
          confirm={t.seatSuggestDo(plan.reduce((n, x) => n + x.ids.length, 0))}
          act={planAct}
          onConfirm={() => seats.placeAll(plan).then(() => setPlan(null))}
          onClose={() => setPlan(null)}
        >
          <ul className="sx-plan">
            {plan.map(({ zone, ids, seats: taken }) => (
              <li key={zone.id}>
                <b>{b.halls.length > 1 ? `${pick(hallOf(zone)!.name, hallOf(zone)!.nameEn)} · ${zoneName(zone)}` : zoneName(zone)}</b>
                <span>
                  {t.seatGuestsN(ids.length)} · {t.seatCount(taken)}
                </span>
              </li>
            ))}
          </ul>
          {waiting.length > suggestedGuests && <p className="sx-note">{t.seatSuggestLeft(waiting.length - suggestedGuests)}</p>}
        </ConfirmSheet>
      )}
      {canPlace && pending && (
        <Sheet title={t.seatOverTitle} onClose={() => setPending(null)}>
          <p className="sub">
            {t.seatOverAsk(zoneName(pending.zone), pending.free, pending.need, pending.over, wordsOf(hallOf(pending.zone)))}
          </p>
          <div className="row-actions">
            <button className="btn danger" disabled={seats.busy} onClick={() => void seats.commit(pending, true)}>
              {t.seatPlaceAnyway(pending.over)}
            </button>
            <button className="btn" onClick={() => setPending(null)}>
              {t.seatChooseOther(wordsOf(hallOf(pending.zone)))}
            </button>
          </div>
        </Sheet>
      )}
      {opened && (
        <GuestSheet
          p={opened}
          type={typeOf(opened.guest.typeId)}
          zone={openedZone}
          hallOfZone={openedZone && hallOf(openedZone)}
          hall={hall}
          onClose={() => setOpen(null)}
          actions={
            canPlace
              ? {
                  move: (z) => {
                    setOpen(null);
                    seats.tryPlace([{ guestId: opened.guestId, version: opened.version }], z);
                  },
                  fill: () => {
                    setTarget({ zone: openedZone!, replace: opened.guestId });
                    setOpen(null);
                    setSel([]);
                    setF({ ...f, unplaced: true });
                    setListOpen(true);
                  },
                  takeOff: () => {
                    setOpen(null);
                    void seats.unplace(opened);
                  },
                }
              : null
          }
        />
      )}
      {seats.toast}
    </main>
  );
}
