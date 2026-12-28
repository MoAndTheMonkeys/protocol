export const rebaseDraft = <T extends Record<string, unknown>>(typed: T, was: T, now: T): T =>
  Object.fromEntries(Object.keys(now).map((k) => [k, typed[k] !== was[k] ? typed[k] : now[k]])) as T;

export const sameDraft = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);
