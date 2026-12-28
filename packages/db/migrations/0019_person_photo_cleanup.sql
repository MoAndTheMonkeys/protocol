CREATE TABLE `person_photo_cleanup` (
	`r2_key` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
-- A guest planned before a person was purged can still be saved. The directory backfills its link.
CREATE TRIGGER guest_person_unlink_on_insert
AFTER INSERT ON guest
WHEN NEW.person_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM person WHERE id = NEW.person_id AND org_id = NEW.org_id
)
BEGIN
  UPDATE guest SET person_id = NULL WHERE id = NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER guest_person_unlink_on_link
AFTER UPDATE OF person_id ON guest
WHEN NEW.person_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM person WHERE id = NEW.person_id AND org_id = NEW.org_id
)
BEGIN
  UPDATE guest SET person_id = NULL WHERE id = NEW.id;
END;
