const MAX_CAUSE_DEPTH = 6;

const D1_TRANSIENT_ERROR_TEXTS = [
  /D1 DB is overloaded/i,
  /Network connection lost/i,
  /caused object to be reset/i,
  /reset because its code was updated/i,
  /Replica disconnected from primary/i,
  /transient issue on remote node/i,
  /D1 DB .*(?:CPU time|memory) limit and was reset/i,
];

export function errorSays(err: unknown, re: RegExp): boolean {
  let e: unknown = err;
  for (let depth = 0; e && depth < MAX_CAUSE_DEPTH; depth++) {
    const msg = typeof e === "object" && e !== null && "message" in e ? String((e as { message: unknown }).message) : String(e);
    if (re.test(msg)) return true;
    e = typeof e === "object" && e !== null && "cause" in e ? (e as { cause: unknown }).cause : null;
  }
  return false;
}

export function isTransientDbError(err: unknown): boolean {
  return D1_TRANSIENT_ERROR_TEXTS.some((re) => errorSays(err, re));
}

export const RETRY_AFTER_S = 2;
