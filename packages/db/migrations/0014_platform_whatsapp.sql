CREATE TABLE `platform_alert` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`holds` integer DEFAULT false NOT NULL,
	`detail` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`resolved_at` integer,
	`resolved_by` text
);
--> statement-breakpoint
CREATE INDEX `platform_alert_open_idx` ON `platform_alert` (`resolved_at`,`created_at`);--> statement-breakpoint
CREATE TABLE `platform_send` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`message_id` text,
	`to_key` text NOT NULL,
	`provider` text NOT NULL,
	`provider_message_id` text,
	`category` text NOT NULL,
	`kind` text NOT NULL,
	`state` text DEFAULT 'sending' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`delivered_at` integer,
	`failed_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `message`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `platform_send_provider_id_uq` ON `platform_send` (`provider_message_id`);--> statement-breakpoint
CREATE INDEX `platform_send_to_idx` ON `platform_send` (`to_key`,`created_at`);--> statement-breakpoint
CREATE INDEX `platform_send_org_idx` ON `platform_send` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `platform_stop` (
	`key` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `platform_unrouted` (
	`id` text PRIMARY KEY NOT NULL,
	`provider_message_id` text NOT NULL,
	`kind` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `platform_unrouted_provider_id_uq` ON `platform_unrouted` (`provider_message_id`);--> statement-breakpoint
CREATE INDEX `platform_unrouted_at_idx` ON `platform_unrouted` (`created_at`);--> statement-breakpoint
CREATE TABLE `platform_whatsapp_org` (
	`org_id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`daily_limit` integer DEFAULT 500 NOT NULL,
	`monthly_limit` integer DEFAULT 5000 NOT NULL,
	`updated_by` text,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
