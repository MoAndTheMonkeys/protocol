import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { photoUrl } from "../src/routes/seating/placeReads.ts";
import { setup } from "./seatingApp.ts";
import { migratedDb } from "./standInD1.ts";

const UPLOADED_AT = 1_800_000_000_123;

function world() {
  const x = setup();
  x.raw.exec(`INSERT INTO person (id, org_id, name, name_key, created_at, updated_at) VALUES ('p1', 'o1', 'ضيف 1', 'ضيف 1', 1, 1)`);
  x.raw.exec(
    `INSERT INTO person_photo (person_id, org_id, r2_key, content_type, size, uploaded_at) VALUES ('p1', 'o1', 'k', 'image/png', 1, ${UPLOADED_AT})`,
  );
  x.raw.exec(`UPDATE guest SET person_id = 'p1' WHERE id = 'g1'`);
  return x;
}
const photos = (rows: object[]) =>
  Object.fromEntries((rows as { guestId: string; photoUrl: string | null }[]).map((r) => [r.guestId, r.photoUrl]));

describe("a guest's photo on the seating board and the door list", () => {
  it("carries the time it was uploaded, and a guest with no photo carries none", async () => {
    const x = world();
    const hall = await x.tablesHall(1, 6);
    await x.place(hall.zones[0]!.id, "g1");
    await x.place(hall.zones[0]!.id, "g2");
    const shown = { g1: `/api/people/p1/photo?v=${UPLOADED_AT}`, g2: null };
    expect(photos((await x.call("GET", "/seating")).body.places)).toEqual(shown);
    expect(photos((await x.call("GET", `/door?hallId=${hall.id}`)).body.entries)).toEqual(shown);
  });

  it("shows on the door list for a guest who has no seat yet", async () => {
    const x = world();
    const hall = await x.tablesHall(1, 6);
    expect(photos((await x.call("GET", `/door?hallId=${hall.id}`)).body.noSeat)).toMatchObject({
      g1: `/api/people/p1/photo?v=${UPLOADED_AT}`,
      g2: null,
    });
  });

  it("is nothing for a person whose photo is not there", () => {
    expect(photoUrl({ personId: "p1", photoAt: null })).toBeNull();
  });
});

describe("the stand-in database", () => {
  it("refuses a batch whose answer has two columns of one name, which D1 would fold into one", async () => {
    const { db } = migratedDb();
    const folded = db
      .select({ guest: s.guest.updatedAt, placed: s.placement.updatedAt })
      .from(s.guest)
      .innerJoin(s.placement, eq(s.placement.guestId, s.guest.id));
    await expect(db.batch([folded])).rejects.toThrow(/two columns named updated_at/);
  });
});
