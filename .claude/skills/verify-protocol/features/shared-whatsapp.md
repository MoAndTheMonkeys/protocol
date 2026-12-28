# The shared Protocol WhatsApp number

Protocol runs one WhatsApp number for organisations with none of their own. A platform owner switches it on per organisation with daily and monthly limits. When WhatsApp holds a message back for one guest (131049), Protocol tries once more a day later and the screens say why.

## Sub-features

- `wa-console` the console's WhatsApp tab: the hold and its release, the switch and limits per organisation, monthly usage.
- `wa-channel-page` the organisation's channel page says which number sends for it: the shared one, its own, or none.
- `wa-routing` buttons, statuses, free text and stop routed to the right organisation; Meta's GET check and the signature.
- `wa-held` 131049, 131050 and 130472 on the results and a guest's history, with the reason and the next step; the retry marked «إعادة تلقائية».
- `wa-held-retry` one retry at least a day later, never for a guest who answered, never beside a send by hand.

## How to get to it (user POV)

- Platform owner: `/console`, the WhatsApp tab. Admin: `/settings`, channels. Team: the Invitations results and a guest's message history.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **API.** `vp run platform-whatsapp-api` (`platform-whatsapp-check.mjs`) and `vp run whatsapp-held-api` (`whatsapp-held-check.mjs`, the cron's clock set by hand, 58 PASS lines; the retry's own rules and its races with the queue are proven in `apps/api/test/heldRetry.test.ts`, and the script proves the route's answer, `heldRetry`: due, tried or null).
- **Screens.** `vp run platform-whatsapp-ui` (`ui-platform-whatsapp.cjs`) and `vp run whatsapp-held-ui` (`ui-whatsapp-held.cjs`), both WebKit iPhone 15, Arabic and English.
- **Proof.** `run.log` and `shots/`.

## Gotchas

- The provider is the Worker's fake one, honoured only when `BETTER_AUTH_URL` is a loopback address. No call reaches Meta or 360dialog.
- The fake decides by the number's end: `0597` is held back (131049), `0596` has marketing messages off (131050).
- As with Meta, a send is accepted and a webhook status then says 131049 (or 130472 for Meta's test group). The scripts sign that status as Meta does (`x-hub-signature-256`, HMAC-SHA256 of the raw body with the app secret). The driver makes the verify token and the app secret per check and gives the same values to the script and the seed (`PW_VERIFY_TOKEN`, `PW_APP_SECRET`).
- The cron retries a held-back message once, a day later. The scripts move the cron's clock (see `SKILL.md`, the cron).
- `whatsapp-held-check.mjs` waits after each cron run until every named event's `auto_rule.last_run_at` equals the time, then until the message count stops changing and nothing is queued or sending (up to 30 s; past that it prints a NOTE). The held-back retry runs after the automatic rules in the same run.
- A platform owner switches the shared number on in the console; the scripts write the same `platform_whatsapp_org` row by SQL. In `whatsapp-held-check.mjs` organisation A uses the shared number, B its own fake number, and C the shared number with a small limit (5 a day, then 1 while the retry is due).
- The messages list carries each failure's code, which the screen turns into words (`strings.ts`, `failReason`).
- The monthly-limit proof needs a send on an earlier day of the month, so `platform-whatsapp-check.mjs` moves one ledger row to the 1st (Riyadh). On the 1st there is no earlier day and the run prints 2 fewer PASS lines: compare PASS counts across days with that in mind.
- `platform-whatsapp-check.mjs` stops with exit 2 when the database already holds `owner@platform-check.test`: it needs a fresh database.
- `platform-whatsapp-ui` needs `owner@platform-ui.test` in `PLATFORM_OWNERS` (`checks.mjs` sets it). Organisation C has its own number through a 360dialog `channel_connection` row; the page needs no key to show it. Organisations B and C get an event each, so their admins land in the app, not the first run.
- Not covered: an organisation's own 360dialog number, and delivery by a real number.
