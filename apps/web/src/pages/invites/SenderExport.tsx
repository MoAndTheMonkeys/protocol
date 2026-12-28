import { useState } from "react";
import { senderAudience, type ExportHandoff, type Guest, type SenderLang, type SendView } from "@protocol/domain";
import { t } from "../../strings.ts";
import { ApiError } from "../../lib/api.ts";
import { fmtDateTime } from "../../lib/format.ts";
import { linkClick } from "../../lib/router.ts";
import { downloadSenderSheet, takeExportStep, type ExportStep } from "../../lib/sender.ts";
import { isEn } from "../../lib/i18n.ts";
import { Notice, useAction } from "../../kit.tsx";
import { Icon, SepLine } from "../../ui.tsx";
import { Choice } from "./compose.tsx";

const EXPORTS_SHOWN_ON_THE_CARD = 5;
const HANDOFF_TONE: Record<ExportHandoff["state"], string> = { prepared: "waits", handed_off: "answered", cancelled: "" };

export function exportStepSaid(step: ExportStep, taken: Awaited<ReturnType<typeof takeExportStep>>): string {
  if (step === "handoff") return t.sndHandedOffToast;
  const removed = taken.removed ?? 0;
  return removed > 0 ? t.sndExportCancelledToast(removed, taken.kept ?? 0) : t.sndHandoffError.export_cancelled!;
}

export function ExportLine({
  eventId,
  x,
  canAct,
  onChanged,
  toast,
}: {
  eventId: string;
  x: SendView;
  canAct: boolean;
  onChanged: () => void;
  toast: (text: string) => void;
}) {
  const act = useAction((e) => (e instanceof ApiError && t.sndHandoffError[e.code]) || t.errorGeneric);
  const h = x.handoff;
  if (!h) return null;

  const take = async (step: ExportStep) => {
    await act.run(async () => toast(exportStepSaid(step, await takeExportStep(eventId, x.id, step))));
    onChanged();
  };
  const stepAt = h.state === "cancelled" ? x.doneAt : h.at;
  return (
    <li className={h.state === "prepared" ? "waits" : undefined}>
      <SepLine
        as="div"
        className="sendlog-what"
        parts={[t.kindName[x.kind], t.channelName[x.channel], t.guestsN(x.queued), x.skipped > 0 && t.sendSkipped(x.skipped)]}
      />
      <span className={`ms ${HANDOFF_TONE[h.state]}`}>{t.sndHandoffState[h.state]}</span>
      <small>
        {h.state !== "prepared" && stepAt !== null
          ? t.sndHandoffWhen(fmtDateTime(stepAt), h.by ?? "")
          : `${fmtDateTime(x.createdAt)}${x.createdBy ? ` · ${x.createdBy}` : ""}`}
      </small>
      {h.state === "prepared" && h.proven > 0 && <small className="line">{t.sndAnswersCameBack(h.proven, h.prepared)}</small>}
      {h.state === "cancelled" && h.proven > 0 && <small className="line">{t.sndCancelKept(h.proven)}</small>}
      {h.state === "prepared" && canAct && (
        <span className="line row-actions">
          <button type="button" className="btn small primary" disabled={act.busy} onClick={() => void take("handoff")}>
            {t.sndHandOff}
          </button>
          <button type="button" className="btn small" disabled={act.busy} onClick={() => void take("cancel")}>
            {h.proven > 0 ? t.sndCancelTheRest : t.sndCancelExport}
          </button>
        </span>
      )}
      {act.error && <Notice tone="err">{act.error}</Notice>}
    </li>
  );
}

export function SenderExport({
  eventId,
  eventName,
  list,
  stopped,
  open,
  exports,
  onDone,
  toast,
}: {
  eventId: string;
  eventName: string;
  list: Guest[];
  stopped: ReadonlySet<string>;
  open: boolean;
  exports: readonly SendView[];
  onDone: () => void;
  toast: (text: string) => void;
}) {
  const [links, setLinks] = useState(true);
  const [lang, setLang] = useState<SenderLang>(isEn ? "en" : "ar");
  const [unfolded, setUnfolded] = useState(false);
  const act = useAction((e) => (e instanceof ApiError && t.sndExportError[e.code]) || t.errorGeneric);
  const { rows, skipped } = senderAudience(list, stopped);
  const left = (reason: (typeof skipped)[number]["reason"]) => skipped.filter((x) => x.reason === reason).length;
  const noPhone = left("no_phone");
  const stop = left("do_not_message");
  const waiting = exports.some((x) => x.handoff?.state === "prepared");

  const download = () =>
    act.run(async () => {
      const ids = rows.map((g) => g.id);
      const made = await downloadSenderSheet(eventId, eventName, ids, links, lang);
      toast(t.sndDownloaded(made.rows.length));
      onDone();
    });

  return (
    <details className="outside" open={unfolded || waiting} onToggle={(e) => setUnfolded(e.currentTarget.open)}>
      <summary>
        <Icon name="sms" />
        <h2>{t.sndCardTitle}</h2>
        <Icon name="chev" />
      </summary>
      <p className="sub">{t.sndCardSub}</p>
      {exports.length > 0 && (
        <>
          <h3 className="lbl">{t.sndExportsTitle}</h3>
          <ul className="sendlog">
            {exports.slice(0, EXPORTS_SHOWN_ON_THE_CARD).map((x) => (
              <ExportLine key={x.id} eventId={eventId} x={x} canAct={open} onChanged={onDone} toast={toast} />
            ))}
          </ul>
        </>
      )}
      <p className="sendto-line">
        <b>{t.sndInFile(t.guestsN(rows.length))}</b>
      </p>
      {skipped.length > 0 && (
        <ul className="leftout">
          {stop > 0 && <li>{t.sndStopped(stop)}</li>}
          {noPhone > 0 && <li>{t.sndNoPhone(noPhone)}</li>}
        </ul>
      )}
      <label className="check">
        <input type="checkbox" checked={links} onChange={(e) => setLinks(e.target.checked)} />
        <span>
          {t.sndLinks}
          <small className="hint">
            {t.sndLinksHint} {t.sndLinksWarn}
          </small>
        </span>
      </label>
      <h3 className="lbl">{t.sndLang}</h3>
      <Choice
        label={t.sndLang}
        value={lang}
        onChange={setLang}
        options={[
          ["ar", t.sndLangAr],
          ["en", t.sndLangEn],
        ]}
      />
      {act.error && <Notice tone="err">{act.error}</Notice>}
      <div className="row-actions">
        <button
          type="button"
          className="btn outline snd-download"
          disabled={!open || act.busy || rows.length === 0}
          onClick={() => void download()}
        >
          <Icon name="download" size={18} />
          <span>{act.busy ? t.sndDownloading : t.sndDownload(rows.length)}</span>
        </button>
        <a className="btn" href={`/e/${eventId}/answers`} onClick={linkClick}>
          <Icon name="inbox" size={18} />
          {t.sndImportLink}
        </a>
      </div>
      <p className="hint">
        {t.sndLogged} {t.sndPreparedNote}
      </p>
    </details>
  );
}
