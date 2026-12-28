import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { riyadhDayStart, riyadhMonthStart } from "@protocol/domain";
import { reservePlatformSend, settlePlatformSend } from "../src/invitations/platform.ts";
import { migratedDb, type RawDb } from "./standInD1.ts";

const LAST_HOUR_OF_A_RIYADH_MONTH = Date.UTC(2027, 0, 31, 20, 0, 0);
const HOUR = 3_600_000;

type Send = { afterMs: number; providerFails: boolean; anotherSendLandsMidway: boolean; org: "o1" | "o2" };

const send: fc.Arbitrary<Send> = fc.record({
  afterMs: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 30 * 60_000 }), fc.integer({ min: HOUR, max: 30 * HOUR })),
  providerFails: fc.boolean(),
  anotherSendLandsMidway: fc.boolean(),
  org: fc.constantFrom("o1", "o2"),
});

function sharedNumberWithTwoOrganisations() {
  const { raw, db, hooks } = migratedDb();
  for (const org of ["o1", "o2"])
    raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('${org}', 'جهة ${org}', '${org}', 0)`);
  let n = 0;
  const messageOf = (org: string) => {
    const id = `m${n++}`;
    raw.exec(`INSERT INTO message (id, org_id, channel, kind) VALUES ('${id}', '${org}', 'whatsapp', 'invitation')`);
    return id;
  };
  return { raw, db, hooks, messageOf };
}

const counted = (raw: RawDb, org: string, from: number, to: number) =>
  (
    raw
      .prepare("SELECT count(*) AS n FROM platform_send WHERE org_id = ? AND state != 'failed' AND created_at >= ? AND created_at < ?")
      .get(org, from, to) as { n: number }
  ).n;

afterEach(() => {
  vi.useRealTimers();
});

describe("INV-8: the shared WhatsApp number never sends more than an organisation's daily or monthly limit", () => {
  it("over sends across a Riyadh day and month end, with failures and a second send landing midway, no Riyadh day or month holds more than its limit, and a refusal comes only when one is full", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 4 }),
        fc.integer({ min: 0, max: 7 }),
        fc.array(send, { minLength: 1, maxLength: 25 }),
        async (daily, monthly, sends) => {
          vi.useFakeTimers({ toFake: ["Date"] });
          let now = LAST_HOUR_OF_A_RIYADH_MONTH;
          vi.setSystemTime(now);
          const f = sharedNumberWithTwoOrganisations();
          const limits = { enabled: true, dailyLimit: daily, monthlyLimit: monthly };
          const reserve = (org: string) =>
            reservePlatformSend(f.db, {
              orgId: org,
              messageId: f.messageOf(org),
              toKey: "966520990001",
              provider: "platform:fake",
              category: "marketing",
              kind: "invitation",
              limits,
            });
          const full = (org: string) =>
            counted(f.raw, org, riyadhDayStart(now), riyadhDayStart(now) + 24 * HOUR) >= daily ||
            counted(f.raw, org, riyadhMonthStart(now), riyadhMonthStart(now + 40 * 24 * HOUR)) >= monthly;
          for (const s of sends) {
            now += s.afterMs;
            vi.setSystemTime(now);
            if (s.anotherSendLandsMidway)
              f.hooks.beforeBatch = async () => {
                await reserve(s.org);
              };
            const r = await reserve(s.org);
            f.hooks.beforeBatch = null;
            if (!r.ok) expect(full(s.org), `${s.org} refused with room left`).toBe(true);
            else
              await settlePlatformSend(
                f.db,
                r.id,
                s.providerFails ? { ok: false, retry: true, code: "provider_error" } : { ok: true, providerMessageId: `wamid.${r.id}` },
              );
            for (const org of ["o1", "o2"]) {
              const day = riyadhDayStart(now);
              const month = riyadhMonthStart(now);
              expect(counted(f.raw, org, day, day + 24 * HOUR)).toBeLessThanOrEqual(daily);
              expect(counted(f.raw, org, month, Number.MAX_SAFE_INTEGER)).toBeLessThanOrEqual(monthly);
              expect(counted(f.raw, org, riyadhMonthStart(LAST_HOUR_OF_A_RIYADH_MONTH), month)).toBeLessThanOrEqual(monthly);
            }
          }
        },
      ),
      { numRuns: 80 },
    );
  });
});
