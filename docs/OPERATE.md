# Operating your own copy of Protocol

For the person who puts Protocol on their own Cloudflare account and keeps it running. To try it on your own computer first, start with the [README](../README.md).

**About the commands**
- Run `pnpm install --frozen-lockfile` once at the root of the repository. Run every `wrangler` command below in `apps/api`.
- A `wrangler` command that names the deploy settings and has `--env=""`, or no `--env`, acts on **production**. `--env staging` acts on staging. Read each one twice before you press Enter.
- Screen labels are given in English. The app opens in Arabic. The language switch is on the sign-in page and in the platform console.

**Contents:** [1. What you need](#1-what-you-need) · [2. First deployment](#2-first-deployment) · [3. Settings and secrets](#3-settings-and-secrets) · [4. A staging copy](#4-a-staging-copy) · [5. Update and roll back](#5-update-and-roll-back) · [6. Back up and restore](#6-back-up-and-restore) · [7. WhatsApp](#7-whatsapp) · [8. Watch it](#8-watch-it) · [9. Incidents and account problems](#9-incidents-and-account-problems) · [10. Before real guests are in it](#10-before-real-guests-are-in-it)

## 1. What you need

**Required**

| What | Why |
|---|---|
| Node 24 and the pnpm version named in `package.json` | Build and deploy. The project's own checks run on Node 24. |
| A Cloudflare account with your domain [active on it](https://developers.cloudflare.com/dns/zone-setups/) | The app runs on a [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/). Cloudflare makes the DNS record and the certificate. |
| **Workers Paid**, from [$5 a month](https://developers.cloudflare.com/workers/platform/pricing/) | See below. |
| An [R2 subscription](https://developers.cloudflare.com/r2/get-started/) on that account | Guest photos and card backgrounds. It has a free monthly allowance, but you must complete the R2 checkout once. |

Protocol uses one Worker, one D1 database, one R2 bucket, one queue and one schedule that runs every five minutes. Cloudflare offers all of these on its free plan too, but the free plan stops a request after [10 ms of processor time](https://developers.cloudflare.com/workers/platform/limits/#cpu-time). Checking one password took 30 to 47 ms on an ordinary PC, so password sign-in does not fit. The paid plan also keeps 30 days of database history instead of 7.

**Needed for mail:** a [Resend](https://resend.com) account with a [verified domain](https://resend.com/docs/dashboard/domains/introduction). The app runs without it, but then nobody gets a password reset, nobody proves that an address is theirs, and you must pass on team invitations as links yourself. Whoever holds such a link can join, so send it privately. **Set mail up before real guests are in it.**

**Optional**

| Service | What it adds |
|---|---|
| Google sign-in | A "Sign in with Google" button |
| WhatsApp through 360dialog, or Meta's Cloud API | Invitations and replies on WhatsApp ([section 7](#7-whatsapp)) |
| An Anthropic API key | The assistant and AI help in imports, both optional. Each organisation switches them on for itself. AI help in imports sends names, positions and the rest of the rows it reads to Anthropic; [what goes out](DETAILS.md#the-optional-ai). |
| Sentry | Error reports, with guest data removed before they are sent |

**Built for Saudi Arabia.** Quiet hours, daily limits and "today" follow Riyadh time (UTC+3), and a phone number with no country code is read as Saudi. No setting changes this.

## 2. First deployment

### Step 1. Your settings files

The committed `wrangler.jsonc` and `site.json` are examples. Copy them. Git ignores the copies.

```sh
cp apps/api/wrangler.jsonc apps/api/wrangler.deploy.jsonc
cp apps/web/site.json apps/web/site.deploy.json
```

In `apps/web/site.deploy.json`:
- `operator` and `contactEmail`: who runs this copy, and where people write about privacy. Both appear on the public privacy page.
- `privacyUpdated`: the date on that page, as `YYYY-MM-DD`.
- `sourceUrl`: where the code of this copy can be read. Leave it if you run Protocol unchanged. If you change the code, the [licence](../LICENSE) asks you to offer your version to everyone who uses it: put its address here, and guests see the link on their answer page too.
- `noindexHosts`: your staging address, which search engines are told to leave out.

The web build reads this file. After you change it, build and deploy again.

### Step 2. Create the Cloudflare resources

In `apps/api`:

```sh
pnpm exec wrangler login
pnpm exec wrangler d1 create protocol
pnpm exec wrangler r2 bucket create protocol-files
pnpm exec wrangler queues create protocol-send
```

- If Wrangler offers to add a resource to your configuration, say no: the example already has the bindings. Copy the `database_id` that `d1 create` prints.
- **Where the data is kept is chosen now.** A D1 database's jurisdiction cannot be changed later. If your law asks for a region, read Cloudflare's pages for [D1](https://developers.cloudflare.com/d1/configuration/data-location/), [R2](https://developers.cloudflare.com/r2/reference/data-location/) and [Queues](https://developers.cloudflare.com/queues/configuration/data-location/) first.
- Keep the bucket private: no public address and no custom domain. Pictures leave only through the app, for signed-in people.

### Step 3. Fill in `wrangler.deploy.jsonc`

At the top level:
- `routes`: your address, for example `guests.your-domain.com`. It must not already have a CNAME record.
- `vars.BETTER_AUTH_URL`: the same address with `https://` and no slash at the end.
- `vars.MAIL_FROM`: an address on the domain you verified at Resend. `vars.MAIL_REPLY_TO` and `vars.SUPPORT_INBOX`: a mailbox somebody reads.
- `d1_databases[0].database_id`: the id from step 2.
- Leave `vars.ENVIRONMENT` as `production`. Leave the queue's `max_retries` at 10, because the code counts on that number.

Fill in the `staging` part when you make a [staging copy](#4-a-staging-copy).

### Step 4. The first secrets

Make two random values, one for each secret:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Put them in `apps/api/first-secrets.local`, which Git ignores:

```
BETTER_AUTH_SECRET=<first value>
CHANNEL_KEYS_SECRET=<second value>
RESEND_API_KEY=<a Resend key; leave the line out if you have none>
```

Save the values in a password manager too: Cloudflare never shows a secret again.

### Step 5. Database, build, deploy

```sh
cd apps/api
pnpm exec wrangler d1 migrations apply DB --remote --config wrangler.deploy.jsonc
pnpm --filter @protocol/web build
pnpm exec wrangler deploy --config wrangler.deploy.jsonc --env="" --secrets-file first-secrets.local
```

Delete `first-secrets.local` afterwards. Later deploys keep the secrets.

Check it:

```sh
curl https://<your address>/api/config
curl https://<your address>/api/invitations/none
```

The first shows that the Worker answers. The second reads the database: `{"error":"not_found"}` is right. `server_error` usually means that the migrations are not on this database.

### Step 6. Become the platform owner

The platform owner creates organisations. The app has no default account, and it makes nobody an owner by itself. You name the owner in a secret.

1. Open your address, choose "New invitation? Create your account" and sign up. With Resend set up, open the link it mails you, then sign in. You then see "No organisation available". That is expected.
2. In the same browser open `https://<your address>/api/me` and copy `user.id`.
3. Store it, and paste the id when asked:
   ```sh
   pnpm exec wrangler secret put PLATFORM_OWNERS --config wrangler.deploy.jsonc --env=""
   ```
4. Reload the app. It asks you to set up an authenticator app. Save the backup codes. The platform console then opens at `/console`.

`PLATFORM_OWNERS` also takes an email address, but only a confirmed one: by the link mailed at sign-up, or by Google sign-in. Without Resend, use the id.

### Step 7. The first organisation and its admin

1. In the console choose "New organisation". Give its name in Arabic, its name in English if it has one, and the admin's email. **The admin's email must differ from your own.** If you are both people, use a second address.
2. The organisation starts with a sample event of made-up guests. The admin gets an invitation that is valid for seven days. The screen also shows its link. Without Resend, send that link yourself, privately.
3. The admin opens the link, creates an account **with exactly that email**, opens the confirmation link mailed to it, signs in, accepts, and sets up an authenticator app. The app then leads them through the organisation's look, words, team and first event.

If the invitation runs out, the organisation's card offers "Invite the admin again" for as long as it has no member.

Anyone can create an account on your address. Without an invitation it opens nothing.

## 3. Settings and secrets

**Variables** sit in `wrangler.deploy.jsonc` under `vars` and change with a deploy. **Secrets** are set with the command below and make a new live version at once. Production and staging each have their own.

```sh
pnpm exec wrangler secret put <NAME> --config wrangler.deploy.jsonc --env=""
pnpm exec wrangler secret list --config wrangler.deploy.jsonc --env=""
```

| Name | Kind | Needed | What it does | Without it |
|---|---|---|---|---|
| `BETTER_AUTH_URL` | variable | yes | The app's own address: sign-in, links in messages, webhook addresses | Sign-in and every change are refused |
| `BETTER_AUTH_SECRET` | secret | yes | Signs sessions, seals authenticator keys, makes the links on invitation cards | The app does not work |
| `ENVIRONMENT` | variable | yes | `staging` turns on the test senders and a test error page, and keeps search engines out. **Never use `staging` on production.** Also names the environment in Sentry | Counts as `production` |
| `CHANNEL_KEYS_SECRET` | secret | for WhatsApp numbers of organisations | Seals each organisation's 360dialog key. Must be 32 random bytes in base64 | An organisation cannot connect its own number |
| `RESEND_API_KEY` | secret | for mail | Sends all mail | No mail: resets are not sent, addresses are not confirmed, invitations show a link to pass on, guests' emails fail |
| `MAIL_FROM` | variable | for mail | The sender's address | As above |
| `MAIL_REPLY_TO` | variable | no | Where replies to mail go | Replies go to `MAIL_FROM` |
| `GUEST_MAIL_ONLY_TO` | variable | on staging | Guest mail goes only to matching addresses, such as `test+*@your-domain.com`. Separate several with commas | Guest mail goes to any address |
| `PLATFORM_OWNERS` | secret | yes | Who may create organisations, run the shared WhatsApp number and answer support: user ids or confirmed emails, separated by commas | Nobody can create an organisation |
| `SUPPORT_STAFF` | secret | no | Who may answer support chats only. Same form | Only the owners answer |
| `SUPPORT_INBOX` | variable | no | Gets a mail when a user writes to support, without the message's text | New chats show only in the console |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | secret | no, both together | Sign in with Google | The button is hidden |
| `ANTHROPIC_API_KEY` | secret | no | The assistant and AI help in imports. You pay for the use | Both are off |
| `SMART_IMPORT_MODEL` | variable | no | The model for imports: `claude-opus-5-5` or `claude-haiku-5-5` | `claude-opus-5-5` |
| `SENTRY_DSN` | secret | no | Error reports from the Worker | Errors are only in Cloudflare's logs |
| `SENTRY_WEB_DSN` | secret | no | Error reports from browsers | Browser errors are not reported |
| `TRUSTED_ORIGINS` | variable | no | More addresses that may call the app, separated by commas | Only `BETTER_AUTH_URL` may |
| `WHATSAPP_PLATFORM_PROVIDER` | secret | for the shared number | `360dialog` or `meta` | No shared number |
| `WHATSAPP_PLATFORM_KEY` | secret | for the shared number | 360dialog's API key, or a Meta system user's token | No shared number |
| `WHATSAPP_PLATFORM_VERIFY_TOKEN` | secret | for the shared number | The secret part of the webhook's address, and Meta's webhook check | No shared number |
| `WHATSAPP_PLATFORM_PHONE_ID` | secret | with Meta | Meta's phone number id | No shared number through Meta |
| `WHATSAPP_PLATFORM_APP_SECRET` | secret | with Meta | Checks that a webhook comes from Meta | No shared number through Meta |
| `WHATSAPP_PLATFORM_WABA_ID` | variable | with Meta | WhatsApp Business Account id, to list the templates | Templates cannot be listed |
| `WHATSAPP_PLATFORM_DISPLAY_NUMBER` | variable | no | The number shown to organisations, such as `9665...` | No number is shown |

`SMART_IMPORT_FAKE` and `AUTO_CLOCK_TEST` are for tests. They work only on `localhost`.

The code reads variables and secrets the same way, so any variable can be a secret if you want it out of the file. Do not set one name both ways.

`wrangler.deploy.jsonc` also names four bindings: `DB` (database), `FILES` (bucket), `SEND_QUEUE` (queue) and `ASSETS` (the built screens). A deploy needs the bucket and the queue to exist.

**Google sign-in.** In Google Cloud, set up the [consent screen](https://support.google.com/cloud/answer/15549257) and create an [OAuth client](https://developers.google.com/identity/protocols/oauth2/web-server) of type "Web application". Its redirect address is `https://<your address>/api/auth/callback/google`. The app asks only for name, email and picture. Your privacy page is at `/privacy` and a page about the service at `/about`.

**Changing a secret**
- `BETTER_AUTH_SECRET`: everyone is signed out, and saved authenticator keys can no longer be read. Every admin and platform owner then needs [the authenticator steps](#someone-lost-their-authenticator). Change it only if it leaked.
- `CHANNEL_KEYS_SECRET`: every organisation with its own WhatsApp number must connect it again.
- `WHATSAPP_PLATFORM_VERIFY_TOKEN`: the webhook's address changes. Replies are lost until the provider has the new one.
- The others: make the new key, set it, check that it works, then delete the old key at the provider.

## 4. A staging copy

Staging is a second Worker with its own database, bucket and queue. Try every update and every restore there first, **with made-up guests only**.

What keeps it safe:
- `ENVIRONMENT=staging` lets an organisation choose a test sender for WhatsApp and for email under "Sending channels". It records the message and sends nothing.
- `GUEST_MAIL_ONLY_TO` stops guest mail to any address that does not match. It does not cover team invitations and password resets.
- Search engines are told to leave it out.

A real WhatsApp key on staging sends real messages. Do not put one there.

To make it, repeat section 2 with these changes:
1. Create `protocol-staging`, `protocol-staging-files` and `protocol-staging-send`.
2. Fill in `env.staging` in `wrangler.deploy.jsonc`. Put its address in `noindexHosts`.
3. Use `--env staging` in place of `--env=""`, and add it to the migrations command. Give staging its own random secrets.

`node scripts/seed-demo.mjs sql <folder> --invitations` writes `<folder>/seed.sql`, a demo organisation of invented guests. Create the accounts it names first (`ACCOUNTS` in `scripts/lib/demo.mjs`) on staging's sign-up page. Then load it. Loading it again resets the demo organisation:

```sh
pnpm exec wrangler d1 execute DB --remote --config wrangler.deploy.jsonc --env staging --file <folder>/seed.sql
```

## 5. Update and roll back

Do not update on the day of an event.

1. Get the new version. Compare `wrangler.jsonc` and `site.json` with your own copies, and carry over any new setting.
2. `pnpm install --frozen-lockfile`, then `pnpm --filter @protocol/web build`. The Worker serves the built files, so a deploy without a build ships the old screens.
3. Do steps 4 to 6 on staging first, then on production.
4. Note the database's [restore point](#6-back-up-and-restore).
5. **Migrations before the Worker.** The new code expects the new tables.
   ```sh
   pnpm exec wrangler d1 migrations list DB --remote --config wrangler.deploy.jsonc
   pnpm exec wrangler d1 migrations apply DB --remote --config wrangler.deploy.jsonc
   pnpm exec wrangler deploy --config wrangler.deploy.jsonc --env=""
   ```
   Between the last two commands the old code runs on the new tables, so keep them close together.
6. Run the two `curl` checks from section 2, sign in, and open an event.

**Roll back the Worker**

```sh
pnpm exec wrangler deployments list --config wrangler.deploy.jsonc --env=""
pnpm exec wrangler rollback <version id> --config wrangler.deploy.jsonc --env="" --message "why"
```

What a rollback cannot undo:
- **The database.** Migrations and data stay as they are. Before you roll back past a migration, make sure the older code can work with the newer tables. If you cannot tell, fix the problem in a new version instead.
- **Messages** that were already sent.
- A version whose database, bucket or queue is gone cannot come back. Cloudflare keeps the [100 newest versions](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/) and may delete others after 30 days.

Restoring the database is not a way to undo a deploy: it also removes every answer and edit since then.

## 6. Back up and restore

**What is covered.** D1's [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) is always on. It can put the database back to any minute of the last 30 days (7 on the free plan). It does not cover the pictures in R2, and it is gone if the database or the account is gone.

**A copy of your own.** The export holds every guest and every account. Keep it encrypted and outside the repository, and delete it when it has done its job. The database answers nobody while the export runs, so pick a quiet hour.

```sh
pnpm exec wrangler d1 export protocol --remote --config wrangler.deploy.jsonc --output <file outside the repo>.sql
```

**Before a risky change,** note a bookmark:

```sh
pnpm exec wrangler d1 time-travel info DB --config wrangler.deploy.jsonc --json
```

### Restore

A restore overwrites the database in place. Everything written after the chosen moment is lost, guests' answers included. The app also forgets which messages it sent after that moment. **A scheduled or automatic send that already went out can go out again.** So stop sending first.

1. **Stop the schedule.** Set `"triggers": { "crons": [] }` at the top level of `wrangler.deploy.jsonc` and deploy. Cloudflare can take [up to 15 minutes](https://developers.cloudflare.com/workers/configuration/cron-triggers/) to apply it.
2. **Stop the queue:** `pnpm exec wrangler queues pause-delivery protocol-send`
3. **Export the present state** with the command above, so that you can look up later answers.
4. **Find the bookmark.** Use the one you noted. If you have none, ask what a time stands for:
   ```sh
   pnpm exec wrangler d1 time-travel info DB --config wrangler.deploy.jsonc --timestamp 2027-01-15T10:40:00Z --json
   ```
5. **Restore to the bookmark,** and write down the `previous_bookmark` it prints. With `--json` it runs without asking.
   ```sh
   pnpm exec wrangler d1 time-travel restore DB --config wrangler.deploy.jsonc --bookmark <bookmark> --json
   ```
6. **Check.** What you wanted back is there, and the mistake is gone. If not, restore to `previous_bookmark`: that is the undo.
7. **Bring the tables up to date.** If the bookmark is older than a migration, run `migrations list` and `migrations apply` again.
8. **Before you start sending again,** open every event with sends. Cancel each scheduled send that already went out. Pause automatic sending where a rule already ran.
9. **Repeat every deletion** that somebody asked for after that moment (section 10). The restore brought the data back.
10. **Start again.** Run `pnpm exec wrangler queues resume-delivery protocol-send`, put the schedule back to `"*/5 * * * *"`, and deploy.

A picture deleted after the bookmark stays deleted, though the database may still name it. Upload it again.

**Prefer a bookmark to a time.** In our drills on a database of about 1 MB, a restore took 3 to 4 seconds, and restoring to a bookmark was right each time. Restoring by time soon after another restore once brought back the very change that restore had undone. A time mapped to the right state again only 30 to 70 seconds after the first write that followed the restore. So look at what a time maps to before you use it. Practise once on staging.

## 7. WhatsApp

An organisation can send in two ways. Its own number wins when both exist.

**Its own number, through 360dialog.** The organisation opens a 360dialog account, gets its template approved by Meta, and makes an API key. Its admin enters the key under "Sending channels". You need only `CHANNEL_KEYS_SECRET`. The organisation pays its provider. Send the first invitation to a phone of your own and answer it before a list goes out.

**One shared number that you run.** It sends for every organisation you switch on. You pay for the messages, and you answer to Meta for all of them.

### Set up the shared number

For both providers:
1. A Meta business portfolio for your company, with business verification. Until it is verified, Meta limits how many people a number can write to.
2. A phone number that is not in use on the WhatsApp apps, with a display name that belongs to your business. Never use a client's name.
3. The templates in [WHATSAPP-TEMPLATES.md](WHATSAPP-TEMPLATES.md). Names, languages and words must match exactly, and the link button must carry **your** address.
4. A verify token. It becomes part of a web address, so make it with this command:
   ```sh
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```

With **360dialog**: connect the number in [their hub](https://docs.360dialog.com) and make an API key. Set `WHATSAPP_PLATFORM_KEY`, `WHATSAPP_PLATFORM_VERIFY_TOKEN` and `WHATSAPP_PLATFORM_PROVIDER` (`360dialog`). Then open `/console`, "WhatsApp", and press "Point 360dialog's replies at Protocol". 360dialog does not sign its calls, so the token in the address is the only check. Keep it secret.

With **Meta's Cloud API** ([Meta's guide](https://developers.facebook.com/docs/whatsapp/cloud-api/get-started)):
1. Create a business app with WhatsApp, add the number and a payment method. Make a system user token with `whatsapp_business_messaging` and `whatsapp_business_management`.
2. Set `WHATSAPP_PLATFORM_KEY` (the token), `WHATSAPP_PLATFORM_PHONE_ID`, `WHATSAPP_PLATFORM_APP_SECRET`, `WHATSAPP_PLATFORM_VERIFY_TOKEN`, `WHATSAPP_PLATFORM_WABA_ID` and `WHATSAPP_PLATFORM_PROVIDER` (`meta`).
3. In the app's [webhook settings](https://developers.facebook.com/docs/whatsapp/cloud-api/guides/set-up-webhooks) enter `https://<your address>/api/hooks/whatsapp/platform/<verify token>` and the same token. Subscribe to `messages`, `message_template_status_update`, `message_template_quality_update`, `phone_number_quality_update` and `account_update`.

### Test it, then switch organisations on

1. In `/console`, "WhatsApp", the status says "Ready". Switch on one organisation with small limits. Without a change they are 500 messages a day and 5,000 a month.
2. In its sample event add a guest with your own number and send the invitation. Check that it arrives and names the organisation, that a button changes the guest's status, and that the console counts one message. Then delete the guest.
3. Do not press "Stop messages" on a number you need. It stops the shared number for that person in **every** organisation, and no screen undoes it.

The console's monthly usage table lists each organisation's messages by Meta's category, so you can charge them on.

### When sending stops

- **"Sending from Protocol's number is paused".** Meta warned about the number, a template or the account, and the app stopped every organisation's sends from it. Read the warning in WhatsApp Manager and fix the cause. Then press "Resume sending". Messages that failed meanwhile are not sent again by themselves.
- **One guest is held back (Meta error 131049).** Meta limits the marketing messages one person gets from all businesses. The app tries once more after at least 24 hours, if the guest has not answered and the event has not started. Until then, call or email.
- **Do not rely on the warning alone.** Meta may lower a number's quality without a webhook, and we have not confirmed that 360dialog passes on template and account warnings. Look at the number's quality and the templates' status before each large send.

## 8. Watch it

**Is it up?** Let an uptime service ask for both addresses every minute:
- `/api/config` answers `200` when the Worker runs. It does not touch the database.
- `/api/invitations/none` answers `404` with `not_found` when the database answers too. `500` or `503` is a fault.

**Logs.** In the Cloudflare dashboard, open the Worker, then "Observability". The app writes short lines without guest data. It leaves out Cloudflare's own request lines, because an invitation's address is its secret. Cloudflare keeps logs for [up to 7 days](https://developers.cloudflare.com/workers/observability/logs/workers-logs/#limits). `pnpm exec wrangler tail protocol` shows them live, but **with request addresses**, so do not save or share its output.

| Line starts with | Meaning |
|---|---|
| `unhandled` | An error in the code. The short code is the one the user saw |
| `busy` | The database was overloaded for a moment; the user was asked to try again |
| `mail failed` | Resend refused a mail or did not answer; its status code follows |
| `send error` | A queued message hit an error. It is tried again |
| `dispatch error`, `auto error` | A scheduled or an automatic send failed to start |
| `platform_whatsapp hold` | The shared WhatsApp number is paused (section 7) |
| `platform_hook bad_signature` | A webhook did not carry Meta's signature: check the app secret |

**Sentry**, if you set it, gets errors from the Worker and from browsers. Create your own [alerts](https://docs.sentry.io/product/alerts/) there. The app does not make any.

**The schedule** runs every five minutes. It starts scheduled sends and automatic rules, retries held WhatsApp messages, clears old counters, deletes for good the events that were deleted more than 30 days ago, and removes their pictures. If a send still says "Scheduled" ten minutes after its time, the schedule is not running. Look under the Worker's "Settings", "Trigger events".

**The queue** carries each invitation. `pnpm exec wrangler queues info protocol-send` shows its state. A message that fails for a passing reason is tried again, and one that keeps failing is marked as failed on the event's Invitations page.

**Mail.** The app does not hear about bounces. A mail that Resend accepted stays "sent" even if it bounces later. After a large send, read the bounces in Resend. Its default limit is [10 requests a second](https://resend.com/docs/api-reference/rate-limit); the app tries a refused guest email again.

**Support chats** arrive in `/console`, "Support inbox".

## 9. Incidents and account problems

1. **Size it.** One person or everyone? One organisation or all? Look at the two addresses in section 8, the logs and [Cloudflare's status](https://www.cloudflarestatus.com).
2. **Stop the harm:**

| What happened | Do this |
|---|---|
| It broke right after a deploy | Roll back (section 5) |
| Data is wrong or lost | Stop changing things. Note the time and a bookmark, then decide about a restore (section 6) |
| Messages are going out that should not | `pnpm exec wrangler queues pause-delivery protocol-send`. Cancel scheduled sends in the app, and close the event: its waiting messages are then dropped. Resume with `queues resume-delivery` |
| A secret leaked | Change it (section 3), then check what it gave access to |
| Resend, 360dialog, Meta, Google or Anthropic is down | The rest works. Call guests, use password sign-in, enter answers by hand |

3. **Tell the people affected** in plain words: what works, what does not, and when they hear from you next. If guest data reached somebody it should not have, your law may set a deadline for reporting it.
4. **Afterwards,** write down the time, cause and fix, without guest data.

**Before each event,** ask the team to save the guest list as Excel and the report as PDF. That is their list if the app or the network fails.

### Someone lost their authenticator

They should try a backup code first ("Cannot open the app? Use a backup code"). If they have none, **no screen helps: you must edit the database.** Confirm who they are in a second way, such as a call to a number you already had. Never act on an email alone.

```sh
pnpm exec wrangler d1 execute DB --remote --config wrangler.deploy.jsonc --command "SELECT id FROM \"user\" WHERE email = '<address in small letters>'"
pnpm exec wrangler d1 execute DB --remote --config wrangler.deploy.jsonc --command "DELETE FROM two_factor WHERE user_id = '<id>'; UPDATE \"user\" SET two_factor_enabled = 0 WHERE id = '<id>'; DELETE FROM session WHERE user_id = '<id>'"
```

They sign in again, and an admin or platform owner must set up a new authenticator before anything else opens. The same steps move an authenticator to a new phone. Ten wrong codes lock an account for 15 minutes, and waiting is the fix.

### Someone cannot sign in with their password

- After 5 wrong passwords an account waits 30 seconds, then longer each time, up to an hour. After 100 in a row, only "Forgot password?" opens it. A browser that signed in to the account in the last 30 days skips the wait, and after 100 gets one try every 30 seconds.
- "We sent you an email. Open its link, then sign in" after a new account, or when the address is not confirmed yet. Each try sends a new link, valid for a day. A password reset confirms it too.
- A new password clears the count. Google sign-in is not held.
- Many wrong passwords can mean that someone is guessing. Ask the account's owner.

<a id="before-real-guests"></a>

## 10. Before real guests are in it

You are responsible for these people's names, phone numbers and photos. The project gives you software, not legal advice.

**The privacy page is a starting text.** It is public at `/privacy`, built from `apps/web/site/privacy.html`. Read every line. Change what is not true for your copy, in both languages, and name only the services you use. In particular:

- **"We delete it within thirty days."** The app has no button that deletes an account or an organisation. You do it by hand, below. If you cannot keep that promise, change the sentence.
- **Deleting in the app is not erasing.** A deleted event is erased after 30 days. A single deleted guest is only hidden, and stays in the database until the whole event is erased. A WhatsApp reply that matched no guest keeps its number and text until you erase it by hand.
- **Database history outlives a deletion.** Time Travel can bring erased data back for up to 30 more days, and your own exports keep it for as long as you keep them. Say so, or shorten what you keep.

**The law is yours to check.** Find out what your country, and the guests' countries, ask for: a legal reason to hold the data, consent for messages, where data may be stored, contracts with the services you use, how fast you must answer a request, and whom to tell after a leak.

**Then check that:**
- [ ] `ENVIRONMENT` is `production`, and `/api/config` says so.
- [ ] A password reset reaches a mailbox outside your company.
- [ ] One invitation went to your own phone or mailbox, and your answer changed the guest's status.
- [ ] You restored staging once.
- [ ] Somebody gets the alerts, and reads the privacy and support mailboxes.
- [ ] At least two people can reach the Cloudflare account, and the secrets are in a password manager.
- [ ] The sample event and your test guests are deleted.

### Erase data by hand

Note a bookmark first, and try the same file on staging. Replace the id in capitals, save the lines as a `.sql` file outside the repository, and run it:

```sh
pnpm exec wrangler d1 execute DB --remote --config wrangler.deploy.jsonc --file <file>.sql
```

**One guest.** Find the rows with `SELECT id, event_id, name FROM guest WHERE org_id = '...' AND phone = '05...'`. Two people can share a number, so keep only the rows of the person who asked, and repeat these three lines for each. The first clears the phone from the record of messages sent through a shared WhatsApp number. If the person is in no other event, the schedule removes their directory entry and photo a day or more later.

```sql
UPDATE platform_send SET to_key = '' WHERE message_id IN (SELECT id FROM message WHERE guest_id = 'GUEST_ID');
DELETE FROM activity WHERE guest_id = 'GUEST_ID';
DELETE FROM guest WHERE id = 'GUEST_ID';
```

A WhatsApp reply that matched no guest is kept on its own. Read those with `SELECT id, body FROM message WHERE org_id = '...' AND guest_id IS NULL AND to_key = '9665...'`, and delete the ones this person wrote by their `id`.

If they asked not to be contacted, their number stays on the "do not message" list on purpose.

**One account.** Remove the person from their organisation in the app first. Their name can remain in that organisation on what they changed last (guests, directory entries, cards, halls, tables, seats, arrivals, message rules) and on old sends, imports and consent records.

```sql
UPDATE event SET created_by = NULL WHERE created_by = 'USER_ID';
UPDATE activity SET user_id = NULL, user_name = NULL WHERE user_id = 'USER_ID';
DELETE FROM "user" WHERE id = 'USER_ID';
```

**A whole organisation.** The first two lines hand its pictures to the schedule, which deletes them from R2, up to 100 in each run. Accounts of its members remain: erase them one by one. D1 stops a statement after 30 seconds, so for a very large organisation delete its events in the app first and let the schedule erase them.

```sql
INSERT OR IGNORE INTO person_photo_cleanup (r2_key) SELECT r2_key FROM person_photo WHERE org_id = 'ORG_ID';
INSERT OR IGNORE INTO person_photo_cleanup (r2_key) SELECT background_key FROM card_design WHERE org_id = 'ORG_ID' AND background_key IS NOT NULL;
DELETE FROM activity WHERE org_id = 'ORG_ID';
DELETE FROM import_job WHERE org_id = 'ORG_ID';
DELETE FROM assistant_request WHERE org_id = 'ORG_ID';
DELETE FROM organization WHERE id = 'ORG_ID';
```
