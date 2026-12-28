import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Access } from "@protocol/domain";

vi.hoisted(() => {
  (globalThis as { window?: unknown }).window ??= globalThis;
});
const { api, ApiError } = await import("../src/lib/api.ts");
const { AccessProvider } = await import("../src/lib/access.ts");
const { useLibrary } = await import("../src/lib/data.ts");
const { ar } = await import("./words.ts");
const { en } = await import("./words.ts");

const fetchAnswers = (status: number, text: string) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(text, { status, headers: { "content-type": "application/json" } })),
  );
afterEach(() => {
  vi.unstubAllGlobals();
});

const whole: Access = { orgId: "o1", role: "manager", reach: "all" };
const narrowed: Access = { orgId: "o1", role: "manager", reach: "e1" };

function readLibraryUnder(qc: QueryClient, access: Access) {
  const Probe = () => {
    useLibrary();
    return null;
  };
  renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AccessProvider value={access}>
        <Probe />
      </AccessProvider>
    </QueryClientProvider>,
  );
}

describe("a success whose body cannot be read is a failed call", () => {
  it("a 200 cut off mid-body fails as bad_response, never an empty answer", async () => {
    fetchAnswers(200, '{"categories": [');
    const failed = await api("/api/library").catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(ApiError);
    expect(failed).toMatchObject({ status: 502, code: "bad_response" });
  });

  it("a refusal with an empty body still says its own status", async () => {
    fetchAnswers(409, "");
    await expect(api("/api/library")).rejects.toMatchObject({ status: 409, code: "409" });
  });
});

describe("the library is cached under the access it was read with", () => {
  it("a narrowed reach reads the library again instead of painting the old answer", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    readLibraryUnder(qc, whole);
    readLibraryUnder(qc, narrowed);
    const keys = qc
      .getQueryCache()
      .getAll()
      .map((q) => q.queryKey);
    expect(keys).toEqual([
      ["library", whole],
      ["library", narrowed],
    ]);
  });
});

describe("a library answer that is not a library is a failed read", () => {
  it("an empty 200 fails the library read as bad_response", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    readLibraryUnder(qc, whole);
    fetchAnswers(200, "");
    const query = qc.getQueryCache().getAll()[0]!;
    await expect(query.fetch()).rejects.toMatchObject({ status: 502, code: "bad_response" });
  });
});

describe("an empty import is worded without a count", () => {
  it("the import button for no new guests shows no zero, in Arabic and English", () => {
    for (const words of [ar, en]) {
      expect(words.importCommit(0)).not.toMatch(/[0-9٠-٩]/);
      expect(words.importCommit(12)).toContain("12");
    }
  });
});

describe("the import names the columns and files it is about", () => {
  it("two columns landing in one detail are both named, in Arabic and English", () => {
    for (const words of [ar, en]) {
      const line = words.commitClash("المقعد", ["عمود أول", "عمود ثان"]);
      expect(line).toContain("عمود أول");
      expect(line).toContain("عمود ثان");
      expect(line).toContain("المقعد");
    }
  });

  it("a file that does not read is named, with the file still in use", () => {
    for (const words of [ar, en]) {
      const line = words.readError("broken.csv", "guests.xlsx");
      expect(line).toContain("broken.csv");
      expect(line).toContain("guests.xlsx");
    }
  });
});
