import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { ALL_EVENTS } from "@protocol/domain";
import type { AppEnv } from "../src/context.ts";
import { guests } from "../src/routes/guests.ts";
import { publicRoutes } from "../src/routes/public.ts";
import { sha256Hex } from "../src/secrets.ts";
import { migratedDb } from "./standInD1.ts";

const T = Date.now();
const LINK = "invariants-answer-link-0123456789";
const FIRST_ALLOTMENT = 3;

type Step =
  | { kind: "teamSetsSeats"; seats: number }
  | { kind: "guestAttends"; seats: number | null; teamSetsSeatsMidway: number | null }
  | { kind: "guestDeclines" };

const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ kind: fc.constant("teamSetsSeats" as const), seats: fc.integer({ min: 1, max: 6 }) }),
  fc.record({
    kind: fc.constant("guestAttends" as const),
    seats: fc.option(fc.integer({ min: 0, max: 8 }), { nil: null }),
    teamSetsSeatsMidway: fc.option(fc.integer({ min: 1, max: 6 }), { nil: null }),
  }),
  fc.record({ kind: fc.constant("guestDeclines" as const) }),
);

async function guestWithAnAnswerLink() {
  const { raw, db, hooks } = migratedDb();
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'جهة', 'o1', ${T})`);
  raw.exec(`INSERT INTO event (id, org_id, name_ar, status, created_at, updated_at) VALUES ('e1', 'o1', 'حفل', 'active', ${T}, ${T})`);
  raw.exec(
    `INSERT INTO guest (id, org_id, event_id, name, name_key, phone, seats, status, version, created_at, updated_at) VALUES ('g1', 'o1', 'e1', 'ضيف الرابط', 'ضيف الرابط', '0520990001', ${FIRST_ALLOTMENT}, 'not_called', 1, ${T}, ${T})`,
  );
  raw.exec(
    `INSERT INTO answer_token (id, org_id, event_id, guest_id, token_hash, seats_max, created_at) VALUES ('k1', 'o1', 'e1', 'g1', '${await sha256Hex(LINK)}', ${FIRST_ALLOTMENT}, ${T})`,
  );
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("db", db);
    c.set("orgId", "o1");
    c.set("role", "admin");
    c.set("scope", ALL_EVENTS);
    c.set("user", { id: "u1", name: "منسقة", email: "team@check.example" });
    await next();
  });
  app.route("/", publicRoutes);
  app.route("/", guests);
  const guest = () =>
    raw.prepare("SELECT seats, status, version FROM guest WHERE id = 'g1'").get() as { seats: number; status: string; version: number };
  const allotment = () => (raw.prepare("SELECT seats_max AS n FROM answer_token WHERE id = 'k1'").get() as { n: number }).n;
  let ip = 0;
  const post = (path: string, body: unknown, method = "POST") =>
    app.request(path, {
      method,
      headers: { "content-type": "application/json", "cf-connecting-ip": `10.0.${ip}.${ip++ % 250}` },
      body: JSON.stringify(body),
    });
  const teamSetsSeats = async (seats: number) => {
    const r = await post("/guests/g1", { version: guest().version, changes: { seats } }, "PATCH");
    expect(r.status).toBe(200);
  };
  return { hooks, guest, allotment, post, teamSetsSeats };
}

describe("INV-4: an answer link never confirms more seats than the team's allotment", () => {
  it("over any sequence of team seat edits and guest answers, a team edit landing midway included, the guest's own answer stays within the allotment in force when it lands", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 8 }), async (steps) => {
        const f = await guestWithAnAnswerLink();
        for (const s of steps) {
          if (s.kind === "teamSetsSeats") {
            await f.teamSetsSeats(s.seats);
            continue;
          }
          if (s.kind === "guestDeclines") {
            const r = await f.post(`/answer/${LINK}`, { answer: "decline" });
            expect(r.status).toBe(200);
            continue;
          }
          const before = f.guest();
          if (s.teamSetsSeatsMidway !== null) f.hooks.beforeBatch = () => f.teamSetsSeats(s.teamSetsSeatsMidway!);
          const r = await f.post(`/answer/${LINK}`, { answer: "attend", seats: s.seats });
          f.hooks.beforeBatch = null;
          const after = f.guest();
          const allotmentNow = f.allotment();
          if (r.status === 200) {
            expect(after.status).toBe("confirmed");
            if (s.seats !== null) expect(after.seats).toBe(s.seats);
            if (s.seats !== null) expect(s.seats).toBeLessThanOrEqual(allotmentNow);
          } else {
            expect(r.status).toBe(400);
            expect(s.seats === null || s.seats < 1 || s.seats > allotmentNow).toBe(true);
            expect(after.status).toBe(before.status);
          }
        }
      }),
      { numRuns: 60 },
    );
  });
});
