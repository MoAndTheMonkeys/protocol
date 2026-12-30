import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "./strings.ts";
import { isActive, menuFor, type MenuContext, type MenuGroup, type MenuLink, type MenuNode } from "./lib/menu.ts";
import { linkClick } from "./lib/router.ts";
import { AppHome } from "./kit.tsx";
import { holdDialogKeys, Icon } from "./ui.tsx";

const holds = (n: MenuNode, path: string): boolean => (n.kind === "link" ? isActive(n, path) : n.items.some((x) => holds(x, path)));

const OPEN_KEY = "protocol:menuOpen";
function readOpen(): Record<string, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function useOpenGroups() {
  const [chosen, setChosen] = useState(readOpen);
  const toggle = (id: string, open: boolean) => {
    const next = { ...chosen, [id]: open };
    setChosen(next);
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(next));
    } catch {}
  };
  return { chosen, toggle };
}

export function SideMenu({
  ctx,
  path,
  open,
  onClose,
  who,
  footer,
}: {
  ctx: MenuContext;
  path: string;
  open: boolean;
  onClose: () => void;
  who: ReactNode;
  footer: ReactNode;
}) {
  const { top, groups } = menuFor(ctx);
  const { chosen, toggle } = useOpenGroups();
  const nav = useRef<HTMLElement>(null);
  const col = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    nav.current?.querySelector<HTMLElement>("a, button")?.focus();
    return holdDialogKeys(col.current!, close);
  }, [open]);

  const isOpen = (g: MenuGroup, depth: number) => chosen[g.id] ?? (depth === 0 || g.id === "guests" || holds(g, path));
  const renderLink = (l: MenuLink) => (
    <a
      key={l.id}
      className="navlink"
      href={l.href}
      onClick={linkClick}
      aria-current={isActive(l, path) ? "page" : undefined}
      data-menu={l.id}
    >
      <Icon name={l.icon} />
      {l.label}
    </a>
  );
  const renderGroup = (g: MenuGroup, depth: number): ReactNode => {
    const shown = isOpen(g, depth);
    const here = !shown && holds(g, path);
    return (
      <div key={g.id} className={`menu-group d${depth}`} data-group={g.id}>
        <button type="button" className={`menu-head${here ? " here" : ""}`} aria-expanded={shown} onClick={() => toggle(g.id, !shown)}>
          {g.icon && <Icon name={g.icon} />}
          <span className="menu-label">
            {g.caption && <small>{g.caption}</small>}
            {g.label}
            {here && <span className="sr-only"> ({t.menuHere})</span>}
          </span>
          <span className="menu-chev">
            <Icon name="chev" size={18} />
          </span>
        </button>
        {shown && <div className="menu-items">{g.items.map((n) => (n.kind === "link" ? renderLink(n) : renderGroup(n, depth + 1)))}</div>}
      </div>
    );
  };

  return (
    <>
      {open && <div className="drawer-back" onClick={onClose} />}
      <div
        ref={col}
        className="menu-col noprint"
        role={open ? "dialog" : undefined}
        aria-modal={open || undefined}
        aria-label={open ? t.menu : undefined}
      >
        <nav ref={nav} className={`sidemenu${open ? " open" : ""}`} aria-label={t.menu}>
          <AppHome />
          <div className="who">{who}</div>
          <div className="menu-top">{top.map(renderLink)}</div>
          {groups.map((g) => renderGroup(g, 0))}
          <div className="menu-foot">{footer}</div>
        </nav>
      </div>
    </>
  );
}
