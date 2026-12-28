import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const seen = vi.hoisted(() => {
  (globalThis as { window?: unknown }).window ??= globalThis;
  return { enabled: [] as boolean[], refused: new Set<string>() };
});
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: (options: { enabled?: boolean }) => {
    seen.enabled.push(Boolean(options.enabled));
    return { data: undefined };
  },
}));
vi.mock("../src/lib/access.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/access.ts")>()),
  useStanding: () => ({ refused: seen.refused }),
}));
const { useEvent, useEventStatus } = await import("../src/lib/eventReads.ts");

function ReadsOfTwoEvents() {
  useEvent("e1");
  useEventStatus("e1");
  useEvent("e2");
  return null;
}

describe("an event the server refused is not read again", () => {
  it("the refused event's reads stay off while another event still reads", () => {
    seen.refused = new Set(["e1"]);
    seen.enabled = [];
    renderToStaticMarkup(<ReadsOfTwoEvents />);
    expect(seen.enabled).toEqual([false, false, true]);
  });
});
