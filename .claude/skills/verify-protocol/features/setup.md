# Setup, Settings and the team

A new organisation's admin is led through a first run of three steps (the look, the team, the first event), each skippable. The first event's kind brings its sessions, categories and details. Settings is one area for all of it afterwards: the organisation's look, users, sending channels and status words, what each new event starts with, and one event's own information, sessions and switches.

## Sub-features

- `setup-firstrun` the guided first run, its exits, the list at `/start` that opens each step in a sheet, Back from step 1, the sample project.
- `setup-identity` name, colours and logo (a file that is not a picture is refused).
- `setup-library` guest categories, guest details, event kinds, status words; permissions and validation.
- `setup-sessions` an event's sessions: add, rename, reorder, remove; a teammate's rename reaches an open page; the first session takes the seats and arrivals made before it, and a session holding any is not removed (API only: `apps/api/test/sessionSeats.test.ts`).
- `setup-team` inviting, pending invitations, cancelling one, roles.
- `setup-guest-details` a required detail on a guest.

## How to get to it (user POV)

- A new admin's first sign-in opens the first run. Later: «الإعدادات» in the menu or the dock. On a phone `/settings` is a list of places; from 1180 px the list stays beside the page and `/settings` opens the first place. The places: `/setup`, `/users`, `/settings/channels`, `/settings/statuses`, `/settings/categories`, `/settings/details`, `/settings/kinds`, `/settings/information`, `/settings/sessions`, `/settings/uses`.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **Library rules.** `vp run setup-api`. `scripts/setup-check.mjs`: permissions, validation, and that one organisation cannot read or change another's library.
- **First run on a phone.** `vp run setup-ui`. `scripts/ui-setup.cjs`, WebKit iPhone, Arabic: the first run, Settings and a guest's details.
- **First run and team in both browsers.** `vp run firstrun-team-ui`. `scripts/ui-firstrun-team.cjs`, Chromium 1440x900 and WebKit iPhone 15, Arabic and English.
- **Settings.** `vp run settings-ui`. `scripts/ui-settings.cjs`: sessions under a teammate's rename, two quick category switches, the logo check, status words per language, an offline save that keeps the typing.
- **Proof.** `run.log` and `shots/` of each check.

## Gotchas

- Handles in Settings: a list row is `.lib-open` (its form opens in the row's place as `form.rowform`); moving rows needs «ترتيب القائمة» first (`.setlist-tools button`).
- `firstrun-team-ui` needs mail unconfigured and `PLATFORM_OWNERS=owner@console-check.test`; `checks.mjs` sets it. With mail unconfigured the first run's team step shows each invitation's own link.
- `settings-ui`: the manager ("teammate") makes its events and saves through its own session while the admin's pages stay open.
- `settings-ui`, sessions: the stale save starts right after one of the page's config polls, so the save, not a poll, is what meets the teammate's rename.
- `settings-ui`, the switches: the category library holds every profile's categories, so a switch is found by its name not followed by a digit («الإعلام 1» must not match «الإعلام 13»). The two quick saves are held 1.2 s and 1.4 s, so they overlap.
- `settings-ui`, the logo: the "Saved" toast is matched exactly, because a longer English text on the page holds the word ("Nothing is saved before ...").
- `settings-ui`, the logo: each logo case first makes an event, so the first run opens only when asked, at `/welcome`. After the stored-logo case the look step is set back to not done, so the next profile's first run opens on it again.
- `settings-ui`, the logo: the animated WebP is a two-frame file made by an image library; its picture is in ANMF chunks, which the check must accept.
- `settings-ui`, status words: in English the step is only to switch «Tentative» off and save; in Arabic the script types a word for Confirmed.
- The "mail failed" screens are not covered: test addresses are never mailed.
