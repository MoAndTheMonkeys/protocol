import { eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { DAY_MS, DEFAULT_AUTO_CONFIG, riyadhDay, waNumber, type AutoConfig } from "@protocol/domain";
import type { Env, SendJob } from "../src/env.ts";
import { runAuto } from "../src/invitations/auto.ts";
import { dispatchDue } from "../src/invitations/sends.ts";
import { FAKE_TEMPLATES } from "../src/channels/fake.ts";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { adminApp } from "./adminApp.ts";
import { migratedDb, type Ran, type RawDb } from "./standInD1.ts";
import { processSend } from "../src/invitations/deliver.ts";
import { queueMessages } from "../src/invitations/queueMessages.ts";

export const NOW = Date.now();
const LOOPBACK_SO_THE_FAKE_CHANNEL_MAY_RUN = "http://127.0.0.1:8895";
export const TPL = FAKE_TEMPLATES[0]!;
const NO_QUIET_HOURS = { quietStart: "00:00", quietEnd: "00:00", dailyLimit: 2000, paused: false };
export const PHONE_OF_THE_GUEST = "0520997001";

export async function eventWithAQueue() {
  const ran: Ran[] = [];
  const { raw, db, hooks, binding } = migratedDb(ran);
  const jobs: SendJob[] = [];
  const env = {
    ENVIRONMENT: "staging",
    BETTER_AUTH_URL: LOOPBACK_SO_THE_FAKE_CHANNEL_MAY_RUN,
    SEND_QUEUE: {
      sendBatch: async (b: { body: SendJob }[]) => void jobs.push(...b.map((x) => x.body)),
      send: async (x: SendJob) => void jobs.push(x),
    },
  } as unknown as Env;
  const t = NOW - 5 * DAY_MS;
  await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(t) });
  await db.insert(s.orgSettings).values({ orgId: "o1", auto: JSON.stringify(NO_QUIET_HOURS) });
  await db
    .insert(s.channelConnection)
    .values({ id: "cc1", orgId: "o1", channel: "whatsapp", provider: "fake", displayNumber: "0520990000" });
  await db.insert(s.event).values({
    id: "e1",
    orgId: "o1",
    nameAr: "حفل التجربة",
    startsOn: riyadhDay(NOW + 10 * DAY_MS),
    venue: "قاعة",
    createdAt: t,
    updatedAt: t,
  });
  await db.insert(s.consent).values({ id: "k1", orgId: "o1", eventId: "e1", userId: "u1", userName: "فحص", wording: "موافقة", at: t });
  await db.insert(s.guest).values([
    { id: "g1", orgId: "o1", eventId: "e1", name: "ضيف أول", nameKey: "ضيف أول", phone: PHONE_OF_THE_GUEST, createdAt: t, updatedAt: t },
    {
      id: "g2",
      orgId: "o1",
      eventId: "e1",
      name: "ضيف ثان",
      nameKey: "ضيف ثان",
      email: "g2@check.example",
      createdAt: t,
      updatedAt: t,
    },
    { id: "g3", orgId: "o1", eventId: "e1", name: "ضيف ثالث", nameKey: "ضيف ثالث", createdAt: t, updatedAt: t },
  ]);
  const close = (status: string) => raw.exec(`UPDATE event SET status = '${status}' WHERE id = 'e1'`);
  const count = (q: string) => (raw.prepare(`SELECT count(*) AS n FROM ${q}`).get() as { n: number }).n;
  const guest = async (id: string) => (await db.select().from(s.guest).where(eq(s.guest.id, id)))[0]!;
  const inviteByHand = async () =>
    queueMessages(env, db, {
      orgId: "o1",
      eventId: "e1",
      channel: "whatsapp",
      kind: "invitation",
      guests: [await guest("g1")],
      template: TPL,
      provider: "fake",
      userName: "فحص",
    });
  const deliver = async () => {
    while (jobs.length) await processSend(env, db, jobs.shift()!);
  };
  return { raw, ran, db, hooks, binding, env, jobs, close, count, inviteByHand, deliver };
}

export const sentAnywhere = (raw: RawDb) => (raw.prepare("SELECT count(*) AS n FROM fake_outbox").get() as { n: number }).n;

export const PHONE_KEY_OF_THE_GUEST = waNumber(PHONE_OF_THE_GUEST)!;
export const MAIL_OF_THE_SECOND_GUEST = "g2@check.example";
export const INVITE_BY_EMAIL: AutoConfig = { ...DEFAULT_AUTO_CONFIG, invite: { on: true, channel: "email" } };
export const INVITE_BY_WHATSAPP: AutoConfig = { ...DEFAULT_AUTO_CONFIG, invite: { on: true, channel: "whatsapp" }, template: TPL };

type Held = { reason: string; count: number };
type Card = {
  paused: boolean;
  updatedAt: number | null;
  config: AutoConfig;
  preview: { blocked: string | null; next: { rule: string; count: number }[]; held: Held[] } | null;
  log: { messages: { guestId: string; rule: string; state: string }[] };
};
type SendAnswer = { queued?: number; skipped?: { guestId: string; reason: string }[]; scheduled?: { id: string; runAt: number } };
type SendsList = { sends: { id: string; state: string; queued: number; skipped: number; result: string | null }[] };
type Handed = { to?: string; channel?: string; result?: { ok: boolean } };

export async function teamWithAutomaticSending() {
  const f = await eventWithAQueue();
  await f.db.insert(s.channelConnection).values({ id: "cc2", orgId: "o1", channel: "email", provider: "fake" });
  const app = mountMemberRoutes(adminApp(f.db));
  const ask = async <T>(method: string, path: string, body?: unknown) => {
    const res = await app.request(
      path,
      { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) },
      f.env,
    );
    return { status: res.status, body: (await res.json()) as T & { error?: string } };
  };
  const card = async () => (await ask<Card>("GET", "/events/e1/auto")).body;
  const saveRules = async (config: AutoConfig, also: { paused?: boolean } = {}) =>
    ask<Card>("PUT", "/events/e1/auto", { config, base: (await card()).updatedAt, consent: true, inviteExisting: true, ...also });
  const pauseEvent = async (paused: boolean) => saveRules((await card()).config, { paused });
  const pauseOrganisation = (paused: boolean) => ask("PUT", "/auto/settings", { ...NO_QUIET_HOURS, paused });
  const turnRulesOff = () => ask<Card>("POST", "/events/e1/auto/off");
  const sendByHand = (kind: "invitation" | "reminder", channel: "whatsapp" | "email", guestIds: string[], runAt?: number) =>
    ask<SendAnswer>("POST", `/events/e1/${kind}s`, {
      channel,
      guestIds,
      ...(channel === "whatsapp" ? { template: { name: TPL.name, language: TPL.language } } : {}),
      ...(runAt === undefined ? {} : { runAt }),
    });
  const sends = async () => (await ask<SendsList>("GET", "/events/e1/sends")).body.sends;
  const cron = (now = Date.now()) => runAuto(f.env, f.db, now);
  const dispatchScheduled = (now: number) => dispatchDue(f.env, f.db, now);
  const loseTheQueueJobsLongAgo = () => {
    f.jobs.splice(0);
    f.raw.exec(`UPDATE message SET created_at = ${Date.now() - 20 * 60 * 1000} WHERE state = 'queued'`);
  };
  const handed = () =>
    (f.raw.prepare("SELECT payload FROM fake_outbox ORDER BY at, rowid").all() as { payload: string }[])
      .map((r) => JSON.parse(r.payload) as Handed)
      .filter((x) => x.to);
  const handedTo = (key: string, channel?: "whatsapp" | "email") =>
    handed().filter((x) => x.to === key && (!channel || x.channel === channel)).length;
  const addGuest = (id: string, contact: { phone?: string; email?: string }) =>
    f.db
      .insert(s.guest)
      .values({ id, orgId: "o1", eventId: "e1", name: `ضيف ${id}`, nameKey: `ضيف ${id}`, ...contact, createdAt: NOW, updatedAt: NOW });
  return {
    ...f,
    ask,
    card,
    saveRules,
    pauseEvent,
    pauseOrganisation,
    turnRulesOff,
    sendByHand,
    sends,
    cron,
    dispatchScheduled,
    loseTheQueueJobsLongAgo,
    handed,
    handedTo,
    addGuest,
  };
}
