import { collapseSpaces as cellText, latinDigits } from "./normalize.ts";

export const SMART_MODELS = ["claude-opus-5-5", "claude-haiku-5-5"] as const;
export type SmartModel = (typeof SMART_MODELS)[number];
export const SMART_DEFAULT_MODEL: SmartModel = "claude-opus-5-5";
export const SMART_PRICES: Record<SmartModel, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};
export const isSmartModel = (v: unknown): v is SmartModel => typeof v === "string" && (SMART_MODELS as readonly string[]).includes(v);

export const TIDY_BATCH = 100;
const MAX_CELL = 160;
const NUMBER_OF_NINE_DIGITS_OR_MORE = /\+?\p{N}(?:[^\p{Lu}\p{Ll}\p{Lt}\p{Lo}\p{N}]*\p{N}){8,}/gu;
const INVISIBLE_MARKS = /\p{Cf}/gu;
const EMAIL_IN_ANY_SCRIPT = /[\p{L}\p{M}\p{N}._%+-]+@[\p{L}\p{M}\p{N}-]+(\.[\p{L}\p{M}\p{N}-]+)+/gu;

export function smartCostMicros(model: SmartModel, inputTokens: number, outputTokens: number): number {
  const p = SMART_PRICES[model];
  return Math.round(inputTokens * p.input + outputTokens * p.output);
}

const visible = (text: string) => latinDigits(text).replace(INVISIBLE_MARKS, "");

export const maskContacts = (text: string): string =>
  visible(text).replace(EMAIL_IN_ANY_SCRIPT, "[email]").replace(NUMBER_OF_NINE_DIGITS_OR_MORE, "[phone]");

export const leaksContact = (text: string): boolean => maskContacts(text) !== visible(text);

export const masked = (v: unknown) => maskContacts(cellText(v)).slice(0, MAX_CELL);

export type SmartDetail = { id: string; labelAr: string; labelEn: string | null; kind: string; choices: string[] };
export type SmartCtx = { categories: string[]; sessions: string[]; details: SmartDetail[] };

const CHOICES_SENT = 20;
const maskedOnce = (names: readonly string[]) => [...new Set(names.map(masked))];

export const maskedCtx = (ctx: SmartCtx): SmartCtx => ({
  categories: maskedOnce(ctx.categories),
  sessions: maskedOnce(ctx.sessions),
  details: ctx.details.map((d) => ({
    ...d,
    labelAr: masked(d.labelAr),
    labelEn: d.labelEn && masked(d.labelEn),
    choices: maskedOnce(d.choices.slice(0, CHOICES_SENT)),
  })),
});

export function nameBehind(sent: unknown, names: readonly string[]): string {
  const behind = names.filter((n) => masked(n) === sent);
  return behind.length === 1 ? behind[0]! : "";
}
