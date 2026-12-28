import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { DEFAULT_BRANDING, DELETED_EVENT_RETENTION_DAYS, ROLES, type Access, type EventDetail, type EventSummary } from "@protocol/domain";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Library, Me } from "../src/lib/data.ts";

const serverAndNodeWindow = vi.hoisted(() => {
  (globalThis as { window?: unknown }).window ??= globalThis;
  return { status: "active" };
});
vi.mock("../src/lib/api.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/api.ts")>()),
  api: (path: string) =>
    path === "/api/events/ev_settings"
      ? Promise.resolve({ event: { ...EVENT, status: serverAndNodeWindow.status } })
      : new Promise(() => undefined),
}));
const { t } = await import("../src/strings.ts");
const { ar } = await import("./words.ts");
const { en } = await import("./words.ts");
const { StepTeam } = await import("../src/pages/SetupSteps.tsx");
const { SideMenu } = await import("../src/SideMenu.tsx");
const { Icon } = await import("../src/ui.tsx");

const EVENT = { id: "ev_settings", nameAr: "ملتقى تجريبي", nameEn: null, startsOn: null, venue: null, status: "active" } as EventDetail;
const ACCESS: Access = { orgId: "org_settings_test", role: "admin", reach: "reach_all" };
const me: Me = { user: null, org: null, role: "admin", grants: [], branding: DEFAULT_BRANDING, generation: 0 };
const lib: Library = { kinds: [], details: [], categories: [], usage: { events: 0, categories: {}, details: {} } };

const render = (screen: React.ReactNode) =>
  renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{screen}</QueryClientProvider>);

describe("the first run's team step offers every role and says what each sees", () => {
  it("offers every role, an admin and door staff included", () => {
    const html = render(<StepTeam me={me} lib={lib} saver={{ current: null }} fail={() => undefined} />);
    const offered = [...html.matchAll(/<option[^>]*>(.*?)<\/option>/g)].map((m) => m[1]);
    expect(offered).toEqual(ROLES.map((r) => t.role[r]));
  });

  it("the help line says the client sees no phone numbers, in both languages", () => {
    expect(ar.teamHint).toContain("أرقام الهواتف");
    expect(en.teamHint).toContain("phone numbers");
  });
});

describe("a done mark shows only when the setup is done", () => {
  it("the menu's Get started link carries no check mark while the setup is open", () => {
    const html = renderToStaticMarkup(
      <SideMenu
        ctx={{ role: "admin", eventId: null, eventName: "", writable: true, setupOpen: true }}
        path="/"
        open={false}
        onClose={() => undefined}
        who={null}
        footer={null}
      />,
    );
    const start = /<a[^>]*data-menu="start"[^>]*>.*?<\/a>/.exec(html)?.[0];
    expect(start).toContain(t.navStart);
    expect(start).not.toContain(renderToStaticMarkup(<Icon name="check" />));
  });
});

describe("both languages make the same promise when an event is deleted", () => {
  it("the delete dialogue names the restore period in Arabic and in English", () => {
    for (const body of [ar.eventDeleteBody, en.eventDeleteBody]) expect(body).toContain(String(DELETED_EVENT_RETENTION_DAYS));
  });
});

async function browserTabWithItsOwnEventReadsAndCache() {
  vi.resetModules();
  const reads = await import("../src/lib/eventReads.ts");
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["me"], { ...me, access: ACCESS });
  return { reads, qc };
}

describe("a tab open on an event learns that a teammate closed it", () => {
  it("a write refused in one tab turns the event closed in another tab, with no reload", async () => {
    serverAndNodeWindow.status = "active";
    const writer = await browserTabWithItsOwnEventReadsAndCache();
    const open = await browserTabWithItsOwnEventReadsAndCache();
    open.qc.setQueryData(["events", ACCESS], [{ ...EVENT, guestCount: 0, confirmedCount: 0, isSample: false } satisfies EventSummary]);
    open.qc.setQueryData(["event", EVENT.id], EVENT);
    open.reads.hearEventStatus(open.qc);
    const stopTheOpenEditorWatchingTheEvent = new QueryObserver(open.qc, open.reads.eventRead(EVENT.id)).subscribe(() => undefined);
    try {
      serverAndNodeWindow.status = "closed";
      writer.reads.eventWriteRefused(writer.qc, EVENT.id);
      for (let i = 0; i < 100 && open.qc.getQueryData<EventDetail>(["event", EVENT.id])?.status !== "closed"; i++)
        await new Promise((r) => setTimeout(r, 10));
      expect(open.qc.getQueryData<EventDetail>(["event", EVENT.id])?.status).toBe("closed");
      expect(open.qc.getQueryData<EventSummary[]>(["events", ACCESS])?.[0]?.status).toBe("closed");
    } finally {
      stopTheOpenEditorWatchingTheEvent();
      writer.qc.clear();
      open.qc.clear();
    }
  });
});
