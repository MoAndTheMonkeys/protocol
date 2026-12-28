export function omit<T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> {
  const rest = { ...value };
  for (const key of keys) delete rest[key];
  return rest;
}

export const jsonBody = async (c: { req: { json: <T>() => Promise<T> } }): Promise<Record<string, unknown>> =>
  (await c.req.json<Record<string, unknown> | null>().catch(() => null)) ?? {};

export const versionIn = (v: unknown, first = 1): number | null => (typeof v === "number" && Number.isInteger(v) && v >= first ? v : null);

export const asText = (v: unknown) => (v === null || v === undefined ? null : String(v));

export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const IMPORT_JOB_REFUSED = /NOT NULL constraint failed: import_job\.created_at/;

export const idsIn = (v: unknown, max = 60): string[] | null =>
  Array.isArray(v) && v.length <= max && v.every((x) => typeof x === "string" && x.length <= 80) ? [...new Set(v as string[])] : null;
