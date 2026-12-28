import { useQueryClient } from "@tanstack/react-query";
import { can, whatsappSummary, type EventDetail, type EventStatusAction, type Guest, type GuestPatch, type Role } from "@protocol/domain";
import { t } from "../../strings.ts";
import { detailLabel, fmtDetail } from "../../details.tsx";
import { ConfirmSheet, Notice, useAction } from "../../kit.tsx";
import { api } from "../../lib/api.ts";
import type { SaveState } from "../../lib/unsaved.ts";
import { refreshEventStatus } from "../../lib/eventReads.ts";
import { downloadExport } from "../../lib/exportXlsx.ts";
import { fmtEventDate } from "../../lib/format.ts";
import { NO_TYPE, pickedWords } from "../../lib/guestFilters.ts";
import { changedBy, conflictFields, guestGave } from "../../lib/guestList.ts";
import { evName, typeName } from "../../lib/i18n.ts";
import { statusLabel } from "../../lib/words.ts";
import { Sheet } from "../../ui.tsx";
import { changedDetails, fieldLabel, fieldWord } from "./SaveLines.tsx";
import type { GuestList } from "./useGuestList.ts";

type SheetProps = { event: EventDetail; onClose: () => void; onDone: (text: string) => void };

function filterWords({ filters, fields }: GuestList, event: EventDetail): string[] {
  const type = event.types.find((x) => x.id === filters.type);
  const search = filters.q.trim();
  return [
    type ? typeName(type) : filters.type === NO_TYPE ? t.noType : "",
    filters.status === "all" ? "" : statusLabel(filters.status),
    filters.above ? t.aboveAllotmentFilter : "",
    ...pickedWords(fields, filters.picked).map((x) => x.word),
    search ? t.summarySearch(search) : "",
  ].filter(Boolean);
}

export function SummarySheet({ list, event, onClose, onDone }: SheetProps & { list: GuestList }) {
  const act = useAction(() => t.summaryCopyFailed);
  const summary = whatsappSummary({
    title: evName(event),
    subtitle: [fmtEventDate(event.startsOn), event.venue].filter(Boolean).join(" · "),
    filters: filterWords(list, event),
    guests: list.sifted.shown,
    labels: { names: t.names, seats: t.seatsN, status: statusLabel },
    showStatus: list.filters.status === "all",
  });
  const copy = async () => {
    await navigator.clipboard.writeText(summary);
    onDone(t.copied);
  };
  return (
    <Sheet title={t.summaryTitle} onClose={onClose}>
      <p className="sub">{t.summarySub}</p>
      <textarea
        className="input summary-text"
        readOnly
        value={summary}
        aria-label={t.summaryTitle}
        onFocus={(e) => e.currentTarget.select()}
      />
      {act.error && <Notice tone="err">{act.error}</Notice>}
      <div className="row-actions">
        <button type="button" className="btn primary" onClick={() => void act.run(copy)}>
          {t.summaryCopyDo}
        </button>
        <button type="button" className="btn" onClick={onClose}>
          {t.close}
        </button>
      </div>
    </Sheet>
  );
}

export function ExportSheet({ event, role, onClose, onDone }: SheetProps & { role: Role }) {
  const act = useAction();
  const phones = can(role, "guest.exportPhones");
  const close = () => !act.busy && onClose();
  const download = (withPhones: boolean) =>
    void act.run(async () => onDone(t.exportDone(await downloadExport(event.id, evName(event), withPhones))));
  return (
    <Sheet title={t.exportTitle} onClose={close}>
      <p className="sub">{t.exportSub}</p>
      {act.error && <Notice tone="err">{act.error}</Notice>}
      <div className="row-actions">
        {phones && (
          <button type="button" className="btn primary" disabled={act.busy} onClick={() => download(true)}>
            {t.exportWithPhones}
          </button>
        )}
        <button type="button" className={`btn${phones ? "" : " primary"}`} disabled={act.busy} onClick={() => download(false)}>
          {t.exportWithoutPhones}
        </button>
        <button type="button" className="btn" disabled={act.busy} onClick={close}>
          {t.cancel}
        </button>
      </div>
    </Sheet>
  );
}

export const eventActionWords = (action: EventStatusAction) =>
  ({
    close: { name: t.eventClose, sure: t.eventCloseSure, done: t.eventClosedToast },
    archive: { name: t.eventArchive, sure: t.eventArchiveSure, done: t.eventArchivedToast },
    reopen: { name: t.eventReopen, sure: t.eventReopenSure, done: t.eventReopenedToast },
  })[action];

export function EventStatusSheet({ action, event, onClose, onDone }: SheetProps & { action: EventStatusAction }) {
  const act = useAction();
  const qc = useQueryClient();
  const words = eventActionWords(action);
  return (
    <ConfirmSheet
      title={words.name}
      text={words.sure}
      confirm={words.name}
      act={act}
      onClose={onClose}
      onConfirm={async () => {
        await api(`/api/events/${event.id}/status`, { method: "POST", body: { action } });
        await refreshEventStatus(qc, event.id);
        onDone(words.done);
      }}
    />
  );
}

export function ConflictSheet({
  save: { current, base, mine },
  event,
  onTheirs,
  onMine,
  onClose,
}: {
  save: Extract<SaveState, { state: "conflict" }>;
  event: EventDetail;
  onTheirs: () => void;
  onMine: () => void;
  onClose: () => void;
}) {
  const byGuest = changedBy(current, base) === "guest";
  const via = t.viaName[current.answerVia ?? ""] ?? current.answerVia ?? "";
  const theirs = (k: keyof GuestPatch) => fieldWord(k, current[k as keyof Guest], event);
  const choices = [
    { label: byGuest ? t.keepGuest : t.keepMine, run: byGuest ? onTheirs : onMine },
    { label: byGuest ? t.keepMine : t.keepTheirs, run: byGuest ? onMine : onTheirs },
  ];
  return (
    <Sheet title={byGuest ? t.conflictGuestTitle : t.conflictTitle} onClose={onClose} focusDialog>
      <p className="sub">
        {current.name}. {byGuest ? t.conflictGuestBody(via) : t.conflictBody}
      </p>
      <div className="tablewrap">
        <table className="data">
          <thead>
            <tr>
              <th></th>
              <th>{byGuest ? t.theirsGuest : t.theirs}</th>
              <th>{t.mine}</th>
            </tr>
          </thead>
          <tbody>
            {conflictFields(mine, byGuest ? "guest" : "team", event.sessions.length > 0).map((k) => (
              <tr key={k}>
                <th>{fieldLabel(k)}</th>
                <td>
                  {theirs(k)}
                  {k === "status" && !byGuest && guestGave(current) ? ` (${t.theirsGuest})` : ""}
                </td>
                <td>{k in mine ? <b>{fieldWord(k, mine[k], event)}</b> : theirs(k)}</td>
              </tr>
            ))}
            {changedDetails(mine, event.details).map(({ def, value }) => (
              <tr key={def.id}>
                <th>{detailLabel(def)}</th>
                <td>{fmtDetail(def, current.details[def.id])}</td>
                <td>
                  <b>{fmtDetail(def, value)}</b>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row-actions">
        {choices.map((c, i) => (
          <button key={c.label} type="button" className={`btn${i === 0 ? " primary" : ""}`} onClick={c.run}>
            {c.label}
          </button>
        ))}
      </div>
    </Sheet>
  );
}
