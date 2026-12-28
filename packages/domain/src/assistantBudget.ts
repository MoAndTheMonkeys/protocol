import { RIYADH_OFFSET_MS } from "./riyadhTime.ts";

export const DEFAULT_MONTHLY_CAP_MICROS = 20_000_000;
export const RESERVE_MICROS = 500_000;

export function monthWindow(nowMs: number): { from: number; to: number } {
  const local = new Date(nowMs + RIYADH_OFFSET_MS);
  const from = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - RIYADH_OFFSET_MS;
  const to = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) - RIYADH_OFFSET_MS;
  return { from, to };
}

export type Budget = { capMicros: number; spentMicros: number; reservedMicros: number; remainingMicros: number; allowed: boolean };

export function assistantBudget(opts: { capMicros: number | null | undefined; spentMicros: number; running: number }): Budget {
  const capMicros =
    opts.capMicros === null || opts.capMicros === undefined || opts.capMicros < 0 ? DEFAULT_MONTHLY_CAP_MICROS : Math.floor(opts.capMicros);
  const spentMicros = Math.max(0, Math.floor(opts.spentMicros || 0));
  const reservedMicros = Math.max(0, opts.running) * RESERVE_MICROS;
  const remainingMicros = Math.max(0, capMicros - spentMicros - reservedMicros);
  return { capMicros, spentMicros, reservedMicros, remainingMicros, allowed: remainingMicros >= RESERVE_MICROS };
}

const MICROS_PER_CENT = 10_000;
const CENTS_PER_USD = 100;

export const microsToUsd = (micros: number) => Math.round(micros / MICROS_PER_CENT) / CENTS_PER_USD;
