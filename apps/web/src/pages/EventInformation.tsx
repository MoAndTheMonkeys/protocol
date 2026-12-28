import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { EventDetail, EventInfo } from "@protocol/domain";
import { t } from "../strings.ts";
import { api, ApiError } from "../lib/api.ts";
import { useToast } from "../ui.tsx";

type EventFields = Omit<EventInfo, "version">;
type Draft = { base: EventInfo; values: EventFields; conflict: boolean };

function readInfo(value: unknown): EventInfo | null {
  if (!value || typeof value !== "object") return null;
  if (!("nameAr" in value) || typeof value.nameAr !== "string") return null;
  if (!("nameEn" in value) || (value.nameEn !== null && typeof value.nameEn !== "string")) return null;
  if (!("startsOn" in value) || (value.startsOn !== null && typeof value.startsOn !== "string")) return null;
  if (!("venue" in value) || (value.venue !== null && typeof value.venue !== "string")) return null;
  if (!("version" in value) || typeof value.version !== "number") return null;
  return { nameAr: value.nameAr, nameEn: value.nameEn, startsOn: value.startsOn, venue: value.venue, version: value.version };
}

function rebaseDraft({ base, values }: Draft, current: EventInfo): Draft {
  return {
    base: current,
    values: {
      nameAr: values.nameAr === base.nameAr ? current.nameAr : values.nameAr,
      nameEn: values.nameEn === base.nameEn ? current.nameEn : values.nameEn,
      startsOn: values.startsOn === base.startsOn ? current.startsOn : values.startsOn,
      venue: values.venue === base.venue ? current.venue : values.venue,
    },
    conflict: true,
  };
}

export function EventInformation({ event, readOnly }: { event: EventDetail; readOnly: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = draft?.values ?? event;
  const latest = draft?.conflict ? draft.base : null;
  const disabled = readOnly || busy;
  const set = (field: keyof EventFields, value: string) => {
    const { nameAr, nameEn, startsOn, venue } = form;
    const values = { nameAr, nameEn, startsOn, venue };
    setDraft({
      base: draft?.base ?? { ...values, version: event.version },
      values: { ...values, [field]: field === "nameAr" ? value : value || null },
      conflict: draft?.conflict ?? false,
    });
    setError(null);
  };

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!draft || disabled) return;
    setBusy(true);
    setError(null);
    try {
      const { event: saved } = await api<{ event: EventInfo }>(`/api/events/${event.id}`, {
        method: "PATCH",
        body: { ...draft.values, version: draft.base.version },
      });
      qc.setQueryData<EventDetail>(["event", event.id], (previous) =>
        previous && previous.version <= saved.version ? { ...previous, ...saved } : previous,
      );
      setDraft(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["event", event.id] }),
        qc.invalidateQueries({ queryKey: ["events"] }),
        qc.invalidateQueries({ queryKey: ["overview"] }),
      ]);
      toast.show({ text: t.saved });
    } catch (e) {
      const current = e instanceof ApiError && e.code === "stale" ? readInfo(e.body.current) : null;
      if (current) setDraft(rebaseDraft(draft, current));
      else if (e instanceof ApiError && e.code === "event_closed") setError(t.eventSettingsClosed);
      else if (e instanceof ApiError && e.code === "name_required") setError(t.nameRequired);
      else if (e instanceof ApiError && e.code === "date_invalid") setError(t.eventDateInvalid);
      else setError(t.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="set-form" aria-label={t.settingsPlace.information.label} onSubmit={(e) => void save(e)}>
      <label className="field">
        <span>{t.eventName}</span>
        <input
          className="input"
          value={form.nameAr}
          required
          maxLength={160}
          disabled={disabled}
          onChange={(e) => set("nameAr", e.target.value)}
        />
      </label>
      <div className="grid2">
        <label className="field">
          <span>{t.eventDate}</span>
          <input
            className="input"
            type="date"
            lang="en-GB"
            dir="ltr"
            value={form.startsOn ?? ""}
            disabled={disabled}
            onChange={(e) => set("startsOn", e.target.value)}
          />
        </label>
        <label className="field">
          <span>{t.venue}</span>
          <input
            className="input"
            value={form.venue ?? ""}
            maxLength={160}
            disabled={disabled}
            onChange={(e) => set("venue", e.target.value)}
          />
        </label>
      </div>
      <label className="field">
        <span>
          {t.eventNameEn} ({t.optional})
        </span>
        <input
          className="input"
          dir="ltr"
          value={form.nameEn ?? ""}
          maxLength={160}
          disabled={disabled}
          onChange={(e) => set("nameEn", e.target.value)}
        />
      </label>
      <p className="small">{t.eventDateEffects}</p>
      {latest && (
        <div className="notice warn" role="alert">
          <b>{t.eventInformationConflict}</b>
          <dl>
            <dt>{t.eventName}</dt>
            <dd dir="auto">{latest.nameAr}</dd>
            <dt>{t.eventNameEn}</dt>
            <dd dir="auto">{latest.nameEn || t.noValue}</dd>
            <dt>{t.eventDate}</dt>
            <dd dir="auto">{latest.startsOn || t.noValue}</dd>
            <dt>{t.venue}</dt>
            <dd dir="auto">{latest.venue || t.noValue}</dd>
          </dl>
        </div>
      )}
      {error && (
        <p className="notice err" role="alert">
          {error}
        </p>
      )}
      <div className="row-actions">
        <button className="btn primary" disabled={disabled || !draft}>
          {latest ? t.saveMyEventInformation : t.save}
        </button>
        {latest && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              qc.setQueryData<EventDetail>(["event", event.id], (previous) =>
                previous && previous.version <= latest.version ? { ...previous, ...latest } : previous,
              );
              setDraft(null);
              setError(null);
            }}
          >
            {t.loadSavedEventInformation}
          </button>
        )}
      </div>
      {toast.node}
    </form>
  );
}
