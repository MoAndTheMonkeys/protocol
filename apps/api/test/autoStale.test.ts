import { afterEach, describe, expect, it, vi } from "vitest";
import * as s from "@protocol/db";
import { DEFAULT_AUTO_CONFIG, readAutoConfig } from "@protocol/domain";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { adminApp } from "./adminApp.ts";
import { migratedDb } from "./standInD1.ts";

const T = 1_800_000_000_000;
const INVITE_ON = { ...DEFAULT_AUTO_CONFIG, invite: { on: true, channel: "email" } };
const INVITE_AND_REMIND_ON = { ...INVITE_ON, remind: { on: true, steps: [{ kind: "days_before", days: 2 }] } };

type Card = { config: typeof DEFAULT_AUTO_CONFIG; paused: boolean; updatedAt: number | null; updatedBy: string | null };
type Answer = { status: number; body: Card & { error?: string; current?: Card } };

async function fixture() {
  const { raw, db, hooks } = migratedDb();
  await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) });
  await db.insert(s.event).values({ id: "e1", orgId: "o1", nameAr: "حفل", startsOn: "2027-01-10", createdAt: T, updatedAt: T });
  const teammate = (id: string, name: string) => {
    const app = mountMemberRoutes(adminApp(db, "o1", { id, name, email: `${id}@check.example` }));
    return async (method: string, path: string, body?: unknown): Promise<Answer> => {
      const res = await app.request(
        `/events/e1${path}`,
        { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) },
        {},
      );
      return { status: res.status, body: (await res.json()) as Answer["body"] };
    };
  };
  const rule = () => {
    const row = raw.prepare("SELECT config, paused, updated_at AS updatedAt FROM auto_rule WHERE event_id = 'e1'").get() as
      { config: string; paused: number; updatedAt: number } | undefined;
    return row ? { config: readAutoConfig(row.config), paused: row.paused === 1, updatedAt: row.updatedAt } : null;
  };
  const consents = () => (raw.prepare("SELECT count(*) AS n FROM consent WHERE event_id = 'e1'").get() as { n: number }).n;
  return { a: teammate("ua", "أمل (تجريبي)"), b: teammate("ub", "بدر (تجريبي)"), hooks, rule, consents };
}

afterEach(() => vi.restoreAllMocks());

describe("a save of the automatic sending rule made on an older state of it is refused", () => {
  it("A's older edit after B paused it is refused with the current rule, and the rule stays paused", async () => {
    const f = await fixture();
    const first = await f.a("PUT", "/auto", { config: INVITE_ON, consent: true, base: null });
    expect(first.status).toBe(200);
    const seenByA = first.body.updatedAt;

    const seenByB = (await f.b("GET", "/auto")).body.updatedAt;
    const pause = await f.b("PUT", "/auto", { config: INVITE_ON, paused: true, base: seenByB });
    expect(pause.status).toBe(200);

    const stale = await f.a("PUT", "/auto", { config: INVITE_AND_REMIND_ON, paused: false, base: seenByA });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe("stale");
    expect(stale.body.current).toMatchObject({ paused: true, updatedBy: "بدر (تجريبي)" });
    expect(stale.body.current?.config.remind.on).toBe(false);
    expect(f.rule()).toMatchObject({ paused: true });
    expect(f.rule()?.config.remind.on).toBe(false);
  });

  it("A's older edit after B turned automatic sending off is refused, and every rule stays off", async () => {
    const f = await fixture();
    const first = await f.a("PUT", "/auto", { config: INVITE_ON, consent: true, base: null });
    expect((await f.b("POST", "/auto/off")).status).toBe(200);
    const stale = await f.a("PUT", "/auto", { config: INVITE_AND_REMIND_ON, base: first.body.updatedAt });
    expect(stale.status).toBe(409);
    expect(stale.body.current?.config.invite.on).toBe(false);
    expect(f.rule()?.config.invite.on).toBe(false);
    expect(f.rule()?.config.remind.on).toBe(false);
  });

  it("two saves in the same millisecond still tell their bases apart", async () => {
    vi.spyOn(Date, "now").mockReturnValue(T + 5_000);
    const f = await fixture();
    const first = await f.a("PUT", "/auto", { config: INVITE_ON, consent: true, base: null });
    const pause = await f.b("PUT", "/auto", { config: INVITE_ON, paused: true, base: first.body.updatedAt });
    expect(pause.status).toBe(200);
    const stale = await f.a("PUT", "/auto", { config: INVITE_AND_REMIND_ON, paused: false, base: first.body.updatedAt });
    expect(stale.status).toBe(409);
    expect(f.rule()).toMatchObject({ paused: true });
  });

  it("B's pause landing between A's read and A's write wins", async () => {
    const f = await fixture();
    const first = await f.a("PUT", "/auto", { config: INVITE_ON, consent: true, base: null });
    f.hooks.beforeBatch = async () => {
      expect((await f.b("PUT", "/auto", { config: INVITE_ON, paused: true, base: first.body.updatedAt })).status).toBe(200);
    };
    const late = await f.a("PUT", "/auto", { config: INVITE_AND_REMIND_ON, paused: false, base: first.body.updatedAt });
    expect(late.status).toBe(409);
    expect(late.body.current).toMatchObject({ paused: true });
    expect(f.rule()).toMatchObject({ paused: true });
    expect(f.rule()?.config.remind.on).toBe(false);
  });

  it("two first saves from a card with no rule yet: the second is refused and leaves no second consent", async () => {
    const f = await fixture();
    f.hooks.beforeBatch = async () => {
      expect((await f.b("PUT", "/auto", { config: INVITE_ON, paused: true, consent: true, base: null })).status).toBe(200);
    };
    const late = await f.a("PUT", "/auto", { config: INVITE_AND_REMIND_ON, consent: true, base: null });
    expect(late.status).toBe(409);
    expect(f.rule()).toMatchObject({ paused: true });
    expect(f.consents()).toBe(1);
  });

  it("a save that names no base is refused", async () => {
    const f = await fixture();
    const blind = await f.a("PUT", "/auto", { config: INVITE_ON, consent: true });
    expect([blind.status, blind.body.error]).toEqual([400, "base_required"]);
    expect(f.rule()).toBeNull();
  });

  it("a save on the rule as it stands lands and moves its base", async () => {
    const f = await fixture();
    const first = await f.a("PUT", "/auto", { config: INVITE_ON, consent: true, base: null });
    const second = await f.a("PUT", "/auto", { config: INVITE_AND_REMIND_ON, base: first.body.updatedAt });
    expect(second.status).toBe(200);
    expect(second.body.updatedAt).toBeGreaterThan(first.body.updatedAt!);
    expect(f.rule()?.config.remind.on).toBe(true);
  });
});
