# Bringing guests in from a sheet

A person picks or drops an Excel or CSV file, or pastes rows copied from Excel, answers for the columns it is unsure of (or lets AI read a messy sheet), checks the preview with its duplicates and problems, imports, and can undo. Up to 3,000 rows land in a few statements.

## Sub-features

- `import-map` the columns: only the unsure ones ask, the matched ones are one tap away; fixed fields, a column named on the spot as a new detail, a library detail, the limits.
- `import-preview` the rows that need a look come first, duplicate marks, filter chips, rows the server skips and why, the preview drawn 200 rows at a time.
- `import-files` CSV encodings (UTF-8, Windows-1256, UTF-16), a broken file, another file picked mid-read, a dropped file, pasted rows ("a table is pasted and a file is dropped" in `ui-import.cjs`).
- `import-commit-undo` the import, a lost reply found again by its job id, the same file twice, undo. The API test in `imports.test.ts` checks that issued links still open and pending invitations keep their guests.
- `import-ai` reading with AI (the fake model): the switch, the layout, the tidy preview with accept and reject, cancel, the fallback lines, the monthly cap.
- `import-big` 3,000 rows: import, copy to another event, undo; the screens' timings.
- `import-closed` a closed event blocks import and keeps the draft.

## How to get to it (user POV)

- An event's page, «استيراد», or `/e/<id>/import`.
- Settings, the AI switch for imports (admin only).

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **API.** `vp run import-polish-api` (`scripts/import-polish-check.mjs`, 43 PASS lines: named details, undo, the 3,000-row cap; atomicity, races and the server's record are proven in `apps/api/test/imports.test.ts`) and `vp run smart-import-api` (`scripts/smart-import-check.mjs`: AI permissions, fail-safes, limits).
- **The import screen.** `vp run import-polish-ui`. `scripts/ui-import-polish.cjs`, about 430 proofs, Chromium 1440x900 and WebKit iPhone 15, Arabic and English.
- **Lost replies, long names, the keyboard.** `vp run import-ui` (`ui-import.cjs`), `vp run import-more-ui` (`ui-import-more.cjs`), both on `sender-ui-seed.mjs`.
- **Big writes and big lists.** `vp run big-writes-ui` (`ui-big-writes.cjs`: 3,000 imported, copied, undone) and `vp run big-lists-ui` (`ui-big-lists.cjs`: the import, guest list and answers preview timed with 3,000 guests).
- **AI on a phone.** `vp run smart-import-ui`. `scripts/ui-smart-import.cjs`, WebKit iPhone 15, Arabic then English, on the messy sheet `smart-import-proof.mjs build` makes.
- **Proof.** `run.log` and `shots/`.

## Gotchas

- The Workers of the AI checks run with `SMART_IMPORT_FAKE=1`: the fake model answers and no AI is called. The quality of the real model is a paid proof, listed in [by-hand.md](by-hand.md).
- `smart-import-ui` needs `grouped-sheet.xlsx` from `smart-import-proof.mjs build`: headers in row 4, section rows, two people in some cells. The rules are unsure of such a sheet, so the AI lays it out by itself. The demo's messy sheet does not do this: the rules map it alone.
- The preview opens on the rows that need a look and the matched columns are folded. A script that reads every row or every column calls `showAllRows` or `openColumns` (`scripts/lib/importScreen.cjs`) first.
- The library holds at most 60 details per organisation.
- `import-polish-ui` takes about 7 minutes. `RUNS=<keys>` (`desk-ar`, `phone-ar`, `desk-en`, `phone-en`) narrows it by hand.
- The import page decides once, when the file arrives, whether the AI lays the sheet out by itself, from its config read (`useSheetDraft.ts`, `openSheet`). A file chosen before `/api/config` has answered gets no automatic layout. `import-polish-ui` waits for that read before it chooses a file. A new script that chooses a file right after `page.goto` needs the same wait.
- The list's banner and rows arrive after the first paint and move what is below them, so a script's tap right after `page.goto` can miss. The script waits for the page to go quiet first (`loaded`). When a walk stops, the script saves `stopped-<profile>-<n>.png` and prints `FAIL  <profile>: the walk stopped`: read them before you rerun. Page and console errors print `FAIL  browser problem`.
- Safari on a Mac moves to buttons with Option and Tab unless the Mac's own keyboard setting is on, so `import-ui` presses that there and plain Tab everywhere else.
- `import-more-ui` saves five answer sheets per profile as one manager, and the Worker allows ten saves a minute per user (`apps/api/src/routes/sender/answerImports.ts`). The script clears the local hit counter before each profile (`clearSaveRateLimit`); a new profile-wide scenario that saves more than ten times in a minute needs the same.
- `big-lists-ui`'s seed imports 3,000 invented guests in one API call, with up to 5 minutes for the answer, and makes two invented sheets: the guests' CSV (`الاسم,الجوال`) and the outside sender's answers for all 3,000 (`رقم الجوال,الاسم,الرد`: 2,000 «مؤكد», 1,000 «اعتذار»).
- `big-lists-ui` times each step from the click (an address opened, a file picked) until the screen is ready: `main` shown, holding text, no spinner, and the screen's own sign (the file button, the first guest by name, or the preview's groups with rows). The import screen's first open is timed in a fresh context each run (cold cache). The answers preview is split into the server's part (the preview request) and the rest, from the page's own resource timings. A step over the limit prints a JSON line with the page's timings of the document and each read.
- `big-lists-ui` holds each step's median to 2,000 ms, not every run, because a shared test machine stalls now and then; the screen's own part of the preview is held to 1,000 ms in every run. The driver runs it with `RUNS=1`. On a busy machine a timing can fail: run it alone before you call it a regression.
- `big-lists-ui` and WebKit's style policy: WebKit refuses at most one style per `<select>` on a page, the `text-overflow:inherit` its own select sets inside the control (WebKit bug 327212, fixed upstream in 324283@main; Playwright 1.64's WebKit has it). Chromium refuses none. The check opens five screens with no screenshot, because Playwright's screenshot stylesheet is refused too (measured once on `/events`, written to `<engine>-<lang>-console.json`). It then draws the guest list's selects under the app's policy and under the same policy with `'unsafe-inline'`; the pixels must not differ. They are compared in the browser, so no image library is needed.
- `smart-import-proof.mjs`'s sheets, each graded against `truth.json` (one person per row: honorific, name, position, entity, category, seats or none written, notes, session):
  - 1, the demo's messy sheet: titles typed before names, positions and entities in their own columns, the family's category words, counts in words, three rows that are not guests.
  - 2, a sheet in groups (`grouped-sheet.xlsx`): a title, a merged group header above the real header, section rows naming the category, titles inside names, a combined name and position column, Hindi digits, notes in the phone column, two people in one cell, blank spacer rows.
  - 3, English: English headers, titles sometimes inside the name, a pair in one cell, counts in words, a note in the mobile column, category words that differ from the event's.
  - 4, a film premiere's own guest details and categories under headers that are not the details' labels; the truth keeps the source values.
  - 5, held out: made after the prompt was tuned on 1 to 4 and never used to tune it. 120 rows, so a tidy call carries a full batch of 100. A note beside a pair's one phone, or in the row's notes, belongs to both people.
  - Grading: notes compare as a set of words where the truth says so; a pair's seats pass with any split of the row's count; a row that is not a guest is right when no person is imported.
