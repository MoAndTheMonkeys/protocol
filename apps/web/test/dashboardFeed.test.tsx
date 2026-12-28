import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { wordsLoaded } from "./words.ts";

const reads = vi.hoisted(() => {
  (globalThis as { window?: unknown }).window ??= globalThis;
  return { activity: [] as unknown[] };
});
const event = {
  id: "ev_feed",
  nameAr: "حفل تجريبي",
  nameEn: "Sample gala",
  startsOn: "2026-12-20",
  venue: "قاعة تجريبية",
  status: "active",
  sessions: [{ id: "s1", name: "الحفل الرئيسي" }],
  types: [],
  details: [],
};
const guests = [1, 2, 3, 4].map((n) => ({
  id: `g${n}`,
  eventId: event.id,
  honorific: "",
  name: `ضيف تجريبي ${n}`,
  position: "",
  entity: "",
  typeId: null,
  status: "confirmed",
  sessionId: "s1",
  seats: 1,
  stars: 0,
  details: {},
  version: 2,
}));
vi.mock("../src/lib/data.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/data.ts")>()),
  useEvent: () => ({ isLoading: false, isError: false, data: event, error: null, refetch: async () => undefined }),
  useGuests: () => ({
    query: {
      isLoading: false,
      isPending: false,
      isError: false,
      data: { byId: Object.fromEntries(guests.map((g) => [g.id, g])), serverTime: 1, syncedAt: Date.now() },
      error: null,
    },
    guests,
    refresh: async () => undefined,
  }),
  useActivity: () => ({ isLoading: false, data: reads.activity }),
}));
vi.mock("../src/lib/seating.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/seating.ts")>()),
  useArrivalSummary: () => ({ data: undefined }),
}));

const me = { user: { name: "مسؤول تجريبي" }, branding: { nameAr: "جهة تجريبية", nameEn: "Sample organisation", logo: null } };
const COORDINATOR = "ريم المنسقة";
const at = Date.now() - 60_000;
const activityLine = (n: number, o: Record<string, unknown>) => ({
  id: `a${n}`,
  at: at - n,
  action: "update",
  field: "status",
  oldValue: "not_called",
  newValue: "confirmed",
  userName: null,
  via: null,
  guestId: `g${n}`,
  guestName: `ضيف تجريبي ${n}`,
  guestHonorific: null,
  ...o,
});
const teamFeed = [
  activityLine(1, { newValue: "confirmed", userName: COORDINATOR }),
  activityLine(2, { newValue: "declined", userName: COORDINATOR }),
  activityLine(3, { newValue: "no_answer", userName: COORDINATOR }),
  activityLine(4, { newValue: "confirmed", userName: "ضيف تجريبي 4", via: "link" }),
];
const clientFeedHasNoMemberNames = teamFeed.map((a) => ({ ...a, userName: null }));

type Strings = (typeof import("../src/strings.ts"))["t"];
async function draw(lang: "ar" | "en", activity: unknown[]): Promise<{ text: string; t: Strings }> {
  vi.resetModules();
  reads.activity = activity;
  vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "protocol:lang" ? lang : null), setItem: () => undefined });
  const { t } = await wordsLoaded();
  const { Dashboard } = await import("../src/pages/Dashboard.tsx");
  const html = renderToStaticMarkup(<Dashboard eventId={event.id} me={me as never} />);
  const feed = /<ul class="feed">(.*?)<\/ul>/s.exec(html)?.[1] ?? "";
  const items = [...feed.matchAll(/<li[^>]*><span>(.*?)<\/span>/g)].map((m) => m[1]!).join("\n");
  return { text: items.replace(/&quot;/g, '"').replace(/&#x27;/g, "'"), t };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("the dashboard's latest updates say who changed a status", () => {
  for (const lang of ["ar", "en"] as const) {
    const team = lang === "ar" ? "الفريق" : "the team";
    it(`${lang}, a manager's dashboard: a coordinator's change names the coordinator and the team, never the guest`, async () => {
      const { text, t } = await draw(lang, teamFeed);
      const rows = text.split("\n");
      expect(rows).toHaveLength(4);
      expect(rows[0]).not.toBe(t.feedConfirmed("ضيف تجريبي 1"));
      expect(rows[1]).not.toBe(t.feedDeclined("ضيف تجريبي 2"));
      for (const [i, r] of rows.slice(0, 3).entries()) {
        expect(r).toContain(COORDINATOR);
        expect(r.toLowerCase()).toContain(team);
        expect(r).toContain(`ضيف تجريبي ${i + 1}`);
      }
      expect(rows[3], "the guest's own answer through the link").toBe(t.feedConfirmed("ضيف تجريبي 4"));
    });
    it(`${lang}, the client's dashboard: a coordinator's change reads as the team's, with no member's name`, async () => {
      const { text, t } = await draw(lang, clientFeedHasNoMemberNames);
      const rows = text.split("\n");
      expect(rows[0]).not.toBe(t.feedConfirmed("ضيف تجريبي 1"));
      expect(rows[1]).not.toBe(t.feedDeclined("ضيف تجريبي 2"));
      for (const r of rows.slice(0, 3)) {
        expect(r.toLowerCase()).toContain(team);
        expect(r).not.toContain(COORDINATOR);
      }
      expect(rows[3]).toBe(t.feedConfirmed("ضيف تجريبي 4"));
    });
  }
});
