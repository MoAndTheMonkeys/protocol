CREATE TABLE `send_batch` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_id` text NOT NULL,
	`channel` text NOT NULL,
	`kind` text NOT NULL,
	`state` text DEFAULT 'done' NOT NULL,
	`run_at` integer,
	`guest_ids` text,
	`template` text,
	`queued` integer DEFAULT 0 NOT NULL,
	`skipped` integer DEFAULT 0 NOT NULL,
	`error_code` text,
	`created_by` text,
	`created_by_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`done_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `send_batch_event_idx` ON `send_batch` (`org_id`,`event_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `send_batch_due_idx` ON `send_batch` (`state`,`run_at`);--> statement-breakpoint
ALTER TABLE `message` ADD `batch_id` text;--> statement-breakpoint
CREATE INDEX `hit_counter_window_idx` ON `hit_counter` (`window_start`);