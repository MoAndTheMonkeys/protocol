import { memo, useDeferredValue, useMemo, type ReactNode } from "react";
import { computeReport, detailBreakdown, type DetailDef, type ReportGuest } from "@protocol/domain";
import { t } from "../strings.ts";
import { ShareRows } from "../figures.tsx";
import { detailLabel, fmtDetail } from "../details.tsx";
import { statusLabel } from "../lib/words.ts";
import { DEFAULT_LOGO } from "../lib/brand.ts";
import { useEvent, useGuests, type Me } from "../lib/data.ts";
import { fmtDateTime, fmtEventDate } from "../lib/format.ts";
import { useTitle } from "../lib/router.ts";
import { useSaveInFlight } from "../lib/savesInFlight.ts";
import { EventUnavailable, Icon, isNotFound, Kpi, PageError, PageLoading, SepLine } from "../ui.tsx";
import { evName, listSep, pick, typeName } from "../lib/i18n.ts";

const FIRST_DRAWN_ROWS = 40;

const fullName = (g: ReportGuest) => [g.honorific, g.name].filter(Boolean).join(" ");

const GuestTable = memo(function GuestTable({
  rows,
  withStatus = false,
  typeNames,
  columnDetails,
}: {
  rows: ReportGuest[];
  withStatus?: boolean;
  typeNames: ReadonlyMap<string, string>;
  columnDetails: DetailDef[];
}) {
  const drawn = useDeferredValue(rows, rows.slice(0, FIRST_DRAWN_ROWS));
  return (
    <div className="tablewrap report-guests">
      <table className="data">
        <thead>
          <tr>
            <th>#</th>
            <th>{t.colName}</th>
            <th>{t.colPosition}</th>
            <th>{t.colType}</th>
            <th>{t.colSeats}</th>
            {columnDetails.map((d) => (
              <th key={d.id}>{detailLabel(d)}</th>
            ))}
            {withStatus && <th>{t.colStatus}</th>}
          </tr>
        </thead>
        <tbody>
          {drawn.map((g, i) => (
            <tr key={g.id}>
              <td>{i + 1}</td>
              <td>
                <b>{fullName(g)}</b>
              </td>
              <td>{[g.position, g.entity].filter(Boolean).join(listSep)}</td>
              <td>{g.typeId ? (typeNames.get(g.typeId) ?? "") : ""}</td>
              <td>{g.seats}</td>
              {columnDetails.map((d) => (
                <td key={d.id}>{fmtDetail(d, g.details?.[d.id], { long: true })}</td>
              ))}
              {withStatus && <td>{statusLabel(g.status)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});

export function Report({ eventId, me }: { eventId: string; me: Me }) {
  const ev = useEvent(eventId);
  const sync = useGuests(eventId);
  useTitle(`${t.reportTitle}: ${evName(ev.data)}`);

  const guestsArrived = sync.query.data !== undefined;
  const lastGoodRefresh = sync.query.data?.syncedAt;
  const saveNotLanded = useSaveInFlight(sync.query.data?.byId);
  const report = useMemo(() => {
    if (!ev.data || !guestsArrived) return null;
    return computeReport(
      sync.guests,
      ev.data.sessions,
      ev.data.types.map((x) => ({ ...x, name: typeName(x) })),
    );
  }, [ev.data, guestsArrived, sync.guests]);
  const tables = useMemo(
    () => ({
      typeNames: new Map((ev.data?.types ?? []).map((x) => [x.id, typeName(x)])),
      columnDetails: (ev.data?.details ?? []).filter((d) => d.show.report && d.kind !== "choice" && d.kind !== "yesno"),
    }),
    [ev.data],
  );

  if (ev.isLoading || (sync.query.isPending && !sync.query.isFetched)) return <PageLoading />;
  if (isNotFound(ev.error, sync.query.error)) return <EventUnavailable />;
  if (!ev.data)
    return (
      <PageError
        title={t.reportTitle}
        what={t.loadWhat.report}
        onRetry={() => {
          void ev.refetch();
          if (sync.query.isError) void sync.refresh();
        }}
      />
    );
  if (!report || lastGoodRefresh === undefined)
    return <PageError title={t.reportTitle} what={t.loadWhat.guests} onRetry={() => void sync.refresh()} />;
  const e = ev.data;
  const asOf = fmtDateTime(lastGoodRefresh);
  const refreshFailed = sync.query.isError;
  const b = me.branding;
  const shownDetails = e.details.filter((d) => d.show.report && (d.kind === "choice" || d.kind === "yesno"));
  const freshness = [
    refreshFailed && { dot: "off", text: t.reportRefreshFailed(asOf) },
    saveNotLanded && { dot: "wait", text: t.reportSaving },
  ].filter((x) => x !== false);
  const lists = [
    { title: t.largest, rows: report.largestDelegations },
    ...report.confirmedBySession.map((s) => ({
      title: `${t.confirmedList(s.name ?? t.noSession)} (${s.guests.length})`,
      rows: s.guests,
    })),
    { title: `${t.declinedList} (${report.declinedList.length})`, rows: report.declinedList },
    { title: `${t.pendingList} (${report.pendingList.length})`, rows: report.pendingList, withStatus: true },
  ].filter((x) => x.rows.length > 0);

  return (
    <main className="page report">
      <div className="report-tools noprint">
        <button className="btn primary" onClick={() => window.print()}>
          <Icon name="print" />
          {t.print}
        </button>
        {freshness.map((x) => (
          <div key={x.dot} className="sync" role="status">
            <span className={`dot ${x.dot}`} />
            <span>{x.text}</span>
          </div>
        ))}
      </div>
      <div className="paper">
        <div className="rhead">
          <div>
            <h1>{t.reportTitle}</h1>
            <SepLine as="div" parts={[<b>{evName(e)}</b>, e.startsOn ? fmtEventDate(e.startsOn) : null, e.venue]} />
          </div>
          <img src={b.logo ?? DEFAULT_LOGO} alt={pick(b.nameAr, b.nameEn)} />
        </div>
        <p className="report-lead">{t.reportLead(report)}</p>

        <div className="kpis">
          <Kpi label={t.kpiGuests} value={report.totalGuests} note={t.seatsN(report.totalSeats)} />
          <Kpi label={t.kpiConfirmed} value={report.confirmed} note={`${t.kpiSeats}: ${report.confirmedSeats}`} />
          <Kpi label={t.kpiRate} value={t.pct(report.confirmationRate)} note={`${t.kpiDeclined}: ${report.declined}`} />
          <Kpi label={t.kpiPending} value={report.pending} />
        </div>

        <h2>{t.bySession}</h2>
        <ShareRows
          rows={report.bySession.map((s) => ({
            id: s.id,
            name: s.name ?? t.noSession,
            part: s.seats,
            whole: report.confirmedSeats,
            words: String(s.seats),
          }))}
        />

        <div className="report-pair">
          <Figures
            title={t.byStatus}
            rows={(["confirmed", "declined", "no_answer", "not_called", "tentative"] as const)
              .filter((s) => report.byStatus[s] > 0 || s !== "tentative")
              .map((s) => [
                statusLabel(s),
                <b>{report.byStatus[s]}</b>,
                t.pct(report.totalGuests ? Math.round((report.byStatus[s] / report.totalGuests) * 1000) / 10 : 0),
              ])}
          />
          <Figures
            title={t.byType}
            head={[t.colType, t.kpiGuests, t.kpiConfirmed, t.colSeats]}
            rows={report.byType.map((x) => [x.name ?? t.noType, x.total, x.confirmed, x.seats])}
          />
          {report.byRank.length > 1 && (
            <Figures
              title={t.byRank}
              head={[t.honorific, t.kpiGuests, t.kpiConfirmed]}
              rows={report.byRank.map((r) => [t.rank[r.rank], r.total, r.confirmed])}
            />
          )}
          {shownDetails.map((d) => (
            <Figures
              key={d.id}
              title={detailLabel(d)}
              head={[t.reportDetailValue, t.kpiGuests, t.kpiConfirmed, t.kpiSeats]}
              rows={detailBreakdown(sync.guests, d).map((r) => [
                r.value === null ? t.noValue : fmtDetail(d, r.value),
                r.total,
                r.confirmed,
                r.seats,
              ])}
            />
          ))}
        </div>

        {lists.map((x) => (
          <section key={x.title}>
            <h2>{x.title}</h2>
            <GuestTable rows={x.rows} withStatus={"withStatus" in x} {...tables} />
          </section>
        ))}

        <SepLine
          className="note"
          parts={[
            pick(b.nameAr, b.nameEn),
            t.reportAt(asOf),
            refreshFailed ? t.reportFootStale : null,
            saveNotLanded ? t.reportFootSaving : null,
          ]}
        />
      </div>
    </main>
  );
}

function Figures({ title, head, rows }: { title: string; head?: string[]; rows: ReactNode[][] }) {
  return (
    <section>
      <h2>{title}</h2>
      <div className="tablewrap">
        <table className="data">
          {head && (
            <thead>
              <tr>
                {head.map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.map((cells, i) => (
              <tr key={i}>
                {cells.map((cell, k) => (
                  <td key={k}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
