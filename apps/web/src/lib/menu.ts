import { can, type Role } from "@protocol/domain";
import { t } from "../strings.ts";
import type { IconName } from "../ui.tsx";

export type MenuLink = { kind: "link"; id: string; href: string; label: string; icon: IconName; exact?: boolean; also?: string[] };
export type MenuGroup = { kind: "group"; id: string; label: string; caption?: string; icon?: IconName; items: MenuNode[] };
export type MenuNode = MenuLink | MenuGroup;

export type MenuContext = {
  role: Role;
  eventId: string | null;
  eventName: string;
  writable: boolean;
  setupOpen: boolean;
};

const link = (show: boolean, id: string, href: string, label: string, icon: IconName, exact = false): MenuLink | null =>
  show ? { kind: "link", id, href, label, icon, exact } : null;
const group = (id: string, label: string, icon: IconName | undefined, items: (MenuNode | null)[], caption?: string): MenuGroup => ({
  kind: "group",
  id,
  label,
  icon,
  caption,
  items: items.filter((x): x is MenuNode => x !== null),
});

export const settingsLink = (): MenuLink => ({
  kind: "link",
  id: "settings",
  href: "/settings",
  label: t.navSettings,
  icon: "sliders",
  also: ["/setup", "/users"],
});

export function menuFor(c: MenuContext): { top: MenuLink[]; groups: MenuGroup[] } {
  const r = c.role;
  const e = `/e/${c.eventId}`;
  const top = [
    link(can(r, "dashboard.read"), "home", "/", t.navHome, "home", true),
    link(true, "events", "/events", t.navEvents, "calendar"),
  ];
  const event = c.eventId
    ? group(
        "event",
        c.eventName,
        undefined,
        [
          group("guests", t.menuGuests, "users", [
            link(can(r, "guest.read"), "guests", e, t.navGuests, "list", true),
            link(c.writable && can(r, "guest.add"), "add", `${e}/add`, t.navAdd, "plus"),
            link(c.writable && can(r, "guest.import"), "import", `${e}/import`, t.navImport, "upload"),
            link(c.writable && can(r, "guest.import") && can(r, "people.read"), "copy", `${e}/copy`, t.navCopyList, "copy"),
          ]),
          group("invites", t.menuInvites, "send", [
            link(can(r, "message.read"), "invitations", `${e}/invitations`, t.menuSending, "send"),
            link(can(r, "card.read"), "card", `${e}/card`, t.navCard, "palette"),
          ]),
          group("eventDay", t.menuEventDay, "flag", [
            link(can(r, "seating.read") || can(r, "seating.totals"), "seating", `${e}/seating`, t.navSeating, "seat"),
            link(can(r, "venue.manage"), "halls", `${e}/halls`, t.hallsTitle, "building"),
            link(can(r, "door.read"), "door", `${e}/door`, t.navDoor, "check"),
          ]),
          group("reports", t.menuReports, "report", [
            link(can(r, "report.read"), "report", `${e}/report`, t.navReport, "report"),
            link(can(r, "dashboard.read"), "dashboard", `${e}/dashboard`, t.navDashboard, "chart"),
          ]),
          link(c.writable && can(r, "assistant.use"), "assistant", `${e}/assistant`, t.navAssistant, "spark"),
        ],
        t.currentEvent,
      )
    : null;
  const org = group("org", t.menuOrg, undefined, [
    link(can(r, "library.manage") && c.setupOpen, "start", "/start", t.navStart, "flag"),
    link(can(r, "people.read"), "people", "/people", t.navPeople, "book"),
    can(r, "library.read") ? settingsLink() : null,
  ]);
  const flatten = (n: MenuNode): MenuNode | null => {
    if (n.kind === "link") return n;
    const items = n.items.map(flatten).filter((x): x is MenuNode => x !== null);
    return items.length ? { ...n, items } : null;
  };
  const sub = (g: MenuGroup): MenuGroup => ({
    ...g,
    items: g.items.map((n) => (n.kind === "group" && n.items.length === 1 ? n.items[0]! : n)),
  });
  return {
    top: top.filter((x): x is MenuLink => x !== null),
    groups: [event, org]
      .map((g) => (g ? flatten(g) : null))
      .filter((g): g is MenuGroup => g !== null)
      .map(sub),
  };
}

export type SettingsPlace = MenuLink & { id: keyof typeof t.settingsPlace; group: "organisation" | "library" | "event"; changes: string };

export function settingsPlaces(r: Role): SettingsPlace[] {
  const admin = can(r, "library.manage");
  const place = (show: boolean, group: SettingsPlace["group"], id: SettingsPlace["id"], icon: IconName, href = `/settings/${id}`) =>
    show ? [{ kind: "link" as const, id, href, icon, group, exact: true, ...t.settingsPlace[id] }] : [];
  return [
    ...place(can(r, "branding.edit"), "organisation", "setup", "palette", "/setup"),
    ...place(can(r, "member.manage"), "organisation", "users", "users", "/users"),
    ...place(can(r, "channel.manage"), "organisation", "channels", "plug"),
    ...place(admin, "organisation", "statuses", "chat"),
    ...place(can(r, "library.read"), "library", "categories", "flag"),
    ...place(can(r, "library.read"), "library", "details", "list"),
    ...place(can(r, "library.read"), "library", "kinds", "calendar"),
    ...place(can(r, "event.edit"), "event", "information", "pin"),
    ...place(can(r, "event.configure"), "event", "sessions", "clock"),
    ...place(can(r, "event.configure"), "event", "uses", "check"),
  ];
}

export const isActive = (l: Pick<MenuLink, "href" | "exact" | "also">, path: string) =>
  path === l.href || (!l.exact && path.startsWith(`${l.href}/`)) || Boolean(l.also?.includes(path));

export const linksOf = (nodes: readonly MenuNode[]): MenuLink[] => nodes.flatMap((n) => (n.kind === "link" ? n : linksOf(n.items)));
