# Invitations and the guest's answer

The team sends an invitation by WhatsApp or email from the guest list or the Invitations page, at once or at a set time. The guest answers on a page of their own, from a link: attend with a number of seats, decline, or stop messages. Automatic rules send invitations and reminders by themselves.

## Sub-features

- `inv-channels` channel settings: the fake sender, the email sender name.
- `inv-send` a send from the guest list (select, the sheet, the consent box) and from the Invitations page; results on the rows.
- `inv-schedule` a send at a set time, cancelling it, the cron sending it.
- `inv-replies` replies arriving: read, answered, free text that needs a call, a failure; a guest's message history. When a second question arrives during follow-up, the new call mark stays until the host clears it.
- `inv-answer-page` the guest's page in Arabic and English: attend with fewer seats, change, decline, stop messages, a bad link, a closed event, the seat limit from the team's allotment.
- `inv-reminders` reminders and the email fallback.
- `inv-auto` the automatic card: each rule's switch and settings, the next sends, what is held back and why, the log, quiet hours; a save made before a teammate's change is refused and the card shows the teammate's rules.
- `inv-auto-pause` a pause against a backlog: an automatic message already queued when the event or the organisation is paused is withdrawn, not sent, the card holds the guest back as paused, and the guest gets one invitation after the pause; a send by hand still goes while paused, also to a guest whose stopped automatic message is still queued, and takes its place.
- `inv-one-send` one invitation per guest and channel whoever queued it: a scheduled WhatsApp invitation whose guest the automatic rules invited first skips that guest, as a send by hand does.
- `inv-old-link` a guest's number or email corrected after a link went out: the guest's panel and the person's page offer «أوقف الرابط القديم وأرسل رابطا جديدا»; nothing stops until it is pressed, and an email added beside the number offers nothing.
- `inv-readonly` the coordinator's read-only view.

## How to get to it (user POV)

- An event's guest list: select guests, «إرسال دعوة». `/e/<id>/invitations` with its tabs: the composer (who, message, when; «تغيير» opens the audience's filters, the approved template folds open to the list), the results (a funnel whose lines filter the guests, then the sends), «تلقائي» (each rule's details fold under «الخيارات»; the save button shows once something changed).
- The guest: the link in the message, `/a/<token>`.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **API.** `vp run invitations-api`. `scripts/invitations-check.mjs` on the demo organisation: permissions, sending, idempotency, retries, the answer page, webhook buttons and statuses, stop, reminders, revoke, rate limit, isolation, and the staging mail guard.
- **Screens on a phone.** `vp run invitations-ui`. `scripts/ui-invitations.cjs`, WebKit iPhone 15: the whole flow above with the fake sender, the answer page in Arabic and English, the coordinator's view.
- **Allotments, fallbacks, cards.** `vp run invitations-more-ui`. `scripts/ui-invitations-more.cjs`, Chromium 1440x900 and WebKit iPhone 15, Arabic and English.
- **Automatic sending.** `vp run auto-invite-api` (`auto-invite-check.mjs`, the cron's clock set by hand) and `vp run auto-ui` (`ui-auto.cjs`, WebKit iPhone 15, Arabic and English; manager, coordinator, admin).
- **Proof.** `run.log` and `shots/`.

## Gotchas

- A Mac hands back a downloaded file's Arabic name with some letters split in two, so `ui-invitations-more.cjs` joins them again before it compares the name.
- These Workers run in Wrangler's `staging` environment (its own local D1 and queue), still on `127.0.0.1`. Nothing reaches WhatsApp or a mailbox: the senders are the fake ones.
- `invitations-api` and `invitations-ui` start from `scripts/demo-local-seed.mjs`: the demo wedding and six accounts with random passwords.
- The fake WhatsApp sender (`apps/api/src/channels/fake.ts`) fails a number ending in `0599` for good (Meta's 131026) and answers 503 for one ending in `0598`, which the queue retries.
- `invitations-check.mjs` sends again only to guests whose invitation did not fail to prove idempotency: a failed invitation may be queued again on purpose.
- The webhook and one-click unsubscribe calls go without an `Origin` header, as a provider or a mail service sends none.
- The reminder in an open chat goes to a guest who wrote within 24 hours, so it goes as two reply buttons, not a template.
- `invitations-check.mjs` runs the scheduled handler by hand once the scheduled send falls due, about 67 s in.
- The staging mail guard: the `staging` environment in `apps/api/wrangler.jsonc` mails guests only at `GUEST_MAIL_ONLY_TO` (`test+*@example.com`). `invitations-check.mjs` switches email to the real mail service, which a local Worker has no key for. An allowed address then fails for the missing key, and any other address is held back before that, with `address_not_allowed_here`. Nothing is mailed either way.
- The answer page sets its title in an effect, one turn after the «سأحضر» button is drawn: read at once it is still empty (seen once on a slow runner). `invitations-ui` waits up to 5 s for it.
- The stop link in the invitation mail's footer (`/a/<token>?stop=1`) asks first, so a mail scanner that opens it stops nothing. A guest already stopped is not asked again.
- `invitations-ui` sends replies and statuses through the fake provider's webhook address from `/api/check/outbox`, as the provider would. That address holds a secret, so the "stopped" line masks it and every answer token.
- Quiet hours with the same start and end (00:00 to 00:00) mean no quiet hours.
- `auto-invite-check.mjs`'s last section is the outside sender's: a sheet nobody handed over starts no reminder ([outside-sender.md](outside-sender.md)).
- `auto-invite-check.mjs` moves the cron's clock forward only, and every run is on or after tomorrow in Riyadh. The card is read at a time with the `x-auto-now` header, under the same rule as the clock.
- In `auto-invite-check.mjs` a guest whose WhatsApp fails for good falls back to email when it has an address, and gets the call flag when it has none.
- `auto-invite-check.mjs`'s paused backlog: a local queue delivers a message within a second, so no pause can land while one waits. The check writes the waiting message itself (queued, no attempt, 20 minutes old by the real clock, with the planner's own dedupe key), as a run whose queue job was lost leaves it; the cron puts it back on the queue (`requeueStale` reads the real clock, not the set one) and the queue must withdraw it. After the pause the planner invites the guest itself, so "exactly one" counts the fake sender's mails to that address. For the send by hand that takes a stopped message's place, the waiting message is written fresh (0 minutes old), so the cron leaves it queued and only the send by hand can remove it.
- `auto-invite-check.mjs`'s scheduled send needs 65 real seconds to fall due (a send is scheduled at least a minute ahead, and `dispatchDue` reads the real clock); the paused backlog lines run during that wait. The check adds about 70 s to `auto-invite-api`.
- `auto-invite-check.mjs`'s log check looks for a phone number's own shape (`9665` plus 8 digits, or `05` plus 8, standing alone), because times in the log are long numbers too.
- `auto-invite-check.mjs`'s shared-number section switches organisation B on by writing `platform_whatsapp_org` (a platform owner's switch) and holds it with a `platform_alert` row: WhatsApp then waits, email still goes, and nobody is flagged for a call over the hold.
- `auto-ui`, a save made before a teammate paused the rules: the manager unticks a rule, the admin pauses through the API from a second context, the manager saves; the line passes when the save is refused, the card names the change and shows the pause, and the server kept it. The admin then resumes, so the later lines see the rules running.
- `auto-ui`'s seed runs the cron at the real time (the invitations go, the call flag is set, the failing number fails), waits until 5 automatic messages have settled, runs the cron again so the failed WhatsApp falls back, then adds a guest for the "next batch" line.
- Not covered: WhatsApp quick-reply answers on a real number, real delivery, the pause switches on a screen, and mail through the real mail service.
