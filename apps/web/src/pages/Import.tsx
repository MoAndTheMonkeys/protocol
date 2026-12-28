import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { can } from "@protocol/domain";
import { t } from "../strings.ts";
import { preloadSpreadsheetReader } from "../lib/readSpreadsheet.ts";
import { useConfig, useEvent, useGuests, type Me } from "../lib/data.ts";
import { linkClick, navigate, useTitle } from "../lib/router.ts";
import { ConfirmSheet, Notice, PageHead, useAction } from "../kit.tsx";
import { ClosedNotice, Loading, PageLoading } from "../ui.tsx";
import { AiRead } from "./import/AiRead.tsx";
import { Columns } from "./import/Columns.tsx";
import { ImportChanges, ImportDone } from "./import/ImportDone.tsx";
import { NameColumnSheet } from "./import/NameColumnSheet.tsx";
import { Preview } from "./import/Preview.tsx";
import { SheetPicker } from "./import/SheetPicker.tsx";
import { SmartReview } from "./import/SmartReview.tsx";
import { downloadTemplate, downloadTidied, filledRows, isDraft, refusalLine, toSubmit } from "./import/sheet.ts";
import { useImportReport } from "./import/useImportReport.ts";
import { useImportRows } from "./import/useImportRows.ts";
import { useNaming } from "./import/useNaming.ts";
import { useSheetDraft } from "./import/useSheetDraft.ts";

export function Import({ eventId, closed }: { eventId: string; closed: boolean }) {
  useTitle(t.importTitle);
  const me = useQueryClient().getQueryData<Me>(["me"]);
  const ev = useEvent(eventId);
  const guests = useGuests(eventId);
  const config = useConfig();
  const [refusal, setRefusal] = useState<string | null>(null);
  const [namingColumn, setNamingColumn] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const leaving = useAction();

  const aiConfigured = Boolean(config.data?.importAiConfigured);
  const sheet = useSheetDraft({
    eventId,
    closed,
    details: ev.data?.details ?? [],
    aiReady: config.isPending ? undefined : aiConfigured && Boolean(me?.branding.importAiEnabled),
    onChange: () => {
      report.forget();
      setRefusal(null);
    },
  });
  const { draft, reading, aiBusy, drop } = sheet;
  const { refresh } = guests;
  const report = useImportReport(eventId, {
    reading,
    drafting: draft !== null,
    dropDraft: drop,
    refreshGuests: useCallback(() => void refresh(), [refresh]),
  });
  const rows = useImportRows(sheet, ev.data, guests.guests, me?.settings?.statusWords ?? undefined);
  const naming = useNaming(sheet, ev.data?.details ?? [], Boolean(me?.role && can(me.role, "library.manage")));

  const readyToRead = Boolean(ev.data) && guests.query.isSuccess;
  useEffect(() => {
    if (readyToRead) preloadSpreadsheetReader();
  }, [readyToRead]);

  if (ev.isLoading) return <PageLoading />;
  if (report.done) {
    const { done } = report;
    return (
      <ImportDone
        key={done.jobId}
        eventId={eventId}
        closed={closed}
        report={done}
        importPath={report.importPath}
        onAnother={drop}
        onUndone={async () => {
          report.markUndone(done);
          await refresh();
        }}
      />
    );
  }

  const names = {
    type: new Map((ev.data?.types ?? []).map((x) => [x.id, x.name])),
    session: new Map((ev.data?.sessions ?? []).map((x) => [x.id, x.name])),
  };
  const guestNames = new Map(guests.guests.map((g) => [g.id, g.name]));
  const { summary } = rows;
  const madeChoices = Boolean(draft && (draft.touched || draft.decisions.size > 0 || draft.tidy)) || aiBusy;
  const blocked = report.sending || reading || closed || report.waiting || summary.new === 0 || aiBusy || Boolean(rows.clash);
  const problem = rows.clash || refusal;

  function leave() {
    sheet.stop();
    report.forget();
    navigate(`/e/${eventId}`);
  }

  async function commit() {
    if (blocked || !draft) return;
    const { layout, tidy, fileName, mapping, costUsd } = draft;
    const ai =
      layout.source === "ai" || tidy
        ? {
            layout: layout.source,
            tidied: tidy?.done ?? 0,
            suggested: rows.review.length,
            accepted: rows.review.filter((r) => r.proposed && rows.accepted(r)).length,
            costUsd: Math.round(costUsd * 10000) / 10000,
          }
        : undefined;
    const namedDetails = naming.inUse.map((d) => (isDraft(d) ? { ref: d.id, label: d.labelAr } : { id: d.id }));
    setRefusal(null);
    const refused = await report.send({
      fileName,
      mapping,
      rows: rows.rows.filter((r) => r.kind === "new").map(toSubmit),
      summary: { ...summary, ...(ai ? { ai } : {}) },
      ...(namedDetails.length ? { namedDetails } : {}),
    });
    if (!refused) return;
    setRefusal(refusalLine(refused, mapping));
    if (["named_details_invalid", "too_many_details", "details_collide"].includes(refused.code)) naming.reload();
  }

  const picker = (
    <SheetPicker started={draft !== null} reading={reading} disabled={report.sending || closed} onFile={(file) => void sheet.read(file)} />
  );
  return (
    <main className={draft ? "page wide" : "page"}>
      <PageHead title={t.importTitle} parts={draft ? [] : [t.importSub]} />
      {draft && (
        <div className="import-file">
          <bdi>{draft.fileName}</bdi>
          {picker}
        </div>
      )}
      {closed && <ClosedNotice eventId={eventId} text={t.commitRefused.event_closed!} unsaved={draft !== null} />}
      {report.unverified &&
        (report.checking ? (
          <Loading />
        ) : (
          <Notice tone="warn">
            {t.importUnverified}{" "}
            <button type="button" className="link" onClick={report.check}>
              {t.importCheckStatus}
            </button>
          </Notice>
        ))}
      {!draft && picker}
      {sheet.readError && <Notice tone="err">{sheet.readError}</Notice>}
      {!draft && (
        <div className="import-links">
          <button
            type="button"
            className="link"
            onClick={() => void downloadTemplate((ev.data?.details ?? []).filter((d) => d.show.import))}
          >
            {t.template}
          </button>
          {report.lastPath && (
            <a className="link" href={report.lastPath} onClick={linkClick}>
              {t.importLastReport}
            </a>
          )}
        </div>
      )}

      {draft && rows.laid && (
        <>
          {draft.books.length > 1 && (
            <label className="field import-sheet">
              <span>{t.sheet}</span>
              <select className="input" value={draft.sheetIdx} disabled={closed} onChange={(e) => sheet.openSheet(Number(e.target.value))}>
                {draft.books.map((b, i) => (
                  <option key={b.name} value={i}>
                    {b.name} ({Math.max(0, filledRows(b.grid) - 1)})
                  </option>
                ))}
              </select>
            </label>
          )}
          <Columns
            key={`columns-${draft.opened}`}
            rows={rows}
            mapping={draft.mapping}
            naming={naming}
            nameNote={draft.nameNote}
            disabled={aiBusy || closed}
            onChoose={sheet.setColumn}
            onName={setNamingColumn}
          />
          {aiConfigured && rows.laid.rows.length > 0 && (
            <AiRead
              sheet={sheet}
              rows={rows.laid.rows.length}
              ready={Boolean(me?.branding.importAiEnabled)}
              admin={me?.role === "admin"}
              disabled={reading || report.sending || closed}
              locked={closed}
              onBackToRules={() => sheet.backToRules(rows.choices)}
            />
          )}
          {draft.tidy && !draft.tidy.running && (
            <SmartReview
              rows={rows.review}
              total={rows.laid.rows.length}
              accepted={rows.accepted}
              decide={sheet.decide}
              names={names}
              readOnly={closed}
            />
          )}
          {draft.costUsd > 0 && <p className="sub smart-cost">{t.smartCost(t.usd(draft.costUsd))}</p>}
          <Preview key={`preview-${draft.opened}`} rows={rows} names={names} guestName={(id) => guestNames.get(id) ?? ""} />
          <ImportChanges changes={summary.changes} />
          <div className="stick-foot">
            {problem && !closed && <Notice tone="err">{problem}</Notice>}
            <div className="row-actions">
              <button type="button" className="btn primary" disabled={blocked} onClick={() => void commit()}>
                {report.sending ? <span className="spinner" /> : t.importCommit(summary.new)}
              </button>
              {draft.tidy && !draft.tidy.running && (
                <button type="button" className="btn" onClick={() => void downloadTidied(rows.rows, rows.choices, names)}>
                  {t.smartDownload}
                </button>
              )}
              <button type="button" className="btn" disabled={report.sending} onClick={() => (madeChoices ? setAsking(true) : leave())}>
                {t.cancel}
              </button>
            </div>
          </div>
        </>
      )}

      {namingColumn !== null && (
        <NameColumnSheet
          header={namingColumn}
          eventId={eventId}
          closed={closed}
          libraryFull={naming.libraryFull}
          onName={(label) => naming.nameColumn(namingColumn, label)}
          onClose={() => setNamingColumn(null)}
        />
      )}
      {asking && (
        <ConfirmSheet
          title={t.importCancelTitle}
          text={t.importCancelBody}
          confirm={t.importCancelConfirm}
          keep={t.importCancelKeep}
          danger
          act={leaving}
          onConfirm={async () => leave()}
          onClose={() => setAsking(false)}
        >
          {aiBusy && <p className="sub">{t.importCancelReading}</p>}
        </ConfirmSheet>
      )}
    </main>
  );
}
