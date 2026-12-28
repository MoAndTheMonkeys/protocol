import { useEffect, useState, type ReactNode } from "react";
import { can, canAsMember, RANK_CLASSES, type RankClass, type Role, type Status } from "@protocol/domain";
import { t } from "../strings.ts";
import { evName } from "../lib/i18n.ts";
import { useReachRead } from "../lib/access.ts";
import { useEvents } from "../lib/data.ts";
import { allSample } from "../lib/guestList.ts";
import { linkClick, navigate, useTitle } from "../lib/router.ts";
import { MoreMenu, PageHead } from "../kit.tsx";
import { ErrorBox, Icon, Loading, Stars, StatusTag, useToast } from "../ui.tsx";
import { CopySheet } from "./people/CopySheet.tsx";
import { postOf } from "./people/person.ts";
import { RemovedPeople } from "./people/RemovedPeople.tsx";

type Entry = {
  id: string;
  honorific: string | null;
  name: string;
  position: string | null;
  entity: string | null;
  stars: number;
  history: { eventId: string; status: Status }[];
};
type DirectoryAnswer = { people: Entry[]; total: number; all: number; entities: string[] };

const LAST_EVENT = "protocol:lastEvent";
const NO_FILTERS = { rank: "" as RankClass | "", stars: "", entity: "", event: "", answered: "" as "" | "confirmed" | "declined" };
type Filters = typeof NO_FILTERS;

function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function People({ role, narrowed = false, copyTo }: { role: Role; narrowed?: boolean; copyTo?: string }) {
  useTitle(t.peopleTitle);
  const events = useEvents();
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState(NO_FILTERS);
  const [filtering, setFiltering] = useState(false);
  const [copy, setCopy] = useState(Boolean(copyTo));
  const [removed, setRemoved] = useState(false);
  const toast = useToast();
  const search = useDebounced(q).trim();
  const params = new URLSearchParams(Object.entries({ q: search, ...filters }).filter(([, v]) => v));
  const list = useReachRead<DirectoryAnswer>("people", [params.toString()], `/api/people?${params}`, { keep: true });
  const current = localStorage.getItem(LAST_EVENT);
  const canDelete = canAsMember(role, narrowed, "people.edit");
  const active = Object.values(filters).filter(Boolean).length;
  const eventNames = new Map((events.data ?? []).map((e) => [e.id, evName(e)]));
  const data = list.data;

  return (
    <main className="page wide people-page">
      <PageHead
        title={t.peopleTitle}
        parts={[(narrowed ? t.peopleNarrowed : t.peopleSub)(data?.all ?? null)]}
        actions={
          <MoreMenu
            items={[
              ...(can(role, "guest.import") ? [{ label: t.copyTitle, icon: "copy" as const, run: () => setCopy(true) }] : []),
              ...(canDelete ? [{ label: t.removedPeople, icon: "trash" as const, run: () => setRemoved(true) }] : []),
            ]}
          />
        }
      />
      <div className="people-search">
        <label className="search">
          <Icon name="search" />
          <input
            type="search"
            placeholder={t.peopleSearch}
            aria-label={t.peopleSearch}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoComplete="off"
          />
        </label>
        <button
          type="button"
          className="iconbtn people-filter"
          aria-label={t.peopleFilter}
          aria-expanded={filtering}
          onClick={() => setFiltering(!filtering)}
        >
          <Icon name="filter" />
          {active > 0 && <b>{active}</b>}
        </button>
      </div>
      <DirectoryFilters
        open={filtering}
        filters={filters}
        entities={data?.entities ?? []}
        events={[...eventNames]}
        onChange={(part) => setFilters((f) => ({ ...f, ...part }))}
      />
      {list.isError && <ErrorBox what={t.loadWhat.people} onRetry={() => list.refetch()} />}
      {list.isLoading && <Loading />}
      {data && (
        <>
          {(search || active > 0 || data.people.length < data.total) && (
            <div className="listnote">
              <span>
                {t.names(data.total)} {t.peopleShown(data.people.length, data.total)}
              </span>
              {(search || active > 0) && (
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    setQ("");
                    setFilters(NO_FILTERS);
                  }}
                >
                  {t.clearFilters}
                </button>
              )}
            </div>
          )}
          {data.people.length === 0 ? (
            <p className="empty">{data.all === 0 ? t.peopleEmpty : t.peopleNoMatch}</p>
          ) : (
            <div className="people">
              <div className="people-head" aria-hidden="true">
                <span>{t.colName}</span>
                <span>{t.colPosition}</span>
                <span>{t.peopleInvitations}</span>
                <span>{t.peopleLast}</span>
                <span>{t.stars}</span>
              </div>
              <ul>
                {data.people.map((p) => (
                  <PersonRow key={p.id} person={p} eventNames={eventNames} current={current} />
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {allSample(events.data) && <p className="foot">{t.footFake}</p>}
      {copy && (
        <CopySheet
          key={copyTo}
          targetId={copyTo}
          lastId={current ?? undefined}
          onClose={() => {
            setCopy(false);
            if (copyTo) navigate("/people", { replace: true });
          }}
          onDone={(text, undo) => {
            setCopy(false);
            toast.show({ text, action: undo && { label: t.undo, run: undo } });
            void list.refetch();
          }}
        />
      )}
      {removed && canDelete && <RemovedPeople onClose={() => setRemoved(false)} onDeleted={() => toast.show({ text: t.personDeleted })} />}
      {toast.node}
    </main>
  );
}

function PersonRow({ person: p, eventNames, current }: { person: Entry; eventNames: Map<string, string>; current: string | null }) {
  const last = p.history.at(-1);
  return (
    <li>
      <a className="person" href={`/people/${p.id}`} onClick={linkClick}>
        <span className="name">
          {p.honorific && <small>{p.honorific} </small>}
          {p.name}
        </span>
        <span className="pos">{postOf(p)}</span>
        <span className="invites">
          {p.history.length > 1 && (
            <span className="hist" aria-hidden="true">
              {p.history.map((h, i) => (
                <i key={i} className={`st-${h.status}`} />
              ))}
            </span>
          )}
          <small>{t.eventsN(p.history.length)}</small>
          {current && p.history.some((h) => h.eventId === current) && <span className="kindtag">{t.inCurrent}</span>}
        </span>
        <span className="last">
          {last && <StatusTag status={last.status} />}
          <small>{last && eventNames.get(last.eventId)}</small>
        </span>
        <span className="rank">
          <Stars n={p.stars} />
        </span>
      </a>
    </li>
  );
}

function DirectoryFilters({
  open,
  filters,
  entities,
  events,
  onChange,
}: {
  open: boolean;
  filters: Filters;
  entities: string[];
  events: [string, string][];
  onChange: (part: Partial<Filters>) => void;
}) {
  const chip = (key: keyof Filters, label: string, every: string, options: ReactNode) => (
    <label className="chip" aria-pressed={filters[key] !== ""}>
      <select value={filters[key]} onChange={(e) => onChange({ [key]: e.target.value })} aria-label={label}>
        <option value="">{every}</option>
        {options}
      </select>
    </label>
  );
  const listed = (items: readonly (readonly [string, string])[]) =>
    items.map(([value, label]) => (
      <option key={value} value={value}>
        {label}
      </option>
    ));
  return (
    <div className={`filters people-filters${open ? " open" : ""}`}>
      {chip("rank", t.honorific, t.allRanks, listed(RANK_CLASSES.map((r) => [r, t.rank[r]!])))}
      {chip(
        "stars",
        t.stars,
        t.allStars,
        listed([5, 4, 3, 2, 1].map((n) => [`${n}`, `${"★".repeat(n)} ${n < 5 ? t.starsAtLeast(n) : ""}`])),
      )}
      {entities.length > 0 && chip("entity", t.entity, t.allEntities, listed(entities.map((x) => [x, x])))}
      {chip("event", t.navEvents, t.allEvents, listed(events))}
      {chip(
        "answered",
        t.statusTitle,
        t.anyAnswer,
        listed([
          ["confirmed", t.confirmedBefore],
          ["declined", t.declinedBefore],
        ]),
      )}
    </div>
  );
}
