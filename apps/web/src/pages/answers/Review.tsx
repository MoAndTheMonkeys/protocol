import { useState } from "react";
import { SENDER_GROUPS } from "@protocol/domain";
import { t } from "../../strings.ts";
import { fmtDateTime } from "../../lib/format.ts";
import { statusLabel } from "../../lib/words.ts";
import { Icon, SepLine, StatusTag } from "../../ui.tsx";
import { Funnel } from "../invites/Funnel.tsx";
import type { AnswersImport, PreviewRow } from "./useAnswersImport.ts";

const PREVIEW_STEP = 200;
const LONGEST_WORD_TO_TEACH = 40;
const TONE = { change: "ok", conflict: "warn", unclear: "err" } as const;

function ReviewRow({ r, a, isAdmin }: { r: PreviewRow; a: AnswersImport; isAdmin: boolean }) {
  const { words } = a;
  const answer = r.answerText.trim();
  const teachable = isAdmin && words && r.reason === "unclear_answer" && answer && r.answerText.length <= LONGEST_WORD_TO_TEACH;
  const teach = (kind: "confirmed" | "declined") => words && void a.saveWords({ ...words, [kind]: [...words[kind], r.answerText] });
  return (
    <li className="guest outrow">
      <span className="name">{r.guestName ?? r.sheetName}</span>
      <span className="outrow-answer">
        {r.from && r.to && r.from !== r.to ? (
          <b>{t.sndFromTo(statusLabel(r.from), statusLabel(r.to))}</b>
        ) : (
          r.from && <StatusTag status={r.from} />
        )}
        {r.flag && (
          <span className="flag">
            <Icon name="flag" size={13} />
            {r.needsCall ? t.sndAlreadyFlagged : t.sndFlagNote}
          </span>
        )}
      </span>
      <SepLine
        as="div"
        className="why"
        parts={[
          r.answerText && t.sndAnswerWas(r.answerText),
          r.reason && t.sndReason[r.reason],
          r.group === "conflict" && r.changedBy && r.changedAt && t.sndChangedBy(r.changedBy, fmtDateTime(r.changedAt)),
          r.guestName && r.sheetName && r.sheetName !== r.guestName && t.sndInSheet(r.sheetName),
          r.phoneTail && <span dir="auto">{t.sndPhoneTail(r.phoneTail)}</span>,
          t.sndRow(r.row),
        ]}
      />
      {r.group === "conflict" && (
        <label className="check">
          <input type="checkbox" checked={a.ticked.has(r.row)} onChange={(e) => a.tick([r.row], e.target.checked)} />
          <span>{t.sndTick}</span>
        </label>
      )}
      {teachable && (
        <div className="row-actions">
          <span className="hint">{t.sndTeach(r.answerText)}</span>
          <button type="button" className="btn small" onClick={() => teach("confirmed")}>
            {t.sndTeachConfirm}
          </button>
          <button type="button" className="btn small" onClick={() => teach("declined")}>
            {t.sndTeachDecline}
          </button>
        </div>
      )}
    </li>
  );
}

export function Review({ a, isAdmin }: { a: AnswersImport; isAdmin: boolean }) {
  const { preview, group, conflicts, willChange, willFlag } = a;
  const [more, setMore] = useState<{ of: unknown; group: unknown; steps: number }>({ of: null, group: null, steps: 0 });
  if (!preview) return null;
  const rows = preview.rows.filter((r) => r.group === group);
  const steps = more.of === preview && more.group === group ? more.steps : 0;
  const visible = rows.slice(0, PREVIEW_STEP * (steps + 1));
  const left = rows.length - visible.length;
  const nothing = willChange === 0 && willFlag === 0;
  return (
    <>
      <Funnel
        rows={SENDER_GROUPS.map((k) => ({
          key: k,
          n: preview.summary[k],
          label: t.sndGroup[k],
          ...(k in TONE ? { tone: TONE[k as keyof typeof TONE] } : {}),
        }))}
        of={preview.summary.read}
        label={t.sndPreviewTitle}
        chosen={group}
        onChoose={a.setGroup}
      />
      <div className="row-actions">
        <button type="button" className="btn primary" disabled={a.busy || nothing} onClick={() => void a.commit()}>
          {a.busy ? <span className="spinner" /> : nothing ? t.sndNothing : t.sndCommit(willChange, willFlag)}
        </button>
      </div>
      <p className="hint">
        {t.sndRowsRead(preview.summary.read)}.{" "}
        {preview.lastExport ? t.sndLastExport(fmtDateTime(preview.lastExport.at), preview.lastExport.by ?? "") : t.sndNoExport}
      </p>
      {group && <p className="review-head">{t.sndGroupHint[group]}</p>}
      {group === "conflict" && conflicts.length > 1 && (
        <label className="check">
          <input
            type="checkbox"
            checked={conflicts.every((r) => a.ticked.has(r.row))}
            onChange={(e) =>
              a.tick(
                conflicts.map((r) => r.row),
                e.target.checked,
              )
            }
          />
          <span>{t.sndTickAll(conflicts.length)}</span>
        </label>
      )}
      <ul className="list outlist review">
        {visible.map((r) => (
          <ReviewRow key={r.row} r={r} a={a} isAdmin={isAdmin} />
        ))}
      </ul>
      {left > 0 && (
        <div className="preview-more">
          <small>{t.answersPreviewShowing(visible.length, rows.length)}</small>
          <button type="button" className="btn small" onClick={() => setMore({ of: preview, group, steps: steps + 1 })}>
            {t.previewMore(Math.min(PREVIEW_STEP, left), left)}
          </button>
        </div>
      )}
    </>
  );
}
