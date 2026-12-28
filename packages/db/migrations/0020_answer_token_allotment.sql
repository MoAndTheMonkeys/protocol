-- Every answer link of a guest holds the team's allotment: the team's last seat edit (an activity
-- line with a user_id), otherwise the number before the guest's first own change (guest answers
-- have no user_id, and a guest can only answer through a link, so that number is the one first
-- offered). Before this change a link took the guest's seats when it was made, so a link sent after
-- a guest answered fewer held that lower answer; new links copy the newest link's limit, so every
-- link of the guest, live or revoked, takes the same number. A guest with no seat line keeps its links.
WITH staff_seat_edits AS (
  SELECT org_id, event_id, guest_id, CAST(new_value AS INTEGER) AS seats,
    row_number() OVER (PARTITION BY org_id, event_id, guest_id ORDER BY at DESC, rowid DESC) AS rank
  FROM activity
  WHERE action = 'update'
    AND field = 'seats'
    AND user_id IS NOT NULL
    AND CAST(new_value AS INTEGER) BETWEEN 1 AND 500
),
first_seat_lines AS (
  SELECT org_id, event_id, guest_id, CAST(old_value AS INTEGER) AS seats,
    row_number() OVER (PARTITION BY org_id, event_id, guest_id ORDER BY at ASC, rowid ASC) AS rank
  FROM activity
  WHERE action = 'update'
    AND field = 'seats'
),
allotments AS (
  SELECT first_seat_lines.org_id, first_seat_lines.event_id, first_seat_lines.guest_id,
    coalesce(staff_seat_edits.seats, first_seat_lines.seats) AS seats
  FROM first_seat_lines
  LEFT JOIN staff_seat_edits
    ON staff_seat_edits.rank = 1
    AND staff_seat_edits.org_id = first_seat_lines.org_id
    AND staff_seat_edits.event_id = first_seat_lines.event_id
    AND staff_seat_edits.guest_id = first_seat_lines.guest_id
  WHERE first_seat_lines.rank = 1
)
UPDATE answer_token
SET seats_max = allotments.seats
FROM allotments
WHERE allotments.org_id = answer_token.org_id
  AND allotments.event_id = answer_token.event_id
  AND allotments.guest_id = answer_token.guest_id
  AND allotments.seats BETWEEN 1 AND 500
  AND answer_token.seats_max <> allotments.seats;
