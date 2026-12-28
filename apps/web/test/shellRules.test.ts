import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { Access, Role } from "@protocol/domain";

vi.hoisted(function letTheAppModulesReadWindowAsTheyLoadInNode() {
  (globalThis as { window?: unknown }).window ??= globalThis;
});
const { AccessMoved, onRefusal, statedRead, whoAmI } = await import("../src/lib/access.ts");

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let asked: string[] = [];
let server: Record<string, () => Response | Promise<Response>> = {};
beforeEach(() => {
  asked = [];
  server = {};
  (window as unknown as { __protocolEarly?: Map<string, unknown> }).__protocolEarly?.clear();
  vi.stubGlobal("fetch", (path: string) => {
    asked.push(path);
    const answer = server[path];
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError(`no answer for ${path}`));
  });
});

const MANAGER: Access = { orgId: "org_a", role: "manager", reach: "reach_all" };
const meOf = (access: Access, userId = "u1") => ({
  user: { id: userId, name: "منسق تجريبي", email: "coordinator@check.example", twoFactorEnabled: false },
  org: { id: access.orgId, name: "جهة تجريبية" },
  role: access.role,
  grants: [],
  branding: {},
  access,
});
function signedIn(access: Access): QueryClient {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["me"], { ...meOf(access), generation: 0 });
  return qc;
}
const settled = async () => {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
};

const access = fc.record({
  orgId: fc.constantFrom("org_a", "org_b"),
  role: fc.constantFrom<Role>("admin", "manager", "client", "door"),
  reach: fc.constantFrom("reach_all", "reach_one_event"),
});

describe("home and the events list keep only answers for the access asked with", () => {
  it("an answer is taken exactly when it states the access asked with; any other is refused, never shown", async () => {
    await fc.assert(
      fc.asyncProperty(access, access, fc.constantFrom("/api/overview", "/api/events"), async (asking, answered, path) => {
        server = { [path]: () => json({ access: answered, events: [{ id: "ev_shown" }] }) };
        const qc = signedIn(asking);
        const read = statedRead(qc, asking, path, (b: { events: { id: string }[] }) => b.events[0]!.id);
        const same = asking.orgId === answered.orgId && asking.role === answered.role && asking.reach === answered.reach;
        if (same) expect(await read).toBe("ev_shown");
        else await expect(read).rejects.toBeInstanceOf(AccessMoved);
      }),
      { numRuns: 60 },
    );
  });
});

describe("a refused access clears the screen at once", () => {
  function tabWithReads() {
    const qc = signedIn(MANAGER);
    qc.setQueryData(["overview", MANAGER], { events: 3 });
    qc.setQueryData(["events", MANAGER], [{ id: "ev_1" }, { id: "ev_2" }]);
    qc.setQueryData(["event", "ev_1"], { id: "ev_1" });
    qc.setQueryData(["guests", "ev_1"], { byId: {} });
    qc.setQueryData(["event", "ev_2"], { id: "ev_2" });
    return qc;
  }

  it("an event beyond reach leaves the cache with everything read for it, and the access reads empty at once", () => {
    const qc = tabWithReads();
    onRefusal(qc, { event: "ev_1" });
    expect(qc.getQueryData(["event", "ev_1"])).toBeUndefined();
    expect(qc.getQueryData(["guests", "ev_1"])).toBeUndefined();
    expect(qc.getQueryData(["event", "ev_2"])).toEqual({ id: "ev_2" });
    expect(qc.getQueryData(["events", MANAGER])).toBeUndefined();
    expect(qc.getQueryData(["overview", MANAGER])).toBeUndefined();
  });

  it("a moved access empties home's counts and the events list before who am I answers", () => {
    const qc = tabWithReads();
    onRefusal(qc, "access");
    expect(qc.getQueryData(["events", MANAGER])).toBeUndefined();
    expect(qc.getQueryData(["overview", MANAGER])).toBeUndefined();
  });
});

describe('a refused person waits for "who am I", one read at a time', () => {
  it("refusals heard while who am I is on its way join that read instead of starting more", async () => {
    let answer: (r: Response) => void = () => undefined;
    server["/api/me"] = () => json(meOf(MANAGER));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const observer = new QueryObserver(qc, { queryKey: ["me"], queryFn: ({ signal, client }) => whoAmI({ signal, client }) });
    const stop = observer.subscribe(() => undefined);
    await vi.waitFor(() => expect(qc.getQueryData(["me"])).toBeDefined());
    asked = [];
    server["/api/me"] = () => new Promise<Response>((r) => (answer = r));
    for (const heard of ["access", "access", "signedOut", "access"] as const) onRefusal(qc, heard);
    await settled();
    expect(asked).toEqual(["/api/me"]);
    answer(json(meOf(MANAGER)));
    await vi.waitFor(() => expect(qc.getQueryState(["me"])?.fetchStatus).toBe("idle"));
    stop();
  });
});

describe("a new role starts from an empty cache", () => {
  it("who am I naming another user, organisation or role empties the cache but for itself and the config", async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom("user", "organisation", "role"), async (moved) => {
        const qc = signedIn(MANAGER);
        qc.setQueryData(["config"], { google: false });
        qc.setQueryData(["activity", "ev_1"], [{ id: "a1" }]);
        qc.setQueryData(["guests", "ev_1"], { byId: { g1: { phone: "0520990001" } } });
        const now =
          moved === "role" ? { ...MANAGER, role: "client" as const } : moved === "organisation" ? { ...MANAGER, orgId: "org_b" } : MANAGER;
        server["/api/me"] = () => json(meOf(now, moved === "user" ? "u2" : "u1"));
        await whoAmI({ signal: new AbortController().signal, client: qc });
        expect(qc.getQueryData(["activity", "ev_1"])).toBeUndefined();
        expect(qc.getQueryData(["guests", "ev_1"])).toBeUndefined();
        expect(qc.getQueryData(["config"])).toEqual({ google: false });
      }),
      { numRuns: 6 },
    );
  });
});
