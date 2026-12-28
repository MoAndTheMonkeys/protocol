import { t } from "../../strings.ts";
import { useAuto, type AutoCardData } from "../../lib/invites.ts";
import { Notice } from "../../kit.tsx";
import { ErrorBox, Icon, Loading, SepLine } from "../../ui.tsx";
import { AutoRules, Switch } from "./AutoRules.tsx";
import { AutoStatus, OrgSettings, riyadhTime } from "./AutoStatus.tsx";
import { ConsentBox } from "./compose.tsx";
import { useAutoRules } from "./useAutoRules.ts";

type EventFacts = { notInvited: number; startsOn: string | null; hasTime: boolean };
type Handlers = { onToast: (s: string) => void; onSaved: () => void };

function stateOf(d: AutoCardData, savedOn: boolean): { tone: "on" | "off" | "paused"; name: string; why: string } {
  if (!d.open) return { tone: "off", name: t.auStateOff, why: t.auClosed };
  if (d.org.paused) return { tone: "paused", name: t.auStatePaused, why: t.auOrgPausedNotice };
  if (d.paused) return { tone: "paused", name: t.auStatePaused, why: t.auPausedNotice };
  if (!savedOn) return { tone: "off", name: t.auStateOff, why: t.auStateOffWhy };
  if (d.preview?.blocked === "event_started") return { tone: "off", name: t.auStateOff, why: t.auStarted };
  return { tone: "on", name: t.auStateOn, why: t.auStateOnWhy };
}

export function AutoCard({ eventId, ...rest }: { eventId: string } & EventFacts & Handlers) {
  const q = useAuto(eventId);
  if (q.isLoading) return <Loading />;
  if (!q.data) return <ErrorBox what={t.loadWhat.auto} onRetry={() => q.refetch()} />;
  return <LoadedRules eventId={eventId} d={q.data} {...rest} />;
}

function LoadedRules({
  eventId,
  d,
  notInvited,
  startsOn,
  hasTime,
  onToast,
  onSaved,
}: { eventId: string; d: AutoCardData } & EventFacts & Handlers) {
  const a = useAutoRules(eventId, d, onToast, onSaved);
  const { draft, edit, act } = a;
  const state = stateOf(d, a.savedOn);
  const remindsBefore = draft.remind.on && draft.remind.steps.some((s) => s.kind === "days_before");
  const inviteSince = d.inviteSince === null ? null : d.inviteSince === 0 ? t.auInviteAll : t.auInviteSince(riyadhTime(d.inviteSince));
  const mayTurnOff = d.canEdit && !d.open && a.savedOn;
  return (
    <section className="auto" aria-labelledby="au-title" data-testid="auto-card">
      <div className={`austate ${state.tone}`}>
        <h2 id="au-title">
          {t.auTitle} <span>{state.name}</span>
        </h2>
        <p>{state.why}</p>
        {mayTurnOff && (
          <>
            <p>{t.auClosedStillOn}</p>
            <button type="button" className="btn small" data-testid="auto-off" disabled={act.busy} onClick={() => void a.turnOff()}>
              <Icon name="x" size={16} />
              {t.auTurnOff}
            </button>
          </>
        )}
        {(a.savedOn || a.anyOn || draft.paused) && (
          <Switch
            pause
            title={t.auPause}
            says={t.auPauseHint}
            on={draft.paused}
            disabled={!edit}
            onChange={(paused) => a.set({ paused })}
          />
        )}
      </div>
      <p className="sub">{d.canEdit ? t.auSub : t.auReadOnly}</p>
      {!d.queueReady && <Notice tone="warn">{t.auNoQueue}</Notice>}
      {!d.whatsapp && a.anyOn && <Notice tone="info">{t.auWaOff}</Notice>}
      {!startsOn && (remindsBefore || draft.details.on) && <Notice tone="info">{t.auNoStartsOn}</Notice>}
      {startsOn && !hasTime && draft.details.on && <Notice tone="info">{t.auNoDate}</Notice>}

      <AutoRules a={a} notInvited={notInvited} inviteSince={inviteSince} />

      {act.error && <Notice tone="err">{act.error}</Notice>}
      {a.changedMeanwhileBy !== null && (
        <div className="notice warn" role="alert" data-testid="auto-stale">
          {t.auStale(a.changedMeanwhileBy)}
        </div>
      )}
      {edit && a.dirty && (
        <>
          {a.needsConsent && (
            <>
              <ConsentBox consent={a.consent} checked={a.agreed} onChange={a.setAgreed} />
              <p className="hint">{t.auConsentOnce}</p>
            </>
          )}
          <div className="ausave">
            <button
              type="button"
              className="btn primary"
              disabled={act.busy || a.templateLoading || (a.needsConsent && !a.agreed)}
              onClick={() => void a.save()}
            >
              <Icon name="check" size={18} />
              {act.busy ? t.auSaving : t.auSave}
            </button>
          </div>
        </>
      )}
      <SepLine
        className="hint"
        parts={[
          d.updatedBy && d.updatedAt && t.auSavedBy(d.updatedBy, riyadhTime(d.updatedAt)),
          d.lastRunAt && t.auLastRun(riyadhTime(d.lastRunAt)),
          d.canEdit && d.consent && t.auConsentBy(d.consent.userName ?? "", riyadhTime(d.consent.at)),
        ]}
      />
      <AutoStatus d={d} />
      <OrgSettings eventId={eventId} org={d.org} canEdit={d.canEditOrg} onToast={onToast} />
    </section>
  );
}
