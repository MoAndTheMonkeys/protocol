import type { Guest, GuestPatch } from "@protocol/domain";

export type SaveState =
  | { state: "saving" }
  | { state: "saved"; at: number }
  | { state: "failed"; changes: GuestPatch; base: Guest }
  | { state: "conflict"; current: Guest; mine: GuestPatch; base?: Guest }
  | { state: "closed"; changes: GuestPatch };

export const mergePatch = (a: GuestPatch | undefined, b: GuestPatch): GuestPatch => ({
  ...(a ?? {}),
  ...b,
  ...(a?.details || b.details ? { details: { ...(a?.details ?? {}), ...(b.details ?? {}) } } : {}),
});

function withoutPatch(a: GuestPatch, done: GuestPatch): GuestPatch | null {
  const kept = Object.entries(a).filter(([k]) => k !== "details" && !(k in done));
  const details = Object.entries(a.details ?? {}).filter(([id]) => !(id in (done.details ?? {})));
  if (!kept.length && !details.length) return null;
  return { ...Object.fromEntries(kept), ...(details.length ? { details: Object.fromEntries(details) } : {}) };
}

export function keepUnsaved(before: SaveState | undefined, done: GuestPatch, now: SaveState): SaveState {
  if (!before || before.state === "saving" || before.state === "saved" || now.state === "saving") return now;
  const left = withoutPatch(before.state === "conflict" ? before.mine : before.changes, done);
  if (!left) return now;
  if (now.state === "saved") return before.state === "conflict" ? { ...before, mine: left } : { ...before, changes: left };
  if (now.state === "closed") return { ...now, changes: mergePatch(left, now.changes) };
  const base = before.state === "closed" ? now.base : (before.base ?? now.base);
  if (now.state === "conflict") return { ...now, base, mine: mergePatch(left, now.mine) };
  const changes = mergePatch(left, now.changes);
  return before.state === "conflict" ? { ...before, mine: changes } : { ...now, base: base ?? now.base, changes };
}
