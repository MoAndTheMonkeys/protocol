import { afterEach, describe, expect, it, vi } from "vitest";
import * as s from "@protocol/db";
import { smartCostMicros, SMART_DEFAULT_MODEL, TIDY_SYSTEM } from "@protocol/domain";
import type { Env } from "../src/env.ts";
import { smartTidy } from "../src/smartImport.ts";
import { fakeFetch, json } from "./fakeFetch.ts";
import { migratedDb } from "./standInD1.ts";

const T = 1_800_000_000_000;
const ROWS = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, cells: { الاسم: `ضيف ${i}` } }));
const model = SMART_DEFAULT_MODEL;
const env = { ANTHROPIC_API_KEY: "unit-test-only", BETTER_AUTH_URL: "https://guests.example.com" } as Env;

const reply = (stop_reason: string, text: string, input_tokens: number, output_tokens: number) =>
  json(200, {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model,
    content: [{ type: "text", text }],
    stop_reason,
    usage: { input_tokens, output_tokens },
  });

async function spendOf(answers: (() => Response)[], capMicros?: number): Promise<number> {
  const { raw, db } = migratedDb();
  await db.insert(s.organization).values({ id: "o1", name: "جهة", slug: "o1", createdAt: new Date(T) });
  await db
    .insert(s.branding)
    .values({ orgId: "o1", nameAr: "جهة", primary: "#123456", secondary: "#654321", importAiEnabled: true, assistantCapMicros: capMicros });
  await db.insert(s.event).values({ id: "e1", orgId: "o1", nameAr: "حفل", createdAt: T, updatedAt: T });
  let i = 0;
  vi.stubGlobal("fetch", fakeFetch(() => answers[i++]!()).f);
  await expect(smartTidy({ db, env, orgId: "o1", userId: "u1", eventId: "e1" }, ROWS, {})).rejects.toThrow();
  expect(i).toBe(answers.length);
  return Number((raw.prepare("SELECT cost_micros AS n FROM assistant_request").get() as { n: number }).n);
}

afterEach(() => vi.unstubAllGlobals());

describe("money spent on a smart import that failed still counts toward the monthly limit", () => {
  it("counts the first answer and the half that worked when the other half fails", async () => {
    const spent = await spendOf([
      () => reply("max_tokens", "", 1000, 16000),
      () => reply("end_turn", '{"rows":[]}', 500, 2000),
      () => json(500, { type: "error", error: { type: "api_error", message: "down" } }),
    ]);
    expect(spent).toBe(smartCostMicros(model, 1500, 18000));
  });

  it("does not try the two halves when the month cannot pay for them", async () => {
    const enoughForOneCall = 900_000;
    const spent = await spendOf([() => reply("max_tokens", "", 1000, 16000)], enoughForOneCall);
    expect(spent).toBe(smartCostMicros(model, 1000, 16000));
  });

  it("counts the most a call can cost when no answer came in time", async () => {
    const spent = await spendOf([
      () => {
        throw new Error("request timed out");
      },
    ]);
    expect(spent).toBeGreaterThan(smartCostMicros(model, TIDY_SYSTEM.length / 2, 16000));
  });
});
