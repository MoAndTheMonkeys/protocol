import { useState, type CSSProperties, type DragEvent } from "react";
import { t } from "../../strings.ts";
import { seatText, type BoardZone, type Place } from "../../lib/seating.ts";
import { NEUTRAL_DOT } from "./bits.tsx";

const MOST_SEATS_AS_DOTS = 24;
const NAMES_SHOWN = 24;

function Fill({ z }: { z: BoardZone }) {
  const { held, gaps, over } = z.usage;
  if (Math.max(z.seats, held) > MOST_SEATS_AS_DOTS)
    return (
      <div className={`progress${over ? " over" : ""}`}>
        <i style={{ width: `${Math.min(100, Math.round((held / Math.max(1, z.seats)) * 100))}%` }} />
      </div>
    );
  const kind = (i: number) => (i >= z.seats ? "over" : i >= held ? "" : i >= held - gaps ? "gap" : "on");
  return (
    <div className="sx-dots" aria-hidden="true">
      {Array.from({ length: Math.max(z.seats, held) }, (_, i) => (
        <i key={i} className={kind(i)} />
      ))}
    </div>
  );
}

export function ZoneHead({ z, name, badge }: { z: BoardZone; name: string; badge: boolean }) {
  const { over, free, held, gaps } = z.usage;
  return (
    <div className="sx-zhead">
      <div className="top">
        <b>
          {z.tableNo !== null && badge && (
            <i className="sx-tno" dir="ltr">
              {z.tableNo}
            </i>
          )}
          <span className="zn">{name}</span>
        </b>
        <span className={over ? "over" : free === 0 ? "full" : ""}>
          {over ? t.seatOver(over) : free === 0 ? t.seatFull : t.seatLeft(free)}
        </span>
      </div>
      <Fill z={z} />
      <small>
        {[t.seatHeldOf(held, z.seats), z.numbering && t.seatNumbered, gaps && t.seatGapSeats(gaps)].filter(Boolean).join(" · ")}
      </small>
    </div>
  );
}

function NameChip({ p, color, chosen, onOpen }: { p: Place; color: string; chosen: boolean; onOpen?: () => void }) {
  return (
    <button
      className={`sx-name${p.gap ? " gap" : ""}${chosen ? " sel" : ""}`}
      style={{ "--c": color } as CSSProperties}
      onClick={(e) => {
        if (!onOpen) return;
        e.stopPropagation();
        onOpen();
      }}
    >
      <span className="sx-name-line">
        {p.gap ? (
          <>
            <span className="gaplbl">{t.seatGap}</span>
            <s>{p.guest.name}</s>
          </>
        ) : (
          <>
            <i aria-hidden="true" />
            <span>{p.guest.name}</span>
          </>
        )}
        {p.guest.seats > 1 && <em>×{p.guest.seats}</em>}
      </span>
      {p.seatNos.length > 0 && <small className="sx-sn">{seatText(p.seatNos)}</small>}
    </button>
  );
}

export function ZoneBlock({
  z,
  name,
  badge,
  list,
  chosen,
  colorOf,
  onOpen,
  onPlace,
  onDropIds,
}: {
  z: BoardZone;
  name: string;
  badge: boolean;
  list: Place[];
  chosen: string[];
  colorOf: (typeId: string | null) => string | null;
  onOpen: (id: string) => void;
  onPlace?: () => void;
  onDropIds: (ids: string[]) => void;
}) {
  const [all, setAll] = useState(false);
  const mark = (e: DragEvent<HTMLElement>, on: boolean) => {
    e.preventDefault();
    e.currentTarget.classList.toggle("drop", on);
  };
  const target = onPlace && {
    role: "button",
    tabIndex: 0,
    "aria-label": t.seatPlaceIn(name),
    onClick: onPlace,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      onPlace();
    },
  };
  return (
    <div
      className={`sx-zone${z.tableNo !== null ? " sx-table" : ""}${onPlace ? " target" : ""}${z.usage.over ? " isover" : ""}`}
      data-zone={z.id}
      data-table={z.tableNo ?? undefined}
      onDragOver={(e) => mark(e, true)}
      onDragLeave={(e) => mark(e, false)}
      onDrop={(e) => {
        mark(e, false);
        onDropIds(e.dataTransfer.getData("text/plain").split(",").filter(Boolean));
      }}
      {...target}
    >
      <ZoneHead z={z} name={name} badge={badge} />
      {list.length > 0 && (
        <ul className="sx-names">
          {(all ? list : list.slice(0, NAMES_SHOWN)).map((p) => (
            <li key={p.guestId}>
              <NameChip
                p={p}
                color={colorOf(p.guest.typeId) ?? NEUTRAL_DOT}
                chosen={chosen.includes(p.guestId)}
                onOpen={onPlace ? undefined : () => onOpen(p.guestId)}
              />
            </li>
          ))}
        </ul>
      )}
      {list.length > NAMES_SHOWN && !onPlace && (
        <button className="link" onClick={() => setAll(!all)}>
          {all ? t.seatFewer : t.seatAllNames(list.length)}
        </button>
      )}
    </div>
  );
}
