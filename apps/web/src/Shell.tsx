import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  can,
  checklistOpen,
  daysUntil,
  DEFAULT_BRANDING,
  doorLanding,
  EMPTY_SETUP,
  eventOpen,
  isReadOnlyEvent,
  riyadhDay,
  wizardDue,
  type EventSummary,
  type Role,
} from "@protocol/domain";
import { t } from "./strings.ts";
import { heldBack, useStanding } from "./lib/access.ts";
import { useEvents, useEventStatus, type Me } from "./lib/data.ts";
import { fmtEventDay } from "./lib/format.ts";
import { evName, pick } from "./lib/i18n.ts";
import type { MenuContext } from "./lib/menu.ts";
import { linkClick, match, navigate } from "./lib/router.ts";
import { authClient, signOut } from "./lib/session.ts";
import { MENU_COLUMN_MEDIA } from "./lib/wide.ts";
import { loadScreenOf, routeFor } from "./routes.tsx";
import { screen, ScreenWait } from "./screen.tsx";
import { Dock } from "./Dock.tsx";
import { AppHome, ConfirmSheet, useAction, Logo } from "./kit.tsx";
import { HelpButton, HelpChat } from "./pages/HelpButton.tsx";
import { SideMenu } from "./SideMenu.tsx";
import { EventUnavailable, Icon, LangSwitch, PageLoading, Screenful, ThemeSwitch } from "./ui.tsx";

const FirstRunWizard = screen(() => import("./pages/FirstRun.tsx"), "FirstRunWizard", ["setup"]);
const QuickFind = screen(() => import("./QuickFind.tsx"), "QuickFind");

const LAST_EVENT = "protocol:lastEvent";

function useLandings(path: string, role: Role, eventId: string | null, firstRun: boolean, events: EventSummary[] | undefined) {
  useEffect(() => {
    if (firstRun && path !== "/welcome") navigate("/welcome", { replace: true });
  }, [firstRun, path]);
  useEffect(() => {
    if (eventId) localStorage.setItem(LAST_EVENT, eventId);
  }, [eventId]);
  useEffect(() => {
    if (path !== "/" || !events || firstRun || can(role, "dashboard.read")) return;
    const target = doorLanding(events, Date.now(), localStorage.getItem(LAST_EVENT));
    navigate(target ? `/e/${target}/door` : "/events", { replace: true });
  }, [path, events, role, firstRun]);
  useEffect(() => {
    if (!eventId || path !== `/e/${eventId}` || can(role, "guest.read")) return;
    if (can(role, "dashboard.read")) navigate(`/e/${eventId}/dashboard`, { replace: true });
    else if (can(role, "door.read")) navigate(`/e/${eventId}/door`, { replace: true });
  }, [path, eventId, role]);
}

function useScreenAhead(role: Role) {
  useEffect(() => {
    const ahead = (e: Event) => {
      const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href^="/"]') : null;
      if (a) loadScreenOf(a.href, role);
    };
    const kinds = ["pointerover", "touchstart", "focusin"] as const;
    for (const k of kinds) document.addEventListener(k, ahead, { passive: true });
    return () => kinds.forEach((k) => document.removeEventListener(k, ahead));
  }, [role]);
}

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

function useFindKey(open: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const command = (e.metaKey || e.ctrlKey) && !e.altKey && e.code === "KeyK";
      const slash = e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !isTyping(e.target);
      if ((!command && !slash) || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      open();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
}

export function Shell({ me, path }: { me: Me; path: string }) {
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState(false);
  const [finding, setFinding] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const events = useEvents();
  const qc = useQueryClient();
  const role = me.role!;
  const setup = me.settings?.setup ?? EMPTY_SETUP;
  const firstRun = wizardDue(role, setup, me.eventCount ?? 0);
  const eventId = (match("/e/:id", path) ?? match("/e/:id/:page", path))?.id ?? null;
  useLandings(path, role, eventId, firstRun, events.data);
  useScreenAhead(role);
  const [openFind] = useState(() => () => setFinding(true));
  useFindKey(openFind);

  useEffect(() => {
    setOpen(false);
    setFinding(false);
  }, [path]);
  useEffect(() => {
    const wide = window.matchMedia(MENU_COLUMN_MEDIA);
    const shut = () => wide.matches && setOpen(false);
    wide.addEventListener("change", shut);
    return () => wide.removeEventListener("change", shut);
  }, []);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) menuBtn.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const standing = useStanding();
  const held = heldBack(standing, me) !== null;
  const routeEvent = path.startsWith("/e/") ? decodeURIComponent(path.split("/")[2] ?? "") : null;
  const reachable =
    !routeEvent ||
    eventOpen(
      routeEvent,
      standing.refused,
      events.data?.map((e) => e.id),
    );
  const currentEvent = events.data?.find((e) => e.id === eventId) ?? null;
  const statusReadInPage = /^\/e\/[^/]+\/(copy|halls|seating)\/?$/.test(path);
  const eventDetail = useEventStatus(reachable && !held && !firstRun && can(role, "dashboard.read") && !statusReadInPage ? eventId : null);
  const currentStatus = eventDetail.data?.status ?? currentEvent?.status;
  const closed = isReadOnlyEvent(currentStatus);
  const menuEvent = currentEvent ?? (eventId ? null : (events.data?.find((e) => e.id === localStorage.getItem(LAST_EVENT)) ?? null));
  if (path === "/welcome" && can(role, "library.manage")) return <FirstRunWizard me={me} />;
  if (firstRun) return <Screenful />;

  const route = routeFor(path, role);
  let page: ReactNode = null;
  if (!reachable) page = <EventUnavailable />;
  else if (held) page = <PageLoading />;
  else if (route?.waitsForEvents && events.isPending) {
    route.code?.load();
    page = <PageLoading />;
  } else if (route) page = route.page({ id: route.id, me, role, narrowed: Boolean(me.narrowed), closed });
  else if (path !== "/") page = <PageGone />;

  const menu: MenuContext = {
    role,
    eventId: menuEvent?.id ?? null,
    eventName: evName(menuEvent),
    writable: !isReadOnlyEvent(eventId ? currentStatus : menuEvent?.status),
    setupOpen: checklistOpen(setup),
  };
  return (
    <>
      <header className="topbar noprint" inert={open}>
        <a
          className="skiplink"
          href="#content"
          onClick={(e) => {
            e.preventDefault();
            document.getElementById("content")?.focus();
          }}
        >
          {t.skipToContent}
        </a>
        <button ref={menuBtn} className="iconbtn menu-btn" aria-label={t.menu} aria-expanded={open} onClick={() => setOpen(true)}>
          <Icon name="menu" />
        </button>
        <AppHome />
        <Brand me={me} event={currentEvent} />
        <button type="button" className="findbtn" aria-label={t.find} onClick={openFind}>
          <Icon name="search" />
          <span className="findword">{t.findPlaceholder}</span>
          <kbd aria-hidden="true">Ctrl K</kbd>
        </button>
        {eventId && reachable && !held && can(role, "report.read") && (
          <a className="btn small outline" href={`/e/${eventId}/report`} onClick={linkClick}>
            {t.reportShort}
          </a>
        )}
        {can(role, "support.chat") && <HelpButton open={chat} onClick={() => setChat((x) => !x)} />}
      </header>
      <div className="shell">
        <SideMenu
          ctx={menu}
          path={path}
          open={open}
          onClose={() => setOpen(false)}
          who={
            <>
              <b>{me.user!.name}</b>
              {t.role[role]} · {pick(me.branding.nameAr, me.branding.nameEn)}
            </>
          }
          footer={
            <>
              {can(role, "support.chat") && (
                <button
                  className="navlink"
                  onClick={() => {
                    setOpen(false);
                    setChat(true);
                  }}
                >
                  <Icon name="chat" />
                  {t.helpMenu}
                </button>
              )}
              {me.platform && (
                <a className="navlink" href="/console" onClick={linkClick}>
                  <Icon name="building" />
                  {t.consoleNav}
                </a>
              )}
              <ThemeSwitch className="navlink" />
              <LangSwitch className="navlink" />
              <button className="navlink" onClick={() => void signOut(qc)}>
                <Icon name="logout" />
                {t.signOut}
              </button>
              <button
                className="navlink"
                onClick={() => {
                  setOpen(false);
                  setLeaving(true);
                }}
              >
                <Icon name="logout" />
                {t.signOutEverywhere}
              </button>
              <a className="navlink" href={__SOURCE_URL__} target="_blank" rel="noopener noreferrer">
                <Icon name="code" />
                {t.sourceCode}
              </a>
            </>
          }
        />
        <div inert={open} id="content" tabIndex={-1}>
          <ScreenWait.Provider value={<PageLoading />}>{page}</ScreenWait.Provider>
        </div>
      </div>
      <Dock role={role} event={currentEvent} path={path} hidden={open} />
      {finding && (
        <ScreenWait.Provider value={null}>
          <QuickFind menu={menu} events={events.data ?? []} onClose={() => setFinding(false)} />
        </ScreenWait.Provider>
      )}
      {chat && <HelpChat onClose={() => setChat(false)} />}
      {leaving && <SignOutEverywhere onClose={() => setLeaving(false)} />}
    </>
  );
}

function Brand({ me, event }: { me: Me; event: EventSummary | null }) {
  const b = me.branding;
  const orgName = pick(b.nameAr, b.nameEn);
  const unnamed = b.nameAr === DEFAULT_BRANDING.nameAr;
  const house = unnamed && !b.logo;
  const days = event ? daysUntil(event.startsOn, riyadhDay(Date.now())) : null;
  return (
    <a className={`brand${house ? " house" : ""}${house && !event ? " app-only" : ""}`} href="/" onClick={linkClick}>
      {b.logo ? <img src={b.logo} alt={orgName} /> : <Logo />}
      <span className="brand-text">
        <b>{(b.logo || unnamed) && event ? evName(event) : orgName}</b>
        {event?.startsOn && (
          <small>
            <span>{fmtEventDay(event.startsOn)}</span>
            {days !== null && days >= 0 && <em className={days <= 7 ? "soon" : undefined}>{t.homeDays(days)}</em>}
          </small>
        )}
      </span>
    </a>
  );
}

function PageGone() {
  return (
    <main className="page">
      <p className="empty">{t.pageUnavailable}</p>
      <a className="btn" href="/" onClick={linkClick}>
        {t.back}
      </a>
    </main>
  );
}

function SignOutEverywhere({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const act = useAction();
  return (
    <ConfirmSheet
      title={t.signOutEverywhere}
      text={t.signOutEverywhereConfirm}
      confirm={t.signOutEverywhereDo}
      danger
      act={act}
      onClose={onClose}
      onConfirm={async () => {
        const r = await (await authClient()).revokeSessions();
        if (r.error) throw new Error("sessions not revoked");
        qc.clear();
        window.location.assign("/");
      }}
    />
  );
}
