import { describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import { autoKey, DAY_MS, DEFAULT_AUTO_CONFIG, riyadhDay, WA_HELD, waNumber } from "@protocol/domain";
import type { Env, SendJob } from "../src/env.ts";
import type { DB } from "../src/context.ts";
import { retryHeld } from "../src/invitations/heldRetry.ts";
import { heldForItsGuest, heldRetryStates, heldRow } from "../src/invitations/heldRetryState.ts";
import { runAuto } from "../src/invitations/auto.ts";
import { FAKE_TEMPLATES } from "../src/channels/fake.ts";
import { randomToken } from "../src/secrets.ts";
import { migratedDb, type RawDb, type StandInHooks } from "./standInD1.ts";

import { processSend, handleQueue } from "../src/invitations/deliver.ts";
import { queueMessages } from "../src/invitations/queueMessages.ts";
import { stopAll } from "../src/invitations/stopList.ts";
import type { GuestRow } from "../src/serialize.ts";

const NOW = Date.now();
const LOOPBACK_SO_THE_FAKE_SHARED_NUMBER_MAY_RUN = "http://127.0.0.1:8895";
const TPL = FAKE_TEMPLATES[0]!;
const NO_QUIET = { quietStart: "00:00", quietEnd: "00:00", dailyLimit: 2000, paused: false };
const hm = (t: number) => new Date(t + 3 * 3_600_000).toISOString().slice(11, 16);

type Fx = {
  raw: RawDb;
  db: DB;
  hooks: StandInHooks;
  binding: D1Database;
  env: Env;
  jobs: SendJob[];
  addHeld: (
    key: string,
    o?: {
      org?: string;
      event?: string;
      phone?: string;
      email?: string;
      status?: string;
      kind?: string;
      autoRule?: string | null;
      dedupe?: string;
      failedAt?: number;
      provider?: string;
      template?: object;
    },
  ) => Promise<void>;
  run: () => Promise<{ queued: number; waiting: number }>;
  deliver: () => Promise<void>;
  sends: (org?: string) => number;
  retryOf: (key: string) => { id: string; state: string } | undefined;
  guest: (key: string) => Promise<GuestRow>;
  setAuto: (v: object, org?: string) => void;
};

let seq = 100;
async function fixture(): Promise<Fx> {
  const { raw, db, hooks, binding } = migratedDb();
  const jobs: SendJob[] = [];
  const env = {
    ENVIRONMENT: "staging",
    BETTER_AUTH_URL: LOOPBACK_SO_THE_FAKE_SHARED_NUMBER_MAY_RUN,
    WHATSAPP_PLATFORM_PROVIDER: "fake",
    WHATSAPP_PLATFORM_VERIFY_TOKEN: "local-fixture-check-token-0001",
    SEND_QUEUE: {
      sendBatch: async (b: { body: SendJob }[]) => {
        for (const x of b) jobs.push(x.body);
      },
      send: async (x: SendJob) => {
        jobs.push(x);
      },
    },
  } as unknown as Env;
  const t = NOW - 5 * DAY_MS;
  for (const org of ["o1", "o2"]) {
    await db.insert(s.organization).values({ id: org, name: `جهة ${org}`, slug: org, createdAt: new Date(t) });
    await db.insert(s.orgSettings).values({ orgId: org, auto: JSON.stringify(NO_QUIET) });
    await db
      .insert(s.channelConnection)
      .values({ id: `cc_${org}`, orgId: org, channel: "whatsapp", provider: "fake", displayNumber: "0520990000" });
    const ev = `e_${org}`;
    await db.insert(s.event).values({
      id: ev,
      orgId: org,
      nameAr: "حفل التجربة",
      startsOn: riyadhDay(NOW + 10 * DAY_MS),
      venue: "قاعة",
      createdAt: t,
      updatedAt: t,
    });
    await db.insert(s.eventSession).values({ id: `s_${org}`, orgId: org, eventId: ev, name: "الاستقبال", startsAt: "19:00" });
    await db.insert(s.consent).values({ id: `c_${org}`, orgId: org, eventId: ev, userId: "u1", userName: "فحص", wording: "موافقة", at: t });
  }
  const addHeld: Fx["addHeld"] = async (key, o = {}) => {
    const org = o.org ?? "o1";
    const phone = o.phone ?? `0520998${String(seq++).padStart(3, "0")}`;
    await db.insert(s.guest).values({
      id: `g_${key}`,
      orgId: org,
      eventId: o.event ?? `e_${org}`,
      name: `ضيف ${key}`,
      nameKey: `ضيف ${key}`,
      phone,
      email: o.email ?? null,
      status: o.status ?? "not_called",
      createdAt: t,
      updatedAt: t,
    });
    await db.insert(s.message).values({
      id: `m_${key}`,
      orgId: org,
      eventId: o.event ?? `e_${org}`,
      guestId: `g_${key}`,
      direction: "out",
      channel: "whatsapp",
      kind: o.kind ?? "invitation",
      provider: o.provider ?? "fake",
      ref: randomToken(18),
      dedupeKey: o.dedupe ?? `invitation:whatsapp:g_${key}`,
      toKey: waNumber(phone),
      template: JSON.stringify(o.template ?? TPL),
      state: "failed",
      errorCode: WA_HELD,
      autoRule: o.autoRule ?? null,
      createdAt: (o.failedAt ?? NOW - DAY_MS - 60_000) - 60_000,
      failedAt: o.failedAt ?? NOW - DAY_MS - 60_000,
    });
  };
  const rows = (q: string) => raw.prepare(q).all() as Record<string, unknown>[];
  return {
    binding,
    raw,
    db,
    hooks,
    env,
    jobs,
    addHeld,
    run: () => retryHeld(env, db, NOW),
    deliver: async () => {
      while (jobs.length) await processSend(env, db, jobs.shift()!);
    },
    sends: (org = "o1") =>
      rows(`SELECT payload FROM fake_outbox WHERE org_id = '${org}'`).filter(
        (r) => (JSON.parse(String(r.payload)) as { channel: string }).channel === "whatsapp",
      ).length,
    retryOf: (key) =>
      rows(`SELECT id, state FROM message WHERE dedupe_key = '${autoKey.retry(`m_${key}`)}'`)[0] as
        { id: string; state: string } | undefined,
    guest: async (key) =>
      (
        await db
          .select()
          .from(s.guest)
          .where(eq(s.guest.id, `g_${key}`))
      )[0]!,
    setAuto: (v, org = "o1") =>
      raw.exec(`UPDATE org_settings SET auto = '${JSON.stringify({ ...NO_QUIET, ...v })}' WHERE org_id = '${org}'`),
  };
}

const manual = (f: Fx, g: GuestRow) =>
  queueMessages(f.env, f.db, {
    orgId: "o1",
    eventId: "e_o1",
    channel: "whatsapp",
    kind: "invitation",
    guests: [g],
    template: TPL,
    provider: "fake",
    userName: "فحص",
  });
const otherAuto = (f: Fx, id: string) =>
  f.db.insert(s.message).values({
    id,
    orgId: "o1",
    eventId: "e_o1",
    direction: "out",
    channel: "email",
    kind: "invitation",
    provider: "fake",
    dedupeKey: `auto:other:${id}`,
    state: "sent",
    autoRule: "invite",
    createdAt: NOW,
  });

describe("the consumer checks a queued retry again right before it goes", () => {
  it("the event starts between the queue and the send: withdrawn unsent, never sent later", async () => {
    const f = await fixture();
    await f.addHeld("a");
    expect((await f.run()).queued).toBe(1);
    f.raw.exec(
      `UPDATE event SET starts_on = '${riyadhDay(NOW)}' WHERE id = 'e_o1'; UPDATE event_session SET starts_at = '00:00' WHERE event_id = 'e_o1'`,
    );
    await f.deliver();
    expect(f.sends()).toBe(0);
    expect(f.retryOf("a")).toBeUndefined();
    expect((await f.run()).queued).toBe(0);
  });

  it("the organisation pauses all automatic sending: withdrawn, and sent on the run after the pause ends", async () => {
    const f = await fixture();
    await f.addHeld("a");
    expect((await f.run()).queued).toBe(1);
    f.setAuto({ paused: true });
    await f.deliver();
    expect(f.sends()).toBe(0);
    expect(f.retryOf("a")).toBeUndefined();
    expect((await f.run()).queued).toBe(0);
    f.setAuto({ paused: false });
    expect((await f.run()).queued).toBe(1);
    await f.deliver();
    expect(f.sends()).toBe(1);
    expect(f.retryOf("a")?.state).toBe("sent");
  });

  it("consent is withdrawn: withdrawn unsent", async () => {
    const f = await fixture();
    await f.addHeld("a");
    expect((await f.run()).queued).toBe(1);
    f.raw.exec(`DELETE FROM consent WHERE event_id = 'e_o1'`);
    await f.deliver();
    expect(f.sends()).toBe(0);
    expect(f.retryOf("a")).toBeUndefined();
  });

  it("the event's automatic sending is paused: withdrawn, and sent once it is resumed", async () => {
    const f = await fixture();
    await f.addHeld("a");
    expect((await f.run()).queued).toBe(1);
    await f.db.insert(s.autoRule).values({
      id: "ar1",
      orgId: "o1",
      eventId: "e_o1",
      config: JSON.stringify(DEFAULT_AUTO_CONFIG),
      paused: true,
      createdAt: NOW,
      updatedAt: NOW,
    });
    await f.deliver();
    expect(f.sends()).toBe(0);
    expect(f.retryOf("a")).toBeUndefined();
    f.raw.exec(`UPDATE auto_rule SET paused = 0 WHERE id = 'ar1'`);
    expect((await f.run()).queued).toBe(1);
    await f.deliver();
    expect(f.sends()).toBe(1);
  });

  it("the quiet hours begin: withdrawn unsent", async () => {
    const f = await fixture();
    await f.addHeld("a");
    expect((await f.run()).queued).toBe(1);
    f.setAuto({ quietStart: hm(NOW - 3_600_000), quietEnd: hm(NOW + 3_600_000) });
    await f.deliver();
    expect(f.sends()).toBe(0);
    expect(f.retryOf("a")).toBeUndefined();
  });

  it("the automatic daily limit fills before the send: withdrawn, and sent once there is room", async () => {
    const f = await fixture();
    await f.addHeld("a");
    expect((await f.run()).queued).toBe(1);
    await otherAuto(f, "other1");
    f.setAuto({ dailyLimit: 1 });
    await f.deliver();
    expect(f.sends()).toBe(0);
    expect(f.retryOf("a")).toBeUndefined();
    f.setAuto({ dailyLimit: 2 });
    expect((await f.run()).queued).toBe(1);
    await f.deliver();
    expect(f.sends()).toBe(1);
  });

  it("the event's daily limit fills before the send: withdrawn unsent", async () => {
    const f = await fixture();
    await f.addHeld("a");
    expect((await f.run()).queued).toBe(1);
    await f.db.insert(s.autoRule).values({
      id: "ar1",
      orgId: "o1",
      eventId: "e_o1",
      config: JSON.stringify({ ...DEFAULT_AUTO_CONFIG, eventLimit: 1 }),
      createdAt: NOW,
      updatedAt: NOW,
    });
    await otherAuto(f, "other1");
    await f.deliver();
    expect(f.sends()).toBe(0);
    expect(f.retryOf("a")).toBeUndefined();
  });

  it("the cron reserves its place atomically: a limit filled between its plan and its write refuses the retry", async () => {
    const f = await fixture();
    await f.addHeld("a");
    f.setAuto({ dailyLimit: 1 });
    f.hooks.beforeBatch = () => otherAuto(f, "other1").then(() => undefined);
    const r = await f.run();
    expect(r).toEqual({ queued: 0, waiting: 1 });
    expect(f.retryOf("a")).toBeUndefined();
  });
});

describe("a send by hand and the retry never both go", () => {
  it("an automatic invitation held back, retried and sent: the same invitation by hand is skipped as already sent", async () => {
    const f = await fixture();
    await f.addHeld("a", { autoRule: "invite", dedupe: autoKey.invite("g_a") });
    expect((await f.run()).queued).toBe(1);
    await f.deliver();
    expect(f.sends()).toBe(1);
    const r = await manual(f, await f.guest("a"));
    expect(r.queued).toBe(0);
    expect(r.skipped).toEqual([{ guestId: "g_a", reason: "already_sent" }]);
    await f.deliver();
    expect(f.sends()).toBe(1);
  });

  it("a send by hand that lands between the cron's read and its write: only the send by hand goes", async () => {
    const f = await fixture();
    await f.addHeld("a");
    let byHand = { queued: -1 };
    f.hooks.beforeBatch = async () => {
      byHand = await manual(f, await f.guest("a"));
    };
    const cron = await f.run();
    expect(byHand.queued).toBe(1);
    expect(cron.queued).toBe(0);
    expect(f.retryOf("a")).toBeUndefined();
    await f.deliver();
    expect(f.sends()).toBe(1);
  });

  it("a retry the cron writes between a send by hand's read and its write: only the retry goes", async () => {
    const f = await fixture();
    await f.addHeld("a");
    let cron = { queued: -1 };
    f.hooks.beforeBatch = async () => {
      cron = await f.run();
    };
    const r = await manual(f, await f.guest("a"));
    expect(cron.queued).toBe(1);
    expect(r.queued).toBe(0);
    expect(r.skipped).toEqual([{ guestId: "g_a", reason: "already_sent" }]);
    await f.deliver();
    expect(f.sends()).toBe(1);
    expect(f.retryOf("a")?.state).toBe("sent");
  });

  const PAUSES: { how: string; pause: (f: Fx) => Promise<unknown>; lift: (f: Fx) => void }[] = [
    {
      how: "the organisation paused",
      pause: async (f) => f.setAuto({ paused: true }),
      lift: (f) => f.setAuto({ paused: false }),
    },
    {
      how: "the event's automatic sending paused",
      pause: (f) =>
        f.db.insert(s.autoRule).values({
          id: "ar1",
          orgId: "o1",
          eventId: "e_o1",
          config: JSON.stringify(DEFAULT_AUTO_CONFIG),
          paused: true,
          createdAt: NOW,
          updatedAt: NOW,
        }),
      lift: (f) => f.raw.exec(`UPDATE auto_rule SET paused = 0 WHERE id = 'ar1'`),
    },
  ];
  for (const { how, pause, lift } of PAUSES) {
    it(`${how} with the retry still on the queue: an invitation by hand goes in its place, and the retry never does`, async () => {
      const f = await fixture();
      await f.addHeld("a");
      expect((await f.run()).queued).toBe(1);
      const retryOnTheQueue = f.jobs.splice(0);
      await pause(f);
      const byHand = await manual(f, await f.guest("a"));
      expect(byHand).toMatchObject({ queued: 1, skipped: [] });
      expect(f.retryOf("a")).toBeUndefined();
      await f.deliver();
      expect(f.sends()).toBe(1);

      f.jobs.push(...retryOnTheQueue);
      await f.deliver();
      lift(f);
      expect((await f.run()).queued).toBe(0);
      await f.deliver();
      expect(f.sends()).toBe(1);
    });
  }

  it("a retry already being handed to the provider when the pause lands still covers the guest", async () => {
    const f = await fixture();
    await f.addHeld("a");
    expect((await f.run()).queued).toBe(1);
    f.raw.exec(`UPDATE message SET state = 'sending', claimed_at = ${NOW} WHERE id = '${f.retryOf("a")!.id}'`);
    f.setAuto({ paused: true });
    expect(await manual(f, await f.guest("a"))).toMatchObject({ queued: 0, skipped: [{ guestId: "g_a", reason: "already_sent" }] });
    expect(f.retryOf("a")?.state).toBe("sending");
  });

  it("a retry held back again leaves the send by hand free", async () => {
    const f = await fixture();
    await f.addHeld("a", { phone: "0520910597" });
    expect((await f.run()).queued).toBe(1);
    await f.deliver();
    expect(f.retryOf("a")?.state).toBe("failed");
    expect((await manual(f, await f.guest("a"))).queued).toBe(1);
  });
});

function seed(raw: RawDb, org: string, n: number, failedAt: number) {
  raw.exec(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < ${n})
    INSERT INTO guest (id, org_id, event_id, name, name_key, phone, status, created_at, updated_at)
    SELECT 'gs_${org}_' || i, '${org}', 'e_${org}', 'ضيف ' || i, 'ضيف ${org} ' || i, '0521' || printf('%06d', i), 'not_called', ${failedAt}, ${failedAt} FROM k`);
  raw.exec(`INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, ref, dedupe_key, to_key, template, state, error_code, attempts, created_at, failed_at)
    SELECT 'ms_' || g.id, g.org_id, g.event_id, g.id, 'out', 'whatsapp', 'invitation', 'fake', 'ref_' || g.id, 'invitation:whatsapp:' || g.id, '966' || substr(g.phone, 2),
      '${JSON.stringify(TPL).replace(/'/g, "''")}', 'failed', '${WA_HELD}', 1, ${failedAt - 60_000}, ${failedAt} FROM guest g WHERE g.id LIKE 'gs_${org}_%'`);
}

describe("older failures that may not go never hold back a newer one", () => {
  it("500 older failures on do not message: the newer one is retried in the same run", async () => {
    const f = await fixture();
    seed(f.raw, "o1", 500, NOW - 3 * DAY_MS);
    f.raw.exec(`INSERT INTO do_not_message (id, org_id, key_kind, key, source, created_at)
      SELECT 'dnm_' || id, org_id, 'phone', to_key, 'team', ${NOW} FROM message WHERE id LIKE 'ms_gs_o1_%'`);
    await f.addHeld("new", { failedAt: NOW - DAY_MS - 60_000 });
    const r = await f.run();
    expect(r.queued).toBe(1);
    expect(f.retryOf("new")?.state).toBe("queued");
  });

  it("a page of older failures that must wait (another organisation's quiet hours) is paged past", async () => {
    const f = await fixture();
    seed(f.raw, "o2", 501, NOW - 3 * DAY_MS);
    f.setAuto({ quietStart: hm(NOW - 3_600_000), quietEnd: hm(NOW + 3_600_000) }, "o2");
    await f.addHeld("new", { failedAt: NOW - DAY_MS - 60_000 });
    const r = await f.run();
    expect(r.queued).toBe(1);
    expect(r.waiting).toBe(501);
    expect(f.retryOf("new")?.state).toBe("queued");
  });
});

describe("only a guest who has not answered gets a retry", () => {
  it("a confirmed guest's details held back are not retried; an unanswered guest's invitation is", async () => {
    const f = await fixture();
    await f.addHeld("details", { status: "confirmed", kind: "details", autoRule: "details", dedupe: autoKey.details("g_details") });
    await f.addHeld("invite");
    expect((await f.run()).queued).toBe(1);
    expect(f.retryOf("details")).toBeUndefined();
    expect(f.retryOf("invite")?.state).toBe("queued");
  });

  it("a guest who confirms after the retry is queued: withdrawn unsent", async () => {
    const f = await fixture();
    await f.addHeld("a");
    expect((await f.run()).queued).toBe(1);
    f.raw.exec(`UPDATE guest SET status = 'confirmed' WHERE id = 'g_a'`);
    await f.deliver();
    expect(f.sends()).toBe(0);
    expect(f.retryOf("a")).toBeUndefined();
  });
});

describe("the retry still goes when nothing changed", () => {
  it("once, through the organisation's own number, as a template", async () => {
    const f = await fixture();
    await f.addHeld("a");
    expect((await f.run()).queued).toBe(1);
    expect((await f.run()).queued).toBe(0);
    await f.deliver();
    expect(f.sends()).toBe(1);
    const [m] = await f.db
      .select()
      .from(s.message)
      .where(and(eq(s.message.dedupeKey, autoKey.retry("m_a")), eq(s.message.orgId, "o1")));
    expect(m).toMatchObject({ state: "sent", autoRule: "retry", kind: "invitation", provider: "fake" });
    expect(Number((await f.db.get<{ n: number }>(sql`select count(*) as n from message where auto_rule = 'retry'`))?.n)).toBe(1);
  });
});

function moveOntoFakeSharedNumber(f: Fx, org = "o2", limits = { daily: 100, monthly: 1000 }) {
  f.raw.exec(`DELETE FROM channel_connection WHERE org_id = '${org}' AND channel = 'whatsapp';
    INSERT INTO platform_whatsapp_org (org_id, enabled, daily_limit, monthly_limit, updated_at) VALUES ('${org}', 1, ${limits.daily}, ${limits.monthly}, ${NOW})`);
}
const SHARED_TPL = { name: "protocol_invitation", language: "ar", status: "APPROVED" };
const live = (f: Fx, guest: string) =>
  Number(
    (f.raw.prepare(`SELECT count(*) AS n FROM answer_token WHERE guest_id = '${guest}' AND revoked_at IS NULL`).get() as { n: number }).n,
  );
function landBefore(f: Fx, sqlContaining: string, change: () => void): { landed: boolean } {
  const out = { landed: false };
  const land = (q: string) => {
    if (out.landed || !q.includes(sqlContaining)) return false;
    f.hooks.beforeRead = null;
    f.hooks.beforeBatch = null;
    change();
    out.landed = true;
    return true;
  };
  const inABatch = (statements: readonly string[]) => {
    if (!statements.some(land)) f.hooks.beforeBatch = inABatch;
  };
  f.hooks.beforeRead = (q) => void land(q);
  f.hooks.beforeBatch = inABatch;
  return out;
}

describe("a change during the consumer's own reads still stops the retry (its last write before the send)", () => {
  const SESSIONS = ' from "event_session"';
  const LAST_STATEMENT_BEFORE_FINAL_WRITE = 'insert into "answer_token"';
  const changes: [string, string, (f: Fx) => void][] = [
    ["the guest declines", SESSIONS, (f) => f.raw.exec(`UPDATE guest SET status = 'declined', version = version + 1 WHERE id = 'g_a'`)],
    [
      "the guest declines",
      LAST_STATEMENT_BEFORE_FINAL_WRITE,
      (f) => f.raw.exec(`UPDATE guest SET status = 'declined', version = version + 1 WHERE id = 'g_a'`),
    ],
    [
      "the guest confirms",
      LAST_STATEMENT_BEFORE_FINAL_WRITE,
      (f) => f.raw.exec(`UPDATE guest SET status = 'confirmed', version = version + 1 WHERE id = 'g_a'`),
    ],
    ["the event is closed", SESSIONS, (f) => f.raw.exec(`UPDATE event SET status = 'closed' WHERE id = 'e_o1'`)],
    ["the event is closed", LAST_STATEMENT_BEFORE_FINAL_WRITE, (f) => f.raw.exec(`UPDATE event SET status = 'closed' WHERE id = 'e_o1'`)],
    [
      "the event is deleted",
      LAST_STATEMENT_BEFORE_FINAL_WRITE,
      (f) => f.raw.exec(`UPDATE event SET deleted_at = ${NOW} WHERE id = 'e_o1'`),
    ],
    [
      "the event starts (its date and first session moved to now)",
      LAST_STATEMENT_BEFORE_FINAL_WRITE,
      (f) =>
        f.raw.exec(
          `UPDATE event SET starts_on = '${riyadhDay(NOW)}' WHERE id = 'e_o1'; UPDATE event_session SET starts_at = '00:00' WHERE event_id = 'e_o1'`,
        ),
    ],
    [
      "a session moves before now",
      LAST_STATEMENT_BEFORE_FINAL_WRITE,
      (f) =>
        f.raw.exec(
          `UPDATE event SET starts_on = '${riyadhDay(NOW)}' WHERE id = 'e_o1'; INSERT INTO event_session (id, org_id, event_id, name, starts_at) VALUES ('s_early', 'o1', 'e_o1', 'مبكرة', '00:00')`,
        ),
    ],
    ["consent is withdrawn", LAST_STATEMENT_BEFORE_FINAL_WRITE, (f) => f.raw.exec(`DELETE FROM consent WHERE event_id = 'e_o1'`)],
    ["the guest is deleted", LAST_STATEMENT_BEFORE_FINAL_WRITE, (f) => f.raw.exec(`UPDATE guest SET deleted_at = ${NOW} WHERE id = 'g_a'`)],
    [
      "the guest goes on do not message",
      LAST_STATEMENT_BEFORE_FINAL_WRITE,
      (f) =>
        f.raw.exec(
          `INSERT INTO do_not_message (id, org_id, key_kind, key, source, created_at) SELECT 'dnm_a', 'o1', 'phone', to_key, 'team', ${NOW} FROM message WHERE id = 'm_a'`,
        ),
    ],
    ["the organisation pauses all automatic sending", LAST_STATEMENT_BEFORE_FINAL_WRITE, (f) => f.setAuto({ paused: true })],
    [
      "the event's automatic sending is paused",
      LAST_STATEMENT_BEFORE_FINAL_WRITE,
      (f) =>
        f.raw.exec(
          `INSERT INTO auto_rule (id, org_id, event_id, config, paused, created_at, updated_at) VALUES ('ar_p', 'o1', 'e_o1', '${JSON.stringify(DEFAULT_AUTO_CONFIG)}', 1, ${NOW}, ${NOW})`,
        ),
    ],
    [
      "the guest's number changes",
      LAST_STATEMENT_BEFORE_FINAL_WRITE,
      (f) => f.raw.exec(`UPDATE guest SET phone = '0520997777' WHERE id = 'g_a'`),
    ],
    [
      "another WhatsApp message goes to the guest",
      LAST_STATEMENT_BEFORE_FINAL_WRITE,
      (f) =>
        f.raw.exec(
          `INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, dedupe_key, state, created_at) VALUES ('m_other', 'o1', 'e_o1', 'g_a', 'out', 'whatsapp', 'reminder', 'fake', 'reminder:whatsapp:g_a:x', 'queued', ${NOW})`,
        ),
    ],
  ];
  for (const [what, at, change] of changes) {
    it(`${what} ${at === SESSIONS ? "while the consumer reads the event's sessions" : "right before the answer link is made"}: never sent, withdrawn, its link revoked`, async () => {
      const f = await fixture();
      await f.addHeld("a");
      expect((await f.run()).queued).toBe(1);
      const hook = landBefore(f, at, () => change(f));
      await f.deliver();
      expect(hook.landed).toBe(true);
      expect(f.sends()).toBe(0);
      expect(f.retryOf("a")).toBeUndefined();
      expect(live(f, "g_a")).toBe(0);
    });
  }

  it("the shared number: a decline right before the send leaves its reservation counting toward nothing", async () => {
    const f = await fixture();
    moveOntoFakeSharedNumber(f);
    await f.addHeld("p", { org: "o2", provider: "platform:fake", template: SHARED_TPL });
    expect((await f.run()).queued).toBe(1);
    const hook = landBefore(f, LAST_STATEMENT_BEFORE_FINAL_WRITE, () =>
      f.raw.exec(`UPDATE guest SET status = 'declined' WHERE id = 'g_p'`),
    );
    await f.deliver();
    expect(hook.landed).toBe(true);
    expect(f.sends("o2")).toBe(0);
    expect(f.retryOf("p")).toBeUndefined();
    expect(f.raw.prepare(`SELECT state FROM platform_send WHERE org_id = 'o2'`).all()).toEqual([{ state: "failed" }]);
    expect(live(f, "g_p")).toBe(0);
  });

  it("the shared number: a passing database error right after the provider took the message sends it once", async () => {
    const f = await fixture();
    moveOntoFakeSharedNumber(f);
    await f.addHeld("p", { org: "o2", provider: "platform:fake", template: SHARED_TPL });
    expect((await f.run()).queued).toBe(1);
    let failed = false;
    f.hooks.beforeRead = (q) => {
      if (!failed && /^update "platform_send"/i.test(q) && q.includes('"provider_message_id"')) {
        failed = true;
        throw new Error("D1_ERROR: Network connection lost.");
      }
    };
    const job = f.jobs.shift()!;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const msg = { body: job, attempts: attempt, ack: vi.fn(), retry: vi.fn() };
      await handleQueue({ messages: [msg] } as unknown as MessageBatch<SendJob>, { ...f.env, DB: f.binding } as Env);
      if (!msg.retry.mock.calls.length) break;
    }
    f.hooks.beforeRead = null;
    expect(failed).toBe(true);
    expect(f.sends("o2")).toBe(1);
    expect(f.retryOf("p")?.state).toBe("sent");
    expect(f.raw.prepare(`SELECT state FROM platform_send WHERE org_id = 'o2'`).all()).toEqual([{ state: "sent" }]);
  });

  it("nothing changed: the same retry goes, through either sender", async () => {
    const f = await fixture();
    moveOntoFakeSharedNumber(f);
    await f.addHeld("a");
    await f.addHeld("p", { org: "o2", provider: "platform:fake", template: SHARED_TPL });
    expect((await f.run()).queued).toBe(2);
    await f.deliver();
    expect([f.sends("o1"), f.sends("o2")]).toEqual([1, 1]);
    expect([f.retryOf("a")?.state, f.retryOf("p")?.state]).toEqual(["sent", "sent"]);
    expect(live(f, "g_a") + live(f, "g_p")).toBe(2);
  });
});

describe("a failed email sent again by hand after WhatsApp held the invitation back is the fallback", () => {
  async function heldThenEmailedByHand(correctedEmail?: string) {
    const f = await fixture();
    await f.addHeld("a", { email: "guest-a@check.example" });
    const config = JSON.stringify({ ...DEFAULT_AUTO_CONFIG, fallback: { on: true, hours: 6 } });
    const old = NOW - DAY_MS - 3 * 3_600_000;
    f.raw.exec(`INSERT INTO channel_connection (id, org_id, channel, provider) VALUES ('cc_mail_o1', 'o1', 'email', 'fake');
      INSERT INTO auto_rule (id, org_id, event_id, config, consent_at, created_at, updated_at) VALUES ('ar_fb', 'o1', 'e_o1', '${config}', ${old}, ${old}, ${old});
      INSERT INTO message (id, org_id, event_id, guest_id, direction, channel, kind, provider, ref, dedupe_key, to_key, state, error_code, attempts, created_at, failed_at)
        VALUES ('m_mail', 'o1', 'e_o1', 'g_a', 'out', 'email', 'invitation', 'fake', 'ref_mail_a', 'invitation:email:g_a', 'guest-a@check.example', 'failed', 'busy', 1, ${old}, ${old + 60_000});`);
    if (correctedEmail) f.raw.exec(`UPDATE guest SET email = '${correctedEmail}' WHERE id = 'g_a'`);
    const r = await queueMessages(f.env, f.db, {
      orgId: "o1",
      eventId: "e_o1",
      channel: "email",
      kind: "invitation",
      guests: [await f.guest("a")],
      template: null,
      provider: "fake",
      userName: "فحص",
    });
    expect(r.queued).toBe(1);
    expect(f.raw.prepare(`SELECT id, state FROM message WHERE channel = 'email'`).all()).toEqual([{ id: "m_mail", state: "queued" }]);
    return f;
  }
  const emails = (f: Fx) =>
    (f.raw.prepare(`SELECT payload FROM fake_outbox WHERE org_id = 'o1'`).all() as { payload: string }[]).filter(
      (r) => (JSON.parse(r.payload) as { channel: string }).channel === "email",
    ).length;

  it("still queued when the cron runs: no fallback email, one email in all", async () => {
    const f = await heldThenEmailedByHand();
    expect((await runAuto(f.env, f.db, NOW)).queued).toBe(0);
    await f.deliver();
    expect(emails(f)).toBe(1);
  });

  it("the team corrects the address first: the older row is sent to the new address, one email in all", async () => {
    const f = await heldThenEmailedByHand("guest-a-corrected@check.example");
    await f.deliver();
    expect(emails(f)).toBe(1);
    expect(f.raw.prepare(`SELECT state, to_key FROM message WHERE channel = 'email'`).all()).toEqual([
      { state: "sent", to_key: "guest-a-corrected@check.example" },
    ]);
    const [mail] = (f.raw.prepare(`SELECT payload FROM fake_outbox WHERE org_id = 'o1'`).all() as { payload: string }[])
      .map((r) => JSON.parse(r.payload) as { channel: string; to?: string })
      .filter((p) => p.channel === "email");
    expect(JSON.stringify(mail)).toContain("guest-a-corrected@check.example");
    expect((await runAuto(f.env, f.db, NOW)).queued).toBe(0);
  });

  it("sent before the cron runs: no fallback email, one email in all", async () => {
    const f = await heldThenEmailedByHand();
    await f.deliver();
    expect(emails(f)).toBe(1);
    expect(f.raw.prepare(`SELECT state FROM message WHERE id = 'm_mail'`).get()).toEqual({ state: "sent" });
    expect((await runAuto(f.env, f.db, NOW)).queued).toBe(0);
    await f.deliver();
    expect(emails(f)).toBe(1);
  });
});

describe("thousands of older failures that must wait never hold back a newer one", () => {
  it("5,000 older failures behind another organisation's disabled sender: the newer one goes on the first run, twice over", async () => {
    const f = await fixture();
    seed(f.raw, "o2", 5000, NOW - 3 * DAY_MS);
    f.raw.exec(`DELETE FROM channel_connection WHERE org_id = 'o2'`);
    await f.addHeld("new");
    expect(await f.run()).toEqual({ queued: 1, waiting: 5000 });
    expect(f.retryOf("new")?.state).toBe("queued");
    expect(await retryHeld(f.env, f.db, NOW + 300_000)).toEqual({ queued: 0, waiting: 5000 });
  });

  it("5,000 older failures in an organisation whose day's automatic limit is full", async () => {
    const f = await fixture();
    seed(f.raw, "o2", 5000, NOW - 3 * DAY_MS);
    f.setAuto({ dailyLimit: 1 }, "o2");
    await f.db.insert(s.message).values({
      id: "o2_auto",
      orgId: "o2",
      eventId: "e_o2",
      direction: "out",
      channel: "email",
      kind: "invitation",
      provider: "fake",
      dedupeKey: "auto:other:o2",
      state: "sent",
      autoRule: "invite",
      createdAt: NOW,
    });
    await f.addHeld("new");
    expect(await f.run()).toEqual({ queued: 1, waiting: 5000 });
    expect(f.retryOf("new")?.state).toBe("queued");
  });

  it("5,000 older failures of an event at its own limit: a newer one of another event of the same organisation goes", async () => {
    const f = await fixture();
    seed(f.raw, "o1", 5000, NOW - 3 * DAY_MS);
    await f.db.insert(s.autoRule).values({
      id: "ar_full",
      orgId: "o1",
      eventId: "e_o1",
      config: JSON.stringify({ ...DEFAULT_AUTO_CONFIG, eventLimit: 1 }),
      createdAt: NOW,
      updatedAt: NOW,
    });
    await otherAuto(f, "other1");
    await f.db
      .insert(s.event)
      .values({ id: "e_o1b", orgId: "o1", nameAr: "حفل آخر", startsOn: riyadhDay(NOW + 10 * DAY_MS), createdAt: NOW, updatedAt: NOW });
    await f.db
      .insert(s.consent)
      .values({ id: "c_o1b", orgId: "o1", eventId: "e_o1b", userId: "u1", userName: "فحص", wording: "موافقة", at: NOW });
    await f.addHeld("new", { event: "e_o1b" });
    expect(await f.run()).toEqual({ queued: 1, waiting: 5000 });
    expect(f.retryOf("new")?.state).toBe("queued");
  });

  it("an organisation with room for one more: it takes its one, and the newer one elsewhere is still reached in the same run", async () => {
    const f = await fixture();
    seed(f.raw, "o2", 5000, NOW - 3 * DAY_MS);
    f.setAuto({ dailyLimit: 1 }, "o2");
    await f.addHeld("new");
    expect(await f.run()).toEqual({ queued: 2, waiting: 4999 });
    expect(f.retryOf("new")?.state).toBe("queued");
    expect(
      Number((f.raw.prepare(`SELECT count(*) AS n FROM message WHERE org_id = 'o2' AND auto_rule = 'retry'`).get() as { n: number }).n),
    ).toBe(1);
  });
});

describe("the history promises a retry only when one will come, and says tried only once one reached the provider", () => {
  const states = async (f: Fx, org = "o1") => {
    const [ev] = await f.db
      .select()
      .from(s.event)
      .where(eq(s.event.id, `e_${org}`));
    const held = await f.db
      .select(heldRow)
      .from(s.message)
      .where(and(eq(s.message.orgId, org), heldForItsGuest));
    return heldRetryStates(f.db, org, ev!, held, NOW, f.env);
  };

  it("an automatic invitation held back, then the same invitation sent by hand: no retry, and none promised", async () => {
    const f = await fixture();
    await f.addHeld("a", { autoRule: "invite", dedupe: autoKey.invite("g_a") });
    expect((await manual(f, await f.guest("a"))).queued).toBe(1);
    await f.deliver();
    expect(f.sends()).toBe(1);
    expect((await f.run()).queued).toBe(0);
    expect((await states(f)).get("m_a")).toBeUndefined();
  });

  it("the shared number's stop list stops a queued retry before it goes: withdrawn, and nothing is promised or called tried", async () => {
    const f = await fixture();
    moveOntoFakeSharedNumber(f);
    await f.addHeld("p", { org: "o2", provider: "platform:fake", template: SHARED_TPL });
    expect((await f.run()).queued).toBe(1);
    f.raw.exec(`INSERT INTO platform_stop (key, source, created_at) SELECT to_key, 'fixture', ${NOW} FROM message WHERE id = 'm_p'`);
    await f.deliver();
    expect(f.sends("o2")).toBe(0);
    expect(f.retryOf("p")).toBeUndefined();
    expect((await states(f, "o2")).get("m_p")).toBeUndefined();
  });

  it("do not message stops a queued retry before it goes: withdrawn, nothing promised", async () => {
    const f = await fixture();
    await f.addHeld("a");
    expect((await f.run()).queued).toBe(1);
    f.raw.exec(
      `INSERT INTO do_not_message (id, org_id, key_kind, key, source, created_at) SELECT 'dnm_a', 'o1', 'phone', to_key, 'team', ${NOW} FROM message WHERE id = 'm_a'`,
    );
    await f.deliver();
    expect(f.sends()).toBe(0);
    expect(f.retryOf("a")).toBeUndefined();
    expect((await states(f)).get("m_a")).toBeUndefined();
  });

  it("the guest says stop while the retry is queued (stopAll): withdrawn, nothing promised", async () => {
    const f = await fixture();
    await f.addHeld("a");
    expect((await f.run()).queued).toBe(1);
    const g = await f.guest("a");
    await stopAll(f.db, "o1", { phone: waNumber(g.phone), email: null }, "whatsapp_text", g, "whatsapp");
    expect(f.retryOf("a")).toBeUndefined();
    await f.deliver();
    expect(f.sends()).toBe(0);
    expect((await states(f)).get("m_a")).toBeUndefined();
  });

  it("a retry that reached the provider and was held back again reads as tried; one on its way as queued", async () => {
    const f = await fixture();
    await f.addHeld("a", { phone: "0520920597" });
    await f.addHeld("b");
    expect((await f.run()).queued).toBe(2);
    expect((await states(f)).get("m_a")).toBe("queued");
    await f.deliver();
    expect(f.retryOf("a")?.state).toBe("failed");
    const st = await states(f);
    expect([st.get("m_a"), st.get("m_b")]).toEqual(["tried", "tried"]);
  });

  it("a pause or no sender promises nothing; the quiet hours and a full limit only delay it", async () => {
    const f = await fixture();
    await f.addHeld("a");
    expect((await states(f)).get("m_a")).toBe("due");
    f.setAuto({ paused: true });
    expect((await states(f)).get("m_a")).toBeUndefined();
    f.setAuto({ quietStart: hm(NOW - 3_600_000), quietEnd: hm(NOW + 3_600_000), dailyLimit: 1 });
    await otherAuto(f, "other1");
    expect((await states(f)).get("m_a")).toBe("due");
    f.setAuto({});
    await f.db.insert(s.autoRule).values({
      id: "ar_p",
      orgId: "o1",
      eventId: "e_o1",
      config: JSON.stringify(DEFAULT_AUTO_CONFIG),
      paused: true,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect((await states(f)).get("m_a")).toBeUndefined();
    f.raw.exec(`UPDATE auto_rule SET paused = 0 WHERE id = 'ar_p'`);
    expect((await states(f)).get("m_a")).toBe("due");
    f.raw.exec(`DELETE FROM channel_connection WHERE org_id = 'o1'`);
    expect((await states(f)).get("m_a")).toBeUndefined();
  });
});

describe("a newer message that never left does not cancel the retry", () => {
  const later = (f: Fx, id: string, o: { state: string; sentAt?: number | null; errorCode?: string | null }) =>
    f.db.insert(s.message).values({
      id,
      orgId: "o1",
      eventId: "e_o1",
      guestId: "g_a",
      direction: "out",
      channel: "whatsapp",
      kind: "reminder",
      provider: "fake",
      dedupeKey: `reminder:whatsapp:g_a:${id}`,
      state: o.state,
      errorCode: o.errorCode ?? null,
      sentAt: o.sentAt ?? null,
      failedAt: o.state === "failed" ? NOW - 3_600_000 : null,
      createdAt: NOW - 2 * 3_600_000,
    });

  it("a reminder failed before the provider (no sent_at): the invitation's retry still goes, once", async () => {
    const f = await fixture();
    await f.addHeld("a");
    await later(f, "rem1", { state: "failed", errorCode: "platform_limit" });
    expect((await f.run()).queued).toBe(1);
    await f.deliver();
    expect(f.sends()).toBe(1);
    expect(f.retryOf("a")?.state).toBe("sent");
  });

  it("a reminder that reached WhatsApp, even one that failed there later, still stands in for it", async () => {
    for (const o of [
      { state: "sent", sentAt: NOW - 2 * 3_600_000 },
      { state: "failed", sentAt: NOW - 2 * 3_600_000, errorCode: WA_HELD },
    ]) {
      const f = await fixture();
      await f.addHeld("a");
      await later(f, "rem1", o);
      expect((await f.run()).queued).toBe(0);
      expect(f.retryOf("a")).toBeUndefined();
    }
  });
});

describe("INV-5: a held retry never lands on an event closed while the run picks it", () => {
  for (const status of ["closed", "archived"])
    it(`the event ${status} between the run's read of candidates and its insert: no retry, nothing queued, nothing sent after a reopen`, async () => {
      const f = await fixture();
      await f.addHeld("a");
      f.hooks.beforeBatch = () => f.raw.exec(`UPDATE event SET status = '${status}' WHERE id = 'e_o1'`);
      expect((await f.run()).queued).toBe(0);
      expect(f.retryOf("a")).toBeUndefined();
      expect(f.jobs).toEqual([]);
      f.raw.exec(`UPDATE event SET status = 'active' WHERE id = 'e_o1'`);
      await f.deliver();
      expect(f.sends()).toBe(0);
    });
});
