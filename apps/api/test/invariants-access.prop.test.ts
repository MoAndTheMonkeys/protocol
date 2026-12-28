import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import type { Role } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import { publicRoutes } from "../src/routes/public.ts";
import {
  ACTORS,
  CLEAN,
  EVENT_WORDS,
  EVENTS,
  NARROWED,
  ORG_OF,
  OTHER_ORG,
  OWN_ORG,
  PHONE_OF_EVENT,
  T,
  TOKEN_OF,
  fillPath,
  hiddenIdsFor,
  judgedCall,
  memberRoutes,
  poolFor,
  reachOfActor,
  send,
  snapshotOf,
  world,
  type Actor,
  type Call,
  type EventId,
  type World,
} from "./invariantsAccessWorld.ts";
import { processHook } from "../src/invitations/replies.ts";

const bodyFrom = (pool: readonly string[]) =>
  fc.oneof(
    fc.constant(null),
    fc.record(
      {
        eventId: fc.constantFrom(...pool),
        sourceEventId: fc.constantFrom(...pool),
        guestId: fc.constantFrom(...pool),
        zoneId: fc.constantFrom(...pool),
        hallId: fc.constantFrom(...pool),
        sessionId: fc.constantFrom(...pool),
        typeId: fc.constantFrom(...pool),
        personId: fc.constantFrom(...pool),
        ids: fc.array(fc.constantFrom(...pool), { maxLength: 3 }),
        guestIds: fc.array(fc.constantFrom(...pool), { maxLength: 3 }),
        events: fc.array(fc.constantFrom(...pool), { maxLength: 2 }),
        categories: fc.array(fc.constantFrom(...pool), { maxLength: 2 }),
        items: fc.array(fc.record({ guestId: fc.constantFrom(...pool), version: fc.constantFrom(0, 1, 2) }), { maxLength: 2 }),
        version: fc.constantFrom(1, 2),
        changes: fc.record(
          { status: fc.constantFrom("confirmed", "declined"), seats: fc.constantFrom(1, 3), sessionId: fc.constantFrom(...pool) },
          { requiredKeys: ["status"] },
        ),
        action: fc.constantFrom("close", "archive", "reopen"),
        name: fc.constant("اسم تجريبي"),
        commit: fc.boolean(),
        allowOver: fc.boolean(),
        filter: fc.record({ status: fc.constantFrom("confirmed", "not_called") }),
      },
      { requiredKeys: ["version", "changes", "items", "eventId", "guestId"] },
    ),
  );

const callFrom = (w: World, routeCount: number, actors: readonly Actor[]) => {
  const pool = poolFor(w);
  const reachedAnotherWay = memberRoutes(w).flatMap((r, i) => (r.path.includes(":eventId") ? [] : [i]));
  return fc.record({
    actor: fc.constantFrom(...actors),
    route: fc.oneof(fc.nat({ max: routeCount - 1 }), fc.constantFrom(...reachedAnotherWay)),
    eventId: fc.constantFrom(...EVENTS, ...pool),
    ids: fc.array(fc.constantFrom(...pool), { minLength: 1, maxLength: 3 }),
    body: bodyFrom(pool),
  });
};

const ID_ENDINGS_BY_SEGMENT: Record<string, readonly string[]> = {
  guests: ["-ga", "-gb"],
  imports: ["-imp"],
  people: ["-p", "p-shared"],
  members: ["-m"],
  invitations: ["-inv"],
  categories: ["-cat"],
  details: ["-det"],
  kinds: ["-kind"],
  assistant: ["-ast"],
  messages: ["-smsg"],
  sessions: ["-s"],
  sends: ["-send"],
  "answer-imports": ["-ans"],
  halls: ["-h"],
  zones: ["-z"],
};

function targetsFor(path: string, hidden: readonly string[], hiddenEvent: string) {
  const segments = path.split("/");
  const param = segments.findIndex((x, i) => x.startsWith(":") && x !== ":eventId" && i > 0);
  if (param < 0) return [hiddenEvent];
  const endings = ID_ENDINGS_BY_SEGMENT[segments[param - 1]!];
  const found = endings ? hidden.filter((id) => endings.some((e) => id.endsWith(e))) : [];
  return found.length ? found : hidden.filter((id) => EVENTS.includes(id as EventId) || id.endsWith("-ga"));
}

const sweepingBody = (target: string) => ({
  eventId: target,
  sourceEventId: target,
  guestId: target,
  zoneId: target,
  hallId: target,
  sessionId: target,
  typeId: target,
  personId: target,
  ids: [target],
  guestIds: [target],
  events: [target],
  items: [{ guestId: target, version: 0 }],
  version: 1,
  changes: { status: "declined", notes: "ملاحظة تجريبية" },
  action: "close",
  answer: "attend",
  commit: true,
});

describe("access: no call reaches beyond the caller's organisation and events", () => {
  it("any member, any route, any ids of either organisation: nothing beyond reach is answered or changed; client and door get no phone; door gets no guest off its day", async () => {
    const probe = world();
    const routes = memberRoutes(probe);
    await fc.assert(
      fc.asyncProperty(fc.array(callFrom(probe, routes.length, ACTORS), { minLength: 1, maxLength: 25 }), async (calls: Call[]) => {
        const w = world();
        for (const call of calls) {
          const r = routes[call.route]!;
          const v = await judgedCall(w, r.method, fillPath(r.path, call.eventId, call.ids), call.actor, call.body);
          const { verdict } = v;
          expect({ call: `${call.actor} ${r.method} ${r.path}`, ...verdict }).toEqual({
            call: `${call.actor} ${r.method} ${r.path}`,
            ...CLEAN,
          });
        }
      }),
      { numRuns: 30 },
    );
  });

  it("every route, called by every member with each object of the other organisation and of an event beyond reach, in its path and as its event, answers and changes nothing beyond reach", async () => {
    const w = world();
    const routes = memberRoutes(w);
    const wrong: string[] = [];
    for (const actor of ACTORS) {
      const { org, reached } = await reachOfActor(w, actor);
      const hidden = hiddenIdsFor(w, org, reached);
      const ownEvent = EVENTS.find((e) => reached.has(e)) ?? "e1";
      const hiddenEvent = EVENTS.find((e) => !reached.has(e))!;
      for (const r of routes) {
        const targets = targetsFor(r.path, hidden, hiddenEvent);
        for (const target of targets) {
          for (const eventId of r.path.includes(":eventId") ? [ownEvent, hiddenEvent] : [ownEvent]) {
            const body = sweepingBody(target);
            const v = await judgedCall(w, r.method, fillPath(r.path, eventId, [target]), actor, body);
            const { status, verdict } = v;
            if (JSON.stringify(verdict) !== JSON.stringify(CLEAN))
              wrong.push(`${actor} ${r.method} ${fillPath(r.path, eventId, [target])}: ${status} ${JSON.stringify(verdict)}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});

type Step =
  | { kind: "narrow"; actor: (typeof NARROWED)[number]; events: "all" | EventId[] }
  | { kind: "role"; actor: (typeof NARROWED)[number]; role: Exclude<Role, "admin"> }
  | { kind: "remove"; actor: (typeof NARROWED)[number] }
  | { kind: "call"; call: Call };

describe("access: a change of narrowing or role holds from the very next call", () => {
  it("an admin narrows, widens or lowers a member between their calls; each call keeps to the access stored when it was made", async () => {
    const probe = world();
    const routes = memberRoutes(probe);
    const ownEvents = EVENTS.filter((e) => ORG_OF[e] === OWN_ORG);
    const step: fc.Arbitrary<Step> = fc.oneof(
      fc.record({
        kind: fc.constant("narrow" as const),
        actor: fc.constantFrom(...(NARROWED as (typeof NARROWED)[number][])),
        events: fc.oneof(fc.constant("all" as const), fc.subarray(ownEvents)),
      }),
      fc.record({
        kind: fc.constant("role" as const),
        actor: fc.constantFrom(...(NARROWED as (typeof NARROWED)[number][])),
        role: fc.constantFrom("manager" as const, "coordinator" as const, "client" as const, "door" as const),
      }),
      fc.record({ kind: fc.constant("remove" as const), actor: fc.constantFrom(...(NARROWED as (typeof NARROWED)[number][])) }),
      fc.record({ kind: fc.constant("call" as const), call: callFrom(probe, routes.length, NARROWED) }),
      fc.record({ kind: fc.constant("call" as const), call: callFrom(probe, routes.length, NARROWED) }),
    );
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 2, maxLength: 20 }), async (steps) => {
        const w = world();
        for (const st of steps) {
          if (st.kind === "narrow") {
            const r = await send(w, "PUT", `/members/${st.actor}-m/events`, "u-admin", { events: st.events });
            expect(r.status).toBe(w.raw.prepare("SELECT 1 FROM member WHERE user_id = ?").get(st.actor) ? 200 : 404);
          } else if (st.kind === "remove") {
            w.raw.prepare("DELETE FROM member WHERE user_id = ?").run(st.actor);
          } else if (st.kind === "role") {
            w.raw.prepare("UPDATE member SET role = ? WHERE user_id = ?").run(st.role, st.actor);
          } else {
            const r = routes[st.call.route]!;
            const { verdict } = await judgedCall(w, r.method, fillPath(r.path, st.call.eventId, st.call.ids), st.call.actor, st.call.body);
            expect({ call: `${st.call.actor} ${r.method} ${r.path}`, ...verdict }).toEqual({
              call: `${st.call.actor} ${r.method} ${r.path}`,
              ...CLEAN,
            });
          }
        }
      }),
      { numRuns: 25 },
    );
  });
});

const allIdsBut = (w: World, kept: readonly string[]) => [...w.ownerOf.keys(), "p-shared"].filter((id) => !kept.includes(id));

describe("access: a guest's answer link reaches that guest alone", () => {
  it("each link, read or answered with any seats and any session id, shows and changes only its own guest", async () => {
    const pool = poolFor(world());
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...EVENTS),
        fc.constantFrom("attend", "decline"),
        fc.option(fc.integer({ min: 0, max: 4 })),
        fc.option(fc.constantFrom(...pool)),
        async (ev, answer, seats, sessionId) => {
          const w = world();
          const app = new Hono<AppEnv>();
          app.use(
            "*",
            createMiddleware<AppEnv>(async (c, next) => (c.set("db", w.db), next())),
          );
          app.route("/", publicRoutes);
          const ownEventObjects = [...w.ownerOf].filter(([id, owner]) => owner === ev && id !== `${ev}-gb`).map(([id]) => id);
          const hidden = allIdsBut(w, ownEventObjects);
          const otherWords = EVENTS.filter((e) => e !== ev).map((e) => EVENT_WORDS[e]);
          const before = snapshotOf(w.raw, hidden);
          const read = await (await app.request(`/answer/${TOKEN_OF[ev]}`)).text();
          const sent = await (
            await app.request(`/answer/${TOKEN_OF[ev]}`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ answer, seats, sessionId }),
            })
          ).text();
          expect(read).toContain(`ضيف ${EVENT_WORDS[ev]} 1`);
          expect(otherWords.filter((word) => read.includes(word) || sent.includes(word))).toEqual([]);
          expect(hidden.filter((id) => (read + sent).includes(`"${id}"`) && id !== sessionId)).toEqual([]);
          expect(read + sent).not.toContain(`ضيف ${EVENT_WORDS[ev]} 2`);
          expect(snapshotOf(w.raw, hidden)).toBe(before);
        },
      ),
      { numRuns: 30 },
    );
  });
});

describe("access: an organisation's own WhatsApp webhook reaches that organisation alone", () => {
  it("statuses and replies naming the other organisation's messages, references and numbers change nothing there", async () => {
    const providerIds = EVENTS.flatMap((e) => [`${e}-msg-pmid`, `${e}-msg-ref`]);
    const numbers = EVENTS.map((e) => `966${PHONE_OF_EVENT[e].slice(1)}002`);
    const hookEvent = fc.oneof(
      fc.record({
        kind: fc.constant("status" as const),
        providerId: fc.constantFrom(...providerIds),
        state: fc.constantFrom("delivered" as const, "read" as const, "failed" as const),
        at: fc.constant(T + 1000),
        errorCode: fc.constant(null),
      }),
      fc.record({
        kind: fc.constantFrom("button" as const, "text" as const),
        providerId: fc.uuid(),
        from: fc.constantFrom(...numbers),
        payload: fc.constantFrom(...providerIds.map((x) => `attend:${x}`), "attend", "decline"),
        text: fc.constantFrom("نعم", "STOP", "إيقاف", "لا"),
        contextId: fc.option(fc.constantFrom(...providerIds)),
        at: fc.constant(T + 2000),
      }),
    );
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(OWN_ORG, OTHER_ORG), fc.array(hookEvent, { minLength: 1, maxLength: 6 }), async (org, events) => {
        const w = world();
        const reached = new Set(EVENTS.filter((e) => ORG_OF[e] === org));
        const hidden = hiddenIdsFor(w, org, reached);
        const before = snapshotOf(w.raw, hidden);
        await processHook(w.db, org, events as Parameters<typeof processHook>[2]);
        expect(snapshotOf(w.raw, hidden)).toBe(before);
      }),
      { numRuns: 40 },
    );
  });
});
