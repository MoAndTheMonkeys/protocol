---
name: verify-protocol
description: Try Protocol on your own machine, and prove it works by running its browser and API proof scripts against a local Worker with invented data, through one driver (vp.mjs). Use before calling any change to a Protocol screen or API done, to find which script proves a feature, to check that the app is healthy, or to add a new proof.
---

# Verify Protocol

Protocol is one Cloudflare Worker that serves the API and the built web app. The proofs live in `scripts/`: `ui-*.cjs` drive the screens with Playwright, `*-check.mjs` call the API, `*-seed.mjs` make the invented data a screen check starts from, and `lib/` holds what they share. `vp.mjs`, beside this file, runs them. Run every command from the repo root:

```
node .claude/skills/verify-protocol/vp.mjs <command>
```

It is written `vp` below. `vp help` lists the commands.

You need Node 24 or later and the packages (`pnpm install --frozen-lockfile`). You need no Cloudflare account: everything runs on `127.0.0.1`.

## Try the app

```
pnpm demo
```

This is `vp demo`. It works on Windows, macOS and Linux, with no browser installed by Playwright. It builds the web app, starts a local Worker with an invented wedding dated today, and prints the address and the six demo accounts with their passwords and what each role sees. The admin also needs a 6-digit code: it prints the authenticator key and the code of that moment, and Enter prints the current one. Ctrl-C stops the app and deletes its data. The logs stay in `evidence/verify/`, which Git ignores.

The WhatsApp and mail senders are fakes, so nothing leaves the machine. More about the demo's data: [features/demo.md](features/demo.md).

## What this covers and what it does not

- Covered: every check in `checks.mjs`, each on its own local Worker and its own local database. [features/README.md](features/README.md) lists every screen and feature, the checks that prove it, the roles, browsers and languages, and what no check covers.
- Not covered by the driver: a real mailbox, a real WhatsApp number, a paid model call and a deployed app. The two scripts that make paid model calls, and the demo's files, are in [features/by-hand.md](features/by-hand.md).
- The driver and the scripts never reach a deployed app. The scripts refuse any address but `localhost` and `127.0.0.1`.

## Run the checks

`vp run <names...>` does the whole journey for each check. A name is a check (`people-ui`), a feature (`people`: every check of that feature), or a set: `core` (what a pull request runs), `main` (what a push to `main` runs) or `all`. `vp list` shows every check with its set.

1. It builds the web app once (`vite build` in `apps/web`; `--no-build` keeps the build that is there).
2. It makes a local D1 with every migration, once per Wrangler environment, in the run's temp folder. It starts them all at the start of the run, one after another, so a check of the second environment does not wait for its database mid-run.
3. For each check it copies that database, starts `wrangler dev --local` on a free port with the check's settings and its own Wrangler registry folder (so no Worker hears another check's Worker start or stop), and waits until the app answers `/api/config` and serves its page.
4. It runs the check's seed, then its script, and counts the lines that start with `PASS` and `FAIL`.
5. It stops the Worker and deletes the check's database.

A check passes when its script exits 0 and prints no `FAIL` line. A `PROBLEM` line or a line that says the walk stopped counts as a failure too: the script proved only the lines before it. `vp run` exits 0 when every check passed, 1 when one failed, 2 when it could not start. `--jobs <n>` runs n checks at once, each on its own Worker. `--shard <k>/<n>` runs every n-th of the named checks starting at the k-th, so `1/2` and `2/2` together run them all. Each check's line ends with its seconds per phase: `worker` (the database copied and the Worker ready), `seed`, and `script` (every run of the script); `summary.json` keeps them as `phases`.

The whole set is about 95 minutes of checks: about 30 minutes on a mid-range Linux machine with `--jobs 4`. A run's `summary.txt` has each check's time.

API checks (`kind` `api` in `vp list`) run on Windows, macOS and Linux. Browser checks run on Linux and macOS only: the proofs are written for Playwright there, and the driver refuses them on Windows.

## Doctor

`vp doctor` is read only. Every line must say `ok` before a run of browser checks:

- Node 24 or later (the scripts import the TypeScript in `packages/domain` directly).
- Packages installed (`pnpm install --frozen-lockfile`).
- No `.dev.vars` or `.env` file in `apps/api`: Wrangler would load it into every local Worker and change what a check sees.
- For browser checks: Linux or macOS, Playwright's Chromium and WebKit (`node node_modules/playwright/cli.js install chromium webkit`), and `pdfinfo`, `pdftoppm`, `pdftotext` (poppler), `unzip` and `npx` on `PATH`.

`vp run` runs the same checks first and stops with exit 2 when one fails. It skips the browser lines when no browser check is named. So do `vp serve` and `vp demo`.

## On another machine

From Windows, or to keep your own machine free, run the checks on another Linux machine you reach by SSH with a key:

```
VP_REMOTE=me@build-box vp remote run <names...> [--jobs 4]
```

| Setting | What it is | Default |
|---|---|---|
| `VP_REMOTE` | the machine, as `ssh` knows it | none: it is required |
| `VP_REMOTE_REPO` | a clone of this repo there, from the home folder | `protocol` |
| `VP_REMOTE_WORKTREES` | the folder for the runs' worktrees, from the home folder | `.cache/protocol-verify` |

The other machine needs Node 24, `corepack`, Git and the tools `vp doctor` lists. This checkout must have no uncommitted change, because the other machine runs a commit. The commit need not be on GitHub.

1. It sends the current commit to the clone by Git over SSH (`git push <VP_REMOTE>:<VP_REMOTE_REPO> <commit>:refs/verify/<branch>`).
2. There it makes or updates the worktree `verify-<branch>` at that commit, installs the packages and the browsers, and starts `vp run` as a session of its own. It prints the run id first.
3. It shows the run's output to its end, then copies the evidence back to `evidence/verify/<run id>/` here (`--evidence <dir>` for another folder).

The run does not depend on the SSH session. When the session drops, the run goes on to its end:

- `vp remote wait <run id>` follows it again and brings the evidence back.
- `vp remote stop <run id>` stops it with its Workers.

`vp remote clean` removes that worktree. Run it when the branch is done.

## Write a check

To write or debug a script, keep one check's Worker up:

```
vp serve <check>
```

It starts the Worker with that check's settings, runs its seed, prints the address and the command line of the script, and waits. Ctrl-C stops the Worker and deletes its data. The seed's JSON (sessions of a throwaway local database) is in the file it names.

What the scripts share, and what a new one follows. The shared code is in `scripts/lib/`; a script copies none of it:

- `local.cjs`: `localBase(argv)` (the Worker's address, refused unless loopback), `Client` (a cookie jar with its own `cf-connecting-ip`; `call` returns the status and body, `ok` throws unless 2xx, `upload` sends bytes, `jar()` gives the cookies a browser takes), `localSql(base)` (the local D1 through Wrangler's explorer, `/cdn-cgi/local/explorer/api/d1/database`), `signUp`, `makeOrganisation`, `enrolAuthenticator`, `runId`, `newPassword`.
- `report.cjs`: `const { check, note, end } = proofs()`. `check(ok, what, detail)` prints `PASS  <what>` or `FAIL  <what>  (<detail>)`; `end()` prints the notes and the count and exits non-zero when one failed or none passed.
- `browser.cjs`: Playwright (`PLAYWRIGHT` names another copy), the profiles `DESK` (Chromium at 1440x900) and `PHONE` (WebKit as an iPhone 15), `openContext` (locale and the Riyadh time zone, the seed's cookies, `pinLanguage` to keep the app's language across reloads), `watchErrors`, `shooter`, `outDir`, `readSeed`.
- `totp.cjs`: authenticator codes (RFC 6238) from a key or an `otpauth://` address, and the second sign-in step in the API and in the browser.
- `guests.cjs` and `importScreen.cjs`: the ways through the guest list and the import page.
- `demo.mjs`: the demo organisation's data and its messy sheet.

The rules a new script follows:

- A proof line says what it proves, in words a user of the app would understand. It passes only when that is true.
- A seed takes the Worker's address as its first argument, makes its accounts, events and guests through the app's own API, and prints one JSON object on stdout with `base`, the sessions' cookies and the ids. Only the organisation, its memberships and the rows no local sender can make (invitation results, sends, answer links) are written straight to the local database.
- "Today" in a seed or a check is Riyadh's date (UTC+3, no daylight saving).
- An organisation admin must pass the authenticator step. A script enrols its admins through the API (`enrolAuthenticator`, which leaves that session signed in) and passes the code in the browser with `finishSignInInBrowser`. A code in the last seconds of its 30 s period can expire on the way, so both wait for a fresh one.
- Each `Client` has its own `cf-connecting-ip`, so the per-address limits of one client never reach another. `{ ip: null }` sends none, so those clients share one limit.
- A check that needs a migration first checks that the Worker has it (`d1_migrations`) and throws when not: another Worker may hold the port.
- A screen check reads the seed's JSON on stdin and takes the screenshot folder as its first argument. It opens `/icon.svg` first, a light page of the app's own origin, so the `fetch` calls it makes from the page carry the session's cookies. A context's default timeout (15 to 30 s) makes an action that cannot happen fail its step instead of hanging.
- A script fails on any page error, except the one WebKit reports for a read cut by leaving the page ("due to access control checks"): it says nothing about the screen, a slow machine cuts more of them, and `watchErrors` counts them and prints the count at the end.
- WebKit on Linux logs a style-policy error for any `<select>` and for Playwright's own screenshot stylesheet ("Refused to apply a stylesheet", `style-src`). Console filters pass it, and pass the `status of 4xx` lines the checks provoke.
- A script never prints a phone number, an authenticator key or code, or an invitation link. A check that may show a number in a detail masks any run of 7 or more digits to its last 4.
- A script acts like a person: after `page.goto` it waits for the page it needs before it taps or chooses a file. The app is fast enough that a tap or a file in the first moments can land before the page has its reads (see the gotchas in [features/import.md](features/import.md)).
- Stable handles: roles and accessible names in Arabic (`getByRole("button", { name: "..." })`), route paths (`/events`, `/people`, `/settings`, `/door`), and the words in `apps/web/src/strings.ts` and `strings-en.ts`.
- The cron runs by hand: `GET <base>/cdn-cgi/local/scheduled?cron=*/5+*+*+*+*`. With `SET_CLOCK`, `&time=<ms>` sets the run's "now" (Wrangler's `/__scheduled` drops the time). The trigger answers before the Worker's `waitUntil` work is done, so a script polls for the result, up to 15 s.
- No comments in a script, the driver or a workflow: names say what the code does. What a name cannot say goes in the feature's file in `features/` or here. `python check.py` fails on a comment there (its `comments` step, `check-comments.mjs`).

To add a check: write the script and its seed in `scripts/`, add one entry to `checks.mjs`, and add it to its feature's file in `features/`. An entry's fields:

| Field | What it is |
|---|---|
| `id` | the name to run it by |
| `feature` | its file in `features/`; a feature's name runs every check of it |
| `kind` | `browser` (Playwright, Linux and macOS) or `api` (Node only) |
| `script` | the file in `scripts/` |
| `seed` | `{ script, args }` run first, its stdout (JSON) kept in memory and never written to `seed.log`, because it holds sessions; or `"demo"` for the demo organisation (`scripts/demo-local-seed.mjs`) |
| `seedEnv` | the seed's environment |
| `stdin` | what the script reads: `"seed"` (the seed's JSON) or a function of it |
| `runs` | one command line per run on the same Worker; `reseed` seeds again before that run |
| `worker` | `env`: the Wrangler environment; `vars`: the Worker's settings besides `BETTER_AUTH_URL` and `BETTER_AUTH_SECRET`; `false`: no Worker |
| `env` | the script's environment; a function gets the seed's JSON |
| `coreEnv` | added to `env` when the run is `vp run core` alone: the two longest core checks run two of their four profiles there, the phone in Arabic (the first language, on the device the door and the list are used on) and the desk in English |
| `prepare` | command lines run before the seed (files the script needs) |
| `set` | `core`: the pull request subset; `main`: also on a push to `main`; neither: `all` only |
| `minutes` | the time limit, 15 by default |

In arguments and values, `{base}` is the Worker's address, `{out}` the screenshot folder, `{scratch}` the check's temp folder, and `{verifyToken}` and `{appSecret}` two random strings made for the check.

The Worker settings in `checks.mjs`, each honoured by the Worker on a loopback address only: `SHARED_NUMBER`, the fake shared WhatsApp provider; `SET_CLOCK`, the cron's clock set by hand (`apps/api/src/invitations/auto.ts`); `FAKE_AI`, the fake model's answers. `ASSISTANT_SET_UP` is not a key: with it the assistant counts as set up so its pages draw, and a request that reaches the model fails upstream.

## Evidence

- A run writes to `evidence/verify/<run id>/` in the checkout, which Git ignores: `summary.txt` and `summary.json`, and per check `run.log` (the script's output), `seed.log`, `worker.log` and `shots/` (the script's screenshots).
- Evidence never goes into a commit.
- A proof drives the real user path in a real browser and checks the result on screen and, where it matters, the stored value through the API. The senders, the model and the shared WhatsApp provider are the Worker's own fakes.
- A check that stops early reports the proofs it reached. Read `run.log` to its end before you call a feature proven.
- A check that fails on a fetch timeout: look in `worker.log` for "Build failed" or "Could not resolve" before you blame the script. Workers started from one checkout share `apps/api/.wrangler/tmp`, so do not start two `vp` commands in one checkout at once, and do not edit `apps/api` while one runs: Wrangler reloads the Worker.

## Cleanup

`vp` stops every Worker it started and deletes the run's temp folder (`vp-*` in the system's temp folder) when it ends, also after a failure, Ctrl-C or a hang-up. Started by hand in a plain SSH session that drops, it stops at its next line of output, when a check ends. Evidence stays. On Windows a Worker is stopped hard, so Wrangler cannot remove its build folders in `apps/api/.wrangler/tmp`; the driver removes the ones made during the run. `--keep` leaves the temp folder, with the local databases, for a look; delete it yourself.

If a run was killed hard (`kill -9`), look for what it left. On Linux and macOS `pgrep -af 'vp-'` shows its Workers, and `ls "${TMPDIR:-/tmp}" | grep '^vp-'` its folders. Stop only those.

## CI

`.github/workflows/browser.yml` runs the driver with Chromium and WebKit in two jobs at once, `verify 1/2` and `verify 2/2` (`--shard`):

- a pull request runs `core`;
- a push to `main` runs `main`: `core`, every API check and one quick screen check for most features;
- a manual start runs the set chosen, `all` by default;
- a pull request with the label `verify-main` or `verify-all` runs that set in place of `core`. Use it before merging a change that touches many screens. Put the label on before you push: a label added just after a push can lose to the push's own run;
- a change to documents alone (`*.md`, `docs/`) starts nothing;
- a label that names no set starts nothing, and a newer push stops the older run;
- each job uploads its logs only (`verify-logs-1`, `verify-logs-2`), without `shots/`. To see a failing screen, run the check yourself.

The other workflows: `check.yml` runs `python check.py`; `security.yml` runs the secret scan (gitleaks) and Semgrep; `models.yml` runs `node scripts/model-check.mjs` and its `--sensitivity` form when the models or the code they describe change. Every workflow stops an older run of the same branch when a newer commit arrives.

Measured on a two-core Linux runner: `core` in two jobs takes 3 to 4 minutes, `main` in one job about 19 minutes and `all` in one job about 54. One run differs from the next by about a third, more than most changes to the workflow save. To measure a change to the workflow, start the old form beside it in the same minutes and compare the pairs. Installing WebKit's system libraries in the background, building the web app during that install, three checks at once on two cores and Playwright's container image bring no reliable gain. Keep `core` near five minutes and `main` under twenty: a check joins a set only when it proves a flow no other check of that set does.

A slow runner shows timing a fast machine hides. A script that fails only there is usually waiting too little or counting browser noise as a failure (`watchErrors` in `scripts/lib/browser.cjs`): fix the script, do not rerun until green.

## Never

- Never point a script at a deployed app, and never deploy from here.
- Never put a real guest name, phone number or sheet into a seed. Seeds use invented names and plainly made up numbers, such as `0520 990 001`.
- Never commit anything under `evidence/`.
- Never weaken a proof to make it pass. A proof that fails names a product bug or a stale script: find out which.
