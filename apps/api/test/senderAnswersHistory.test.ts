import { describe, expect, it } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import * as s from "@protocol/db";
import type { DB } from "../src/context.ts";
import { planGuests } from "../src/routes/sender/answerPlan.ts";
import { addGuests, answersSetup, EV, ORG } from "./answersFixture.ts";
import type { Ran } from "./standInD1.ts";

async function factsFromEveryStatusChangeNewestFirst(db: DB) {
  const changes = await db
    .select({ guestId: s.activity.guestId, at: s.activity.at, userName: s.activity.userName, via: s.activity.via })
    .from(s.activity)
    .where(and(eq(s.activity.orgId, ORG), eq(s.activity.eventId, EV), eq(s.activity.action, "update"), eq(s.activity.field, "status")))
    .orderBy(desc(s.activity.at));
  const last = new Map<string, (typeof changes)[number]>();
  for (const ch of changes) if (ch.guestId && !last.has(ch.guestId)) last.set(ch.guestId, ch);
  return last;
}

describe("the plan reads each guest's latest status change only", () => {
  function history() {
    const ran: Ran[] = [];
    const fixture = answersSetup(ran);
    const { raw } = fixture;
    addGuests(raw, 60);
    addGuests(raw, 5, "ev_side", ORG, "side");
    addGuests(raw, 5, "ev_other", "org_other", "other");
    raw.exec(`UPDATE guest SET deleted_at = 5 WHERE id IN ('g59', 'g60')`);
    const line =
      raw.prepare(`INSERT INTO activity (id, org_id, event_id, guest_id, user_id, user_name, action, field, old_value, new_value, via, at)
      VALUES (?, ?, ?, ?, 'u', ?, ?, ?, 'not_called', 'confirmed', ?, ?)`);
    let id = 0;
    const add = (
      orgId: string,
      eventId: string,
      guestId: string | null,
      action: string,
      field: string | null,
      by: string,
      via: string | null,
      at: number,
    ) => line.run(`a${++id}`, orgId, eventId, guestId, by, action, field, via, at);
    raw.exec("BEGIN");
    for (let g = 1; g <= 60; g++) {
      const neverChanged = g % 10 === 0;
      if (neverChanged) continue;
      const changes = 1 + (g % 4);
      for (let k = 0; k < changes; k++) {
        const timedOutOfWriteOrder = 1000 * (((k + Math.floor(g / 4)) % changes) + 1) + g;
        add(ORG, EV, `g${g}`, "update", "status", `عضو ${k + 1}`, [null, "link", "sender", "whatsapp"][k]!, timedOutOfWriteOrder);
      }
      add(ORG, EV, `g${g}`, "update", "seats", "عضو آخر", null, 20000 + g);
      add(ORG, EV, `g${g}`, "needs_call", "unclear_answer", "عضو آخر", "sender", 20001 + g);
      add(ORG, "ev_side", `g${g}`, "update", "status", "حدث آخر", null, 30000 + g);
    }
    for (let g = 1; g <= 5; g++) add("org_other", "ev_other", `other${g}`, "update", "status", "جهة أخرى", null, 40000 + g);
    add(ORG, EV, null, "answers_import", "0", "عضو", "sender", 50000);
    raw.exec("COMMIT");
    return { ...fixture, ran };
  }

  it("gives the same statusChangedAt, By and Via as reading every change, on a history with several changes per guest", async () => {
    const { db } = history();
    const facts = await planGuests(db, ORG, EV);
    const reference = await factsFromEveryStatusChangeNewestFirst(db);
    expect(facts).toHaveLength(58);
    for (const g of facts) {
      const ch = reference.get(g.id);
      expect({ id: g.id, at: g.statusChangedAt, by: g.statusChangedBy, via: g.statusChangedVia }).toEqual({
        id: g.id,
        at: ch?.at ?? null,
        by: ch?.userName ?? null,
        via: ch?.via ?? null,
      });
    }
    expect(
      facts.filter((g) => g.statusChangedAt === null).map((g) => g.id),
      "guests never changed",
    ).toEqual(["g10", "g20", "g30", "g40", "g50"]);
    expect(new Set(facts.map((g) => g.statusChangedVia))).toEqual(new Set([null, "link", "sender", "whatsapp"]));
  });

  it("seeks each guest's latest change through activity_event_field_guest_idx, with no scan of the history", async () => {
    const { db, raw, ran } = history();
    ran.length = 0;
    await planGuests(db, ORG, EV);
    const read = ran.find((r) => /from activity h/.test(r.sql));
    expect(read).toBeDefined();
    const plan = (raw.prepare(`EXPLAIN QUERY PLAN ${read!.sql}`).all(...read!.params) as { detail: string }[]).map((r) => r.detail);
    expect(plan.join("\n")).toMatch(
      /SEARCH h USING INDEX activity_event_field_guest_idx \(event_id=\? AND action=\? AND field=\? AND guest_id=\?\)/,
    );
    expect(plan.join("\n")).not.toMatch(/SCAN (activity|h)\b/);
    expect(plan.join("\n")).not.toMatch(/TEMP B-TREE/);
  });
});
