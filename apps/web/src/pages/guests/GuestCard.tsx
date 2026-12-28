import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  can,
  parseDetailValue,
  type DetailDef,
  type DetailValue,
  type EventDetail,
  type Guest,
  type GuestPatch,
  type Role,
  type Status,
} from "@protocol/domain";
import { t } from "../../strings.ts";
import { DetailField, detailLabel, fmtDetail } from "../../details.tsx";
import { Notice } from "../../kit.tsx";
import { api } from "../../lib/api.ts";
import type { SaveState } from "../../lib/unsaved.ts";
import { aboveAllotment, rowView, statusNotSaved } from "../../lib/guestList.ts";
import { listSep, typeName } from "../../lib/i18n.ts";
import { linkClick } from "../../lib/router.ts";
import { statusChoices, statusLabel } from "../../lib/words.ts";
import { Icon } from "../../ui.tsx";
import { SeatStepper, StarPick } from "./fields.tsx";
import { ContactLinks } from "./GuestRow.tsx";
import { changeWords, SaveLine, StatusNotSaved, type SaveActions } from "./SaveLines.tsx";
import type { NoteDraft } from "./useGuestList.ts";

const SEAT_SAVE_DELAY_MS = 600;
const STATUS_ORDER: readonly Status[] = ["confirmed", "declined", "no_answer", "not_called", "tentative"];

function useSeatTaps(g: Guest, save: (base: Guest, changes: GuestPatch) => void) {
  const [seats, setSeats] = useState(g.seats);
  useEffect(() => setSeats(g.seats), [g.seats]);
  const latest = useRef({ save, seats: g.seats });
  latest.current = { save, seats: g.seats };
  const pending = useRef<{ seats: number; base: Guest; timer: ReturnType<typeof setTimeout> } | null>(null);
  const drop = () => {
    const taps = pending.current;
    if (taps) clearTimeout(taps.timer);
    pending.current = null;
    return taps;
  };
  const [flush] = useState(() => () => {
    const taps = drop();
    if (taps && taps.seats !== latest.current.seats) latest.current.save(taps.base, { seats: taps.seats });
  });
  useEffect(() => flush, [flush]);
  const change = (next: number) => {
    setSeats(next);
    const base = drop()?.base ?? g;
    pending.current = { seats: next, base, timer: setTimeout(flush, SEAT_SAVE_DELAY_MS) };
  };
  return { seats, change, drop };
}

function DirectoryLink({ guestId }: { guestId: string }) {
  const person = useQuery({
    queryKey: ["guestPerson", guestId],
    staleTime: Infinity,
    queryFn: () => api<{ personId: string | null }>(`/api/guests/${encodeURIComponent(guestId)}/person`).then((r) => r.personId),
  });
  if (!person.data) return null;
  return (
    <a className="link" href={`/people/${person.data}`} onClick={linkClick}>
      {t.openInDirectory}
    </a>
  );
}

function PickOne<T extends { id: string }>({
  label,
  items,
  chosen,
  says,
  onPick,
}: {
  label: string;
  items: T[];
  chosen: string | null;
  says: (x: T) => string;
  onPick: (id: string) => void;
}) {
  return (
    <div>
      <div className="lbl">{label}</div>
      <div className="seg" role="group" aria-label={label}>
        {items.map((x) => (
          <button key={x.id} type="button" aria-pressed={chosen === x.id} onClick={() => onPick(x.id)}>
            {says(x)}
          </button>
        ))}
      </div>
    </div>
  );
}

export function GuestCard({
  g,
  event,
  role,
  readOnly,
  save,
  draft,
  setDraft,
  onSave,
  onRetry,
  onConflict,
  onInvalid,
  onDelete,
  onClose,
  messages,
}: {
  g: Guest;
  event: EventDetail;
  role: Role;
  readOnly: boolean;
  save: SaveState | undefined;
  draft: NoteDraft | undefined;
  setDraft: (id: string, draft: NoteDraft | undefined) => void;
  onSave: (base: Guest, changes: GuestPatch) => void;
  onInvalid: (text: string) => void;
  onDelete: () => void;
  onClose: () => void;
  messages: React.ReactNode;
} & SaveActions) {
  const { may, category, notes: noteView } = rowView(role, readOnly, g, event.types.length);
  const change = (changes: GuestPatch) => onSave(g, changes);
  const seatTaps = useSeatTaps(g, onSave);
  const allotted = aboveAllotment(g);
  const notes = draft?.value ?? g.notes ?? "";
  const noteChange: GuestPatch | null = draft && notes.trim() !== (g.notes ?? "") ? { notes: notes.trim() || null } : null;
  const actions = { onRetry, onConflict };
  const saidByStatus = may("status") && statusNotSaved(save) !== null;
  const position = [g.position, g.entity].filter(Boolean).join(listSep);
  const known = event.details.filter((d) => g.details[d.id] !== undefined);

  const setDetail = (d: DetailDef, v: DetailValue | null) => {
    if ((g.details[d.id] ?? null) === v) return;
    if (v === null && d.required) return onInvalid(t.detailRequired(detailLabel(d)));
    const parsed = parseDetailValue(d, v);
    if (!parsed.ok) return onInvalid(t.detailInvalid(detailLabel(d)));
    change({ details: { [d.id]: parsed.value } });
  };
  const leaveNote = () => {
    if (readOnly || !draft) return;
    if (noteChange) onSave(draft.base, noteChange);
    setDraft(g.id, undefined);
  };

  return (
    <div className="gcard">
      <button type="button" className="iconbtn gcard-x" aria-label={t.close} onClick={onClose}>
        <Icon name="x" />
      </button>
      {position && <p className="pos">{position}</p>}
      {may("status") && (
        <div>
          <div className="statusgrid" role="group" aria-label={t.statusTitle}>
            {STATUS_ORDER.filter((s) => statusChoices(g.status).includes(s)).map((s) => (
              <button
                key={s}
                type="button"
                className={`s-${s}`}
                aria-pressed={g.status === s}
                onClick={() => g.status !== s && change({ status: s })}
              >
                {statusLabel(s)}
              </button>
            ))}
          </div>
          <StatusNotSaved save={save} {...actions} />
        </div>
      )}
      {g.phone && (
        <div className="contact">
          <ContactLinks phone={g.phone} named />
        </div>
      )}
      {may("sessionId") && event.sessions.length > 0 && (
        <PickOne
          label={t.session}
          items={event.sessions}
          chosen={g.sessionId}
          says={(s) => s.name}
          onPick={(id) => change({ sessionId: g.sessionId === id ? null : id })}
        />
      )}
      {may("seats") && <SeatStepper value={seatTaps.seats} onChange={seatTaps.change} />}
      {allotted !== null && <Notice tone="warn">{t.aboveAllotmentLine(g.seats, allotted)}</Notice>}
      {may("stars") && <StarPick value={g.stars} onChange={(stars) => change({ stars })} />}
      {category && (
        <PickOne
          label={t.type}
          items={event.types}
          chosen={g.typeId}
          says={typeName}
          onPick={(id) => g.typeId !== id && change({ typeId: id })}
        />
      )}
      {event.details.length > 0 && (may("details") || known.length > 0) && (
        <div>
          <div className="lbl">{t.guestDetails}</div>
          {may("details") ? (
            <div className="detailgrid">
              {event.details.map((d) => (
                <DetailField key={d.id} def={d} value={g.details[d.id]} compact onChange={(v) => setDetail(d, v)} />
              ))}
            </div>
          ) : (
            <div className="meta">
              {known.map((d) => (
                <span key={d.id}>
                  <b>{detailLabel(d)}:</b> {fmtDetail(d, g.details[d.id], { long: true })}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      {noteView === "read" && (
        <div>
          <div className="lbl">{t.notes}</div>
          <p className="readnote">{g.notes}</p>
        </div>
      )}
      {noteView === "edit" && (
        <label>
          <div className="lbl">{t.notes}</div>
          <textarea
            className="input"
            rows={2}
            value={notes}
            onChange={(e) => setDraft(g.id, { value: e.target.value, base: draft?.base ?? g })}
            onBlur={leaveNote}
          />
        </label>
      )}
      {messages}
      {can(role, "people.read") && <DirectoryLink guestId={g.id} />}
      <div className="gcard-foot">
        <div>
          {save && (!saidByStatus || readOnly) && <SaveLine save={save} readOnly={readOnly} event={event} {...actions} />}
          {noteChange && (
            <div className="savestate err" role="status">
              <span className="dot off" />
              {readOnly ? t.saveClosed(changeWords(noteChange, event)) : t.noteUnsaved}
            </div>
          )}
          {g.updatedByName && !save && <span className="savestate">{t.byWhom(g.updatedByName)}</span>}
        </div>
        {can(role, "guest.delete") && !readOnly && (
          <button
            type="button"
            className="btn small danger"
            onClick={() => {
              seatTaps.drop();
              onDelete();
            }}
          >
            <Icon name="trash" size={16} />
            {t.delete}
          </button>
        )}
      </div>
    </div>
  );
}
