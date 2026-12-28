import { useState } from "react";
import { firstInvitation, type EventDetail } from "@protocol/domain";
import { t } from "../../strings.ts";
import { Pulse } from "../../kit.tsx";
import { NO_FILTERS, NO_TYPE, pickedWords } from "../../lib/guestFilters.ts";
import { aboveAllotment, SORTS, type SortKey } from "../../lib/guestList.ts";
import { fmtTime } from "../../lib/format.ts";
import { typeName } from "../../lib/i18n.ts";
import { Icon, Sheet } from "../../ui.tsx";
import type { GuestList } from "./useGuestList.ts";

const aboveCount = (list: GuestList) => list.sync.guests.filter((g) => aboveAllotment(g) !== null).length;

function AboveChip({ list, removable = false }: { list: GuestList; removable?: boolean }) {
  const { above } = list.filters;
  const count = aboveCount(list);
  return (
    <button type="button" className="chip" aria-pressed={above} onClick={() => list.filter({ above: !above })}>
      <Icon name="flag" size={14} />
      {t.aboveAllotmentFilter}
      {count > 0 && <b>{count}</b>}
      {removable && <Icon name="x" size={14} />}
    </button>
  );
}

export function SearchAndFilters({ list }: { list: GuestList }) {
  const [open, setOpen] = useState(false);
  const { filters, fields, filter } = list;
  const active = pickedWords(fields, filters.picked).length + Number(filters.above);
  const pick = (key: string, value: string) => filter({ picked: { ...filters.picked, [key]: value } });
  return (
    <>
      <label className="search">
        <Icon name="search" />
        <input
          type="search"
          placeholder={t.search}
          aria-label={t.search}
          value={filters.q}
          onChange={(e) => filter({ q: e.target.value })}
          autoComplete="off"
        />
      </label>
      <button type="button" className="btn filterbtn" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="filter" />
        {t.filtersOpen}
        {active > 0 && <b className="filtercount">{active}</b>}
      </button>
      {open && (
        <Sheet title={t.filtersOpen} onClose={() => setOpen(false)} focusDialog>
          <div className="filters filtersheet">
            {(aboveCount(list) > 0 || filters.above) && <AboveChip list={list} />}
            {fields.map((f) => (
              <label key={f.key} className="field">
                <span>{f.label}</span>
                <select
                  className="input"
                  aria-label={f.label}
                  value={filters.picked[f.key] ?? ""}
                  onChange={(e) => pick(f.key, e.target.value)}
                >
                  <option value="">{f.all}</option>
                  {f.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="row-actions">
            <button type="button" className="btn primary" onClick={() => setOpen(false)}>
              {t.filterShow(list.sifted.shown.length)}
            </button>
            <button type="button" className="btn" disabled={active === 0} onClick={() => filter({ above: false, picked: {} })}>
              {t.filterClear}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}

export function ListFilters({ list, event }: { list: GuestList; event: EventDetail }) {
  const { filters, filter, sifted } = list;
  const words = pickedWords(list.fields, filters.picked);
  const types = [
    { id: "all", label: t.allTypes, count: sifted.ofAnyType, color: null },
    ...event.types.map((x) => ({ id: x.id, label: typeName(x), count: sifted.byType.get(x.id) ?? 0, color: x.color })),
    ...(sifted.byType.has(NO_TYPE) || filters.type === NO_TYPE
      ? [{ id: NO_TYPE, label: t.noType, count: sifted.byType.get(NO_TYPE) ?? 0, color: null }]
      : []),
  ];
  return (
    <>
      <Pulse byStatus={sifted.byStatus} label={t.statusTitle} chosen={filters.status} onChoose={(status) => filter({ status })} />
      {types.length > 1 && (
        <div className="cats" role="group" aria-label={t.type}>
          {types.map((x) => (
            <button key={x.id} type="button" aria-pressed={filters.type === x.id} onClick={() => filter({ type: x.id })}>
              {x.color && <i style={{ background: x.color }} />}
              {x.label}
              <b>{x.count}</b>
            </button>
          ))}
        </div>
      )}
      {(words.length > 0 || filters.above) && (
        <div className="filters">
          {filters.above && <AboveChip list={list} removable />}
          {words.map(({ key, word }) => (
            <button
              key={key}
              type="button"
              className="chip"
              aria-pressed="true"
              aria-label={t.filterRemove(word)}
              onClick={() => filter({ picked: { ...filters.picked, [key]: "" } })}
            >
              {word}
              <Icon name="x" size={14} />
            </button>
          ))}
          <button type="button" className="link" onClick={() => filter(NO_FILTERS)}>
            {t.filterClear}
          </button>
        </div>
      )}
    </>
  );
}

export function SelectLine({ list }: { list: GuestList }) {
  const { sifted, msgs } = list;
  const notInvited = () => sifted.shown.filter((g) => firstInvitation(g, msgs.latest, msgs.heldByASheet) === "open");
  return (
    <div className="selectline">
      <b>{t.selectedN(t.guestsN(list.selected.size))}</b>
      <button type="button" className="link" onClick={() => list.select(notInvited())}>
        {t.selectNotInvited}
      </button>
      <button type="button" className="link" onClick={() => list.select(sifted.shown)}>
        {t.selectAll}
      </button>
      <button type="button" className="link" onClick={list.stopSelecting}>
        {t.cancel}
      </button>
    </div>
  );
}

export function CountLine({ list }: { list: GuestList }) {
  const { query } = list.sync;
  const syncedAt = query.data?.syncedAt;
  return (
    <div className="sync">
      <span className="count">
        {t.names(list.sifted.shown.length)}
        <label className="sortpick">
          <span>{t.sortBy}</span>
          <select value={list.sortBy} onChange={(e) => list.setSortBy(e.target.value as SortKey)} aria-label={t.sortBy}>
            {SORTS.map((k) => (
              <option key={k} value={k}>
                {t.sortName[k]}
              </option>
            ))}
          </select>
        </label>
      </span>
      <span className="when">
        <span className={`dot${query.isError ? " off" : ""}`} aria-hidden="true" />
        {query.isError ? t.offline : syncedAt ? t.updatedAt(fmtTime(syncedAt)) : ""}
      </span>
    </div>
  );
}
