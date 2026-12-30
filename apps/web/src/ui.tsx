import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Status } from "@protocol/domain";
import { t } from "./strings.ts";
import { statusLabel } from "./lib/words.ts";
import { lang, setLang } from "./lib/i18n.ts";
import { ApiError } from "./lib/api.ts";
import { DEFAULT_LOGO } from "./lib/brand.ts";
import { linkClick } from "./lib/router.ts";
import { setTheme, useTheme } from "./lib/theme.ts";

const PATHS = {
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  book: "M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2zM5 18a2 2 0 0 1 2-2h12M10 8h5",
  sliders: "M4 7h9M17 7h3M15 5v4M4 17h3M11 17h9M9 15v4",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  filter: "M4 6h16M7 12h10M10 18h4",
  moon: "M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19",
  undo: "M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6v1",
  menu: "M4 7h16M4 12h16M4 17h16",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  plus: "M12 5v14M5 12h14",
  upload: "M12 16V4M7 9l5-5 5 5M4 20h16",
  download: "M12 4v12m-5-5 5 5 5-5M4 20h16",
  report: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  calendar: "M4 6h16v14H4zM4 10h16M9 3v4M15 3v4",
  palette:
    "M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.6 0-1-.8-1.4-.8-2.3 0-.9.7-1.6 1.6-1.6H17a4 4 0 0 0 4-4c0-4.7-4-8.5-9-8.5zM7.5 11h.01M10 7.5h.01M14.5 7.5h.01",
  users: "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM22 19v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5",
  logout: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-3.5-3.5",
  chev: "M6 9l6 6 6-6",
  minus: "M5 12h14",
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2",
  chat: "M4 5h16v11H8l-4 4z",
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9z",
  print: "M7 8V3h10v5M7 17H4v-7h16v7h-3M7 14h10v7H7z",
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  check: "M5 12l5 5 9-10",
  x: "M6 6l12 12M18 6L6 18",
  clip: "M15 7l-6.5 6.5a2 2 0 0 0 2.8 2.8L18 9.6a4 4 0 0 0-5.7-5.7L5.6 10.6a6 6 0 0 0 8.5 8.5L20 13",
  building: "M4 21V5l8-3v19M12 8h8v13M8 8h.01M8 12h.01M8 16h.01M16 12h.01M16 16h.01M2 21h20",
  inbox: "M4 13l2-8h12l2 8M4 13v6h16v-6M4 13h5l1 2h4l1-2h5",
  help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01",
  mail: "M3 6h18v12H3zM3 7l9 6 9-6",
  whatsapp: "M4 20l1.3-4A8 8 0 1 1 8 18.7zM9 8.5c0 3.5 2.5 6.5 6.5 6.5l1-1.5-2-1-1 1c-1.2-.5-2.5-1.8-3-3l1-1-1-2z",
  sms: "M4 5h16v11H9l-5 4zM8 10h.01M12 10h.01M16 10h.01",
  send: "M4 12l16-8-6 16-3-7zM11 13l9-9",
  bell: "M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 20h4",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z",
  pin: "M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  seat: "M7 4h10v8H7zM5 12h14v3H5zM7 15v5M17 15v5",
  heart: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
  flag: "M5 21V4M5 4h11l-2 4 2 4H5",
  plug: "M9 3v5M15 3v5M7 8h10v4a5 5 0 0 1-10 0zM12 17v4",
  copy: "M8 8h12v12H8zM4 16V4h12",
  back: "M9 6l6 6-6 6",
  google: "",
};
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  if (name === "google") {
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
        <path
          fill="#FFC107"
          d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
        />
        <path
          fill="#FF3D00"
          d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
        />
        <path
          fill="#4CAF50"
          d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
        />
        <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

export function StatusTag({ status }: { status: Status }) {
  return <span className={`tag t-${status}`}>{statusLabel(status)}</span>;
}

export function Stars({ n }: { n: number }) {
  if (!n) return null;
  return (
    <span className="stars" aria-label={t.starN(n)}>
      {"★".repeat(n)}
    </span>
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const NEVER_FOCUSED_UNASKED = 'input:not([type="checkbox"]):not([type="radio"]), textarea, .danger';
const focusables = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length > 0);

type OpenDialog = { box: HTMLElement; close: { current: () => void } };
const openDialogs: OpenDialog[] = [];

function onDialogKey(e: KeyboardEvent) {
  if (e.key !== "Escape" && e.key !== "Tab") return;
  const at = e.target instanceof Node ? openDialogs.findLast((d) => d.box.contains(e.target as Node)) : undefined;
  const top = at ?? openDialogs[openDialogs.length - 1];
  if (!top) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === "Escape") return top.close.current();
  const items = focusables(top.box);
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length;
  (items[next] ?? top.box).focus();
}

export function holdDialogKeys(box: HTMLElement, close: { current: () => void }): () => void {
  const me: OpenDialog = { box, close };
  if (!openDialogs.length) window.addEventListener("keydown", onDialogKey, true);
  openDialogs.push(me);
  return () => {
    openDialogs.splice(openDialogs.indexOf(me), 1);
    if (!openDialogs.length) window.removeEventListener("keydown", onDialogKey, true);
  };
}

export function Sheet({
  title,
  onClose,
  focusDialog = false,
  children,
}: {
  title: string;
  onClose: () => void;
  focusDialog?: boolean;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useEffect(() => {
    const el = box.current!;
    if (focusDialog) el.focus();
    else if (!el.contains(document.activeElement)) (focusables(el).find((x) => !x.matches(NEVER_FOCUSED_UNASKED)) ?? el).focus();
    const letGo = holdDialogKeys(el, close);
    return () => {
      letGo();
      if (opener?.isConnected) opener.focus();
    };
  }, [opener, focusDialog]);
  return (
    <div className="sheet-back" onClick={onClose}>
      <div
        ref={box}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export type ToastMsg = { text: string; action?: { label: string; run: () => void } } | null;

export function useToast(allowAction = true) {
  const [msg, setMsg] = useState<ToastMsg>(null);
  useEffect(() => {
    if (!msg) return;
    const id = setTimeout(() => setMsg(null), msg.action ? 7000 : 3500);
    return () => clearTimeout(id);
  }, [msg]);
  const node = msg ? (
    <div className="toast" role="status">
      <span>{msg.text}</span>
      {allowAction && msg.action && (
        <button
          onClick={() => {
            msg.action!.run();
            setMsg(null);
          }}
        >
          {msg.action.label}
        </button>
      )}
    </div>
  ) : null;
  return { show: setMsg, node };
}

export function SepLine({
  parts,
  as: Tag = "p",
  className = "sub",
  style,
}: {
  parts: ReactNode[];
  as?: "p" | "div" | "small";
  className?: string;
  style?: CSSProperties;
}) {
  const shown = parts.filter((p) => p !== null && p !== undefined && p !== false && p !== "");
  if (shown.length === 0) return null;
  return (
    <Tag className={className ? `${className} sepline` : "sepline"} style={style}>
      {shown.map((p, i) => (
        <span key={i}>{p}</span>
      ))}
    </Tag>
  );
}

export function Kpi({ label, value, note, kpi }: { label: ReactNode; value: ReactNode; note?: ReactNode; kpi?: string }) {
  return (
    <div className="kpi" data-kpi={kpi}>
      <span>{label}</span>
      <b>{value}</b>
      {note !== undefined && <small>{note}</small>}
    </div>
  );
}

export function Loading() {
  return (
    <div className="empty" aria-busy="true">
      <div className="spinner" style={{ margin: "0 auto" }} aria-label={t.loading} />
    </div>
  );
}

export const isNotFound = (...errors: unknown[]) => errors.some((e) => e instanceof ApiError && e.status === 404);

export function PageLoading() {
  return (
    <main className="page">
      <Loading />
    </main>
  );
}

export function EventUnavailable() {
  return (
    <main className="page">
      <p className="empty">{t.eventUnavailable}</p>
      <a className="btn" href="/events" onClick={linkClick}>
        {t.eventsTitle}
      </a>
    </main>
  );
}

export function ClosedNotice({ eventId, text, unsaved }: { eventId: string; text: string; unsaved: boolean }) {
  return (
    <div className="notice warn" role="status">
      {text}
      {unsaved && ` ${t.belowNotSaved}`}{" "}
      <a href={`/e/${eventId}`} onClick={linkClick}>
        {t.navGuests}
      </a>
    </div>
  );
}

export function ErrorBox({ onRetry, what }: { onRetry?: () => void; what?: string }) {
  return (
    <div className="notice err" role="alert">
      {t.loadFailed(what ?? t.loadWhat.list)}{" "}
      {onRetry && (
        <button className="link" onClick={onRetry}>
          {t.retry}
        </button>
      )}
    </div>
  );
}

export function PageError({ title, what, onRetry, wide = false }: { title: string; what: string; onRetry: () => void; wide?: boolean }) {
  return (
    <main className={wide ? "page wide" : "page"}>
      <h1 className="title">{title}</h1>
      <ErrorBox what={what} onRetry={onRetry} />
    </main>
  );
}

export function LangSwitch({ className }: { className: string }) {
  return (
    <button
      type="button"
      className={className}
      lang={lang === "ar" ? "en" : "ar"}
      aria-label={t.langSwitchLabel}
      onClick={() => setLang(lang === "ar" ? "en" : "ar")}
    >
      <Icon name="globe" />
      {t.langSwitch}
    </button>
  );
}

export function ThemeSwitch({ className }: { className: string }) {
  const theme = useTheme();
  return (
    <button type="button" className={className} onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
      <Icon name={theme === "dark" ? "sun" : "moon"} />
      {theme === "dark" ? t.themeLight : t.themeDark}
    </button>
  );
}

export function Screenful() {
  return (
    <div className="auth" aria-busy="true">
      <picture className="app-wait">
        <source media="(prefers-reduced-motion: reduce)" srcSet={DEFAULT_LOGO} />
        <img src="/icon-loading.svg" alt={t.loading} />
      </picture>
    </div>
  );
}

export function GuestScreenful() {
  return (
    <div className="auth">
      <div className="spinner" aria-label={t.loading} />
    </div>
  );
}
