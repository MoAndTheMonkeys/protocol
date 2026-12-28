export type Kind = "patch" | "delete" | "restore";
export type HistoryModel = {
  version: number;
  deleted: boolean;
  lineCount: Readonly<Record<number, number>>;
  phase: Readonly<Record<string, "idle" | "read">>;
  seen: Readonly<Record<string, number>>;
  kind: Readonly<Record<string, Kind | "none">>;
};

export const Init = (actors: readonly string[]): HistoryModel => ({
  version: 1,
  deleted: false,
  lineCount: {},
  phase: Object.fromEntries(actors.map((a) => [a, "idle"])),
  seen: Object.fromEntries(actors.map((a) => [a, 0])),
  kind: Object.fromEntries(actors.map((a) => [a, "none"])),
});

const RouteAccepts = (m: HistoryModel, k: Kind) => (k === "restore" ? m.deleted : !m.deleted);

function BatchCondition(m: HistoryModel, a: string): boolean {
  if (m.version !== m.seen[a]) return false;
  const k = m.kind[a];
  return k === "patch" || (k === "delete" && !m.deleted) || (k === "restore" && m.deleted);
}

const Done = (m: HistoryModel, a: string): HistoryModel => ({
  ...m,
  phase: { ...m.phase, [a]: "idle" },
  seen: { ...m.seen, [a]: 0 },
  kind: { ...m.kind, [a]: "none" },
});

export function Read(m: HistoryModel, a: string, k: Kind): HistoryModel | null {
  if (m.phase[a] !== "idle" || !RouteAccepts(m, k)) return null;
  return { ...m, phase: { ...m.phase, [a]: "read" }, seen: { ...m.seen, [a]: m.version }, kind: { ...m.kind, [a]: k } };
}

export function Batch(m: HistoryModel, a: string, lines = 1): { model: HistoryModel; landed: boolean } | null {
  if (m.phase[a] !== "read") return null;
  if (!BatchCondition(m, a)) return { model: Done(m, a), landed: false };
  const k = m.kind[a];
  const landed: HistoryModel = {
    ...m,
    version: m.version + 1,
    deleted: k === "delete" ? true : k === "restore" ? false : m.deleted,
    lineCount: { ...m.lineCount, [m.seen[a]!]: (m.lineCount[m.seen[a]!] ?? 0) + lines },
  };
  return { model: Done(landed, a), landed: true };
}

export const OneLinePerLandedChange = (m: HistoryModel) =>
  Object.entries(m.lineCount).every(([v, n]) => (Number(v) < m.version ? n >= 1 : n === 0)) &&
  Array.from({ length: m.version - 1 }, (_, i) => i + 1).every((v) => (m.lineCount[v] ?? 0) >= 1);

export const lines = (m: HistoryModel) => Object.values(m.lineCount).reduce((n, x) => n + x, 0);
