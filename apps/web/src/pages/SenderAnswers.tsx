import { useRef, type ReactNode } from "react";
import { answersOpen, proposeSenderMapping, SENDER_FIELDS, type SenderTarget } from "@protocol/domain";
import { t } from "../strings.ts";
import { useEvent, type Me } from "../lib/data.ts";
import { fmtDateTime } from "../lib/format.ts";
import { listSep } from "../lib/i18n.ts";
import { linkClick, useTitle } from "../lib/router.ts";
import type { SheetData } from "../lib/sender.ts";
import { Notice, PageHead } from "../kit.tsx";
import { Icon, Loading, PageError, PageLoading } from "../ui.tsx";
import { AnswerWordsCard } from "./answers/AnswerWords.tsx";
import { Review } from "./answers/Review.tsx";
import { useAnswersImport, type AnswersImport } from "./answers/useAnswersImport.ts";

const EXAMPLES_SHOWN = 2;

function Step({ n, state, children }: { n: 1 | 2 | 3; state: "done" | "now" | "next"; children?: ReactNode }) {
  return (
    <li className={state} aria-current={state === "now" ? "step" : undefined}>
      <h2>
        <i>{state === "done" ? <Icon name="check" size={16} /> : n}</i>
        {t.sndSteps[n - 1]}
      </h2>
      {children && <div className="step-body">{children}</div>}
    </li>
  );
}

function ChooseFile({ a }: { a: AnswersImport }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="row-actions">
      {a.sheets && <b dir="auto">{a.fileName}</b>}
      <button type="button" className={`btn ${a.sheets ? "small" : "primary"}`} disabled={a.busy} onClick={() => input.current?.click()}>
        <Icon name="upload" size={18} />
        {a.sheets ? t.sndOther : t.sndChoose}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        disabled={a.busy}
        accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
        onChange={(e) => {
          void a.onFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {!a.sheets && <span className="hint">{t.sndFileHint}</span>}
      {a.sheets && a.sheets.length > 1 && (
        <label className="field">
          <span>{t.sndSheet}</span>
          <select className="input" disabled={a.busy} value={a.sheetIdx} onChange={(e) => a.pickSheet(Number(e.target.value))}>
            {a.sheets.map((s, i) => (
              <option key={s.name} value={i}>
                {s.name} ({s.rows.length})
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

function columnsGuessed(sheet: SheetData): boolean {
  const found = new Set(Object.values(proposeSenderMapping(sheet.headers)));
  return (found.has("phone") || found.has("name")) && (found.has("answer") || found.has("delivery"));
}

function Columns({ a, sheet }: { a: AnswersImport; sheet: SheetData }) {
  const used = SENDER_FIELDS.flatMap((f) => sheet.headers.filter((h) => a.mapping[h] === f).map((h) => `${t.sndField[f]}: ${h}`));
  return (
    <details key={`${a.fileName} ${sheet.name}`} open={!columnsGuessed(sheet)}>
      <summary>
        <span>{used.join(listSep) || t.sndMapTitle}</span>
        <span className="link">{t.choose}</span>
      </summary>
      <p className="sub">{t.sndMapSub}</p>
      <div className="colmap">
        {sheet.headers.map((h) => (
          <label key={h}>
            <b>{h}</b>
            <small>
              {sheet.rows
                .slice(0, EXAMPLES_SHOWN)
                .map((r) => String(r[h] ?? ""))
                .filter(Boolean)
                .join(listSep)}
            </small>
            <select
              className="input"
              disabled={a.busy}
              aria-label={h}
              value={a.mapping[h] ?? "ignore"}
              onChange={(e) => a.setMapping({ ...a.mapping, [h]: e.target.value as SenderTarget })}
            >
              <option value="ignore">{t.sndField.ignore}</option>
              {SENDER_FIELDS.map((f) => (
                <option key={f} value={f}>
                  {t.sndField[f]}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </details>
  );
}

function undoSays(a: AnswersImport): string | null {
  if (!a.undo) return null;
  if (a.undo.kind === "undone") return a.undo.text;
  if (a.undo.code === "event_closed") return a.open ? null : t.sndClosed;
  return a.undo.code === "already_undone" ? t.sndAlreadyUndone : t.sndUndoFailed;
}

function UndoNotice({ a }: { a: AnswersImport }) {
  const says = undoSays(a);
  return (
    says && (
      <div className={`notice ${a.undo?.kind === "undone" ? "info" : "err"}`} role="status">
        {says}
      </div>
    )
  );
}

function Saved({ a, done }: { a: AnswersImport; done: NonNullable<AnswersImport["done"]> }) {
  const undone = done.undoneAt !== null || a.past.some((x) => x.id === done.importId && x.undoneAt !== null);
  const undoFinished = a.undo?.id === done.importId && (a.undo.kind === "undone" || a.undo.code === "already_undone");
  const says = undoSays(a);
  return (
    <>
      <PageHead title={t.sndDoneTitle} />
      {!a.open && says !== t.sndClosed && <Notice tone="warn">{t.sndClosed}</Notice>}
      <Notice tone="ok">{t.sndDone(done.changed, done.flagged)}</Notice>
      {done.staleSkipped > 0 && <Notice tone="warn">{t.sndStale(done.staleSkipped)}</Notice>}
      {done.untickedConflicts > 0 && <Notice tone="info">{t.sndUnticked(done.untickedConflicts)}</Notice>}
      {undone && !says && <Notice tone="info">{t.sndUndoneTag}</Notice>}
      <UndoNotice a={a} />
      {a.open && !undone && !undoFinished && (
        <div className="row-actions">
          <button type="button" className="btn danger" disabled={a.busy} onClick={() => void a.undoImport(done.importId)}>
            {a.busy ? <span className="spinner" /> : t.sndUndo}
          </button>
        </div>
      )}
    </>
  );
}

function PastImports({ a }: { a: AnswersImport }) {
  if (!a.past.length) return null;
  return (
    <section>
      <h2 className="section-title">{t.sndHistory}</h2>
      <UndoNotice a={a} />
      <ul className="sendlog">
        {a.past.map((x) => (
          <li key={x.id}>
            <span className="sendlog-what">
              {x.fileName ?? ""} · {t.sndHistoryLine(x.changed, x.flagged)}
            </span>
            {x.undoneAt && <span className="ms">{t.sndUndoneTag}</span>}
            <small>
              {fmtDateTime(x.createdAt)}
              {x.createdBy ? ` · ${x.createdBy}` : ""}
              {!x.undoneAt && a.open && (
                <>
                  {" · "}
                  <button type="button" className="link" disabled={a.busy} onClick={() => void a.undoImport(x.id)}>
                    {t.sndUndo}
                  </button>
                </>
              )}
            </small>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SenderAnswers({ eventId, me }: { eventId: string; me: Me }) {
  useTitle(t.sndTitle);
  const ev = useEvent(eventId);
  const isAdmin = me.grants.includes("library.manage");
  const a = useAnswersImport(eventId, Boolean(ev.data), (undo) => {
    const waitingForStatus = undo?.kind === "refused" && undo.code === "event_closed" && ev.dataUpdatedAt <= undo.refusedAt;
    return Boolean(ev.data && answersOpen(ev.data.status)) && !waitingForStatus;
  });

  if (ev.isLoading) return <PageLoading />;
  if (!ev.data) return <PageError title={t.sndTitle} what={t.loadWhat.answers} onRetry={() => void ev.refetch()} />;
  const back = (
    <div className="row-actions">
      <a className="btn small" href={`/e/${eventId}/invitations`} onClick={linkClick}>
        {t.sndToInvitations}
      </a>
      <a className="btn small" href={`/e/${eventId}`} onClick={linkClick}>
        {t.sndToGuests}
      </a>
    </div>
  );
  if (a.done)
    return (
      <main className="page">
        <Saved a={a} done={a.done} />
        {back}
      </main>
    );
  const { sheet } = a;
  return (
    <main className="page">
      <PageHead title={t.sndTitle} />
      <p className="sub">{t.sndSub}</p>
      {!a.open && <Notice tone="warn">{t.sndClosed}</Notice>}
      {a.err && <Notice tone="err">{a.err}</Notice>}
      {a.open && (
        <ol className="steps">
          <Step n={1} state={sheet ? "done" : "now"}>
            <ChooseFile a={a} />
          </Step>
          <Step n={2} state={!sheet ? "next" : a.preview ? "done" : "now"}>
            {sheet && <Columns a={a} sheet={sheet} />}
          </Step>
          <Step n={3} state={a.preview ? "now" : "next"}>
            {sheet && (
              <>
                {a.previewError && <Notice tone="err">{a.previewError}</Notice>}
                {a.checking && <Loading />}
                <Review a={a} isAdmin={isAdmin} />
              </>
            )}
          </Step>
        </ol>
      )}
      <PastImports a={a} />
      <AnswerWordsCard words={a.words} isAdmin={isAdmin} onSave={a.saveWords} />
      {back}
    </main>
  );
}
