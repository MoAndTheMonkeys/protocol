# Design across screens

What every screen owes: right to left in Arabic and left to right in English, no sideways scroll, tap targets of 44 px on touch screens, counts in proper Arabic words, long names that wrap, contrast, and words that fit.

## Sub-features

- `design-measured` filters inside their rows, dropdowns drawn by the app, tap targets, the skip link and focus, failed reads, counts in words, English names on English screens, measured in the page.
- `design-more` tap targets on four screen sizes, the top bar and organisation name, subtitles, zero counts in words, the delete sheet's counts.
- `gallery` every screen in four looks: desk and phone, light and dark, Arabic and English.
- `design-console` the console's pages for a platform owner.

## How to get to it (user POV)

- Every page; the checks visit the event pages, Settings, the team page, the console, the first run's preview and the guest's answer page.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **Measured in the page.** `vp run design-ui`. `scripts/ui-design.cjs`, Chromium 1440x900 and WebKit iPhone 15, Arabic and English. It writes crops named `<engine>-<lang>-<what>.png`.
- **Four screen sizes.** `vp run design-more-ui`. `scripts/ui-design-more.cjs`, four profiles: Chromium 1440x900, WebKit iPhone 15, Chromium 360x780 touch and WebKit 820x1180 touch, Arabic and English. It changes one thing: it schedules a reminder, so the results have a line to measure. Its subtitle step keeps a crop of each page's subtitle and, for the executive report, the whole page per profile (`<profile>-report-page.png`), footer included.
- **Every screen.** `vp run gallery-ui`. `scripts/ui-gallery.cjs` draws each page in four profiles, among them every place in Settings, the first run, the sign-in page, and the guest's answer page before and after an answer (these last three with nobody signed in). It checks that each is drawn, does not scroll sideways and keeps its words readable, with no browser error, that Protocol's sign and name lead the sign-in page and the working screens once, and that a guest's page shows neither, and keeps one picture per screen and look.
- **Proof.** `run.log` and the crops in `shots/`.

## Gotchas

- `design-ui` needs `PLATFORM_OWNERS=design-owner@check.example` for its console checks; `PROFILES` narrows `design-more-ui` by hand.
- `design-ui`'s seed deletes that owner first, so a second seed on the same database (`vp serve`, `reseed`) starts again. The owner list names the owner by a verified address, so the seed sets `email_verified = 1`.
- `design-ui`'s data, by screen: a long English organisation name (the phone's top bar wraps it); 13 guests in «العائلة», a category with no English name; long positions, so the meta lines wrap on a phone; a hall with a zone, so the board shows its picker and filters; one answer link (the guest page's language switch); the built-in categories' stored English names set to NULL, as categories stored before they had English names. The main organisation has finished setup; the fresh one has not, so its admin gets the first run.
- `design-more-ui`'s data: table 4 holds one party of two (the singular wording) and table 5 two guests (the dual). Today's event has a long name and a venue, so the subtitles wrap on a phone. Next month's event is for door staff, whose door is not open yet. The empty event shows the zero counts of Copy and New send.
- Both print one `FAIL  page problem` line for each page error, console error or failed crop.
- These measure the faults found so far. A new screen is not covered until a check visits it; no check compares a screen with a design picture.
- `design-ui` reads the privacy page's date by its shape (day, month, year in Latin digits after «آخر تحديث:»), not by one date: the notice's date moves whenever the notice changes.
