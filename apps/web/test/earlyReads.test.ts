import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type { Access } from "@protocol/domain";

vi.hoisted(function libApiKeepsTheEarlyReadsOnWindow() {
  (globalThis as { window?: unknown }).window ??= globalThis;
});
const { allowEarly, api, hearFailures } = await import("../src/lib/api.ts");
const { AccessMoved, earlyReadsFor, onRefusal, statedRead, whoAmI } = await import("../src/lib/access.ts");
const { eventRead } = await import("../src/lib/eventReads.ts");
const { readGuests } = await import("../src/lib/data.ts");

const MANAGER: Access = { orgId: "org_a", role: "manager", reach: "reach_all" };
const DIFFERS_FROM_MANAGER_IN_ONE_PART: Record<string, Access> = {
  "another role": { ...MANAGER, role: "client" },
  "a narrower reach": { ...MANAGER, reach: "reach_one_event" },
  "another organisation": { ...MANAGER, orgId: "org_b" },
};

const EVENT = { id: "ev_sample", nameAr: "حفل تجريبي", status: "active" };
const GUEST = { id: "g1", eventId: EVENT.id, name: "ضيف تجريبي", version: 1, deleted: false };
const READS = {
  "home's counts": {
    path: "/api/overview",
    body: (access: Access, mark: string) => ({ access, events: [{ id: mark }] }),
    read: (qc: QueryClient, access: Access) =>
      statedRead(qc, access, "/api/overview", (r: { events: { id: string }[] }) => r.events[0]!.id),
  },
  "the events list": {
    path: "/api/events",
    body: (access: Access, mark: string) => ({ access, events: [{ id: mark }] }),
    read: (qc: QueryClient, access: Access) => statedRead(qc, access, "/api/events", (r: { events: { id: string }[] }) => r.events[0]!.id),
  },
  "an event": {
    path: `/api/events/${EVENT.id}`,
    body: (access: Access, mark: string) => ({ access, event: { ...EVENT, venue: mark } }),
    read: async (qc: QueryClient) => (await qc.fetchQuery(eventRead(EVENT.id))).venue,
  },
  "an event's guests": {
    path: `/api/events/${EVENT.id}/guests`,
    body: (access: Access, mark: string) => ({ access, guests: [{ ...GUEST, notes: mark }], serverTime: 1, full: true }),
    read: async (qc: QueryClient) => (await readGuests(qc, EVENT.id)).byId[GUEST.id]!.notes,
  },
} as const;
const EACH_READ = Object.entries(READS).map(([name, r]) => ({ name, ...r }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const early = () => (window as unknown as { __protocolEarly: Map<string, Promise<Response>> }).__protocolEarly;
function startEarly(path: string, answer: Response | Error) {
  const started = answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  started.catch(() => undefined);
  early().set(path, started);
}

let asked: string[] = [];
let server: Record<string, () => Response> = {};
let refusals: string[] = [];
function signedIn(access: Access): QueryClient {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["me"], { user: { id: "u1" }, org: { id: access.orgId }, role: access.role, access, generation: 0 });
  return qc;
}

beforeEach(() => {
  asked = [];
  server = {};
  refusals = [];
  early().clear();
  hearFailures((call) => void refusals.push(`${call.status} ${call.path}`));
  vi.stubGlobal("fetch", (path: string) => {
    asked.push(path);
    const answer = server[path];
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError(`no answer for ${path}`));
  });
});

describe("the loader, early.js inlined in the page", () => {
  const LOADER = readFileSync(new URL("../early.js", import.meta.url), "utf8");
  const PRELOAD = {
    ar: ["/assets/strings-ar-1.js", "/assets/rules-1.js"],
    en: ["/assets/strings-en-1.js"],
    list: ["/assets/GuestList-1.js"],
  };
  function browserAt(
    pathname: string,
    noted: string | null,
    fetch: (url: string, init: { credentials?: string }) => Promise<unknown>,
    language: string | null = null,
  ) {
    const preloaded: string[] = [];
    const page: Record<string, unknown> = {
      location: { pathname },
      performance: { now: () => 0 },
      localStorage: { getItem: (key: string) => (key === "protocol:early" ? noted : key === "protocol:lang" ? language : null) },
      document: {
        currentScript: { dataset: { preload: JSON.stringify(PRELOAD) } },
        createElement: () => ({}),
        head: { appendChild: (link: { rel: string; href: string }) => void preloaded.push(`${link.rel} ${link.href}`) },
      },
      preloaded,
      Map,
      fetch,
    };
    page.window = page;
    return page;
  }
  function coldOpen(pathname: string, noted: string | null = "dashboard"): string[] {
    const started: string[] = [];
    const page = browserAt(pathname, noted, (url, init) => {
      expect(init.credentials).toBe("same-origin");
      started.push(url);
      return new Promise(() => undefined);
    });
    runInNewContext(LOADER, page);
    return started;
  }

  it("starts who am I, the events list and the opened screen's own first read", () => {
    expect(coldOpen("/")).toEqual(["/api/me", "/api/events", "/api/overview"]);
    expect(coldOpen("/events")).toEqual(["/api/me", "/api/events"]);
    expect(coldOpen("/settings")).toEqual(["/api/me", "/api/events"]);
    expect(coldOpen("/e/ev_sample")).toEqual(["/api/me", "/api/events", "/api/events/ev_sample", "/api/events/ev_sample/guests"]);
    expect(coldOpen("/e/ev_sample/")).toEqual(["/api/me", "/api/events", "/api/events/ev_sample", "/api/events/ev_sample/guests"]);
    for (const page of ["import", "dashboard", "report", "invitations", "seating", "door"])
      expect(coldOpen(`/e/ev_sample/${page}`)).toEqual(["/api/me", "/api/events", "/api/events/ev_sample"]);
  });

  it("asks door staff for the events list only, whatever page opens", () => {
    for (const page of ["/", "/events", "/e/ev_sample", "/e/ev_sample/door"])
      expect(coldOpen(page, "events")).toEqual(["/api/me", "/api/events"]);
  });

  it("starts only reads every role is allowed in a browser that holds no note, never home's counts door staff are refused", () => {
    expect(coldOpen("/", null)).toEqual(["/api/me", "/api/events"]);
    for (const page of ["/events", "/settings", "/e/ev_sample/import", "/e/ev_sample/door"])
      expect(coldOpen(page, null)).toEqual(["/api/me", "/api/events"]);
    expect(coldOpen("/e/ev_sample", null)).toEqual(["/api/me", "/api/events", "/api/events/ev_sample", "/api/events/ev_sample/guests"]);
  });

  it("starts loading the words of the chosen language with the page, on every page", () => {
    const wordsFetched = (pathname: string, language: string | null) => {
      const page = browserAt(pathname, null, () => new Promise(() => undefined), language);
      runInNewContext(LOADER, page);
      return page.preloaded;
    };
    expect(wordsFetched("/", null)).toEqual(PRELOAD.ar.map((f) => `modulepreload ${f}`));
    expect(wordsFetched("/e/ev_sample/import", "en")).toEqual(PRELOAD.en.map((f) => `modulepreload ${f}`));
    expect(wordsFetched("/a/secret-token", "ar")).toEqual(PRELOAD.ar.map((f) => `modulepreload ${f}`));
  });

  it("starts loading the guest list's code with the page where it starts the list's read, and nowhere else", () => {
    const codeFetched = (pathname: string, noted: string | null) => {
      const page = browserAt(pathname, noted, () => new Promise(() => undefined));
      runInNewContext(LOADER, page);
      return (page.preloaded as string[]).filter((f) => !PRELOAD.ar.some((w) => f.endsWith(w)));
    };
    const list = PRELOAD.list.map((f) => `modulepreload ${f}`);
    expect(codeFetched("/e/ev_sample", "dashboard")).toEqual(list);
    expect(codeFetched("/e/ev_sample/", null)).toEqual(list);
    for (const [pathname, noted] of [
      ["/e/ev_sample", "events"],
      ["/", "dashboard"],
      ["/events", null],
      ["/e/ev_sample/report", "dashboard"],
    ])
      expect(codeFetched(pathname!, noted!)).toEqual([]);
  });

  it("starts nothing on a guest's answer page, and who am I alone on the pages before an organisation's screens", () => {
    expect(coldOpen("/a/secret-token")).toEqual([]);
    for (const page of ["/invite/inv_1", "/console", "/console/whatsapp", "/two-factor", "/reset-password"])
      expect(coldOpen(page)).toEqual(["/api/me"]);
  });

  it("leaves no unhandled failure behind when a read it started is never taken", async () => {
    const unheard: unknown[] = [];
    const hear = (reason: unknown) => void unheard.push(reason);
    process.on("unhandledRejection", hear);
    const page = browserAt("/", "dashboard", () => Promise.reject(new TypeError("offline")));
    runInNewContext(LOADER, page);
    await new Promise((r) => setTimeout(r, 0));
    process.off("unhandledRejection", hear);
    expect((page.__protocolEarly as Map<string, unknown>).size).toBe(3);
    expect(unheard).toEqual([]);
  });
});

describe("what the app notes for the loader", () => {
  const person = (role: string | null, more: Record<string, unknown> = {}) =>
    ({ user: { id: "u1" }, org: role ? { id: "org_a" } : null, role, generation: 0, ...more }) as Parameters<typeof earlyReadsFor>[0];

  it("is the dashboards' reads for every role that has them, and the events list alone for door staff", () => {
    for (const role of ["admin", "manager", "coordinator", "client"]) expect(earlyReadsFor(person(role))).toBe("dashboard");
    expect(earlyReadsFor(person("door"))).toBe("events");
  });

  it("is nothing for a visitor, a person with no organisation, or an admin who owes the authenticator step", () => {
    expect(earlyReadsFor({ ...person("admin"), user: null })).toBeNull();
    expect(earlyReadsFor(person(null))).toBeNull();
    expect(earlyReadsFor(person("admin", { secondFactorRequired: true }))).toBeNull();
  });

  it("is kept in the browser under the key the loader reads, and taken away again", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    });
    allowEarly("dashboard");
    expect([...kept]).toEqual([["protocol:early", "dashboard"]]);
    allowEarly(null);
    expect(kept.size).toBe(0);
    vi.unstubAllGlobals();
  });
});

describe.each(EACH_READ)("the early answer of $name", ({ path, body, read }) => {
  it("is used when who am I agrees, with no second request", async () => {
    startEarly(path, json(body(MANAGER, "early")));
    expect(await read(signedIn(MANAGER), MANAGER)).toBe("early");
    expect(asked).toEqual([]);
    expect(early().has(path)).toBe(false);
  });

  it.each(Object.entries(DIFFERS_FROM_MANAGER_IN_ONE_PART))(
    "is dropped when who am I states %s, and the screen's own read is used",
    async (_what, now) => {
      startEarly(path, json(body(MANAGER, "early")));
      server[path] = () => json(body(now, "fresh"));
      expect(await read(signedIn(now), now)).toBe("fresh");
      expect(asked).toEqual([path]);
      expect(refusals).toEqual([]);
    },
  );

  it("is dropped when it states no access at all", async () => {
    startEarly(path, json({ ...body(MANAGER, "early"), access: undefined }));
    server[path] = () => json(body(MANAGER, "fresh"));
    expect(await read(signedIn(MANAGER), MANAGER)).toBe("fresh");
    expect(asked).toEqual([path]);
  });

  it("is dropped when the browser was signed out as it was asked, and the person has signed in since", async () => {
    startEarly(path, json({ error: "not_signed_in" }, 401));
    server[path] = () => json(body(MANAGER, "fresh"));
    expect(await read(signedIn(MANAGER), MANAGER)).toBe("fresh");
    expect(asked).toEqual([path]);
    expect(refusals, "the early refusal says nothing about the session the screen now stands on").toEqual([]);
  });

  it("leaves a browser still signed out to the screen's own read, whose refusal is heard as before", async () => {
    startEarly(path, json({ error: "not_signed_in" }, 401));
    server[path] = () => json({ error: "not_signed_in" }, 401);
    await expect(read(signedIn(MANAGER), MANAGER)).rejects.toMatchObject({ status: 401 });
    expect(refusals).toEqual([`401 ${path}`]);
  });

  it.each([
    ["never got an answer", new TypeError("network")],
    ["found the server busy", json({ error: "busy" }, 503)],
    ["was refused", json({ error: "forbidden" }, 403)],
    ["was cut off", new Response('{"access":', { status: 200 })],
  ])("falls back to the screen's own read when it %s", async (_what, failure) => {
    startEarly(path, failure);
    server[path] = () => json(body(MANAGER, "fresh"));
    expect(await read(signedIn(MANAGER), MANAGER)).toBe("fresh");
    expect(asked).toEqual([path]);
    expect(refusals).toEqual([]);
  });

  it("is never taken by a call that names no access", async () => {
    startEarly(path, json(body(MANAGER, "early")));
    server[path] = () => json(body(MANAGER, "fresh"));
    expect(await api(path)).toEqual(body(MANAGER, "fresh"));
  });
});

describe("the screen's own read, after an early answer was dropped", () => {
  it("still refuses an answer for another access, as every read of home and the events list does", async () => {
    startEarly("/api/overview", json(READS["home's counts"].body(DIFFERS_FROM_MANAGER_IN_ONE_PART["another role"]!, "early")));
    server["/api/overview"] = () => json(READS["home's counts"].body(DIFFERS_FROM_MANAGER_IN_ONE_PART["another role"]!, "fresh"));
    await expect(READS["home's counts"].read(signedIn(MANAGER), MANAGER)).rejects.toBeInstanceOf(AccessMoved);
    expect(asked).toEqual(["/api/overview"]);
  });
});

describe("who am I", () => {
  const ask = (qc: QueryClient) => whoAmI({ signal: new AbortController().signal, client: qc });
  const me = (access: Access) => ({ user: { id: "u1" }, org: { id: access.orgId }, role: access.role, access });

  it("takes the answer the loader started, and asks itself when that one failed", async () => {
    startEarly("/api/me", json(me(MANAGER)));
    expect((await ask(new QueryClient())).access).toEqual(MANAGER);
    expect(asked).toEqual([]);

    startEarly("/api/me", new TypeError("network"));
    server["/api/me"] = () => json(me(MANAGER));
    expect((await ask(new QueryClient())).access).toEqual(MANAGER);
    expect(asked).toEqual(["/api/me"]);
  });

  it("passes over an early answer that is no success, and asks itself", async () => {
    startEarly("/api/me", json({ error: "busy" }, 503));
    server["/api/me"] = () => json(me(MANAGER));
    expect((await ask(new QueryClient())).access).toEqual(MANAGER);
    expect(asked).toEqual(["/api/me"]);
  });

  it("keeps the early answers for its first answer only: a later one drops those nobody took", async () => {
    const qc = new QueryClient();
    startEarly("/api/me", json(me(MANAGER)));
    startEarly("/api/overview", json(READS["home's counts"].body(MANAGER, "early")));
    qc.setQueryData(["me"], await ask(qc));
    expect(early().has("/api/overview")).toBe(true);

    server["/api/me"] = () => json(me(MANAGER));
    qc.setQueryData(["me"], await ask(qc));
    expect(early().size).toBe(0);
    server["/api/overview"] = () => json(READS["home's counts"].body(MANAGER, "fresh"));
    expect(await READS["home's counts"].read(qc, MANAGER)).toBe("fresh");
  });

  it("drops the early answers of a visitor who signs in on the page", async () => {
    const qc = new QueryClient();
    startEarly("/api/me", json({ user: null }));
    startEarly("/api/events", json({ error: "not_signed_in" }, 401));
    qc.setQueryData(["me"], await ask(qc));
    server["/api/me"] = () => json(me(MANAGER));
    qc.setQueryData(["me"], await ask(qc));
    expect(early().size).toBe(0);
  });
});

describe("the end of a session", () => {
  it("is a sign out or a sign out on all devices, and no other call", async () => {
    const { endsSession } = await import("../src/lib/auth-client.ts");
    expect(endsSession("/api/auth/sign-out")).toBe(true);
    expect(endsSession("https://protocol.example/api/auth/revoke-sessions")).toBe(true);
    expect(endsSession(new URL("https://protocol.example/api/auth/sign-out?x=1"))).toBe(true);
    for (const other of ["/api/auth/sign-in/email", "/api/auth/get-session", "/api/auth/revoke-session", "/api/me"])
      expect(endsSession(other)).toBe(false);
  });

  it("takes the loader's note away, so the next page asks a visitor for nothing", async () => {
    const kept = new Map<string, string>([["protocol:early", "dashboard"]]);
    vi.stubGlobal("localStorage", {
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    });
    server["/api/auth/sign-out"] = () => json({ success: true });
    const { authClient } = await import("../src/lib/auth-client.ts");
    await authClient.signOut();
    expect(asked).toEqual(["/api/auth/sign-out"]);
    expect(kept.size).toBe(0);
    vi.unstubAllGlobals();
  });
});

describe("a refusal", () => {
  it("drops the early answers nobody took: they were asked for the access now refused", () => {
    startEarly("/api/overview", json(READS["home's counts"].body(MANAGER, "early")));
    onRefusal(signedIn(MANAGER), "access");
    expect(early().size).toBe(0);
  });
});
