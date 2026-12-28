CREATE TABLE `arrival` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_id` text NOT NULL,
	`guest_id` text NOT NULL,
	`session_key` text NOT NULL,
	`seats` integer DEFAULT 0 NOT NULL,
	`arrived_at` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_by` text,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`guest_id`) REFERENCES `guest`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `arrival_guest_session_idx` ON `arrival` (`guest_id`,`session_key`);--> statement-breakpoint
CREATE INDEX `arrival_event_updated_idx` ON `arrival` (`event_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `card_design` (
	`event_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`font` text DEFAULT 'plex' NOT NULL,
	`layout` text NOT NULL,
	`background_key` text,
	`background_type` text,
	`background_size` integer,
	`background_at` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_by` text,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `hall` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_id` text NOT NULL,
	`name` text NOT NULL,
	`name_en` text,
	`seats` integer NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_by` text,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `hall_event_idx` ON `hall` (`event_id`);--> statement-breakpoint
CREATE TABLE `person_photo` (
	`person_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`r2_key` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`uploaded_by` text,
	`uploaded_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `placement` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_id` text NOT NULL,
	`guest_id` text NOT NULL,
	`session_key` text NOT NULL,
	`hall_id` text,
	`zone_id` text,
	`seat_nos` text DEFAULT '[]' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`removed_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_by` text,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`guest_id`) REFERENCES `guest`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `placement_guest_session_idx` ON `placement` (`guest_id`,`session_key`);--> statement-breakpoint
CREATE INDEX `placement_zone_idx` ON `placement` (`event_id`,`session_key`,`zone_id`);--> statement-breakpoint
CREATE INDEX `placement_event_updated_idx` ON `placement` (`event_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `zone` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_id` text NOT NULL,
	`hall_id` text NOT NULL,
	`name` text NOT NULL,
	`name_en` text,
	`seats` integer NOT NULL,
	`seat_prefix` text,
	`seat_from` integer,
	`seat_to` integer,
	`type_id` text,
	`sort` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_by` text,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`hall_id`) REFERENCES `hall`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `zone_hall_idx` ON `zone` (`hall_id`);--> statement-breakpoint
CREATE INDEX `zone_event_idx` ON `zone` (`event_id`);