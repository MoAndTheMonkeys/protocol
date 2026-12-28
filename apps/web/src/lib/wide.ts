import { useSyncExternalStore } from "react";

export const MENU_COLUMN_MEDIA = "(min-width: 1024px)";

function subscribe(cb: () => void) {
  const media = window.matchMedia(MENU_COLUMN_MEDIA);
  media.addEventListener("change", cb);
  return () => media.removeEventListener("change", cb);
}

export const useWide = () =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia(MENU_COLUMN_MEDIA).matches,
    () => true,
  );
