# The guest list

The event's main page: every guest with a status, seats, category, session and notes. Coordinators set statuses by tap; the list reads again every 1.5 seconds, so two people on one guest never overwrite each other.

## Sub-features

- `list-status` a status tap, who set it (the team member or the guest), and the dashboard's credit.
- `list-conflict` a teammate's change or the guest's own answer a moment before a tap: both values shown, nothing dropped; the same for a seat change and a delete.
- `list-offline` an offline tap says so and offers a retry.
- `list-find` search by name and by a phone typed with +966 and spaces, the sort choice, filters, the duplicate override.
- `list-allotment` a guest confirmed above the allotment: the flag, both numbers on the card, the filter.
- `list-closed` a closed event shows notes read only; a teammate's close and reopen reach the open list within 6 s.
- `list-add` adding a guest by hand.
- `list-work` the dense table with the card beside it on a desk, the sheet on a phone, the arrows and Escape, the status bar and the Filters button, selecting to invite, a link to one guest.
- `list-speed` typing, filtering, opening and the list at rest with 3,000 guests.

## How to get to it (user POV)

- An event's page `/e/<id>`. A row opens the guest's card: beside the list from 1024 px, a sheet below that. «إضافة ضيف» adds one. The search, the status bar and the categories sit above the list; every other filter is behind «تصفية»; import, copy, summary, export, selecting to invite and closing the event are in the menu beside it. `/e/<id>?guest=<guest id>` opens the list on that guest.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **The list and its conflicts.** `vp run guest-list-ui`. `scripts/ui-guest-list.cjs`, Chromium 1440x900 and WebKit iPhone 15, Arabic and English, one event per profile. Roles: admin, event manager, coordinator, and the guest through the answer link.
- **Credit and allotment.** `vp run guests-more-ui`. `scripts/ui-guests-more.cjs` on `guest-list-ui-seed.mjs <base> allotment`: who the manager's and the client's dashboard credit for a change, the allotment flag, the Excel export's category names per language.
- **Working the list.** `vp run guests-work-ui`. `scripts/ui-guests-work.cjs` on the demo event (180 guests): desk in Chromium, phone in WebKit, Arabic and English.
- **Speed.** `vp run guests-speed-ui`. `scripts/ui-guests-speed.cjs` with 3,000 guests, Chromium desk and phone size, the CPU slowed 4 times.
- **Proof.** `run.log` and `shots/`; the export is read with `unzip`.

## Gotchas

- `scripts/lib/guests.cjs` holds the ways through the list every script uses: `openGuest`, `closeGuest`, `guestCard`, `pickFromMenu`, `menuNames`, `openFilters`. The card is `.gcard`, outside the row. On a phone it covers the list, so close it before the next row.
- The scripts hold the list's own read (every 1.5 s) back for a moment, so a tap always meets the teammate's change. Without that the read may bring the change in first and there is nothing to conflict.
- `ONLY=<profile>[,<profile>]` (`chromium-ar`, `webkit-en`, or a part such as `webkit`) runs fewer browsers and languages of `guest-list-ui`. `vp run core` runs it with `webkit-ar,chromium-en`; by its own name it runs all four.
- `guest-list-ui-seed.mjs` builds two worlds: with the Worker's address alone the guest-list world, with `allotment` after it the allotment world (it adds a client account and prints `ips` instead of `managerIp`, `today`, `long` and `sample`). Each world gets one event per browser and language, so no run sees another run's guests: the ordering and count proofs depend on the exact guest set.
- The `link` and `noted` guests have 3 seats, so the link lets them answer for two: a link keeps the seats it was made with.
- The long list has 160 guests: the first 150 show and the button offers the other 10.
- The seed marks the sample event with `is_sample = 1` in D1, as the sample project does, and sets `answer_sessions = 1` on each check event.
- The allotment world: `self` answers through its link before the coordinator changes anything. `above` confirms 5 seats through the link, then the seed sets that guest's `answer_token.seats_max = 3`: the state migration 0020 leaves for a guest whose team cut the seats to 3 before that migration and who then confirmed 5 again through the old link. `within` answers fewer seats than allotted. The "Test media" category is switched off and on again.
- `guest-list-ui` does not fail on page errors: it prints them as `NOTE  browser problem, not counted: ...`. The time a teammate's close and reopen take to reach the list is a NOTE line too.
