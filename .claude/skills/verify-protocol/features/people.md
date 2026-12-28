# The people directory

Every guest links to a person in the organisation's directory. A person's page shows their history across events; a list can be copied from a past event, with a preview and an undo.

## Sub-features

- `people-link` every new guest links to a person: by hand, by import, from the directory, by a copied list; the matching rules.
- `people-directory` search and filters, a person's page and history, the link from a guest row.
- `people-edit` an edit reaches open events only; deleting a person (event managers and admins).
- `people-copy` copying a list from a past event: preview, confirm, undo.
- `people-backfill` migration 0007's SQL groups guests into people exactly as the domain rule does.

## How to get to it (user POV)

- `/people`, a person's row, «أضف إلى فعالية». On an event: «نسخ من فعالية سابقة».

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **API.** `vp run people-api`. `scripts/people-check.mjs`: linking, matching, history, edits, copy and undo, permissions, two organisations.
- **The migration.** `vp run people-backfill`. `scripts/people-backfill-check.mjs` needs no Worker: it applies migrations 0000 to 0007 to a scratch D1 of its own.
- **Screens.** `vp run people-ui`. `scripts/ui-people.cjs`, WebKit iPhone, Arabic, as an admin.
- More in `events-people-ui` ([events.md](events.md)) in both browsers and languages.
- **Proof.** `run.log` and `shots/`.

## Gotchas

- Guest photos are proven with seating ([door-seating.md](door-seating.md)).
- `people-check.mjs` imports 150 rows with numbers in one go: D1 binds at most 100 values per statement, so the import's lookups and inserts must go in parts, and this proves they do.
- `people-backfill` applies migrations 0000 to 0006, inserts invented guests across two organisations (shared office numbers, spelling variants, blank entities, two rows of one event), applies 0007 and compares the people the SQL made with `groupForBackfill`. Local scratch D1 only, never a remote one.
- `people-backfill` sends SQL to `wrangler d1 execute` as a file (`--file`), never `--command`: on Windows the command line splits the query at its spaces.
- `people-ui`'s seed brings every guest in through the import API, so each guest links to its person as a real list does. Two of the premiere's confirmed guests are already on the new event's list, so the copy skips them.
