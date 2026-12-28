# Sign-in

A person signs in with an email and a password; an organisation's admin must also pass the authenticator step, and is taken to its set-up at the first sign-in. Too many wrong passwords slow an account down, then stop it until a reset. A browser that signed in to the account before is not held.

## Sub-features

- `signin-password` sign up, sign in, sign out, sign out everywhere, the session.
- `signin-authenticator` an admin without the authenticator lands on its set-up (QR code, key, 10 backup codes), then on the app.
- `signin-throttle` the doubling wait after wrong passwords, the stop at 100, the reset, a burst of tries.
- `signin-roles` what each role reaches after sign-in, and that one organisation never reads another's rows.
- `signin-export` the guest list's summary and Excel export without phones, closed events read only, the events list and search.

## How to get to it (user POV)

- `/signin`, then the app sends the person on: `/two-factor` for the code, the authenticator set-up for a new admin, home otherwise.
- The menu button «القائمة», then «الخروج من كل الأجهزة».

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **API rules.** `vp run core-api`. `scripts/core-check.mjs` signs up invented accounts and proves the throttle, roles, isolation, deleted events and the assistant's monthly cap. The Worker gets a placeholder model key, so the one request that passes the cap fails upstream.
- **The screens.** `vp run core-ui`. `scripts/ui-core.cjs` walks the admin's first sign-in on an iPhone in WebKit, in Arabic: the authenticator set-up, the guest list, the export, a closed event, the events list, sign out everywhere, the assistant's usage meter in Settings, reopening an event, home.
- **A running Protocol.** `vp run smoke`. `scripts/smoke.mjs` signs up one account and reads the public routes.
- **Proof.** `run.log` of each check, and `shots/` of `core-ui`.

## Gotchas

- `core-ui` and `core-api` need the assistant to count as set up (`ANTHROPIC_API_KEY` in `checks.mjs`, a placeholder): without it the usage meter is not drawn and the cap answers 503.
- Google sign-in is not covered: no check has a Google account.
- Better Auth allows 10 sign-in tries a minute from one address; the scripts send each client's own `cf-connecting-ip`, which a local Worker accepts. `core-api` takes a random `10.x.y` network per run, so one run's counts never reach the next, and the per-address limits stay apart from the account lockout. An address Better Auth cannot read shares one count. On Cloudflare that header is Cloudflare's own.
- The sign-in rate-limit proof uses a different email on each try, so the per-account password throttle stays out of it.
- `/two-factor/verify-totp` allows 5 tries a minute (`auth.ts`), which replaces the two-factor plugin's own 3 in 10 seconds.
- The lockout proof uses the manager's account: the authenticator is open to every role and required only for admins.
- `core-ui`'s seed gives the admin no authenticator: the screen check enrols it. The seed writes 17 finished assistant requests for this month (about 3.40 dollars) for the usage meter.
- `core-ui`: after the authenticator set-up, the "done" note can give way to the home page as soon as the session reads the new step, so the script takes either, also after the note has shown: its button can go before the tap lands (a 30 s click timeout on a busy two-core runner). A sign-in lands on the home dashboard; the list opens from there.
- `core-ui`: the admin's second phone waits for the next 30-second code (up to 31 s) before it signs in, because the first phone used the current one.
