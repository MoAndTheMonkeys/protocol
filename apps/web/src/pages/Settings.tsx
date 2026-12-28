import { useEffect, useState, type ReactNode } from "react";
import { can, isReadOnlyEvent, type Role } from "@protocol/domain";
import { t } from "../strings.ts";
import { useEventStatus, useEvents, useLibrary, type Me } from "../lib/data.ts";
import { evName } from "../lib/i18n.ts";
import { settingsPlaces, type SettingsPlace } from "../lib/menu.ts";
import { navigate, useTitle } from "../lib/router.ts";
import { Notice, PageHead } from "../kit.tsx";
import { ErrorBox, Loading } from "../ui.tsx";
import { EventInformation } from "./EventInformation.tsx";
import { Categories } from "./settings/Categories.tsx";
import { Details } from "./settings/Details.tsx";
import { EventUses } from "./settings/EventUses.tsx";
import { Kinds } from "./settings/Kinds.tsx";
import { Sessions } from "./settings/Sessions.tsx";
import { Statuses } from "./settings/Statuses.tsx";

const LAST_EVENT = "protocol:lastEvent";

export function Settings({ me, role, section }: { me: Me; role: Role; section: string }) {
  const place = settingsPlaces(role).find((p) => p.href === `/settings/${section}`);
  useEffect(() => {
    if (!place) navigate("/settings", { replace: true });
  }, [place]);
  if (!place) return null;
  return <Section key={place.group} place={place} me={me} role={role} />;
}

function Section({ place, me, role }: { place: SettingsPlace; me: Me; role: Role }) {
  useTitle(place.label);
  return (
    <main className="page">
      <PageHead title={place.label} parts={[place.changes]} />
      {place.id === "statuses" ? (
        <Statuses me={me} />
      ) : place.group === "event" ? (
        <OneEvent id={place.id} />
      ) : (
        <OrgLibrary id={place.id} admin={can(role, "library.manage")} />
      )}
    </main>
  );
}

function OrgLibrary({ id, admin }: { id: string; admin: boolean }) {
  const lib = useLibrary();
  const events = useEvents();
  if (!lib.data) return lib.isError ? <ErrorBox what={t.loadWhat.library} onRetry={() => lib.refetch()} /> : <Loading />;
  const list: Record<string, ReactNode> = {
    categories: <Categories lib={lib.data} admin={admin} />,
    details: <Details lib={lib.data} admin={admin} />,
    kinds: <Kinds lib={lib.data} admin={admin} events={events.data ?? []} />,
  };
  return (
    <>
      {!admin && <Notice tone="info">{t.libraryAdminOnly}</Notice>}
      {list[id]}
    </>
  );
}

function OneEvent({ id }: { id: string }) {
  const lib = useLibrary();
  const events = useEvents();
  const [picked, setPicked] = useState(() => localStorage.getItem(LAST_EVENT));
  const event = events.data?.find((e) => e.id === picked) ?? events.data?.[0] ?? null;
  const status = useEventStatus(event?.id ?? null);
  const readOnly = isReadOnlyEvent(status.data?.status ?? event?.status);
  if (!events.data) return events.isError ? <ErrorBox what={t.loadWhat.events} onRetry={() => events.refetch()} /> : <Loading />;
  if (!event) return <p className="empty">{t.noEventsYet}</p>;
  const read = id === "uses" ? lib : status;
  return (
    <>
      <label className="set-event">
        <span>{t.pickEvent}</span>
        {events.data.length > 1 ? (
          <select className="input" value={event.id} onChange={(e) => setPicked(e.target.value)}>
            {events.data.map((e) => (
              <option key={e.id} value={e.id}>
                {evName(e)}
              </option>
            ))}
          </select>
        ) : (
          <b>{evName(event)}</b>
        )}
      </label>
      {readOnly && <Notice tone="info">{id === "sessions" ? t.sessionsClosed : t.eventSettingsClosed}</Notice>}
      {id === "sessions" ? (
        <Sessions key={event.id} eventId={event.id} readOnly={readOnly} />
      ) : read.isError && !read.data ? (
        <ErrorBox what={t.loadWhat.settings} onRetry={() => read.refetch()} />
      ) : id === "uses" && lib.data ? (
        <EventUses key={event.id} lib={lib.data} eventId={event.id} readOnly={readOnly} />
      ) : id === "information" && status.data ? (
        <EventInformation key={event.id} event={status.data} readOnly={readOnly} />
      ) : (
        <Loading />
      )}
    </>
  );
}
