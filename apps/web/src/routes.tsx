import type { ReactNode } from "react";
import { can, type Action, type Role } from "@protocol/domain";
import type { Me } from "./lib/data.ts";
import { match } from "./lib/router.ts";
import { screen } from "./screen.tsx";
import { Events } from "./pages/Events.tsx";
import { Home } from "./pages/Home.tsx";
import { SettingsFrame, SettingsHome } from "./pages/settings/Frame.tsx";

const GuestList = screen(() => import("./pages/GuestList.tsx"), "GuestList");
const CreateEvent = screen(() => import("./pages/CreateEvent.tsx"), "CreateEvent", ["setup"]);
const AddGuest = screen(() => import("./pages/AddGuest.tsx"), "AddGuest");
const Import = screen(() => import("./pages/Import.tsx"), "Import", ["import", "setup", "smart"]);
const Report = screen(() => import("./pages/Report.tsx"), "Report");
const Dashboard = screen(() => import("./pages/Dashboard.tsx"), "Dashboard", ["dashboard", "seating", "sender"]);
const Setup = screen(() => import("./pages/Setup.tsx"), "Setup", ["setup", "smart"]);
const Users = screen(() => import("./pages/Users.tsx"), "Users", ["people", "users"]);
const Assistant = screen(() => import("./pages/Assistant.tsx"), "Assistant", ["assistant"]);
const Checklist = screen(() => import("./pages/FirstRun.tsx"), "Checklist", ["setup"]);
const Settings = screen(() => import("./pages/Settings.tsx"), "Settings", ["setup"]);
const Invitations = screen(() => import("./pages/Invitations.tsx"), "Invitations", ["auto", "invitations", "sender"]);
const SenderAnswers = screen(() => import("./pages/SenderAnswers.tsx"), "SenderAnswers", ["sender", "smart"]);
const Channels = screen(() => import("./pages/Channels.tsx"), "Channels", ["channels", "platform"]);
const People = screen(() => import("./pages/People.tsx"), "People", ["people", "seating", "setup"]);
const PersonPage = screen(() => import("./pages/PersonPage.tsx"), "PersonPage", ["people", "seating", "setup"]);
const Seating = screen(() => import("./pages/seating/Seating.tsx"), "Seating", ["seating"]);
const Halls = screen(() => import("./pages/halls/Halls.tsx"), "Halls", ["seating"]);
const DoorPhone = screen(() => import("./pages/door/DoorPhone.tsx"), "DoorPhone", ["seating"]);
const DoorPrint = screen(() => import("./pages/door/DoorPrint.tsx"), "DoorPrint", ["seating"]);
const CardDesigner = screen(() => import("./pages/cards/CardDesigner.tsx"), "CardDesigner", ["seating"]);
const CardSend = screen(() => import("./pages/cards/CardSend.tsx"), "CardSend", ["seating"]);

type Visit = { id: string; me: Me; role: Role; narrowed: boolean; closed: boolean };
type Route = {
  path: string;
  opens: (role: Role) => boolean;
  page: (v: Visit) => ReactNode;
  code?: { load: () => void };
  waitsForEvents?: boolean;
};

const needs =
  (...actions: Action[]) =>
  (role: Role) =>
    actions.every((a) => can(role, a));

const inSettings = (v: Visit, page: ReactNode) => (
  <SettingsFrame me={v.me} role={v.role}>
    {page}
  </SettingsFrame>
);

const ROUTES: readonly Route[] = [
  { path: "/", opens: needs("dashboard.read"), page: (v) => <Home me={v.me} role={v.role} /> },
  { path: "/events", opens: needs(), page: (v) => <Events role={v.role} narrowed={v.narrowed} /> },
  { path: "/events/new", opens: needs("event.create"), code: CreateEvent, page: () => <CreateEvent /> },
  { path: "/setup", opens: needs("branding.edit"), code: Setup, page: (v) => inSettings(v, <Setup me={v.me} />) },
  { path: "/users", opens: needs("member.manage"), code: Users, page: (v) => inSettings(v, <Users me={v.me} />) },
  { path: "/settings", opens: needs("library.read"), page: (v) => <SettingsHome me={v.me} role={v.role} /> },
  { path: "/start", opens: needs("library.manage"), code: Checklist, page: (v) => <Checklist me={v.me} /> },
  { path: "/settings/channels", opens: needs("channel.manage"), code: Channels, page: (v) => inSettings(v, <Channels me={v.me} />) },
  {
    path: "/settings/:id",
    opens: needs("library.read"),
    code: Settings,
    page: (v) => inSettings(v, <Settings role={v.role} me={v.me} section={v.id} />),
  },
  { path: "/people", opens: needs("people.read"), code: People, page: (v) => <People role={v.role} narrowed={v.narrowed} /> },
  {
    path: "/people/:id",
    opens: needs("people.read"),
    code: PersonPage,
    page: (v) => <PersonPage id={v.id} role={v.role} narrowed={v.narrowed} />,
  },
  { path: "/e/:id", opens: needs("guest.read"), code: GuestList, page: (v) => <GuestList eventId={v.id} role={v.role} /> },
  {
    path: "/e/:id/copy",
    opens: needs("people.read", "guest.import"),
    code: People,
    waitsForEvents: true,
    page: (v) => <People role={v.role} narrowed={v.narrowed} copyTo={v.id} />,
  },
  {
    path: "/e/:id/add",
    opens: needs("guest.add"),
    code: AddGuest,
    waitsForEvents: true,
    page: (v) => <AddGuest eventId={v.id} role={v.role} closed={v.closed} />,
  },
  {
    path: "/e/:id/import",
    opens: needs("guest.import"),
    code: Import,
    waitsForEvents: true,
    page: (v) => <Import key={v.id} eventId={v.id} closed={v.closed} />,
  },
  {
    path: "/e/:id/assistant",
    opens: needs("assistant.use"),
    code: Assistant,
    waitsForEvents: true,
    page: (v) => <Assistant eventId={v.id} me={v.me} closed={v.closed} />,
  },
  { path: "/e/:id/invitations", opens: needs("message.read"), code: Invitations, page: (v) => <Invitations eventId={v.id} me={v.me} /> },
  {
    path: "/e/:id/answers",
    opens: needs("guest.import"),
    code: SenderAnswers,
    page: (v) => <SenderAnswers key={v.id} eventId={v.id} me={v.me} />,
  },
  { path: "/e/:id/report", opens: needs("report.read"), code: Report, page: (v) => <Report eventId={v.id} me={v.me} /> },
  { path: "/e/:id/dashboard", opens: needs("dashboard.read"), code: Dashboard, page: (v) => <Dashboard eventId={v.id} me={v.me} /> },
  {
    path: "/e/:id/seating",
    opens: (role) => can(role, "seating.read") || can(role, "seating.totals"),
    code: Seating,
    page: (v) => <Seating key={v.id} eventId={v.id} me={v.me} />,
  },
  { path: "/e/:id/halls", opens: needs("venue.manage"), code: Halls, page: (v) => <Halls key={v.id} eventId={v.id} /> },
  { path: "/e/:id/door", opens: needs("door.read"), code: DoorPhone, page: (v) => <DoorPhone key={v.id} eventId={v.id} me={v.me} /> },
  { path: "/e/:id/door/print", opens: needs("door.read"), code: DoorPrint, page: (v) => <DoorPrint key={v.id} eventId={v.id} me={v.me} /> },
  { path: "/e/:id/card", opens: needs("card.read"), code: CardDesigner, page: (v) => <CardDesigner eventId={v.id} me={v.me} /> },
  { path: "/e/:id/cards", opens: needs("invite.send"), code: CardSend, page: (v) => <CardSend eventId={v.id} me={v.me} /> },
];

export type OpenRoute = Route & { id: string };

export function routeFor(path: string, role: Role): OpenRoute | null {
  for (const route of ROUTES) {
    const found = match(route.path, path);
    if (found && route.opens(role)) return { ...route, id: found.id ?? "" };
  }
  return null;
}

export const loadScreenOf = (href: string, role: Role) => routeFor(new URL(href, window.location.origin).pathname, role)?.code?.load();

const MENU_SCREENS = ["/e/any", "/e/any/import", "/e/any/report"];
export const loadMenuScreens = (role: Role) => MENU_SCREENS.forEach((path) => loadScreenOf(path, role));
