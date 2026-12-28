import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { invitation, organization, user } from "./auth-schema.ts";

const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;

export const branding = sqliteTable("branding", {
  orgId: text("org_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  nameAr: text("name_ar").notNull(),
  nameEn: text("name_en"),
  logo: text("logo"),
  primary: text("primary_color").notNull(),
  secondary: text("secondary_color").notNull(),
  assistantEnabled: integer("assistant_enabled", { mode: "boolean" }).notNull().default(false),
  assistantCapMicros: integer("assistant_cap_micros"),
  importAiEnabled: integer("import_ai_enabled", { mode: "boolean" }).notNull().default(false),
  updatedAt: integer("updated_at").notNull().default(now),
});

export const event = sqliteTable(
  "event",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en"),
    startsOn: text("starts_on"),
    venue: text("venue"),
    version: integer("version").notNull().default(1),
    status: text("status").notNull().default("active"),
    kindId: text("kind_id"),
    answerSessions: integer("answer_sessions", { mode: "boolean" }).notNull().default(false),
    isSample: integer("is_sample", { mode: "boolean" }).notNull().default(false),
    deletedAt: integer("deleted_at"),
    createdBy: text("created_by").references(() => user.id),
    createdAt: integer("created_at").notNull().default(now),
    updatedAt: integer("updated_at").notNull().default(now),
  },
  (t) => [index("event_org_idx").on(t.orgId)],
);

export const eventSession = sqliteTable(
  "event_session",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    startsAt: text("starts_at"),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [index("event_session_event_idx").on(t.eventId)],
);

export const guestCategory = sqliteTable(
  "guest_category",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nameEn: text("name_en"),
    color: text("color").notNull(),
    sort: integer("sort").notNull().default(0),
    archivedAt: integer("archived_at"),
    createdAt: integer("created_at").notNull().default(now),
    updatedAt: integer("updated_at").notNull().default(now),
  },
  (t) => [index("guest_category_org_idx").on(t.orgId)],
);

export const guestType = sqliteTable(
  "guest_type",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    categoryId: text("category_id"),
    name: text("name").notNull(),
    nameEn: text("name_en"),
    color: text("color").notNull(),
    sort: integer("sort").notNull().default(0),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  },
  (t) => [index("guest_type_event_idx").on(t.eventId), index("guest_type_category_idx").on(t.categoryId)],
);

export const eventKind = sqliteTable(
  "event_kind",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    key: text("key"),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en"),
    sessions: text("sessions").notNull().default("[]"),
    categories: text("categories").notNull().default("[]"),
    details: text("details").notNull().default("[]"),
    sort: integer("sort").notNull().default(0),
    archivedAt: integer("archived_at"),
    createdAt: integer("created_at").notNull().default(now),
    updatedAt: integer("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("event_kind_org_key_idx").on(t.orgId, t.key)],
);

export const guestDetail = sqliteTable(
  "guest_detail",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    labelAr: text("label_ar").notNull(),
    labelEn: text("label_en"),
    kind: text("kind").notNull(),
    choices: text("choices").notNull().default("[]"),
    required: integer("required", { mode: "boolean" }).notNull().default(false),
    showList: integer("show_list", { mode: "boolean" }).notNull().default(false),
    showFilter: integer("show_filter", { mode: "boolean" }).notNull().default(false),
    showImport: integer("show_import", { mode: "boolean" }).notNull().default(true),
    showReport: integer("show_report", { mode: "boolean" }).notNull().default(false),
    sort: integer("sort").notNull().default(0),
    archivedAt: integer("archived_at"),
    createdAt: integer("created_at").notNull().default(now),
    updatedAt: integer("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("guest_detail_org_key_idx").on(t.orgId, t.key)],
);

export const eventDetail = sqliteTable(
  "event_detail",
  {
    orgId: text("org_id").notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    detailId: text("detail_id")
      .notNull()
      .references(() => guestDetail.id, { onDelete: "cascade" }),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    sort: integer("sort").notNull().default(0),
    updatedAt: integer("updated_at").notNull().default(now),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.detailId] }),
    index("event_detail_org_idx").on(t.orgId),
    index("event_detail_detail_fk_idx").on(t.detailId),
  ],
);

export const orgSettings = sqliteTable("org_settings", {
  orgId: text("org_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  statusWords: text("status_words"),
  answerWords: text("answer_words"),
  auto: text("auto"),
  tentativeOn: integer("tentative_on", { mode: "boolean" }).notNull().default(true),
  setup: text("setup"),
  updatedAt: integer("updated_at").notNull().default(now),
});

export const person = sqliteTable(
  "person",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    honorific: text("honorific"),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    position: text("position"),
    entity: text("entity"),
    phone: text("phone"),
    phone2: text("phone2"),
    email: text("email"),
    stars: integer("stars").notNull().default(0),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    createdAt: integer("created_at").notNull().default(now),
    updatedAt: integer("updated_at").notNull().default(now),
    updatedBy: text("updated_by"),
  },
  (t) => [index("person_org_key_idx").on(t.orgId, t.nameKey), index("person_org_phone_idx").on(t.orgId, t.phone)],
);

export const guest = sqliteTable(
  "guest",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    honorific: text("honorific"),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    position: text("position"),
    entity: text("entity"),
    phone: text("phone"),
    email: text("email"),
    typeId: text("type_id"),
    status: text("status").notNull().default("not_called"),
    sessionId: text("session_id"),
    seats: integer("seats").notNull().default(1),
    stars: integer("stars").notNull().default(0),
    notes: text("notes"),
    details: text("details"),
    answerVia: text("answer_via"),
    importJobId: text("import_job_id"),
    version: integer("version").notNull().default(1),
    deletedAt: integer("deleted_at"),
    createdAt: integer("created_at").notNull().default(now),
    updatedAt: integer("updated_at").notNull().default(now),
    updatedBy: text("updated_by"),
    needsCallAt: integer("needs_call_at"),
    personId: text("person_id"),
  },
  (t) => [
    index("guest_event_updated_idx").on(t.eventId, t.updatedAt),
    index("guest_org_idx").on(t.orgId),
    index("guest_event_key_idx").on(t.eventId, t.nameKey),
    index("guest_person_idx").on(t.personId),
  ],
);

export const activity = sqliteTable(
  "activity",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    eventId: text("event_id").notNull(),
    guestId: text("guest_id"),
    userId: text("user_id"),
    userName: text("user_name"),
    action: text("action").notNull(),
    field: text("field"),
    oldValue: text("old_value"),
    newValue: text("new_value"),
    via: text("via"),
    at: integer("at").notNull().default(now),
  },
  (t) => [
    index("activity_event_at_idx").on(t.eventId, t.at),
    index("activity_event_field_guest_idx").on(t.eventId, t.action, t.field, t.guestId, t.at),
  ],
);

export const importJob = sqliteTable(
  "import_job",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    eventId: text("event_id").notNull(),
    fileName: text("file_name"),
    mapping: text("mapping"),
    summary: text("summary"),
    createdBy: text("created_by"),
    createdAt: integer("created_at").notNull().default(now),
    undoneAt: integer("undone_at"),
  },
  (t) => [index("import_job_event_idx").on(t.eventId)],
);

export const assistantRequest = sqliteTable("assistant_request", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  eventId: text("event_id"),
  userId: text("user_id"),
  kind: text("kind").notNull(),
  request: text("request").notNull(),
  proposals: text("proposals"),
  accepted: text("accepted"),
  costMicros: integer("cost_micros"),
  createdAt: integer("created_at").notNull().default(now),
});

export const signInFailure = sqliteTable("sign_in_failure", {
  key: text("key").primaryKey(),
  failures: integer("failures").notNull().default(0),
  lastAt: integer("last_at").notNull(),
});

export const supportThread = sqliteTable(
  "support_thread",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    lastFrom: text("last_from").notNull().default("user"),
    lastUserAt: integer("last_user_at"),
    userReadAt: integer("user_read_at"),
    staffReadAt: integer("staff_read_at"),
    createdAt: integer("created_at").notNull().default(now),
    updatedAt: integer("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("support_thread_org_user_idx").on(t.orgId, t.userId), index("support_thread_updated_idx").on(t.updatedAt)],
);

export const supportMessage = sqliteTable(
  "support_message",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => supportThread.id, { onDelete: "cascade" }),
    orgId: text("org_id").notNull(),
    sender: text("sender").notNull(),
    authorId: text("author_id"),
    authorName: text("author_name"),
    body: text("body").notNull(),
    topic: text("topic"),
    page: text("page"),
    appVersion: text("app_version"),
    screenshot: text("screenshot"),
    createdAt: integer("created_at").notNull().default(now),
  },
  (t) => [index("support_message_thread_idx").on(t.threadId, t.createdAt), index("support_message_org_idx").on(t.orgId)],
);

export const memberEventLimit = sqliteTable(
  "member_event_limit",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    updatedAt: integer("updated_at").notNull().default(now),
    updatedBy: text("updated_by"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] })],
);

export const memberEvent = sqliteTable(
  "member_event",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull().default(now),
    createdBy: text("created_by"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId, t.eventId] }), index("member_event_event_idx").on(t.eventId)],
);

export const invitationEventLimit = sqliteTable("invitation_event_limit", {
  invitationId: text("invitation_id")
    .primaryKey()
    .references(() => invitation.id, { onDelete: "cascade" }),
  orgId: text("org_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  eventIds: text("event_ids").notNull(),
  createdAt: integer("created_at").notNull().default(now),
});
