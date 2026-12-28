import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "../src/lib/api.ts";
import { wordsLoaded } from "./words.ts";

const reads = vi.hoisted(function pageModulesReadWindowAsTheyLoad() {
  (globalThis as { window?: unknown }).window ??= globalThis;
  return { sync: {} as Record<string, unknown> };
});
const event = {
  id: "ev_fresh",
  nameAr: "حفل تجريبي",
  nameEn: "Sample gala",
  startsOn: "2026-12-20",
  venue: "قاعة تجريبية",
  status: "active",
  sessions: [{ id: "s1", name: "الحفل الرئيسي" }],
  types: [],
  details: [],
};
const guests = [1, 2].map((n) => ({
  id: `g${n}`,
  eventId: event.id,
  honorific: "",
  name: `ضيف تجريبي ${n}`,
  position: "",
  entity: "",
  typeId: null,
  status: "confirmed",
  sessionId: "s1",
  seats: 2,
  stars: 0,
  details: {},
  version: 1,
}));
vi.mock("../src/lib/data.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/data.ts")>()),
  useEvent: () => ({ isLoading: false, isError: false, data: event, error: null, refetch: async () => undefined }),
  useGuests: () => reads.sync,
}));

const me = { user: { name: "مسؤول تجريبي" }, branding: { nameAr: "جهة تجريبية", nameEn: "Sample organisation", logo: null } };
const LAST_GOOD_REFRESH = Date.UTC(2026, 10, 3, 6, 45);
const GUEST_OF_ANOTHER_EVENT = "g_elsewhere";

function guestsReadAt(syncedAt: number, lastRefreshFailed = false) {
  reads.sync = {
    query: {
      isLoading: false,
      isPending: false,
      isError: lastRefreshFailed,
      data: { byId: Object.fromEntries(guests.map((g) => [g.id, g])), serverTime: 1, syncedAt },
      error: lastRefreshFailed ? new ApiError(503, "server_error", {}) : null,
    },
    guests,
    refresh: async () => undefined,
  };
}

async function draw(lang: "ar" | "en", savingGuestIds: readonly string[] = []) {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "protocol:lang" ? lang : null), setItem: () => undefined });
  const { t } = await wordsLoaded();
  const { fmtDateTime } = await import("../src/lib/format.ts");
  const { savesInFlight } = await import("../src/lib/savesInFlight.ts");
  for (const id of savingGuestIds) savesInFlight.begin(id);
  const { Report } = await import("../src/pages/Report.tsx");
  const html = renderToStaticMarkup(<Report eventId={event.id} me={me as never} />);
  const text = (part: string) => part.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const besidePrint = text(/^.*?<div class="rhead">/s.exec(html)?.[0] ?? "");
  const footer = text(/<[a-z]+ class="[^"]*\bnote\b[^"]*"[^>]*>.*$/s.exec(html)?.[0] ?? "");
  return { t, besidePrint, footer, asOf: fmtDateTime(LAST_GOOD_REFRESH), printedNow: fmtDateTime(Date.now()) };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("the executive report says how fresh its figures are", () => {
  for (const lang of ["ar", "en"] as const) {
    it(`${lang}: the footer carries the time of the last successful refresh, not the time of printing`, async () => {
      guestsReadAt(LAST_GOOD_REFRESH);
      const page = await draw(lang);
      expect(page.footer).toContain(page.t.reportAt(page.asOf));
      expect(page.footer).not.toContain(page.printedNow);
      expect(page.besidePrint).toContain(page.t.print);
      expect(page.besidePrint).not.toContain(page.t.reportSaving);
      expect(page.besidePrint).not.toContain(page.t.reportRefreshFailed(page.asOf));
      expect(page.footer).not.toContain(page.t.reportFootStale);
      expect(page.footer).not.toContain(page.t.reportFootSaving);
    });

    it(`${lang}: after a failed refresh the screen says so beside Print, and the printed footer carries it with the same time`, async () => {
      guestsReadAt(LAST_GOOD_REFRESH, true);
      const page = await draw(lang);
      expect(page.besidePrint).toContain(page.t.print);
      expect(page.besidePrint).toContain(page.t.reportRefreshFailed(page.asOf));
      expect(page.footer).toContain(page.t.reportAt(page.asOf));
      expect(page.footer).toContain(page.t.reportFootStale);
    });

    it(`${lang}: while a guest's save has not landed the screen says so beside Print, and the printed footer carries it`, async () => {
      guestsReadAt(LAST_GOOD_REFRESH);
      const page = await draw(lang, ["g2"]);
      expect(page.besidePrint).toContain(page.t.reportSaving);
      expect(page.footer).toContain(page.t.reportAt(page.asOf));
      expect(page.footer).toContain(page.t.reportFootSaving);
    });
  }

  it("a save in flight on another event's guest says nothing on this report", async () => {
    guestsReadAt(LAST_GOOD_REFRESH);
    const page = await draw("ar", [GUEST_OF_ANOTHER_EVENT]);
    expect(page.besidePrint).not.toContain(page.t.reportSaving);
    expect(page.footer).not.toContain(page.t.reportFootSaving);
  });
});
