import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { EMPTY_SETUP, SETUP_STEPS, setupProgress, type SetupState, type SetupStep, type StepState } from "@protocol/domain";
import { t } from "../strings.ts";
import { api } from "../lib/api.ts";
import { DEFAULT_LOGO } from "../lib/brand.ts";
import { useEvents, useLibrary, type Me } from "../lib/data.ts";
import { settingsPlaces } from "../lib/menu.ts";
import { linkClick, navigate, useTitle } from "../lib/router.ts";
import { Notice } from "../kit.tsx";
import { ErrorBox, Icon, Loading, Sheet, useToast } from "../ui.tsx";
import { STEP_BODIES, stepSummary, teamCounts, TeamInvitationResults, useMembers, type Saver, type TeamInvitation } from "./SetupSteps.tsx";
import { HelpButton, HelpChat } from "./HelpButton.tsx";

async function setStep(change: { step: SetupStep; state: StepState } | { wizard: StepState } | { hidden: boolean }) {
  return api<{ setup: SetupState }>("/api/settings/setup", { method: "POST", body: change });
}

function useTeamInvitations() {
  const [invitations, setInvitations] = useState<TeamInvitation[]>([]);
  const onInvite = (result: TeamInvitation) => setInvitations((current) => [...current.filter((i) => i.email !== result.email), result]);
  return { invitations, onInvite };
}

function historyStep(orgId: string) {
  const entry = typeof window === "undefined" ? null : window.history.state?.protocolWelcome;
  const index: unknown = entry?.index;
  return entry?.orgId === orgId && typeof index === "number" && Number.isInteger(index) && index >= 0 && index <= SETUP_STEPS.length
    ? index
    : null;
}

function useWizardStep(orgId: string, setup: SetupState) {
  const unfinished = SETUP_STEPS.findIndex((s) => !setup.steps[s]);
  const initial = unfinished === -1 ? SETUP_STEPS.length : unfinished;
  const [i, setI] = useState(() => historyStep(orgId) ?? initial);
  const closing = useRef(false);

  useEffect(() => {
    if (historyStep(orgId) !== null && setup.wizard !== null && !closing.current) {
      navigate("/", { replace: true });
      return;
    }
    if (historyStep(orgId) === null) window.history.replaceState({ protocolWelcome: { orgId, index: initial } }, "");
    const onPop = () => {
      const previous = historyStep(orgId);
      if (window.location.pathname === "/welcome" && previous !== null) setI(previous);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [orgId, setup.wizard, initial]);

  function go(next: number, replace = false) {
    const state = { protocolWelcome: { orgId, index: next, from: replace ? null : i } };
    if (replace) window.history.replaceState(state, "");
    else window.history.pushState(state, "");
    setI(next);
  }

  function back() {
    if (window.history.state?.protocolWelcome?.from === i - 1) window.history.back();
    else go(i - 1, true);
  }

  return { i, go, back, closing };
}

export function FirstRunWizard({ me }: { me: Me }) {
  useTitle(t.checklistTitle);
  const qc = useQueryClient();
  const lib = useLibrary();
  const events = useEvents();
  const members = useMembers();
  const setup = me.settings?.setup ?? EMPTY_SETUP;
  const orgId = me.org?.id ?? "";
  const { i, go, back, closing } = useWizardStep(orgId, setup);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [eventId, setEventId] = useState<string | null>(null);
  const { invitations, onInvite } = useTeamInvitations();
  const [chat, setChat] = useState(false);
  const saver = useRef<Saver | null>(null);
  useEffect(() => {
    void window.scrollTo(0, 0);
    setErr(null);
  }, [i]);

  const step = SETUP_STEPS[i];
  const total = SETUP_STEPS.length;

  async function mark(state: StepState) {
    if (!step) return;
    setErr(null);
    setBusy(true);
    try {
      if (state === "done" && saver.current && !(await saver.current())) return;
      await setStep({ step, state });
      await qc.invalidateQueries({ queryKey: ["me"] });
      if (window.location.pathname === "/welcome" && historyStep(orgId) === i) {
        saver.current = null;
        go(i + 1);
      }
    } catch {
      setErr(t.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function close(state: StepState, to: string) {
    setBusy(true);
    closing.current = true;
    try {
      await setStep({ wizard: state });
      await qc.invalidateQueries({ queryKey: ["me"] });
      navigate(to, { replace: true });
    } catch {
      closing.current = false;
      setErr(t.errorGeneric);
      setBusy(false);
    }
  }

  const team = teamCounts(members.data, me.user?.id);

  return (
    <div className="wz">
      <div className="wz-head">
        <div className="top">
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <img src={me.branding.logo ?? DEFAULT_LOGO} alt="" />
            <span className="step">{step ? t.stepOf(i + 1, total) : t.setupDone}</span>
          </span>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <HelpButton open={chat} onClick={() => setChat((x) => !x)} />
            {step && (
              <button type="button" className="btn small" disabled={busy} onClick={() => void close("skipped", "/")}>
                <Icon name="x" size={16} />
                {t.notNow}
              </button>
            )}
          </span>
        </div>
        <div className="wz-progress" aria-hidden="true">
          {SETUP_STEPS.map((x, j) => (
            <i key={x} className={setup.steps[x] === "done" ? "on" : setup.steps[x] === "skipped" ? "skip" : j === i ? "now" : ""} />
          ))}
        </div>
      </div>
      <main className="wz-body">
        {!lib.data ? (
          lib.isError ? (
            <ErrorBox what={t.loadWhat.library} onRetry={() => lib.refetch()} />
          ) : (
            <Loading />
          )
        ) : step ? (
          <div key={step}>
            <h1>{t.step[step].q}</h1>
            <p className="why">{t.step[step].why}</p>
            {(step === "team" || step === "event") && <TeamInvitationResults invitations={invitations} />}
            {STEP_BODIES[step]({ me, lib: lib.data, saver, fail: setErr, onEvent: setEventId, onInvite, busy })}
            {err && <Notice tone="err">{err}</Notice>}
          </div>
        ) : (
          <div className="wz-done">
            <div className="big">
              <Icon name="check" size={36} />
            </div>
            <h1>{t.setupReady}</h1>
            <p className="why">{t.setupReadySub}</p>
            <ul className="summary">
              {SETUP_STEPS.map((x) => (
                <li key={x}>
                  <span>
                    <b>{t.step[x].title}</b>
                    {stepSummary(x, me, team, events.data?.length ?? 0)}
                  </span>
                  {x !== "team" && <span className="st">{setup.steps[x] === "skipped" ? t.skippedIt : t.doneIt}</span>}
                </li>
              ))}
            </ul>
            <TeamInvitationResults invitations={invitations} />
            {err && <Notice tone="err">{err}</Notice>}
          </div>
        )}
      </main>
      {lib.data && (
        <div className="wz-foot">
          {step ? (
            <>
              {i > 0 && (
                <button type="button" className="btn" disabled={busy} onClick={back}>
                  {t.back}
                </button>
              )}
              <button type="button" className="link" disabled={busy} onClick={() => void mark("skipped")}>
                {t.skip}
              </button>
              <button type="button" className="btn primary" disabled={busy} onClick={() => void mark("done")}>
                {busy ? <span className="spinner" /> : step === "event" ? t.createFirstEvent : t.next}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn" disabled={busy} onClick={() => go(0)}>
                {t.fromStart}
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => void close("done", eventId ? `/e/${eventId}` : "/")}
              >
                {eventId ? t.openEvent : t.backHome}
              </button>
            </>
          )}
        </div>
      )}
      {chat && <HelpChat onClose={() => setChat(false)} />}
    </div>
  );
}

export function Checklist({ me }: { me: Me }) {
  useTitle(t.checklistTitle);
  const qc = useQueryClient();
  const lib = useLibrary();
  const events = useEvents();
  const members = useMembers();
  const toast = useToast();
  const [open, setOpen] = useState<SetupStep | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { invitations, onInvite } = useTeamInvitations();
  const saver = useRef<Saver | null>(null);
  const setup = me.settings?.setup ?? EMPTY_SETUP;

  if (!lib.data)
    return (
      <main className="page">
        <h1 className="title">{t.checklistTitle}</h1>
        {lib.isError ? <ErrorBox what={t.loadWhat.library} onRetry={() => lib.refetch()} /> : <Loading />}
      </main>
    );
  const { done: doneN, next } = setupProgress(setup);
  const team = teamCounts(members.data, me.user?.id);

  async function mark(step: SetupStep, state: StepState) {
    setErr(null);
    setBusy(true);
    try {
      if (state === "done" && saver.current && !(await saver.current())) return;
      await setStep({ step, state });
      await qc.invalidateQueries({ queryKey: ["me"] });
      saver.current = null;
      setOpen(null);
      if (state === "done") toast.show({ text: t.savedStep(t.step[step].title) });
    } catch {
      setErr(t.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page">
      <div className="ck-top">
        <h1 className="title">{t.checklistTitle}</h1>
        <a className="btn small" href="/" onClick={linkClick}>
          <Icon name="x" size={16} />
          {t.notNow}
        </a>
      </div>
      <p className="sub">{t.checklistSub(me.user?.name ?? "")}</p>
      <div className="ck-hero">
        <div className="ring" style={{ "--p": Math.round((doneN / SETUP_STEPS.length) * 100) } as React.CSSProperties}>
          <span>
            {doneN}/{SETUP_STEPS.length}
          </span>
        </div>
        <div>
          <b>
            {doneN === SETUP_STEPS.length
              ? t.setupDone
              : Object.keys(setup.steps).length === 0
                ? t.checklistNone
                : t.checklistLeft(SETUP_STEPS.length - doneN)}
          </b>
          <span>{t.checklistTime}</span>
        </div>
      </div>
      {open !== "team" && <TeamInvitationResults invitations={invitations} />}
      <ul className="ck-list">
        {SETUP_STEPS.map((x, j) => {
          const st = setup.steps[x];
          return (
            <li key={x}>
              <button
                type="button"
                className={`ck-item${st === "done" ? " done" : ""}${next === x ? " hint" : ""}`}
                onClick={() => {
                  setErr(null);
                  saver.current = null;
                  setOpen(x);
                }}
              >
                <span className="num">{st === "done" ? <Icon name="check" size={16} /> : j + 1}</span>
                <span style={{ minWidth: 0 }}>
                  <b>{t.step[x].title}</b>
                  <small>{st === "skipped" ? t.checklistSkipped : stepSummary(x, me, team, events.data?.length ?? 0)}</small>
                </span>
                <span className="go">{st === "done" ? t.checklistGoEdit : next === x ? t.checklistGoNext : t.checklistGoStart}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <section className="ck-more" aria-label={t.checklistMore}>
        <h2 className="section-title">{t.checklistMore}</h2>
        {settingsPlaces("admin")
          .filter((p) => p.group === "library" || p.id === "statuses")
          .map((p) => (
            <a key={p.id} className="chip" href={p.href} onClick={linkClick}>
              <Icon name={p.icon} size={16} />
              {p.label}
            </a>
          ))}
      </section>
      <p className="foot">
        {t.checklistStays}{" "}
        <button
          type="button"
          className="link"
          onClick={async () => {
            await setStep({ hidden: true }).catch(() => null);
            await qc.invalidateQueries({ queryKey: ["me"] });
            navigate("/");
          }}
        >
          {t.hide}
        </button>
      </p>

      {open && (
        <Sheet title={t.step[open].title} onClose={() => !busy && setOpen(null)}>
          <p className="sub" style={{ marginTop: 0 }}>
            {t.step[open].why}
          </p>
          <div key={open}>
            {STEP_BODIES[open]({ me, lib: lib.data, saver, fail: setErr, onEvent: (id) => navigate(`/e/${id}`), onInvite, busy })}
          </div>
          {err && <Notice tone="err">{err}</Notice>}
          {open === "team" && <TeamInvitationResults invitations={invitations} />}
          <div className="sheet-foot">
            <button type="button" className="btn" disabled={busy} onClick={() => void mark(open, "skipped")}>
              {t.skip}
            </button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void mark(open, "done")}>
              {busy ? <span className="spinner" /> : open === "event" ? t.createFirstEvent : t.save}
            </button>
          </div>
        </Sheet>
      )}
      {toast.node}
    </main>
  );
}
