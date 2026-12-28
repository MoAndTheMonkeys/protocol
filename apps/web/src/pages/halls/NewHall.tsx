import { useState } from "react";
import { DEFAULT_TABLE_WORD, englishWordFor, MAX_HALL_SEATS, MAX_TABLES_PER_HALL, tableName } from "@protocol/domain";
import { t } from "../../strings.ts";
import { api } from "../../lib/api.ts";
import { zoneTitle } from "../../lib/seating.ts";
import { Notice, useAction } from "../../kit.tsx";
import { Icon, Sheet } from "../../ui.tsx";
import { NumberField, SwitchField, TextField } from "./fields.tsx";
import { errText } from "./venue.ts";

const LAYOUTS = ["tables", "open"] as const;

export function NewHall({
  eventId,
  count,
  onClose,
  onSaved,
}: {
  eventId: string;
  count: number;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const [f, setF] = useState({
    name: t.hallDefaultName(count + 1),
    nameEn: "",
    seats: "300",
    layout: "tables" as (typeof LAYOUTS)[number],
    tables: "30",
    perTable: "10",
    word: DEFAULT_TABLE_WORD,
    wordEn: null as string | null,
    firstNo: "1",
    numbered: true,
  });
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const byTables = f.layout === "tables";
  const n = Number(f.tables) || 0;
  const first = Number(f.firstNo) || 1;
  const perTable = Number(f.perTable) || 0;
  const word = f.word.trim() || DEFAULT_TABLE_WORD;
  const wordEn = f.wordEn ?? englishWordFor(word) ?? "";
  const w = t.tw(word, f.wordEn || englishWordFor(word));
  const act = useAction((e) => errText(e, byTables ? w : null));
  const nameOf = (no: number) =>
    zoneTitle({ name: tableName(word, no), nameEn: null, tableNo: no }, { tableWord: word, tableWordEn: wordEn || null });
  const refused = !byTables
    ? null
    : n < 1 || n > MAX_TABLES_PER_HALL
      ? t.tablesCountRange(MAX_TABLES_PER_HALL)
      : n * perTable > MAX_HALL_SEATS
        ? t.hallErr.hall_too_big
        : null;
  const tables = {
    count: n,
    seats: Number(f.perTable),
    word,
    firstNo: first,
    numbered: f.numbered,
    ...(f.wordEn !== null ? { wordEn: f.wordEn } : {}),
  };
  const body = { name: f.name, nameEn: f.nameEn || null, ...(byTables ? { tables } : { seats: Number(f.seats) }) };
  return (
    <Sheet title={t.hallAdd} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void act.run(async () => {
            const r = await api<{ hall: { id: string } }>(`/api/events/${eventId}/halls`, { method: "POST", body });
            onSaved(r.hall.id);
          });
        }}
      >
        <fieldset className="sx-layout">
          <legend className="sr-only">{t.hallLayout}</legend>
          {LAYOUTS.map((k) => (
            <label key={k} className={`sx-layoutopt${f.layout === k ? " on" : ""}`}>
              <input type="radio" name="layout" value={k} checked={f.layout === k} onChange={() => set({ layout: k })} />
              <span>
                <b>{k === "open" ? t.hallOpen : t.hallTables}</b>
                <small>{k === "open" ? t.hallOpenHint : t.hallTablesHint}</small>
              </span>
              {f.layout === k && (
                <span className="sx-layoutcheck" aria-hidden="true">
                  <Icon name="check" size={16} />
                </span>
              )}
            </label>
          ))}
        </fieldset>
        <TextField label={t.hallName} required value={f.name} onChange={(name) => set({ name })} />
        {byTables ? (
          <div className="grid2 pair">
            <NumberField label={t.tablesCount(w)} value={f.tables} onChange={(v) => set({ tables: v })} />
            <NumberField label={t.tablesSeats(w)} value={f.perTable} onChange={(v) => set({ perTable: v })} />
          </div>
        ) : (
          <NumberField label={t.hallSeats} value={f.seats} onChange={(seats) => set({ seats })} />
        )}
        {refused && <Notice tone="err">{refused}</Notice>}
        {byTables && !refused && (
          <p className="sx-tpreview" role="status">
            {t.tablesPreview(nameOf(first), nameOf(first + n - 1), n, n * perTable, w)}
          </p>
        )}
        <details className="sx-more">
          <summary>{t.hallMore}</summary>
          <TextField label={t.nameEnLabel} latin value={f.nameEn} onChange={(nameEn) => set({ nameEn })} />
          {byTables && (
            <>
              <div className="grid2">
                <TextField label={t.tablesWord} hint={t.tablesWordHint} value={f.word} onChange={(v) => set({ word: v })} />
                <TextField label={t.tablesWordEn} hint={t.tablesWordEnHint} latin value={wordEn} onChange={(v) => set({ wordEn: v })} />
              </div>
              <NumberField label={t.tablesFirst} value={f.firstNo} onChange={(firstNo) => set({ firstNo })} />
              <SwitchField
                label={t.tablesNumbered(w)}
                hint={t.tablesNumberedHint(perTable)}
                value={f.numbered}
                onChange={(numbered) => set({ numbered })}
              />
            </>
          )}
        </details>
        {act.error && <Notice tone="err">{act.error}</Notice>}
        <div className="row-actions">
          <button className="btn primary" disabled={act.busy || refused !== null}>
            {t.hallAdd}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            {t.cancel}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
