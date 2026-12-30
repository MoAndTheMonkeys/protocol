import type { ReactNode } from "react";
import { t } from "../strings.ts";
import { LangSwitch } from "../ui.tsx";
import "../styles-auth.css";
import { Logo } from "../kit.tsx";

const ROWS = 7;
const SEATS = Array.from({ length: ROWS }, (_, row) => {
  const radius = 90 + row * 34;
  const count = 9 + row * 3;
  return Array.from({ length: count }, (_seat, i) => {
    const angle = Math.PI * (0.06 + (0.88 * i) / (count - 1));
    return { x: 320 - radius * Math.cos(angle), y: 24 + radius * Math.sin(angle), yours: row === 2 && i === 9 };
  });
}).flat();

function Hall() {
  return (
    <svg className="auth-hall" viewBox="0 0 640 340" aria-hidden="true">
      <rect x="250" y="8" width="140" height="10" rx="5" />
      {SEATS.map(({ x, y, yours }) => (
        <circle key={`${x} ${y}`} cx={x} cy={y} r={yours ? 11 : 7} className={yours ? "yours" : undefined} />
      ))}
    </svg>
  );
}

export function AuthFrame({
  title,
  sub,
  logo,
  foot = false,
  children,
}: {
  title: string;
  sub?: ReactNode;
  logo?: string | null;
  foot?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="auth split">
      {logo ? (
        <aside className="auth-brand">
          <Hall />
          <p>{t.brandLine}</p>
          <small>{t.brandSub}</small>
        </aside>
      ) : (
        <aside className="auth-brand house">
          <Logo />
          <b>{t.appName}</b>
          <small>{t.signInSub}</small>
          <Hall />
        </aside>
      )}
      <main className="auth-main">
        <div className="auth-box">
          {logo && <img src={logo} alt="" />}
          <h1>{title}</h1>
          {sub && <p className="sub">{sub}</p>}
          {children}
        </div>
        {foot && (
          <div className="auth-foot">
            <a href="/privacy">{t.privacy}</a>
            <span aria-hidden="true"> · </span>
            <a href={__SOURCE_URL__}>{t.sourceCode}</a>
            <span aria-hidden="true"> · </span>
            <LangSwitch className="link small" />
            <span className="auth-maker">{t.madeBy}</span>
          </div>
        )}
      </main>
    </div>
  );
}
