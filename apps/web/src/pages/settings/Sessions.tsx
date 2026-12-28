import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { t } from "../../strings.ts";
import { ApiError } from "../../lib/api.ts";
import { useEventConfig, type EventConfig, type SessionRow } from "../../lib/data.ts";
import { Notice, useAction } from "../../kit.tsx";
import { ErrorBox, Loading } from "../../ui.tsx";
import { AddRow, eventSettingsError, KEEP_OPEN, RowForm, SetList, useSaves, type Send } from "./parts.tsx";

const sessionError = (e: unknown) => {
  if (e instanceof ApiError) {
    if (e.code === "time_invalid") return t.sessionTimeInvalid;
    if (e.code === "not_found") return t.sessionGone;
    if (e.code === "session_in_use") return t.sessionInUse(Number(e.body?.guests ?? 0));
    if (e.code === "session_seated") return t.sessionSeated(Number(e.body?.places ?? 0), Number(e.body?.arrivals ?? 0));
  }
  return eventSettingsError(e, t.sessionsClosed);
};

const changedSince = (original: SessionRow, latest: SessionRow | undefined) =>
  latest && (latest.name !== original.name || latest.startsAt !== original.startsAt) ? latest : undefined;

const mineOver = (original: SessionRow, draft: SessionRow, saved: SessionRow): SessionRow => ({
  ...saved,
  name: draft.name !== original.name ? draft.name : saved.name,
  startsAt: draft.startsAt !== original.startsAt ? draft.startsAt : saved.startsAt,
});

export function Sessions({ eventId, readOnly }: { eventId: string; readOnly: boolean }) {
  const path = `/api/events/${eventId}/sessions`;
  const config = useEventConfig(eventId);
  const { send, quick, toast } = useSaves(["eventConfig", "event", "guests"], sessionError);
  const [time, setTime] = useState("");
  if (config.isLoading) return <Loading />;
  if (!config.data) return <ErrorBox what={t.loadWhat.settings} onRetry={() => config.refetch()} />;
  const list = [...(config.data.sessions ?? [])].sort((a, b) => a.sort - b.sort);
  return (
    <>
      <SetList
        label={t.settingsPlace.sessions.label}
        items={list}
        view={(x) => ({
          name: x.name,
          note: [x.startsAt && t.sessionStarts(x.startsAt), x.guests ? t.names(x.guests) : t.sessionNoGuests].filter(Boolean).join(" · "),
        })}
        editor={(x, close) => (
          <SessionForm
            opened={x}
            latest={list.find((y) => y.id === x.id)}
            eventId={eventId}
            readOnly={readOnly}
            send={send}
            onClose={close}
          />
        )}
        onOrder={(ids) => quick(`${path}/order`, "PUT", { ids })}
        locked={readOnly}
        empty={t.sessionsEmpty}
      />
      <AddRow
        label={t.sessionName}
        placeholder={t.newSessionPh}
        says={sessionError}
        locked={readOnly}
        onAdd={async (name) => {
          await send(path, "POST", { name, startsAt: time || null }, t.sessionSaved(name));
          setTime("");
        }}
      >
        <label className="addtime">
          <span>{t.sessionTime}</span>
          <input className="input" type="time" dir="ltr" value={time} disabled={readOnly} onChange={(e) => setTime(e.target.value)} />
        </label>
      </AddRow>
      <label className="switch set-more">
        <span>
          {t.answerSessionsLabel}
          <small>{t.answerSessionsNote}</small>
        </span>
        <input
          type="checkbox"
          checked={config.data.answerSessions}
          disabled={readOnly || list.length === 0}
          onChange={(e) =>
            void quick(
              `/api/events/${eventId}/answer-options`,
              "PUT",
              { answerSessions: e.target.checked },
              e.target.checked ? t.answerSessionsOn : t.answerSessionsOff,
            )
          }
        />
      </label>
      {toast}
    </>
  );
}

function SessionForm({
  opened,
  latest,
  eventId,
  readOnly,
  send,
  onClose,
}: {
  opened: SessionRow;
  latest: SessionRow | undefined;
  eventId: string;
  readOnly: boolean;
  send: Send;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const act = useAction(sessionError);
  const [original, setOriginal] = useState(opened);
  const [draft, setDraft] = useState(opened);
  const [stale, setStale] = useState<SessionRow>();
  const conflict = readOnly ? undefined : (stale ?? changedSince(original, latest));
  const dirty = draft.name !== original.name || draft.startsAt !== original.startsAt;
  const guests = latest?.guests ?? opened.guests;
  const path = `/api/events/${eventId}/sessions/${opened.id}`;
  const save = async (x: SessionRow, base: SessionRow) => {
    const body = { name: x.name, startsAt: x.startsAt || null, base: { name: base.name, startsAt: base.startsAt } };
    try {
      await send(path, "PATCH", body, t.sessionSaved(x.name.trim()));
    } catch (e) {
      const current = e instanceof ApiError && e.code === "stale" ? (e.body?.current as SessionRow | undefined) : undefined;
      if (!current) throw e;
      const sessions = (e as ApiError).body?.sessions as SessionRow[] | undefined;
      if (sessions) qc.setQueryData<EventConfig>(["eventConfig", eventId], (old) => (old ? { ...old, sessions } : old));
      setStale(current);
      return KEEP_OPEN;
    }
  };
  const takeTheirs = (current: SessionRow) => {
    setOriginal(current);
    setDraft(current);
    setStale(undefined);
  };
  return (
    <RowForm
      title={t.editSession}
      act={{ ...act, error: readOnly ? null : act.error }}
      ready={!readOnly && Boolean(draft.name.trim()) && !conflict}
      onSave={() => save(draft, original)}
      onClose={onClose}
      remove={{
        label: t.removeSession,
        run: () => send(path, "DELETE", undefined, t.sessionRemoved(original.name)),
        disabled: readOnly || guests > 0,
      }}
    >
      {readOnly && dirty && <Notice tone="warn">{t.belowNotSaved}</Notice>}
      {conflict && (
        <div className="notice warn" role="alert">
          {t.sessionChanged(conflict.name, conflict.startsAt)}
          <div className="row-actions">
            <button
              type="button"
              className="btn small primary"
              disabled={act.busy || !draft.name.trim()}
              onClick={() =>
                void act.run(async () => (await save(mineOver(original, draft, conflict), conflict)) !== KEEP_OPEN && onClose())
              }
            >
              {t.keepMine}
            </button>
            <button type="button" className="btn small" disabled={act.busy} onClick={() => takeTheirs(conflict)}>
              {t.keepTheirs}
            </button>
          </div>
        </div>
      )}
      <div className="grid2">
        <label className="field">
          <span>{t.sessionName}</span>
          <input className="input" value={draft.name} disabled={readOnly} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </label>
        <label className="field">
          <span>{t.sessionTime}</span>
          <input
            className="input"
            type="time"
            dir="ltr"
            value={draft.startsAt ?? ""}
            disabled={readOnly}
            onChange={(e) => setDraft({ ...draft, startsAt: e.target.value || null })}
          />
        </label>
      </div>
      {guests > 0 && <Notice tone="info">{t.sessionInUse(guests)}</Notice>}
    </RowForm>
  );
}
