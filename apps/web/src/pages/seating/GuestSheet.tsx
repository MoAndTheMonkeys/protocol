import type { GuestType } from "@protocol/domain";
import { t } from "../../strings.ts";
import { isEn, typeName } from "../../lib/i18n.ts";
import { placeText, seatText, typedText, zoneTitle, type BoardHall, type BoardZone, type Place } from "../../lib/seating.ts";
import { Notice } from "../../kit.tsx";
import { Icon, SepLine, Sheet } from "../../ui.tsx";
import { Avatar, CatDot, fullName } from "./bits.tsx";
import { MoveList } from "./groups.tsx";

function whereText(zone: BoardZone, hall: BoardHall | undefined, seatNos: string[]) {
  const name = zoneTitle(zone, hall);
  if (zone.tableNo !== null) return placeText({ name, tableNo: zone.tableNo }, seatNos, t.cardWords[isEn ? "en" : "ar"]);
  return seatNos.length ? `${name} · ${t.seatNos} ${seatText(seatNos)}` : name;
}

export function GuestSheet({
  p,
  type,
  zone,
  hallOfZone,
  hall,
  actions,
  onClose,
}: {
  p: Place;
  type: GuestType | undefined;
  zone: BoardZone | undefined;
  hallOfZone: BoardHall | undefined;
  hall: BoardHall;
  actions: { move: (z: BoardZone) => void; fill: () => void; takeOff: () => void } | null;
  onClose: () => void;
}) {
  const { guest, arrival } = p;
  return (
    <Sheet title={fullName(guest)} onClose={onClose}>
      <div className="sx-person">
        <Avatar name={guest.name} color={type?.color} photoUrl={p.photoUrl} size={96} />
        <div>
          {guest.position && <b>{guest.position}</b>}
          <SepLine
            as="div"
            parts={[
              type && (
                <>
                  <CatDot color={type.color} />
                  {typeName(type)}
                </>
              ),
              t.seatsN(guest.seats),
            ]}
          />
          {zone && <SepLine as="div" parts={[zone.label && typedText(zone.label), whereText(zone, hallOfZone, p.seatNos)]} />}
          {arrival && arrival.seats > 0 && (
            <div className="sx-arrived">
              <Icon name="check" size={14} />
              {t.doorInOf(arrival.seats, guest.seats)}
            </div>
          )}
        </div>
      </div>
      {p.gap && <Notice tone="warn">{guest.deleted ? t.seatGapDeleted(guest.seats) : t.seatGapDeclined(guest.seats)}</Notice>}
      {actions && p.gap && (
        <div className="row-actions">
          <button className="btn primary" onClick={actions.fill}>
            {t.seatFillGap}
          </button>
          <button className="btn" onClick={actions.takeOff}>
            {t.seatFreeSeats}
          </button>
        </div>
      )}
      {actions && !p.gap && (
        <>
          <p className="lbl">{t.seatMoveTo}</p>
          <MoveList
            hall={hall}
            zones={hall.zones.filter((z) => z.id !== p.zoneId)}
            room={({ usage: u }) => ({
              text: u.over ? t.seatOver(u.over) : u.free <= 0 ? t.seatFull : t.seatLeft(u.free),
              over: u.free < guest.seats,
            })}
            onPick={actions.move}
          />
          <div className="row-actions">
            <button className="btn" onClick={actions.takeOff}>
              {t.seatTakeOff}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
