import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { riyadhDay, ROLES, type EventSummary, type Guest, type Role } from "@protocol/domain";

vi.hoisted(() => {
  const page = globalThis as { window?: unknown; addEventListener?: unknown };
  page.window ??= globalThis;
  page.addEventListener ??= () => undefined;
});
const { Dock } = await import("../src/Dock.tsx");
const { linksOf, menuFor } = await import("../src/lib/menu.ts");
const { QuickFind } = await import("../src/QuickFind.tsx");
const { routeFor } = await import("../src/routes.tsx");
const { loadWords } = await import("../src/strings.ts");
beforeAll(() => loadWords(["seating"]));

const event = (startsOn: string | null) =>
  ({ id: "ev", nameAr: "ملتقى تجريبي", nameEn: null, startsOn, venue: null, status: "active", isSample: false }) as EventSummary;
const TODAY = riyadhDay(Date.now());
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!);
const dock = (role: Role, e: EventSummary | null) => hrefs(renderToStaticMarkup(<Dock role={role} event={e} path="/" hidden={false} />));
const menu = (role: Role) => ({ role, eventId: "ev", eventName: "ملتقى تجريبي", writable: true, setupOpen: true });

describe("no place is offered that its page refuses", () => {
  it.each(ROLES)("%s: every link of the menu and the dock has an open page", (role) => {
    const { top, groups } = menuFor(menu(role));
    const offered = [
      ...linksOf([...top, ...groups]).map((l) => l.href),
      ...dock(role, null),
      ...dock(role, event(TODAY)),
      ...dock(role, event(null)),
    ];
    expect(offered.filter((href) => !routeFor(href, role))).toEqual([]);
  });
  it("a page beyond the role does not open", () => {
    expect(routeFor("/users", "manager")).toBeNull();
    expect(routeFor("/e/ev", "client")).toBeNull();
    expect(routeFor("/e/ev/door", "client")).toBeNull();
    expect(routeFor("/", "door")).toBeNull();
    expect(routeFor("/e/ev/nowhere", "admin")).toBeNull();
  });
});

describe("the dock", () => {
  it("offers the door in the seating's place on the event's day only", () => {
    expect(dock("coordinator", event(TODAY))).toContain("/e/ev/door");
    expect(dock("coordinator", event(TODAY))).not.toContain("/e/ev/seating");
    expect(dock("coordinator", event("2030-01-01"))).toContain("/e/ev/seating");
    expect(dock("coordinator", event("2030-01-01"))).not.toContain("/e/ev/door");
  });
  it("is not drawn for a role with one place, and never holds more than five", () => {
    expect(dock("door", null)).toEqual([]);
    for (const role of ROLES) expect(dock(role, event(TODAY)).length).toBeLessThanOrEqual(5);
  });
});

describe("quick find", () => {
  const find = (role: Role) => {
    const qc = new QueryClient();
    qc.setQueryData(["guests", "ev"], {
      byId: { g: { id: "g", name: "نورة", status: "confirmed", stars: 0 } as Guest },
      serverTime: 1,
      syncedAt: 1,
    });
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <QuickFind menu={menu(role)} events={[event(null)]} onClose={() => undefined} />
      </QueryClientProvider>,
    );
  };
  it("opens on the events and pages the role may open, with no guest named before a search", () => {
    const html = find("client");
    expect(html).toContain("find-event:ev");
    expect(html).toContain("find-page:report");
    expect(html).not.toContain("find-page:guests");
    expect(find("admin")).not.toContain("نورة");
  });
});
