import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.ts";
import { handleScheduled } from "../src/invitations/sends.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { purgeDeletedEvents } from "../src/purge.ts";
import { migratedDb } from "./standInD1.ts";
import { adminApp } from "./adminApp.ts";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

async function fixture() {
  const { db, raw, hooks, binding } = migratedDb();
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'Test organisation', 'o1', 0), ('o2', 'Test org', 'o2', 0);
    INSERT INTO event (id, org_id, name_ar, starts_on, deleted_at) VALUES ('e1', 'o1', 'Test event', '2027-01-10', ${NOW - 30 * DAY - 1}), ('live', 'o1', 'Test event', '2027-01-10', null);
    INSERT INTO guest (id, org_id, event_id, name, name_key) VALUES ('g1', 'o1', 'e1', 'Test record', 'one'), ('g2', 'o1', 'e1', 'Test record', 'two');
    INSERT INTO activity (id, org_id, event_id, guest_id, action, field, at) VALUES ('h1', 'o1', 'e1', 'g1', 'update', 'status', 1), ('h2', 'o1', 'e1', 'g2', 'update', 'status', 2);`);
  const app = mountMemberRoutes(adminApp(db));
  const request = (path: string, method = "GET") => app.request(path, { method, headers: { "content-type": "application/json" } }, {});
  return { db, raw, hooks, binding, request };
}

describe("the split purge", () => {
  it("never lets a restore that began inside the 30 days reopen an event the purge has started on", async () => {
    const { db, raw, hooks, request } = await fixture();
    const twoMsBeforeThe30DaysEnd = NOW - 2;
    const time = vi.spyOn(Date, "now").mockReturnValue(twoMsBeforeThe30DaysEnd);
    hooks.beforeBatch = async function thePurgeBeginsBeforeTheRestoreWrites() {
      hooks.afterBatch = function cutOffAfterItsFirstBatch() {
        hooks.beforeAnyBatch = () => {
          throw new Error("test interrupted purge");
        };
      };
      await purgeDeletedEvents(db, NOW).catch(() => undefined);
    };
    try {
      const res = await request("/events/e1/restore", "POST");
      expect(res.status).toBe(404);
    } finally {
      time.mockRestore();
    }
    const ev = raw.prepare("select deleted_at from event where id = 'e1'").get() as { deleted_at: number | null } | undefined;
    expect(ev?.deleted_at).not.toBeNull();
    await purgeDeletedEvents(db, NOW);
    expect(raw.prepare("select count(*) as n from event where id = 'e1'").get(), "the next run finishes it").toEqual({ n: 0 });
    expect(raw.prepare("select count(*) as n from guest where event_id = 'e1'").get()).toEqual({ n: 0 });
  });

  it("leaves an event alone when its restore lands before the purge starts", async () => {
    const { db, raw, request } = await fixture();
    const time = vi.spyOn(Date, "now").mockReturnValue(NOW - 2);
    try {
      expect((await request("/events/e1/restore", "POST")).status).toBe(200);
    } finally {
      time.mockRestore();
    }
    expect(await purgeDeletedEvents(db, NOW)).toEqual({ gone: 0 });
    expect(raw.prepare("select count(*) as n from activity where event_id = 'e1' and id in ('h1', 'h2')").get()).toEqual({ n: 2 });
    expect(raw.prepare("select count(*) as n from guest where event_id = 'e1'").get()).toEqual({ n: 2 });
  });

  it("lets the rest of the cron run when a purge batch fails", async () => {
    const { raw, binding } = await fixture();
    raw.exec("INSERT INTO person_photo_cleanup (r2_key) VALUES ('test/queued')");
    raw.exec(
      "CREATE TRIGGER test_only_the_purge_sets_deleted_at_in_the_cron_run BEFORE UPDATE OF deleted_at ON event BEGIN SELECT RAISE(ABORT, 'test purge failure'); END",
    );
    const remove = vi.fn().mockResolvedValue(undefined);
    const time = vi.spyOn(Date, "now").mockReturnValue(NOW);
    try {
      const run = handleScheduled({ DB: binding, FILES: { delete: remove } } as unknown as Env, NOW);
      await expect(run, "the error still leaves the run, for Sentry, once the rest has run").rejects.toThrow("test purge failure");
    } finally {
      time.mockRestore();
    }
    expect(remove).toHaveBeenCalledWith(["test/queued"]);
  });

  it("forgets the address and browser of a sign-in once it has ended", async () => {
    const { raw, binding } = migratedDb();
    raw.exec(`INSERT INTO user (id, name, email) VALUES ('u1', 'Test', 'u1@check.example');
      INSERT INTO session (id, token, user_id, ip_address, updated_at, expires_at) VALUES
        ('ended', 't1', 'u1', '198.51.100.7', 0, ${Date.now() - 1}), ('open', 't2', 'u1', '198.51.100.7', 0, ${Date.now() + DAY})`);
    await handleScheduled({ DB: binding } as unknown as Env, NOW);
    expect(raw.prepare("SELECT id FROM session").all()).toEqual([{ id: "open" }]);
  });
});
