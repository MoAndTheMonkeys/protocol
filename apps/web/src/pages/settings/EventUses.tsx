import { useReducer, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { t } from "../../strings.ts";
import { api } from "../../lib/api.ts";
import { useEventConfig, type EventConfig, type Library } from "../../lib/data.ts";
import { typeName } from "../../lib/i18n.ts";
import { SwitchTaps } from "../../lib/switches.ts";
import { detailLabel } from "../../details.tsx";
import { ErrorBox, Loading, useToast } from "../../ui.tsx";
import { KindTag } from "./Details.tsx";
import { eventSettingsError } from "./parts.tsx";

type Say = (text: string) => void;

function useSwitches(on: string[], path: string, onError: (e: unknown) => void, onSaved?: (id: string, nowOn: boolean) => void) {
  const qc = useQueryClient();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const latest = useRef({ on, onError, onSaved });
  latest.current = { on, onError, onSaved };
  const [taps] = useState(
    () =>
      new SwitchTaps({
        read: () => latest.current.on,
        send: (body) => api(path, { method: "PUT", body }),
        changed: redraw,
        settled: async (id, want, error) => {
          if (error) {
            latest.current.onError(error);
            await qc.invalidateQueries({ queryKey: ["eventConfig"] });
            return;
          }
          await Promise.all(["eventConfig", "event", "library"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
          latest.current.onSaved?.(id, want);
        },
      }),
  );
  return { shown: (id: string) => taps.shown(id), toggle: (id: string) => taps.tap(id) };
}

const enabledIds = <T extends { enabled: boolean; sort: number }>(rows: T[], id: (row: T) => string) =>
  rows
    .filter((x) => x.enabled)
    .sort((a, b) => a.sort - b.sort)
    .map(id);

function onFirst<T extends { id: string; archived: boolean }>(all: T[], on: string[]): T[] {
  const live = all.filter((x) => !x.archived);
  return [...on.flatMap((id) => live.find((x) => x.id === id) ?? []), ...live.filter((x) => !on.includes(x.id))];
}

function Switches<T extends { id: string }>({
  title,
  sub,
  empty,
  items,
  switches,
  readOnly,
  children,
}: {
  title: string;
  sub: string;
  empty: string;
  items: T[];
  switches: ReturnType<typeof useSwitches>;
  readOnly: boolean;
  children: (item: T, on: boolean) => ReactNode;
}) {
  return (
    <section aria-label={title}>
      <h2 className="section-title">{title}</h2>
      <p className="sub">{sub}</p>
      {items.length === 0 ? (
        <p className="set-none">{empty}</p>
      ) : (
        <div className="setlist">
          {items.map((x) => (
            <label key={x.id} className="switch">
              <span>{children(x, switches.shown(x.id))}</span>
              <input type="checkbox" checked={switches.shown(x.id)} disabled={readOnly} onChange={() => void switches.toggle(x.id)} />
            </label>
          ))}
        </div>
      )}
    </section>
  );
}

type Uses = { lib: Library; eventId: string; config: EventConfig; readOnly: boolean; say: Say };

function EventCategories({ lib, eventId, config, readOnly, say }: Uses) {
  const on = enabledIds(config.categories, (x) => x.categoryId);
  const switches = useSwitches(on, `/api/events/${eventId}/categories`, (e) => say(eventSettingsError(e)));
  const guests = new Map(config.categories.map((x) => [x.categoryId, x.guests]));
  return (
    <Switches
      title={t.settingsPlace.categories.label}
      sub={t.eventCategoriesNote}
      empty={t.noCategories}
      items={onFirst(lib.categories, on)}
      switches={switches}
      readOnly={readOnly}
    >
      {(c) => (
        <>
          <span className="typetag" style={{ "--c": c.color } as CSSProperties}>
            <i />
          </span>{" "}
          {typeName(c)}
          {(guests.get(c.id) ?? 0) > 0 && <small>{t.names(guests.get(c.id)!)}</small>}
        </>
      )}
    </Switches>
  );
}

function EventDetails({ lib, eventId, config, readOnly, say }: Uses) {
  const on = enabledIds(config.details, (x) => x.detailId);
  const switches = useSwitches(
    on,
    `/api/events/${eventId}/details`,
    (e) => say(eventSettingsError(e)),
    (id, nowOn) => {
      const d = lib.details.find((x) => x.id === id);
      if (!nowOn && d) say(t.detailHidden(detailLabel(d)));
    },
  );
  return (
    <Switches
      title={t.settingsPlace.details.label}
      sub={t.eventDetailsSub}
      empty={t.noDetails}
      items={onFirst(lib.details, on)}
      switches={switches}
      readOnly={readOnly}
    >
      {(d, isOn) => (
        <>
          {detailLabel(d)} <KindTag kind={d.kind} />
          {d.required && isOn && <small>{t.requiredHere}</small>}
        </>
      )}
    </Switches>
  );
}

export function EventUses({ lib, eventId, readOnly }: { lib: Library; eventId: string; readOnly: boolean }) {
  const config = useEventConfig(eventId);
  const toast = useToast();
  if (config.isLoading) return <Loading />;
  if (!config.data) return <ErrorBox what={t.loadWhat.settings} onRetry={() => config.refetch()} />;
  const uses = { lib, eventId, readOnly, config: config.data, say: (text: string) => toast.show({ text }) };
  return (
    <>
      <EventCategories {...uses} />
      <EventDetails {...uses} />
      {toast.node}
    </>
  );
}
