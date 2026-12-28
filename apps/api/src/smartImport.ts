import Anthropic from "@anthropic-ai/sdk";
import { and, asc, eq } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  checkMapAnswer,
  checkTidyAnswer,
  isSmartModel,
  mapTargets,
  isSectionRow,
  leaksContact,
  mapSchema,
  mapUserContent,
  MAP_SYSTEM,
  maskContacts,
  maskedCtx,
  smartCostMicros,
  splitHonorific,
  SMART_DEFAULT_MODEL,
  TIDY_BATCH,
  tidyColumns,
  tidySchema,
  tidyUserContent,
  TIDY_SYSTEM,
  withFiveRowsAtMost,
  normalizeArabic,
  type Layout,
  type Mapping,
  type SampleRow,
  type SmartCtx,
  type SmartModel,
  type TidyInputRow,
  type TidyRow,
} from "@protocol/domain";
import type { DB } from "./context.ts";
import { runsOnLoopback, type Env } from "./env.ts";
import { eventDetailsOf } from "./library.ts";
import { monthBudget } from "./ai.ts";
import { hit } from "./ratelimit.ts";

export type SmartErrorCode =
  "import_ai_off" | "not_configured" | "rate_limited" | "monthly_cap" | "timeout" | "refused" | "no_answer" | "upstream" | "bad_request";
export class SmartError extends Error {
  constructor(public code: SmartErrorCode) {
    super(code);
  }
}

const USER_CALLS = 40;
const USER_WINDOW_MS = 10 * 60 * 1000;
const MAP_TIMEOUT_MS = 45_000;
const TIDY_TIMEOUT_MS = 120_000;
const MAX_SAMPLE_ROWS = 15;
const MAX_COLUMNS = 40;
const MAX_CELL = 160;
const MAX_HEADER = 80;
const MAX_ROW_NUMBER = 100_000;
const MAP_MAX_TOKENS = 8000;
const TIDY_MAX_TOKENS = 16000;
const MIN_ROWS_TO_SPLIT = 10;

export const smartModel = (env: Env): SmartModel => (isSmartModel(env.SMART_IMPORT_MODEL) ? env.SMART_IMPORT_MODEL : SMART_DEFAULT_MODEL);

export function fakeModelAllowed(env: Pick<Env, "SMART_IMPORT_FAKE" | "BETTER_AUTH_URL">): boolean {
  return env.SMART_IMPORT_FAKE === "1" && runsOnLoopback(env);
}

async function smartCtxOf(db: DB, orgId: string, eventId: string): Promise<SmartCtx> {
  const [types, sessions, details] = await Promise.all([
    db
      .select({ name: s.guestType.name })
      .from(s.guestType)
      .where(and(eq(s.guestType.eventId, eventId), eq(s.guestType.orgId, orgId), eq(s.guestType.enabled, true)))
      .orderBy(asc(s.guestType.sort)),
    db
      .select({ name: s.eventSession.name })
      .from(s.eventSession)
      .where(and(eq(s.eventSession.eventId, eventId), eq(s.eventSession.orgId, orgId)))
      .orderBy(asc(s.eventSession.sort)),
    eventDetailsOf(db, orgId, eventId),
  ]);
  return {
    categories: [...new Set(types.map((t) => t.name))],
    sessions: [...new Set(sessions.map((x) => x.name))],
    details: details
      .filter((d) => d.show.import)
      .map((d) => ({ id: d.id, labelAr: d.labelAr, labelEn: d.labelEn, kind: d.kind, choices: d.choices })),
  };
}

const cell = (v: unknown) =>
  maskContacts(
    String(v ?? "")
      .replace(/\s+/g, " ")
      .trim(),
  ).slice(0, MAX_CELL);

export function cleanSample(body: unknown): { rows: SampleRow[]; width: number } | null {
  const rows = (body as { rows?: unknown })?.rows;
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_SAMPLE_ROWS) return null;
  const out: SampleRow[] = [];
  for (const r of rows as { r?: unknown; cells?: unknown }[]) {
    const n = Number(r?.r);
    if (!Number.isInteger(n) || n < 1 || n > MAX_ROW_NUMBER || !Array.isArray(r?.cells)) return null;
    out.push({ r: n, cells: (r.cells as unknown[]).slice(0, MAX_COLUMNS).map(cell) });
  }
  const width = Math.max(...out.map((r) => r.cells.length));
  return { rows: out.map((r) => ({ r: r.r, cells: Array.from({ length: width }, (_, i) => r.cells[i] ?? "") })), width };
}

export function cleanColumns(body: unknown, rows: TidyInputRow[], ctx: SmartCtx): Record<string, string> {
  const raw = (body as { columns?: unknown })?.columns;
  const targets = new Set<string>(mapTargets(ctx));
  const sent = new Set(rows.flatMap((r) => Object.keys(r.cells)));
  const out: Record<string, string> = {};
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, MAX_COLUMNS)) {
      const h = cell(k).slice(0, MAX_HEADER);
      if (sent.has(h) && typeof v === "string" && targets.has(v)) out[h] = v;
    }
  }
  return out;
}

export function cleanTidyRows(body: unknown): TidyInputRow[] | null {
  const rows = (body as { rows?: unknown })?.rows;
  if (!Array.isArray(rows) || !rows.length || rows.length > TIDY_BATCH) return null;
  const seen = new Set<number>();
  const out: TidyInputRow[] = [];
  for (const r of rows as { id?: unknown; section?: unknown; cells?: unknown }[]) {
    const id = Number(r?.id);
    if (!Number.isInteger(id) || id < 1 || seen.has(id) || !r?.cells || typeof r.cells !== "object") return null;
    seen.add(id);
    const cells: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.cells as Record<string, unknown>).slice(0, MAX_COLUMNS)) {
      const c = cell(v);
      if (c) cells[cell(k).slice(0, MAX_HEADER) || "?"] = c;
    }
    const section = r.section ? cell(r.section) : "";
    out.push({ id, ...(section ? { section } : {}), cells });
  }
  return out;
}

type Usage = { inTok: number; outTok: number; servedBy: string; ms: number };
type CallResult = Usage & { json: unknown };

const FEWEST_CHARACTERS_PER_TOKEN = 2;
const NO_USAGE: Usage = { inTok: 0, outTok: 0, servedBy: "", ms: 0 };

const usageIn = (e: unknown): Usage | undefined => (e as { usage?: Usage } | null)?.usage;

const bothUsages = (a: Usage, b: Usage): Usage => ({
  inTok: a.inTok + b.inTok,
  outTok: a.outTok + b.outTok,
  servedBy: a.servedBy || b.servedBy,
  ms: Math.max(a.ms, b.ms),
});

type Ask = { system: string; user: string; schema: object; maxTokens: number; timeoutMs: number };

const mostItCanUse = (model: SmartModel, ask: Ask): Usage => ({
  inTok: Math.ceil((ask.system.length + ask.user.length + JSON.stringify(ask.schema).length) / FEWEST_CHARACTERS_PER_TOKEN),
  outTok: ask.maxTokens,
  servedBy: model,
  ms: 0,
});

async function callModel(env: Env, model: SmartModel, ask: Ask): Promise<CallResult> {
  const { system, user, schema, maxTokens, timeoutMs } = ask;
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 0, timeout: timeoutMs });
  const params = {
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user" as const, content: user }],
    output_config: { effort: "low" as const, format: { type: "json_schema" as const, schema: schema as Record<string, unknown> } },
  };
  const t0 = Date.now();
  let res: {
    content: { type: string; text?: string }[];
    stop_reason: string | null;
    model: string;
    usage: { input_tokens: number; output_tokens: number };
  };
  try {
    res =
      model === "claude-haiku-5-5"
        ? await client.messages.create(params)
        : await client.beta.messages.create({
            ...params,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
          } as unknown as Anthropic.Beta.MessageCreateParamsNonStreaming);
  } catch (e) {
    if (e instanceof Anthropic.APIConnectionTimeoutError)
      throw Object.assign(new SmartError("timeout"), { usage: { ...mostItCanUse(model, ask), ms: Date.now() - t0 } });
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      console.error("smart import upstream auth", e.status);
      throw new SmartError("not_configured");
    }
    if (e instanceof Anthropic.APIError) {
      console.error("smart import upstream", e.name, e.status ?? "-");
      throw new SmartError("upstream");
    }
    console.error("smart import upstream", (e as { name?: string })?.name ?? "Error");
    throw new SmartError("upstream");
  }
  const ms = Date.now() - t0;
  const usage = { inTok: res.usage.input_tokens, outTok: res.usage.output_tokens, servedBy: res.model, ms };
  if (res.stop_reason === "refusal") throw Object.assign(new SmartError("refused"), { usage });
  if (res.stop_reason === "max_tokens") throw Object.assign(new SmartError("no_answer"), { usage, tooLong: true });
  if (res.stop_reason !== "end_turn") throw Object.assign(new SmartError("no_answer"), { usage });
  const text = res.content
    .filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("");
  try {
    return { json: JSON.parse(text), ...usage };
  } catch {
    throw Object.assign(new SmartError("no_answer"), { usage });
  }
}

function fakeTrigger(text: string): SmartErrorCode | "invent" | null {
  if (text.includes("FAKE_REFUSE")) return "refused";
  if (text.includes("FAKE_SLOW")) return "timeout";
  if (text.includes("FAKE_ERROR")) return "upstream";
  if (text.includes("FAKE_INVENT")) return "invent";
  return null;
}

const HEADER_GUESS: [RegExp, string][] = [
  [/^(م|#|s\/?n|no\.?)$/i, "ignore"],
  [/اسم|الضيف|name/i, "name"],
  [/لقب|title/i, "honorific"],
  [/منصب|المسمى|designation|position/i, "position"],
  [/جهة|organi[sz]ation|company/i, "entity"],
  [/جوال|هاتف|mobile|phone/i, "phone"],
  [/بريد|email/i, "email"],
  [/فئة|تصنيف|الدور|type|category/i, "type"],
  [/جلسة|العرض|session/i, "session"],
  [/عدد|مقاعد|pax|seats/i, "seats"],
  [/ملاحظ|remarks|notes/i, "notes"],
  [/حالة|الرد|status/i, "status"],
];

function fakeMap(sample: { rows: SampleRow[]; width: number }, ctx: SmartCtx): unknown {
  const header = sample.rows.reduce(
    (best, r) => (r.cells.filter(Boolean).length > best.cells.filter(Boolean).length ? r : best),
    sample.rows[0]!,
  );
  const used = new Set<string>();
  const columns = header.cells.map((h, col) => {
    const det = ctx.details.find(
      (d) => normalizeArabic(h).includes(normalizeArabic(d.labelAr)) || normalizeArabic(d.labelAr).includes(normalizeArabic(h)),
    );
    let target = det && h ? `detail:${det.id}` : (HEADER_GUESS.find(([re]) => re.test(h.trim()))?.[1] ?? "ignore");
    if (target !== "ignore" && used.has(target)) target = "ignore";
    used.add(target);
    const values = sample.rows.filter((r) => r.r > header.r).map((r) => r.cells[col] ?? "");
    const alsoHolds = target === "name" && values.some((v) => /\s[-/،]\s|،/.test(v)) ? ["honorific", "position"] : [];
    return { col, target, alsoHolds };
  });
  const sectionRows = sample.rows.some((r) => r.r > header.r && isSectionRow(r.cells));
  return { headerRow: header.r, columns, sectionRows, confidence: "medium" };
}

function fakeTidy(rows: TidyInputRow[], ctx: SmartCtx, invent: boolean): unknown {
  return {
    rows: rows.map((r) => {
      const vals = Object.entries(r.cells);
      const nameCell = vals.find(([k]) => /اسم|الضيف|name/i.test(k))?.[1] ?? vals[0]?.[1] ?? "";
      const catCell = vals.find(([k]) => /فئة|تصنيف|الدور|type|category/i.test(k))?.[1] ?? r.section ?? "";
      const category =
        ctx.categories.find(
          (c) =>
            catCell && (normalizeArabic(c).includes(normalizeArabic(catCell)) || normalizeArabic(catCell).includes(normalizeArabic(c))),
        ) ?? "";
      const notesCell = vals.find(([k]) => /ملاحظ|remarks|notes/i.test(k))?.[1] ?? "";
      const phoneNote = (vals.find(([k]) => /جوال|هاتف|mobile|phone/i.test(k))?.[1] ?? "")
        .replace(/\[phone\]/g, "")
        .replace(/[()\-/]/g, " ")
        .trim();
      if (!nameCell.trim()) return { id: r.id, people: [], unclear: true, reason: "no_name" };
      const [namePart, ...rest] = nameCell.split(/\s[-/]\s|،\s?/);
      const position = rest.join(" ").trim();
      const pairs = namePart!.split(/\s+و(?=(?:معالي|سعادة|الأستاذ|الدكتور|المهندس|أ\.|د\.))/).slice(0, 2);
      const people = pairs.map((p) => {
        const sp = splitHonorific(p.trim());
        return {
          honorific: sp.honorific,
          name: invent ? "اسم مختلق تماما" : sp.name,
          position,
          entity: "",
          category,
          session: "",
          seats: 0,
          notes: [notesCell, phoneNote].filter(Boolean).join("، "),
        };
      });
      return { id: r.id, people, unclear: people.length > 1, reason: people.length > 1 ? "two_people" : "" };
    }),
  };
}

type Who = { db: DB; env: Env; orgId: string; userId: string; eventId: string };

async function open(w: Who, kind: "import_map" | "import_tidy", request: string): Promise<{ requestId: string; fake: boolean }> {
  const [b] = await w.db.select({ on: s.branding.importAiEnabled }).from(s.branding).where(eq(s.branding.orgId, w.orgId));
  if (!b?.on) throw new SmartError("import_ai_off");
  const fake = fakeModelAllowed(w.env);
  if (!fake && !w.env.ANTHROPIC_API_KEY) throw new SmartError("not_configured");
  if (!(await hit(w.db, `smart-import:${w.orgId}:${w.userId}`, USER_CALLS, USER_WINDOW_MS))) throw new SmartError("rate_limited");
  const requestId = crypto.randomUUID();
  await w.db.insert(s.assistantRequest).values({ id: requestId, orgId: w.orgId, eventId: w.eventId, userId: w.userId, kind, request });
  if (!(await monthBudget(w.db, w.orgId, Date.now(), requestId)).allowed) {
    await w.db.delete(s.assistantRequest).where(eq(s.assistantRequest.id, requestId));
    throw new SmartError("monthly_cap");
  }
  return { requestId, fake };
}

async function capAllows(w: Who, requestId: string, model: SmartModel, usages: readonly Usage[]): Promise<boolean> {
  const { remainingMicros } = await monthBudget(w.db, w.orgId, Date.now(), requestId);
  return usages.reduce((sum, u) => sum + smartCostMicros(model, u.inTok, u.outTok), 0) <= remainingMicros;
}

async function close(db: DB, requestId: string, model: SmartModel, outcome: Record<string, unknown>, usage?: Partial<Usage>) {
  const costMicros = usage?.inTok !== undefined ? smartCostMicros(model, usage.inTok ?? 0, usage.outTok ?? 0) : 0;
  await db
    .update(s.assistantRequest)
    .set({
      proposals: JSON.stringify({
        model,
        servedBy: usage?.servedBy ?? null,
        ms: usage?.ms ?? null,
        inTok: usage?.inTok ?? 0,
        outTok: usage?.outTok ?? 0,
        ...outcome,
      }),
      costMicros,
    })
    .where(eq(s.assistantRequest.id, requestId));
  return costMicros;
}

async function guarded<T>(
  w: Who,
  requestId: string,
  model: SmartModel,
  run: () => Promise<{ value: T; usage: CallResult; outcome: Record<string, unknown> }>,
): Promise<{ value: T; costMicros: number }> {
  try {
    const r = await run();
    return { value: r.value, costMicros: await close(w.db, requestId, model, r.outcome, r.usage) };
  } catch (e) {
    const code = e instanceof SmartError ? e.code : "upstream";
    await close(w.db, requestId, model, { error: code }, usageIn(e));
    if (e instanceof SmartError) throw e;
    console.error("smart import", (e as { name?: string })?.name ?? "Error");
    throw new SmartError("upstream");
  }
}

export async function smartMap(
  w: Who,
  received: { rows: SampleRow[]; width: number },
): Promise<{ layout: Layout; costUsd: number; model: SmartModel }> {
  const sample = { ...received, rows: withFiveRowsAtMost(received.rows) };
  const model = smartModel(w.env);
  const ctx = await smartCtxOf(w.db, w.orgId, w.eventId);
  const { requestId, fake } = await open(w, "import_map", `map: ${sample.rows.length} rows, ${sample.width} columns`);
  const { value, costMicros } = await guarded(w, requestId, model, async () => {
    if (sample.rows.some((r) => r.cells.some(leaksContact))) throw new SmartError("bad_request");
    let usage: CallResult;
    if (fake) {
      const trig = fakeTrigger(JSON.stringify(sample.rows));
      if (trig && trig !== "invent") throw new SmartError(trig);
      usage = { json: fakeMap(sample, maskedCtx(ctx)), inTok: 1200, outTok: 300, servedBy: "fake", ms: 5 };
    } else {
      usage = await callModel(w.env, model, {
        system: MAP_SYSTEM,
        user: mapUserContent(sample, ctx),
        schema: mapSchema(ctx),
        maxTokens: MAP_MAX_TOKENS,
        timeoutMs: MAP_TIMEOUT_MS,
      });
    }
    const layout = checkMapAnswer(usage.json, sample, ctx);
    if (!layout) throw Object.assign(new SmartError("no_answer"), { usage });
    return {
      value: layout,
      usage,
      outcome: { columns: Object.keys(layout.columns).length, sectionRows: layout.sectionRows, confidence: layout.confidence },
    };
  });
  return { layout: value, costUsd: costMicros / 1e6, model };
}

export async function smartTidy(
  w: Who,
  rows: TidyInputRow[],
  body: unknown,
): Promise<{ rows: TidyRow[]; costUsd: number; model: SmartModel }> {
  const model = smartModel(w.env);
  const ctx = await smartCtxOf(w.db, w.orgId, w.eventId);
  const columns = cleanColumns(body, rows, ctx);
  const { requestId, fake } = await open(w, "import_tidy", `tidy: ${rows.length} rows`);
  const { value, costMicros } = await guarded(w, requestId, model, async () => {
    if (rows.some((r) => Object.values(r.cells).some(leaksContact) || leaksContact(r.section ?? ""))) throw new SmartError("bad_request");
    let usage: CallResult;
    if (fake) {
      const trig = fakeTrigger(JSON.stringify(rows));
      if (trig && trig !== "invent") throw new SmartError(trig);
      usage = {
        json: fakeTidy(rows, maskedCtx(ctx), trig === "invent"),
        inTok: 300 + rows.length * 60,
        outTok: rows.length * 70,
        servedBy: "fake",
        ms: 5,
      };
    } else {
      const askFor = (part: TidyInputRow[]): Ask => ({
        system: TIDY_SYSTEM,
        user: tidyUserContent(part, ctx, tidyColumns(part, columns as Mapping)),
        schema: tidySchema(ctx),
        maxTokens: TIDY_MAX_TOKENS,
        timeoutMs: TIDY_TIMEOUT_MS,
      });
      try {
        usage = await callModel(w.env, model, askFor(rows));
      } catch (e) {
        const first = usageIn(e) ?? NO_USAGE;
        if (!(e as { tooLong?: boolean }).tooLong || rows.length < MIN_ROWS_TO_SPLIT) throw e;
        const half = Math.ceil(rows.length / 2);
        const asks = [askFor(rows.slice(0, half)), askFor(rows.slice(half))] as const;
        if (!(await capAllows(w, requestId, model, [first, ...asks.map((ask) => mostItCanUse(model, ask))])))
          throw Object.assign(new SmartError("monthly_cap"), { usage: first });
        const [top, bottom] = await Promise.allSettled([callModel(w.env, model, asks[0]), callModel(w.env, model, asks[1])]);
        const usageOf = (part: PromiseSettledResult<CallResult>) =>
          part.status === "fulfilled" ? part.value : (usageIn(part.reason) ?? NO_USAGE);
        const halves = bothUsages(usageOf(top), usageOf(bottom));
        const whole = { ...bothUsages(first, halves), servedBy: halves.servedBy || first.servedBy, ms: first.ms + halves.ms };
        const failed = [top, bottom].find((part) => part.status === "rejected");
        if (failed) throw Object.assign(failed.reason as Error, { usage: whole });
        const answered = [top, bottom].flatMap((part) => (part.status === "fulfilled" ? [part.value.json] : []));
        usage = { ...whole, json: { rows: answered.flatMap((json) => (json as { rows?: unknown[] })?.rows ?? []) } };
      }
    }
    const checked = checkTidyAnswer(usage.json, rows, ctx);
    const outcome = {
      rows: rows.length,
      answered: checked.filter((r) => !r.noAnswer).length,
      split: checked.filter((r) => r.people.length === 2).length,
      unclear: checked.filter((r) => r.unclear).length,
      refusedByChecks: checked.reduce((n, r) => n + r.guards.filter((g) => g.startsWith("invented")).length, 0),
    };
    return { value: checked, usage, outcome };
  });
  return { rows: value, costUsd: costMicros / 1e6, model };
}
