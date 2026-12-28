import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_BRANDING } from "@protocol/domain";
import type { Me } from "../src/lib/data.ts";
import { ALL_WORDS_UNITS } from "./words.ts";

const refetch = vi.fn();
vi.hoisted(() => {
  const page = globalThis as { window?: unknown; addEventListener?: unknown; localStorage?: unknown };
  page.window ??= globalThis;
  page.addEventListener ??= () => undefined;
  page.localStorage ??= { getItem: () => null, setItem: () => undefined };
});
vi.mock("../src/lib/data.ts", async (original) => {
  const category = { id: "c", name: "الرعاة", nameEn: null, color: "#123456", sort: 0, archived: false };
  const library = { kinds: [], details: [], usage: { events: 0, categories: {}, details: {} }, categories: [category] };
  const event = { id: "ev", nameAr: "ملتقى تجريبي", nameEn: null, startsOn: null, venue: null, status: "active", isSample: false };
  const readAgainAndFailed = (data: unknown) => ({ data, isError: true, isLoading: false, refetch });
  return {
    ...(await original<object>()),
    useLibrary: () => readAgainAndFailed(library),
    useEvents: () => readAgainAndFailed([event]),
    useEventStatus: () => readAgainAndFailed(event),
    useEventConfig: () => readAgainAndFailed({ categories: [], details: [], sessions: [], answerSessions: false }),
  };
});
const { Settings } = await import("../src/pages/Settings.tsx");
const { loadWords, t } = await import("../src/strings.ts");
await loadWords(ALL_WORDS_UNITS);

const me: Me = { user: null, org: null, role: "admin", grants: [], branding: DEFAULT_BRANDING, generation: 0 };
const page = (section: string) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <Settings me={me} role="admin" section={section} />
    </QueryClientProvider>,
  );

describe("a Settings page whose background read failed", () => {
  it("keeps the library list, so a form open in it keeps its typing", () => {
    expect(page("categories")).toContain("الرعاة");
  });
  it.each(["information", "sessions", "uses"])("keeps the event's %s on screen", (section) => {
    const html = page(section);
    expect(html).toContain("ملتقى تجريبي");
    expect(html).not.toContain(t.loadWhat.settings);
  });
});
