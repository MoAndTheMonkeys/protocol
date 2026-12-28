import { Hono } from "hono";
import * as s from "@protocol/db";
import { applySetupChange, cleanStatusWords, STANDARD_STATUS_WORDS, STANDARD_STATUS_WORDS_EN } from "@protocol/domain";
import { allow, type AppEnv } from "../../context.ts";
import { settingsOf } from "../../library.ts";
import { jsonBody } from "../routeHelpers.ts";

export const settings = new Hono<AppEnv>();

settings.put("/settings", allow("library.manage"), async (c) => {
  const { db, orgId } = c.var;
  const b = await jsonBody(c);
  const cur = await settingsOf(db, orgId);
  let words = cur.statusWords;
  if ("statusWords" in b) {
    const res = cleanStatusWords(b.statusWords, STANDARD_STATUS_WORDS, STANDARD_STATUS_WORDS_EN);
    if (!res.ok) return c.json({ error: res.error }, 400);
    words = res.words;
  }
  const tentativeOn = "tentativeOn" in b ? Boolean(b.tentativeOn) : cur.tentativeOn;
  const t = Date.now();
  await db
    .insert(s.orgSettings)
    .values({ orgId, statusWords: JSON.stringify(words), tentativeOn, setup: JSON.stringify(cur.setup), updatedAt: t })
    .onConflictDoUpdate({ target: s.orgSettings.orgId, set: { statusWords: JSON.stringify(words), tentativeOn, updatedAt: t } });
  return c.json({ settings: { ...cur, statusWords: words, tentativeOn } });
});

settings.post("/settings/setup", allow("library.manage"), async (c) => {
  const { db, orgId } = c.var;
  const cur = await settingsOf(db, orgId);
  const res = applySetupChange(cur.setup, await jsonBody(c));
  if (!res.ok) return c.json({ error: res.error }, 400);
  const t = Date.now();
  await db
    .insert(s.orgSettings)
    .values({
      orgId,
      statusWords: JSON.stringify(cur.statusWords),
      tentativeOn: cur.tentativeOn,
      setup: JSON.stringify(res.setup),
      updatedAt: t,
    })
    .onConflictDoUpdate({ target: s.orgSettings.orgId, set: { setup: JSON.stringify(res.setup), updatedAt: t } });
  return c.json({ setup: res.setup });
});
