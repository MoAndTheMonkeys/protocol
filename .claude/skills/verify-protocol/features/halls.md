# Halls, zones and tables

An event's venue is set up as halls. A hall holds zones, groups or numbered tables (30 tables of 10 in one dialog), with labels, categories and seat numbers. Two people can edit halls at once without losing typing.

## Sub-features

- `halls-make` a hall of tables or of groups, its limits (200 tables, 20,000 seats), open seating unchanged.
- `halls-tables` a run of tables labelled at once, renaming and resizing one table, deleting a table with guests (a confirm, a move).
- `halls-shrink` shrinking a table under its guests: refused where seat numbers would go, a confirm where not.
- `halls-board-door` the table and seats on the board, the door list and a guest's card.
- `halls-drafts` unsaved typing survives a teammate's save; a stale save says a teammate changed it; a hall or zone a teammate deletes stays read only with a note.
- `halls-words` the hall's own word for its places, in Arabic and English.

## How to get to it (user POV)

- `/e/<id>/halls`, «إضافة قاعة». A table opens its sheet. The board's halls button on a phone.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **API.** `vp run tables-api`. `scripts/tables-check.mjs`: 99 PASS lines, pairs of writes sent at the same moment among them.
- **Screens.** `vp run tables-ui`. `scripts/ui-tables.cjs`, Chromium 1440x900 and WebKit iPhone 15, Arabic, English once; admin and event manager.
- **Drafts under a teammate's save.** `vp run halls-drafts-ui`. `scripts/ui-halls-drafts.cjs`, both browsers, Arabic and English.
- Deleting a table or a hall, a reversed run of tables and a refused save are also in `door-seating-ui` ([door-seating.md](door-seating.md)).
- **Proof.** `run.log` and `shots/`.

## Gotchas

- On the phone a form's last row can rest behind the dock, and WebKit lost the press when the page scrolled under it. `halls-drafts-ui` brings a button to the middle of the screen before it presses it (`press`). A walk that stops saves `stopped-<n>.png` and the notes on screen.
- With one hall the page opens it; with more, all are closed and one opens at a time. A zone is one line (`.sx-zonehead`) until opened; it stays open while it holds unsaved typing or a teammate deleted it. The hall's order buttons are inside the open hall.
- «أضف قاعة» starts on tables. The English name, the word, the first number and seat numbers are behind `details.sx-more`; `tables-ui` opens it before filling them.
- `tables-ui` is the longest check, about 20 minutes. Its walks build on each other in order: the laptop path makes «القاعة الكبرى» and places the parties every later walk reads by name. The "circles, split seats and long names" walk makes its own halls and guests through the API at its start, so the walks before it see the event they were written against.
- `tables-ui`'s seed makes the "garden", a hall of groups (مجموعة 1 to 4, seats not numbered) with a party of 6 at group 1, for the confirm that shows before a hall's seats go below its guests. The tables hall itself is made by the screen check.
- A `tables-ui` step that throws prints `FAIL  <step> ran to the end`, saves `fail-<step>.png` of the last page it opened, and the walk goes on with the next step.
- `tables-ui` fails the cards' board read on purpose (a 500) in the "table sheets, limits and stale saves" walk; its console filter passes "status of 500" only then.
- `tables-ui` reads the Halls subtitle's count as its last part: after « · », or on a line of its own when the subtitle wraps.
- «حلقة» has no plural in the app's words, so a hall of circles reads in neutral words («تم التعديل: حلقة × 2»); `tables-ui` makes one to prove it.
- The halls page reads every 4 s. A draft check in `halls-drafts-ui` waits that many reads, plus one read of slack.
- In `halls-drafts-ui` the teammate is the admin's session saving through the API, as another browser would; the person typing is the idle manager.
- Resizing one table of a tables hall moves the hall's seats but not its version: `halls-drafts-ui` proves the hall's typed name survives a read where only the seats changed.
- Each zone a `halls-drafts-ui` delete case removes has a guest seated in it, so the delete asks the in-use question first. Every delete first asks "cannot be undone".
- `halls-drafts-ui` marks an input with a property (`__sameElementMark`), so a later probe can tell the same element, kept by React, from a new one drawn in its place.
- `tables-check.mjs` plants a teammate's table between the read and the write with a zone row of another organisation (`org_elsewhere`). The hall's reads filter by organisation and skip it, while the unique table number still meets it. That forces "an add that meets a table number taken meanwhile" without timing.
- A run of tables (`PATCH .../tables`) carries `seen`: each table as a fresh page shows it (id, number, version). `tables-check.mjs` reads it from `/halls` just before the run, so a run is never "from an old page" unless a check means it.
- The 12,500-party move seeds 37,500 guests and their places in SQL, then deletes that event and its history, so the reads after it stay small.
