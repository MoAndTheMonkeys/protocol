CREATE TABLE `support_message` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`org_id` text NOT NULL,
	`sender` text NOT NULL,
	`author_id` text,
	`author_name` text,
	`body` text NOT NULL,
	`topic` text,
	`page` text,
	`app_version` text,
	`screenshot` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `support_thread`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `support_message_thread_idx` ON `support_message` (`thread_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `support_message_org_idx` ON `support_message` (`org_id`);--> statement-breakpoint
CREATE TABLE `support_thread` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`last_from` text DEFAULT 'user' NOT NULL,
	`last_user_at` integer,
	`user_read_at` integer,
	`staff_read_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `support_thread_org_user_idx` ON `support_thread` (`org_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `support_thread_updated_idx` ON `support_thread` (`updated_at`);--> statement-breakpoint
ALTER TABLE `event` ADD `is_sample` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `event` ADD `deleted_at` integer;--> statement-breakpoint
-- The demo organisation's wedding is sample data; a fresh database has no such row.
UPDATE `event` SET `is_sample` = 1 WHERE `id` = 'ev_demo_wedding';