import { normalizeArabic } from "./normalize.ts";
import { STATUSES, type Status } from "./status.ts";
import type { Role } from "./permissions.ts";

export type StatusWords = Partial<Record<Status, string>>;

const MAX_STATUS_WORD_CHARS = 40;

export function cleanStatusWords(
  input: unknown,
  standard: Record<Status, string>,
  alsoStandard?: Record<Status, string>,
): { ok: true; words: StatusWords } | { ok: false; error: string } {
  if (input === null || input === undefined) return { ok: true, words: {} };
  if (typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "words_not_object" };
  const src = input as Record<string, unknown>;
  const words: StatusWords = {};
  for (const k of Object.keys(src)) if (!(STATUSES as readonly string[]).includes(k)) return { ok: false, error: `unknown_status:${k}` };
  for (const s of STATUSES) {
    const w = String(src[s] ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_STATUS_WORD_CHARS);
    if (
      w &&
      normalizeArabic(w) !== normalizeArabic(standard[s]) &&
      (!alsoStandard || normalizeArabic(w) !== normalizeArabic(alsoStandard[s]))
    )
      words[s] = w;
  }
  const all = STATUSES.map((s) => normalizeArabic(words[s] ?? standard[s]));
  if (new Set(all).size !== all.length) return { ok: false, error: "words_duplicate" };
  return { ok: true, words };
}

export const statusWord = (s: Status, words: StatusWords | null | undefined, standard: Record<Status, string>) => words?.[s] || standard[s];

export const SETUP_STEPS = ["look", "team", "event"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
export type StepState = "done" | "skipped";

export type SetupState = {
  wizard: StepState | null;
  steps: Partial<Record<SetupStep, StepState>>;
  hidden: boolean;
};

export const EMPTY_SETUP: SetupState = { wizard: null, steps: {}, hidden: false };

export type OrgSettings = { statusWords: StatusWords; tentativeOn: boolean; setup: SetupState };
export const DEFAULT_SETTINGS: OrgSettings = { statusWords: {}, tentativeOn: true, setup: EMPTY_SETUP };

export function readSetup(input: unknown): SetupState {
  if (!input || typeof input !== "object") return { ...EMPTY_SETUP, steps: {} };
  const s = input as Record<string, unknown>;
  const steps: SetupState["steps"] = {};
  const src = (s.steps && typeof s.steps === "object" ? s.steps : {}) as Record<string, unknown>;
  for (const k of SETUP_STEPS) if (src[k] === "done" || src[k] === "skipped") steps[k] = src[k] as StepState;
  return {
    wizard: s.wizard === "done" || s.wizard === "skipped" ? s.wizard : null,
    steps,
    hidden: Boolean(s.hidden),
  };
}

export function applySetupChange(cur: SetupState, change: unknown): { ok: true; setup: SetupState } | { ok: false; error: string } {
  if (!change || typeof change !== "object") return { ok: false, error: "change_not_object" };
  const c = change as Record<string, unknown>;
  const next: SetupState = { ...cur, steps: { ...cur.steps } };
  if ("step" in c) {
    if (!(SETUP_STEPS as readonly string[]).includes(String(c.step))) return { ok: false, error: "step_invalid" };
    if (c.state !== "done" && c.state !== "skipped" && c.state !== null) return { ok: false, error: "state_invalid" };
    const step = c.step as SetupStep;
    const doneStaysDone = c.state === "skipped" && next.steps[step] === "done";
    if (c.state === null) delete next.steps[step];
    else if (!doneStaysDone) next.steps[step] = c.state;
  }
  if ("wizard" in c) {
    if (c.wizard !== "done" && c.wizard !== "skipped") return { ok: false, error: "wizard_invalid" };
    next.wizard = c.wizard;
  }
  if ("hidden" in c) next.hidden = Boolean(c.hidden);
  return { ok: true, setup: next };
}

export function wizardDue(role: Role | null | undefined, setup: SetupState, eventCount: number): boolean {
  return role === "admin" && setup.wizard === null && eventCount === 0;
}

export function checklistOpen(setup: SetupState): boolean {
  return !setup.hidden && SETUP_STEPS.some((s) => setup.steps[s] !== "done");
}

export function setupProgress(setup: SetupState): { done: number; total: number; next: SetupStep | null } {
  const next = SETUP_STEPS.find((s) => !setup.steps[s]) ?? SETUP_STEPS.find((s) => setup.steps[s] === "skipped") ?? null;
  return { done: SETUP_STEPS.filter((s) => setup.steps[s] === "done").length, total: SETUP_STEPS.length, next };
}
