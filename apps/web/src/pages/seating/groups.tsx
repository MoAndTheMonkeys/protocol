import { Fragment, type ReactNode } from "react";
import { t } from "../../strings.ts";
import { typedText, zoneGroups, zoneTitle, type Hall, type Zone } from "../../lib/seating.ts";

export function ZoneGroups<Z extends Zone>({ zones, children }: { zones: readonly Z[]; children: (z: Z) => ReactNode }) {
  return zoneGroups(zones, t.tablesNoLabel).map((group, i) => (
    <div key={i} className="sx-tgroup">
      {group.heading && <h3 className="sx-tglabel">{typedText(group.heading)}</h3>}
      {group.zones.map((z) => (
        <Fragment key={z.id}>{children(z)}</Fragment>
      ))}
    </div>
  ));
}

export function MoveList<Z extends Zone>({
  hall,
  zones,
  chosen,
  room,
  onPick,
}: {
  hall: Hall;
  zones: readonly Z[];
  chosen?: string;
  room: (z: Z) => { text: string; over: boolean } | null;
  onPick: (z: Z) => void;
}) {
  return zoneGroups(zones, t.tablesNoLabel).map((group, i) => (
    <div key={i} className="sx-movegroup" role="group" aria-label={group.heading ? typedText(group.heading) : undefined}>
      {group.heading && <h4 className="sx-tglabel">{typedText(group.heading)}</h4>}
      <div className="sx-movegrid">
        {group.zones.map((z) => {
          const free = room(z);
          return (
            <button
              key={z.id}
              type="button"
              className="btn small"
              aria-pressed={chosen === undefined ? undefined : chosen === z.id}
              data-move={z.id}
              onClick={() => onPick(z)}
            >
              {zoneTitle(z, hall)}
              {free && <small className={free.over ? "over" : undefined}>{free.text}</small>}
            </button>
          );
        })}
      </div>
    </div>
  ));
}
