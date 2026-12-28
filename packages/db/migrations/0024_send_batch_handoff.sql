ALTER TABLE `send_batch` ADD `handed_off_at` integer;--> statement-breakpoint
ALTER TABLE `send_batch` ADD `handed_off_by` text;--> statement-breakpoint
UPDATE `send_batch` SET `handed_off_at` = `created_at` WHERE `channel` = 'outside' AND `handed_off_at` IS NULL;
