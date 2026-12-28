import { createContext, createElement, useContext, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { loadWords, type WordsUnit } from "./strings.ts";

let leftAt = -Infinity;
if (typeof window !== "undefined") window.addEventListener("beforeunload", () => (leftAt = performance.now()));
const LEAVING_MS = 1000;

export const ScreenWait = createContext<ReactNode>(null);

export type Screen<C> = C & { load: () => void };

export function screen<K extends string, M extends Record<K, ComponentType<never>>>(
  load: () => Promise<M>,
  name: K,
  words: readonly WordsUnit[] = [],
): Screen<M[K]> {
  let code: { Component?: ComponentType<object>; error?: unknown } | null = null;
  let opened = false;
  const watchers = new Set<() => void>();
  const watch = (w: () => void) => {
    watchers.add(w);
    return () => void watchers.delete(w);
  };
  const again = () => {
    code = null;
    watchers.forEach((w) => w());
  };
  const start = () => {
    if (code) return;
    code = {};
    void Promise.all([load(), loadWords(words)])
      .then(
        ([module]) => (code = { Component: module[name] as ComponentType<object> }),
        (error: unknown) => {
          if (performance.now() - leftAt < LEAVING_MS) return void setTimeout(again, LEAVING_MS);
          code = opened ? { error: error ?? new Error("screen not loaded") } : null;
        },
      )
      .then(() => watchers.forEach((w) => w()));
  };
  function Screen(props: object) {
    opened = true;
    start();
    const read = () => code;
    const now = useSyncExternalStore(watch, read, read);
    const wait = useContext(ScreenWait);
    if (now?.error !== undefined) throw now.error;
    return now?.Component ? createElement(now.Component, props) : wait;
  }
  return Object.assign(Screen as ComponentType<never> as M[K], { load: start });
}
