import { useSyncExternalStore } from "react";

const guestIds = new Set<string>();
const watchers = new Set<() => void>();
const tellWatchers = () => watchers.forEach((tell) => tell());
const watch = (tell: () => void) => {
  watchers.add(tell);
  return () => {
    watchers.delete(tell);
  };
};

export const savesInFlight = {
  has: (guestId: string) => guestIds.has(guestId),
  begin(guestId: string) {
    guestIds.add(guestId);
    tellWatchers();
  },
  end(guestId: string) {
    guestIds.delete(guestId);
    tellWatchers();
  },
};

export function useSaveInFlight(guests: Readonly<Record<string, unknown>> | undefined): boolean {
  const anyOfTheseGuests = () => guests !== undefined && [...guestIds].some((id) => id in guests);
  return useSyncExternalStore(watch, anyOfTheseGuests, anyOfTheseGuests);
}
