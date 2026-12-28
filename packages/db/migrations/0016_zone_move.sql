CREATE TABLE `zone_move` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `zone_move_place` (
	`move_id` text NOT NULL,
	`org_id` text NOT NULL,
	`placement_id` text NOT NULL,
	`version` integer NOT NULL,
	`session_key` text NOT NULL,
	`seat_nos` text NOT NULL,
	`seats` integer NOT NULL,
	PRIMARY KEY(`move_id`, `placement_id`)
);
