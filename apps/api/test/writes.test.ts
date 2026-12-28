import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@protocol/db";
import type { DB } from "../src/context.ts";
import { batchOf, exists, guestAt, insertIf } from "../src/writes.ts";
import { isTransientDbError } from "../src/transient.ts";
import { migratedDb, type RawDb } from "./standInD1.ts";

function freshDb() {
  const { raw, db } = migratedDb();
  const now = Date.now();
  raw.exec("PRAGMA foreign_keys = OFF");
  raw.exec(
    `INSERT INTO guest (id, org_id, event_id, name, name_key, seats, version, created_at, updated_at) VALUES ('g1', 'o1', 'e1', 'ضيف', 'ضيف', 1, 1, ${now}, ${now})`,
  );
  return { raw, db };
}

function addSeat(db: DB, version: number, seats: number, lineId: string) {
  const at = guestAt("o1", "g1", version);
  return batchOf(db, [
    insertIf(
      db,
      s.activity,
      {
        id: lineId,
        orgId: "o1",
        eventId: "e1",
        guestId: "g1",
        userId: "u1",
        userName: "منسق",
        action: "update",
        field: "seats",
        oldValue: String(seats),
        newValue: String(seats + 1),
        at: Date.now(),
      },
      exists(s.guest, at),
    ),
    db
      .update(s.guest)
      .set({ seats: seats + 1, version: version + 1 })
      .where(at)
      .returning(),
  ]);
}

const lines = (raw: RawDb) =>
  raw.prepare("SELECT id, old_value, new_value FROM activity WHERE guest_id = 'g1' ORDER BY id").all() as {
    id: string;
    old_value: string;
    new_value: string;
  }[];
const guestRow = (raw: RawDb) =>
  raw.prepare("SELECT seats, version FROM guest WHERE id = 'g1'").get() as { seats: number; version: number };

describe("a guest change and its history line", () => {
  it("a change that lands has exactly its line", async () => {
    const { raw, db } = freshDb();
    const res = await addSeat(db, 1, 1, "a1");
    expect((res[res.length - 1] as unknown[]).length).toBe(1);
    expect(guestRow(raw)).toEqual({ seats: 2, version: 2 });
    expect(lines(raw)).toEqual([{ id: "a1", old_value: "1", new_value: "2" }]);
  });

  it("a stale change changes nothing and records nothing", async () => {
    const { raw, db } = freshDb();
    await addSeat(db, 1, 1, "a1");
    const versionThatIsGone = 1;
    const res = await addSeat(db, versionThatIsGone, 1, "a2");
    expect((res[res.length - 1] as unknown[]).length).toBe(0);
    expect(guestRow(raw)).toEqual({ seats: 2, version: 2 });
    expect(lines(raw).map((l) => l.id)).toEqual(["a1"]);
  });

  it("the guest having moved to the change's own new version by someone else's save records nothing", async () => {
    const { raw, db } = freshDb();
    const bothRead = 1;
    await addSeat(db, bothRead, 1, "a1");
    const res = await addSeat(db, bothRead, 1, "a2");
    expect((res[res.length - 1] as unknown[]).length).toBe(0);
    expect(lines(raw)).toHaveLength(1);
  });

  it("a batch that fails leaves neither the change nor its line", async () => {
    const { raw, db } = freshDb();
    await addSeat(db, 1, 1, "a1");
    const takenLineId = "a1";
    await expect(addSeat(db, 2, 2, takenLineId)).rejects.toThrow();
    expect(guestRow(raw)).toEqual({ seats: 2, version: 2 });
    expect(lines(raw)).toHaveLength(1);
  });

  it("a deleted guest is matched only when the change asks for one", async () => {
    const { raw, db } = freshDb();
    raw.exec("UPDATE guest SET deleted_at = 1 WHERE id = 'g1'");
    const live = guestAt("o1", "g1", 1, false);
    const [, rows] = await db.batch([
      insertIf(db, s.activity, { id: "d1", orgId: "o1", eventId: "e1", guestId: "g1", action: "delete", at: 1 }, exists(s.guest, live)),
      db.update(s.guest).set({ version: 2 }).where(live).returning(),
    ]);
    expect(rows).toHaveLength(0);
    expect(lines(raw)).toHaveLength(0);
    const [g] = await db.select({ v: s.guest.version }).from(s.guest).where(eq(s.guest.id, "g1"));
    expect(g?.v).toBe(1);
  });
});

describe("an insert on a condition fills the columns it is not given", () => {
  it("uses each column's default, as a plain insert would (the answer page's note)", async () => {
    const { raw, db } = freshDb();
    await batchOf(db, [
      insertIf(
        db,
        s.message,
        {
          id: "m1",
          orgId: "o1",
          eventId: "e1",
          guestId: "g1",
          direction: "in",
          channel: "link",
          kind: "reply",
          state: "received",
          body: "ملاحظة",
          meaning: "decline",
          createdAt: 5,
        },
        exists(s.guest, guestAt("o1", "g1", 1)),
      ),
    ]);
    const row = raw.prepare("SELECT * FROM message WHERE id = 'm1'").get() as Record<string, unknown>;
    expect(row.body).toBe("ملاحظة");
    expect(row.attempts).toBe(0);
  });
});

describe("D1's passing errors", () => {
  it("are found through the errors that wrap them", () => {
    const d1 = new Error("D1_ERROR: D1 DB is overloaded. Requests queued for too long.");
    const drizzleErr = Object.assign(new Error("Failed query: select 1\nparams: x"), { cause: d1 });
    const authErr = Object.assign(new Error("Failed to get session"), { cause: drizzleErr });
    expect(isTransientDbError(authErr)).toBe(true);
    expect(isTransientDbError(new Error("D1_ERROR: Network connection lost."))).toBe(true);
    expect(isTransientDbError(new Error("D1_ERROR: Internal error in D1 DB storage caused object to be reset."))).toBe(true);
  });
  it("leave real faults alone", () => {
    expect(isTransientDbError(new Error("D1_ERROR: UNIQUE constraint failed: activity.id"))).toBe(false);
    expect(isTransientDbError(new TypeError("x is undefined"))).toBe(false);
    expect(isTransientDbError(null)).toBe(false);
  });
});
