CREATE TABLE `auto_mark` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_id` text NOT NULL,
	`guest_id` text NOT NULL,
	`rule` text NOT NULL,
	`key` text NOT NULL,
	`reason` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`guest_id`) REFERENCES `guest`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `auto_mark_org_key_uq` ON `auto_mark` (`org_id`,`key`);--> statement-breakpoint
CREATE INDEX `auto_mark_event_idx` ON `auto_mark` (`org_id`,`event_id`,`at`);--> statement-breakpoint
CREATE TABLE `auto_rule` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_id` text NOT NULL,
	`config` text NOT NULL,
	`paused` integer DEFAULT false NOT NULL,
	`invite_since` integer,
	`consent_id` text,
	`consent_at` integer,
	`updated_by` text,
	`updated_by_name` text,
	`lease_until` integer,
	`last_run_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `auto_rule_org_event_uq` ON `auto_rule` (`org_id`,`event_id`);--> statement-breakpoint
ALTER TABLE `org_settings` ADD `auto` text;--> statement-breakpoint
ALTER TABLE `message` ADD `auto_rule` text;--> statement-breakpoint
ALTER TABLE `message` ADD `auto_step` text;--> statement-breakpoint
CREATE INDEX `message_org_auto_idx` ON `message` (`org_id`,`auto_rule`,`created_at`);