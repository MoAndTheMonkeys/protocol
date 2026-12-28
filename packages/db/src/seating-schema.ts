import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { event, guest, person } from "./app-schema.ts";

const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;

export const hall = sqliteTable(
  "hall",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nameEn: text("name_en"),
    seats: integer("seats").notNull(),
    tableWord: text("table_word"),
    tableWordEn: text("table_word_en"),
    tableNoLast: integer("table_no_last"),
    tableNumbered: integer("table_numbered", { mode: "boolean" }),
    sort: integer("sort").notNull().default(0),
    version: integer("version").notNull().default(1),
    createdAt: integer("created_at").notNull().default(now),
    updatedAt: integer("updated_at").notNull().default(now),
    updatedBy: text("updated_by"),
  },
  (t) => [index("hall_event_idx").on(t.eventId)],
);

export const zone = sqliteTable(
  "zone",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    hallId: text("hall_id")
      .notNull()
      .references(() => hall.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nameEn: text("name_en"),
    seats: integer("seats").notNull(),
    seatPrefix: text("seat_prefix"),
    seatFrom: integer("seat_from"),
    seatTo: integer("seat_to"),
    typeId: text("type_id"),
    tableNo: integer("table_no"),
    label: text("label"),
    nameKey: text("name_key"),
    sort: integer("sort").notNull().default(0),
    version: integer("version").notNull().default(1),
    createdAt: integer("created_at").notNull().default(now),
    updatedAt: integer("updated_at").notNull().default(now),
    updatedBy: text("updated_by"),
  },
  (t) => [
    index("zone_hall_idx").on(t.hallId),
    index("zone_event_idx").on(t.eventId),
    uniqueIndex("zone_hall_table_idx").on(t.hallId, t.tableNo),
    uniqueIndex("zone_hall_name_idx").on(t.hallId, t.nameKey),
  ],
);

export const placement = sqliteTable(
  "placement",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    guestId: text("guest_id")
      .notNull()
      .references(() => guest.id, { onDelete: "cascade" }),
    sessionKey: text("session_key").notNull(),
    hallId: text("hall_id"),
    zoneId: text("zone_id"),
    seatNos: text("seat_nos").notNull().default("[]"),
    version: integer("version").notNull().default(1),
    removedAt: integer("removed_at"),
    createdAt: integer("created_at").notNull().default(now),
    updatedAt: integer("updated_at").notNull().default(now),
    updatedBy: text("updated_by"),
  },
  (t) => [
    uniqueIndex("placement_guest_session_idx").on(t.guestId, t.sessionKey),
    index("placement_zone_idx").on(t.eventId, t.sessionKey, t.zoneId),
    index("placement_event_updated_idx").on(t.eventId, t.updatedAt),
  ],
);

export const zoneMove = sqliteTable("zone_move", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
});

export const zoneMovePlace = sqliteTable(
  "zone_move_place",
  {
    moveId: text("move_id").notNull(),
    orgId: text("org_id").notNull(),
    placementId: text("placement_id").notNull(),
    version: integer("version").notNull(),
    sessionKey: text("session_key").notNull(),
    seatNos: text("seat_nos").notNull(),
    seats: integer("seats").notNull(),
  },
  (t) => [primaryKey({ columns: [t.moveId, t.placementId] })],
);

export const arrival = sqliteTable(
  "arrival",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    guestId: text("guest_id")
      .notNull()
      .references(() => guest.id, { onDelete: "cascade" }),
    sessionKey: text("session_key").notNull(),
    seats: integer("seats").notNull().default(0),
    arrivedAt: integer("arrived_at"),
    version: integer("version").notNull().default(1),
    updatedAt: integer("updated_at").notNull().default(now),
    updatedBy: text("updated_by"),
  },
  (t) => [
    uniqueIndex("arrival_guest_session_idx").on(t.guestId, t.sessionKey),
    index("arrival_event_updated_idx").on(t.eventId, t.updatedAt),
  ],
);

export const personPhoto = sqliteTable("person_photo", {
  personId: text("person_id")
    .primaryKey()
    .references(() => person.id, { onDelete: "cascade" }),
  orgId: text("org_id").notNull(),
  r2Key: text("r2_key").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  uploadedBy: text("uploaded_by"),
  uploadedAt: integer("uploaded_at").notNull().default(now),
});

export const personPhotoCleanup = sqliteTable("person_photo_cleanup", {
  r2Key: text("r2_key").primaryKey().notNull(),
});

export const cardDesign = sqliteTable("card_design", {
  eventId: text("event_id")
    .primaryKey()
    .references(() => event.id, { onDelete: "cascade" }),
  orgId: text("org_id").notNull(),
  font: text("font").notNull().default("plex"),
  layout: text("layout").notNull(),
  backgroundKey: text("background_key"),
  backgroundType: text("background_type"),
  backgroundSize: integer("background_size"),
  backgroundAt: integer("background_at"),
  version: integer("version").notNull().default(1),
  updatedAt: integer("updated_at").notNull().default(now),
  updatedBy: text("updated_by"),
});
