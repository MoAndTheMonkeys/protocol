import { Hono } from "hono";
import { eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { cleanAnswerWords, readAnswerWords } from "@protocol/domain";
import { allow, type AppEnv } from "../../context.ts";
import { jsonBody } from "../routeHelpers.ts";

export const answerWords = new Hono<AppEnv>();

answerWords.get("/answer-words", allow("guest.import"), async (c) => {
  const [row] = await c.var.db.select({ words: s.orgSettings.answerWords }).from(s.orgSettings).where(eq(s.orgSettings.orgId, c.var.orgId));
  return c.json({ words: readAnswerWords(row?.words ?? null) });
});

answerWords.put("/answer-words", allow("library.manage"), async (c) => {
  const body = await jsonBody(c);
  const res = cleanAnswerWords(body.words);
  if (!res.ok) return c.json({ error: res.error }, 400);
  const json = JSON.stringify(res.words);
  await c.var.db
    .insert(s.orgSettings)
    .values({ orgId: c.var.orgId, answerWords: json, updatedAt: Date.now() })
    .onConflictDoUpdate({ target: s.orgSettings.orgId, set: { answerWords: json, updatedAt: Date.now() } });
  return c.json({ words: res.words });
});
