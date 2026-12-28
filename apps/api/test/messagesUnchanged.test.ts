import { describe, expect, it } from "vitest";
import * as s from "@protocol/db";
import { DAY_MS, WA_HELD } from "@protocol/domain";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { adminApp } from "./adminApp.ts";
import { eventWithAQueue, NOW, PHONE_OF_THE_GUEST, TPL } from "./sendQueueWorld.ts";

type Answer = { version: string; unchanged?: true; messages?: { id: string; heldRetry: string | null }[]; doNotMessage?: string[] };

const SENT = {
  orgId: "o1",
  eventId: "e1",
  direction: "out",
  channel: "whatsapp",
  kind: "invitation",
  provider: "fake",
  template: JSON.stringify(TPL),
} as const;

async function world() {
  const w = await eventWithAQueue();
  const at = NOW - DAY_MS / 2;
  await w.db.insert(s.message).values([
    { ...SENT, id: "m1", guestId: "g1", state: "sent", dedupeKey: "a", createdAt: at, sentAt: at },
    { ...SENT, id: "held", guestId: "g1", state: "failed", errorCode: WA_HELD, dedupeKey: "b", createdAt: at + 1, failedAt: at + 2 },
  ]);
  const app = mountMemberRoutes(adminApp(w.db));
  const read = async (version?: string) => {
    const res = await app.request(`/events/e1/messages${version ? `?version=${version}` : ""}`, {}, w.env);
    return { status: res.status, body: (await res.json()) as Answer };
  };
  return { ...w, read };
}

const CHANGES: [what: string, write: string][] = [
  ["a state", "update message set state = 'delivered' where id = 'm1'"],
  ["an error code", "update message set error_code = 'x' where id = 'm1'"],
  ["the attempts", "update message set attempts = attempts + 1 where id = 'm1'"],
  ["the send it belongs to", "update message set batch_id = 'b1' where id = 'm1'"],
  ["the sent time", "update message set sent_at = sent_at + 1 where id = 'm1'"],
  ["the delivered time", "update message set delivered_at = 5 where id = 'm1'"],
  ["the read time", "update message set read_at = 5 where id = 'm1'"],
  ["the answered time", "update message set answered_at = 5 where id = 'm1'"],
  ["the failed time", "update message set failed_at = 5 where id = 'm1'"],
  ["a withdrawn message", "delete from message where id = 'm1'"],
  [
    "a new message",
    `insert into message (id, org_id, event_id, guest_id, channel, kind, created_at) values ('m2', 'o1', 'e1', 'g1', 'email', 'invitation', ${NOW})`,
  ],
  [
    "a new reply",
    `insert into message (id, org_id, event_id, guest_id, direction, channel, kind, created_at) values ('r1', 'o1', 'e1', 'g1', 'in', 'whatsapp', 'reply', ${NOW})`,
  ],
  ["a call wanted", `update guest set needs_call_at = ${NOW} where id = 'g2'`],
  ["a guest deleted", `update guest set deleted_at = ${NOW}, version = version + 1 where id = 'g1'`],
  ["a guest's new address", "update guest set email = 'other@check.example', version = version + 1 where id = 'g2'"],
  [
    "a number that asked to stop",
    `insert into do_not_message (id, org_id, key_kind, key, source, created_at) values ('d1', 'o1', 'email', 'g2@check.example', 'link', ${NOW})`,
  ],
  ["the event closed, which ends a promised retry", "update event set status = 'closed' where id = 'e1'"],
  ["the consent gone, which ends a promised retry", "delete from consent where id = 'k1'"],
  ["the guest's answer, which ends a promised retry", "update guest set status = 'confirmed' where id = 'g1'"],
  ["the organisation's pause, which ends a promised retry", `update org_settings set auto = '{"paused":true}' where org_id = 'o1'`],
];

describe("a messages poll that names the version it holds", () => {
  it("is answered in full to a client that names none, with the version added", async () => {
    const { read } = await world();
    const { body } = await read();
    expect(body.messages?.map((m) => [m.id, m.heldRetry])).toEqual([
      ["held", "due"],
      ["m1", null],
    ]);
    expect(body.version).toMatch(/^[0-9a-f]{32}\.[0-9a-f]{32}$/);
  });

  it("is told only that nothing changed while nothing did", async () => {
    const { read } = await world();
    const { version } = (await read()).body;
    expect((await read(version)).body).toEqual({ version, unchanged: true });
  });

  it("is answered in full for a version nobody gave", async () => {
    const { read } = await world();
    expect((await read("nonsense")).body.messages).toHaveLength(2);
  });

  it.each(CHANGES)("is answered in full after %s", async (_what, write) => {
    const { read, raw } = await world();
    const { version } = (await read()).body;
    raw.exec(write);
    const after = (await read(version)).body;
    expect(after.unchanged).toBeUndefined();
    expect(after).toEqual((await read()).body);
    expect(after.version).not.toBe(version);
  });

  it("answers 404 for a deleted event whatever version is named", async () => {
    const { read, raw } = await world();
    const { version } = (await read()).body;
    raw.exec(`update event set deleted_at = ${NOW} where id = 'e1'`);
    expect((await read(version)).status).toBe(404);
  });

  it("finds a guest on the do not message list by a number written another way", async () => {
    const { read, raw } = await world();
    raw.exec(
      `insert into do_not_message (id, org_id, key_kind, key, source, created_at) values ('d1', 'o1', 'phone', '966${PHONE_OF_THE_GUEST.slice(1)}', 'link', ${NOW})`,
    );
    expect((await read()).body.doNotMessage).toEqual(["g1"]);
  });

  it("never walks every message or guest of the organisation", async () => {
    const { read, raw, ran } = await world();
    ran.length = 0;
    await read((await read()).body.version);
    const steps = ran.flatMap(({ sql, params }) =>
      raw
        .prepare(`explain query plan ${sql}`)
        .all(...params)
        .map((step) => String(step.detail)),
    );
    expect(steps.some((step) => /^SEARCH (message|guest) /.test(step))).toBe(true);
    expect(steps.filter((step) => /^SCAN (message|guest)\b|^SEARCH (message|guest) .*\(org_id=\?\)$/.test(step))).toEqual([]);
  });
});
