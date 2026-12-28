import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { ALL_EVENTS } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import { cards } from "../src/routes/cards.ts";
import { guests } from "../src/routes/guests.ts";
import { invitations } from "../src/routes/invitations.ts";
import { publicRoutes } from "../src/routes/public.ts";
import { sha256Hex } from "../src/secrets.ts";
import { arabicName, arabicWord } from "../../../packages/domain/test/properties/gen.ts";
import { migratedDb } from "./standInD1.ts";

const RUNS_OF_ROWS_ON_ONE_APP = { numRuns: 20 } as const;
const T = Date.now();

type RouteReplyFieldsTheseTestsRead = {
  ok?: boolean;
  error?: string;
  seats?: number;
  guest?: { seatsMax?: number };
  sends?: { id: string }[];
  card?: { layout?: unknown };
} | null;

async function app() {
  const { db } = migratedDb();
  await db.insert(s.organization).values({ id: "org", name: "جهة تجريبية", slug: "ledger-inv", createdAt: new Date(T) });
  await db.insert(s.event).values({ id: "event", orgId: "org", nameAr: "حفل تجريبي", createdAt: T, updatedAt: T });
  const a = new Hono<AppEnv>();
  a.use("*", async (c, next) => {
    c.set("db", db);
    c.set("orgId", "org");
    c.set("role", "admin");
    c.set("scope", ALL_EVENTS);
    c.set("user", { id: "team", name: "فريق تجريبي", email: "team@check.example" });
    await next();
  });
  a.route("/", publicRoutes);
  a.route("/", guests);
  a.route("/", cards);
  a.route("/", invitations);
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await a.request(path, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as RouteReplyFieldsTheseTestsRead };
  };
  const clearAnswerPageRateCount = () => db.delete(s.hitCounter);
  return { db, call, clearAnswerPageRateCount };
}

describe("a guest's answer never confirms more seats than the team's current allotment", () => {
  it("after the team changes the seats, the link shows the new limit and takes any number up to it, and no more", async () => {
    const { db, call, clearAnswerPageRateCount } = await app();
    let n = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 1, max: 6 }),
        async (sent, allotted, asked) => {
          fc.pre(sent !== allotted);
          n++;
          const id = `g${n}`;
          const token = `ledger-invitations-answer-link-${n}`;
          await clearAnswerPageRateCount();
          await db.insert(s.guest).values({
            id,
            orgId: "org",
            eventId: "event",
            name: "ضيف تجريبي",
            nameKey: "ضيف تجريبي",
            seats: sent,
            createdAt: T,
            updatedAt: T,
          });
          await db.insert(s.answerToken).values({
            id: `t${n}`,
            orgId: "org",
            eventId: "event",
            guestId: id,
            tokenHash: await sha256Hex(token),
            seatsMax: sent,
            createdAt: T,
          });

          const edit = await call("PATCH", `/guests/${id}`, { version: 1, changes: { seats: allotted } });
          expect(edit.status).toBe(200);
          const page = await call("GET", `/answer/${token}`);
          expect(page.body?.guest?.seatsMax).toBe(allotted);
          const answer = await call("POST", `/answer/${token}`, { answer: "attend", seats: asked });
          if (asked <= allotted) {
            expect([answer.status, answer.body?.seats]).toEqual([200, asked]);
          } else {
            expect([answer.status, answer.body?.error]).toEqual([400, "seats_out_of_range"]);
            const [g] = await db.select({ seats: s.guest.seats, status: s.guest.status }).from(s.guest).where(eq(s.guest.id, id));
            expect(g).toEqual({ seats: allotted, status: "not_called" });
          }
        },
      ),
      RUNS_OF_ROWS_ON_ONE_APP,
    );
  });
});

describe("send history keeps who and when a cancelled send was planned for", () => {
  it("a scheduled send cancelled before it goes still names its guests and its planned time", async () => {
    const { db, call } = await app();
    let n = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 60_000, max: 30 * 86_400_000 }),
        fc.constantFrom("invitation", "reminder"),
        async (count, later, kind) => {
          n++;
          const id = `b${n}`;
          const guestIds = Array.from({ length: count }, (_, i) => `planned${n}-${i}`);
          await db.insert(s.sendBatch).values({
            id,
            orgId: "org",
            eventId: "event",
            channel: "email",
            kind,
            state: "scheduled",
            runAt: T + later,
            guestIds: JSON.stringify(guestIds),
            createdAt: T + n,
          });
          expect(await call("POST", `/events/event/sends/${id}/cancel`, {})).toEqual({ status: 200, body: { ok: true } });
          const sends = await call("GET", "/events/event/sends");
          const row = sends.body?.sends?.find((x) => x.id === id);
          expect(row).toMatchObject({ state: "cancelled", guests: count, runAt: T + later, kind });
        },
      ),
      RUNS_OF_ROWS_ON_ONE_APP,
    );
  });
});

const pad = (v: number) => String(v).padStart(2, "0");
const hhmm = fc.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 })).map(([h, m]) => `${pad(h)}:${pad(m)}`);
const isoDay = fc
  .date({ min: new Date("2026-01-01T00:00:00Z"), max: new Date("2030-12-31T00:00:00Z"), noInvalidDate: true })
  .map((d) => d.toISOString().slice(0, 10));

describe("a new card starts from the event's own title, venue, date and time", () => {
  it("an event with no saved card design offers its name, venue, date and first session time to the designer", async () => {
    const { db, call } = await app();
    let n = 0;
    await fc.assert(
      fc.asyncProperty(
        arabicName,
        fc.option(fc.constantFrom("Sample Gala", "Annual Evening"), { nil: null }),
        fc.option(
          arabicWord.map((w) => `قاعة ${w}`),
          { nil: null },
        ),
        fc.option(isoDay, { nil: null }),
        fc.array(fc.option(hhmm, { nil: null }), { maxLength: 3 }),
        async (nameAr, nameEn, venue, startsOn, times) => {
          n++;
          const eventId = `card-event-${n}`;
          await db.insert(s.event).values({ id: eventId, orgId: "org", nameAr, nameEn, venue, startsOn, createdAt: T, updatedAt: T });
          if (times.length) {
            await db
              .insert(s.eventSession)
              .values(
                times.map((startsAt, i) => ({ id: `${eventId}-s${i}`, orgId: "org", eventId, name: `جلسة ${i + 1}`, startsAt, sort: i })),
              );
          }
          const res = await call("GET", `/events/${eventId}/card`);
          expect(res.status).toBe(200);
          const earliest = times.filter((x): x is string => x !== null).sort()[0] ?? null;
          expect(res.body?.card?.layout).toMatchObject({
            title: { ar: nameAr, en: nameEn },
            place: { ar: venue ?? "" },
            date: startsOn,
            time: earliest,
          });
        },
      ),
      RUNS_OF_ROWS_ON_ONE_APP,
    );
  });
});
