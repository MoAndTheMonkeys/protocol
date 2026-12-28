# The demo organisation

An invented wedding with 180 invented guests and six accounts: one for every role (admin, event manager, coordinator, client, door staff) and a second coordinator. `vp demo` runs it for a person to try; three checks run on it.

## Sub-features

- `demo-try` `vp demo`: the app for a person who sees it for the first time, dated today, with a hall and seated guests.
- `demo-roles` each role signs in and reads what it should: the admin, the event manager, the coordinator, the client's report, and door staff, who get the door list on the wedding's day only.
- `demo-flow` a walk through the app: the list on a phone, a status, a messy sheet imported and undone, the branding with a logo.
- `demo-conflict` two phones on one guest: a teammate's change made while this phone saves is never overwritten, for a seat change and for a delete.

## How to get to it (user POV)

- `pnpm demo`, then sign in as one of the accounts it prints. The wedding is the organisation's first event.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines. `vp demo` and the API check need no browser lines.

- **By hand.** `vp demo`. Nothing checks this mode by itself: `demo-api` runs on the same accounts and guests with the usual date and no hall.
- **API.** `vp run demo-api`. `scripts/demo-check.mjs`: all five roles, one at a time.
- **Two phones.** `vp run conflict-ui`. `scripts/ui-conflict.cjs`, WebKit iPhone, Arabic.
- **The walk.** `vp run walkthrough-ui`. `scripts/ui-walkthrough.cjs`, WebKit iPhone for the phones and a laptop window for the admin, Arabic, on the sheet and logo `seed-demo.mjs sheet` makes.
- **Proof.** `run.log` and `shots/`.

## Gotchas

- `scripts/demo-local-seed.mjs <base> <the Worker's --persist-to folder> [Wrangler environment] [--to-try-out]` makes the data. It signs the six accounts up with random passwords (`ACCOUNTS` in `scripts/lib/demo.mjs`), loads the demo SQL with `wrangler d1 execute DB --local`, and turns the admin's authenticator on. It prints the base and the accounts (email, password, and the admin's key) as JSON.
- `--to-try-out` is what `vp demo` adds. The wedding is dated today in Riyadh, it has a hall of 15 tables, room for all of the main session, with most of the first session's confirmed guests seated and five left without a seat, and the fake WhatsApp and mail senders are connected. The rows only the checks need are left out.
- Door staff open the door list on the event's day only: that date from midnight to 6 the next morning, Riyadh time. A `vp demo` left running past that closes the door: start it again.
- A local Worker runs no cron by itself. In `vp demo` a send at a set time or an automatic invitation waits until you open `<address>/cdn-cgi/local/scheduled?cron=*/5+*+*+*+*`.
- Without `--to-try-out` the wedding is dated 24 December 2026 and has no hall. `demo-check.mjs` then proves the closed door on another day; the door list itself is proven by the seating checks ([door-seating.md](door-seating.md)).
- The demo SQL empties everything the demo organisation holds, the assistant log, support chats and the people directory included. Members whose id starts with `mem_keep_` stay: use it for a member you want to keep when you load the demo again.
- `ACCOUNTS` is the one list of accounts: `demo-check.mjs` reads it, so a new account needs no second edit there.
- The demo organisation is already set up: the first run stays closed and its checklist hidden. Its event kinds come back as the six built-in rows on first read. The app starts in Protocol's neutral look.
- The demo wedding is sample data (`is_sample = 1`). Its history holds calls over the last three days, more of them recent. Every guest becomes a person by the backfill SQL of migration `0007_people.sql` itself.
- `org_iso_check` is a second organisation with one event (`ev_iso_check`) and one guest (`gst_iso_check`) and no members: `demo-check.mjs` proves the demo accounts cannot read or change them.
- For the checks the SQL also empties messages, batches, channels, the fake outbox and `hit_counter`, and seeds the other organisation's sent invitation with the link `isocheck-token-local-only-0001` and a closed demo event `ev_closed_check` with the link `closedcheck-token-local-only-0001`. Both links belong to invented guests.
- The messy sheet (`seed-demo.mjs sheet`) is what a family member would send: a title row, headers in their own words, honorifics inside the name, phones in every format, words for counts and answers, seven people already on the list written a little differently, one person twice (row 4 copied to row 10), and three rows that cannot be imported (no name, the name «؟», 750 seats).
