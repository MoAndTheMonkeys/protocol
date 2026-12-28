import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { COPY_DEFAULTS, isReadOnlyEvent, riyadhToday, type CopyCarry, type CopyWho, type EventSummary, type Guest } from "@protocol/domain";
import { t } from "../../strings.ts";
import { api, ApiError } from "../../lib/api.ts";
import { guestsQuery, useEvent, useEvents, useEventStatus } from "../../lib/data.ts";
import { fmtEventDate } from "../../lib/format.ts";
import { evName, isEn, listSep, typeName } from "../../lib/i18n.ts";
import { Notice, useAction } from "../../kit.tsx";
import { ClosedNotice, Loading, SepLine, Sheet, Stars, StatusTag } from "../../ui.tsx";

type CopyAnswer = {
  picked: number;
  add: number;
  duplicates: number;
  withoutCategory: number;
  invalid: number;
  required: string[];
  jobId?: string | null;
  added?: number;
};
const NAMES_SHOWN = 5;
const CARRIED: readonly (readonly [keyof CopyCarry, () => string])[] = [
  ["category", () => t.carryCategory],
  ["seats", () => t.carrySeats],
  ["stars", () => t.carryStars],
];
const refusal = (e: unknown) => (e instanceof ApiError && e.code === "event_closed" ? t.closedAttempt : t.errorGeneric);

function latestPastFirst(events: EventSummary[]): EventSummary[] {
  const today = riyadhToday();
  const past = (e: EventSummary) => (e.startsOn && e.startsOn <= today ? 1 : 0);
  return [...events].sort((a, b) => past(b) - past(a) || (b.startsOn ?? "").localeCompare(a.startsOn ?? ""));
}

export function CopySheet({
  targetId,
  lastId,
  onClose,
  onDone,
}: {
  targetId?: string;
  lastId?: string;
  onClose: () => void;
  onDone: (msg: string, undo?: () => void) => void;
}) {
  const events = useEvents();
  const qc = useQueryClient();
  const all = events.data ?? [];
  const targets = all.filter((e) => !isReadOnlyEvent(e.status));
  const [target, setTarget] = useState(targetId ?? "");
  const [chosen, setChosen] = useState("");
  const [pickedWho, setWho] = useState<CopyWho | null>(null);
  const [carry, setCarry] = useState<CopyCarry>(COPY_DEFAULTS.carry);
  const [cats, setCats] = useState<string[]>([]);
  const [edited, setEdited] = useState(false);
  const act = useAction(refusal);
  const firstTarget = (targets.find((e) => e.id === lastId) ?? targets[0])?.id;
  useEffect(() => {
    if (!target && firstTarget) setTarget(firstTarget);
  }, [target, firstTarget]);

  const sources = latestPastFirst(all.filter((e) => e.id !== target));
  const source = (sources.find((e) => e.id === chosen) ?? sources.find((e) => e.guestCount > 0) ?? sources[0])?.id ?? "";
  const srcEvent = useEvent(source || null);
  const srcGuests = useQuery({ ...guestsQuery(qc, source || null), refetchInterval: false });
  const noneConfirmed = srcGuests.data && !Object.values(srcGuests.data.byId).some((g) => g.status === "confirmed");
  const who = pickedWho ?? (noneConfirmed ? "all" : COPY_DEFAULTS.who);
  const targetEvent = useEventStatus(target || null);
  const destination = all.find((e) => e.id === target);
  const targetName = evName(destination);
  const closed = isReadOnlyEvent(targetEvent.data?.status ?? destination?.status);
  const listed = Boolean(destination && source);
  const body = { sourceEventId: source, who, carry, categories: cats.length ? cats : null };
  const preview = useQuery({
    queryKey: ["copyPreview", target, JSON.stringify(body)],
    enabled: listed && !closed,
    queryFn: () => api<CopyAnswer>(`/api/events/${target}/copy`, { method: "POST", body }),
    refetchOnWindowFocus: false,
  });
  const plan = listed ? preview.data : undefined;
  const current = Boolean(plan) && !preview.isFetching;
  const add = plan?.add ?? 0;
  const categories = srcEvent.data?.types ?? [];

  const choose = (apply: () => void) => () => {
    apply();
    setEdited(true);
  };

  async function undo(jobId: string) {
    try {
      await api(`/api/imports/${jobId}/undo`, { method: "POST", eventId: target });
      void qc.invalidateQueries({ queryKey: ["events"] });
      void qc.invalidateQueries({ queryKey: ["people"] });
      onDone(t.copyUndone);
    } catch (e) {
      onDone(e instanceof ApiError && e.code === "event_closed" ? t.copyUndoClosed : t.errorGeneric);
    }
  }

  async function commit() {
    const r = await api<CopyAnswer>(`/api/events/${target}/copy`, { method: "POST", body: { ...body, commit: true } });
    void qc.invalidateQueries({ queryKey: ["events"] });
    void qc.invalidateQueries({ queryKey: ["guests", target] });
    const { jobId } = r;
    onDone(t.copyDone(r.added ?? 0, r.duplicates, targetName), jobId ? () => void undo(jobId) : undefined);
  }

  const targetField = (
    <label className="field">
      <span>{t.copyTo}</span>
      <select
        className="input"
        value={destination?.id ?? ""}
        onChange={(e) => {
          setTarget(e.target.value);
          setCats([]);
        }}
      >
        {!destination && (
          <option value="" disabled>
            {t.pickEvent}
          </option>
        )}
        {all
          .filter((e) => e.id === target || !isReadOnlyEvent(e.status))
          .map((e) => (
            <option key={e.id} value={e.id}>
              {evName(e)}
            </option>
          ))}
      </select>
    </label>
  );

  return (
    <Sheet title={t.copyTitle} onClose={() => !act.busy && onClose()}>
      {closed && destination && <ClosedNotice eventId={destination.id} text={t.copyClosed(targetName)} unsaved={edited || Boolean(plan)} />}
      {target && events.isSuccess && !destination && <Notice tone="warn">{t.copyTargetGone}</Notice>}
      {events.isLoading ? (
        <Loading />
      ) : !destination && targets.length === 0 ? (
        <p className="empty">{t.copyNoTarget}</p>
      ) : (
        <fieldset className="bare copy" disabled={closed} onChange={() => setEdited(true)}>
          {!targetId || !destination ? targetField : <p className="sub">{t.copyInto(targetName)}</p>}
          <h3 className="lbl">{t.copyFrom}</h3>
          {sources.length === 0 ? (
            <p className="empty">{t.copyNoSources}</p>
          ) : (
            <div className="srclist">
              {sources.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  className="srcevent"
                  aria-pressed={source === e.id}
                  onClick={choose(() => {
                    setChosen(e.id);
                    setCats([]);
                  })}
                >
                  <b>{evName(e)}</b>
                  <SepLine
                    as="small"
                    className=""
                    parts={[isReadOnlyEvent(e.status) && t.eventStatus[e.status], fmtEventDate(e.startsOn), t.names(e.guestCount)]}
                  />
                </button>
              ))}
            </div>
          )}
          <h3 className="lbl">{t.copyWho}</h3>
          <div className="seg" role="group" aria-label={t.copyWho}>
            <button type="button" aria-pressed={who === "confirmed"} onClick={choose(() => setWho("confirmed"))}>
              {t.copyConfirmed}
            </button>
            <button type="button" aria-pressed={who === "all"} onClick={choose(() => setWho("all"))}>
              {t.copyAll}
            </button>
          </div>
          <WhoCame guests={srcGuests.data?.byId} who={who} categories={cats} />
          <details className="copy-more">
            <summary>
              {t.copyCarry}:{" "}
              {CARRIED.filter(([key]) => carry[key])
                .map(([, label]) => label())
                .join(listSep) || t.copyCarryNothing}
            </summary>
            <div className="carry">
              {CARRIED.map(([key, label]) => (
                <label key={key}>
                  <input type="checkbox" checked={carry[key]} onChange={(e) => setCarry({ ...carry, [key]: e.target.checked })} />
                  {label()}
                </label>
              ))}
            </div>
            {categories.length > 0 && (
              <>
                <h3 className="lbl">{t.copyCats(cats.length)}</h3>
                <div className="chiprow">
                  {categories.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="chip"
                      aria-pressed={cats.includes(c.id)}
                      onClick={choose(() => setCats(cats.includes(c.id) ? cats.filter((x) => x !== c.id) : [...cats, c.id]))}
                    >
                      {typeName(c)}
                    </button>
                  ))}
                </div>
              </>
            )}
            {targetId && destination && targetField}
          </details>
          <div className="copycounts" aria-live="polite">
            {preview.isFetching && !plan && <span className="spinner small" />}
            {plan && (
              <>
                <span className={`pill new${add ? "" : " dupskip"}`}>{t.copyAdd(add)}</span>
                {plan.duplicates > 0 && <span className="pill dupskip">{t.copyDup(plan.duplicates)}</span>}
              </>
            )}
          </div>
          <p className="sub">{t.copyReset}</p>
          {plan && plan.withoutCategory > 0 && <Notice tone="warn">{t.copyNoCategory(plan.withoutCategory)}</Notice>}
          {plan && plan.required.length > 0 && (
            <Notice tone="err">{t.copyRequired(plan.required.map((x) => (isEn ? `"${x}"` : `«${x}»`)).join(listSep))}</Notice>
          )}
          {(act.error || preview.isError) && !closed && <Notice tone="err">{act.error ?? t.errorGeneric}</Notice>}
        </fieldset>
      )}
      <div className="sheet-foot">
        <button type="button" className="btn" onClick={onClose} disabled={act.busy}>
          {t.cancel}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!destination || closed || act.busy || !current || add === 0}
          onClick={() => void act.run(commit)}
        >
          {act.busy || preview.isLoading ? <span className="spinner" /> : add ? t.copyDo(t.names(add)) : t.copyNothing}
        </button>
      </div>
    </Sheet>
  );
}

function WhoCame({ guests, who, categories }: { guests?: Record<string, Guest>; who: CopyWho; categories: string[] }) {
  const came = useMemo(
    () =>
      Object.values(guests ?? {})
        .filter((g) => (who === "all" || g.status === "confirmed") && (!categories.length || categories.includes(g.typeId ?? "")))
        .sort((a, b) => Number(b.status === "confirmed") - Number(a.status === "confirmed") || b.stars - a.stars),
    [guests, who, categories],
  );
  if (came.length === 0) return null;
  return (
    <ul className="copy-names">
      {came.slice(0, NAMES_SHOWN).map((g) => (
        <li key={g.id}>
          <span className="name">
            {g.honorific && <small>{g.honorific} </small>}
            {g.name}
          </span>
          <Stars n={g.stars} />
          {who === "all" && <StatusTag status={g.status} />}
        </li>
      ))}
      {came.length > NAMES_SHOWN && <li className="muted">{t.copyMoreNames(came.length - NAMES_SHOWN)}</li>}
    </ul>
  );
}
