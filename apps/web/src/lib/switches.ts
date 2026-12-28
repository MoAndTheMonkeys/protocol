export type SwitchHooks = {
  read: () => readonly string[];
  send: (body: { ids: string[]; base: string[] }) => Promise<unknown>;
  changed: () => void;
  settled: (id: string, want: boolean, error: unknown) => Promise<void> | void;
};

export class SwitchTaps {
  private marks = new Map<string, boolean>();
  private count = new Map<string, number>();
  private queue = new Map<string, Promise<void>>();
  constructor(private readonly o: SwitchHooks) {}

  shown(id: string): boolean {
    return this.marks.get(id) ?? this.o.read().includes(id);
  }

  tap(id: string): Promise<void> {
    const want = !this.shown(id);
    const n = (this.count.get(id) ?? 0) + 1;
    this.count.set(id, n);
    this.marks.set(id, want);
    this.o.changed();
    const save = async () => {
      const shownNow = new Set([...this.o.read(), ...this.marks.keys()].filter((x) => x !== id && this.shown(x)));
      const base = [...shownNow, ...(want ? [] : [id])];
      const ids = [...shownNow, ...(want ? [id] : [])];
      let error: unknown = null;
      try {
        await this.o.send({ ids, base });
      } catch (e) {
        error = e ?? new Error("save failed");
      }
      const latest = this.count.get(id) === n;
      if (!latest) {
        if (error) await this.o.settled(id, want, error);
        return;
      }
      await this.o.settled(id, want, error);
      if (this.count.get(id) === n) {
        this.marks.delete(id);
        this.o.changed();
      }
    };
    const next = (this.queue.get(id) ?? Promise.resolve()).catch(() => undefined).then(save);
    this.queue.set(id, next);
    return next;
  }
}
