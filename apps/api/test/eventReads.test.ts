import { describe, expect, it } from "vitest";
import * as s from "@protocol/db";
import { EVENT_ITEM_READS, refusalOf } from "@protocol/domain";
import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { migratedDb } from "./standInD1.ts";
import { adminApp } from "./adminApp.ts";

const T = 1_800_000_000_000;

async function liveEventApp() {
  const { db } = migratedDb();
  await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) });
  await db.insert(s.event).values({ id: "e_live", orgId: "o1", nameAr: "حفل", startsOn: "2027-01-10", createdAt: T, updatedAt: T });
  return mountMemberRoutes(adminApp(db));
}

const UNDER_EVENT = /^\/events\/:[A-Za-z]+(\/.*)?$/;
const fill = (path: string, eventId: string) => path.replace(/^\/events\/:[A-Za-z]+/, `/events/${eventId}`).replace(/:[A-Za-z]+/g, "x1");
const itemOf = (path: string) => path.replace(/^\/events\/:[A-Za-z]+\/?/, "");

describe("every read under an event answers 404 only for the event itself", async () => {
  const app = await liveEventApp();
  const reads = [...new Set(app.routes.filter((r) => r.method === "GET" && UNDER_EVENT.test(r.path)).map((r) => r.path))];

  it("finds the event's reads the Worker mounts", () => {
    expect(reads.length).toBeGreaterThanOrEqual(15);
    expect(reads).toContain("/events/:eventId/arrivals/summary");
  });

  it("a live event within reach: no read answers 404 but those named as reading an item inside the event", async () => {
    const notFound: string[] = [];
    const noBindingsSoAPictureReadFailsWith500 = {};
    for (const r of reads) {
      if ((await app.request(fill(r, "e_live"), {}, noBindingsSoAPictureReadFailsWith500)).status === 404) notFound.push(itemOf(r));
    }
    expect(notFound.sort()).toEqual([...EVENT_ITEM_READS].sort());
  });

  it("the screens take each read's 404 for the event beyond reach, and an item read's 404 for nothing", () => {
    for (const r of reads) {
      const refusal = refusalOf({ path: `/api${fill(r, "e_live")}`, method: "GET", status: 404, code: "not_found" });
      expect([r, refusal]).toEqual([r, EVENT_ITEM_READS.includes(itemOf(r)) ? null : { event: "e_live" }]);
    }
  });
});
