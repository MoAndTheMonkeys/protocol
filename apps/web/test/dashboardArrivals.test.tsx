import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ArrivalSummary } from "@protocol/domain";
import { wordsLoaded } from "./words.ts";

const reads = vi.hoisted(function pageModulesReadWindowAsTheyLoad() {
  (globalThis as { window?: unknown }).window ??= globalThis;
  return { arrivals: undefined as unknown };
});
const event = {
  id: "ev_arrivals",
  nameAr: "مهرجان تجريبي",
  nameEn: "Sample festival",
  startsOn: "2026-12-20",
  venue: "قاعة تجريبية",
  status: "active",
  sessions: [
    { id: "s1", name: "العرض الأول" },
    { id: "s2", name: "العرض الثاني" },
  ],
  types: [],
  details: [],
};
const guests = [
  {
    id: "g1",
    eventId: event.id,
    honorific: "",
    name: "ضيف تجريبي 1",
    position: "",
    entity: "",
    typeId: null,
    status: "confirmed",
    sessionId: null,
    seats: 2,
    stars: 0,
    details: {},
    version: 1,
  },
];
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
  useActivity: () => ({ isLoading: false, data: [] }),
}));
vi.mock("../src/lib/seating.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/seating.ts")>()),
  useArrivalSummary: () => ({ data: reads.arrivals }),
}));

const me = { user: { name: "مسؤول تجريبي" }, branding: { nameAr: "جهة تجريبية", nameEn: "Sample organisation", logo: null } };
const oneTwoSeatGuestAdmittedInBothSessions: ArrivalSummary = {
  sessions: [
    { sessionId: "s1", name: "العرض الأول", arrived: { guests: 1, seats: 2 }, expected: { guests: 1, seats: 2 } },
    { sessionId: "s2", name: "العرض الثاني", arrived: { guests: 1, seats: 2 }, expected: { guests: 1, seats: 2 } },
  ],
  arrived: { guests: 1, seats: 4 },
  expected: { guests: 1, seats: 2 },
};
const sevenOfTwelveSeatsAtOneDoor: ArrivalSummary = {
  sessions: [{ sessionId: null, name: null, arrived: { guests: 5, seats: 7 }, expected: { guests: 9, seats: 12 } }],
  arrived: { guests: 5, seats: 7 },
  expected: { guests: 9, seats: 12 },
};

async function arrivedCard(lang: "ar" | "en", arrivals: ArrivalSummary) {
  vi.resetModules();
  reads.arrivals = arrivals;
  vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "protocol:lang" ? lang : null), setItem: () => undefined });
  await wordsLoaded();
  const { Dashboard } = await import("../src/pages/Dashboard.tsx");
  const html = renderToStaticMarkup(<Dashboard eventId={event.id} me={me as never} />);
  const card = /<div class="kpi" data-kpi="arrived"><span>(.*?)<\/span><b>(.*?)<\/b><small>(.*?)<\/small>/s.exec(html);
  return { label: card?.[1], figure: card?.[2], note: card?.[3], html };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("the dashboard's arrival card counts guests, and its seat figure says what it adds up", () => {
  it("ar: one guest admitted in two sessions reads as one guest; the four seats are named as seats across all sessions", async () => {
    const card = await arrivedCard("ar", oneTwoSeatGuestAdmittedInBothSessions);
    expect(card.label).toBe("حضر (ضيوف)");
    expect(card.figure).toBe("1");
    expect(card.note).toBe("المتوقع: ضيف واحد · المقاعد في كل الجلسات: 4، وتحسب مع كل جلسة");
    expect(card.html).toContain("مقاعد الحضور حسب الجلسة");
  });

  it("en: one guest admitted in two sessions reads as one guest; the four seats are named as seats across all sessions", async () => {
    const card = await arrivedCard("en", oneTwoSeatGuestAdmittedInBothSessions);
    expect(card.label).toBe("Arrived (guests)");
    expect(card.figure).toBe("1");
    expect(card.note).toBe("Expected: 1 guest. Seats across all sessions: 4, counted once per session");
    expect(card.html).toContain("Arrived seats by session");
  });

  it("an event with one door shows its seats in against its seats expected, in both languages", async () => {
    const ar = await arrivedCard("ar", sevenOfTwelveSeatsAtOneDoor);
    expect(ar.figure).toBe("5");
    expect(ar.note).toBe("المتوقع: 9 ضيوف · المقاعد: 7 من 12");
    expect(ar.html).not.toContain("مقاعد الحضور حسب الجلسة");
    const en = await arrivedCard("en", sevenOfTwelveSeatsAtOneDoor);
    expect(en.figure).toBe("5");
    expect(en.note).toBe("Expected: 9 guests. Seats: 7 of 12");
  });
});
