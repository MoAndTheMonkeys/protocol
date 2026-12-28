import { describe, expect, it } from "vitest";
import * as s from "@protocol/db";
import { settingsOf } from "../src/library.ts";
import { migratedDb } from "./standInD1.ts";

const T = 1_800_000_000_000;

describe("standard English status words saved from an English screen", () => {
  it("read as the standard words, keeping the admin's own", async () => {
    const { db } = migratedDb();
    await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) });
    const saved = {
      not_called: "Not called",
      no_answer: "No answer",
      confirmed: "Attending",
      declined: "Declined",
      tentative: "Tentative",
    };
    await db
      .insert(s.orgSettings)
      .values({ orgId: "o1", statusWords: JSON.stringify(saved), tentativeOn: true, setup: null, updatedAt: T });
    expect((await settingsOf(db, "o1")).statusWords).toEqual({ confirmed: "Attending" });
  });

  it("leave Arabic words as they were saved", async () => {
    const { db } = migratedDb();
    await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) });
    await db
      .insert(s.orgSettings)
      .values({ orgId: "o1", statusWords: JSON.stringify({ confirmed: "سيحضر" }), tentativeOn: false, setup: null, updatedAt: T });
    expect(await settingsOf(db, "o1")).toMatchObject({ statusWords: { confirmed: "سيحضر" }, tentativeOn: false });
  });
});
