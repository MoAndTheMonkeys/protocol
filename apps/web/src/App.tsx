import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { t } from "./strings.ts";
import { AccessProvider, earlyReadsFor, heldBack, useStanding } from "./lib/access.ts";
import { allowEarly } from "./lib/api.ts";
import { applyBranding } from "./lib/brand.ts";
import { useConfig, useMe } from "./lib/data.ts";
import { afterFirstScreen, startMonitoring } from "./lib/monitoring.ts";
import { setOrgWords } from "./lib/words.ts";
import { match, navigate, usePath } from "./lib/router.ts";
import { GuestScreenful, Screenful } from "./ui.tsx";
import { screen, ScreenWait } from "./screen.tsx";
import { loadMenuScreens } from "./routes.tsx";
import { Shell } from "./Shell.tsx";
import { authClient } from "./lib/session.ts";
import { Logo } from "./kit.tsx";

const SignIn = screen(() => import("./pages/SignIn.tsx"), "SignIn", ["signin"]);
const ResetPassword = screen(() => import("./pages/SignIn.tsx"), "ResetPassword", ["signin"]);
const TwoFactor = screen(() => import("./pages/SignIn.tsx"), "TwoFactor", ["signin"]);
const EnrolSecondFactor = screen(() => import("./pages/SignIn.tsx"), "EnrolSecondFactor", ["signin"]);
const Invite = screen(() => import("./pages/Invite.tsx"), "Invite", ["signin"]);
const AnswerPage = screen(() => import("./pages/Answer.tsx"), "AnswerPage");
const Console = screen(() => import("./pages/Console.tsx"), "Console", ["console", "platform"]);

export function App() {
  const path = usePath();
  const answer = match("/a/:token", path);
  return (
    <ScreenWait.Provider value={answer ? <GuestScreenful /> : <Screenful />}>
      {answer ? <AnswerPage token={answer.token!} /> : <MainApp path={path} />}
    </ScreenWait.Provider>
  );
}

function MainApp({ path }: { path: string }) {
  const me = useMe();
  const config = useConfig();
  const standing = useStanding();
  const qc = useQueryClient();

  useEffect(() => applyBranding(me.data?.branding), [me.data?.branding]);
  setOrgWords(me.data?.settings?.statusWords, me.data?.settings?.tentativeOn);
  useEffect(() => void startMonitoring(config.data?.sentryDsn, config.data?.environment, () => afterFirstScreen(qc)), [config.data, qc]);
  const role = me.data?.role;
  useEffect(() => {
    if (role) void afterFirstScreen(qc).then(() => loadMenuScreens(role));
  }, [role, qc]);
  useEffect(() => {
    if (me.data) allowEarly(earlyReadsFor(me.data));
  }, [me.data]);

  const invite = match("/invite/:id", path);
  if (invite) return <Invite id={invite.id!} me={me.data} />;
  if (path === "/two-factor") return <TwoFactor />;
  if (path === "/reset-password") return <ResetPassword />;

  if (me.isLoading || (me.data && heldBack(standing, me.data) === "all")) return <Screenful />;
  if (me.isError)
    return (
      <div className="auth">
        <div className="card">
          <p role="alert">{t.loadFailed(t.loadWhat.account)}</p>
          <button className="btn" onClick={() => me.refetch()}>
            {t.retry}
          </button>
        </div>
      </div>
    );
  if (!me.data?.user) return <SignIn />;
  const teamEnrol = <EnrolSecondFactor why={t.consoleEnrolWhy} onDone={() => window.location.assign("/console")} />;
  if (me.data.platform && (path === "/console" || path.startsWith("/console/"))) {
    return me.data.platformSecondFactorRequired ? teamEnrol : <Console me={me.data} path={path} />;
  }
  if (!me.data.org || !me.data.role) {
    if (me.data.platform) {
      if (path !== "/console") navigate("/console", { replace: true });
      return me.data.platformSecondFactorRequired ? teamEnrol : <Console me={me.data} path="/console" />;
    }
    return <NoOrg />;
  }
  if (me.data.secondFactorRequired) return <EnrolSecondFactor onDone={() => window.location.assign("/")} />;
  return (
    <AccessProvider value={me.data.access!}>
      <Shell me={me.data} path={path} />
    </AccessProvider>
  );
}

function NoOrg() {
  const qc = useQueryClient();
  return (
    <div className="auth">
      <div className="card">
        <div className="logo">
          <Logo />
          <h1>{t.noOrgTitle}</h1>
        </div>
        <p className="sub">{t.noOrgSub}</p>
        <button
          className="btn block"
          onClick={async () => {
            await (await authClient()).signOut();
            qc.clear();
            navigate("/", { replace: true });
            window.location.reload();
          }}
        >
          {t.signOut}
        </button>
      </div>
    </div>
  );
}
