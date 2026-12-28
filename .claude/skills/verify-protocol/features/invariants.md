# Invariants under generated request sequences

No screen of its own: the rules every screen relies on, attacked through the API by generated sequences of requests from several people at once. Two organisations; in the first an admin, an event manager narrowed to one event, a coordinator, door staff and a client; the second organisation's admin; and a guest holding an answer link. After every request the check reads the local database and compares it with a small model of what should be there. The invariants themselves are written in `docs/INVARIANTS.md`.

## Sub-features

- `inv-tenancy` another organisation's ids answer 404 and change nothing; a member outside an event, or narrowed away from it mid-session, gets 404 on their very next request.
- `inv-history` every landed change moves the version by one and writes its history lines; a refused or stale one writes neither; versions never go down.
- `inv-seats` no seat number held twice in a zone and session, two places sent at once included; a zone holds no more than its seats unless a person confirmed going over or a placed party grew.
- `inv-allotment` the guest's answer link never confirms more seats than the team's allotment, an answer sent twice at once included.
- `inv-closed` a closed event takes no write, also when the close lands between other people's writes sent at the same moment.
- `inv-import-undo` an undo removes exactly the untouched rows of its import and changes no other row; an undo sent twice lands once.

## How to get to it (user POV)

Not a screen. The same requests the guest list, the seating board, the import page, the team screen and the answer page send.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines. An API check: it runs on Windows too.

- **Run.** `vp run invariants-api`. `scripts/invariants-check.mjs`, fast-check's model-based testing (`fc.commands`, `fc.asyncModelRun`): 30 generated runs of up to 24 commands each, each run on new events. About 25 to 45 s of script, and 40 to 60 s with the Worker's start on a mid-range Windows machine.
- **More.** Against a Worker from `vp serve invariants-api`: `node scripts/invariants-check.mjs <base> --runs 120 --commands 32 --minutes 9`.
- **Replay.** A failure prints its seed, its path and the shrunk commands; `node scripts/invariants-check.mjs <base> --seed <seed> --path <path>` runs it again.
- **Proof.** `run.log`: one `PASS` line per invariant with the number of times it was checked, or a `FAIL` line with the commands and the rows that broke it.

## Gotchas

- Races are not deterministic: a shrunk counterexample of a race keeps the commands that showed it but may need a few replays to show it again.
- `wrangler dev` reloads when a source file changes. A request cut by that reload ends the check with a `PROBLEM` line and nothing proven: do not edit `apps/api` while it runs.
- The answer page allows 10 answers per link a minute, so a run sends at most 6; card links allow 20 a minute per person, so runs alternate the admin and the manager and wait when refused.
- It does not join `python check.py`: the Worker's start alone takes 10 to 20 s, and the whole check about a minute.
