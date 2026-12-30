import { useEffect, useRef, useState, type ReactNode } from "react";
import { DEFAULT_BRANDING, STATUSES, type Status, type Tally } from "@protocol/domain";
import { t } from "./strings.ts";
import { DEFAULT_LOGO } from "./lib/brand.ts";
import { listSep, pick } from "./lib/i18n.ts";
import { linkClick } from "./lib/router.ts";
import { statusChoices, statusLabel } from "./lib/words.ts";
import { Icon, SepLine, Sheet, useToast, type IconName } from "./ui.tsx";

export function PageHead({ title, parts = [], actions }: { title: ReactNode; parts?: ReactNode[]; actions?: ReactNode }) {
  return (
    <div className="pagehead">
      <div className="pagehead-text">
        <h1 className="title">{title}</h1>
        {parts.length > 0 && <SepLine parts={parts} />}
      </div>
      {actions && <div className="pagehead-actions">{actions}</div>}
    </div>
  );
}

export function Notice({ tone, children }: { tone: "ok" | "warn" | "err" | "info"; children: ReactNode }) {
  return (
    <div className={`notice ${tone}`} role={tone === "err" ? "alert" : "status"}>
      {children}
    </div>
  );
}

export function CopyLink({ link, label }: { link: string; label: string }) {
  const toast = useToast();
  const copy = () =>
    navigator.clipboard.writeText(link).then(
      () => toast.show({ text: t.copied }),
      () => toast.show({ text: t.copyFailed }),
    );
  return (
    <div className="addrow">
      <input className="input" dir="ltr" aria-label={label} readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="btn small" onClick={() => void copy()}>
        <Icon name="copy" size={16} />
        {t.copy}
      </button>
      {toast.node}
    </div>
  );
}

export type Act = {
  busy: boolean;
  error: string | null;
  clear: () => void;
  run: (work: () => Promise<unknown>) => Promise<boolean>;
};

export function useAction(says: (e: unknown) => string = () => t.errorGeneric): Act {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (e) {
      setError(says(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, clear: () => setError(null), run };
}

export function ConfirmSheet({
  title,
  text,
  confirm,
  keep = t.cancel,
  danger = false,
  act,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  text?: ReactNode;
  confirm: ReactNode;
  keep?: string;
  danger?: boolean;
  act: Act;
  onConfirm: () => Promise<unknown>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const close = () => !act.busy && onClose();
  return (
    <Sheet title={title} onClose={close}>
      {text && <p className="sub">{text}</p>}
      {children}
      {act.error && <Notice tone="err">{act.error}</Notice>}
      <div className="row-actions">
        <button
          type="button"
          className={`btn ${danger ? "danger" : "primary"}`}
          disabled={act.busy}
          onClick={() => void act.run(onConfirm)}
        >
          {act.busy ? <span className="spinner" /> : confirm}
        </button>
        <button type="button" className="btn" autoFocus={!children} disabled={act.busy} onClick={close}>
          {keep}
        </button>
      </div>
    </Sheet>
  );
}

export type MoreItem = { label: string; icon: IconName; run: () => void; danger?: boolean; disabled?: boolean };

export function MoreMenu({ items, label }: { items: MoreItem[]; label?: string }) {
  const name = label ?? t.moreActions;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const button = box.current!.querySelector("button")!;
    box.current!.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Tab") {
        setOpen(false);
        button.focus();
        return;
      }
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const all = [...box.current!.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
      all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  if (items.length === 0) return null;
  return (
    <div ref={box} className="more">
      <button type="button" className="iconbtn" aria-label={name} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="more" />
      </button>
      {open && (
        <div className="more-items" role="menu" aria-label={name}>
          {items.map((x) => (
            <button
              key={x.label}
              type="button"
              role="menuitem"
              className={x.danger ? "danger" : undefined}
              disabled={x.disabled}
              onClick={() => {
                setOpen(false);
                x.run();
              }}
            >
              <Icon name={x.icon} size={18} />
              {x.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const PULSE_ORDER: readonly Status[] = ["confirmed", "tentative", "no_answer", "not_called", "declined"];

export function Pulse({
  byStatus,
  label,
  big = false,
  chosen,
  onChoose,
}: {
  byStatus: Record<Status, Tally>;
  label: string;
  big?: boolean;
  chosen?: Status | "all";
  onChoose?: (s: Status | "all") => void;
}) {
  const total = STATUSES.reduce((n, s) => n + byStatus[s].guests, 0);
  const offered = new Set(statusChoices());
  const shown = PULSE_ORDER.filter((s) => byStatus[s].guests > 0 || s === chosen || ((big || onChoose) && offered.has(s)));
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  const words = shown.map((s) => `${statusLabel(s)} ${byStatus[s].guests}`).join(listSep);
  const legend = (s: Status) => (
    <>
      <i className={`st-${s}`} />
      {statusLabel(s)} <b>{byStatus[s].guests}</b>
    </>
  );
  return (
    <div className={`stbar${big ? " big" : ""}`}>
      <div className="stbar-track" role="img" aria-label={`${label}: ${words}`}>
        {shown
          .filter((s) => byStatus[s].guests > 0)
          .map((s) => (
            <i
              key={s}
              className={`stseg st-${s}${chosen && chosen !== "all" && chosen !== s ? " dim" : ""}`}
              style={{ flexGrow: byStatus[s].guests }}
              title={`${statusLabel(s)}: ${byStatus[s].guests} (${pct(byStatus[s].guests)}%)`}
            />
          ))}
      </div>
      {onChoose ? (
        <div className="stbar-legend pick" role="group" aria-label={label}>
          {shown.map((s) => (
            <button key={s} type="button" aria-pressed={chosen === s} onClick={() => onChoose(chosen === s ? "all" : s)}>
              {legend(s)}
            </button>
          ))}
        </div>
      ) : (
        <ul className="stbar-legend" aria-hidden="true">
          {shown.map((s) => (
            <li key={s}>{legend(s)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Logo() {
  return (
    <picture className="app-logo">
      <source media="(prefers-reduced-motion: reduce)" srcSet={DEFAULT_LOGO} />
      <img className="mark" src="/icon-animated.svg" alt="" />
    </picture>
  );
}

export function AppHome() {
  return (
    <a className="app-home" href="/" onClick={linkClick}>
      <Logo />
      <b>{pick(DEFAULT_BRANDING.nameAr, DEFAULT_BRANDING.nameEn)}</b>
    </a>
  );
}
