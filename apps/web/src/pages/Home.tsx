import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  can,
  checklistOpen,
  EMPTY_SETUP,
  homeOverview,
  nextSteps,
  riyadhDay,
  setupProgress,
  type EventStats,
  type HomeTotals,
  type InviteProgress,
  type NextStep,
  type NextStepKind,
  type Role,
} from "@protocol/domain";
import { t } from "../strings.ts";
import { DaysLeft, eventHome, EventLine, SamplePill } from "../figures.tsx";
import { accessLost, useAccessRead } from "../lib/access.ts";
import { api } from "../lib/api.ts";
import type { Me } from "../lib/data.ts";
import { fmtEventDate } from "../lib/format.ts";
import { evName } from "../lib/i18n.ts";
import { linkClick, navigate, useTitle } from "../lib/router.ts";
import { Pulse } from "../kit.tsx";
import { Icon, PageError, PageLoading, SepLine, useToast, type IconName } from "../ui.tsx";

const EARLIER_SHOWN = 4;
const STEPS_SHOWN = 5;

export function Home({ me, role }: { me: Me; role: Role }) {
  useTitle(t.navHome);
  const overview = useAccessRead("overview", "/api/overview", (r: { events: EventStats[] }) => r.events, 30_000);
  const toast = useToast();
  const today = riyadhDay(Date.now());
  const hello = t.homeHello(me.user?.name ?? "");

  if (overview.isLoading || accessLost(overview.error)) return <PageLoading />;
  if (!overview.data) return <PageError wide title={hello} what={t.loadWhat.home} onRetry={() => void overview.refetch()} />;
  const { upcoming, earlier, counted, totals } = homeOverview(overview.data, today, can(role, "message.read"));
  const next = counted[0];
  const others = upcoming.filter((e) => e !== next);
  const steps = next && can(role, "guest.update") ? nextSteps(counted, today, role) : null;
  const setup = can(role, "library.manage") && checklistOpen(me.settings?.setup ?? EMPTY_SETUP) && (
    <SetupRow me={me} onHidden={(ok) => toast.show({ text: ok ? t.homeSetupHidden : t.errorGeneric })} />
  );

  return (
    <main className="page wide home">
      <h1 className="title">{hello}</h1>
      <SepLine parts={[fmtEventDate(today)]} />

      {next ? (
        <div className="home-top">
          <NextEvent e={next} role={role} />
          {(steps || setup) && (
            <section className="home-needs">
              <h2>{t.homeNeeds}</h2>
              {steps && (steps.length > 0 || !setup) && <Steps steps={steps} named={counted.length > 1} />}
              {setup}
            </section>
          )}
        </div>
      ) : (
        setup
      )}
      {totals.fromSample && <p className="sub home-note">{t.homeFromSample}</p>}

      {overview.data.length === 0 && (
        <div className="home-empty">
          <p>{me.narrowed ? t.eventsNarrowedEmpty : can(role, "event.create") ? t.homeEmpty : t.homeEmptyRead}</p>
          {can(role, "event.create") && (
            <a className="btn primary" href="/events/new" onClick={linkClick}>
              <Icon name="plus" />
              {t.newEvent}
            </a>
          )}
        </div>
      )}
      {!next && earlier.length > 0 && <p className="empty">{t.homeNoUpcoming}</p>}

      {others.length > 0 && (
        <section>
          <div className="home-head">
            <h2 className="section-title">{t.homeUpcoming}</h2>
            <AllEvents />
          </div>
          {totals.events > 1 && <Totals totals={totals} />}
          {totals.sampleLeftOut && <p className="sub home-note">{t.homeSampleLeftOut}</p>}
          <div className="eventlines">
            {others.map((e) => (
              <EventLine key={e.id} event={e} role={role} className="home-event" />
            ))}
          </div>
        </section>
      )}
      {earlier.length > 0 && (
        <section>
          <div className="home-head">
            <h2 className="section-title">{t.homeEarlier}</h2>
            {(others.length === 0 || earlier.length > EARLIER_SHOWN) && <AllEvents />}
          </div>
          <div className="eventlines">
            {earlier.slice(0, EARLIER_SHOWN).map((e) => (
              <EventLine key={e.id} event={e} role={role} className="home-event compact" />
            ))}
          </div>
        </section>
      )}
      {toast.node}
    </main>
  );
}

const AllEvents = () => (
  <a className="link" href="/events" onClick={linkClick}>
    {t.homeAllEvents}
  </a>
);

function Totals({ totals }: { totals: HomeTotals }) {
  const facts = [
    ["events", t.homeKpiEvents, totals.events],
    ["guests", t.homeKpiGuests, totals.guests],
    ["confirmed", t.homeKpiConfirmed, totals.confirmed],
    ["pending", t.homeKpiPending, totals.pending],
    ["declined", t.homeKpiDeclined, totals.declined],
    ["seats", t.homeKpiSeats, totals.confirmedSeats],
  ] as const;
  return (
    <ul className="home-totals">
      {facts.map(([key, label, value]) => (
        <li key={key} data-total={key}>
          <span>{label}</span> <b>{value}</b>
        </li>
      ))}
    </ul>
  );
}

function NextEvent({ e, role }: { e: EventStats; role: Role }) {
  const base = `/e/${e.id}`;
  const readsGuests = can(role, "guest.read");
  const links: [boolean, string, string, IconName][] = [
    [readsGuests, base, t.navGuests, "list"],
    [!readsGuests, `${base}/dashboard`, t.navDashboard, "chart"],
    [can(role, "message.read"), `${base}/invitations`, t.navInvitations, "send"],
    [can(role, "seating.read") || can(role, "seating.totals"), `${base}/seating`, t.navSeating, "seat"],
    [can(role, "report.read"), `${base}/report`, t.navReport, "report"],
  ];
  return (
    <article className="card home-event home-next" data-event={e.id}>
      <div className="he-head">
        <span className="he-eyebrow">{t.homeNext}</span>
        <DaysLeft startsOn={e.startsOn} />
      </div>
      <h2>
        <a className="he-name" href={eventHome(role, e.id)} onClick={linkClick}>
          {evName(e)}
        </a>
        {e.isSample && <SamplePill />}
      </h2>
      <SepLine as="div" parts={[e.startsOn && fmtEventDate(e.startsOn), e.venue, e.guestCount === 0 && t.homeNoGuests]} />
      {e.guestCount > 0 && (
        <>
          <p className="he-figure">
            <b>{e.confirmedCount}</b>
            <span>
              {t.homeOf(e.guestCount)}
              <small>{t.homeSeats(e.byStatus.confirmed.seats)}</small>
            </span>
          </p>
          <Pulse byStatus={e.byStatus} label={t.homeChartLabel(evName(e))} />
        </>
      )}
      {e.invites && <InviteLine invites={e.invites} />}
      <nav className="he-links" aria-label={`${t.homeLinks}: ${evName(e)}`}>
        {links
          .filter(([shown]) => shown)
          .map(([, href, label, icon], i) => (
            <a key={href} className={`btn small${i === 0 ? " primary" : ""}`} href={href} onClick={linkClick}>
              <Icon name={icon} size={16} />
              {label}
            </a>
          ))}
      </nav>
    </article>
  );
}

function InviteLine({ invites }: { invites: InviteProgress }) {
  const parts =
    invites.messaged === 0
      ? [t.homeNoInvites]
      : [
          invites.sent > 0 && t.homeSent(invites.sent),
          invites.delivered > 0 && t.homeDelivered(invites.delivered),
          invites.answered > 0 && t.homeAnswered(invites.answered),
          invites.failed > 0 && <span className="bad">{t.homeFailed(invites.failed)}</span>,
        ];
  return <SepLine as="div" className="he-invites" parts={parts} />;
}

const STEP: Record<NextStepKind, { icon: IconName; href: (base: string) => string }> = {
  door: { icon: "check", href: (base) => `${base}/door` },
  no_date: { icon: "calendar", href: () => "/settings/information" },
  no_guests: { icon: "upload", href: (base) => `${base}/import` },
  undelivered: { icon: "send", href: (base) => `${base}/invitations` },
  to_call: { icon: "phone", href: (base) => base },
  waiting: { icon: "clock", href: (base) => base },
};

function Steps({ steps, named }: { steps: NextStep[]; named: boolean }) {
  const [all, setAll] = useState(false);
  if (steps.length === 0)
    return (
      <p className="home-calm">
        <Icon name="check" />
        <span>
          <b>{t.homeCalm}</b>
          <small>{t.homeCalmWhy}</small>
        </span>
      </p>
    );
  const shown = all ? steps : steps.slice(0, STEPS_SHOWN);
  return (
    <>
      <ul className="home-steps">
        {shown.map(({ event, kind, count }) => (
          <li key={event.id + kind}>
            <a
              data-step={kind}
              href={STEP[kind].href(`/e/${event.id}`)}
              onClick={(e) => {
                localStorage.setItem("protocol:lastEvent", event.id);
                linkClick(e);
              }}
            >
              <Icon name={STEP[kind].icon} />
              <span>
                <b>{t.homeStep[kind](count)}</b>
                {named && <small>{evName(event)}</small>}
              </span>
              <Icon name="back" size={16} />
            </a>
          </li>
        ))}
      </ul>
      {steps.length > shown.length && (
        <button type="button" className="link" onClick={() => setAll(true)}>
          {t.homeNeedsMore(steps.length - shown.length)}
        </button>
      )}
    </>
  );
}

function SetupRow({ me, onHidden }: { me: Me; onHidden: (ok: boolean) => void }) {
  const qc = useQueryClient();
  const { done, total, next } = setupProgress(me.settings?.setup ?? EMPTY_SETUP);
  async function hide() {
    try {
      await api("/api/settings/setup", { method: "POST", body: { hidden: true } });
      await qc.invalidateQueries({ queryKey: ["me"] });
      onHidden(true);
    } catch {
      onHidden(false);
    }
  }
  return (
    <section className="home-setup" aria-label={t.homeSetupTitle(done, total)}>
      <b>{t.homeSetupTitle(done, total)}</b>
      {next && <small>{t.homeSetupNext(t.step[next].title)}</small>}
      <div className="hs-actions">
        <button type="button" className="btn small" onClick={() => navigate("/start")}>
          {t.homeSetupGo}
        </button>
        <button type="button" className="link" onClick={() => void hide()}>
          {t.hide}
        </button>
      </div>
    </section>
  );
}
