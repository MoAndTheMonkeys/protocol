import { describe, expect, it } from "vitest";
import { people } from "../src/routes/people.ts";
import { adminApp, jsonOrTextCaller } from "./adminApp.ts";
import { migratedDb } from "./standInD1.ts";

async function attendedAfter(arrivals: { event: string; guest: string; seats: number }[]) {
  const { raw, db } = migratedDb();
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'جهة', 'o1', 0);
    INSERT INTO person (id, org_id, name, name_key) VALUES ('p1', 'o1', 'شخص تجريبي', 'شخص تجريبي')`);
  for (const event of ["e1", "e2"])
    raw.exec(`INSERT INTO event (id, org_id, name_ar) VALUES ('${event}', 'o1', 'حفل');
      INSERT INTO guest (id, org_id, event_id, name, name_key, person_id) VALUES ('${event}-p1', 'o1', '${event}', 'شخص تجريبي', 'شخص تجريبي', 'p1');
      INSERT INTO guest (id, org_id, event_id, name, name_key) VALUES ('${event}-other', 'o1', '${event}', 'ضيف آخر', 'ضيف آخر')`);
  for (const a of arrivals)
    raw.exec(
      `INSERT INTO arrival (id, org_id, event_id, guest_id, session_key, seats) VALUES ('${a.guest}', 'o1', '${a.event}', '${a.guest}', '', ${a.seats})`,
    );
  const answer = await jsonOrTextCaller(adminApp(db).route("/api", people))("GET", "/api/people/p1");
  return (answer.body.counts as { attended: number | null }).attended;
}

describe("the person's page counts the events they came to", () => {
  it("counts an arrival marked at the door, and not one taken back", async () => {
    expect(await attendedAfter([{ event: "e1", guest: "e1-p1", seats: 2 }])).toBe(1);
    expect(
      await attendedAfter([
        { event: "e1", guest: "e1-p1", seats: 0 },
        { event: "e1", guest: "e1-other", seats: 1 },
      ]),
    ).toBe(0);
  });

  it("stays unknown when none of their events used the door", async () => {
    expect(await attendedAfter([])).toBeNull();
  });
});
