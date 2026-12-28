# Notes on the code

The code carries no comments (AGENTS.md). What the code cannot say, an outside constraint, a measured number, a provider or browser quirk, a product decision, lives here, under the file it explains. Each note names the code it explains. When you change that code, change its note in the same commit; when the code goes, its note goes.

The proof scripts in `scripts/`, the verify driver and the workflows keep their notes in the verify skill instead: `.claude/skills/verify-protocol/SKILL.md` for what they share, `features/<feature>.md` for each check's gotchas, `features/by-hand.md` for every script run by hand.

## API: Worker, invitations, channels, configuration (apps/api)

### apps/api/wrangler.jsonc
- The file is an example that also runs on your own machine (`pnpm dev:api`): its addresses are `example.com` and its database ids are placeholders. Your own values live in the git-ignored `apps/api/wrangler.deploy.jsonc`, which the package's `deploy` and `migrate:remote` commands name with `--config`.
- `observability.logs.invocation_logs: false`: only the app's own console lines are kept; invocation logs would keep every request address, and an invitation link's address is its secret.
- `vars.SUPPORT_INBOX`: a shared mailbox, not a person's. The platform team's addresses (`PLATFORM_OWNERS`, `SUPPORT_STAFF`) are set as Worker secrets, so no person's address sits in git.
- `queues`: messages carry ids only. Create once with `wrangler queues create protocol-send` (docs/OPERATE.md). Staging has its own queue, `protocol-staging-send`.
- `r2_buckets` (`FILES`): private, read only through signed-in routes (src/files.ts). Create the bucket before the first deploy, or the deploy fails (docs/OPERATE.md).
- `env.staging`: its own Worker and database, fake data only, emptied after every test. `--env staging` picks it; the same command without it acts on production.
- `env.staging.assets.run_worker_first`: staging serves its pages straight from the assets, as production does, so a speed measured on staging is what production's users get: through the Worker the page's last byte came about 270 ms after its first. The Worker still answers `/robots.txt`; staging's `X-Robots-Tag` on pages comes from the host rule the web build writes for each of `noindexHosts` in `apps/web/site.json` (`apps/web/build/pageShell.ts`).
- `env.staging.vars.GUEST_MAIL_ONLY_TO`: guest invitations by mail reach only addresses that match this pattern, so a test never writes to a stranger.

### apps/api/vitest.config.ts
- `cloudflare:workers` alias: unit tests run in Node, so the Workers runtime module is a stub with no bindings.
- `PREBUNDLED_DEPENDENCIES`: Vite bundles these once per machine (`deps.optimizer.ssr`, kept in `node_modules/.vite`), so a test file loads each as one module instead of hundreds. Importing the Worker's routes took about 1.2 s per test file without it, mostly Sentry and Better Auth; the API's quick tests went from 7.5 s to 5.2 s on a desktop machine. A package missing from the list still works, only slower: add a package the routes import when it shows high in `vitest run --experimental.importDurations.print`.

### apps/api/src/roles-ac.ts
- `roles`: roles as Better Auth's organization plugin knows them; only admins may manage members and invitations through it. Protocol's own permissions live in @protocol/domain (permissions.ts).

### apps/api/src/sample.ts
- `D1_MAX_BOUND_VALUES`: D1 takes at most 100 bound values in one statement, so multi-row inserts are split by each row's bound-value count.

### apps/api/src/files.ts
- `fileStore`: Cloudflare R2 behind one small interface so the store can be swapped or faked in tests. Nothing is public: a picture leaves only through a signed-in route of its own organisation (routes/photos.ts, routes/cards.ts).
- `R2_MAX_DELETE_KEYS`: R2 deletes at most 1,000 keys per call.

### apps/api/src/monitoring.ts
- `scrubEvent`: error reports to Sentry carry no guest data. An error's text is hidden because a database error's text carries the query's values; kind, stack, route and log reference stay. Addresses lose invitation ids, reset tokens and query strings.
- `NOTHING_EXTRA`: Sentry 11 collects bodies, headers, query strings, database values and AI prompts unless told not to.

### apps/api/src/context.ts
- `requireMember` / `requirePlatform`: an admin (or a platform team member) without the authenticator step gets `two_factor_required` until it is set up. Every session of a person who has it on passed it: a password sign-in through Better Auth's twoFactor plugin, a Google sign-in through auth.ts, and turning it on signs out the other sessions.
- `accessOf`: the `reach` hash lets a screen tell an answer asked for before "who am I" answered (apps/web/early.js) from one made for another access.
- `sessionOf`: Better Auth's `auth.api.getSession` called from our code drops the cookie it sets when it renews a session a day old, unless asked for it with `returnHeaders`. `sessionOf` keeps it in `sessionCookies`, and the `/api/*` middleware in index.ts appends it to the final answer, so a route that returns its own `Response` (a photo, a screenshot) passes it on too. An active person's cookie then keeps seven days from its last renewal instead of running out seven days after sign-in.
- `runBatch`: each D1 batch is all or nothing; a list longer than `STATEMENTS_PER_D1_BATCH` runs as several transactions, so it is not atomic as a whole. An import is one batch instead (routes/imports.ts).
- `requireMember`: the membership and the events it is narrowed to are read in one batch on every request and never kept for the next one, so a person taken out loses access on their next request.

### apps/api/src/eventAccess.ts
- `D1_SAFE_BOUND_VALUES`: D1 binds at most 100 values in one statement; 90 leaves room for the other bound values.
- `notPurgedEventIds`: soft-deleted events (within their 30 days) stay assigned so a restore keeps them; purged ones are dropped.

### apps/api/src/env.ts
- `WHATSAPP_PLATFORM_*`: the shared Protocol WhatsApp number (docs/OPERATE.md); secrets, never D1. `WHATSAPP_PLATFORM_PROVIDER` is "360dialog" or "meta" ("fake" only on a loopback address). `WHATSAPP_PLATFORM_KEY` is 360dialog's API key or Meta's system user token; `WHATSAPP_PLATFORM_PHONE_ID` is Meta's phone number id; `WHATSAPP_PLATFORM_APP_SECRET` checks Meta's webhook signatures; `WHATSAPP_PLATFORM_VERIFY_TOKEN` answers Meta's webhook check and is the secret part of the shared webhook's address for both providers.
- `WHATSAPP_PLATFORM_WABA_ID` / `WHATSAPP_PLATFORM_DISPLAY_NUMBER`: vars, not secrets. Listing Meta templates needs the WhatsApp Business Account id, not the phone id; the display number (966...) is shown on the channel page.

### apps/api/src/auth.ts
- `secondStepEverywhere`: the authenticator step. Better Auth's twoFactor plugin asks for it on a password sign-in only; its documentation leaves other sign-in methods to the app ("add custom hook handling for those endpoints"). This plugin turns a Google sign-in by someone with the authenticator on into the plugin's own pending challenge (same cookie, same verification records, same 5 tries per challenge and account lockout) and sends the person to /two-factor.
- `TWO_FACTOR_COOKIE` and the `2fa-` / `2fa-attempts-` record names follow Better Auth's two-factor plugin (dist/plugins/two-factor/index.mjs); Better Auth 1.7.29 is pinned, so recheck them on an upgrade.
- `secondStepEverywhere` `/sign-in/social` hook: a Google ID token signs in without a redirect and so would pass no challenge; it is refused. The app signs in with Google by redirect only.
- `secondStepEverywhere` `/two-factor/verify-totp` hook: turning the authenticator on signs the person out everywhere else, since a session opened before it never passed the step. The request carried the old session; the plugin replaced it.
- `auth` `logger` / `onAPIError`: Better Auth logs a failed database call with the error itself, whose text carries the query's values (a session token, an email); the log keeps the level, Better Auth's own short message and the error's kind only, as app.onError does (index.ts). A passing database error is flagged in `authRequest` so index.ts answers 503 instead of Better Auth's 500.
- `auth` `advanced.ipAddress`: Cloudflare carries the client address in CF-Connecting-IP.
- `auth` `advanced.backgroundTasks`: mail goes out after the answer, so a reset request takes as long for an unknown address as for a known one.
- `auth` `rateLimit`: per address and path. On Workers Better Auth's limiter stays off unless switched on, and in-memory storage is not shared between isolates, so each isolate would count alone; the limiter is therefore on and kept in the database. The per-account throttle across addresses is the `passwordThrottle` plugin.
- `addressesAreConfirmed`: with mail set up, an account opens only after its mailbox is proved, by the sign-up link or by a password reset, and an invitation is accepted only by a confirmed address. Without mail nothing can prove an address, so the app falls back to trusting whoever holds the invitation link (docs/OPERATE.md says to send it privately).
- `auth` `onExistingUserSignUp`: signing up answers the same for a new and a taken address. A taken one is sent a set-password link, which is also how an owner takes over an account a stranger started with their address.
- `confirmByReset`: a reset proves the mailbox. An unconfirmed account that belongs to no organisation and to no platform list also loses its authenticator, because whoever set it up never proved the address; a member, a platform owner and support staff keep theirs, so a mailbox alone never removes a second step that guards anything.
- `emailVerification`: the link does not sign anyone in. If a stranger chose the password, the owner's own password then fails and leads them to a reset.
- `auth` `twoFactor`: a Google-only account has no password, so it enrols without one (`allowPasswordless`).
- `advanced.database.joins`: the session and its user come in one query instead of two round trips on every request. It needs the `relations` in packages/db auth-schema.ts.

### apps/api/src/ai.ts
- module: every AI call goes through this module.
- `USD_PER_INPUT_TOKEN` / `USD_PER_OUTPUT_TOKEN` / `USD_PER_WEB_SEARCH`: Opus 5.5 list prices and the web search fee, for the usage log; recheck when the model or prices change.
- `Proposal`: no phone or email field. Nothing proves a page showed the number a model returns, so a person adds contact details after checking.
- `findGuests`: the call is reserved (row inserted) before it is made, so failed and parallel calls count toward the daily cap too. The daily cap counts the assistant's own searches only; import calls count toward the monthly cap only. Only the user's request leaves the app: no event name, no stored guest data.
- `findGuests` `fallbacks: "default"` with the `server-side-fallback-2026-07-01` beta: on a policy decline the API retries on a suitable model inside the same call.
- `findGuests` upstream errors: only the error's kind and status are logged, since an upstream message can echo the request.
- `findGuests` proposals: a proposal keeps the address the search returned, not the model's copy; an address too long to store whole is dropped, never cut.

### apps/api/src/passwordThrottle.ts
- module: the password throttle per account across every address (rules and sources in packages/domain/src/passwordThrottle.ts). Better Auth's own limit counts per address and path (auth.ts). Each try is counted when it starts, with a compare-and-set on the account's row, so a burst of tries sent together cannot all slip through; a correct password then clears the row, and a try that failed for another reason (a malformed request) gives its count back.
- `clearFailures`: NIST SP 800-63B says to "disregard" failures after a correct or new password.

### apps/api/src/inflate.ts
- `refuseUnexpectedEncoding` / `inflateGzipBody`: Workers hand a request's body over as sent, so a gzipped body is inflated in the route, after sign-in, the origin check and the permission check. Only the three routes in `GZIP_BODY_ROUTES` (the guest import, the answers preview and save) take `content-encoding: gzip`; any other route, or any other encoding, answers 415 before it runs. `MAX_INFLATED_REQUEST_BYTES` stops a small packed body from inflating into memory without end; the largest real body, a 3,000-row import, is under 1 MB.

### apps/api/src/index.ts
- `setResponseHeader`: a response from `ASSETS.fetch` or `fetch` has immutable headers in Workers, so setting one throws; the helper copies the response and sets it on the copy.
- staging `X-Robots-Tag` and `/robots.txt`: staging is public but must stay out of search engines. This Worker marks its own answers and closes `robots.txt`; staging's pages are marked by the host rule the web build adds to `_headers` for each of `noindexHosts` in `apps/web/site.json`.
- `secureHeaders` on /api/*: the same HSTS and framing rule as the web app's pages (apps/web/headers.txt), so a browser never sees two values for one host.
- `Cache-Control: no-store` on /api/*: answers carry guest data and must not be kept by a browser or shared cache.
- `Server-Timing: worker;dur=` on /api/*: the Worker's own time per answer, so a measurement from a phone can split server time from the network without `wrangler tail`. Workers move `Date.now()` only across I/O, so it counts time spent waiting on D1, not pure CPU.
- `ORIGIN_FREE`: a write must come from the app's own origin (SameSite cookies are the first line; Better Auth checks its own routes). The exceptions carry their own proof: the WhatsApp provider's webhook (a secret in its address) and email's one-click "stop messages" (the guest's token).
- `/api/auth/organization/*` answers 404: Better Auth's organisation routes check membership, not Protocol's roles, so a client could list the team's emails. Members and invitations go through Protocol's routes, which call Better Auth on the server.
- `/api/auth/*`: Better Auth answers its own errors with 500; a passing database error flagged in `authRequest` becomes a 503 with Retry-After.
- `/api/monitoring`: the web app's Sentry envelopes are relayed from the Worker, so the page's CSP stays 'self', ad blockers leave them alone, and Sentry never sees a visitor's address. Only envelopes for the web app's own DSN pass. `MONITORING_REPORTS_PER_MINUTE` per address stops anyone using up the month's Sentry quota.
- `/api/check/server-error`: staging only; a deliberate error so a deploy can prove error reports arrive without the error's text (the text holds a fake name, phone and email).
- `/api/config` `sentryDsn`: the web app's Sentry DSN is public by design; null switches its reports off.
- `/api/me` `access`: screens cache their access-bound reads under it and keep them only when they answer for it, so a change of organisation, role or reach reads them again. `eventCount` excludes the sample project: the first run opens by itself only before the organisation's first own event.
- `/api/invitations/:id/accept`: the narrowing chosen when inviting is written before Better Auth makes the membership, so the new member never reaches more than the admin chose, even for a moment.
- `platformHookRoutes` is mounted before `publicRoutes`: the shared WhatsApp number's webhook address has the per-organisation webhook's shape.
- `app.onError`: the log gets the error's kind and a reference, never its message (a database error's message carries the query's values). A transient D1 error answers 503 with Retry-After: the write did not land, or landed whole with its history (writes.ts), so a retry with the same version gets the change or the conflict answer. Repeated overloads share a throttled Sentry warning (`reportDbBusy`).

### apps/api/src/library.ts
- `settingsOf`: older saved settings can hold every status's standard English word; `cleanStatusWords` reads them as the standard word again so Arabic screens show Arabic. Any other word stays.
- `starterKindId` / `kindsOf`: built-in kinds get fixed ids and an (org, key) unique index, so two first reads at once add each kind once.

### apps/api/src/mail.ts
- module: each mail carries the organisation's own name and colour, not Protocol's (white label). The log gets an outcome only, never an address or a link: invitation and reset links are secrets.
- `ROLE_AR`: the same words as the web app's strings-ar.ts; change both together.
- `supportAlertLetter`: names the organisation, page and time, never the message text, since a user may have typed a guest's name.

### apps/api/src/memberRoutes.ts
- `mountMemberRoutes`: kept in one place so apps/api/test/eventAccess.test.ts checks the very routes the Worker serves. Routes that reach an event other than through `/events/:eventId` (a guest, an import, a person, the assistant) check reach themselves; that test lists them all.
- `PUT /branding` logo: a save that sends the stored logo back unchanged is not refused for a logo saved before the picture check existed; a new logo is always checked. A kept logo is never written from the request, since a teammate may have replaced it since the read.
- `PUT /branding` `importAiEnabled`: changes only when the body names it, so a screen without the switch (the first run's look step) never turns it off by leaving it out.

### apps/api/src/people.ts
- module: every path that makes a guest (by hand, import, the assistant through the add route, a copied list, the sample project) links it here with the rules in packages/domain people.ts.
- `candidatesFor`: every match rule in `matchPerson` needs the same name key, so only people sharing a sheet's name keys are read, as one JSON value per statement through `json_each` (D1 binds at most 100 values a statement), `NAME_KEYS_PER_READ` keys each, all at once. Reading by phone too made 67 sequential reads for 3,000 rows whose people could never match, and matching each row against the whole pool cost CPU that grew with the directory: on a deployed Worker a 3,000-row import took 2.0 s with an empty directory and 4.1 s after four more imports.
- `hasLiveGuestRow`: a person counts for matching only while one of their guest rows is live, on an event the member reaches. For anyone else the guest gets a new directory entry, so an admin may see the person twice. One left with none (a duplicate row deleted, an import undone) is out of matching, so it can never make a later match ambiguous; restoring the row brings it back.
- `linkUnlinked`: a safety net for guest rows written before migration 0007 or by a seed. Only live rows of live events: the rows of a person deleted from the directory lose their link (routes/photos.ts) and must not bring the person back. Only events the reader reaches and that take writes, each event's links in a batch guarded by `batchOnWritableEvent`: a read never writes beyond its reader's reach, and a closed event's old rows link once it is reopened (docs/INVARIANTS.md section 5).
- `linkUnlinked` / `linkPeople` updates: driven from `jsonRows` and seeking each row by primary key, with `+column` to stop SQLite using another index; an index scan of all unlinked guests would scan the JSON again for every guest.

### apps/api/src/ratelimit.ts
- `networkOf`: one home or office holds a whole IPv6 /64 and can send each request from a new address in it, so limits count the /64 as one caller. Better Auth's own limiter does the same.

### apps/api/src/purge.ts
- `platformSend`: the row stays for the monthly counts, without the message link and the phone.
- module: deleted events are kept 30 days so an admin can restore them. After the cutoff the restore write in routes/events.ts can no longer match the event.
- `PURGING`: the purge first moves the event's deleted_at to this value, before every cutoff, in its own write, so a restore whose request began inside the 30 days can no longer match it (routes/events.ts compares deleted_at with its own cutoff when its write runs). A restore that lands before the mark leaves deleted_at null and every later statement stops on `stillDue`.
- `purgeEvent` deletes: children drain before their parents, so a parent delete cannot cascade a backlog in one go. Every statement is safe to repeat after a timeout or error.
- `purgeEvent` guests: exclusive people are decided in the same batch that removes the guest links, which stays right when two crons purge events sharing a person or a team adds a link. The guest chunk is half of `ROWS_PER_STATEMENT` because each deleted person can cascade to one photo row.
- `purgeEvent` last batch: the card background key is queued in the same transaction that removes the event and its card.
- `purgeOrphanedPeople`: waits a day so in-flight writes can attach a guest row. Both statements see the same candidates because the photo queue changes neither people nor guest links.
- `cleanPersonPhotos`: deletes the stored files before removing their retry records.

### apps/api/src/secrets.ts
- `seal` / `unseal`: a provider's API key is sealed with AES-GCM under the Worker secret `CHANNEL_KEYS_SECRET` (32 random bytes, base64), with the organisation's id as associated data, so a sealed key copied to another organisation's row does not open. Format "v1.<iv>.<ciphertext>", base64.
- answer tokens and webhook secrets are random and kept only as SHA-256 hashes. A derived token (HMAC-SHA256 of a label) can be made again by the server, so only its hash needs keeping (a card's answer link, cards.ts).

### apps/api/src/transient.ts
- `D1_TRANSIENT_ERROR_TEXTS`: D1's passing errors, texts from Cloudflare's D1 error list (developers.cloudflare.com/d1/observability/debug-d1/): the database is busy ("overloaded", code 7429, retry with backoff) or was reset or briefly unreachable. Such an answer is a 503 with Retry-After, not a 500. Only the error's text is matched; it is never logged, since it can carry a query's values.
- `errorSays`: Drizzle and Better Auth wrap D1's errors, so the `cause` chain is walked.

### apps/api/src/eventWrites.ts
- `landOnEvent` and `writableEvent`: the one place that owns "the event takes writes". A route asks for `writableEvent`, then hands its statements to `land`; a refusal leaves as an `HTTPException` that holds the finished answer, and `app.onError` in index.ts returns it as it is. `batchOnWritableEvent` gives the refusal back as a value, for the callers that go on after one (the queue, the automatic run, an export that takes back its first batches).

### apps/api/src/writes.ts
- module: a change and its history line land together or not at all. D1 runs a batch as one transaction on a single-threaded database, so nothing runs between two statements of a batch. The history line is written first, as `INSERT ... SELECT ... WHERE` the change's own condition (for a guest: id, organisation, the version the change was based on), and the change follows with the same condition, so the line exists exactly when the change landed.
- `insertIf` / `insertFrom` (`selectedValues`): Drizzle's insert-from-select names every insertable column in the table's order, so the select gives each one: the value given, else the column's default, else null. A raw `db.run` with parameters cannot go in a D1 batch with Drizzle 0.45 (no prepared statement to bind), which is why these builders exist.
- `sqlId`: a database-made id per row: the statement's time in milliseconds (12 hex digits) plus 80 random bits. A big set-based insert then appends to the primary key's index instead of touching one page per row across the table. 2440587.5 is the Julian day of the Unix epoch.
- `eventTakesWrites`: read inside the write itself, so a close landing after a route's own check still stops it.
- `importNameConflict`: CROSS JOIN makes each candidate key drive an index seek.

### apps/api/src/smartImport.ts
- module: cells are masked again on the server (the browser masks them too, but the server never trusts it); every call is logged with counts only, never the sheet's text.
- `USER_CALLS`: a 3,000-row sheet is one map call and 30 tidy calls, so 40 calls per user per ten minutes covers it.
- `TIDY_TIMEOUT_MS`: a tidy call of 100 rows takes Opus 5.5 under a minute.
- `fakeModelAllowed`: the fake model answers only on a local `wrangler dev`: the flag must be set and the Worker's own address must be a loopback http address, which production and staging never have.
- `callModel`: Opus 5.5 gets the server-side refusal fallback (`server-side-fallback-2026-07-01` beta); Haiku 5.5 has none, so it uses the plain endpoint. Only an upstream error's kind and status are logged, since its message can echo what was sent.
- `callModel` timeout: the provider may still bill an answer that came too late, so the call is counted at the most it can cost (`FEWEST_CHARACTERS_PER_TOKEN` is a low guess for Arabic).
- `smartTidy`: a batch that stops on `max_tokens` is tried once more as two halves in parallel. The halves start only when the month's remaining allowance covers the first call and the most both can cost. When a half fails, what the other calls used still counts.

### apps/api/src/channels/types.ts
- module: one small interface per outside channel, so a provider can be swapped and faked in tests. Results carry a provider's message id or an error code, never the provider's error text, which can quote the message and so a guest's name.

### apps/api/src/channels/index.ts
- `fakeAllowed`: fake senders exist only where `ENVIRONMENT` is "staging", which `local.env` sets for a local run too; production never accepts or uses them.

### apps/api/src/channels/dialog360.ts
- `DIALOG360`: 360dialog, WhatsApp Cloud API format, checked against 360dialog's docs in December 2026. Production: https://waba-v2.360dialog.io, POST /messages, GET /message_templates, POST /v1/configs/webhook (body { url }), header D360-API-KEY. Sandbox: https://waba-sandbox.360dialog.io/v1, POST /messages, POST /configs/webhook, GET /configs/templates (three fixed templates), same header.
- `sandboxQuotaSpent`: the sandbox allows 25 messages per key in total, so a 429 there is final, not a reason to retry.
- `MAX_REPLY_BUTTONS` and the other `MAX_*` limits in `cloudApiBody`: Meta's reply buttons allow at most 3 buttons, id up to 256 characters, title up to 20, body up to 1024, footer up to 60 (developers.facebook.com .../whatsapp/messages/interactive-reply-buttons-messages); a text body up to 4096.
- `MAX_TEMPLATE_PAGES`: at most five pages of templates (500); an organisation has a handful.

### apps/api/src/channels/meta.ts
- `metaCloud`: Meta's WhatsApp Cloud API called directly for the shared Protocol number, same interface as 360dialog. Checked against Meta's developer documentation in December 2026 (each page also exists as raw Markdown with ".md" added). Send: POST https://graph.facebook.com/v27.0/<PHONE_NUMBER_ID>/messages with a Bearer token; the body is the Cloud API format 360dialog relays; the answer's message id "does not indicate successful delivery" (status webhooks do). developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
- template buttons: { type: "button", sub_type: "quick_reply" | "url", index, parameters }; a quick reply's parameter is { type: "payload", payload }, a link's { type: "text", text } (the one variable at the end of the URL); index counts every button in the template's order (.../whatsapp/templates/components).
- `META_RATE_LIMIT_CODES`: Meta errors are { error: { message, type, code, error_data, fbtrace_id } }; Protocol keeps the code only. 130429 throughput, 131056 pair rate and 80007 account rate limits pass with time, as does a 5xx; anything else (a bad number, a template problem, an expired token) does not improve by retrying (.../whatsapp/support/error-codes).
- `listTemplates`: GET /<WABA_ID>/message_templates with fields, limit and the "after" cursor. It needs the WhatsApp Business Account id; there is no documented way to reach it from the phone number id, so `WHATSAPP_PLATFORM_WABA_ID` is a var.
- `setWebhook`: the shared number's callback is set once by the operator in the Meta app (docs/OPERATE.md); Protocol never moves it from a request.
- `verifyMetaSignature`: every webhook POST carries "X-Hub-Signature-256: sha256=<hash>", the lower case hex HMAC-SHA256 of the exact body bytes keyed with the app secret.
- `metaChallenge`: Meta's GET check carries hub.mode=subscribe, hub.challenge and hub.verify_token; answer 200 with hub.challenge as it came, anything else when invalid.
- `META_GRAPH_VERSION`: the Graph API version of Meta's own examples in December 2026.

### apps/api/src/channels/platform.ts
- module: the shared Protocol WhatsApp number. Its credentials are Worker secrets (env.ts), never D1.
- `fakePlatform`: the event day template stays pending, as it would before it is submitted.

### apps/api/src/invitations/plan.ts
- module: pure parts of sending, kept apart so tests run without a database. The words guests receive live in @protocol/domain so the screens' previews use the same ones.
- `WINDOW_MS`: WhatsApp's customer service window: after a guest writes, free-form messages are allowed for 24 hours.
- `chunks`: D1 takes at most 100 bound values in one statement; 90 leaves room for the others.
- `liveSendBy`: one live invitation per guest and channel, and one reminder per guest, channel and day, whoever queued it: a person (now or by a schedule) or the automatic rules. A send by a person asks whether the rules already have one (queueMessages.ts), and the rules ask whether a person has (auto.ts `executePlan`), each inside its own insert, so whichever lands second is not written. A failed message is not live, so sending again after a failure works. It reads by the guest's (event, guest) index; "+" keeps SQLite off the organisation's indexes, as in heldRetry.ts `laterWhatsApp`.
- `inASheetNotHandedOver`, `inAnySheet`, `inASheetThatStopsAFallback`: the one place that says, inside an insert, that an outside sender's sheet holds a guest (`docs/INVARIANTS.md` 13). A send by a person asks for a prepared row only (queueMessages.ts): a sheet already handed over leaves the guest to the one-per-channel rule. The automatic invitation asks for any row, as `planAuto` does. The automatic fallback asks what `planAuto` asks about the guest's latest invitation or reminder: no sheet row made at or after the send it answers (`answersSendOf`), and for a fallback invitation no prepared row at all; a reminder's fallback is not an invitation, so an older prepared row does not stop it. Each reads by the guest's (event, guest) index, with "+" as in `liveSendBy`.
- `utcDayStart`: a reminder's day is a UTC day, the day in its dedupe key.
- `QUEUE_SEND_BATCH_MAX`: Cloudflare Queues `sendBatch` takes at most 100 messages per call.
- `decidingMessageFirst`: order for a message aliased m that puts first the message that decides where a guest stands, as `latestByGuest` in the domain picks it for the screens: a prepared row of a sheet not handed over comes after every other message, then newest first by creation, then by when it last moved. SQL cannot call the domain function, so `overview.test.ts` generates messages and requires both to pick the same one.

### apps/api/src/invitations/oldLinks.ts
- `wentToAnOldContact`: a sent message whose number or address is no longer the guest's. Adding an email beside the number, or writing the same number another way, leaves it the guest's.
- `guestsWithAnOldLink`: asks the database about every live link, never the messages a screen happens to show, so an old link behind thousands of later messages is still found.
- `stopLinks`: both writes hold only while the guest is at the version the old contact was judged by. A teammate who puts the old number back in between gets "stale" and no link stops.
- `stopLinks`: nothing stops by itself when a contact changes; a person presses the button. A hand-sent message also gives up its dedupe key, so the invitation can go to the right number; an automatic one keeps its key, so the rules never send a second one by themselves. A card's link names no recipient, so it is never offered here and «Cancel the answer links» stops it.

### apps/api/src/invitations/tokens.ts
- `answerTokenValues`: a new answer link inherits the team's allotment even when earlier links were revoked. It is read inside the INSERT so a team edit between the sender's read and the insert also reaches the link.
- `ANSWER_TOKENS_PER_INSERT`: each insert binds two guest identifiers in the allotment lookup as well as the token's fields (D1 bound value limit).
- `guestAllotment`: the limit the guest's newest answer link holds (every link of a guest holds the same); null with no link. Written with table names because a one-table select names its columns bare, which inside this subquery would read the link's own columns.

### apps/api/src/invitations/auto.ts
- `requeueStale`: a message written as queued whose queue job was lost (the Worker stopped between the write and `enqueueSends`) has no claim and no attempt; after 15 minutes the cron puts it on the queue again, manual or automatic. A second job for the same message is harmless: `processSend` claims it once. It does not look at the pause switches: an automatic message put back while automatic sending is stopped is withdrawn by `processSend`, which is what lets the planner invite the guest again after the pause.
- `ruleHold`: run by the consumer for an automatic message (invitation, reminder, email after WhatsApp, details) right before it goes: the organisation's pause, the event's pause and the message's own rule still on. `when` is the same answer as the database stands at the consumer's last write: no organisation pause, and the rule row unchanged since it was read (`updatedAt` is the rule's version, docs/INVARIANTS.md section 3) and not paused. Any save of the rule in that moment withdraws the message, and the next run plans it again under the saved rules.
- `stoppedRules`: the rules whose messages `ruleHold` would hold now, and the held retry (`RETRY_RULE`) while the organisation or the event is paused, which is when `retryHold` withdraws one: for a send by a person that meets a stopped message still on the queue (queueMessages.ts).
- `orgPausedSql`: the organisation's pause as the database reads it, for conditions inside a write (here and heldRetry.ts).
- module: one event's data is read in a handful of queries, so a 2,000-guest event fits one run. Logs carry counts and codes only.
- `autoClockAllowed` / `autoNow`: a local check Worker may move the clock (scripts/auto-invite-check.mjs), only with AUTO_CLOCK_TEST=1 and a loopback address (`runsOnLoopback`). Everywhere else it is the real time.
- `loadPlan` reads: the organisation's whole "do not message" list is read at once, being short next to a guest list.
- `executePlan` inserts: the dedupe key is the message table's unique key, and each insert is written only while its key is free, so a second or parallel run inserts nothing for the same guest, rule and step. An invitation or a reminder is also written only while no person's live send of that kind is on that channel for the guest (plan.ts `liveSendBy`), so a send by hand landing between the run's read and its write wins; the planner's own read covers the usual order. An invitation and a fallback are also written only while no sheet holds the guest in the planner's own sense (plan.ts `inAnySheet`, `inASheetThatStopsAFallback`), so a sheet made between the run's read and its write holds its guests back from that run; apps/api/test/senderHoldsGuests.test.ts runs generated sequences with the sheet landing before the read and inside the write and requires the same automatic messages both ways.
- `executePlan` call flags («يحتاج اتصالا»): the mark, the guest's flag and the history line go in one batch, all conditional on the mark being new and on the guest still holding the answer the run read (writes.ts), so a guest who answers meanwhile is not flagged, and a second run changes nothing and a caller who cleared the flag is not undone.
- `runAuto`: each event is worked on under a short lease (`LEASE_MS`) on its rule row so overlapping runs never work on one event together; the dedupe keys hold even if they did. Closed, archived and deleted events never send.

### apps/api/src/invitations/sends.ts
- `SCHEDULED_CLAIM_MS`: `dispatchDue` claims a scheduled send with a lease (`claimed_at`, migration 0023). A cron run lasts at most 15 minutes (Cloudflare's limit for a Cron Trigger), so a claim older than 30 minutes belongs to a run that stopped, and the next run takes it again. Messages the stopped run wrote stay deduplicated, and `requeueStale` puts any without a job back on the queue.
- batch status "processed": a later manual retry can move a message to another batch, so the old row cannot prove delivery.
- `dispatchDue`: each due scheduled send is claimed first, so two runs never send one twice.
- `exportHandoffsOf`: one grouped read of the listed exports' invitations, prepared and proven, whenever the send list holds an outside export: a cancelled export shows how many invitations stayed, a prepared one how many guests already answered.
- `clearOldCounters`: rate-limit counters live a minute; anything older than a day is clutter.
- `handleScheduled`: order is dispatch, automatic rules (clock from `autoNow`), the one 131049 retry, counters, password failures, then the purge. A failed purge batch leaves the rest for the next run and must not stop the photo cleanup; any error but a busy database is thrown again at the end so it reaches Sentry (index.ts).

### apps/api/src/invitations/queueMessages.ts, deliver.ts, replies.ts, answers.ts, stopList.ts, letters.ts, rows.ts
- `processSend`, the shared number: once the provider took a message, its `platform_send` reservation is settled in the same `persist` as the message's "sent" state, so a passing database error retries both and never puts the message back on the queue.
- `QUEUE_MAX_RETRIES`: the queue's `max_retries` in wrangler.jsonc (a test holds them equal). On the last try `handleQueue` marks a message that failed unexpectedly as failed (`send_error`) instead of queued, because the queue drops it after that try and a queued message blocks sending the guest the same message again.
- module: sending invitations and reminders, reading replies, a guest's answers and stops. Every query names its organisation. Logs carry outcomes and codes only.
- `stopAll`: the "do not message" entries, the stopped messages and the history line go in one batch. A queued retry after a 131049 hold never reached the provider, so it is withdrawn, as the consumer withdraws one, and the screens never call it tried.
- `messageStillSpeaks`: a host can stop an invitation between the moment a reply is read and the moment it is written. So the answer, the call flag, the guest the reply is put on, and a stop for the guest's email each carry this condition in their own statement. A stop for the number that wrote needs no invitation and always counts. The guest's page does the same with its link (`routes/public.ts`).
- `recordStatus`: a delivery report writes only over the state it read, and reads again otherwise, so it cannot take back an answer that landed meanwhile.
- `applyAnswer`: a guest's own answer changes status and seats through the same rules as a caller's change, with the row's version checked; history lines, the invitation's state and the change land in one batch on the change's own condition (writes.ts). A closed, archived or deleted event takes no more answers. On a version conflict (a teammate saved meanwhile) the row is read again and the answer applied over it.
- `queueMessages`: idempotent per guest; an invitation goes once per channel (a failed one is queued again), a reminder once per channel per day; guests without a number or address, and anyone on "do not message", are skipped with the reason. A guest with a prepared invitation in an outside sender's sheet is skipped first, with the reason `in_prepared_sheet` (`SKIPPED_HELD_BY_A_SHEET`), on every channel: the sheet may still go out, and two invitations cannot be taken back (`docs/INVARIANTS.md` 13); `guestsHeldByASheet` reads them before the send, and each insert, and each re-send of a failed invitation, carries plan.ts `inASheetNotHandedOver`, so a sheet made between the read and the write holds too and its guest is reported with the sheet's reason, not as already sent. Reminders are not asked. An invitation or reminder the automatic rules already have on that channel for the guest, on its way or gone (an automatic invitation or reminder, the email after WhatsApp, the retry of heldRetry.ts), counts as sent, whatever key it has (plan.ts `liveSendBy`); the insert holds the same rule in the database, so an automatic message written between the read and the write still wins. This covers a send by hand and a scheduled send when it is dispatched. One automatic message does not count: one still queued whose sending is stopped (auto.ts `stoppedRules`: a pause, or its rule off; for a queued 131049 retry, a pause). The queue would withdraw it, so the person's send withdraws it in the same batch as its own insert and takes its place; otherwise a pause would stop a person's send to that guest. An automatic message already being sent counts as sent. The read of who is covered names the event and puts "+" on the organisation, so SQLite takes the guest's (event, guest) index; without it it took the (organisation, automatic rule) index and read every automatic message of the organisation for each 90 guests (seen with EXPLAIN QUERY PLAN). Only rows still queued after the insert go on the queue (a parallel request or a retry may have taken a guest). The rows go in batches guarded by `groupsOnWritableEvent` (eventWrites.ts), and the send's own record (`recordSend`, counted from the rows that landed) goes in the last one, so a refused send leaves no record. When a close lands between two batches, the send takes back what its earlier batches wrote (new rows deleted, a failed row it was sending again put back as it was) and enqueues nothing, so a reopen cannot deliver part of a refused send.
- `processSend`: any message, by hand or automatic, is withdrawn at the last moment on a closed or archived event, and its answer link is minted in a batch guarded by `batchOnWritableEvent`, so a close landing just before it withdraws the message too (docs/INVARIANTS.md section 5); an automatic message also stops on an answer, and while automatic sending is paused for the organisation or the event or its rule is off (auto.ts `ruleHold`): it is withdrawn, not failed, so its dedupe key is free and the planner sends it once after the pause if it is still due. A send by a person, now or scheduled, is not automatic sending and no pause stops it. A 131049 retry goes only to a guest who has not answered. A message that stops before the provider call loses its answer link and its shared-number reservation, and only while this delivery still holds its claim. A retry that stops before the provider is withdrawn, not failed, so the cron decides again and the first message keeps its one retry; the screens say "tried" only once it reached the provider. An automatic message no longer wanted is withdrawn so the guest's latest message stays the one they answered.
- `processSend` sender: a message queued for the own number never goes through the shared one or the reverse, since its template belongs to that sender. Through the shared number, inside the 24-hour window a free-form message is a service message, outside it the shared marketing template; it is reserved on the organisation's limits before the provider call.
- `processSend` last write: a retry goes only if the database still sees it due at the last write before the provider call (heldRetry.ts `stillDue`), and any other automatic message only if automatic sending is still on there (auto.ts `ruleHold`), on WhatsApp and on email; nothing is read between this write and the send. A pause saved after that write does not recall a message the provider is already taking.
- `processSend` after the provider: once the provider took a message, the record is written through a busy database (`persist`) and the message is never queued again (a guest would get it twice); if the record still fails it stays "sending" and `SentNotRecorded` acks the queue message. The link in a message that never left must not work.
- `processHook`: free text belongs to the latest message really sent to that number, by the time it was sent; one still queued, being sent or failed does not count. When people with different names were written to on that number in events still open, or nothing sent is known, it is not clear who wrote, so the reply is put on no guest and shows with the number's last four digits. The same name in two events is one person: the latest message decides. When that message's link was stopped, the number is a stranger's: the reply is kept on the event with no guest («Replies that belong to no guest» under Results), and never moves to an older message of another guest who once had the number.
- `processHook`: buttons answer; a stop word or the stop button stops every channel; any other reply flags the guest for a caller, never guessed. A button pressed from another number than the one invited is read by a person. Each reply is applied once (the provider may deliver an event twice) and recorded after its effect, so an effect that failed runs again on the provider's retry; each effect is safe to repeat. A stop counts for the number that wrote it and for the invited guest's address.

### apps/api/src/invitations/heldRetry.ts, heldRetryFacts.ts, heldRetryCheck.ts, heldRetryState.ts
- one retry per message, never beside a manual send, held by the database: the retry's dedupe key names the first message; it is written only while the first message is still failed with 131049 and no other WhatsApp message to the guest came after it (queueMessages.ts in turn writes a manual send only while no retry of the same kind is on its way or went); and only while the organisation's and event's daily automatic limits have room, counted in the same statement. The consumer rechecks all of it (`retryHold`) and its last write before the provider call holds what a write elsewhere can undo (`stillDue`).
- `laterWhatsApp`: a later WhatsApp message to the same guest (made after, on its way, or sent after) stands in for this one; a later message that failed before leaving Protocol (no sent_at) stands in for nothing. It uses the guest's (event, guest) index; "+" keeps SQLite off the organisation's (org, direction) index, which would read every message of the organisation per row. The outer message gets its own alias because Drizzle leaves column names bare in a one-table select, and inside the subquery a bare "id" would be the inner message's.
- due query: narrows by the same rule `planHeldRetries` decides by and leaves out in the database what holds a message back (do not message, the shared stop list, no consent, a pause, no template). Only guests who have not answered (details messages go to confirmed guests and are never retried). Events come first, since few are open with a date ahead. The ready groups are passed as one JSON bound value however many there are (D1 bound value limit). Messages that must wait are left out by the database so they never fill a page ahead of one that may go.
- `retryHeld` paging: what a page took counts against the room the next page sees; a group whose room a page used up waits for a later run. A number that asked the shared number to stop gets nothing more from it for any organisation. Only rows this run wrote go on the queue; a retry the database refused waits for a later run.
- `retryHold`: run by the consumer right before a retry goes. The guest, the event and "do not message" are checked by the consumer before this. The retry's clock is never before the retry was made (a local check moves the cron's clock forward).
- `stillDue`: every check of `retryHold` that a write elsewhere can undo, as the database stands at the consumer's last write: the guest has not answered, is not deleted and keeps the number; the event is open, not deleted, and its date and session times are unchanged; consent is there; no pause; not on "do not message" (nor the shared stop list); no other WhatsApp message since the first. The day's limits are not here: the retry already holds its place. Bound values only, so it fits any statement on the message table.
- `heldRetryStates`: the `+` on `org_id` makes SQLite find each held message and guest by id. Without it the planner walks every message and every guest of the organisation (test: messagesUnchanged.test.ts). The later-message read joins `event` only so that Drizzle writes its column names in full, which `laterWhatsApp` needs.

### apps/api/src/invitations/messagesRead.ts
- `messagesOf` `version`: a digest of what the answer is made from (every message of the event, its guests' versions and calls, the "do not message" list) and a second digest of the retry states, which also move with the clock and with settings. A poll that names the version it holds gets `unchanged` when both still match; a caller that names none gets the full answer. Nothing is kept between requests: access is checked first on every poll, and the digest is read from the database each time.
- `messagesOf`: the digest and the rows it stands for are read in one D1 batch, which is one transaction, so a write between them cannot pair an old answer with a new version.
- `MESSAGES_PER_STAMP_ROW`: D1 holds at most 2 MB in one value; 4,000 messages at about 200 bytes each stay under it. `json_array` and `group_concat` are on workerd's list of allowed SQLite functions.
- `ofEventByEventIndex`: the unary `+` on `org_id` and `direction` stops SQLite from choosing the (org, direction) index, which would read every event's messages; the event's own index is used instead.

### apps/api/src/invitations/platform.ts
- module: sending through the shared Protocol number and reading what comes back. The shared number answers for many organisations, so every reply and status is first placed with one organisation: a button by its opaque reference, a status by the provider's message id, free text by the message it quotes or else the latest message the shared number sent to that number. Anything that cannot be placed is recorded and changes nothing. Logs and error reports carry codes only.
- shared stop list: a number that asked the shared number to stop gets nothing more from it for any organisation, and goes on the "do not message" list of every organisation that wrote to it from the shared number; the organisation the stop answered also records the reply against its guest.
- `reservePlatformSend`: reserves one message on the organisation's daily and monthly limits (Riyadh time) before the provider call; the count and the insert are one statement, so two sends cannot both take the last place. A failed send counts toward nothing.
- platform alerts: a warning from Meta is recorded once; a holding one also reaches Sentry with its kind only. A platform owner releasing the hold resolves every open warning.

## API routes (apps/api/src/routes) and the schema (packages/db)

### apps/api/src/routes/events.ts
- `summaries` (`guestCount`, `confirmedCount`): the outer event is written in full as `"event"."id"`. Drizzle writes a lone column as `"id"`, which inside the subquery resolves to the guest's own id, so every count came out 0.
- `events.post("/")`: the whole new event goes through `runBatch`, which sends at most 100 statements per D1 batch; an event stays well under that, so it lands in one batch and a half-made event never exists.
- `events.get("/deleted")` / restore: deleted events stay restorable for `DELETED_EVENT_RETENTION_DAYS`; the scheduled job removes older ones (invitations/sends.ts), and restore refuses them even before that job ran.
- `events.get("/:id")` and `guests.get("/events/:eventId/guests")`: the queries inside `Promise.all` are wrapped in `(async () => ...)()` so a query builder that throws while the array is built becomes a rejection Promise.all handles; without the wrapper the earlier, already started promise in the array rejects unhandled (seen in test/eventAccess.test.ts, where `db` is undefined).

### apps/api/src/routes/imports.ts
- In `removable`, unary `+` keeps SQLite on the guest indexes for answer tokens and messages during a large undo.
- `imports.post("/events/:eventId/import")`: the whole import is one D1 batch because D1 runs a batch as one transaction and counts it as one query whatever its length (developers.cloudflare.com/d1/platform/limits/).
- `IMPORT_JOB_REFUSED` (routeHelpers.ts): the import job's row is written first with `created_at` set only while the plan stamp, the open event and the name keys still hold; otherwise `created_at` is null and SQLite's NOT NULL error fails the whole batch. Matching relies on SQLite's error text `NOT NULL constraint failed: import_job.created_at`.
- `planImport`: the plan stamp is read before every other read of the plan, so nothing the plan uses is older than the stamp the write compares against.
- `imports.post`: the event's state and an earlier job with the same id are read together; a missing event still answers 404 before any replay.

### apps/api/src/routes/invitations.ts
- `PROTOCOL_TEMPLATE_PREFIX`: on the shared Protocol number only templates named `protocol_*` are offered; other templates on that account are not the organisation's.

### apps/api/src/routes/overview.ts
- `overview.get("/overview")`: the event ids go to SQL as one JSON value through `json_each`, because D1 binds at most 100 values a query; `+g.org_id` keeps SQLite walking event ids first, then each event's guests by index.

### apps/api/src/routes/sender/exports.ts, answerPlan.ts, answerWrites.ts, answerImports.ts
- `ROWS_PER_STATEMENT` and the set-based `statusWrites` / `flagWrites`: D1 runs one statement at a time for the whole database and a batch is one transaction nothing interleaves with; three statements per guest (9,003 for 3,000 rows) held every organisation's requests for seconds, so rows go in as one JSON value per statement.
- `rowGuest`: the `+` on `org_id` and `event_id` stops SQLite from reading the event's guests first in an UPDATE ... FROM (whose join order it picks freely); the JSON rows lead, each finding its guest by id. `rowsWithGuest` uses CROSS JOIN for the same reason.
- `latestStatusChange`: one seek per guest on `activity_event_field_guest_idx` (migration 0021); written with plain table names because the subquery reads `activity` a second time beside the outer row.
- `answerImports.post("/events/:eventId/answer-imports")`: the event, a saved job and the rate-limit count are read together, and the plan's guest reads start only after the limit allows the save, so an eleventh save in a minute answers 429 without reading a guest (test: senderAnswersSave.test.ts). The answers come in this order: 404, replay, 429, closed, bad sheet, changed preview; a replay or a 404 counts one hit too. The report comes from the batch's own `returning`, not a read after it: each sequential D1 round trip from the Worker costs 20 to 40 ms (measured on a deployed Worker).
- `MESSAGES_PER_INSERT`: D1 takes at most 100 bound values in one statement; 5 message rows stay under it.
- `invitationsOf` and `handoffProvenByThisSave`: the `+` on `org_id` (and on `direction`) keeps SQLite on `message_event_guest_idx`. Without it the planner took `message_org_provider_id_uq` for the proof's update and read every outbound message of the organisation (seen in the test senderAnswersSave.test.ts).
- `handoffProvenByThisSave`: a returned sheet names no export, so a save proves the handoff only for a guest it changed or marked for a call (the rows it wrote to `answer_import_change`), only when that guest has no outside invitation already handed off (the sheet answers that one), and then for the guest's oldest prepared invitation alone (`docs/INVARIANTS.md` 13). One statement in the save's batch, after the status and flag writes it reads; the batch fails as a whole on a closed event. Its conditions name the outer row as `"message"` because the subqueries read `message` a second time; the answer is the same whichever row SQLite visits first.
- `stillHoldsPreparedInvitations`, the handoff and the cancel: both act only on an export that still holds a prepared invitation, so a stale tab on a wholly proven export writes no history line and stamps no handoff time. A cancel deletes the prepared messages instead of marking them, because a build from before migration 0024 counts every outside message as an invitation; after a rollback to one, a cancelled invitation must still count for nothing. Proven invitations (sent or answered) stay, and the `sender_cancel` line carries the removed count in `newValue` and the kept count in `field`. The links are revoked, not deleted, so a cancelled link answers as any withdrawn link does.
- `exports.post("/events/:eventId/sender-export")`: each batch first withdraws the automatic invitations (rules invite and fallback) still queued for its guests, as a pause does (queueMessages.ts): the planner holds an invitation back while a prepared row exists, and after a cancel it invites again because the withdrawn message's key is free. One being handed to the provider (`sending`) stays. A held 131049 retry is not withdrawn: the cron would queue it again on its next run.
- `statusChangesStandingAfterAnUndo` and the undo: the undo's status line carries `via = "sender_undo"`, so it is not read as a person's decision (`docs/INVARIANTS.md` 12). Only guests whose latest status line is an undo cost a second read, of their status lines in order.
- `planGuests`: `firstExportedAt` and `exportedAt` are the guest's first and last outside messages. A person's decision is measured from the first, a returned sheet's own change from the last (`docs/INVARIANTS.md` 12).

### apps/api/src/routes/seating/zoneWrites.ts, halls.ts, removeZone.ts, places.ts, placeReads.ts, arrivals.ts, board.ts, door.ts, venue.ts
- `TABLE_ROWS_PER_INSERT`: each zone row binds 19 values and D1 takes at most 100 in one statement.
- `hallZones`: a hall's zones are named by a subquery, not a list of ids, because D1 binds at most 100 values and a hall may have more tables.
- `MOVE_PLAN_CHUNK`: one JSON value of 1,000 places stays far under D1's 2 MB per value; a plan of 50,000 places passes D1's limits (2 MB a value, 100 KB a statement) when written in bounded inserts.
- `settleHall` / `seatsRefused`: `hall.seats` is NOT NULL, so writing null when the tables' sum passes `MAX_HALL_SEATS` fails the statement and D1 undoes the whole batch. Error matching uses SQLite's text through `errorSays`, which walks the cause chain because Drizzle wraps D1's error.
- `arrivals.post("/events/:eventId/arrivals")`: the activity line goes in the same batch and under the same condition as the arrival write; D1 runs a batch as one, so finding the line says this write landed (two door staff ticking at once: only the first lands, the second gets 409).
- `arrivals.get("/events/:eventId/arrivals/summary")`: the counting is `arrivalSummary` in the domain, over rows, because the rule for who a session expects is the door list's (`onDoorList`) and is written once. The handler reads four columns of every live guest of the event, the live places and the arrivals on each dashboard poll (every 5 s while the tab is visible). Its cost on a large event has not been measured.
- `places.post("/events/:eventId/seating/place")`: a stale group fails `activity.at`'s NOT NULL constraint and rolls back the whole batch.
- `askedSessionKey`: the board and the door read places by the session the screen names before knowing it exists, so the whole read is one D1 batch (one round trip). `sessionFrom` then answers for a missing or unknown session, and nothing read for it leaves the Worker.
- `placesIn` `guest_updated_at`: a D1 batch answers each row as an object, so two columns of one name become one and every later column moves a place. The stand-in database of the tests refuses such a batch (`refuseColumnsThatWouldCollapse` in standInD1.ts).

### apps/api/src/routes/public.ts
- `publicRoutes.post("/answer/:token/stop")`: email's one-click unsubscribe (RFC 8058) posts from the mail provider with no Origin header; the token in the address is the proof.
- `answerWriteAllowed`: the per-token counter key is made from the token's hash, so the raw token never reaches the counter code.

### apps/api/src/routes/platformHook.ts
- `platformHookRoutes`: mounted before the per-organisation webhook, whose address has the same shape. 360dialog signs nothing (docs.360dialog.com webhooks reference), so the token in the address is the check; Meta's posts must also carry a valid X-Hub-Signature-256 under the app secret, and Meta's one-time GET check is answered here (developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint). The fake provider follows Meta's signing so the local check proves it.
- `META_MAX_PAYLOAD_BYTES`: Meta's webhook payloads are at most 3 MB (Meta webhooks overview).

### apps/api/src/support-data.ts
- `latestMessages`: both views of a help conversation show the newest `MESSAGES_SHOWN` messages. No screen pages back to older ones: that needs paging held against the 5 s poll, and scroll handling in two screens. `earlier` lets each screen say that older messages exist.
- `timeTheScreenReached`: a read mark carries `upTo`, the `createdAt` of the newest message the screen showed, never later than the server's clock; `neverEarlierThan` keeps it from moving back. Two messages written in the same millisecond share one time, so the second, landing after the read, would count as read; replies come seconds apart. A mark without `upTo` gets 400, so a tab left open on an old build keeps its badge until it reloads.

### apps/api/src/routes/consoleWhatsapp.ts
- `/whatsapp/webhook`: only 360dialog's webhook can be set by API; Meta's is set in the Meta app dashboard, so the route answers `set_in_meta_app`.

### apps/api/src/routes/auto.ts
- `auto.get("/auto/settings")`: the organisation's quiet hours are in Riyadh time.
- `cardOf`: the `x-auto-now` header may move the clock only in a local check (invitations/auto.ts `autoNow`); everywhere else it is the real time.

### apps/api/src/routes/members.ts
- `authErrorAnswer`: only Better Auth's own code and message reach the screen; an unexpected error's text never does.

### packages/db/drizzle.config.ts
- top level: drizzle-kit turns `src/*.ts` into SQL migration files under `./migrations`; Wrangler applies them to D1 (`wrangler d1 migrations apply`, run from apps/api).

### packages/db/src/auth-schema.ts
- `rateLimit`: Better Auth's rate limiting is kept in the database because Workers isolates do not share memory.
- `relations`: read by Better Auth's joined queries (auth.ts); they add nothing to the database, so there is no migration.

### packages/db/src/app-schema.ts
- top level: every row carries its organisation and every query is scoped to it. Times are milliseconds since 1970 unless the column is `timestamp_ms` mode.
- `branding.assistantCapMicros`: the assistant's monthly spend cap in millionths of a dollar; null means the default (packages/domain assistantBudget.ts). Set by the platform owner, not the organisation's admin.
- `branding.importAiEnabled`: AI for imports sends sheet text abroad, so it is off until the organisation's admin turns it on; its calls count toward the assistant's monthly cap.
- `event.startsOn`: text `YYYY-MM-DD`.
- `guestType`: one row per library category an event uses, carrying the category's name and colour (kept in step with the library); switched off keeps the row with `enabled` false and its guests show as "no category".
- `eventKind`: `key` is set only on the six built-in kinds; `sessions`, `categories`, `details` are JSON arrays of names or keys.
- `orgSettings.statusWords`, `setup`, `answerWords`, `auto`: JSON text.
- `person.stars` / `guest.stars`: importance 1 to 5, 0 means not set; a guest row may override the person's.
- `guest`: a drizzle-kit rebuild of the table drops the triggers `trim_placement_seat_numbers_after_guest_shrinks` (0017), `guest_person_unlink_on_insert` and `guest_person_unlink_on_link` (0019); the migration that rebuilds `guest` must recreate all three.
- `guest.details`: JSON keyed by detail id (a new detail needs no migration). `guest.personId`: backfilled by migration 0007.
- `activity.action`: update, add, delete, restore, import, import_undo (and the event, answers-import and arrival actions written by routes). `activity.via`: how a guest's own answer arrived (whatsapp, link, sender); null for a team member's change. Never printed in the executive report.
- `signInFailure.key`: a hash of the address, so the table never holds one; rows exist before sign-in and are not organisation data.
- `supportThread.lastFrom`, `supportMessage.sender`: user or staff. `supportMessage.authorName`: for the support team, the first name only. `supportMessage.screenshot`: a data URL made smaller in the browser.
- `memberEventLimit`: a row means an admin narrowed this person in this organisation; no row means every event. Kept by organisation and user (not the membership row) so the accept route writes it before the membership exists.

### packages/db/src/invitations-schema.ts
- `channelConnection.apiKeyEnc`: AES-GCM under the Worker secret `CHANNEL_KEYS_SECRET`, bound to the organisation; `hookSecretHash` keeps only the webhook secret's hash. `channel`: whatsapp or email. `provider`: 360dialog, resend, or fake (staging and local only).
- `message`: `direction` out or in; `kind` invitation, reminder or reply; `toKey` the number (966...) or address; `template` JSON of the approved template chosen at send time; `body` and `meaning` are inbound only; a failure keeps the provider's error code only, never its text; `ref` is the opaque reference reply buttons carry; `dedupeKey` makes a send idempotent. `linkStoppedAt` (migration 0025): the team stopped the link of a message that went to a number or address since corrected; it no longer counts as the guest's invitation, and nothing its reader answers counts for the guest.
- `message.autoRule`: "retry" is the one retry of a message Meta held back (error 131049), whose dedupe key names the first message. Null for a send by hand.
- `sendBatch`: `guestIds` and `template` are JSON kept only while scheduled. The outside-sender export is a send_batch row with channel "outside", and its guests' message times decide an answers import's conflicts. `handedOffAt` and `handedOffBy` (migration 0024) say who confirmed the sheet went to the sender; the migration gives every earlier export its own creation time and no name, since nobody confirmed those. `withdrawn` counts the send's messages the queue withdrew because the event closed (they are deleted, so the messages left cannot tell): `sendsOf` reads a send none of whose messages went as failed or stopped, never partly sent.
- `answerToken`: only the token's SHA-256 is kept; `seatsMax` is the team's allotment, independent of the guest's RSVP.
- `doNotMessage`: per organisation, every channel at once; `keyKind` phone or email, `key` a number as 966... or a lower-case address; `source` whatsapp_button, whatsapp_text, answer_page, email_link or team.
- `consent`: no message goes out for an event without one.
- `hitCounter`: keys are hashes, never an address or a token; the scheduled handler deletes counters whose window has long passed.
- `answerImportChange.kind`: status (old and new status, the guest's version after it) or needs_call (the time it set); undo puts back only what nobody changed since.
- `autoRule`: `config` JSON checked by packages/domain autoConfig.ts; `leaseUntil` is a short lease the cron holds while it works on the event (message dedupe keys are the second guard); `inviteSince` 0 means everyone not yet invited.

### packages/db/src/platform-schema.ts
- top level: the shared Protocol WhatsApp number; its provider credentials are Worker secrets, never in these tables.
- `platformWhatsappOrg`: off by default as a cost control.
- `platformSend`: one row per message, reserved before the provider call so limits hold under load; `category` Meta's pricing category (marketing for templates, service inside the 24-hour window, utility); `state` sending, sent, delivered, read or failed (failed counts toward nothing).
- `platformStop.source`: whatsapp_button or whatsapp_text.
- `platformAlert`: an open holding row stops every send from the shared number until a platform owner releases it.
- `platformUnrouted`: `kind` text, button or other; `reason` unknown, ambiguous or unknown_ref; no number and no text are kept.

### packages/db/src/seating-schema.ts
- top level: times are milliseconds since 1970.
- `hall`: `tableWord` null means open seating (its zones are blocks); otherwise its tables are named with it («طاولة» by default) and `tableWordEn` is its English twin. In a tables hall `seats` is the sum of its tables', kept so in the same write as every table change. `tableNoLast` is the highest table number ever given, so a deleted table's number is not reused. `tableNumbered` keeps whether its tables number their seats, for tables added once none is left.
- `zone`: `seatPrefix` is a row letter, a run of rows "A-C", or empty; `typeId` is the event's guest category the zone is for. In a tables hall each zone is a table: `tableNo` is its number (unique in the hall; null for a block) and `label` an optional name shared by a run of tables. `nameKey` is the name as compared (domain zoneNameKey), unique in the hall; null on rows written before 0015.
- `placement`: `sessionKey` is the session's id, or "" for an event without sessions; `seatNos` JSON; taking a guest off the board keeps the row with `removedAt` set so live sync tells other phones. On a party-size decrease the trigger `trim_placement_seat_numbers_after_guest_shrinks` (0017) trims live seats.
- `zoneMove` / `zoneMovePlace`: live only inside the one D1 batch that deletes a zone and moves its guests; `zoneMove` is the move's claim, `zoneMovePlace` its plan.
- `arrival`: the «حضر» mark, never the guest's status; `seats` admitted (0 is the tick taken back).
- `cardDesign.layout`: JSON in the fixed schema of packages/domain cards.ts; the background picture is in R2.

## Shared rules (packages/domain)

### packages/domain/src/arabic.ts
- `countAr`: Arabic counting with Latin digits: the last two digits pick the form, so 103 takes `few`, 111 `many`, 100 to 102 `other`.

### packages/domain/src/assistantBudget.ts, riyadhTime.ts
- `assistantBudget`: the assistant's monthly spend cap per organisation. Costs are in millionths of a US dollar. A call is reserved before it runs: running calls count at `RESERVE_MICROS`, so parallel calls cannot pass the cap together.
- `RESERVE_MICROS`: set a little above the dearest assistant call seen so far; raise it if a call ever costs more.
- `RIYADH_OFFSET_MS` (riyadhTime.ts): Saudi Arabia keeps UTC+3 all year (no daylight saving), so a fixed offset gives the Riyadh month.

### packages/domain/src/calendar.ts
- `icsEvent`: RFC 5545, built in the browser; nothing is sent. `uid` must be stable per guest and event so adding twice updates the same entry. `time` is venue local time written as floating local time (no zone) so the phone shows the hour printed on the invitation.
- `foldLine`: RFC 5545 section 3.1 folds lines at 75 octets; a continuation line starts with one space, which counts toward its 75. Never split inside a character.

### packages/domain/src/contrast.ts
- `checkBrand`: the primary colour needs 3:1 on a white page because it draws links and outlines.

### packages/domain/src/ownSteps.ts
- `createOwnSteps`: records which guest versions this phone's own saves produced (`note(id, from, to)`), so `rebase` moves a change made on an older row forward over those versions only. A teammate's change in between is never skipped: the save goes out on the older version and the server answers 409.

### packages/domain/src/passwordThrottle.ts
- `passwordGate`: per-account password throttle following NIST SP 800-63B-4 section 3.2.2. A try during the wait is refused without being checked or counted. Google sign-in is a separate authenticator and unaffected by the stop.
- `passwordGate` `knownDevice`: a browser that signed in with this account's password in the last `KNOWN_DEVICE_DAYS` skips the wait (NIST risk-based technique) so a guesser elsewhere cannot lock the owner out; its failures still count, and past the stop it gets one try every `FIRST_WAIT_MS` instead of none.
- `passwordGate`: an address with no account is counted the same way, so answers never reveal whether an account exists. `FailureRecord.lastAt` is in ms.

### packages/domain/src/privacy.ts
- `canReceiveMail`: demo accounts (`demo.example`) and the reserved names of RFC 2606 never get mail; a send there only bounces, which hurts the sending domain's reputation with Resend.
- `scrubUrl`: error reports (Sentry) must not carry secrets: an invitation id, a reset token, a guest answer token, the WhatsApp webhook secret, and any query string.
- `scrubText`: parse errors quote the unreadable answer, which can hold guest names, so quoted parts, emails and phone numbers are removed.

### packages/domain/src/status.ts
- `STATUSES`: arrival is a separate mark, never a status.

### packages/domain/src/report.ts
- `Report.confirmationRate`, `Report.answeredRate`: percent 0 to 100 with one decimal, out of all guests.
- `detailBreakdown`: a guest detail appears in the report only when an admin switches it on (off by default). Text, number and date details are shown as columns, so they give no breakdown.

### packages/domain/src/normalize.ts
- `normalizeArabic`, `nameKey`: names are stored as typed; only matching uses these keys.
- `normalizePhone`: "+966 05..." is common in sheets (country code with the local zero kept), so a leading 0 after 966 is not doubled.

### packages/domain/src/eventStatus.ts
- `EVENT_STATUSES`: an event runs, then is closed and later archived. A closed or archived event is read only for everyone, stays in the list and in search, and an admin can reopen it.

### packages/domain/src/exportList.ts
- `exportRows`: the Excel export is built on the server, so phone and email columns exist only when the caller may export phones and asked for them. Without phones, contacts typed into free text (notes, positions, text details) are hidden too.
- `whatsappSummary`: the WhatsApp summary of a list never carries a phone or email, whatever the caller may see.

### packages/domain/src/guest.ts
- `Guest.phone`: null for roles that may not see phones. `Guest.needsCall`: a guest reply a caller should read (an unclear WhatsApp text). `Guest.allotment`: the team's seat allotment, the limit every answer link of the guest holds; null without a link; sent on the list read for the team only.
- `Branding.logo`: a data URL.
- `cleanBranding`: a new logo must pass `checkLogo`. The screens send the stored logo back with every save, and logos stored before that check may fail it, so a logo equal to `storedLogo` is not checked again (`logoKept`) and the caller leaves the stored logo as is.
- `GuestPatch`: a status change never touches another field.

### packages/domain/src/honorifics.ts
- `RANK_CLASSES`: highest first; the order drives sorting and compound honorifics ("معالي الدكتور" ranks as minister).
- `HONORIFIC_WORDS`: a starting list; keep longer phrases before their shorter prefixes, since the first match wins.
- `splitHonorific`: a short form ("د.") says nothing of gender; "بنت" in the remaining name switches it to the feminine title.

### packages/domain/src/namedDetails.ts
- `planNamedDetails`: nothing is written before the import. A picked library detail is identified by id, never by label, since two can share one.
- `namedInput`: a name with no Arabic letter doubles as the English label, which gives the detail a readable key.
- `sharedTarget`: two import columns landing in one detail would keep one value and drop the other, so the import refuses it.

### packages/domain/src/orgSettings.ts
- `StatusWords`: only the words an organisation changed, for its Arabic screens; English screens keep the standard English words (apps/web lib/words.ts). The meaning of a status is fixed; only its word changes.
- `cleanStatusWords` `alsoStandard`: the English standard words are never stored as the organisation's own, because an editor opened in English once sent them for every status.

### packages/domain/src/overview.ts
- `homeOverview`: the home dashboard counts with the same rules as the invitations page's results. The sample project counts only while it is the only event ahead. Invitation figures show only when the person's current role reads messages, whatever role the counts were read for.
- `StatRow`: a null latest-message state means never messaged. `EventStats.invites` is null for a role that does not read messages (the client). `HomeTotals.fromSample`: only sample events are ahead, so the totals are the sample's; `sampleLeftOut`: a sample event is listed ahead but the totals count real events only.

- `nextSteps`: only what the counts prove. Halls and seating are not in the overview read, so home asks nothing about them. `ANSWERS_DUE_DAYS`: before that week a missing answer is normal, not late.

### packages/domain/src/cards.ts
- `cleanCardDesign`: cards and their PDF are made in the browser, so the server keeps only the design. Layout is set positions, never free placement, so it works on a phone and cannot produce a broken card.
- `CardLayout`: `date` YYYY-MM-DD, `time` HH:MM, `nameSize` percent of the normal size, `nameOffset` up (negative) or down from the set position. `showPlace` prints the guest's seating place under the name; off by default.
- `cleanText`: line feeds stay since the wording may need them; every other C0 control and DEL is removed, including carriage returns.

### packages/domain/src/support.ts
- `cleanSupportMessage`: the support chat carries the page, app version and time, never guest data on its own. Only the page's path is kept (through `scrubUrl`): an invitation id or reset token is a secret, and a query string could hold a search for a guest's name.
- `orgHealth`: the platform console sees counts and a last activity time only, never an organisation's guests.

### packages/domain/src/details.ts
- `cleanDetailPatch`: values live on the guest keyed by the detail's id, so a renamed or hidden detail keeps them.
- `DEFAULT_SHOW`: an organisation may always show a detail in the report; it is off by default.
- `parseDate`: sheets may give D/M/YYYY, day first as written in Saudi Arabia, or an Excel day number. Excel counts days from 30 Dec 1899 (its serial 60 is the fake 29 Feb 1900), and only serials in `EXCEL_PLAUSIBLE_DAYS` (about 1954 to 2119) are read as dates.
- `fitsKind`: a value kept before its detail's kind changed stays stored and visible.

### packages/domain/src/eventTypes.ts
- `EVENT_KINDS`: kinds are data: these are only the starting rows every organisation gets.
- `categoryName`: the screens and the Excel export both read category names from here so they agree.

### packages/domain/src/sample.ts
- `makeSampleGuests`: invented people for the demo organisation and the sample project. Every name, position and number is made up: no real officials and no real guest list. Deterministic per seed; the demo seed (scripts/seed-demo.mjs, scripts/lib/demo.mjs) uses the same generators.
- Every invented mobile number here, in the tests, the proofs and the demo, starts with 052. No Saudi operator holds 052 today: they hold 050, 051 and 053 to 059 ([Telephone numbers in Saudi Arabia](https://en.wikipedia.org/wiki/Telephone_numbers_in_Saudi_Arabia), read on 28 December 2026). It is not a range reserved for examples, so it can be given out one day; the app treats it like any other mobile number. The `sample-phone` ban in `check.toml` refuses a number outside it. A foreign example is +44 20 7946 0xxx, which Ofcom keeps for drama.
- The family names are words such as «the example», «the fictional» and «the theatrical», chosen to be plainly invented; the `invented-family-name` ban in `check.toml` refuses any other after «بن» or «بنت».
- `sampleProject`: the sample wedding, marked «تجريبي» and flagged on the event. Its guests carry no phone and no email, so nothing the app sends can reach a real number.

### packages/domain/src/photos.ts
- `checkPicture`: guest photos and card backgrounds live in the organisation's own R2 space, are read only through a signed-in route of that organisation, never go to an AI service, the executive report or the client role's view, and are deleted with the person. Only JPEG, PNG, WebP up to 2 MB; the type comes from the file's own first bytes, never from a name or declared type.
- `checkLogo`: a logo must be a real picture (a text file named ".png" would break every member's top bar). PNG, JPEG and WebP are parsed past their signature: PNG needs IHDR with a size, IDAT data and IEND (no browser shows a PNG of signature and IHDR alone); JPEG needs a sized frame and a scan; WebP needs a VP8 or VP8L frame, alone or inside a top-level ANMF animation frame (frames inside frames are not followed). An SVG needs an opened and closed svg root.
- `FROM_CHAR_CODE_BATCH`: spreading a whole large array into `String.fromCharCode` can exceed the engine's argument limit, so bytes go in batches.
- `pngWhole` `MIN_ZLIB_STREAM_BYTES`: a zlib stream is a 2-byte header, a deflate block and a 4-byte checksum.
- `webpFrame`: VP8L stores width and height minus one; the top three bits of its fourth header byte are the version, which must be zero, and compressed data must follow. An ANMF chunk starts with a 16-byte frame header before the frame's own chunks.
- `svgRootClosed`: the SVG text is decoded byte by byte, so a UTF-8 byte order mark shows up as three Latin-1 characters.
- `pictureKey`: every stored picture gets a fresh name so a replaced picture never reuses a key (no stale cache).

### packages/domain/src/invitations.ts
- `nextState`: a message's state only moves forward; "failed" stands apart, and a late "delivered" never undoes "read" (providers report out of order).
- `waNumber`: WhatsApp addresses a number as country code and digits, no plus; webhooks send bare ids like 9665XXXXXXXX. The same key marks "do not message", so a stop from WhatsApp matches a guest typed as 05....
- `parseReply`: only whole replies count, word for word after letter normalisation; anything else goes to a caller.
- `buttonId`: a reply button's id carries the meaning and an opaque message reference, never a guest id, phone or token.
- `answerPatch`: a session is chosen only when the event lets guests choose (off by default). A status change never clears another field.
- `cleanAnswerNote`: the optional words with a decline are for the team only, never shown to anyone else.
- `templateComponents`: Meta Cloud API template format: body placeholders (guest name, event name, answer link), a quick reply payload (meaning and message reference), and a URL button's variable part (the answer token).
- `parseWebhook`: reads Meta's Cloud API shape (entry, changes, value) that 360dialog forwards, and the older flat shape ({ messages, statuses }) its sandbox may send. Timestamps arrive in Unix seconds. Unknown parts are ignored, never thrown on.

### packages/domain/src/importMap.ts
- `heldBy`: a field or guest detail takes one column; `mapRow` reads the first column holding it, so a second one's values would be lost.
- `ImportCandidate.row`: 1-based row in the sheet, counted after the header.
- `cleanImportSummary`: the browser's import summary keeps counts only; anything else is dropped, so the server's own keys (the `details` record for undo) can only come from the server.
- `DetailRecord`: what an import switched on for the event and every detail its rows hold a value in, for its undo; written by the server alone under the job summary's `details` key.

### packages/domain/src/permissions.ts
- `can`: who may do what is decided here only; the API enforces it on every route and the screens only hide what the API already refuses.
- `ROLES` door: door staff see, on their events, the door list (photo, honorific, name, position, zone, seats, last 4 digits of a phone, never a whole number) and the «حضر» tick.
- `ACTIONS`: `people.*` is the directory: coordinators see people only through their events' lists; the client role never sees it. `seating.totals` is the board's totals only, for the client. Photos are never read by the client.
- `PLATFORM_ROLES`: the team that runs this copy of Protocol, outside every organisation on it. The owner creates organisations and sees their health; support answers the chat. No platform action reads a guest, an event's list or a report, and no organisation role holds one. Team membership is a server-side allow list (a Worker variable), never a browser flag. `whatsapp.platform` is the shared Protocol WhatsApp number per organisation, its limits, usage and holds.
- `listNames`: anyone can sign up with any address and a password, so an email on an allow list counts only when verified.

### packages/domain/src/eventAccess.ts
- `eventScopeOf`: admins always reach every event, whatever is stored, so a promotion never leaves one narrowed.
- `Access`: who a read was answered for; a screen keeps an answer only under the access it asked with (apps/web lib/access.ts).
- `EVENT_ITEM_READS`: reads under an event whose 404 can mean a missing item (the card background before upload). Every other read under an event answers 404 only for an event beyond reach or deleted; apps/api/test/eventReads.test.ts calls each one.
- `refusedAfter`: the events list read under the current access clears refusals of the events it holds, so an old refusal never hides an event that came back. A smaller role's 403 on one action leaves the event reachable.
- `Hold`: after a refusal the page or the whole app waits for "who am I" (apps/web lib/access.ts). Refusals are numbered from 1; only an answer to a read started after the latest refusal releases the hold, because an earlier read may predate the change. A whole-app hold not yet released stays whole-app.
- `reachOf`: the org, role and live event ids within reach (sample included), sorted, so its hash changes when an event within reach is assigned, unassigned, made, deleted or restored, and it holds nothing beyond reach.
- `ORG_WIDE_ACTIONS`: editing a directory person changes their rows in every open event, including events beyond reach, so only members who reach every event may; a narrowed manager edits the guest row instead.
- `canAsMember`: the screens only know whether the member is narrowed (`/api/me`).
- `cleanEventLimit`: ids are checked against the organisation's events by the API.
- `assignmentsToSave`: assignments to the member's deleted events are kept, since the picker does not list them and a restore brings them back with the assignment.

### packages/domain/src/sends.ts
- `MessageView`: `channel` "outside" means the guest was in an outside sender's sheet (senderExport.ts), which reports no states; `kind` "details" is the pre-event details sent by an automatic rule (autoPlan.ts); `auto` names the rule (invite, remind, fallback, details, retry) and `autoStep` the reminder step, null when sent by hand; `retryOf` and `heldRetry` belong to Meta's 131049 hold and its one retry (heldRetry.ts).
- `latestByGuest` and `inviteStage`: a prepared row (a sheet nobody handed over yet) never stands in for a real message: it decides only when the guest has no other outbound message, and then the stage is "none", not invited yet, for every count, filter and audience. The Results list still shows that row with its own pill. The automatic planner (autoPlan.ts `planAuto`) is separate: it still holds an invitation back for such a guest.
- `heldByASheet` and `firstInvitation`: the guests with a prepared invitation in an outside sender's sheet, and the one reading of "not invited yet" the three audiences share (the Invitations page's default audience, the guest list's "select not invited", the automatic card's "also invite everyone not yet invited"): `open` is offered, `held_by_a_sheet` is left out and counted for the note. `inviteStage` still reads such a guest as "none" for the home counts and the results.
- `reach`: what the screen shows before sending; the API decides again on the server. A guest a sheet holds is set apart first, before the address and the stop list, as the server does, so the note counts every guest of the sheet and the email in place of a missing number is not offered for them.
- `mailWhen`: the time is wrapped in a left-to-right isolate (U+2066 ... U+2069) so "19:30" keeps its order inside Arabic text.
- `PLATFORM_TEMPLATES`: the shared Protocol WhatsApp number sends for every organisation a platform owner switched on. Its templates belong to whoever runs this copy; the organisation's display name is parameter {{1}} ({{2}} event, {{3}} date, {{4}} place), so one approved template serves every organisation. These are the exact words submitted to Meta (docs/WHATSAPP-TEMPLATES.md copies them); the preview and the send both read them here. Meta's rules: a body neither starts nor ends with a variable, no two variables touch, a button's text is at most 25 characters, a URL button has one variable at the end of its URL. `PLATFORM_ANSWER_PATH` is that URL without the address in front, which each operator adds when submitting; the variable is the guest's token.

### packages/domain/src/tables.ts
- Halls set up by tables, with an optional label on a group of tables. A hall is either open seating (its own seat count, zones as blocks) or tables. A table IS a zone (named place, seats, optional seat numbers, guest category), so placing, capacity, gaps, the door list, live sync, history and delete-with-move work unchanged. A table adds its number in the hall (unique there; names it from the hall's word «طاولة 3» and orders it; renaming changes its name, never its number) and an optional label shared by a run of tables.
- The hall keeps its word (default «طاولة») and the word's English twin for English screens and cards. Its seat count is the sum of its tables' seats, kept so by the server in the same write as every table change. `nextTableNo`: a table number is never given twice in a hall, even after the highest table is deleted: the hall keeps the highest given (`last`).
- `zoneNameKey`: stored as zone.name_key, unique in its hall, so the database refuses a second zone of the same name however two writes interleave. A table named from its hall's word has the word's key, a space and its number; the server renames a hall's tables in SQL with it.
- `isolateRtl`: right-to-left text inside left-to-right text is wrapped in a first-strong isolate (U+2068 ... U+2069) so it never reorders the words around it, on a page and on a card's canvas alike.
- `checkSeatChange`: going below the seats held puts the zone over capacity, which needs the person's confirm.
- `cleanTableRange`: `typeId` is checked as the event's own by the API.

### packages/domain/src/platformWhatsApp.ts
- `platformConfigOf`: the 360dialog webhook address carries the verify token, since 360dialog signs nothing. The fake provider is only allowed where `fakeOk` (a loopback address).
- `chooseSender`: the shared number is a cost control, off by default per organisation, and unusable while held after a quality warning.
- `limitRoom` `used` counts messages the shared number sent or is about to send for the organisation.
- `templateParamText`: Meta refuses a body parameter with new lines, tabs or more than four spaces in a row, and it must not be empty.
- `platformTemplateComponents`: Meta Cloud API "template object" (send-messages reference). Quick reply payloads carry the meaning and the opaque message reference, never a guest id, phone or token.
- `checkPlatformTemplate`: the event day template is written for Meta but nothing sends it yet.
- `routeByLatest`: free text to the shared number belongs to the organisation of the latest message sent to that number within `PLATFORM_REPLY_HORIZON_MS`; it is ambiguous when another organisation also wrote within `PLATFORM_AMBIGUOUS_MS` of it, since the guest may be answering either; either way nothing changes. `CLOCK_SKEW_MS` lets a message stamped up to a minute after the reply count.
- `stopTargets`: a stop to the shared number reaches every organisation that wrote to that number.
- `parseAccountAlerts`: Meta account webhooks. Good news is recorded and still waits for a platform owner to release the hold. `detail` never carries personal data.

### packages/domain/src/heldRetry.ts
- `WA_HELD`: Meta error 131049 ("not delivered to maintain healthy ecosystem engagement"). Meta caps how many marketing templates one person receives from businesses, per person and adaptively, so it hits single guests while the rest of a send arrives. Meta's guidance: do not retry within 24 hours; a message from the guest opens a 24-hour window without the cap. Protocol retries such a message once, by itself, a day later (apps/api/src/invitations/heldRetry.ts, five-minute cron), as a new message shown beside the first. 131050 (`WA_MARKETING_OFF`, guest turned marketing off) and 130472 (`WA_EXPERIMENT`, number in a Meta experiment) are never retried: they would fail the same way. The screens explain these codes (strings-ar.ts and strings-en.ts failReason).
- `RETRY_RULE`: a retry's message.auto_rule; the screens tag it and the consumer withdraws it like any automatic message.
- `HeldMessage`: `isRetry` messages are never retried again; `superseded` means a later WhatsApp message went to the guest and stands in for this one; `platform` means sent through the shared number; `event.startAt` comes from `eventStartAt` (autoTimes.ts).
- `retrySkip`: only while the guest has not answered. The pre-event details go to confirmed guests only, so a held details message is never retried (the details rule still sends them).
- `planHeldRetries`: a retry is an automatic message and keeps every automatic limit. A retry that does not fit waits; nothing is dropped for want of room.
- `retryGroupHold`: the cron asks this per event first and reads only messages of events that may go, so waiting messages never fill the pages it reads (apps/api heldRetry.ts). `platform` null in `waitOf` leaves the sender kind to the cron's query.
- `retryRecheck`: rechecked right before the queue consumer sends, since things change after the cron's run. `message` is the first message as it is now with `retried` and `isRetry` false; `org.autoUsed` and `event.eventUsed` exclude this retry. The sender and shared-number limits are checked by the consumer itself (deliver.ts). Either result makes the consumer withdraw it unsent; the next cron run decides again.
- `heldRetryState`: a retry row exists only while on its way or once it reached the provider (the consumer withdraws one that stops before, deliver.ts). A pause or a sender that cannot send waits for a person, so it promises nothing.

### packages/domain/src/people.ts
- `matchPerson`: the people directory keeps one record per real person in an organisation; a guest row stays the per-event record and points at its person. One set of rules decides when a new guest (by hand, import, assistant, copied list) is a known person: 1. never across organisations; 2. phone first: same phone and same name key is the same person whatever the entity (people change posts); the same number under a different name is not a match (office numbers are shared); 3. then name: same name key and same entity key (both written) is the same person unless both have phones and they differ; a blank entity is unknown, not "the same"; 4. ambiguous means separate: two or more fit, or the one who fits is already on this event's list (a person is on a list once).
- `groupForBackfill`: the twin of migration 0007_people's SQL, so its rules are tested here; change both together.
- `openForPersonEdit`: editing a person reaches only open events; past and closed events keep their record.
- `guestChangesFromPersonEdit`: notes stay per event. Stars are per-event importance: they follow only where the row had the person's old stars, so a per-event override stays.
- `historyCounts` `attended`: null when nobody was marked in at the door on any of the person's events, so a list that never used the door does not read as an absence.

### packages/domain/src/seating.ts
- The board is zone blocks. Placing past a zone's seats is allowed after a confirm (the API takes `allowOver`). Each session's door list ends with a page of confirmed guests with no place yet (`noSeatYet`).
- `isGap`: a delegation is one guest row with its seats (1 to 500), so a place is always the whole party, never part. A placed guest who declines or is deleted keeps holding the seats as a gap for the team to fill or free.
- `onDoorList`: the one rule for who belongs to a session, used by the door list and by the dashboard's arrival summary. A confirmed guest with no session is on every session's door list, so every session expects them; they get no line of their own on the dashboard.
- `arrivalSummary`: a session also expects a guest already admitted there who has since left its door list (one who declined after coming in), so seats admitted never stand against nobody expected. The event's arrived guests are distinct guests. Its seat figure adds each session's seats, so a seat used in two sessions counts twice; the dashboard names it as seats across all sessions.
- `cleanHallMeta`, `cleanZone` `own`: a hall or zone may keep its current name even when another compares equal (names written before migration 0015 held names in the write). A tables hall's seats are its tables' (tables.ts). A zone's `typeId` tints it on the board; the API checks it is the event's own.
- `staleItems`: a guest with no place was seen as version 0 or at the version their take off answered with, so undoing a take off puts them back unless someone moved them since.
- `allocateSeats`, `seatAllocator`: a party never gets part of its numbers; too few free gives none.
- `seatList`: each run in a left-to-right isolate, since after Arabic words "1-4" would show as "4-1" (Unicode bidi rule W2); the list itself runs in the text's direction.
- `lastFour`: the door confirms a guest by the last 4 digits without seeing the number; a number under 7 digits would show most of it, so none.
- `cleanArrival`: the «حضر» tick is its own mark so the door never overwrites a confirmation; a party can be admitted in part.
- `onEventDay`: door staff work on the event day only: from midnight of the event date, Riyadh time, until `DOOR_GRACE_HOURS` the next morning, since an evening runs past midnight. No date, no door day. Other roles are not limited by the day.
- `Usage`: `used` is seats of guests still coming (whole parties), `gaps` seats still held by declines or deleted rows after placing, `free` may be negative when over, `over` is how far past the seat count (0 when not).

### packages/domain/src/senderExport.ts, senderSheet.ts, senderPlan.ts
- An unclear answer or failed delivery in an outside sender's sheet never changes a status. No phone is ever logged from here.
- `SenderRow.phone`: SMS senders take 9665XXXXXXXX (country code, no plus).
- `proposeSenderMapping`: delivery comes before answer in the loose pass, so "delivery status" is not read as the answer's "status". `IGNORE_WORDS` are the columns the app's own export writes (must not be read as the answer) and serial number columns.
- `readAnswer`: only whole answers count after normalisation (anything else is flagged for a caller, never guessed). `FAILED_WORDS_FOUND_INSIDE`: failure words long enough to find inside a longer cell ("Failed (invalid number)").
- `SenderSheetRow.row`: 1-based row after the header; `phone` in the app's canonical form (05XXXXXXXX or +...), "" when none usable. `PlanRow` shows only the last 4 digits of the sheet's number, never the whole number.
- `senderMatcher`: guests indexed by number and name key once, so a sheet of N rows costs N lookups instead of N times the guest list.
- `isConflict`: without an export the sheet's time is unknown, so a decided status (confirmed or declined) is never overwritten without a tick. With exports, a returned sheet does not say which one it answers: a person's decision counts from the guest's first export, a returned sheet's own change from the last (`docs/INVARIANTS.md` 12). A false conflict costs a tick; a silent overwrite costs a decision.
- `exportHandoff`: an export with no handoff time whose messages are all past prepared reads handed off. That is an export a build from before migration 0024 wrote during a rollback, or one whose every guest a returned sheet or a link answer proved. `prepared` and `proven` count its invitations now; a cancelled export's `proven` is what the cancel kept.
- `standingStatusChange`: the line that set the status a guest holds now. An undo of a returned sheet restores a status only where nobody touched the guest since that save, so its line always follows the line it takes back; dropping each such pair leaves whoever set the status before, at that time. An undo line from an earlier build carries no `via` and still reads as a person's decision: a conflict to tick, never a silent overwrite.
- `commitPlan`: a conflict that appeared since the preview and was not ticked is left alone; one change per guest at most.

### packages/domain/src/smartModel.ts, smartMap.ts, smartTidy.ts
- Smart import: the model only proposes; every answer is checked here before a person sees it, and nothing is written until the person commits.
- `SMART_MODELS`: Opus 5.5 is the default (`SMART_DEFAULT_MODEL`). `SMART_PRICES`: list prices in USD per million tokens (input, output) for the usage log; Haiku 5.5's is its price for prompts up to 100K tokens. Recheck both against current Anthropic pricing when models change.
- `maskContacts`: runs before any text leaves the app. Direction, zero-width and Arabic letter marks can sit inside a number pasted from a phone, so they are removed first. Emails in any script are masked. Nine digits or more is a phone (a Saudi mobile has 9 or 10), so "2025-2026" stays. Anything that is not a letter may stand between the digits: a slash, a comma, any dash or space, and the Arabic lengthening mark, which Unicode counts as a letter. So a date with a time beside it is hidden too, and two phones in one cell are hidden as one. `leaksContact` asks `maskContacts`, so there is one rule. `phonesIn` (smartTidy.ts) has its own pattern because it does the opposite: it tells the two phones apart, and nothing it reads leaves the app.
- `maskedCtx`: an organisation can type a number or an email into the name of a category, a session, a detail or a choice, so those names are masked like cells. `nameBehind` finds the organisation's own spelling again; two names that look the same once masked give none, and the person chooses.
- `withFiveRowsAtMost`: only a row whose every cell is one of the app's own column words cannot hold a guest. Every other row counts: a header with other words in it, a title line, a section title, a name alone. The server applies it again to the sample it is about to send (`smartMap` in apps/api/src/smartImport.ts), whatever the browser handed over.
- `mapSample`: starts at the header, so title lines above it use no room, and takes three rows of one cell at most, so section titles leave room for guests.
- `Layout.headerRow`: 1-based; 0 for none.
- `checkTidyAnswer`: phones and emails never come from the model; a name the row does not hold is refused.
- `proposeRow`: phones come from the row's own cells in code, never the model. The model never removes a row. The tidy call saw cells cut at `MAX_CELL`, so a name over `GUEST_NAME_LIMIT` gets no proposal.

### packages/domain/src/autoConfig.ts, autoTimes.ts, autoPlan.ts
- `ReminderStep`: `stepId` is stable so a dedupe key means the same step when others are added or removed.
- `AutoConfig`: `invite` covers guests added after the rule is on; `fallback.hours` is how long a WhatsApp message may stay undelivered before email; `details.hours` before the event confirmed guests get time, place, map link and seats; `template` and `detailsTemplate` are the approved WhatsApp templates used outside the 24-hour window; `eventLimit` null means only the organisation's limit. `AutoOrgSettings`: quiet hours are Riyadh time and may wrap past midnight.
- `riyadhAt`: Date.UTC rolls a day that does not exist (month 13, 31 April) into another day, so such dates are refused.
- `eventStartAt`: the earliest session time on the event date, Riyadh time; with no session time the start of the day, so nothing "before the event" runs into the day itself.
- `chooseChannel`: WhatsApp needs a number, a connected sender, and either the guest's open 24-hour window or an approved template; otherwise email when the guest has an address.
- `AutoGuest.phone` is the WhatsApp key (966...); `inWindow` means the guest wrote within 24 hours. `AutoMessage.sentAt`: a failed message re-sent by hand keeps its row, so `sentAt` can be long after `createdAt`. `AutoInput.inviteSince` 0 means everyone not yet invited; `whatsappHeld` (shared number on hold after Meta's warning) makes WhatsApp wait without a call flag.
- `autoKey`: one guest, one rule, one step at most once, enforced by the message table's unique key. `retry` is the one automatic retry after Meta's 131049 (heldRetry.ts).
- `planAuto`: the same function drives the cron and the card's preview, so the card shows exactly what the cron will do. Upcoming items show the time they will really go (after quiet hours). A reminder step is covered when it went, or any reminder (by hand or automatic) went near its time. Guards in order: the pause switches and consent hold everything; quiet hours hold messages (a call flag is no message); then the day's limits and the run size.
- `reachedTheGuestAt`: an outside sender's invitation reaches the guest when the sheet is handed over, so its reminder clock starts at `sentAt` (the handoff, or the save of a returned sheet that proved it), not at the export. A prepared invitation is not in `REACHED`, so it starts no reminder, yet it still holds back an automatic invitation: the sheet may go out any moment (`docs/INVARIANTS.md` 13).
- `planAuto` fallback: the guest's latest WhatsApp message failed or was not delivered in time. Every failure counts except `NO_FALLBACK`, so 131049 or 131050 goes by email at once. A retry after 131049 shares its original's keys: one email or one call flag for both. An email of the same kind on its way or sent after the first WhatsApp attempt (one the team sent by hand) already is that email. An email counts by its latest attempt (`sentAt`), not its row's creation. A fallback invitation is not planned while the guest has a prepared invitation in an outside sender's sheet (the call flag and a reminder's fallback stay). `answersSendOf` carries the time of the send the fallback answers, for the insert's guard (apps/api plan.ts `inASheetThatStopsAFallback`). `earlierFirstAndASheetAfterASendOfItsMoment`: a sheet row made in the same millisecond as a send counts as the later one, whatever order the rows are read in, so the guard's "at or after" and the planner agree.

## Web app: shell, lib, styles, public files (apps/web)

### apps/web/src/lib/data.ts
- `patchGuest`: a save that fails in passing (502, 503, 504 or a network TypeError) is sent once more on the same version, so a teammate's change meanwhile is still a conflict; a 409 whose current row holds exactly this save (`holdsSave`) counts as saved, since only the first answer was lost.
- `queuedSaves`: one save per guest at a time; taps made while one is on its way merge and go next on the version the server returned, so two quick taps never conflict with themselves. `createOwnSteps` (packages/domain ownSteps.ts) moves an older row forward only over this phone's own saves.
- `withPatch`: a seat change also moves the allotment of a guest who has links, as the server moves every link.
- `readGuests`: the first read may be the answer `apps/web/early.js` started with the page; the event's status rides on the same read so a teammate's close or reopen shows as fast as a guest edit.
- `POLL_MS`: a teammate's change shows on another phone within the save's landing, one poll interval and one read. At 4 s the second phone took 4.65 s at the 95th percentile on a deployed copy; at 1.5 s the target of 3 s holds with room. The delta read is 2,400 requests an hour per open guest screen while its tab is visible; the screen's other polls add 1,500 (messages 5 s, "who am I" 10 s, the event 15 s, support unread 20 s), 3,900 in all against 2,400 at 4 s. A team of 20 people with the list open 6 hours a day for 22 days makes about 10.3 million requests a month (6.3 million at 4 s), where Workers Paid includes 10 million and bills $0.30 per million beyond (Cloudflare's pricing page, December 2026). CPU costs more: a delta read took 13.1 ms of CPU on average and a messages read 69.1 ms, so that month uses about 249.5 million CPU-ms against 30 million included and $0.02 per million beyond, a little over $4, of which the 1.5 s poll adds about $1. The poll stops while the tab is hidden (`refetchIntervalInBackground: false`) or the screen is closed, and reads again on focus (test: apps/web guestPoll.test.ts). A push channel (a Durable Object with hibernating WebSockets) would cost fewer requests but adds a binding and a second path to keep in step with access and sign-out.
- `remove`: waits for this phone's pending save, then deletes on a version moved forward only by its own saves, so a teammate's change meanwhile is a conflict, not deleted over.

### apps/web/src/lib/unsaved.ts
- `keepUnsaved`: a guest has one save state on screen, so a change that did not save would vanish when another field saves. What the new edit did not touch stays waiting, from its older reading, so a teammate's change since then is still a conflict.

### apps/web/src/lib/guestImport.ts
- `pastedSheet`: Excel copies cells as tab-separated text. A first line `sep=` and a tab tells SheetJS the delimiter, so commas inside a cell stay in it, and the paste goes through the same reader, limits and checks as a file.

### apps/web/src/lib/savesInFlight.ts
- `savesInFlight`: kept outside any component because a save started on the guest list goes on after the person opens another page; the report watches it (`useSaveInFlight`) to say that a change it shows has not landed. It takes the event's guests so a save on another event's guest says nothing.

### apps/web/src/lib/seating.ts
- `useHalls`: with `edit` the halls are polled and answered only while the person may still edit them, so a refusal (event taken away, smaller role) reaches the open editor at once (lib/access.ts).
- `useBoardsOnce`: read fresh when the print page opens (`openedAt`) and then held, so every card of one print run reads the same snapshot.

### apps/web/src/lib/router.ts
- `navigate`: `window.scrollTo` returns a Promise in Chromium 150 and later (typed so in src/globals.d.ts); the scroll is fire-and-forget, hence `void`.

### apps/web/src/lib/tappedSummary.ts
- `letGoOfTappedSummary`: Playwright's WebKit (iPhone 15) crashes the page when a focused `summary` is removed: tapping the import page's fold-out and then its link to `/setup` lost the page every time, and never with the focus out first (the check `import-polish-ui`). Whether a real iPhone does the same is not known.

### apps/web/src/lib/cardRender.ts
- `drawCard`: one guest's invitation card drawn in the browser, in the organisation's own look; the returned button boxes become the PDF's link areas (lib/pdf.ts).
- `loadFont`: the three extra card fonts load from `/fonts` (OFL); IBM Plex Sans Arabic is already on the page.
- `drawLogo` / `logoFor`: only a raster data URL logo is drawn; an SVG can taint the canvas in Safari and block reading it back.

### apps/web/src/lib/access.ts
- `ACCESS_READS`: reads whose answer depends on who asks (organisation, role, events reached) are cached under the access they were asked with (cache key: name first, access second). `overview` and `events` state the access they answered for and are kept only when it matches; `people`, `person`, `library` are filtered by reach without stating it.
- `whoAmI`: an answer naming another user, organisation or role empties the cache (except `me` and `config`) before it paints, so an event's team activity or guests' phones never paint under the client role; a change of reach alone drops only the access-bound reads. Each answer carries the refusal generation it started under, so a hold waits for an answer started after the latest refusal (packages/domain `Hold`).
- `onRefusal`: any refused call (packages/domain `refusalOf`) drops what the screens hold at once, before "who am I" answers. Signed out holds everything; a smaller role or a due authenticator step holds the page; an event beyond reach loses every cached read keyed by its id in second place.
- `earlyReadsFor`: door staff never get the dashboards' reads noted for early.js, since the server refuses them those reads.

### apps/web/src/lib/api.ts
- `ApiError.retryAfter`: seconds, from the `Retry-After` header (a 503 while the database is busy).
- `early` map: reads `apps/web/early.js` started before the app script loaded. A call takes one only by naming the access its answer must state ("who am I" names none); a failed, refused or other-access answer is not used and the call reads again; the rest are dropped when "who am I" is read again or a call is refused.
- `allowEarly`: the `protocol:early` localStorage note chooses what early.js asks for on the next cold open, never what is shown; storage can be refused (private mode), then early.js does what it does with no note.
- `api`: the only path the screens use to reach `/api`, so every refusal is heard. A refusal's body may be empty or not JSON (its status still decides); a success whose body cannot be read is a failed call (502 `bad_response`), never an empty answer.
- `jsonBody` / `GZIP_JSON_FROM_BYTES`: a call that passes `compress: true` (the guest import, the answers preview and save; the Worker refuses gzip anywhere else) sends a JSON body of 64 KB or more, measured in UTF-8 bytes since Arabic takes two a letter, gzipped (`content-encoding: gzip`), because a phone's upload is the slow direction: a 3,000-row import is about 430 KB of JSON, about 2.3 s at fast 4G's 1.5 Mbps up, and about a tenth of that gzipped. A browser without `CompressionStream` (Safari before 16.4) sends plain JSON. The Worker inflates it (apps/api src/inflate.ts).

### apps/web/src/lib/guestList.ts
- `GUEST_CHANNELS`: the channels a guest's own answer arrives by; anything else ("caller", the sample's "phone") is the team entering it. The API sends the client no member names, so the client reads "the team".
- `changedBy`: decided from the status itself, not the row's latest change, so a teammate's note after the guest answered leaves the answer the guest's. Every status a member sets is marked "caller".
- `aboveAllotment`: a guest who confirmed more seats before links held the team's allotment (migration 0020) stays confirmed; the list shows it and the team decides.
- `answerAllotment`: never keep the screen's optimistic allotment, which a refused or failed save would leave wrong.

### apps/web/src/lib/switches.ts
- `SwitchTaps`: Settings switches. Each save carries the list it was built on (`base`) so the server writes only that tap's change (apps/api routes/library/). Saves of one switch go one at a time in tap order, so a quick on then off ends off; different switches save side by side. No React here so a test can drive it.

### apps/web/src/lib/i18n.ts
- `lang`: Arabic RTL first with an English switch; the choice is this browser's (localStorage `protocol:lang`), read once at start; switching reloads so every screen reads the other strings file. The guest's answer page has its own switch (pages/Answer.tsx). Storage may be refused in private mode: the switch then lasts one load.
- `locale`: Arabic dates use Latin digits.
- `typeName`: a built-in category stored before it had an English name reads its built-in English name (packages/domain `categoryName`).

### apps/web/src/lib/invites.ts
- The API decides every permission for the invitation screens; these hooks only read and call it. `PlatformSender` is the shared Protocol number a platform owner switches on per organisation.

### apps/web/src/lib/monitoring.ts
- `startMonitoring`: Sentry loads only when `/api/config` gives a DSN, so the app carries no Sentry code otherwise. Reports go through the app's own Worker (`tunnel: "/api/monitoring"`), never straight to sentry.io, with no guest data: error text loses quoted parts, emails and phones; URLs lose invitation ids, reset tokens and query strings; clicks, typing and console lines are not recorded.
- `startMonitoring` `firstScreen`: the Sentry chunk loads only after the first screen is drawn (`afterFirstScreen`: no read under way, then a paint; at most 15 s), since on a cold open it shared the link with the screen's reads (146 KB: on slow 4G the import screen's events list ended behind it). `holdLoadErrors`, started first in main.tsx, keeps up to 20 errors and unhandled rejections from before and hands them to Sentry once it starts.
- `startMonitoring` import catch: a page change while the chunk loads aborts the import ("Importing a module script failed" in Safari); that is not an error to report. The chunk is asked for `REPORTER_TRIES` times, then the next call to `startMonitoring` starts over.

### apps/web/src/lib/sender.ts
- The outside sender's round trip: the server decides who is in the sheet, makes the links and logs the export; the browser only reads the returned sheet (Excel or CSV) and writes the file.
- `downloadSenderSheet`: phones stay text cells, since Excel shows a long number in exponent form.

### apps/web/src/lib/pdf.ts
- `makePdf`: a small PDF writer. Flat on purpose (a JPEG plus link annotations), the kind Apple's viewers show right. Made in the browser, no outside service. 0.75 PDF points per CSS pixel.

### apps/web/src/lib/door.ts
- `arrivalTotal`: the sheet asks for the people coming in now; the server keeps a total, never more than the party. `doorCounts` counts confirmed guests with no seat too, since they come in at this door.

### apps/web/src/lib/words.ts
- `setOrgWords`: the organisation's own status words are set by App from `/api/me` on every render before the screens render. They are Arabic only, so English screens show the standard English words.

### apps/web/src/lib/format.ts
- `HOUR`: English shows two-digit hours ("03:10", "15:10") because en-GB counts 24 hours and "3:10" could be either end of the day; Arabic writes «3:10 ص».

### apps/web/src/lib/readSpreadsheet.ts
- `decodeCsv`: a CSV that is not UTF-8 or UTF-16 is tried as Windows-1256 (Arabic Excel's CSV). A lone accented Latin byte can decode as an Arabic letter, so it needs a run of two Arabic letters and `arabicInsideLatin` rejects a file where a fifth or more of the Arabic letters touch Latin ones ("CANÇÃO" reads «CANاأO»).
- `preloadSpreadsheetReader`: starts loading the large xlsx chunk while the person picks a sheet; a failed preload is ignored because the pick asks again.

### apps/web/src/lib/failText.ts
- `failReasonOf`: WhatsApp holding a message back for its guest (Meta error 131049, `WA_HELD`) reads by its one retry as the server reports it (`heldRetry`): due (Protocol retries once after a day), queued or tried; the retry held again tells the team to call or email.

### apps/web/src/lib/draft.ts
- `rebaseDraft`: after a save refused because a teammate changed the item first, the typed fields stay and the rest take the teammate's values, so saving again never puts back a value the teammate changed.

### apps/web/src/lib/auth-client.ts
- `authClient` `onSuccess`: the early-reads note (allowEarly) goes with the session, so the page after a sign-out asks a visitor for nothing.

### apps/web/src/lib/logo.ts
- `logoReadable`: a picked logo must pass the server's own byte check and decode in the browser; identity and the first run's look step refuse anything else with the server's reason.

### apps/web/src/lib/exportXlsx.ts
- `downloadExport`: the server decides the columns (phones only for a role that may export them and only when asked; one column per guest detail switched on), names the categories and logs the export; the file is made in the browser in the screen's language.

### apps/web/src/screen.tsx
- `load`: starts a screen's code before it is drawn; App.tsx starts the add, import, assistant and copy screens' code while they wait for the events list, so the two arrive together (without it the import screen's code came a round trip after the list).
- `screen`: the script is split by screen; home and the events list come with the app, every other screen's code loads when first drawn. The guest list is a screen of its own (13.5 KB gzip less in every other screen's first load): `early.js` starts its code on its own page, and App.tsx `loadMenuScreens` loads it once the first screen is drawn, with the import and report screens'. The code's arrival is an ordinary store update, not a Suspense retry: React commits a retry no sooner than 300 ms after its fallback showed (FALLBACK_THROTTLE_MS in react-reconciler, React 19.3), which was the longest part of opening such a screen once a cold open's data came with the page.
- `leftAt` / `LEAVING_MS`: when a page begins to leave, WebKit stops the loads under way and a screen's stylesheet reports a failure a few ms later, 100 ms or more before the page goes (seen on Playwright's WebKit iPhone; Chromium reports nothing). A load failing within 1 s of `beforeunload` is not thrown; if the page stays (a download, a call link) the code is asked for again after that time and its failure is real.

### apps/web/src/details.tsx
- Detail values are checked again by @protocol/domain on the server. A kept value that no longer fits its detail's kind shows as stored. Typed text commits on blur so it saves once; selects, switches and dates commit on change.

### apps/web/src/globals.d.ts
- `Element` / `Window` scroll methods: Chromium 150 and later return a Promise from them, WebKit returns undefined, the DOM types still say void. Typed as the browsers behave so an effect that returns one fails the type check instead of blanking the page when React calls the Promise as the effect's cleanup.

### apps/web/src/qrcode.d.ts
- The qrcode package ships no types; only the call the app uses is declared.

### apps/web/src/App.tsx
- `loadMenuScreens`: once the first screen is drawn, the import and report screens' code (about 14 KB gzip) loads for a person allowed them, so the menu's first tap there waits for no download (without it the step from import to report took 446 ms the first time).
- `App`: a guest's answer page stands apart: no sign-in, no product look, no error reports, since its address is the guest's secret.
- `MainApp`: `setOrgWords` runs before the screens render so every status label reads the organisation's words. The console opens only for people on the server's allow lists (the API checks again) and only after the authenticator step, like an organisation admin.

### apps/web/src/routes.tsx
- `ROUTES`: the one list of pages: address, who may open it, its code. The menu, the dock, quick find and the code loaded ahead all rest on it, so a page is added in one place. `waitsForEvents`: the add, import, assistant and copy pages need the event's status from the events list before they draw; their code loads meanwhile.
- `loadScreenOf`: a link's screen code starts to load when the pointer, a finger or the focus reaches it (`useScreenAhead` in Shell.tsx), so a first tap waits only for the reads.

### apps/web/src/QuickFind.tsx
- `QuickFind`: guests come from the open event's list as already read (or one read of it), under the same access as the list; nothing is searched on the server. The key is matched by `KeyK`, not the letter, so it works on an Arabic keyboard.

### apps/web/src/Dock.tsx
- `dockLinks`: at most five places. The door takes the seating's place on the event's day in Riyadh, and always for a role that cannot read the seating. The dock hides while a phone's keyboard is up, and with fewer than two places there is none (door staff outside an event).
- `useTyping`: the dock leaves while a field is typed in.
- `LOOK_EVERY_MS`: the dock returns after two looks with no field focused, 150 to 300 ms. Drawn at once, it lay over the button being tapped before the finger lifted, and the tap was lost. It looks rather than waiting for a blur: a field removed from the page does not always send one.

### apps/web/src/Shell.tsx
- `Shell` home: the dashboard for every role that reads one. Door staff have no dashboard: they open today's event's door list, else the next ahead, else the last used (packages/domain `doorLanding`), else the events list; they see nothing but the door. A role without the guest list (the client) opens an event on its dashboard. An admin of an organisation that has not started gets the first-run wizard on sign-in.
- `MENU_COLUMN_MEDIA`: from 1024 px (styles-shell.css) the menu is a column, so a drawer still open when the window widens closes and the page behind is no longer inert. Closing the modal drawer returns focus to the menu button.
- `reachable` / `held`: an event's pages open only while the person reaches the event (packages/domain `eventOpen`); after a refusal of the person no page paints until "who am I" answers.
- Sign out everywhere: Better Auth's `/revoke-sessions` ends every session of the account, this one too.

### apps/web/src/SideMenu.tsx
- `SideMenu`: one tree of grouped links, always on: a side column on wide screens and a modal drawer on phones. Each link (lib/menu.ts) is offered on the same condition as its route in routes.tsx, so the menu never offers a page the route refuses. Pages opened from inside another page (sending cards, an outside sender's answers, the door's print, one person, a new event) stay off it, and so do the places in Settings (`settingsPlaces` in lib/menu.ts): the frame around them lists them.
- `useOpenGroups`: private mode may refuse storage: the choice then lasts one load.

### apps/web/src/ui.tsx
- `onDialogKey`: the dialog the key was typed in answers it, so the help chat beside a sheet on a wide screen keeps its own keys; a key outside every dialog goes to the newest. Tab is moved by the dialog itself because browsers differ on what Tab reaches (WebKit skips buttons). Listened in capture so a page's own key handlers never see keys a dialog answers.
- `NEVER_FOCUSED_UNASKED`: a field that opens a phone's keyboard or a destructive button is never focused when a sheet opens.
- `Sheet`: the opener is taken during the first render, before an autoFocus field inside takes the focus; `focusDialog` puts focus on the dialog itself for a sheet whose every choice writes, so a stray Enter or Space picks nothing.
- `SepLine`: each "·" is drawn in the gap before its part and clipped when that part starts a line, so a wrapped line never starts or ends with one (the `.meta` lines in styles-design.css do the same).
- `isNotFound`: a 404 means not there for this account (another organisation's, or an event beyond a narrowed member's reach): say so instead of offering a retry.

### apps/web/src/strings*.ts
- Every word a person reads lives in the string files: Arabic first, English in the `*-en.ts` twin with the same keys (TypeScript checks nothing is missing; `en` is typed `typeof ar`, `seatingEn` `typeof seatingAr`). No em or en dashes in any string.
- `t` (strings.ts): only the person's language is loaded: `strings.ts` waits for `strings-ar.ts` or `strings-en.ts` at the top level, and `early.js` has started that file with the page (`data-preload`, written by `build/pageShell.ts`), so it arrives beside the app's script instead of after it. Keep each language's tables in files of their own: a file holding both would be loaded by both. What both languages need (`strings-seating-common.ts`: card words, which follow the card's language, and the table-word helpers) stays small.
- Words units: `strings-ar.ts` and `strings-en.ts` are the core, the words the shell, home, the events list and the guest list read, about a sixth of all words. Every other screen's words are a unit (`WordsUnit`: `strings-<unit>.ts` and `strings-<unit>-en.ts`) that `loadWords` adds into `t` beside the screen's code; App.tsx names each screen's units as the third argument of `screen`. `test/wordsUnits.test.ts` reads the import graph and fails when a screen reads a unit it does not name, when the first load reads a unit's word or imports a unit's file, or when a key sits in two places. A new word goes in the core when the first load reads it, else in the unit of the screens that read it.
- `pwSendError`, `pwFailReason` (strings-ar.ts, strings-en.ts): the core's `sendError` and `failReason` hold the platform number's reasons, so they live in the core; a core file importing a unit's file would pull the whole unit into the first load.
- `ltrIsolate` (strings-ar.ts): U+2066/U+2069 around a percent or a dollar amount so "42.2%" and "$3.20" keep their order inside an Arabic sentence. `iso` (packages/domain `firstStrongIsolate`, in strings-smart.ts and strings-smart-en.ts): U+2068/U+2069 around a name of the other direction so it does not reorder the line.
- Counts are said in words, none included: «لا ضيوف», never «0 ضيف»; a button with nothing in range names no count.
- strings-seating.ts Arabic count helpers: `plural` takes `other` as the form after round hundreds («300 مقعد»), the same as `many` for most nouns. `guestsOblAr` is the oblique case after a verbal noun or «من» («لتسكين ضيفين»); `placedGuestsAr` makes the adjective agree («ضيفان مسكنان»); `themAr` is the object pronoun («يزيله»، «يزيلهما»، «يزيلهم»); `ofSeatsAr` is seats after «من» (two is «مقعدين»; 102 follows round hundreds, «102 مقعد»); `accSeatsAr` is seats as a verb's object («مقعدا واحدا»).
- `tw` (strings-seating.ts, strings-seating-en.ts): a tables hall's word in the forms its screens need; a word with no known plural (`known: false`) reads in neutral forms («حلقة × 30»). Arabic ignores the English word; English uses it, else the twin of a known Arabic word, else the word itself.
- The guest's answer page strings (strings-answer.ts) carry the organisation's look only; "Protocol" appears nowhere on it.
- strings-ar.ts `failReason`: Meta's per-guest marketing limit (131049) reads by its one retry (failHeld*); also the guest's opt-out from this sender's marketing and Meta's test group. "caller" is the status source for anything the team entered.

### apps/web/src/styles*.css
- styles.css: every brand colour comes from the organisation's branding variables; nothing about one organisation is hard-coded. Other style files take colours from those variables too; a guest category's colour comes in as `--c` (styles-seating.css). styles-design.css loads after the other style files (main.tsx import order); styles-seating.css loads with its screens only.
- `.topbar .helpbtn` (styles-design.css, at most 699 px): on a phone's event page the report shortcut shares the row, so the Help button shows its mark alone (its name stays its label) and a normal organisation name ("Sample House") fits two lines at 360 px.
- `select` (styles-design.css): dropdowns are drawn the app's way because iOS draws its own grey box otherwise; the arrow sits at the line's end in both directions. `select.input` outranks styles.css's background shorthand; `select.input[style]` keeps the arrow's room in the import's column pickers that set their own padding.
- `.libitem .ord button` (styles-setup.css): the reorder arrows reach the 24 px minimum on a desk. `@media (pointer: coarse), (max-width: 760px)` in styles-design.css: 44 px targets for the controls a finger taps. `.xchip button`: a 44 px target around the small mark. `.auth .auth-foot a`: the target grows, the look stays.
- `.seg button b` and friends (styles-design.css): a name in the other script keeps its place in the line («العائلة 13», not "13العائلة").
- styles-shell.css `.dock` `transition: visibility 0s 0.3s`: the dock comes back 0.3 s after it may, for the reason under Dock.tsx: pressing a button takes the focus from the field first, and a dock drawn at once would take the tap.
- styles-shell.css: `--st-*` status colours tell tentative and not called apart from no answer, checked for colour-blind separation; the legend names each.

### apps/web/index.html, early.js
- The early reads tag in `index.html`: the build puts `apps/web/early.js` inside the page in its place (`build/pageShell.ts`), so the reads start as the page is read, with no request of their own and no revalidation for a returning browser. As a separate file it cost a round trip on every cold open; as a module it waited for the stylesheet in Chromium (115 ms); WebKit held an async script until the app's module had downloaded.
- The dark look is set before the first paint, so a dark phone never flashes white; never on a guest's answer page. The dark palette is under `@media screen`, so print stays light.
- `data-preload`: the person's language's words files (`protocol:lang`, Arabic when storage is refused) are asked for as module preloads on every page, the guest's answer page too, since the app's script waits for them. The guest list's code files are asked for where the loader starts the list's own read, so the list's code and its rows arrive with the page.
- Starts a cold open's first reads while the app script downloads: "who am I", the events list, and the opened screen's first read (home's counts, an event's details, an event list's guests). Which reads follow the `protocol:early` localStorage note (lib/api.ts `allowEarly`); door staff never get the dashboards' reads. With no note (first visit, signed out, or Safari having emptied a site's storage after a week away) it asks only what every role may read: the events list, and an event's details and guests on that event's list. Home's counts wait for the note, since door staff are refused them and `scripts/ui-shell-home.cjs` counts every refusal. Nothing on a guest's answer page (`/a/`); "who am I" alone on invite, console, two-factor and reset-password pages. Reads only. Each read's failure is caught so one nobody takes fails unheard; the app's own call hears the failure of the one it takes.

### apps/web/site/about.html, privacy.html
- The two static pages are templates: `sitePage` in `build/pageShell.ts` fills the operator, the contact address and the date from `apps/web/site.json`, or from the git-ignored `apps/web/site.deploy.json` when it exists.
- `sourceUrl` in `site.json`: section 13 of the AGPL has a changed copy offer its source to everyone who uses it over a network. The link is on the sign-in page, in the signed-in menu and on `about.html` of every copy; a guest's answer page, which carries the organisation's look alone, shows it only when the address is not `ORIGINAL_SOURCE_URL` (apps/web/build/pageShell.ts), whichever of the two files names it.
- `privacy.html`: each statement matches what the code does. Change the text when the code changes, and `privacyUpdated` with it. Whoever runs a copy checks the text against their own law and providers before publishing it.
- `about.css` and `privacy.css` (apps/web/public): the pages' styles live in files, so the security policy (`style-src 'self'`) needs no inline styles.

### apps/web/vite.config.ts
- `codeSplitting.groups`: the first script's modules go in two chunks, the shared rules (`packages/domain`) and the app. `strings.ts` waits for the words at the top level, and without the groups Rolldown split the app into 24 small chunks to keep the words file from importing a chunk that waits for it (worse compression, 24 requests). The rules chunk holds nothing that imports the words, so the words may import it.

### apps/web/headers.txt
- The template of the built `_headers` (Workers static assets apply it to every file they serve, not to the Worker's own answers). `EARLY_SCRIPT_HASH` becomes the inline early reads' SHA-256, so the policy keeps `script-src 'self'` and allows that one script only. Names under `/assets/` carry their content's hash, so a year's `immutable` is safe; the page, the icons and the manifest keep the platform's `max-age=0, must-revalidate`.

### apps/web/build/pageShell.ts
- `pageShell`: a Vite plugin, last in order, that inlines `early.js` into the page, writes the two static pages, and writes `_headers` from `headers.txt` with that script's hash and one `X-Robots-Tag` rule for each of `noindexHosts` in `site.json`: such a host (staging) serves its pages straight from the assets, so the Worker cannot mark them. It throws when the page or the headers template lost its slot, so a build never ships a policy that blocks the reads.

## Web app: screens (apps/web/src/pages)

### apps/web/src/pages/Answer.tsx
- `AnswerPage`: `?stop=1` from the email footer opens a question before messages stop, because mail scanners open every link in a mail; a link alone must never stop messages.
- `AnswerPage`: the guest's answer page wears only the organisation's look: no product name, title or icon until the organisation's own arrive.
- `mapLink`: the link carries the venue's words only and opens with `noreferrer`, so the map's owner never receives the guest's private address.
- `Answer.tsx` keeps its own styles file and words, so a guest's phone loads neither the app's screens nor their words.

### apps/web/src/pages/Channels.tsx
- `Channels`: the organisation's own WhatsApp number goes through 360dialog; its key is sent once and never shown again. On staging a fake sender stands in, so tests send nothing.

### apps/web/src/lib/guestFilters.ts
- `filterFields`: a choice detail's values carry a leading `=`, so a choice worded "none" or "has" is never read as the filter's own "no value" or "has a value".
- `siftGuests`: a status counts the guests its tap would show, so every filter but the status itself applies to it; the categories count the same way.

### apps/web/src/pages/guests/useGuestList.ts
- `asked`: `?guest=<id>` is taken out of the address once the guest is open, so choosing the same guest in quick find again opens them again. The open guest is not kept in the address: Safari refuses more than 100 `replaceState` calls in 30 seconds, which a held arrow key passes in about 4.
- `drafts`: unsaved notes live beside the list, not in the card, so a note typed when the event closed is still there after the card closes or another guest opens.
- `settled`: the list follows the filters in a deferred render, so a typed letter paints before 3,000 guests are sifted.
- `drawnFor`: a new search or filter draws 30 rows first and the rest of the 150 in a transition, so its results show without waiting for rows nobody sees yet. It follows the filters, not the rows: a teammate's edit never shortens the list under a reader.

### apps/web/src/pages/guests/GuestRow.tsx
- `GuestRow` and `GuestRows`: memoised, and every callback they take is stable. The list reads itself every 1.5 s, and unmemoised each read drew all 150 rows again: 115 ms of main thread work each second at rest with 3,000 guests on a CPU slowed 4 times (`ui-guests-speed.cjs`).

### apps/web/src/pages/guests/GuestCard.tsx
- `DirectoryLink`: the guest list's answer carries no directory id (a random id per row was a third of its gzip size); the open card asks `GET /api/guests/:id/person` for it, only for a role that reads the directory, and the server answers 404 beyond the person's reach as for every guest route.

### apps/web/src/pages/import/sheet.ts
- `hasCells`: the spreadsheet reader reads bytes that are not a spreadsheet as a sheet of one cell or none, so a book with guests needs at least two filled cells.

### apps/web/src/pages/Import.tsx
- `preloadSpreadsheetReader` effect: the reader is a large chunk of its own; it loads once the screen and its guests are shown, not after the file pick. answers/useAnswersImport.ts does the same.

### apps/web/src/pages/import/useImportReport.ts
- `send`: on a 5xx or 408 the write may have landed before the reply was lost, so the page reads that exact job's report before saying it failed.

### apps/web/src/pages/Report.tsx
- `.paper` in styles-overview.css: the report sets its own light colours, so it reads as paper on the dark look too, and the browser prints the same rules.
- `lastGoodRefresh`: the guest cache's `syncedAt`, which only a read that succeeded sets (`mergeInto` in lib/data.ts), so the footer reads "data as of" that time and never the time of printing. After a failed refresh the cache and its time stay, and the line beside Print and the footer say so.
- `sync.query.isFetched`: TanStack Query sets a read that never succeeded back to pending each time it is asked again, so the 1.5 s poll swapped the failure and its retry for a spinner. Dashboard.tsx does the same.
- `GuestTable`: a component of its own (made inside `Report`, every refresh of the guest list would rebuild all its rows) that draws its first `FIRST_DRAWN_ROWS` rows at once and the rest in a background render (`useDeferredValue`), so the report shows before its 2,000 rows are laid out (drawing them all first, the step from import to report took about 600 ms). The rest is drawn within a moment of opening, before anyone can reach the print button.

### apps/web/src/pages/invites/Preview.tsx
- `WhatsApp`, `Mail`: drawn as the guest's own app shows them, so `.phone` in styles-invites.css sets its paper and its ink itself in both themes; only the mail's heading and button take the organisation's colour, as the real mail does.

### apps/web/src/pages/invites/useAutoRules.ts
- `useAutoRules`: `base` is the `updatedAt` the edits were started on, kept through later refreshes, so a save made on rules a teammate has changed since is refused.

### apps/web/src/pages/answers/useAnswersImport.ts
- `undoImport`, `undoLanded`: Undo commits in one transaction, so a lost reply can follow a finished Undo; the history decides. This account's own import is read by its id however many imports came after it; a teammate's is looked up in the history list.

### apps/web/src/pages/cards/CardSend.tsx
- `PDF_PAGE_SCALE`: two thirds, 720 x 1067 px a page, keeps a 300-page PDF near 20 MB (measured).
- `sharePicture`: `navigator.share` rejects when the person closes the share sheet; the empty catch falls back to a download.

### apps/web/src/pages/cards/shrinkPicture.ts
- `KEEP_UNSHRUNK_BELOW_BYTES`, `shrinkPicture`: the server refuses card pictures over 2 MB, and a phone's photo is often larger, so the browser shrinks it to a JPEG first.

### apps/web/src/pages/door/DoorPhone.tsx
- `DoorPhone`: the list shows only the last 4 digits of a phone, as the printed sheet does; the server never sends more (product rule).
- `admit`: the tick shows before the server answers, because the person at the door has already walked past; a refusal puts the row back to what the server holds.

### apps/web/src/pages/door/DoorPrint.tsx
- `measurePage` `collapsedBordersPx`: collapsed table borders at the top and bottom of a new printed page take 2 px that the row measurements do not include.

### apps/web/src/pages/halls/fields.tsx
- `NumberField`: a number input on an Arabic iPhone shows Arabic-Indic digits («١٠»); a text input with `inputMode="numeric"` and `latinDigits` keeps Latin digits like the rest of the app. `NumField` in invites/AutoRules.tsx does the same.

### apps/web/src/pages/seating/bits.tsx
- `liveFailed`: TanStack Query pauses a query while the browser is offline (`fetchStatus === "paused"`) instead of failing it, so a paused read counts as not getting through.

### apps/web/src/pages/settings/Frame.tsx
- `SettingsFrame` keeps the page at one place in the tree on both sides of `BESIDE_MEDIA`, so turning a tablet or narrowing the window does not remount it and drop what is typed.

### apps/web/src/pages/settings/parts.tsx
- `SetList` keeps a row's form open in a map with the row as it was opened: a teammate's change or removal reaches the list while someone types, and the typing stays. `removedWhileOpen` is that row after a teammate removed it.
- `SetList` `close` takes the focus out of the form before the row comes back: with a field still focused, Playwright's WebKit (iPhone 15) lost the page 6 times in 6 on Escape, and never with the focus out first. The cause inside WebKit is not known.
- `KEEP_OPEN`: a save the server refused as stale is not an error to show under the form; the form stays and asks which version to keep.
- `useSaves` `quick`: a second tap while one save runs is dropped, so two moves of a list never race.

### apps/web/src/pages/SetupSteps.tsx
- `readyFor`: archived categories are left out before the kind's categories are proposed, so an organisation that archived one is not given it back.

### apps/web/src/pages/seating/usePlacing.ts
- `writeError`: `fetch` rejects with a `TypeError` when the request never reaches the server; that reads as a dropped connection, not a fault of the app.
- `placeAll`: the category suggestion goes through the ordinary place endpoint, one zone at a time and never with `allowOver`, so the server's own capacity and version checks refuse whatever changed since the plan was drawn. Everyone in it goes as `NOT_SEATED`, the version of a guest off the board, so a guest a teammate seated meanwhile stays there.
- `putBackIn`: an undo is an ordinary place: a table that filled meanwhile asks first. The server takes seat numbers for one guest at a time, so an undone group gets the next free numbers.

### apps/web/src/pages/SignIn.tsx
- `SignIn` (forgot mode): Better Auth's `requestPasswordReset` answers the same for a known and an unknown address; the mail goes only to a known one.
- `SignIn`: when the result has `twoFactorRedirect`, Better Auth's client is already navigating to /two-factor, so the form returns without clearing `busy`.
- `ResetPassword`: Better Auth's reset link lands with `?token=`; a used or expired link comes back with `?error=INVALID_TOKEN`.
- `signInError`: the per-account password throttle (apps/api/src/passwordThrottle.ts) answers 429 with its own code and `retryAfterMinutes`.
- `TwoFactor`: Better Auth's twoFactor plugin takes the authenticator code or a backup code. Five wrong codes end this sign-in; ten in a row lock the account for 15 minutes.
- `EnrolSecondFactor`: a Google-only account has no password and enrols without one; an account with a password is asked for it.

### apps/web/src/pages/Users.tsx
- `PeopleTable`: the explicit table roles stay because on a phone the rows are laid out with `display: grid`, which takes a table's meaning away from a screen reader.

### apps/web/src/pages/Support.tsx
- `SupportChat`: on close, focus returns to the element that opened the chat; when that element is no longer rendered (the menu drawer closed, so it has no client rects), focus goes to the top bar's Help button instead.

## Tests and their helpers

### apps/api/test/standInD1.ts
- top level: a stand-in for the part of D1's binding Drizzle uses (prepare, bind, run, all, raw, first, batch), backed by Node's own SQLite with every migration. Like D1, a batch is one transaction, foreign keys are on, and a statement takes at most 100 bound parameters, 100,000 bytes of SQL and 2,000,000 bytes per value (developers.cloudflare.com/d1/platform/limits).
- `DatabaseSync` import: `node:sqlite` needs Node 22.5 or later. The api's typecheck has no declaration for `node:sqlite` and fails on the literal specifier (TS2591), so it is built from two strings and `RawDb` declares the shape used. Vitest resolves the literal fine; Node types that declare `node:sqlite` in the api tsconfig would remove this work-around.
- `StandInHooks`: they stand for a teammate's request landing around a route's own work; nothing runs between the statements of one batch.
- `applyMigration` and `migratedDb`'s second parameter: a test of a migration's backfill builds the database up to the migration before, writes rows as the earlier build would, then applies the one file (test: senderHandoff.test.ts, migration 0024).
- `raw()`: D1 returns rows as arrays, so a join's columns of the same name each keep their place.

### apps/api/test/overview.perf.test.ts
- top level: GET /api/overview at full size on the Workers runtime's own D1 (workerd through wrangler's `getPlatformProxy`), which reports `rows_read` as Cloudflare bills and limits it. Off by default because it seeds about 300,000 rows; run it with `OVERVIEW_PERF=1 pnpm --filter @protocol/api exec vitest run test/overview.perf.test.ts`. `OVERVIEW_PERF_EVENTS` and `OVERVIEW_PERF_GUESTS` change the size (default 50 events of 2,000 guests).
- `CASES.rowsReadPerGuestCeiling`: each guest is read once (index entry and row) and, unless the role reads no messages, its own messages through the (event, guest) index, three a guest in this seed; 12 is a loose ceiling. The client role reads no messages, hence 3. The event list adds about one row an event.

### apps/api/test/meta.test.ts
- `keeps Meta's error code only...` cases: Meta asks for no retry of 131049 (held back for this guest) within 24 hours; Protocol retries it once a day later (src/invitations/heldRetry.ts).

### apps/api/test/overview.test.ts
- `seed` guests: inserted one statement each, because nine guests in one insert pass D1's 100 bound parameters, which the stand-in enforces like D1.

### apps/api/test/schemaIndexes.test.ts
- top level: when a parent row is deleted, SQLite checks every child table through its foreign key; a child column that leads no index makes that a scan of the whole child table once per deleted row. Measured before migration 0021 added the indexes: the purge of a 3,000-guest event read 93.7 million rows of answer_import_change.

### apps/api/test/senderAnswersSave.test.ts
- top level: D1 runs one statement at a time for the whole database and nothing interleaves with a batch, so a save of 3,000 rows as 9,003 statements held every organisation's requests for seconds. The save writes its rows as JSON values, at most 1,000 to a statement, in one batch, with each row's guard inside the statement.

### apps/api/test/sqlId.test.ts
- top level: random ids land all over the primary key's index, so on a large table every inserted row dirties its own page. Measured on a local D1 with 400,000 history rows: a 3,000-row save held the database 0.52 to 0.63 s with random ids and 0.21 to 0.43 s with time-ordered ones. An id that starts with the statement's time in milliseconds appends instead.

### apps/api/test/stubs/cloudflare-workers.ts
- top level: stands in for `cloudflare:workers` because vitest runs in Node. It carries no bindings, so a unit test that reaches the database fails loudly instead of touching one.

### apps/api/test/logoCheck.test.ts
- `CORRUPT`: from "a PNG with its header and no image data" on, the two browsers tried refuse to decode these files, so the server refuses them too.
- `REAL`: an animated WebP keeps its picture in ANMF chunks (WebP container spec), not in a top-level VP8 chunk.

### apps/web/test/earlyReads.test.ts
- `starts what it started before there was a note...`: a browser holds no loader note on a first visit, when signed out, or after Safari emptied the site's script-writable storage following about a week without a visit while the session cookie lasted. The loader must then start no more than it did before the note existed.
- `asks door staff for the events list only...`: the server refuses door staff the dashboards' reads (403) and a visitor everything (401); scripts/ui-shell-home.cjs counts every access 403 a tab meets, so the loader must ask for neither.
- `passes over an early answer that is no success...`: a busy server answers 503 with a body of its own; read as "who am I" it would send a signed-in person to the sign-in screen.

### apps/web/test/guestImport.test.ts
- `keeps a Western name whose accented letters look Arabic under Windows-1256`: bytes of a Latin-1 file such as "ÇÃ" decode as two Arabic letters under Windows-1256, so a reader that guesses the code page from letter counts took a whole Western file for Arabic ("CANاأO"). One lone pair of accented capitals anywhere must not tip the guess.

### apps/web/test/screen.test.tsx
- top level: React commits a Suspense retry no sooner than 300 ms after its fallback showed, so a screen's code arriving through React.lazy and Suspense held an event's dashboard back on a cold open. `screen()` draws its own wait and takes its code as an ordinary update; these tests hold it to never suspending.
- `a screen whose code is still arriving when the page is left`: leaving a page stops the loads under way, and WebKit reports a screen's stylesheet as failed a few ms after `beforeunload`, 100 ms or more before the page goes ("Unable to preload CSS", one uncaught error per page left early, seen on the door staff phone in scripts/ui-shell-home.cjs).

### packages/domain/test/platformWhatsApp.test.ts
- `never starts or ends a body with a variable...`: Meta's template rules: a body may not start or end with a variable, two variables may not touch, the body holds at most 1,024 characters, the footer 60, a button's text 25; quick reply buttons and the link button form two groups that may not be mixed, quick replies first.

### packages/domain/test/logo.test.ts
- `WEBP_ANIMATED`, `WEBP_ANIMATED_LOSSY`: two-frame animated WebPs written by an image library. An animated WebP keeps its picture in ANMF chunks, and per the WebP container spec those frames sit at the top level of the file, never inside another frame; the check refuses nested frames rather than following them until the stack runs out.

### packages/domain/test/senderMatchScale.test.ts
- top level: a matcher that normalises every guest's number again for every sheet row does 9 million normalisations, about 600 ms, for a 3,000-row sheet. The matcher indexes the guests once per plan instead; the slow one is kept in the test as the reference for identical results.

## Root configuration and one check script

### scripts/ui-shell-home.cjs
- The raced step ("once a read started after it answers, the authenticator setup opens") can stay on the full-page wait when the machine is very busy. When it fails, the step's detail line says which wait shows, which enrol files arrived and when, and the page's last requests, which tells a request lost while the script releases its held reads from a module fetch the app waits on forever.

### eslint.config.mjs
- top level: tighten a rule freely; loosen one only in its own commit, with the reason in the commit message.
- `globalIgnores`: `evidence/` holds your own run logs and recordings and is git-ignored; `.wrangler/` is what a running `wrangler dev` writes (the Worker bundled into one file).
- `projectService.allowDefaultProject`: root config files sit outside every tsconfig.json; a source file ESLint cannot place belongs in its package's `include`.
- `no-floating-promises`, `no-misused-promises`: a promise nobody awaits fails silently; an async function where a plain one is expected breaks its caller. JSX attributes are exempt (`checksVoidReturn.attributes: false`): React ignores a handler's return value.
- `no-empty` with `allowEmptyCatch`: with comments banned, an empty `catch` is how the code says a failure is deliberately ignored; every other empty block still fails.
- `no-restricted-syntax` for `apps/web/src`: words are read inside a function, never while a module runs: a screen's module can run before `loadWords` has added its unit, and a word read then is `undefined` for good.
- `max-lines` (600, blank lines and comments skipped): a file past this size is two files; split it by what changes together.
- `**/*.{js,mjs,cjs}` globals: the proof and seed scripts run in Node and hand functions to a Playwright page, so both sets of globals apply.

### vitest.config.ts
- `GENERATED_SUITES`: the API's invariant and model suites, the slowest third of the tests, are the project `api-generated`, which check.toml runs as the slow step `generated-tests` (the full check and CI; `--fast` skips it). Every other test is in the step `tests`, which `--fast` runs too.
- `isolate: false` and the vm pools (vmThreads, vmForks) were tried for speed and are not used: each made web and API tests that share module state between files fail.

### knip.json
- `ignoreDependencies: prettier`: Prettier runs from check.toml, which knip does not read.
- root workspace `ignoreDependencies: xlsx`: `scripts/seed-demo.mjs` loads the web app's `xlsx` package from `apps/web`.

### check-comments.mjs
- The comment check behind `python check.py` (step `comments`). Its scope is the list of paths in that step's `run` line in check.toml; add a folder there to bring it under the rule. `--strip` removes every comment it would report, for a file whose notes are already moved here.

### check-notes.mjs
- The notes check behind `python check.py` (step `notes`): every backticked code name in this file must appear in the code, so a note goes or follows when its code goes or is renamed. It looks for the name as a word anywhere in the listed paths, so it catches a deleted or renamed name, not a note filed under the wrong heading.
