CREATE TABLE `event_detail` (
	`org_id` text NOT NULL,
	`event_id` text NOT NULL,
	`detail_id` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`event_id`, `detail_id`),
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`detail_id`) REFERENCES `guest_detail`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `event_detail_org_idx` ON `event_detail` (`org_id`);--> statement-breakpoint
CREATE TABLE `event_kind` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`key` text,
	`name_ar` text NOT NULL,
	`name_en` text,
	`sessions` text DEFAULT '[]' NOT NULL,
	`categories` text DEFAULT '[]' NOT NULL,
	`details` text DEFAULT '[]' NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`archived_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_kind_org_key_idx` ON `event_kind` (`org_id`,`key`);--> statement-breakpoint
CREATE TABLE `guest_category` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`archived_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `guest_category_org_idx` ON `guest_category` (`org_id`);--> statement-breakpoint
CREATE TABLE `guest_detail` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`key` text NOT NULL,
	`label_ar` text NOT NULL,
	`label_en` text,
	`kind` text NOT NULL,
	`choices` text DEFAULT '[]' NOT NULL,
	`required` integer DEFAULT false NOT NULL,
	`show_list` integer DEFAULT false NOT NULL,
	`show_filter` integer DEFAULT false NOT NULL,
	`show_import` integer DEFAULT true NOT NULL,
	`show_report` integer DEFAULT false NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`archived_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `guest_detail_org_key_idx` ON `guest_detail` (`org_id`,`key`);--> statement-breakpoint
CREATE TABLE `org_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`status_words` text,
	`tentative_on` integer DEFAULT true NOT NULL,
	`setup` text,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `event` ADD `kind_id` text;--> statement-breakpoint
ALTER TABLE `guest` ADD `details` text;--> statement-breakpoint
ALTER TABLE `guest_type` ADD `category_id` text;--> statement-breakpoint
ALTER TABLE `guest_type` ADD `enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX `guest_type_category_idx` ON `guest_type` (`category_id`);--> statement-breakpoint
-- Data: each organisation's existing event categories become its library (one per name), and each
-- event category points at its library entry. Nothing is deleted.
INSERT INTO `guest_category` (`id`, `org_id`, `name`, `color`, `sort`)
SELECT 'cat_' || lower(hex(randomblob(8))), `org_id`, `name`, min(`color`), min(`sort`) FROM `guest_type` GROUP BY `org_id`, `name`;--> statement-breakpoint
UPDATE `guest_type` SET `category_id` = (SELECT c.`id` FROM `guest_category` c WHERE c.`org_id` = `guest_type`.`org_id` AND c.`name` = `guest_type`.`name`) WHERE `category_id` IS NULL;
