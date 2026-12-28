import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { organization } from "./auth-schema.ts";
import { message } from "./invitations-schema.ts";

const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;

export const platformWhatsappOrg = sqliteTable("platform_whatsapp_org", {
  orgId: text("org_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  dailyLimit: integer("daily_limit").notNull().default(500),
  monthlyLimit: integer("monthly_limit").notNull().default(5000),
  updatedBy: text("updated_by"),
  updatedAt: integer("updated_at").notNull().default(now),
});

export const platformSend = sqliteTable(
  "platform_send",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    messageId: text("message_id").references(() => message.id, { onDelete: "set null" }),
    toKey: text("to_key").notNull(),
    provider: text("provider").notNull(),
    providerMessageId: text("provider_message_id"),
    category: text("category").notNull(),
    kind: text("kind").notNull(),
    state: text("state").notNull().default("sending"),
    createdAt: integer("created_at").notNull().default(now),
    deliveredAt: integer("delivered_at"),
    failedAt: integer("failed_at"),
  },
  (t) => [
    uniqueIndex("platform_send_provider_id_uq").on(t.providerMessageId),
    index("platform_send_to_idx").on(t.toKey, t.createdAt),
    index("platform_send_org_idx").on(t.orgId, t.createdAt),
    index("platform_send_message_fk_idx").on(t.messageId),
  ],
);

export const platformStop = sqliteTable("platform_stop", {
  key: text("key").primaryKey(),
  source: text("source").notNull(),
  createdAt: integer("created_at").notNull().default(now),
});

export const platformAlert = sqliteTable(
  "platform_alert",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    holds: integer("holds", { mode: "boolean" }).notNull().default(false),
    detail: text("detail"),
    createdAt: integer("created_at").notNull().default(now),
    resolvedAt: integer("resolved_at"),
    resolvedBy: text("resolved_by"),
  },
  (t) => [index("platform_alert_open_idx").on(t.resolvedAt, t.createdAt)],
);

export const platformUnrouted = sqliteTable(
  "platform_unrouted",
  {
    id: text("id").primaryKey(),
    providerMessageId: text("provider_message_id").notNull(),
    kind: text("kind").notNull(),
    reason: text("reason").notNull(),
    createdAt: integer("created_at").notNull().default(now),
  },
  (t) => [uniqueIndex("platform_unrouted_provider_id_uq").on(t.providerMessageId), index("platform_unrouted_at_idx").on(t.createdAt)],
);
