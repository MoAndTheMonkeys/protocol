import { expect, it } from "vitest";
import * as s from "@protocol/db";
import { sendsOf } from "../src/invitations/sends.ts";
import { migratedDb } from "./standInD1.ts";

it("reports what the provider accepted after the send was queued", async () => {
  const { db } = migratedDb();
  const at = Date.now();
  const scope = { orgId: "org", eventId: "event" };
  await db.insert(s.organization).values({ id: scope.orgId, name: "Demo", slug: "demo", createdAt: new Date(at) });
  await db.insert(s.event).values({ id: scope.eventId, orgId: scope.orgId, nameAr: "تجربة", createdAt: at, updatedAt: at });
  const batch = { ...scope, channel: "email", kind: "invitation", state: "done", createdAt: at };
  await db.insert(s.sendBatch).values([
    { ...batch, id: "mixed", queued: 2 },
    { ...batch, id: "rejected", queued: 1 },
    { ...batch, id: "pending", queued: 2 },
    { ...batch, id: "accepted", queued: 1 },
    { ...batch, id: "retried", queued: 1 },
    { ...batch, id: "skipped", queued: 0, skipped: 1 },
    { ...batch, id: "export", channel: "outside", queued: 1 },
  ]);
  const message = { ...scope, direction: "out", channel: "email", kind: "invitation", createdAt: at };
  await db.insert(s.message).values([
    { ...message, id: "1", batchId: "mixed", state: "failed" },
    { ...message, id: "2", batchId: "mixed", state: "read" },
    { ...message, id: "3", batchId: "rejected", state: "failed" },
    { ...message, id: "4", batchId: "pending", state: "sending" },
    { ...message, id: "5", batchId: "pending", state: "failed" },
    { ...message, id: "6", batchId: "accepted", state: "sent" },
  ]);
  const history = Object.fromEntries(
    (await sendsOf(db, scope.orgId, scope.eventId)).map(({ id, result, failed }) => [id, { result, failed }]),
  );
  expect(history).toEqual({
    mixed: { result: "partial", failed: 1 },
    rejected: { result: "failed", failed: 1 },
    pending: { result: "sending", failed: 1 },
    accepted: { result: null, failed: 0 },
    retried: { result: "processed", failed: 0 },
    skipped: { result: "empty", failed: 0 },
    export: { result: null, failed: 0 },
  });
});
