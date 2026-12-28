# Home and the side menu

Home shows each role its events (today, soon, later, past) with the counts that matter, and the side menu groups the event's pages. A person in two organisations switches between them.

## Sub-features

- `home-dashboard` the next event as the hero (days left, confirmed of invited, the pulse, the invitations), then "needs you now" (`.home-steps`, each step a link with its count), then one line per other event, per role (admin, event manager, coordinator, client, door staff).
- `home-menu` the grouped side menu on a desk and the drawer on a phone.
- `home-firstrun-exits` an admin who has not started, and the exits of the first run.
- `home-org-switch` a member of two organisations switches; the first organisation's events never paint under the second's name.
- `home-refusals` a role or reach that changes while pages are open: every page clears and no page asks "who am I" in a loop.

## How to get to it (user POV)

- `/` after sign-in. The menu button on a phone, the side menu on a desk.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **The whole walk.** `vp run shell-home-ui`. `scripts/ui-shell-home.cjs` with `shell-home-ui-seed.mjs` (six events, six roles, three organisations), Chromium 1440x900 and WebKit iPhone 15, Arabic and English.
- **Proof.** `run.log` (about 160 lines) and `shots/`.

## Gotchas

- About 7 minutes: several cases wait for a held "who am I" or a poll.
- The cold first open on a phone network is not timed here.
- The seed writes the main organisation's sample event and the sample-only organisation's events straight into D1, as only the console makes sample projects. A sample is listed but not counted.
- The admin's totals (`.home-totals`, shown when more than one event is ahead: `4,103,33,62,8` and the confirmed seats) are the four real events (today, soon, later, undated): 103 guests, 33 confirmed, 62 waiting, 8 declined.
- The today and soon events' invitation results are written into D1, as no sender runs locally. The soon event has a hall, so its door list reads. The switcher is also a member of a second organisation with its own branding.
- "Who am I" is read every 10 s and the counts every 30 s, so a change seen within 15 s came through "who am I". The page reloads before a role change, so the counts' own poll cannot be what clears the figures.
- Door staff have no dashboard: the next counts read is refused and the page moves them to the door list of their next event.
- For the accounts whose role or reach no case changes, the script collects every 403 about access: there must be none, or a page would ask "who am I" over and over.
- The script can hold every "who am I" read (the screens keep the person they last heard about), or let every call reach the server at once and hand the page each answer later, so an answer given before a change arrives after it, as on a slow network.
- The card background upload sends its bytes as they are, so a 1 px PNG is enough.
- At 900 px the menu's dialog is its column `.menu-col`, which holds only the fixed drawer `.sidemenu.open`: focus inside `.menu-col` is focus in the drawer (`import-polish-ui`, its 900 px case).
