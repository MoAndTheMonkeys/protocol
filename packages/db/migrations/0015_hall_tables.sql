ALTER TABLE `hall` ADD `table_word` text;--> statement-breakpoint
ALTER TABLE `hall` ADD `table_word_en` text;--> statement-breakpoint
ALTER TABLE `hall` ADD `table_no_last` integer;--> statement-breakpoint
ALTER TABLE `hall` ADD `table_numbered` integer;--> statement-breakpoint
ALTER TABLE `zone` ADD `table_no` integer;--> statement-breakpoint
ALTER TABLE `zone` ADD `label` text;--> statement-breakpoint
ALTER TABLE `zone` ADD `name_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `zone_hall_table_idx` ON `zone` (`hall_id`,`table_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `zone_hall_name_idx` ON `zone` (`hall_id`,`name_key`);