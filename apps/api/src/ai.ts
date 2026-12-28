import Anthropic from "@anthropic-ai/sdk";
import { and, eq, gt, gte, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import { assistantBudget, maskContacts, monthWindow, type Budget } from "@protocol/domain";

import type { DB } from "./context.ts";

const MODEL = "claude-opus-5-5";
const DAILY_CAP = 40;
const USD_PER_INPUT_TOKEN = 4 / 1_000_000;
const USD_PER_OUTPUT_TOKEN = 20 / 1_000_000;
const USD_PER_WEB_SEARCH = 0.01;
const MAX_PROPOSALS = 15;
const MAX_STORED_SOURCE_URL_LENGTH = 2000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type Proposal = {
  honorific: string;
  name: string;
  position: string;
  entity: string;
  sourceUrl: string;
  sourceTitle: string;
  sourceDate: string;
};

export class AiError extends Error {
  constructor(
    public code: "assistant_off" | "assistant_not_configured" | "daily_cap" | "monthly_cap" | "refused" | "no_answer" | "upstream",
  ) {
    super(code);
  }
}

function samePage(a: string, b: string): boolean {
  try {
    const x = new URL(a),
      y = new URL(b);
    const path = (u: URL) => u.pathname.replace(/\/+$/, "") || "/";
    return x.protocol === y.protocol && x.host.toLowerCase() === y.host.toLowerCase() && path(x) === path(y) && x.search === y.search;
  } catch {
    return false;
  }
}

const proposeTool = {
  name: "propose_guests",
  description:
    "Return the people you found for the protocol team. Call it once, after searching. Only people named in the search results; each with the exact source page URL.",
  strict: true,
  input_schema: {
    type: "object" as const,
    additionalProperties: false,
    required: ["summary", "people"],
    properties: {
      summary: { type: "string", description: "One short Arabic sentence on what was found and how current the sources are." },
      people: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["honorific", "name", "position", "entity", "sourceUrl", "sourceTitle", "sourceDate"],
          properties: {
            honorific: { type: "string", description: "Arabic honorific such as معالي، سعادة، الدكتور، الأستاذ؛ empty if unknown." },
            name: { type: "string", description: "Full name in Arabic as the source writes it (or its usual Arabic spelling)." },
            position: { type: "string", description: "Position in Arabic." },
            entity: { type: "string", description: "Body or company in Arabic." },
            sourceUrl: { type: "string", description: "The search result URL that names this person." },
            sourceTitle: { type: "string" },
            sourceDate: { type: "string", description: "Publication or update date shown by the source, YYYY-MM-DD if known, else empty." },
          },
        },
      },
    },
  },
};

const SYSTEM = `You help a protocol team prepare an event's guest list in Saudi Arabia.
Search the public web for the people the user asks about and propose them as guests.
Rules:
- Propose only real people named in your search results. Every person needs the exact URL of the result that names them.
- Prefer official and recent sources (government sites, official announcements, reputable news). Say in the summary how current they are.
- Do not return phone numbers or emails; the team adds contact details itself.
- Write names, honorifics and positions in Arabic.
- At most 15 people.
- You have at most 5 searches. Plan them: one broad search for an official list first, then fill the gaps.
- If the searches run out before you cover everything, still propose the people your searches did find, and say in the summary what is missing.
- When you are done searching, call propose_guests once with your answer. If nothing reliable was found, call it with an empty list.`;

const UNFINISHED_CALL_RESERVED_FOR_MS = 10 * 60 * 1000;

export async function monthBudget(
  db: DB,
  orgId: string,
  now = Date.now(),
  exceptId?: string,
): Promise<Budget & { requests: number; from: number }> {
  const { from, to } = monthWindow(now);
  const inMonth = and(eq(s.assistantRequest.orgId, orgId), gte(s.assistantRequest.createdAt, from), lt(s.assistantRequest.createdAt, to));
  const [[spent], [running], [b]] = await Promise.all([
    db
      .select({ micros: sql<number>`coalesce(sum(${s.assistantRequest.costMicros}), 0)`, n: sql<number>`count(*)` })
      .from(s.assistantRequest)
      .where(and(inMonth, isNotNull(s.assistantRequest.costMicros))),
    db
      .select({ n: sql<number>`count(*)` })
      .from(s.assistantRequest)
      .where(
        and(
          inMonth,
          isNull(s.assistantRequest.costMicros),
          gt(s.assistantRequest.createdAt, now - UNFINISHED_CALL_RESERVED_FOR_MS),
          exceptId ? ne(s.assistantRequest.id, exceptId) : undefined,
        ),
      ),
    db.select({ cap: s.branding.assistantCapMicros }).from(s.branding).where(eq(s.branding.orgId, orgId)),
  ]);
  const budget = assistantBudget({ capMicros: b?.cap, spentMicros: Number(spent?.micros ?? 0), running: Number(running?.n ?? 0) });
  return { ...budget, requests: Number(spent?.n ?? 0), from };
}

export async function findGuests(opts: {
  db: DB;
  apiKey: string | undefined;
  orgId: string;
  userId: string;
  eventId: string | null;
  request: string;
}): Promise<{ requestId: string; summary: string; proposals: Proposal[]; costUsd: number }> {
  const { db, orgId } = opts;
  const [b] = await db.select({ on: s.branding.assistantEnabled }).from(s.branding).where(eq(s.branding.orgId, orgId));
  if (!b?.on) throw new AiError("assistant_off");
  if (!opts.apiKey) throw new AiError("assistant_not_configured");

  const request = maskContacts(opts.request).slice(0, 600);
  const requestId = crypto.randomUUID();
  await db
    .insert(s.assistantRequest)
    .values({ id: requestId, orgId, eventId: opts.eventId, userId: opts.userId, kind: "find_guests", request });
  const since = Date.now() - DAY_MS;
  const [used] = await db
    .select({ n: sql<number>`count(*)` })
    .from(s.assistantRequest)
    .where(and(eq(s.assistantRequest.orgId, orgId), eq(s.assistantRequest.kind, "find_guests"), gt(s.assistantRequest.createdAt, since)));
  if ((used?.n ?? 0) > DAILY_CAP) {
    await db.delete(s.assistantRequest).where(eq(s.assistantRequest.id, requestId));
    throw new AiError("daily_cap");
  }
  if (!(await monthBudget(db, orgId, Date.now(), requestId)).allowed) {
    await db.delete(s.assistantRequest).where(eq(s.assistantRequest.id, requestId));
    throw new AiError("monthly_cap");
  }

  const client = new Anthropic({ apiKey: opts.apiKey, maxRetries: 1, timeout: 150_000 });
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: `الطلب: ${request}` }];
  let inTok = 0,
    outTok = 0,
    searches = 0;
  const resultUrls: string[] = [];
  let answer: { summary: string; people: Proposal[] } | null = null;
  const cost = () => inTok * USD_PER_INPUT_TOKEN + outTok * USD_PER_OUTPUT_TOKEN + searches * USD_PER_WEB_SEARCH;
  const fail = async (code: AiError["code"]) => {
    await db
      .update(s.assistantRequest)
      .set({ proposals: JSON.stringify({ error: code }), costMicros: Math.round(cost() * 1_000_000) })
      .where(eq(s.assistantRequest.id, requestId));
    return new AiError(code);
  };

  try {
    for (let turn = 0; turn < 4 && !answer; turn++) {
      const res = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 8000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" },
        system: SYSTEM,
        tools: [
          { type: "web_search_20260209", name: "web_search", max_uses: 5, user_location: { type: "approximate", country: "SA" } },
          proposeTool,
        ],
        messages,
      } as unknown as Anthropic.Beta.MessageCreateParamsNonStreaming);
      inTok += res.usage.input_tokens;
      outTok += res.usage.output_tokens;
      searches += res.usage.server_tool_use?.web_search_requests ?? 0;
      for (const block of res.content) {
        if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
          for (const r of block.content) if (r.type === "web_search_result") resultUrls.push(r.url);
        }
        if (block.type === "tool_use" && block.name === "propose_guests") answer = block.input as typeof answer;
      }
      if (res.stop_reason === "refusal") throw await fail("refused");
      if (answer) break;
      if (res.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
    }
  } catch (e) {
    if (e instanceof AiError) throw e;
    const err = e as { name?: string; status?: number };
    console.error("assistant upstream", err?.name ?? "Error", err?.status ?? "-");
    throw await fail("upstream");
  }
  const final = answer as { summary: string; people: Proposal[] } | null;
  if (!final) throw await fail("no_answer");

  const proposals = (Array.isArray(final.people) ? final.people : [])
    .filter((p: Proposal) => p && typeof p.name === "string" && p.name.trim() && /^https?:\/\//.test(p.sourceUrl ?? ""))
    .flatMap((p: Proposal) => {
      const found = resultUrls.find((u) => samePage(u, p.sourceUrl));
      return found && found.length <= MAX_STORED_SOURCE_URL_LENGTH ? [{ ...p, sourceUrl: found }] : [];
    })
    .slice(0, MAX_PROPOSALS)
    .map((p: Proposal): Proposal => ({
      honorific: maskContacts(String(p.honorific ?? "")).slice(0, 80),
      name: maskContacts(String(p.name)).slice(0, 200),
      position: maskContacts(String(p.position ?? "")).slice(0, 200),
      entity: maskContacts(String(p.entity ?? "")).slice(0, 200),
      sourceUrl: String(p.sourceUrl),
      sourceTitle: maskContacts(String(p.sourceTitle ?? "")).slice(0, 200),
      sourceDate: /^\d{4}(-\d{2}(-\d{2})?)?$/.test(String(p.sourceDate ?? "")) ? String(p.sourceDate) : "",
    }));

  const costUsd = cost();
  const summary = maskContacts(String(final.summary ?? "")).slice(0, 500);
  await db
    .update(s.assistantRequest)
    .set({ proposals: JSON.stringify({ summary, proposals }), costMicros: Math.round(costUsd * 1_000_000) })
    .where(eq(s.assistantRequest.id, requestId));
  return { requestId, summary, proposals, costUsd };
}
