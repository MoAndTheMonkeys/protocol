import type { AiChange, ImportCandidate, SmartRow } from "@protocol/domain";
import { t } from "../../strings.ts";
import { listSep } from "../../lib/i18n.ts";
import type { Names } from "./sheet.ts";

const SAID_BY_CHANGE: Record<string, AiChange> = { two_people: "split", not_a_guest: "not_a_guest" };

export function SmartReview({
  rows,
  total,
  accepted,
  decide,
  names,
  readOnly,
}: {
  rows: SmartRow[];
  total: number;
  accepted: (r: SmartRow) => boolean;
  decide: (rows: number[], on: boolean) => void;
  names: Names;
  readOnly: boolean;
}) {
  const everyRow = rows.map((r) => r.base.row);
  return (
    <section className="smart-review" aria-label={t.smartReviewTitle}>
      <div className="smart-review-head">
        <div>
          <h2 className="section-title">{t.smartReviewTitle}</h2>
          <p className="sub">{t.smartReviewSub(rows.length, total)}</p>
        </div>
        {rows.some((r) => r.proposed) && (
          <div className="row-actions">
            <button type="button" className="btn small" disabled={readOnly} onClick={() => decide(everyRow, true)}>
              {t.smartAcceptAll}
            </button>
            <button type="button" className="btn small" disabled={readOnly} onClick={() => decide(everyRow, false)}>
              {t.smartRejectAll}
            </button>
          </div>
        )}
      </div>
      {rows.length > 0 && (
        <ul className="smart-list">
          {rows.map((r) => (
            <Suggestion
              key={r.base.row}
              row={r}
              on={accepted(r)}
              names={names}
              readOnly={readOnly}
              decide={(on) => decide([r.base.row], on)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Suggestion({
  row: r,
  on,
  names,
  readOnly,
  decide,
}: {
  row: SmartRow;
  on: boolean;
  names: Names;
  readOnly: boolean;
  decide: (on: boolean) => void;
}) {
  const reason = r.reason && !r.changes.includes(SAID_BY_CHANGE[r.reason]!) ? t.smartReason[r.reason] : "";
  return (
    <li className={`smart-item${r.proposed && on ? " on" : ""}${r.unclear ? " unclear" : ""}`}>
      <div className="smart-item-head">
        <b>{t.smartRow(r.base.row)}</b>
        <span className="smart-chips">
          {r.changes.map((c) => (
            <span key={c} className={`pill${c === "unclear" || c === "not_a_guest" ? " invalid" : ""}`}>
              {t.smartChange[c]}
            </span>
          ))}
          {reason && <span className="pill">{reason}</span>}
        </span>
        {r.proposed && (
          <div className="seg smart-choice" role="group">
            <button type="button" aria-pressed={on} disabled={readOnly} onClick={() => decide(true)}>
              {t.smartAccepted}
            </button>
            <button type="button" aria-pressed={!on} disabled={readOnly} onClick={() => decide(false)}>
              {t.smartRejected}
            </button>
          </div>
        )}
      </div>
      <div className="smart-cols">
        <div>
          <small className="smart-label">{t.smartOld}</small>
          <PersonLine c={r.base} names={names} />
        </div>
        <div>
          <small className="smart-label">{t.smartNew}</small>
          {r.proposed ? (
            r.proposed.map((p, i) => <PersonLine key={i} c={p} names={names} />)
          ) : (
            <small>{r.changes.includes("not_a_guest") ? t.smartKept : t.smartNoAnswer}</small>
          )}
        </div>
      </div>
      {r.guards.some((g) => g.startsWith("invented")) && <small className="smart-guard">{t.smartGuarded}</small>}
    </li>
  );
}

function PersonLine({ c, names }: { c: ImportCandidate; names: Names }) {
  const extra = [c.position, c.entity, names.type.get(c.typeId ?? ""), names.session.get(c.sessionId ?? ""), c.notes].filter(Boolean);
  return (
    <div className="smart-person">
      <div>
        {c.honorific && <small>{c.honorific} </small>}
        <b>{c.name || "؟"}</b> <span className="smart-seats">{c.seats}</span>
      </div>
      {extra.length > 0 && <small>{extra.join(listSep)}</small>}
    </div>
  );
}
