CREATE TABLE `answer_import` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_id` text NOT NULL,
	`file_name` text,
	`mapping` text,
	`summary` text,
	`created_by` text,
	`created_by_name` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`undone_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `answer_import_event_idx` ON `answer_import` (`org_id`,`event_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `answer_import_change` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`import_id` text NOT NULL,
	`guest_id` text NOT NULL,
	`kind` text NOT NULL,
	`old_status` text,
	`new_status` text,
	`old_answer_via` text,
	`version_after` integer,
	`flagged_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`import_id`) REFERENCES `answer_import`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`guest_id`) REFERENCES `guest`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `answer_import_change_import_idx` ON `answer_import_change` (`import_id`);--> statement-breakpoint
ALTER TABLE `org_settings` ADD `answer_words` text;