import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { summarize } from "@protocol/domain";
import { t } from "../../strings.ts";
import { api, ApiError } from "../../lib/api.ts";
import { listSep } from "../../lib/i18n.ts";
import { linkClick } from "../../lib/router.ts";
import { Notice, PageHead, useAction } from "../../kit.tsx";
import { ClosedNotice } from "../../ui.tsx";
import { labelOf, skippedLines, type ImportReport } from "./sheet.ts";

type Undone = { removed: number; kept: number; detailsOff?: number };

export function ImportDone({
  eventId,
  closed,
  report,
  importPath,
  onUndone,
  onAnother,
}: {
  eventId: string;
  closed: boolean;
  report: ImportReport;
  importPath: string;
  onUndone: () => Promise<void>;
  onAnother: () => void;
}) {
  const qc = useQueryClient();
  const [undone, setUndone] = useState<Undone | null>(null);
  const undo = useAction((e) => (e instanceof ApiError && e.code === "event_closed" ? t.closedAttempt : t.importUndoFailed));
  const alreadyUndone = report.undoneAt !== null;

  async function takeBack() {
    try {
      const r = await api<Undone>(`/api/imports/${report.jobId}/undo`, { method: "POST", body: {}, eventId });
      setUndone(r);
      await onUndone();
      await qc.invalidateQueries({ queryKey: ["events"] });
      if (r.detailsOff) await qc.invalidateQueries({ queryKey: ["event", eventId] });
    } catch (e) {
      if (!(e instanceof ApiError && e.code === "already_undone")) throw e;
      await onUndone();
    }
  }

  return (
    <main className="page">
      <PageHead title={t.importTitle} />
      {closed && <ClosedNotice eventId={eventId} text={t.commitRefused.event_closed!} unsaved={false} />}
      {!alreadyUndone && <Notice tone="ok">{t.importDone(report.added)}</Notice>}
      {skippedLines(report.skipped).map((line) => (
        <Notice key={line} tone="info">
          {line}
        </Notice>
      ))}
      {report.skippedWithoutReason > 0 && <Notice tone="info">{t.importSkipped(report.skippedWithoutReason)}</Notice>}
      {report.namedLabels.length > 0 && !alreadyUndone && <Notice tone="info">{t.namedAdded(report.namedLabels.map(labelOf))}</Notice>}
      {alreadyUndone && report.added > 0 && (
        <Notice tone="info">
          {undone ? t.importUndone(undone.removed, undone.kept ?? 0) : t.importAlreadyUndone}
          {undone?.detailsOff ? ` ${t.namedOff}` : ""}
        </Notice>
      )}
      <ImportSummary s={report.summary} />
      {undo.error && <Notice tone="err">{undo.error}</Notice>}
      <div className="row-actions">
        <a className="btn primary" href={`/e/${eventId}`} onClick={linkClick}>
          {t.navGuests}
        </a>
        {!closed && (
          <a
            className="btn"
            href={importPath}
            onClick={(e) => {
              onAnother();
              linkClick(e);
            }}
          >
            {t.importAnother}
          </a>
        )}
        {report.added > 0 && !alreadyUndone && !closed && (
          <button type="button" className="btn danger" disabled={undo.busy} onClick={() => void undo.run(takeBack)}>
            {undo.busy ? <span className="spinner" /> : t.importUndo}
          </button>
        )}
      </div>
    </main>
  );
}

function ImportSummary({ s }: { s: ReturnType<typeof summarize> }) {
  return (
    <div className="import-summary">
      <p>
        {t.rowsRead(s.read)}: {[t.countNew(s.new), t.countDup(s.duplicate), t.countInvalid(s.invalid)].join(listSep)}
      </p>
      <ImportChanges changes={s.changes} />
    </div>
  );
}

export function ImportChanges({ changes }: { changes: ReturnType<typeof summarize>["changes"] }) {
  const made = Object.entries(changes);
  if (made.length === 0) return null;
  return (
    <details className="import-changes">
      <summary>{t.changesMade(made.reduce((n, [, times]) => n + times, 0))}</summary>
      <ul>
        {made.map(([change, times]) => (
          <li key={change}>
            {t.change[change]}: {times}
          </li>
        ))}
      </ul>
    </details>
  );
}
