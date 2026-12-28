import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DEFAULT_BRANDING, EVENT_KINDS, knownCategoryEn, type EventKindData } from "@protocol/domain";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Checklist, FirstRunWizard } from "../src/pages/FirstRun.tsx";
import { sameCategory } from "../src/pages/settings/Categories.tsx";
import { KindBrings, stepSummary, TeamInvitationResults } from "../src/pages/SetupSteps.tsx";
import type { Library, Me } from "../src/lib/data.ts";
import { loadWords, t } from "../src/strings.ts";
import { ALL_WORDS_UNITS } from "./words.ts";

vi.mock("../src/lib/api.ts", () => ({ ApiError: Error, api: vi.fn() }));
vi.mock("../src/lib/data.ts", () => ({
  useEvents: () => ({}),
  useLibrary: () => ({ isError: true, refetch: vi.fn() }),
}));

await loadWords(ALL_WORDS_UNITS);

const me: Me = { user: null, org: null, role: "admin", grants: [], branding: DEFAULT_BRANDING, generation: 0 };
const kinds: EventKindData[] = EVENT_KINDS.map((k, sort) => ({ ...k, id: k.key, sort, archived: false }));
const wedding = EVENT_KINDS.find((k) => k.key === "wedding")!;
const lib: Library = {
  kinds,
  details: [],
  usage: { events: 1, categories: {}, details: {} },
  categories: wedding.categories.map((name, sort) => ({ id: String(sort), name, nameEn: null, color: "#123456", sort, archived: false })),
};

function render(screen: React.ReactNode) {
  return renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{screen}</QueryClientProvider>);
}

describe("first run", () => {
  it.each(["conference", "awards"])("starts categories with the %s suggestions and excludes the sample wedding", (key) => {
    const kind = kinds.find((k) => k.id === key)!;
    const html = render(<KindBrings kind={kind} lib={lib} />);
    for (const name of kind.categories) expect(html).toContain(name);
    expect(html).not.toContain("أهل العروس");
    expect(html).not.toContain("أهل العريس");
    expect(html).not.toContain("الأصدقاء والزملاء");
  });

  it("takes a category's English name or its Arabic name as the same category", () => {
    const vips = { name: "كبار الشخصيات", nameEn: "VIPs" };
    expect([sameCategory(vips, "VIPs"), sameCategory(vips, " vips "), sameCategory(vips, "كبار الشخصيات")]).toEqual([true, true, true]);
    expect([sameCategory(vips, "Press"), sameCategory({ name: "الإعلام", nameEn: null }, "Press")]).toEqual([false, false]);
  });

  it("takes a built-in category's English name as the same category when none is stored", () => {
    const stored = { name: "جهات", nameEn: null };
    expect(knownCategoryEn(stored.name)).toBe("Organisations");
    expect([sameCategory(stored, "Organisations"), sameCategory(stored, "جهات"), sameCategory(stored, "VIPs")]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("summarises the team with pending invitations counted separately from members", () => {
    const summary = stepSummary("team", me, { members: 0, pending: 3 }, 0);
    expect(summary).toContain("دعوات");
    expect(summary).toContain("قبول");
    expect(summary).not.toContain("أشخاص");
  });

  it("keeps the receipt and fallback links for all three mail outcomes", () => {
    const html = render(
      <TeamInvitationResults
        invitations={[
          { email: "sent@example.test", mailed: "sent", link: "/invite/sent-id" },
          { email: "skipped@example.test", mailed: "skipped", link: "/invite/skipped-id" },
          { email: "failed@example.test", mailed: "failed", link: "/invite/failed-id" },
        ]}
      />,
    );
    expect(html).toContain(t.teamMailSent("sent@example.test"));
    expect(html).toContain(t.teamShareLink);
    expect(html).toContain(t.inviteMailFailed);
    expect(html).not.toContain("/invite/sent-id");
    expect(html).toContain("/invite/skipped-id");
    expect(html).toContain("/invite/failed-id");
  });

  it.each([
    ["welcome", FirstRunWizard],
    ["start", Checklist],
  ] as const)("offers a retry on a failed library read at /%s", (_, Screen) => {
    const html = render(<Screen me={me} />);
    expect(html).toContain(t.loadFailed(t.loadWhat.library));
    expect(html).toContain(t.retry);
    expect(html).not.toContain('aria-busy="true"');
  });
});
