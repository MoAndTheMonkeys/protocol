import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { organization } from "./auth-schema.ts";
import { event, guest } from "./app-schema.ts";

const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;

export const channelConnection = sqliteTable(
  "channel_connection",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    provider: text("provider").notNull(),
    mode: text("mode"),
    apiKeyEnc: text("api_key_enc"),
    displayNumber: text("display_number"),
    senderName: text("sender_name"),
    hookSecretHash: text("hook_secret_hash"),
    webhookSetAt: integer("webhook_set_at"),
    connectedBy: text("connected_by"),
    createdAt: integer("created_at").notNull().default(now),
    updatedAt: integer("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("channel_connection_org_channel_uq").on(t.orgId, t.channel)],
);

export const message = sqliteTable(
  "message",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    eventId: text("event_id").references(() => event.id, { onDelete: "cascade" }),
    guestId: text("guest_id").references(() => guest.id, { onDelete: "cascade" }),
    direction: text("direction").notNull().default("out"),
    channel: text("channel").notNull(),
    kind: text("kind").notNull(),
    provider: text("provider"),
    ref: text("ref"),
    dedupeKey: text("dedupe_key"),
    toKey: text("to_key"),
    template: text("template"),
    providerMessageId: text("provider_message_id"),
    state: text("state").notNull().default("queued"),
    errorCode: text("error_code"),
    attempts: integer("attempts").notNull().default(0),
    body: text("body"),
    meaning: text("meaning"),
    createdBy: text("created_by"),
    batchId: text("batch_id"),
    autoRule: text("auto_rule"),
    autoStep: text("auto_step"),
    createdAt: integer("created_at").notNull().default(now),
    claimedAt: integer("claimed_at"),
    sentAt: integer("sent_at"),
    deliveredAt: integer("delivered_at"),
    readAt: integer("read_at"),
    answeredAt: integer("answered_at"),
    failedAt: integer("failed_at"),
    linkStoppedAt: integer("link_stopped_at"),
  },
  (t) => [
    uniqueIndex("message_ref_uq").on(t.ref),
    uniqueIndex("message_org_dedupe_uq").on(t.orgId, t.dedupeKey),
    uniqueIndex("message_org_provider_id_uq").on(t.orgId, t.direction, t.providerMessageId),
    index("message_event_guest_idx").on(t.eventId, t.guestId),
    index("message_org_to_idx").on(t.orgId, t.toKey, t.createdAt),
    index("message_org_auto_idx").on(t.orgId, t.autoRule, t.createdAt),
    index("message_guest_fk_idx").on(t.guestId),
  ],
);

export const sendBatch = sqliteTable(
  "send_batch",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    kind: text("kind").notNull(),
    state: text("state").notNull().default("done"),
    runAt: integer("run_at"),
    guestIds: text("guest_ids"),
    template: text("template"),
    queued: integer("queued").notNull().default(0),
    skipped: integer("skipped").notNull().default(0),
    withdrawn: integer("withdrawn").notNull().default(0),
    errorCode: text("error_code"),
    createdBy: text("created_by"),
    createdById: text("created_by_id"),
    createdAt: integer("created_at").notNull().default(now),
    doneAt: integer("done_at"),
    claimedAt: integer("claimed_at"),
    handedOffAt: integer("handed_off_at"),
    handedOffBy: text("handed_off_by"),
  },
  (t) => [
    index("send_batch_event_idx").on(t.orgId, t.eventId, t.createdAt),
    index("send_batch_due_idx").on(t.state, t.runAt),
    index("send_batch_event_fk_idx").on(t.eventId),
  ],
);

export const answerToken = sqliteTable(
  "answer_token",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    guestId: text("guest_id")
      .notNull()
      .references(() => guest.id, { onDelete: "cascade" }),
    messageId: text("message_id"),
    tokenHash: text("token_hash").notNull(),
    seatsMax: integer("seats_max").notNull().default(1),
    createdAt: integer("created_at").notNull().default(now),
    usedAt: integer("used_at"),
    revokedAt: integer("revoked_at"),
  },
  (t) => [
    uniqueIndex("answer_token_hash_uq").on(t.tokenHash),
    index("answer_token_guest_idx").on(t.orgId, t.guestId),
    index("answer_token_guest_fk_idx").on(t.guestId),
    index("answer_token_event_fk_idx").on(t.eventId),
  ],
);

export const doNotMessage = sqliteTable(
  "do_not_message",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    keyKind: text("key_kind").notNull(),
    key: text("key").notNull(),
    source: text("source").notNull(),
    createdAt: integer("created_at").notNull().default(now),
  },
  (t) => [uniqueIndex("do_not_message_org_key_uq").on(t.orgId, t.keyKind, t.key)],
);

export const consent = sqliteTable(
  "consent",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    userName: text("user_name"),
    wording: text("wording").notNull(),
    at: integer("at").notNull().default(now),
  },
  (t) => [index("consent_event_idx").on(t.orgId, t.eventId), index("consent_event_fk_idx").on(t.eventId)],
);

export const hitCounter = sqliteTable(
  "hit_counter",
  {
    key: text("key").primaryKey(),
    windowStart: integer("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [index("hit_counter_window_idx").on(t.windowStart)],
);

export const fakeOutbox = sqliteTable(
  "fake_outbox",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    payload: text("payload").notNull(),
    at: integer("at").notNull().default(now),
  },
  (t) => [index("fake_outbox_org_at_idx").on(t.orgId, t.at)],
);

export const answerImport = sqliteTable(
  "answer_import",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    fileName: text("file_name"),
    mapping: text("mapping"),
    summary: text("summary"),
    createdBy: text("created_by"),
    createdByName: text("created_by_name"),
    createdAt: integer("created_at").notNull().default(now),
    undoneAt: integer("undone_at"),
  },
  (t) => [index("answer_import_event_idx").on(t.orgId, t.eventId, t.createdAt), index("answer_import_event_fk_idx").on(t.eventId)],
);

export const answerImportChange = sqliteTable(
  "answer_import_change",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    importId: text("import_id")
      .notNull()
      .references(() => answerImport.id, { onDelete: "cascade" }),
    guestId: text("guest_id")
      .notNull()
      .references(() => guest.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    oldStatus: text("old_status"),
    newStatus: text("new_status"),
    oldAnswerVia: text("old_answer_via"),
    versionAfter: integer("version_after"),
    flaggedAt: integer("flagged_at"),
    createdAt: integer("created_at").notNull().default(now),
  },
  (t) => [index("answer_import_change_import_idx").on(t.importId), index("answer_import_change_guest_fk_idx").on(t.guestId)],
);

export const autoRule = sqliteTable(
  "auto_rule",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    config: text("config").notNull(),
    paused: integer("paused", { mode: "boolean" }).notNull().default(false),
    inviteSince: integer("invite_since"),
    consentId: text("consent_id"),
    consentAt: integer("consent_at"),
    updatedBy: text("updated_by"),
    updatedByName: text("updated_by_name"),
    leaseUntil: integer("lease_until"),
    lastRunAt: integer("last_run_at"),
    createdAt: integer("created_at").notNull().default(now),
    updatedAt: integer("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("auto_rule_org_event_uq").on(t.orgId, t.eventId), index("auto_rule_event_fk_idx").on(t.eventId)],
);

export const autoMark = sqliteTable(
  "auto_mark",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    guestId: text("guest_id")
      .notNull()
      .references(() => guest.id, { onDelete: "cascade" }),
    rule: text("rule").notNull(),
    key: text("key").notNull(),
    reason: text("reason").notNull(),
    at: integer("at").notNull(),
  },
  (t) => [
    uniqueIndex("auto_mark_org_key_uq").on(t.orgId, t.key),
    index("auto_mark_event_idx").on(t.orgId, t.eventId, t.at),
    index("auto_mark_guest_fk_idx").on(t.guestId),
    index("auto_mark_event_fk_idx").on(t.eventId),
  ],
);
