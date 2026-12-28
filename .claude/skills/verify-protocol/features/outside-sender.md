# Round trip with an outside SMS sender

For a client who sends through an SMS company: Protocol exports the sheet to send (numbers and answer links), and imports the sheet the company returns, with a preview, conflicts, call flags and an undo.

## Sub-features

- `sender-export` the export card on the Invitations page: counts, links, header language, the download; "sent through an outside sender" on results and rows.
- `sender-handoff` an export is prepared until a person taps "Handed to the sender" («سُلّم لجهة الإرسال»): the list of sheets on the card and in the past sends reads prepared, handed off (who, when) or cancelled; "Cancel this export" («إلغاء هذا التصدير») while any of its invitations is still prepared. A returned sheet proves the handoff for a guest only when the save changed or flagged that guest, only when the guest has no invitation already handed off, and then for the guest's oldest prepared invitation; a link answer proves that link's invitation.
- `sender-partial-cancel` an export with an answer back says for how many guests («وصل رد ... من هذا الملف») and offers "Cancel the other invitations" («إلغاء دعوات البقية»): the cancel removes the prepared rest, keeps the proven ones, and the line then reads cancelled with how many stay.
- `sender-prepared-hides-nothing` a prepared row never stands in for a real message: home counts, the Results funnel, the guest list's invitation filter and the reminder audience read the guest's earlier invitation; a guest with only a prepared row is "not invited yet", with the pill «في ملف لم يُسلَّم» on its Results line.
- `sender-holds-its-guests` while a guest has a prepared invitation, no other invitation is offered or queued for them: the "not invited yet" audience, the guest list's "select not invited" and the automatic card's "also invite" count leave them out, a guest picked by hand is set apart, and the send step says «استثنينا من هم في ملف لجهة الإرسال لم يُسلَّم بعد (...). ألغ ذلك الملف لدعوتهم بطريقة أخرى.»; the API skips them with `in_prepared_sheet`. A cancel opens them again.
- `sender-two-exports` export A, a caller's decision, export B, then A's late sheet: a conflict, kept unless ticked.
- `sender-import` the answers page: upload of an Arabic .xlsx and an English .csv, columns, preview groups, a conflict ticked, unclear rows flagged.
- `sender-words` the admin teaching the organisation a word.
- `sender-commit-undo` commit, a repeated save, a lost reply, undo.

## How to get to it (user POV)

- `/e/<id>/invitations`, the outside sender's fold under the composer (open by itself while a sheet waits for its handoff). `/e/<id>/answers` for the returned sheet: the file, the columns (folded when all were recognised), review and save.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **API.** `vp run sender-api`. `scripts/sender-roundtrip-check.mjs`: every role, the export's contents, the prepared export and its handoff (grants, twice, on a closed event), the import of both layouts, idempotence, undo, closed events; then a second event «تصديران»: two exports with a caller's decision between them and the first one's late reply, and a third sheet that first holds its guest back from an invitation by hand (skipped, `in_prepared_sheet`) and is then cancelled (its link answers 404, the other export's still works); then a third event «ما يثبته الملف العائد»: a handed export's sheet with a blank row proves nothing for another export, which is still cancelled whole; a guest in two prepared exports is proven in the older one only; a partly proven export is cancelled for its prepared rest (1 removed, 1 kept, in the history line); the wrong sheet, its undo, a new export and the right sheet taken with no tick; a handoff of an export with nothing left prepared writes no history line.
- **Reminders.** `vp run auto-invite-api`. The last section of `scripts/auto-invite-check.mjs`: two sheets never handed over with reminders on (the cron sends nothing), then one handed over (a reminder, counted from the handoff) and one cancelled (an automatic invitation, no reminder). In the paused section: a sheet made for a guest whose automatic invitation is still queued takes that invitation back, an invitation by hand to that guest is skipped with the sheet as its reason, and after the sheet is cancelled the planner invites the guest again.
- **Screens.** `vp run sender-ui`. `scripts/ui-sender.cjs`, WebKit iPhone 15, Arabic and English, as an admin and an event manager: the new sheet reads prepared with both buttons (`<lang>-02-exported-prepared.png`); in Arabic, as the manager, with that sheet still prepared: the "not invited yet" audience sends to none of its 7 guests and says why (`ar-02-send-step-held-by-sheet.png`), the automatic card offers the two guests no sheet holds, and on the guest list "select not invited" takes none of them and the 7 picked by hand are left out of the send with the same note (`ar-02-picked-by-hand-held-by-sheet.png`); the results show «في ملف لم يُسلَّم» with the reminder button off (`<lang>-03-results-prepared.png`), the handoff names who confirmed it and turns the reminder button on (`<lang>-03-results-handed-off.png`); the English flow cancels a sheet from the card (`en-02-export-cancelled.png`); the partial cancel (`<lang>-04-export-partly-answered.png`, `<lang>-04-export-partly-cancelled.png`).
- Lost replies and Undo under failure are in `import-more-ui`, 3,000 answers in `big-lists-ui` ([import.md](import.md)).
- **Proof.** `run.log` and `shots/`.

## Gotchas

- The two returned sheets are invented layouts. `sender-ui-seed.mjs` makes them, and it also seeds `import-ui`, `import-more-ui` and `big-writes-ui`:
  - the Arabic one is laid out as an SMS company's report often is: .xlsx, right to left, sheet «الردود», a title row above the header. Its row 8 is a number that was never invited.
  - the English one is a UTF-8 CSV whose numbers come in other forms (`+966 52 ...`, `0520...`, `00966...`) and where `1` is the sender's own word for yes.
- The sheets the app sends out are its own export, in both layouts; the seed makes only the returned ones.
- Guest g6 has no number and g7 is on "do not message". So while the first sheet is prepared the "not invited yet" audience is those two, and nobody is sent to: 9 guests asked for, 7 held by the sheet.
- The handoff's time is the server's, so a check of the reminder clock needs the cron's clock (`x-auto-now`) later than the handoff, not later than the export.
- A cancel removes only what is still prepared, so a script that wants an export gone whole cancels it before any answer for it comes back; an export with nothing prepared left answers 409 `export_handed_off`.
- `sender-roundtrip-check.mjs` clears the local `hit_counter` before its third event: one manager makes more than ten exports and saves in the minute the check takes, and the Worker allows ten of each per person per minute.
- The seed's JSON carries `names`, the accounts' display names, because the handed off line names who confirmed it.
- A caller confirms guest g3 after the export, so the returned sheet's decline for g3 is the one conflict. The conflict is measured from the export's time, so `sender-roundtrip-check.mjs` waits 20 ms after the export before that change.
