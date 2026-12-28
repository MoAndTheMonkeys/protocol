import { memo, useMemo, useState, type ReactNode } from "react";
import { ROW_KINDS, type ClassifiedRow, type DetailDef, type RowKind } from "@protocol/domain";
import { t } from "../../strings.ts";
import { detailLabel, fmtDetail } from "../../details.tsx";
import { listSep } from "../../lib/i18n.ts";
import { StatusTag } from "../../ui.tsx";
import { rowsToReview, type Names } from "./sheet.ts";
import type { useImportRows } from "./useImportRows.ts";

const ROWS_AT_ONCE = 200;
type Filter = "review" | RowKind | "all";
type Column = { key: string; head: string; cell: (r: ClassifiedRow) => ReactNode };

export function Preview({
  rows: { rows, summary, mapped },
  names,
  guestName,
}: {
  rows: ReturnType<typeof useImportRows>;
  names: Names;
  guestName: (id: string) => string;
}) {
  const [picked, setPicked] = useState<Filter>("review");
  const [limit, setLimit] = useState(ROWS_AT_ONCE);
  const review = useMemo(() => rowsToReview(rows), [rows]);
  const filter = picked === "review" && review.length === 0 ? "all" : picked;
  const matching = useMemo(
    () => (filter === "all" ? rows : filter === "review" ? review : rows.filter((r) => r.kind === filter)),
    [rows, review, filter],
  );
  const columns = useMemo(() => columnsOf(rows, mapped, names), [rows, mapped, names]);
  const keys = useMemo(() => new Map(rows.map((r, i) => [r, i])), [rows]);
  const visible = matching.slice(0, limit);
  const left = matching.length - visible.length;
  const counts: Record<Filter, number> = {
    review: review.length,
    new: summary.new,
    duplicate: summary.duplicate,
    invalid: summary.invalid,
    all: summary.read,
  };
  const choose = (f: Filter) => {
    setPicked(f);
    setLimit(ROWS_AT_ONCE);
  };

  return (
    <section>
      <h2 className="section-title">{t.previewLead(summary.new, summary.read)}</h2>
      <div className="stbar-track import-bar" aria-hidden="true">
        {ROW_KINDS.filter((k) => counts[k] > 0).map((k) => (
          <i key={k} className={`stseg ${k}`} style={{ flexGrow: counts[k] }} />
        ))}
      </div>
      <div className="import-filter" role="group" aria-label={t.previewFilter}>
        {([...(review.length ? (["review"] as const) : []), ...ROW_KINDS, "all"] as const).map((k) => (
          <button
            key={k}
            type="button"
            className={k}
            aria-pressed={filter === k}
            disabled={counts[k] === 0 && filter !== k}
            onClick={() => choose(k)}
          >
            {t.previewKind[k]} <b>{counts[k]}</b>
          </button>
        ))}
      </div>
      <div className="tablewrap import-rows">
        <table className="data import-preview">
          <thead>
            <tr>
              <th>#</th>
              <th>{t.colKind}</th>
              <th>{t.colName}</th>
              {columns.map((c) => (
                <th key={c.key}>{c.head}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={3 + columns.length} className="empty-row">
                  {t.previewNone}
                </td>
              </tr>
            )}
            {visible.map((r) => (
              <PreviewRow key={keys.get(r)} r={r} columns={columns} guestName={guestName} />
            ))}
          </tbody>
        </table>
      </div>
      {left > 0 && (
        <div className="preview-more">
          <small>{t.previewShowing(visible.length, matching.length)}</small>
          <button type="button" className="btn small" onClick={() => setLimit((n) => n + ROWS_AT_ONCE)}>
            {t.previewMore(Math.min(ROWS_AT_ONCE, left), left)}
          </button>
        </div>
      )}
      {filter === "review" && left === 0 && rows.length > review.length && (
        <div className="preview-more">
          <small>{t.previewRestClean(rows.length - review.length)}</small>
          <button type="button" className="link" onClick={() => choose("all")}>
            {t.previewShowAll}
          </button>
        </div>
      )}
    </section>
  );
}

const PreviewRow = memo(function PreviewRow({
  r,
  columns,
  guestName,
}: {
  r: ClassifiedRow;
  columns: Column[];
  guestName: (id: string) => string;
}) {
  return (
    <tr className={`k-${r.kind}`}>
      <td className="pno">{r.row}</td>
      <td className="pkind">
        <span className={`pill ${r.kind}`}>{t.rowKind[r.kind]}</span>
      </td>
      <td className="pname">
        <span className="import-name">
          {r.honorific && <small>{r.honorific} </small>}
          <b className={r.duplicateBy.includes("name") ? "dup-hit" : undefined}>{r.name}</b>
        </span>
        {r.dupes.map((d) => (
          <small key={"row" in d ? `r${d.row}` : `g${d.guestId}`} className="dup-why">
            {"row" in d ? t.dupSameRow(d.by, d.row) : t.dupSameGuest(d.by, guestName(d.guestId))}
          </small>
        ))}
        {r.problems.map((p) => (
          <small key={p} className="dup-why">
            {t.problem[p]}
          </small>
        ))}
        {r.changes.length > 0 && <small className="row-changes">{r.changes.map((c) => t.change[c]).join(listSep)}</small>}
      </td>
      {columns.map((c) => (
        <td key={c.key} className={c.key === "phone" || c.key === "position" ? `p${c.key}` : "dcell"}>
          {c.cell(r)}
        </td>
      ))}
    </tr>
  );
});

function columnsOf(rows: ClassifiedRow[], details: DetailDef[], names: Names): Column[] {
  const shownWhen = (some: (r: ClassifiedRow) => unknown, column: Column) => (rows.some(some) ? [column] : []);
  return [
    { key: "position", head: t.colPosition, cell: (r) => [r.position, r.entity].filter(Boolean).join(listSep) },
    {
      key: "phone",
      head: t.phone,
      cell: (r) => r.phone && <bdi className={r.duplicateBy.includes("phone") ? "dup-hit" : undefined}>{r.phone}</bdi>,
    },
    ...shownWhen((r) => r.typeId, { key: "type", head: t.colType, cell: (r) => names.type.get(r.typeId ?? "") }),
    ...shownWhen((r) => r.sessionId, { key: "session", head: t.session, cell: (r) => names.session.get(r.sessionId ?? "") }),
    ...shownWhen((r) => r.seats !== 1, { key: "seats", head: t.colSeats, cell: (r) => t.seatsN(r.seats) }),
    ...shownWhen((r) => r.status !== "not_called", { key: "status", head: t.colStatus, cell: (r) => <StatusTag status={r.status} /> }),
    ...details.map((d) => ({ key: d.id, head: detailLabel(d), cell: (r: ClassifiedRow) => <DetailCell def={d} row={r} /> })),
  ];
}

function DetailCell({ def, row }: { def: DetailDef; row: ClassifiedRow }) {
  const misfit = row.detailMisfits[def.id];
  if (misfit === undefined) return fmtDetail(def, row.details[def.id]);
  return (
    <>
      <span className="misfit">{misfit}</span>
      <small className="dup-why">{t.detailMisfit(t.detailKind[def.kind])}</small>
    </>
  );
}
