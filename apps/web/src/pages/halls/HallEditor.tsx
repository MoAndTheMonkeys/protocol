import { englishWordFor } from "@protocol/domain";
import { t } from "../../strings.ts";
import { api } from "../../lib/api.ts";
import type { Hall, HallWithZones } from "../../lib/seating.ts";
import { KeptNote, NumberField, TextField, useKeptDraft } from "./fields.tsx";
import { useVenue, wordsOf } from "./venue.ts";

const draftOf = (h: Hall) => ({
  name: h.name,
  nameEn: h.nameEn ?? "",
  seats: String(h.seats),
  word: h.tableWord ?? "",
  wordEn: h.tableWordEn ?? "",
});

export function HallEditor({ hall, locked }: { hall: HallWithZones; locked: boolean }) {
  const { eventId, writable } = useVenue();
  const draft = useKeptDraft<Hall, ReturnType<typeof draftOf>>(hall, draftOf);
  const { d, start, base, dirty } = draft;
  const words = wordsOf(hall);
  const canEdit = writable && !locked;
  const wordEnTyped = d.wordEn !== start.wordEn;
  const wordEn = wordEnTyped || d.word.trim() === start.word ? d.wordEn : (englishWordFor(d.word.trim()) ?? "");
  const body = {
    version: base.version,
    name: d.name,
    nameEn: d.nameEn || null,
    ...(words ? { tableWord: d.word, ...(wordEnTyped ? { tableWordEn: d.wordEn } : {}) } : { seats: Number(d.seats) }),
  };
  return (
    <form
      className="sx-hallform"
      onSubmit={(e) => {
        e.preventDefault();
        if (canEdit)
          void draft.save(
            () => api<{ hall: Hall }>(`/api/events/${eventId}/halls/${hall.id}`, { method: "PATCH", body }).then((r) => r.hall),
            { kept: t.hallStaleKept },
          );
      }}
    >
      <div className={words ? "grid2" : "grid3"}>
        <TextField label={t.hallName} value={d.name} disabled={!canEdit} onChange={(name) => draft.set({ name })} />
        <TextField label={t.nameEnLabel} latin value={d.nameEn} disabled={!canEdit} onChange={(nameEn) => draft.set({ nameEn })} />
        {!words && <NumberField label={t.hallSeats} value={d.seats} disabled={!canEdit} onChange={(seats) => draft.set({ seats })} />}
      </div>
      {words && (
        <>
          <p className="sx-note sx-hallseats">{t.hallSeatsFromTables(hall.seats, words)}</p>
          <details className="sx-more">
            <summary>{t.tablesWord}</summary>
            <div className="grid2">
              <TextField
                label={t.tablesWord}
                hint={t.tablesWordNote}
                value={d.word}
                disabled={!canEdit}
                onChange={(word) => draft.set({ word })}
              />
              <TextField
                label={t.tablesWordEn}
                hint={t.tablesWordEnHint}
                latin
                value={wordEn}
                disabled={!canEdit}
                onChange={(typed) => draft.set({ wordEn: typed })}
              />
            </div>
          </details>
        </>
      )}
      <KeptNote text={draft.note} />
      {canEdit && dirty && (
        <div className="row-actions">
          <button className="btn primary small" disabled={draft.busy}>
            {t.save}
          </button>
          <button type="button" className="btn small" onClick={draft.reset}>
            {t.cancel}
          </button>
        </div>
      )}
    </form>
  );
}
