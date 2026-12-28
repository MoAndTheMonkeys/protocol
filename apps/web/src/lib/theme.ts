import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
const THEME_KEY = "protocol:theme";

const watchers = new Set<() => void>();
const watch = (w: () => void) => {
  watchers.add(w);
  return () => void watchers.delete(w);
};
const themeNow = (): Theme => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

export function setTheme(next: Theme): void {
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {}
  watchers.forEach((w) => w());
}

export const useTheme = (): Theme => useSyncExternalStore(watch, themeNow);
