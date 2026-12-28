CREATE TABLE `answer_token` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_id` text NOT NULL,
	`guest_id` text NOT NULL,
	`message_id` text,
	`token_hash` text NOT NULL,
	`seats_max` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`used_at` integer,
	`revoked_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`guest_id`) REFERENCES `guest`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `answer_token_hash_uq` ON `answer_token` (`token_hash`);--> statement-breakpoint
CREATE INDEX `answer_token_guest_idx` ON `answer_token` (`org_id`,`guest_id`);--> statement-breakpoint
CREATE TABLE `channel_connection` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`channel` text NOT NULL,
	`provider` text NOT NULL,
	`mode` text,
	`api_key_enc` text,
	`display_number` text,
	`sender_name` text,
	`hook_secret_hash` text,
	`webhook_set_at` integer,
	`connected_by` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `channel_connection_org_channel_uq` ON `channel_connection` (`org_id`,`channel`);--> statement-breakpoint
CREATE TABLE `consent` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_id` text NOT NULL,
	`user_id` text NOT NULL,
	`user_name` text,
	`wording` text NOT NULL,
	`at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `consent_event_idx` ON `consent` (`org_id`,`event_id`);--> statement-breakpoint
CREATE TABLE `do_not_message` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`key_kind` text NOT NULL,
	`key` text NOT NULL,
	`source` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `do_not_message_org_key_uq` ON `do_not_message` (`org_id`,`key_kind`,`key`);--> statement-breakpoint
CREATE TABLE `fake_outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`payload` text NOT NULL,
	`at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `fake_outbox_org_at_idx` ON `fake_outbox` (`org_id`,`at`);--> statement-breakpoint
CREATE TABLE `hit_counter` (
	`key` text PRIMARY KEY NOT NULL,
	`window_start` integer NOT NULL,
	`count` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `message` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_id` text,
	`guest_id` text,
	`direction` text DEFAULT 'out' NOT NULL,
	`channel` text NOT NULL,
	`kind` text NOT NULL,
	`provider` text,
	`ref` text,
	`dedupe_key` text,
	`to_key` text,
	`template` text,
	`provider_message_id` text,
	`state` text DEFAULT 'queued' NOT NULL,
	`error_code` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`body` text,
	`meaning` text,
	`created_by` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`claimed_at` integer,
	`sent_at` integer,
	`delivered_at` integer,
	`read_at` integer,
	`answered_at` integer,
	`failed_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`guest_id`) REFERENCES `guest`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `message_ref_uq` ON `message` (`ref`);--> statement-breakpoint
CREATE UNIQUE INDEX `message_org_dedupe_uq` ON `message` (`org_id`,`dedupe_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `message_org_provider_id_uq` ON `message` (`org_id`,`direction`,`provider_message_id`);--> statement-breakpoint
CREATE INDEX `message_event_guest_idx` ON `message` (`event_id`,`guest_id`);--> statement-breakpoint
CREATE INDEX `message_org_to_idx` ON `message` (`org_id`,`to_key`,`created_at`);--> statement-breakpoint
ALTER TABLE `activity` ADD `via` text;--> statement-breakpoint
ALTER TABLE `guest` ADD `needs_call_at` integer;