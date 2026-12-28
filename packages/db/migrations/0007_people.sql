CREATE TABLE `person` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`honorific` text,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`position` text,
	`entity` text,
	`phone` text,
	`phone2` text,
	`email` text,
	`stars` integer DEFAULT 0 NOT NULL,
	`notes` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_by` text,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `person_org_key_idx` ON `person` (`org_id`,`name_key`);--> statement-breakpoint
CREATE INDEX `person_org_phone_idx` ON `person` (`org_id`,`phone`);--> statement-breakpoint
ALTER TABLE `guest` ADD `person_id` text;--> statement-breakpoint
CREATE INDEX `guest_person_idx` ON `guest` (`person_id`);--> statement-breakpoint
-- Backfill (hand written): every existing guest gets its person, by the rules in packages/domain
-- people.ts (groupForBackfill is this SQL's twin and holds its tests). Within one organisation:
-- a. a guest with a phone joins (phone, name key); one without, and with an entity, joins (name key,
--    entity key); anyone else is alone. b. A group with two rows of one event is ambiguous: each row
--    is alone. c. A no-phone group joins the one phone group with the same name key and entity key,
--    when there is exactly one and they share no event. d. Step b again. One person per group, its
--    fields from the group's latest live row (blanks filled from the others). The entity key here
--    approximates entityKey(); a difference only keeps two people apart. Helper tables are dropped.
CREATE TABLE `_pb` (`guest_id` text PRIMARY KEY NOT NULL, `org_id` text NOT NULL, `event_id` text NOT NULL, `name_key` text NOT NULL, `ek` text NOT NULL, `phone` text, `grp` text NOT NULL DEFAULT '');
--> statement-breakpoint
INSERT INTO `_pb` (`guest_id`, `org_id`, `event_id`, `name_key`, `ek`, `phone`) SELECT g.`id`, g.`org_id`, g.`event_id`, g.`name_key`, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(coalesce(g.`entity`, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ة', 'ه'), 'ى', 'ي'), 'ؤ', 'و'), 'ئ', 'ي'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '.', ' '), ',', ' '), '،', ' '), '؛', ' '), ':', ' '), ';', ' '), '/', ' '), '\', ' '), '(', ' '), ')', ' '), '[', ' '), ']', ' '), '"', ' '), '''', ' '), '«', ' '), '»', ' '), '-', ' '), '_', ' '), '  ', ' '), '  ', ' '), '  ', ' ')), nullif(trim(g.`phone`), '') FROM `guest` g WHERE g.`person_id` IS NULL;
--> statement-breakpoint
UPDATE `_pb` SET `grp` = CASE WHEN `phone` IS NOT NULL THEN 'p|' || `org_id` || '|' || `phone` || '|' || `name_key` WHEN `name_key` <> '' AND `ek` <> '' THEN 'n|' || `org_id` || '|' || `name_key` || '|' || `ek` ELSE 'g|' || `guest_id` END;
--> statement-breakpoint
UPDATE `_pb` SET `grp` = 'g|' || `guest_id` WHERE `grp` IN (SELECT `grp` FROM `_pb` GROUP BY `grp` HAVING count(*) > count(DISTINCT `event_id`));
--> statement-breakpoint
CREATE TABLE `_pb_merge` (`grp` text PRIMARY KEY NOT NULL, `target` text NOT NULL);
--> statement-breakpoint
INSERT INTO `_pb_merge` (`grp`, `target`) SELECT n.`grp`, min(p.`grp`) FROM (SELECT DISTINCT `grp`, `org_id`, `name_key`, `ek` FROM `_pb` WHERE `grp` LIKE 'n|%') n JOIN (SELECT DISTINCT `grp`, `org_id`, `name_key`, `ek` FROM `_pb` WHERE `grp` LIKE 'p|%') p ON p.`org_id` = n.`org_id` AND p.`name_key` = n.`name_key` AND p.`ek` = n.`ek` GROUP BY n.`grp` HAVING count(DISTINCT p.`grp`) = 1;
--> statement-breakpoint
DELETE FROM `_pb_merge` WHERE EXISTS (SELECT 1 FROM `_pb` a JOIN `_pb` b ON a.`event_id` = b.`event_id` WHERE a.`grp` = `_pb_merge`.`grp` AND b.`grp` = `_pb_merge`.`target`);
--> statement-breakpoint
UPDATE `_pb` SET `grp` = (SELECT m.`target` FROM `_pb_merge` m WHERE m.`grp` = `_pb`.`grp`) WHERE `grp` IN (SELECT `grp` FROM `_pb_merge`);
--> statement-breakpoint
UPDATE `_pb` SET `grp` = 'g|' || `guest_id` WHERE `grp` IN (SELECT `grp` FROM `_pb` GROUP BY `grp` HAVING count(*) > count(DISTINCT `event_id`));
--> statement-breakpoint
CREATE TABLE `_pb_person` (`grp` text PRIMARY KEY NOT NULL, `person_id` text NOT NULL, `lead` text NOT NULL);
--> statement-breakpoint
INSERT INTO `_pb_person` (`grp`, `person_id`, `lead`) SELECT x.`grp`, 'per_' || lower(hex(randomblob(10))), (SELECT b.`guest_id` FROM `_pb` b JOIN `guest` g ON g.`id` = b.`guest_id` WHERE b.`grp` = x.`grp` ORDER BY (g.`deleted_at` IS NULL) DESC, g.`updated_at` DESC, g.`id` LIMIT 1) FROM (SELECT DISTINCT `grp` FROM `_pb`) x;
--> statement-breakpoint
INSERT INTO `person` (`id`, `org_id`, `honorific`, `name`, `name_key`, `position`, `entity`, `phone`, `email`, `stars`, `version`, `created_at`) SELECT pp.`person_id`, g.`org_id`, coalesce(nullif(g.`honorific`, ''), (SELECT g2.`honorific` FROM `_pb` b2 JOIN `guest` g2 ON g2.`id` = b2.`guest_id` WHERE b2.`grp` = pp.`grp` AND nullif(g2.`honorific`, '') IS NOT NULL ORDER BY (g2.`deleted_at` IS NULL) DESC, g2.`updated_at` DESC LIMIT 1)), g.`name`, g.`name_key`, coalesce(nullif(g.`position`, ''), (SELECT g2.`position` FROM `_pb` b2 JOIN `guest` g2 ON g2.`id` = b2.`guest_id` WHERE b2.`grp` = pp.`grp` AND nullif(g2.`position`, '') IS NOT NULL ORDER BY (g2.`deleted_at` IS NULL) DESC, g2.`updated_at` DESC LIMIT 1)), coalesce(nullif(g.`entity`, ''), (SELECT g2.`entity` FROM `_pb` b2 JOIN `guest` g2 ON g2.`id` = b2.`guest_id` WHERE b2.`grp` = pp.`grp` AND nullif(g2.`entity`, '') IS NOT NULL ORDER BY (g2.`deleted_at` IS NULL) DESC, g2.`updated_at` DESC LIMIT 1)), coalesce(nullif(g.`phone`, ''), (SELECT g2.`phone` FROM `_pb` b2 JOIN `guest` g2 ON g2.`id` = b2.`guest_id` WHERE b2.`grp` = pp.`grp` AND nullif(g2.`phone`, '') IS NOT NULL ORDER BY (g2.`deleted_at` IS NULL) DESC, g2.`updated_at` DESC LIMIT 1)), coalesce(nullif(g.`email`, ''), (SELECT g2.`email` FROM `_pb` b2 JOIN `guest` g2 ON g2.`id` = b2.`guest_id` WHERE b2.`grp` = pp.`grp` AND nullif(g2.`email`, '') IS NOT NULL ORDER BY (g2.`deleted_at` IS NULL) DESC, g2.`updated_at` DESC LIMIT 1)), g.`stars`, 1, (SELECT min(g3.`created_at`) FROM `_pb` b3 JOIN `guest` g3 ON g3.`id` = b3.`guest_id` WHERE b3.`grp` = pp.`grp`) FROM `_pb_person` pp JOIN `guest` g ON g.`id` = pp.`lead`;
--> statement-breakpoint
UPDATE `guest` SET `person_id` = (SELECT pp.`person_id` FROM `_pb` b JOIN `_pb_person` pp ON pp.`grp` = b.`grp` WHERE b.`guest_id` = `guest`.`id`) WHERE `person_id` IS NULL;
--> statement-breakpoint
DROP TABLE `_pb_person`;
--> statement-breakpoint
DROP TABLE `_pb_merge`;
--> statement-breakpoint
DROP TABLE `_pb`;
