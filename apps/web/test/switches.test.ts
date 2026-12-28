import { describe, expect, it } from "vitest";
import { SwitchTaps } from "../src/lib/switches.ts";

function serverWritingOnlyWhatChangedFromBase(initial: string[]) {
  const on = new Set(initial);
  const calls: { body: { ids: string[]; base: string[] }; released: boolean; release: () => void }[] = [];
  let open = 0;
  let most = 0;
  const send = (body: { ids: string[]; base: string[] }) =>
    new Promise<void>((resolve, reject) => {
      open++;
      most = Math.max(most, open);
      const call = {
        body,
        released: false,
        release: () => {
          call.released = true;
          open--;
          if (body.ids.includes("FAIL")) return reject(new Error("offline"));
          for (const id of body.base) if (!body.ids.includes(id)) on.delete(id);
          for (const id of body.ids) if (!body.base.includes(id)) on.add(id);
          resolve();
        },
      };
      calls.push(call);
    });
  return { on, calls, send, most: () => most };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
async function answerAll(srv: ReturnType<typeof serverWritingOnlyWhatChangedFromBase>, until: Promise<unknown>) {
  let done = false;
  void until.finally(() => {
    done = true;
  });
  for (let i = 0; i < 200 && !done; i++) {
    await tick();
    srv.calls.find((c) => !c.released)?.release();
  }
}

function page(initial: string[]) {
  const srv = serverWritingOnlyWhatChangedFromBase(initial);
  let list = [...initial];
  const errors: unknown[] = [];
  const taps = new SwitchTaps({
    read: () => list,
    send: srv.send,
    changed: () => {},
    settled: async function screenReadsTheSavedListAgain(_id, _want, error) {
      if (error) errors.push(error);
      await tick();
      list = [...srv.on];
    },
  });
  return { srv, taps, errors, list: () => list };
}

describe("an event's switches tapped quickly", () => {
  it("a quick reversal of one switch ends as the last tap", async () => {
    const { srv, taps } = page([]);
    const first = taps.tap("A");
    expect(taps.shown("A")).toBe(true);
    const second = taps.tap("A");
    expect(taps.shown("A")).toBe(false);
    await answerAll(srv, Promise.allSettled([first, second]));
    expect(srv.on.has("A")).toBe(false);
    expect(taps.shown("A")).toBe(false);
  });

  it("sends one save at a time for a switch", async () => {
    const { srv, taps } = page([]);
    const all = Promise.allSettled([taps.tap("A"), taps.tap("A"), taps.tap("A")]);
    await answerAll(srv, all);
    expect(srv.most()).toBe(1);
    expect(srv.on.has("A")).toBe(true);
  });

  it("only the latest tap clears what the switch shows", async () => {
    const { srv, taps } = page([]);
    const first = taps.tap("A");
    const second = taps.tap("A");
    await tick();
    srv.calls[0]!.release();
    await first;
    for (let i = 0; i < 5; i++) await tick();
    expect(taps.shown("A")).toBe(false);
    await answerAll(srv, second);
    expect(taps.shown("A")).toBe(false);
  });

  it("taps on two switches both land", async () => {
    const { srv, taps } = page(["A", "B"]);
    await answerAll(srv, Promise.allSettled([taps.tap("A"), taps.tap("B")]));
    expect([...srv.on]).toEqual([]);
    expect(taps.shown("A") || taps.shown("B")).toBe(false);
  });

  it("a failed save says so and shows what is saved", async () => {
    const { srv, taps, errors } = page([]);
    await answerAll(srv, taps.tap("FAIL"));
    expect(errors.length).toBe(1);
    expect(taps.shown("FAIL")).toBe(false);
  });
});
