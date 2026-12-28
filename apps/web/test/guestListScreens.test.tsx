import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { STATUSES, type EventDetail, type EventStats, type Guest, type Role, type Status, type Tally } from "@protocol/domain";

const stub = vi.hoisted(() => {
  (globalThis as { window?: unknown }).window ??= globalThis;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => (k === "protocol:lang" ? "ar" : null),
    setItem: () => undefined,
  };
  return {
    startStateOverridesForFirstUseStateWithValue: [] as [unknown, unknown][],
    event: undefined as unknown,
    guests: [] as unknown[],
    overview: undefined as unknown,
  };
});
vi.mock("react", async (original) => {
  const React = await original<typeof import("react")>();
  const useState = ((init: unknown) => {
    const i = stub.startStateOverridesForFirstUseStateWithValue.findIndex(([from]) => Object.is(from, init));
    if (i < 0) return React.useState(init);
    const [, to] = stub.startStateOverridesForFirstUseStateWithValue.splice(i, 1)[0]!;
    return React.useState(to);
  }) as typeof React.useState;
  return { ...React, default: { ...React, useState }, useState };
});
vi.mock("../src/lib/data.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/data.ts")>()),
  useEvent: () => ({ isLoading: false, isError: false, error: null, data: stub.event, refetch: async () => undefined }),
  useGuests: () => ({
    query: {
      isLoading: false,
      isPending: false,
      isError: false,
      isFetching: false,
      error: null,
      data: { byId: {}, serverTime: 1, syncedAt: 1 },
    },
    guests: stub.guests,
    saves: {},
    setSave: () => undefined,
    update: async () => undefined,
    refresh: async () => undefined,
  }),
  useMe: () => ({ data: undefined }),
}));
vi.mock("../src/lib/invites.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/invites.ts")>()),
  useMessages: () => ({
    query: { refetch: async () => undefined },
    latest: new Map(),
    stopped: new Set(),
    byGuest: new Map(),
    repliesByGuest: new Map(),
    invited: { whatsapp: new Set(), email: new Set() },
  }),
}));
vi.mock("../src/lib/access.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/access.ts")>()),
  useAccessRead: () => ({ isLoading: false, error: null, data: stub.overview, refetch: async () => undefined }),
}));
const { t } = await import("../src/strings.ts");
const { NO_FILTERS } = await import("../src/lib/guestFilters.ts");
const { GuestList } = await import("../src/pages/GuestList.tsx");
const { Home } = await import("../src/pages/Home.tsx");

afterEach(() => {
  stub.startStateOverridesForFirstUseStateWithValue.length = 0;
});
const draw = (node: React.ReactElement) =>
  renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const event: EventDetail = {
  id: "e1",
  nameAr: "حفل تجريبي",
  nameEn: null,
  startsOn: "2099-01-10",
  venue: null,
  status: "active",
  guestCount: 0,
  confirmedCount: 0,
  isSample: false,
  version: 1,
  kindId: null,
  sessions: [],
  types: [],
  details: [],
};
const guest = (o: Partial<Guest> & { id: string; name: string }): Guest => ({
  eventId: "e1",
  honorific: null,
  position: null,
  entity: null,
  phone: null,
  email: null,
  typeId: null,
  status: "not_called",
  sessionId: null,
  seats: 1,
  stars: 0,
  notes: null,
  answerVia: null,
  details: {},
  version: 1,
  deleted: false,
  updatedAt: 1,
  updatedByName: null,
  needsCall: false,
  ...o,
});
const guestList = (role: Role = "admin") => {
  stub.event = event;
  return draw(<GuestList eventId="e1" role={role} />);
};

describe("search always covers the whole event", () => {
  it("from the opening view, a name typed into search finds a guest far past the first page of 150 rows", () => {
    const LATE = "وضاح التجريبي الأخير";
    stub.guests = [
      ...Array.from({ length: 199 }, (_, n) => guest({ id: `g${n}`, name: `ضيف القائمة ${n + 1}`, stars: 5 })),
      guest({ id: "late", name: LATE, stars: 0 }),
    ];
    expect(text(guestList())).not.toContain(LATE);
    stub.startStateOverridesForFirstUseStateWithValue.push([NO_FILTERS, { ...NO_FILTERS, q: LATE }]);
    const found = text(guestList());
    expect(found).toContain(LATE);
    expect(found).toContain(t.names(1));
  });
});

describe("a zero count is said in words", () => {
  it("with the above-allotment filter on and no guest left above it, the chip stays to clear the filter, with no 0", () => {
    stub.guests = [guest({ id: "g1", name: "ضيف تجريبي", status: "confirmed", seats: 3, allotment: 3 })];
    stub.startStateOverridesForFirstUseStateWithValue.push([NO_FILTERS, { ...NO_FILTERS, above: true }]);
    const html = guestList();
    const chip = /<button[^>]*class="chip"[^>]*aria-pressed="true"[^>]*>(.*?)<\/button>/.exec(html)?.[1] ?? "";
    expect(text(chip)).toContain(t.aboveAllotmentFilter);
    expect(text(chip)).not.toMatch(/[0-9٠-٩]/);
  });
});

const tallies = (o: Partial<Record<Status, number>>): Record<Status, Tally> =>
  Object.fromEntries(STATUSES.map((s) => [s, { guests: o[s] ?? 0, seats: o[s] ?? 0 }])) as Record<Status, Tally>;
const stats = (o: Partial<EventStats> & { id: string; byStatus: Record<Status, Tally> }): EventStats => ({
  nameAr: `فعالية ${o.id}`,
  nameEn: null,
  startsOn: "2099-01-10",
  venue: null,
  status: "active",
  guestCount: STATUSES.reduce((n, s) => n + o.byStatus[s].guests, 0),
  confirmedCount: o.byStatus.confirmed.guests,
  isSample: false,
  invites: null,
  ...o,
});
const me = { user: { name: "مسؤول تجريبي" }, branding: { nameAr: "جهة تجريبية", nameEn: null }, narrowed: false };
const home = (events: EventStats[], role: Role = "client") => {
  stub.overview = events;
  return draw(<Home me={me as never} role={role} />);
};

describe("the sample notice shows whenever the totals are the sample's", () => {
  it("an empty sample ahead and one past real event: the totals are the sample's, and the notice says so", () => {
    const html = home([
      stats({ id: "sample", isSample: true, byStatus: tallies({}) }),
      stats({ id: "past", startsOn: "2000-01-10", status: "closed", byStatus: tallies({ confirmed: 4 }) }),
    ]);
    expect(text(html)).toContain(t.homeFromSample);
  });
});

describe("the home dashboard draws each event's bar", () => {
  it("an event's bar has its own segments, not the guest list's padded seg filter class that drew it empty, its legend lists only the statuses it has, and its line starts with no separator", () => {
    const html = home([stats({ id: "nodate", startsOn: null, venue: "قاعة تجريبية", byStatus: tallies({ confirmed: 3 }) })]);
    const card = /<article[^>]*data-event="nodate"[^>]*>(.*?)<\/article>/.exec(html)?.[1] ?? "";
    expect(card).toContain('class="stseg st-confirmed"');
    expect(card).not.toMatch(/class="seg[ "]/);
    const legend = /<ul class="stbar-legend"[^>]*>(.*?)<\/ul>/.exec(card)?.[1] ?? "";
    expect(legend.match(/<li>/g)).toHaveLength(1);
    expect(card).toMatch(/<div class="sub sepline"><span>/);
  });
});

describe("the home's next event and next steps", () => {
  const calm = stats({ id: "calm", byStatus: tallies({ confirmed: 4 }) });
  const busy = stats({ id: "busy", byStatus: tallies({ confirmed: 4, not_called: 3 }) });

  it("a coordinator's guest left to call is a link to that event's list", () => {
    const html = home([busy], "coordinator");
    expect(html).toMatch(/<a data-step="to_call" href="\/e\/busy">/);
    expect(text(html)).toContain(t.homeStep.to_call(3));
    expect(text(html)).not.toContain(t.homeCalm);
  });

  it("with nothing due, home says so; a client, who can act on nothing, reads no such section", () => {
    expect(text(home([calm], "coordinator"))).toContain(t.homeCalm);
    expect(text(home([busy], "client"))).not.toContain(t.homeNeeds);
  });
});
