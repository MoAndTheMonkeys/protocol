import { useEffect, useState } from "react";
import { can, riyadhDay, type EventSummary, type Role } from "@protocol/domain";
import { t } from "./strings.ts";
import { isActive, settingsLink } from "./lib/menu.ts";
import { linkClick } from "./lib/router.ts";
import { Icon, type IconName } from "./ui.tsx";

type DockLink = { href: string; label: string; icon: IconName; exact?: boolean; also?: string[] };

function dockLinks(role: Role, event: EventSummary | null): DockLink[] {
  const offer = (show: boolean, link: DockLink) => (show ? [link] : []);
  if (!event)
    return [
      ...offer(can(role, "dashboard.read"), { href: "/", label: t.navHome, icon: "home", exact: true }),
      { href: "/events", label: t.navEvents, icon: "calendar" },
      ...offer(can(role, "people.read"), { href: "/people", label: t.dockPeople, icon: "book" }),
      ...offer(can(role, "library.read"), settingsLink()),
    ];
  const e = `/e/${event.id}`;
  const doorTurn = can(role, "door.read") && (event.startsOn === riyadhDay(Date.now()) || !can(role, "seating.read"));
  return [
    ...offer(can(role, "dashboard.read"), { href: `${e}/dashboard`, label: t.dockOverview, icon: "chart" }),
    ...offer(can(role, "guest.read"), { href: e, label: t.menuGuests, icon: "users", exact: true }),
    ...offer(can(role, "message.read"), { href: `${e}/invitations`, label: t.navInvitations, icon: "send" }),
    ...(doorTurn
      ? [{ href: `${e}/door`, label: t.navDoor, icon: "check" as const }]
      : offer(can(role, "seating.read") || can(role, "seating.totals"), { href: `${e}/seating`, label: t.dockSeating, icon: "seat" })),
    ...offer(can(role, "report.read"), { href: `${e}/report`, label: t.dockReport, icon: "report" }),
  ];
}

const TYPED_IN = 'input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"]), textarea';
const LOOK_EVERY_MS = 150;
const typing = () => document.activeElement?.matches(TYPED_IN) ?? false;

function useTyping() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const look = () => typing() && setOn(true);
    look();
    document.addEventListener("focusin", look);
    return () => document.removeEventListener("focusin", look);
  }, []);
  useEffect(() => {
    if (!on) return;
    let wasTyping = true;
    const looking = setInterval(() => {
      const now = typing();
      if (!now && !wasTyping) setOn(false);
      wasTyping = now;
    }, LOOK_EVERY_MS);
    return () => clearInterval(looking);
  }, [on]);
  return on;
}

export function Dock({ role, event, path, hidden }: { role: Role; event: EventSummary | null; path: string; hidden: boolean }) {
  const away = useTyping();
  const links = dockLinks(role, event);
  if (links.length < 2) return null;
  return (
    <nav className={`dock noprint${away ? " away" : ""}`} aria-label={t.dock} inert={hidden}>
      {links.map((l) => (
        <a key={l.href} href={l.href} onClick={linkClick} aria-current={isActive(l, path) ? "page" : undefined}>
          <Icon name={l.icon} size={22} />
          <span>{l.label}</span>
        </a>
      ))}
    </nav>
  );
}
