import type { DoorEntry } from "../src/lib/seating.ts";

export const entry = (guestId: string, seats: number, arrived: number, extra: Partial<DoorEntry> = {}): DoorEntry => ({
  guestId,
  honorific: null,
  name: `ضيف ${guestId}`,
  position: null,
  typeId: null,
  zoneId: null,
  zoneName: null,
  zoneNameEn: null,
  seatNos: [],
  seats,
  last4: null,
  photoUrl: null,
  arrival: arrived ? { guestId, seats: arrived, at: 1, version: 1 } : null,
  ...extra,
});
