import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { t } from "../strings.ts";
import { authClient } from "../lib/auth-client.ts";
import { useConfig } from "../lib/data.ts";
import { navigate } from "../lib/router.ts";
import { Notice } from "../kit.tsx";
import { Icon } from "../ui.tsx";
import { AuthFrame } from "./AuthFrame.tsx";

const Go = ({ busy, onClick, children }: { busy: boolean; onClick?: () => void; children: ReactNode }) => (
  <button type={onClick ? "button" : "submit"} className="btn primary block" disabled={busy} onClick={onClick}>
    {busy ? <span className="spinner" /> : children}
  </button>
);

const Failed = ({ text }: { text: string | null }) => text && <Notice tone="err">{text}</Notice>;

function Password({
  label,
  value,
  onChange,
  isNew = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  isNew?: boolean;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        type="password"
        dir="ltr"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={isNew ? "new-password" : "current-password"}
        minLength={isNew ? 10 : undefined}
        maxLength={isNew ? 128 : undefined}
        required
      />
      {isNew && <small>{t.passwordRule}</small>}
    </label>
  );
}

type Mode = "in" | "up" | "forgot";
const TITLES: Record<Mode, () => string> = { in: () => t.signInTitle, up: () => t.signUp, forgot: () => t.forgotPassword };
type Told = { tone: "ok" | "err"; text: string };

const confirmedHere = () => `${window.location.pathname}?confirmed=1`;
const googleFailedHere = () => `${window.location.pathname}?google=failed`;

function toldByLink(): Told | null {
  const params = new URLSearchParams(window.location.search);
  if (params.has("google"))
    return { tone: "err", text: params.get("error") === "account_not_linked" ? t.googleNeedsConfirm : t.errorGeneric };
  if (!params.has("confirmed")) return null;
  return params.has("error") ? { tone: "err", text: t.confirmBadLink } : { tone: "ok", text: t.confirmDone };
}

export function SignIn({ title, sub, logo, after }: { title?: string; sub?: string; logo?: string | null; after?: () => void }) {
  const qc = useQueryClient();
  const config = useConfig();
  const [mode, setMode] = useState<Mode>("in");
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [told, setTold] = useState<Told | null>(toldByLink);
  useEffect(() => {
    if (toldByLink()) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setTold(null);
    if (mode === "forgot") {
      const r = await authClient.requestPasswordReset({ email: email.trim(), redirectTo: "/reset-password" });
      setBusy(false);
      if (r.error) setErr(r.error.status === 429 ? t.tooMany : t.errorGeneric);
      else setSent(true);
      return;
    }
    const res =
      mode === "in"
        ? await authClient.signIn.email({ email: email.trim(), password })
        : await authClient.signUp.email({
            email: email.trim(),
            password,
            name: name.trim() || email.split("@")[0]!,
            callbackURL: confirmedHere(),
          });
    if (!res.error && res.data && "twoFactorRedirect" in res.data) return;
    setBusy(false);
    const unconfirmed = res.error?.code === "EMAIL_NOT_VERIFIED";
    if (unconfirmed) {
      const again = await authClient.sendVerificationEmail({ email: email.trim(), callbackURL: confirmedHere() });
      if (again.error) return setErr(again.error.status === 429 ? t.tooMany : t.errorGeneric);
    }
    if (unconfirmed || (mode === "up" && res.data?.token === null)) {
      setMode("in");
      setTold({ tone: "ok", text: t.confirmSent });
      return;
    }
    if (res.error) {
      setErr(signInError(res.error, mode));
      return;
    }
    await qc.invalidateQueries();
    after?.();
  }

  async function google() {
    setBusy(true);
    await authClient.signIn.social({ provider: "google", callbackURL: window.location.pathname, errorCallbackURL: googleFailedHere() });
  }

  const turn = (to: Mode, label: string) => (
    <button
      type="button"
      className="link"
      onClick={() => {
        setMode(to);
        setSent(false);
        setErr(null);
        setTold(null);
      }}
    >
      {label}
    </button>
  );

  return (
    <AuthFrame title={title ?? TITLES[mode]()} sub={mode === "forgot" ? t.forgotSub : sub} logo={logo} foot>
      <form onSubmit={submit}>
        {mode !== "forgot" && config.data?.googleEnabled && (
          <>
            <button type="button" className="btn block" onClick={google} disabled={busy}>
              <Icon name="google" />
              {t.withGoogle}
            </button>
            <div className="divider">{t.or}</div>
          </>
        )}
        {mode === "up" && (
          <label className="field">
            <span>{t.name}</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
          </label>
        )}
        <label className="field">
          <span>{t.email}</span>
          <input
            className="input"
            type="email"
            dir="ltr"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
        </label>
        {mode !== "forgot" && <Password label={t.password} value={password} onChange={setPassword} isNew={mode === "up"} />}
        <Failed text={err} />
        {told && <Notice tone={told.tone}>{told.text}</Notice>}
        {sent ? (
          <Notice tone="ok">{t.forgotSent}</Notice>
        ) : (
          <Go busy={busy}>{mode === "in" ? t.signIn : mode === "up" ? t.signUp : t.forgotSend}</Go>
        )}
        <div className="auth-turns">
          {mode === "in" && turn("forgot", t.forgotPassword)}
          {mode === "forgot" ? turn("in", t.backToSignIn) : mode === "in" ? turn("up", t.needAccount) : turn("in", t.haveAccount)}
        </div>
      </form>
    </AuthFrame>
  );
}

export function ResetPassword() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<"form" | "done" | "bad" | "tooMany" | "error">(token && !params.get("error") ? "form" : "bad");
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setBusy(true);
    const res = await authClient.resetPassword({ newPassword: password, token });
    setBusy(false);
    if (!res.error) setState("done");
    else setState(res.error.status === 429 ? "tooMany" : res.error.status === 400 ? "bad" : "error");
  }
  if (state === "done" || state === "bad")
    return (
      <AuthFrame title={t.resetTitle}>
        {state === "done" ? <Notice tone="ok">{t.resetDone}</Notice> : <Notice tone="err">{t.resetBadLink}</Notice>}
        <Go busy={false} onClick={() => navigate("/", { replace: true })}>
          {t.backToSignIn}
        </Go>
      </AuthFrame>
    );
  return (
    <AuthFrame title={t.resetTitle} sub={t.resetSub}>
      <form onSubmit={save}>
        <Password label={t.newPassword} value={password} onChange={setPassword} isNew />
        <Failed text={state === "form" ? null : state === "tooMany" ? t.tooMany : t.errorGeneric} />
        <Go busy={busy}>{t.resetSave}</Go>
      </form>
    </AuthFrame>
  );
}

function signInError(error: { status?: number; code?: string; message?: string; retryAfterMinutes?: number }, mode: Mode): string {
  if (error.code === "SIGN_IN_SLOWED") return t.signInSlowed(Number(error.retryAfterMinutes) || 1);
  if (error.code === "PASSWORD_RESET_NEEDED") return t.passwordResetNeeded;
  if (error.status === 429) return t.tooMany;
  return mode === "in" ? t.badLogin : (error.message ?? t.errorGeneric);
}

export function TwoFactor() {
  const [mode, setMode] = useState<"app" | "backup">("app");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const app = mode === "app";
  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const typed = { code: code.trim() };
    const res = app ? await authClient.twoFactor.verifyTotp(typed) : await authClient.twoFactor.verifyBackupCode(typed);
    setBusy(false);
    if (!res.error) return window.location.assign("/");
    setErr(twoFactorError(res.error));
  }
  return (
    <AuthFrame title={t.twoFactorTitle} sub={app ? t.twoFactorSub : t.backupCodeSub}>
      <form onSubmit={verify}>
        <label className="field">
          <span>{app ? t.twoFactorTitle : t.backupCodeLabel}</span>
          <input
            className={`input${app ? " otp" : ""}`}
            dir="ltr"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            autoFocus
            inputMode={app ? "numeric" : "text"}
            autoComplete="one-time-code"
            maxLength={app ? 6 : 32}
          />
        </label>
        <Failed text={err} />
        <Go busy={busy}>{t.verify}</Go>
        <div className="auth-turns">
          <button
            type="button"
            className="link"
            onClick={() => {
              setMode(app ? "backup" : "app");
              setCode("");
              setErr(null);
            }}
          >
            {app ? t.twoFactorUseBackup : t.twoFactorUseApp}
          </button>
          <button type="button" className="link" onClick={() => window.location.assign("/")}>
            {t.backToSignIn}
          </button>
        </div>
      </form>
    </AuthFrame>
  );
}

function twoFactorError(error: { status?: number; code?: string }): string {
  if (error.code === "ACCOUNT_TEMPORARILY_LOCKED") return t.twoFactorLocked;
  if (error.status === 429) return t.tooMany;
  if (error.code === "INVALID_TWO_FACTOR_COOKIE" || error.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE") return t.twoFactorExpired;
  return t.twoFactorBad;
}

export function EnrolSecondFactor({ onDone, why }: { onDone: () => void; why?: string }) {
  const [state, setState] = useState<"start" | "password" | "scan" | "done">("start");
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{ uri: string; secret: string; qr: string; codes: string[] } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function enable(withPassword: boolean) {
    setBusy(true);
    setErr(null);
    const res = await authClient.twoFactor.enable(withPassword ? { password } : ({} as { password: string }));
    const data = res.data as { totpURI?: string; backupCodes?: string[] } | null;
    if (res.error || !data?.totpURI) {
      setBusy(false);
      if (res.error?.code === "INVALID_PASSWORD") {
        if (withPassword) setErr(t.badPassword);
        setState("password");
      } else setErr(res.error?.status === 429 ? t.tooMany : t.errorGeneric);
      return;
    }
    const uri = data.totpURI;
    const QRCode = await import("qrcode");
    const qr = await QRCode.toDataURL(uri, { margin: 1, width: 240, errorCorrectionLevel: "M" });
    setSetup({ uri, secret: new URL(uri).searchParams.get("secret") ?? "", qr, codes: data.backupCodes ?? [] });
    setBusy(false);
    setState("scan");
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const res = await authClient.twoFactor.verifyTotp({ code: code.trim() });
    setBusy(false);
    if (res.error) return setErr(res.error.status === 429 ? t.tooMany : t.twoFactorBad);
    setState("done");
  }

  const copyCodes = () =>
    navigator.clipboard.writeText(setup!.codes.join("\n")).then(
      () => setCopied(true),
      () => setCopied(false),
    );

  return (
    <AuthFrame title={t.enrolTitle} sub={state === "start" ? (why ?? t.enrolWhy) : state === "password" ? t.enrolPasswordSub : undefined}>
      {state === "start" && (
        <>
          <Failed text={err} />
          <Go busy={busy} onClick={() => void enable(false)}>
            {t.enrolStart}
          </Go>
        </>
      )}
      {state === "password" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void enable(true);
          }}
        >
          <Password label={t.password} value={password} onChange={setPassword} />
          <Failed text={err} />
          <Go busy={busy}>{t.enrolStart}</Go>
        </form>
      )}
      {state === "scan" && setup && (
        <form onSubmit={verify}>
          <p>{t.enrolStep1}</p>
          <div className="qr">
            <img src={setup.qr} alt={t.enrolTitle} width={200} height={200} />
          </div>
          <a className="btn small block" href={setup.uri}>
            {t.enrolOpenApp}
          </a>
          <p className="sub">{t.enrolManual}</p>
          <code className="secret" dir="ltr">
            {setup.secret.replace(/(.{4})/g, "$1 ").trim()}
          </code>
          {setup.codes.length > 0 && (
            <>
              <p>{t.enrolStep2}</p>
              <ul className="codes" dir="ltr">
                {setup.codes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              <button type="button" className="btn small" onClick={() => void copyCodes()}>
                {copied ? t.copied : t.enrolCopyCodes}
              </button>
            </>
          )}
          <p>{t.enrolStep3}</p>
          <input
            className="input otp"
            inputMode="numeric"
            autoComplete="one-time-code"
            dir="ltr"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            maxLength={6}
            required
            aria-label={t.twoFactorTitle}
          />
          <Failed text={err} />
          <Go busy={busy}>{t.verify}</Go>
        </form>
      )}
      {state === "done" ? (
        <>
          <Notice tone="ok">{t.enrolDone}</Notice>
          <Go busy={false} onClick={onDone}>
            {t.enrolContinue}
          </Go>
        </>
      ) : (
        <div className="auth-turns">
          <button
            type="button"
            className="link"
            onClick={async () => {
              await authClient.signOut();
              window.location.assign("/");
            }}
          >
            {t.signOut}
          </button>
        </div>
      )}
    </AuthFrame>
  );
}
