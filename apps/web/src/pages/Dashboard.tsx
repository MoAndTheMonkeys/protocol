import { useMemo } from "react";
import { computeReport, daysUntil, isStatus, riyadhDay, STATUSES, type ArrivalSummary, type Status, type Tally } from "@protocol/domain";
import { t } from "../strings.ts";
import { ShareRows } from "../figures.tsx";
import { useActivity, useEvent, useGuests, type ActivityItem, type Me } from "../lib/data.ts";
import { fmtEventDay, fmtTime, minutesAgo } from "../lib/format.ts";
import { lineBy } from "../lib/guestList.ts";
import { evName, pick, typeName } from "../lib/i18n.ts";
import { useTitle } from "../lib/router.ts";
import { useArrivalSummary } from "../lib/seating.ts";
import { statusLabel } from "../lib/words.ts";
import { PageHead, Pulse } from "../kit.tsx";
import { EventUnavailable, isNotFound, Kpi, Loading, PageError, PageLoading } from "../ui.tsx";

export function Dashboard({ eventId, me }: { eventId: string; me: Me }) {
  const ev = useEvent(eventId);
  const sync = useGuests(eventId);
  const feed = useActivity(eventId);
  const arrivals = useArrivalSummary(eventId);
  useTitle(`${t.dashTitle}: ${evName(ev.data)}`);

  const figures = useMemo(() => {
    if (!ev.data || !sync.query.data) return null;
    const report = computeReport(
      sync.guests,
      ev.data.sessions,
      ev.data.types.map((x) => ({ ...x, name: typeName(x) })),
    );
    const byStatus = Object.fromEntries(STATUSES.map((s) => [s, { guests: report.byStatus[s], seats: 0 }])) as Record<Status, Tally>;
    return { report, byStatus };
  }, [ev.data, sync.query.data, sync.guests]);
  if (ev.isLoading || (sync.query.isPending && !sync.query.isFetched)) return <PageLoading />;
  if (isNotFound(ev.error, sync.query.error)) return <EventUnavailable />;
  if (!ev.data)
    return (
      <PageError
        wide
        title={t.dashTitle}
        what={t.loadWhat.dashboard}
        onRetry={() => {
          void ev.refetch();
          if (sync.query.isError) void sync.refresh();
        }}
      />
    );
  if (!figures) return <PageError wide title={t.dashTitle} what={t.loadWhat.guests} onRetry={() => void sync.refresh()} />;
  const e = ev.data;
  const { report, byStatus } = figures;
  const doorsOpen = daysUntil(e.startsOn, riyadhDay(Date.now())) === 0 || (arrivals.data?.arrived.guests ?? 0) > 0;
  const arrived = arrivals.data && <ArrivedFigure arrivals={arrivals.data} />;

  return (
    <main className="page wide dash">
      <PageHead
        title={t.dashTitle}
        parts={[evName(e), pick(me.branding.nameAr, me.branding.nameEn)]}
        actions={
          <span className="sync">
            <span className="when">
              <span className={`dot ${sync.query.isError ? "off" : ""}`} />
              {sync.query.data ? t.updatedAt(fmtTime(sync.query.data.syncedAt)) : ""}
            </span>
          </span>
        }
      />

      {doorsOpen && arrivals.data && (
        <section className="card dash-arrivals" aria-label={t.dashArrivals}>
          {arrived}
          {arrivals.data.sessions.length > 1 && arrivals.data.arrived.seats > 0 && (
            <div>
              <h2>{t.arrivedBySession}</h2>
              <ShareRows
                rows={arrivals.data.sessions.map((x) => ({
                  id: x.sessionId,
                  name: x.name ?? t.noSession,
                  part: x.arrived.seats,
                  whole: x.expected.seats,
                  words: t.of(x.arrived.seats, x.expected.seats),
                }))}
              />
            </div>
          )}
        </section>
      )}

      <section className="card dash-lead" aria-label={t.dashAnswers}>
        <div className="kpis">
          <Kpi
            kpi="confirmed"
            label={t.kpiConfirmed}
            value={report.confirmed}
            note={t.dashOfGuests(report.totalGuests, t.pct(report.confirmationRate))}
          />
          <Kpi kpi="seats" label={t.kpiSeats} value={report.confirmedSeats} note={t.dashOfSeats(report.totalSeats)} />
          <Kpi kpi="pending" label={t.kpiPending} value={report.pending} />
          {!doorsOpen && arrived}
        </div>
        {report.totalGuests > 0 && <Pulse byStatus={byStatus} label={t.dashAnswers} big />}
      </section>

      <div className="dash-parts">
        <div>
          <h2 className="section-title">{t.bySession}</h2>
          <ShareRows
            rows={report.bySession.map((s) => ({
              id: s.id,
              name: s.name ?? t.noSession,
              part: s.seats,
              whole: report.confirmedSeats,
              words: t.of(s.seats, report.confirmedSeats),
            }))}
          />
          <h2 className="section-title">{t.dashByCategory}</h2>
          <ShareRows
            rows={report.byType.map((x) => ({
              id: x.id,
              name: x.name ?? t.noType,
              part: x.confirmed,
              whole: x.total,
              words: t.of(x.confirmed, x.total),
            }))}
          />
        </div>
        <div>
          <h2 className="section-title">{t.recent}</h2>
          {feed.isLoading && <Loading />}
          {feed.data?.length === 0 && <p className="empty">{t.recentEmpty}</p>}
          {feed.data && feed.data.length > 0 && <Updates items={feed.data} sessions={new Map(e.sessions.map((s) => [s.id, s.name]))} />}
        </div>
      </div>
    </main>
  );
}

const ArrivedFigure = ({ arrivals }: { arrivals: ArrivalSummary }) => (
  <Kpi
    kpi="arrived"
    label={t.kpiArrived}
    value={arrivals.arrived.guests}
    note={t.kpiArrivedOf(arrivals.expected, arrivals.arrived.seats, arrivals.sessions.length)}
  />
);

const LAST_HOUR_MINUTES = 60;
const DAY_MS = 86_400_000;

function whenGroup(at: number, now: number): string {
  if (minutesAgo(at) < LAST_HOUR_MINUTES) return t.feedLastHour;
  const day = riyadhDay(at);
  if (day === riyadhDay(now)) return t.feedToday;
  return day === riyadhDay(now - DAY_MS) ? t.feedYesterday : fmtEventDay(day);
}

function Updates({ items, sessions }: { items: ActivityItem[]; sessions: ReadonlyMap<string, string> }) {
  const groups = new Map<string, ActivityItem[]>();
  for (const a of items) {
    const when = whenGroup(a.at, Date.now());
    groups.set(when, [...(groups.get(when) ?? []), a]);
  }
  return (
    <div className="dash-updates" role="region" aria-label={t.recent} tabIndex={0}>
      {[...groups].map(([when, rows]) => (
        <section key={when}>
          <h3>{when}</h3>
          <ul className="feed">
            {rows.map((a) => (
              <li key={a.id}>
                <span>{updateLine(a, sessions)}</span>
                <time dateTime={new Date(a.at).toISOString()}>{when === t.feedLastHour ? t.ago(minutesAgo(a.at)) : fmtTime(a.at)}</time>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function updateLine(a: ActivityItem, sessions: ReadonlyMap<string, string>): string {
  const g = [a.guestHonorific, a.guestName].filter(Boolean).join(" ");
  const now = a.newValue;
  if (a.action === "update" && a.field === "status" && isStatus(now)) {
    const who = lineBy(a);
    const byTeam = who.by === "team";
    if (now === "confirmed") return byTeam ? t.feedConfirmedByTeam(g, who.member) : t.feedConfirmed(g);
    if (now === "declined") return byTeam ? t.feedDeclinedByTeam(g, who.member) : t.feedDeclined(g);
    return byTeam ? t.feedStatusByTeam(g, statusLabel(now), who.member) : t.feedStatus(g, statusLabel(now));
  }
  if (a.action === "update" && a.field === "seats") return t.feedSeats(g, now ?? "");
  if (a.action === "update" && a.field === "sessionId") return `${t.feedSession(g)}${now ? `: ${sessions.get(now) ?? ""}` : ""}`;
  switch (a.action) {
    case "add":
      return t.feedAdd(g || (now ?? ""));
    case "import":
      return t.feedImport(now ?? "");
    case "import_undo":
      return t.feedImportUndo(now ?? "");
    case "delete":
      return t.feedDelete(a.oldValue ?? g);
    case "restore":
      return t.feedRestore(now ?? g);
    case "export":
      return a.field?.startsWith("sender_")
        ? t.feedSenderExport(a.field === "sender_with_links", now ?? "")
        : t.feedExport(a.field === "with_phones", now ?? "");
    case "sender_handoff":
      return t.feedSenderHandoff(now ?? "0");
    case "sender_cancel":
      return t.feedSenderCancel(now ?? "0");
    case "answers_import":
      return t.feedAnswersImport(now ?? "0", a.field ?? "0");
    case "answers_import_undo":
      return t.feedAnswersImportUndo(now ?? "0");
    case "needs_call":
      return t.feedNeedsCall(g);
    case "event_edit":
      return t.feedEventEdited;
    case "event_status":
      return t.feedEventStatus(t.eventStatus[now ?? ""] ?? "");
    default:
      return t.feedOther(g);
  }
}
