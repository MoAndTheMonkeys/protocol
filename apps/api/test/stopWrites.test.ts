import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { anyRuleOn, DEFAULT_AUTO_CONFIG, readAutoConfig } from "@protocol/domain";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { publicRoutes } from "../src/routes/public.ts";
import { dispatchDue } from "../src/invitations/sends.ts";
import { sha256Hex } from "../src/secrets.ts";
import { migratedDb } from "./standInD1.ts";
import { adminApp } from "./adminApp.ts";

const T = Date.now();
const TOKEN = "stopwrites_token_0123456789abcdef";
const RULES_ON = {
  ...DEFAULT_AUTO_CONFIG,
  invite: { on: true, channel: "email" },
  remind: { on: true, steps: [{ kind: "days_before", days: 2 }] },
};

async function fixture() {
  const { raw, db } = migratedDb();
  await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) });
  await db.insert(s.event).values({ id: "e1", orgId: "o1", nameAr: "حفل", startsOn: "2027-01-10", createdAt: T, updatedAt: T });
  await db.insert(s.guest).values({
    id: "g1",
    orgId: "o1",
    eventId: "e1",
    honorific: "الأستاذ",
    name: "ضيف التجربة",
    nameKey: "ضيف التجربة",
    needsCallAt: T,
    createdAt: T,
    updatedAt: T,
  });
  await db.insert(s.sendBatch).values({
    id: "b1",
    orgId: "o1",
    eventId: "e1",
    channel: "email",
    kind: "reminder",
    state: "scheduled",
    runAt: T + 3_600_000,
    guestIds: JSON.stringify(["g1"]),
    createdAt: T,
  });
  await db
    .insert(s.answerToken)
    .values({ id: "t1", orgId: "o1", eventId: "e1", guestId: "g1", tokenHash: await sha256Hex(TOKEN), createdAt: T });
  await db
    .insert(s.assistantRequest)
    .values({ id: "r1", orgId: "o1", eventId: "e1", kind: "find_guests", request: "فحص", proposals: "{}", createdAt: T });
  await db.insert(s.autoRule).values({
    id: "a1",
    orgId: "o1",
    eventId: "e1",
    config: JSON.stringify(RULES_ON),
    consentAt: T,
    inviteSince: T,
    createdAt: T,
    updatedAt: T,
  });

  const app = adminApp(db);
  app.route("/", publicRoutes);
  mountMemberRoutes(app);

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(
      path,
      { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) },
      {},
    );
    return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
  };
  const setEvent = (sql: string) => raw.exec(`UPDATE event SET ${sql} WHERE id = 'e1'`);
  const batchState = async () =>
    (await db.select({ state: s.sendBatch.state }).from(s.sendBatch).where(eq(s.sendBatch.id, "b1")))[0]?.state;
  const tokenRevoked = async () =>
    (await db.select({ at: s.answerToken.revokedAt }).from(s.answerToken).where(eq(s.answerToken.id, "t1")))[0]?.at !== null;
  const rulesOn = async () =>
    anyRuleOn(readAutoConfig((await db.select({ c: s.autoRule.config }).from(s.autoRule).where(eq(s.autoRule.id, "a1")))[0]?.c));
  return { db, call, setEvent, batchState, tokenRevoked, rulesOn };
}

const cancel = ["POST", "/events/e1/sends/b1/cancel"] as const;
const revoke = ["POST", "/guests/g1/answer-links/revoke"] as const;
const autoOff = ["POST", "/events/e1/auto/off"] as const;

describe("stopping is allowed on a read-only event, and stays stopped when it opens again", () => {
  for (const status of ["closed", "archived"] as const) {
    it(`${status}: cancel, revoke and automatic off go through; adding or changing is still refused`, async () => {
      const f = await fixture();
      f.setEvent(`status = '${status}'`);

      const c = await f.call(...cancel);
      expect([c.status, c.body]).toEqual([200, { ok: true }]);
      expect(await f.batchState()).toBe("cancelled");
      const r = await f.call(...revoke);
      expect([r.status, r.body]).toEqual([200, { revoked: 1 }]);
      const off = await f.call(...autoOff);
      expect(off.status).toBe(200);
      expect(await f.rulesOn()).toBe(false);

      for (const [method, path, body] of [
        ["POST", "/events/e1/consent", { accepted: true }],
        ["POST", "/guests/g1/needs-call/clear", {}],
        ["POST", "/assistant/r1/accepted", { names: [] }],
        ["PUT", "/events/e1/auto", { config: RULES_ON, consent: true, base: T }],
      ] as const) {
        const res = await f.call(method, path, body);
        expect(`${method} ${path}: ${res.status} ${res.body?.error}`).toBe(`${method} ${path}: 409 event_closed`);
      }
      expect(await f.rulesOn()).toBe(false);

      f.setEvent("status = 'active'");
      const queued: unknown[] = [];
      const env = {
        SEND_QUEUE: { send: async (m: unknown) => void queued.push(m), sendBatch: async (m: unknown[]) => void queued.push(...m) },
      };
      expect(await dispatchDue(env as never, f.db, T + 2 * 3_600_000)).toBe(0);
      expect(queued).toEqual([]);
      expect(await f.batchState()).toBe("cancelled");
      const link = await f.call("GET", `/answer/${TOKEN}`);
      expect([link.status, link.body?.error]).toEqual([404, "not_found"]);
      const card = await f.call("GET", "/events/e1/auto");
      expect(card.status).toBe(200);
      expect(anyRuleOn(card.body?.config as never)).toBe(false);
      expect(card.body?.open).toBe(true);
    });
  }

  it("deleted: cancel, revoke and automatic off answer 404 and change nothing", async () => {
    const f = await fixture();
    f.setEvent(`deleted_at = ${T}`);
    for (const [method, path] of [cancel, revoke, autoOff]) {
      const res = await f.call(method, path);
      expect(`${method} ${path}: ${res.status} ${res.body?.error}`).toBe(`${method} ${path}: 404 not_found`);
    }
    expect(await f.batchState()).toBe("scheduled");
    expect(await f.tokenRevoked()).toBe(false);
    expect(await f.rulesOn()).toBe(true);
  });

  it("active: automatic off stops every rule, keeps their settings, and a second call changes nothing", async () => {
    const f = await fixture();
    const first = await f.call(...autoOff);
    expect(first.status).toBe(200);
    const config = first.body?.config as typeof RULES_ON;
    expect(anyRuleOn(config as never)).toBe(false);
    expect(config.invite.channel).toBe("email");
    expect(config.remind.steps).toEqual(RULES_ON.remind.steps);
    const again = await f.call(...autoOff);
    expect([again.status, again.body?.updatedAt]).toEqual([200, first.body?.updatedAt]);
  });
});
