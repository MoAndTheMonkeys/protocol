CREATE INDEX `activity_event_field_guest_idx` ON `activity` (`event_id`,`action`,`field`,`guest_id`,`at`);--> statement-breakpoint
CREATE INDEX `event_detail_detail_fk_idx` ON `event_detail` (`detail_id`);--> statement-breakpoint
CREATE INDEX `answer_import_event_fk_idx` ON `answer_import` (`event_id`);--> statement-breakpoint
CREATE INDEX `answer_import_change_guest_fk_idx` ON `answer_import_change` (`guest_id`);--> statement-breakpoint
CREATE INDEX `answer_token_guest_fk_idx` ON `answer_token` (`guest_id`);--> statement-breakpoint
CREATE INDEX `answer_token_event_fk_idx` ON `answer_token` (`event_id`);--> statement-breakpoint
CREATE INDEX `auto_mark_guest_fk_idx` ON `auto_mark` (`guest_id`);--> statement-breakpoint
CREATE INDEX `auto_mark_event_fk_idx` ON `auto_mark` (`event_id`);--> statement-breakpoint
CREATE INDEX `auto_rule_event_fk_idx` ON `auto_rule` (`event_id`);--> statement-breakpoint
CREATE INDEX `consent_event_fk_idx` ON `consent` (`event_id`);--> statement-breakpoint
CREATE INDEX `message_guest_fk_idx` ON `message` (`guest_id`);--> statement-breakpoint
CREATE INDEX `send_batch_event_fk_idx` ON `send_batch` (`event_id`);--> statement-breakpoint
CREATE INDEX `platform_send_message_fk_idx` ON `platform_send` (`message_id`);