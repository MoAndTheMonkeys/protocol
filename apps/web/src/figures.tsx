import type { ReactNode } from "react";
import { can, daysUntil, isReadOnlyEvent, riyadhDay, type EventStats, type EventSummary, type Role } from "@protocol/domain";
import { t } from "./strings.ts";
import { fmtEventShort } from "./lib/format.ts";
import { evName } from "./lib/i18n.ts";
import { linkClick } from "./lib/router.ts";
import { Pulse } from "./kit.tsx";
import { SepLine } from "./ui.tsx";

type Share = { id: string | null; name: string; part: number; whole: number; words: string };

export function ShareRows({ rows }: { rows: Share[] }) {
  return (
    <div className="bars">
      {rows.map((r) => (
        <div className="bar" key={r.id ?? "none"}>
          <span>{r.name}</span>
          <span className="track">
            <i style={{ width: `${r.whole ? Math.min(100, (r.part / r.whole) * 100) : 0}%` }} />
          </span>
          <em>{r.words}</em>
        </div>
      ))}
    </div>
  );
}

export const eventHome = (role: Role, id: string) =>
  can(role, "guest.read") ? `/e/${id}` : can(role, "dashboard.read") ? `/e/${id}/dashboard` : `/e/${id}/door`;

export const SamplePill = () => <span className="pill sample">{t.sampleTag}</span>;

export function DaysLeft({ startsOn }: { startsOn: string | null }) {
  const days = daysUntil(startsOn, riyadhDay(Date.now()));
  if (days !== null && days < 0) return null;
  return <span className={`he-days${days !== null && days <= 7 ? " soon" : ""}`}>{days === null ? t.homeNoDate : t.homeDays(days)}</span>;
}

export function EventLine({
  event: e,
  role,
  className = "",
  note,
  children,
}: {
  event: EventSummary | EventStats;
  role: Role;
  className?: string;
  note?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={`eventitem ${className}`} data-event={e.id}>
      <a className="eventcard" href={eventHome(role, e.id)} onClick={linkClick}>
        <span className="ev-main">
          <b>
            {evName(e)}
            {e.isSample && <SamplePill />}
          </b>
          <SepLine as="small" className="" parts={[fmtEventShort(e.startsOn), e.venue]} />
          {note}
        </span>
        <span className="ev-share">
          {"byStatus" in e && e.guestCount > 0 ? (
            <Pulse byStatus={e.byStatus} label={t.homeChartLabel(evName(e))} />
          ) : (
            <span className="progress" aria-hidden="true">
              <i style={{ width: `${e.guestCount ? (e.confirmedCount / e.guestCount) * 100 : 0}%` }} />
            </span>
          )}
          <small>{e.guestCount ? t.confirmedOf(e.confirmedCount, e.guestCount) : t.homeNoGuests}</small>
        </span>
        <span className="ev-when">
          {isReadOnlyEvent(e.status) ? (
            <span className={`pill ${e.status}`}>{t.eventStatus[e.status]}</span>
          ) : (
            <DaysLeft startsOn={e.startsOn} />
          )}
        </span>
      </a>
      {children}
    </div>
  );
}
