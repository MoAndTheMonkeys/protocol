import { useState, type ReactNode } from "react";
import type { Guest, GuestType } from "@protocol/domain";
import { t } from "../../strings.ts";
import { typeName } from "../../lib/i18n.ts";
import { Icon, Loading } from "../../ui.tsx";
import { CatDot, fullName, Pick } from "./bits.tsx";

export type PickFilter = { type: string; status: "confirmed" | "all"; stars: number; unplaced: boolean; q: string };
export const FRESH_FILTER: PickFilter = { type: "all", status: "confirmed", stars: 0, unplaced: true, q: "" };
const FIRST_ROWS = 60;
const MORE_ROWS = 100;
const DELEGATION_SEATS = 6;

export function Picker({
  f,
  setF,
  candidates,
  sel,
  setSel,
  types,
  placeNameOf,
  draggable,
  loading,
  top,
  place,
}: {
  f: PickFilter;
  setF: (f: PickFilter) => void;
  candidates: Guest[];
  sel: string[];
  setSel: (s: string[]) => void;
  types: GuestType[];
  placeNameOf: (guestId: string) => string | null;
  draggable: boolean;
  loading: boolean;
  top?: ReactNode;
  place?: { label: string; disabled: boolean; run: () => void };
}) {
  const [limit, setLimit] = useState(FIRST_ROWS);
  const set = (p: Partial<PickFilter>) => setF({ ...f, ...p });
  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
  const seats = candidates.reduce((n, g) => n + g.seats, 0);
  const allOn = sel.length > 0 && candidates.every((g) => sel.includes(g.id));
  return (
    <div className="sx-picker">
      {top}
      <label className="search">
        <Icon name="search" />
        <input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder={t.seatSearch} aria-label={t.seatSearch} />
      </label>
      <div className="filters">
        <Pick
          label={t.seatFilterType}
          value={f.type}
          onPick={(type) => set({ type })}
          options={[["all", t.seatAllTypes], ...types.map((c) => [c.id, typeName(c)] as const)]}
        />
        <Pick
          label={t.seatFilterStatus}
          value={f.status}
          onPick={(status) => set({ status })}
          options={[
            ["confirmed", t.seatConfirmedOnly],
            ["all", t.seatAnyStatus],
          ]}
        />
        <Pick
          label={t.stars}
          value={f.stars}
          onPick={(stars) => set({ stars })}
          options={[
            [0, t.seatAnyStars],
            [3, "★3+"],
            [4, "★4+"],
            [5, "★5"],
          ]}
        />
        <button className="chip" aria-pressed={f.unplaced} onClick={() => set({ unplaced: !f.unplaced })}>
          {t.seatNotPlaced}
        </button>
      </div>
      <div className="sx-pickcount">
        <span>
          {t.seatGuestsN(candidates.length)} · {t.seatCount(seats)}
        </span>
        {candidates.length > 0 && (
          <button className="link" onClick={() => setSel(allOn ? [] : candidates.map((g) => g.id))}>
            {allOn ? t.seatClearAll : t.seatSelectAll}
          </button>
        )}
      </div>
      {loading && <Loading />}
      <ul className="sx-picklist">
        {candidates.slice(0, limit).map((g) => {
          const at = placeNameOf(g.id);
          const on = sel.includes(g.id);
          return (
            <li key={g.id}>
              <label
                className={`sx-pick${on ? " on" : ""}`}
                draggable={draggable}
                onDragStart={(e) => {
                  if (!on) setSel([g.id]);
                  e.dataTransfer.setData("text/plain", (on ? sel : [g.id]).join(","));
                  e.dataTransfer.effectAllowed = "move";
                }}
              >
                <input type="checkbox" checked={on} onChange={() => toggle(g.id)} />
                <span className="who">
                  <b>
                    <CatDot color={types.find((x) => x.id === g.typeId)?.color} />
                    {fullName(g)}
                  </b>
                  <small>{[g.position, at && t.seatIn(at)].filter(Boolean).join(" · ")}</small>
                </span>
                {g.seats > 1 && (
                  <span className="sx-seats">
                    ×{g.seats}
                    {g.seats >= DELEGATION_SEATS && <em>{t.seatParty}</em>}
                  </span>
                )}
              </label>
            </li>
          );
        })}
      </ul>
      {candidates.length > limit && (
        <button className="btn small block" onClick={() => setLimit(limit + MORE_ROWS)}>
          {t.seatShowMore(candidates.length - limit)}
        </button>
      )}
      {!loading && candidates.length === 0 && <p className="empty">{t.seatNoMatch}</p>}
      {place && (
        <div className="sheet-foot sx-pickfoot">
          <button className="btn primary block" disabled={place.disabled} onClick={place.run}>
            {place.label}
          </button>
        </div>
      )}
    </div>
  );
}
