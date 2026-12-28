import type { InferSelectModel } from "drizzle-orm";
import type * as schema from "@protocol/db";
import { can, isStatus, readDetails, type Guest, type Role } from "@protocol/domain";

export type GuestRow = InferSelectModel<typeof schema.guest>;

const removedGuest = (row: GuestRow): Guest => ({
  id: row.id,
  eventId: row.eventId,
  honorific: null,
  name: "",
  position: null,
  entity: null,
  phone: null,
  email: null,
  typeId: null,
  status: "not_called",
  sessionId: null,
  seats: 0,
  stars: 0,
  notes: null,
  answerVia: null,
  details: {},
  version: row.version,
  deleted: true,
  updatedAt: row.updatedAt,
  updatedByName: null,
  needsCall: false,
});

export function toGuest(row: GuestRow, role: Role, reportDetails?: Set<string>, allotment?: number | null): Guest {
  const phones = can(role, "guest.readPhones");
  if (row.deletedAt !== null && !phones) return removedGuest(row);
  const all = readDetails(row.details);
  const details = phones ? all : Object.fromEntries(Object.entries(all).filter(([id]) => reportDetails?.has(id)));
  return {
    id: row.id,
    eventId: row.eventId,
    honorific: row.honorific,
    name: row.name,
    position: row.position,
    entity: row.entity,
    phone: phones ? row.phone : null,
    email: phones ? row.email : null,
    typeId: row.typeId,
    status: isStatus(row.status) ? row.status : "not_called",
    sessionId: row.sessionId,
    seats: row.seats,
    stars: row.stars,
    notes: phones ? row.notes : null,
    answerVia: row.answerVia,
    details,
    version: row.version,
    deleted: row.deletedAt !== null,
    updatedAt: row.updatedAt,
    updatedByName: phones ? row.updatedBy : null,
    needsCall: phones ? row.needsCallAt !== null : false,
    ...(phones && allotment !== undefined ? { allotment } : {}),
  };
}
