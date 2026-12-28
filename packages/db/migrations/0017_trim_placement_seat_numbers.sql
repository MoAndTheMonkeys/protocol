-- Written by hand because Drizzle does not generate SQLite triggers or data repairs.
-- A party-size edit releases its excess numbers in every session in the same write.
CREATE TRIGGER trim_placement_seat_numbers_after_guest_shrinks
AFTER UPDATE OF seats ON guest
WHEN NEW.seats < OLD.seats
BEGIN
  UPDATE placement
  SET seat_nos = (
      SELECT json_group_array(number.value ORDER BY number.key)
      FROM json_each(placement.seat_nos) AS number
      WHERE number.key < NEW.seats
    ),
    version = version + 1,
    updated_at = max(updated_at, NEW.updated_at)
  WHERE guest_id = NEW.id
    AND org_id = NEW.org_id
    AND removed_at IS NULL
    AND CASE WHEN json_valid(seat_nos) THEN json_array_length(seat_nos) ELSE 0 END > NEW.seats;
END;
--> statement-breakpoint
UPDATE placement
SET seat_nos = (
    SELECT json_group_array(number.value ORDER BY number.key)
    FROM json_each(placement.seat_nos) AS number
    WHERE number.key < guest.seats
  ),
  version = placement.version + 1,
  updated_at = max(placement.updated_at, cast(unixepoch('subsecond') * 1000 AS integer))
FROM guest
WHERE placement.guest_id = guest.id
  AND placement.org_id = guest.org_id
  AND placement.removed_at IS NULL
  AND CASE WHEN json_valid(placement.seat_nos) THEN json_array_length(placement.seat_nos) ELSE 0 END > guest.seats;
