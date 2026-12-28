import type { DetailDef, EventDetail, Guest, GuestPatch, Status } from "@protocol/domain";
import { t } from "../../strings.ts";
import { detailLabel, fmtDetail } from "../../details.tsx";
import type { SaveState } from "../../lib/unsaved.ts";
import { fmtTime } from "../../lib/format.ts";
import { changedBy, statusNotSaved } from "../../lib/guestList.ts";
import { listSep, typeName } from "../../lib/i18n.ts";
import { statusLabel } from "../../lib/words.ts";

export function fieldWord(k: keyof GuestPatch, v: unknown, event: EventDetail): string {
  if (v === null || v === undefined || v === "") return t.noValue;
  if (k === "status") return statusLabel(v as Status);
  if (k === "sessionId") return event.sessions.find((s) => s.id === v)?.name ?? t.noValue;
  if (k === "typeId") {
    const type = event.types.find((x) => x.id === v);
    return type ? typeName(type) : t.noValue;
  }
  return String(v);
}

export function fieldLabel(k: keyof GuestPatch): string {
  const labels: Partial<Record<keyof GuestPatch, string>> = {
    status: t.statusTitle,
    sessionId: t.session,
    seats: t.seats,
    notes: t.notes,
    stars: t.stars,
    typeId: t.type,
  };
  return labels[k] ?? k;
}

export const changedDetails = (p: GuestPatch, details: readonly DetailDef[]) =>
  Object.entries(p.details ?? {}).flatMap(([id, value]) => {
    const def = details.find((d) => d.id === id);
    return def ? [{ def, value }] : [];
  });

export function changeWords(p: GuestPatch, event: EventDetail): string {
  const fields = (Object.keys(p) as (keyof GuestPatch)[]).filter((k) => k !== "details");
  return [
    ...fields.map((k) => t.changeIs(fieldLabel(k), fieldWord(k, p[k], event))),
    ...changedDetails(p, event.details).map(({ def, value }) => t.changeIs(detailLabel(def), fmtDetail(def, value) || t.noValue)),
  ].join(listSep);
}

export type SaveActions = { onRetry: (base: Guest, changes: GuestPatch) => void; onConflict: (id: string) => void };

function NotSaved({ text, onClick }: { text: string; onClick: () => void }) {
  return (
    <button type="button" className="savestate err link" onClick={onClick}>
      <span className="dot off" />
      {text}
    </button>
  );
}

export function SaveLine({
  save,
  readOnly,
  event,
  onRetry,
  onConflict,
}: { save: SaveState; readOnly: boolean; event: EventDetail } & SaveActions) {
  if (save.state === "saving" || save.state === "saved")
    return (
      <div className="savestate">
        <span className={`dot${save.state === "saving" ? " wait" : ""}`} />
        {save.state === "saving" ? t.saving : t.savedAt(fmtTime(save.at))}
      </div>
    );
  if (save.state === "closed" || readOnly) {
    const what = changeWords(save.state === "conflict" ? save.mine : save.changes, event);
    return (
      <div className="savestate err" role="status">
        <span className="dot off" />
        {readOnly ? t.saveClosed(what) : t.saveWhileClosed(what)}
      </div>
    );
  }
  if (save.state === "failed") return <NotSaved text={t.saveFailed} onClick={() => onRetry(save.base, save.changes)} />;
  const title = changedBy(save.current, save.base) === "guest" ? t.conflictGuestTitle : t.conflictTitle;
  return <NotSaved text={title} onClick={() => onConflict(save.current.id)} />;
}

export function StatusNotSaved({ save, onRetry, onConflict }: { save: SaveState | undefined } & SaveActions) {
  const mine = statusLabel(statusNotSaved(save)?.mine ?? "not_called");
  const line = () => {
    if (!statusNotSaved(save)) return null;
    if (save?.state === "failed") return <NotSaved text={t.statusNotSaved(mine)} onClick={() => onRetry(save.base, save.changes)} />;
    if (save?.state !== "conflict") return null;
    const { current } = save;
    const via = t.viaName[current.answerVia ?? ""] ?? current.answerVia ?? "";
    const text =
      changedBy(current, save.base) === "guest"
        ? t.conflictGuestStatus(via, statusLabel(current.status), mine)
        : t.conflictStatus(statusLabel(current.status), mine);
    return <NotSaved text={text} onClick={() => onConflict(current.id)} />;
  };
  return (
    <div className="statusnote" aria-live="polite">
      {line()}
    </div>
  );
}
