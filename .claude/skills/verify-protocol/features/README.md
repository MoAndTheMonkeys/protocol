# Protocol verification map

The maintained source for verifying what Protocol's users see and do. Read this index before you verify a change, then follow the feature's file as the recipe. When a change adds or moves a user path, update its file and `../checks.mjs` in the same change.

`vp` below is `node .claude/skills/verify-protocol/vp.mjs`, run from the repo root.

## Baseline preconditions

- `vp doctor` prints only `ok` lines. Browser checks run on Linux and macOS; from Windows, `vp remote run` runs them on another machine. API checks run anywhere, and need no browser lines from the doctor.
- Every check gets its own local Worker on `127.0.0.1` and a fresh local D1 with every migration. No check shares data with another.
- All data is invented: names from the demo generator, plainly made up numbers, such as `0520 990 001`, `.example` and `.test` addresses.

## Driving conventions

- Run a check by its id, or every check of a feature by the feature's name (the file's name without `.md`).
- Desk means Chromium at 1440x900; phone means WebKit as an iPhone 15. Arabic is the first language, English the second.
- The roles are the organisation's admin, event manager, coordinator, client and door staff; the platform owner and support staff, who run this copy of Protocol; and the guest, who has a link and no account.
- Seeds write through the app's own API. A screen check acts through the page and reads results on screen; where a stored value matters it reads it back through the API.

## Proof and skip reporting

- The proof of a feature is its checks' `run.log` with every line `PASS`, plus the screenshots in `shots/`.
- A check that stops early proves only the lines it printed. Report it as failed, with the line it stopped at.
- A path no check drives is reported as not covered, never as verified through a neighbouring check. The last section lists what is not covered today.

## Feature entry contract

Each feature file starts with an H1 and one paragraph of what the user sees. Then four H2s in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with vp`, `Gotchas`.

## Screens and features

| Screen or feature | Checks | What they prove | Roles | Browsers and languages |
|---|---|---|---|---|
| [Sign-in](sign-in.md): password, authenticator, throttle, sign out everywhere | `core-api`, `core-ui`, `smoke` | Sign up and sign in, the admin's authenticator set-up, the password throttle, role limits and isolation by API | admin, coordinator, client, a second organisation | phone, Arabic |
| [First run, Setup, Settings, team](setup.md) | `setup-api`, `setup-ui`, `firstrun-team-ui`, `settings-ui` | The guided first run, identity and logo, the library, sessions, status words, invitations to the team | admin, event manager, platform owner | desk and phone, Arabic and English (`setup-ui`: phone, Arabic) |
| [Narrowing a member to events](team-access.md) | `event-access-api`, `event-access-ui`, `access-followup-ui` | Every route respects a member's events; the team screen; pages clear when access changes | admin, event manager, coordinator, door staff | desk and phone, Arabic and English |
| [Home and side menu](home.md) | `shell-home-ui` | Home per role, the menu, the first run's exits, the organisation switch, live role changes | all five roles, three organisations | desk and phone, Arabic and English |
| [Events](events.md): create, edit, delete, restore, purge, export, dashboard, report | `polish-api`, `polish-ui`, `events-people-ui`, `purge-ui` | Deleted events and their 30 days, the purge, event edits, the export, the dashboard and the report PDF | admin, event manager, client, platform owner | desk and phone, Arabic and English (`polish-ui`: phone, Arabic first) |
| [Guest list](guest-list.md): statuses, conflicts, search, sort, allotment | `guest-list-ui`, `guests-more-ui`, `guests-work-ui`, `guests-speed-ui` | Status taps and who set them, conflicts with a teammate or the guest, offline, search, sort, the allotment flag, the card beside the list, keys, filters, selecting, speed with 3,000 guests | admin, event manager, coordinator, client, the guest | desk and phone, Arabic and English |
| [Closed and archived events](closed-events.md) | `known-fixes-ui`, `closed-controls-ui`, `late-close-ui` | Every page read only, stop-writes still allowed, a teammate's close under an open page | admin, event manager | desk and phone, Arabic and English |
| [Import from a sheet, with AI](import.md) | `import-polish-api`, `import-polish-ui`, `import-ui`, `import-more-ui`, `big-writes-ui`, `big-lists-ui`, `smart-import-api`, `smart-import-ui` | Mapping, named details, preview, encodings, commit and undo, 3,000 rows, reading with the fake model | admin, event manager | desk and phone, Arabic and English (`smart-import-ui`: phone) |
| [People directory](people.md) | `people-api`, `people-backfill`, `people-ui` | Guests linked to people, a person's history, edits, copy from a past event, the 0007 backfill | admin, event manager, a second organisation | phone, Arabic (more in `events-people-ui`) |
| [Invitations, the guest's answer page, automatic sending](invitations.md) | `invitations-api`, `invitations-ui`, `invitations-more-ui`, `auto-invite-api`, `auto-ui` | Sending with the fake sender, scheduling, replies, the answer page, reminders, automatic rules | admin, event manager, coordinator, client, the guest | phone, Arabic and English; `invitations-more-ui` also desk |
| [Outside SMS sender](outside-sender.md) | `sender-api`, `sender-ui` | The export with answer links, the import of the returned sheet, conflicts, undo | admin, event manager | phone, Arabic and English |
| [Shared WhatsApp number, held messages](shared-whatsapp.md) | `platform-whatsapp-api`, `platform-whatsapp-ui`, `whatsapp-held-api`, `whatsapp-held-ui` | The console's switch and limits, routing, the hold, 131049 and its one retry | platform owner, support, admin | phone, Arabic and English |
| [Seating board, door, cards, photos](door-seating.md) | `seating-api`, `seating-ui`, `door-seating-ui` | Placing, capacity, live sync, the door list and arrivals, the print, cards PDF, photos | admin, event manager, coordinator, door staff, client | desk and phone, Arabic and English |
| [Halls, zones, tables](halls.md) | `tables-api`, `tables-ui`, `halls-drafts-ui` | Halls of tables or groups, runs of tables, shrinking under guests, drafts under a teammate's save | admin, event manager | desk and phone, Arabic and English |
| [Console and support chat](console.md) | `console-api`, `console-ui`, `chat-scroll-ui` | Making organisations, who may, the sample project, the help chat and the support thread | platform owner, support, a client admin | phone, Arabic; the chat also desk |
| [The demo organisation](demo.md) | `demo-api`, `conflict-ui`, `walkthrough-ui` | Each demo role, the demo's walk, two phones on one guest | admin, event manager, coordinator, door staff, client | phone and a laptop window, Arabic |
| [Invariants under generated request sequences](invariants.md) | `invariants-api` | Tenancy, narrowing mid-session, history and versions, seat numbers and capacity, the answer link's allotment, closed events, import undo, under generated and concurrent requests | admin, event manager (narrowed), coordinator, door staff, client, a second organisation, the guest | API only |
| [Design across screens](design.md) | `design-ui`, `design-more-ui` | Direction, overflow, tap targets, Arabic counts, long names, contrast | admin, event manager, door staff, platform owner | desk, phone, a 360 px phone and a tablet, Arabic and English |

The scripts that make a paid model call, and the demo's files, are in [by-hand.md](by-hand.md).

## The sets

- `vp run core` is what CI runs on every pull request: `core-ui` (sign-in with the authenticator), `guest-list-ui`, `import-ui`, `invitations-ui` (a send with the fake sender and the guest's answer page) and `door-seating-ui` (the door). In this set alone, `guest-list-ui` and `door-seating-ui` run two of their four profiles: the phone in Arabic and the desk in English. Named by themselves, or in `main` and `all`, they run all four.
- `vp run main` is what CI runs on a push to `main`: `core`, every API check, and one quick screen check for most features. Home, halls and design have no quick screen check; they are proven by `all` only.
- `vp run all` is every check. `vp list` shows each check's set.

## Not covered

No check drives these.

- A deployed app on Cloudflare: its secrets, its database migrations, the queue, the file buckets, the cron on its own timer, a rollback and a restore.
- Google sign-in, and a password reset by mail.
- Real delivery by email or WhatsApp, WhatsApp quick-reply answers on a real number, an organisation's own 360dialog number, the pause switches on a screen, and the "mail failed" screens.
- The assistant with a real model: `polish-ui` answers its search itself. Two scripts call a real model for messy sheets, by hand ([by-hand.md](by-hand.md)).
- How fast a deployed app opens on a phone network, and many people working on one event at once against a hosted database. `big-lists-ui` and `guests-speed-ui` time local screens only.
- `vp demo` itself, though its accounts and guests are the ones `demo-api` reads.
- Android browsers, Firefox, and a real iPhone: WebKit stands in for Safari.
- Screen readers. The design checks measure sizes, contrast and names, not what a reader announces.
- Print on paper: the door list and cards are checked as PDFs.
- The report page after a failed refresh or with a save still in flight, and a help conversation past 300 messages on a screen: unit and API tests hold them (`reportFreshness.test.tsx`, `supportThread.test.ts`, `console-api`), no browser check does.
