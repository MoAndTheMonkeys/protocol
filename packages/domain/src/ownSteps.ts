export type OwnSteps = {
  note(id: string, from: number, to: number): void;
  rebase(id: string, version: number): number;
};

export function createOwnSteps(): OwnSteps {
  const steps = new Map<string, Map<number, number>>();
  return {
    note(id, from, to) {
      if (to <= from) return;
      let m = steps.get(id);
      if (!m) steps.set(id, (m = new Map()));
      m.set(from, to);
    },
    rebase(id, version) {
      const m = steps.get(id);
      let v = version;
      while (m?.has(v)) v = m.get(v)!;
      return v;
    },
  };
}
