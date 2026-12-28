import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "../src/lib/api.ts";
import { wordsLoaded } from "./words.ts";

const reads = vi.hoisted(function pageModulesReadWindowAsTheyLoad() {
  (globalThis as { window?: unknown }).window ??= globalThis;
  return { ev: {} as Record<string, unknown>, sync: {} as Record<string, unknown> };
});
vi.mock("../src/lib/data.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/data.ts")>()),
  useEvent: () => reads.ev,
  useGuests: () => reads.sync,
  useActivity: () => ({ isLoading: false, data: [] }),
}));
vi.mock("../src/lib/seating.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/seating.ts")>()),
  useArrivalSummary: () => ({ data: undefined }),
}));

const event = {
  id: "ev_sample",
  nameAr: "حفل تجريبي",
  nameEn: "Sample gala",
  startsOn: "2026-12-20",
  venue: "قاعة تجريبية",
  status: "active",
  sessions: [{ id: "s1", name: "الحفل الرئيسي" }],
  types: [{ id: "t1", name: "كبار الشخصيات", nameEn: null, color: "#B07A1E" }],
  details: [],
};
const guest = (n: number, status: string) => ({
  id: `g${n}`,
  eventId: event.id,
  honorific: "",
  name: `ضيف تجريبي ${n}`,
  position: "",
  entity: "",
  typeId: "t1",
  status,
  sessionId: "s1",
  seats: 2,
  stars: 0,
  details: {},
  version: 1,
});
const me = { user: { name: "مسؤول تجريبي" }, branding: { nameAr: "جهة تجريبية", nameEn: "Sample organisation", logo: null } };
const refetch = vi.fn(async () => undefined);

function eventRead() {
  reads.ev = { isLoading: false, isError: false, data: event, error: null, refetch };
}
function guestsFailed() {
  reads.sync = {
    query: { isLoading: false, isPending: false, isError: true, data: undefined, error: new ApiError(500, "server_error", {}) },
    guests: [],
    refresh: refetch,
  };
}
function guestsRead() {
  const guests = [guest(1, "confirmed"), guest(2, "declined")];
  reads.sync = {
    query: {
      isLoading: false,
      isPending: false,
      isError: false,
      data: { byId: Object.fromEntries(guests.map((g) => [g.id, g])), serverTime: 1, syncedAt: Date.now() },
      error: null,
    },
    guests,
    refresh: refetch,
  };
}

type Strings = (typeof import("../src/strings.ts"))["t"];
async function draw(lang: "ar" | "en", page: "Report" | "Dashboard"): Promise<{ html: string; t: Strings }> {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "protocol:lang" ? lang : null), setItem: () => undefined });
  const { t } = await wordsLoaded();
  const mod = page === "Report" ? await import("../src/pages/Report.tsx") : await import("../src/pages/Dashboard.tsx");
  const Page = (mod as Record<string, (p: { eventId: string; me: unknown }) => React.ReactElement>)[page]!;
  return { html: renderToStaticMarkup(<Page eventId={event.id} me={me} />), t };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("a failed guests read shows no figure and no Print", () => {
  for (const lang of ["ar", "en"] as const) {
    it(`report, ${lang}: the failure under the report's title, no figures, no Print`, async () => {
      eventRead();
      guestsFailed();
      const { html, t } = await draw(lang, "Report");
      expect(text(html)).toContain(t.loadFailed(t.loadWhat.guests));
      expect(html).toContain(t.reportTitle);
      expect(html).not.toContain(t.print);
      expect(html).not.toContain('class="kpis"');
      expect(html).not.toContain(t.seatsN(0));
    });
    it(`dashboard, ${lang}: the failure under the dashboard's title, no figures`, async () => {
      eventRead();
      guestsFailed();
      const { html, t } = await draw(lang, "Dashboard");
      expect(text(html)).toContain(t.loadFailed(t.loadWhat.guests));
      expect(html).toContain(t.dashTitle);
      expect(html).not.toContain('class="kpis"');
    });
  }
  for (const page of ["Report", "Dashboard"] as const)
    it(`${page}: while a failed guests read is asked again by the poll, the failure and its retry stay on screen`, async () => {
      eventRead();
      guestsFailed();
      reads.sync = {
        ...reads.sync,
        query: { isLoading: true, isPending: true, isFetched: true, isError: false, data: undefined, error: null },
      };
      const { html, t } = await draw("en", page);
      expect(text(html)).toContain(t.loadFailed(t.loadWhat.guests));
      expect(html).toContain(t.retry);
    });
  it("with the guest list read, the report shows its figures and Print (the check above is not empty)", async () => {
    eventRead();
    guestsRead();
    const { html, t } = await draw("ar", "Report");
    expect(html).toContain(t.print);
    expect(html).toContain('class="kpis"');
    expect(text(html)).toContain(t.seatsN(4));
    const dash = await draw("en", "Dashboard");
    expect(dash.html).toContain('class="kpis"');
  });
});
