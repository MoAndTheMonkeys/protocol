# Working on Protocol

Protocol is a web app for a team that receives guests: it brings in the list, invites, follows the answers, seats people, runs the door and reports. Someone who writes no code uses it on a phone, in Arabic or English.

## Promises that no change may break

- **One organisation never sees another's data.** Every row carries its organisation and every query asks for it.
- **The server decides who may do what,** in `packages/domain`; a screen only hides what the server refuses.
- **Nothing is lost when two people work at once.** Every write carries the version it was based on, and a conflict shows both values.
- **No message goes out twice,** to a guest who said stop, or for a closed event.
- **The AI proposes, a person confirms.** It is optional, off until an admin turns it on, and every job works without it. Reading a messy sheet sends Anthropic the names, positions and other text of its rows; only emails and numbers of nine digits or more are hidden first.
- **White label.** No organisation's name, logo or colours are in the code.
- **The executive report stays clean:** no activity log, no team names, no AI text.

[docs/INVARIANTS.md](docs/INVARIANTS.md) says where each rule is held and how it is attacked.

## Where things are

- `apps/api`: the Cloudflare Worker (Hono, Better Auth, Drizzle). `apps/web`: the screens (React, Vite).
- `packages/domain`: the rules both share, with no browser or server code. `packages/db`: the schema and its migrations. A migration that has run is never edited.
- `scripts/` and `.claude/skills/verify-protocol/`: the proofs, run by `vp.mjs` against a local copy.
- `docs/OPERATE.md`: putting a copy online and keeping it running. `docs/DESIGN.md`: the look.

## Working rules

- `python check.py --fast` while you work, `python check.py` before a pull request. Red is fixed in the code.
- Arabic first: right to left, on a phone, before the desk and English. Both languages change together.
- For a screen, run its proof with the `verify-protocol` skill and add to it.
- No comments in the code. A name, a type or a test title says it; an outside constraint goes in `docs/NOTES.md` under the file it explains.
- Invented guests only, everywhere. No real list, name, number or picture of one enters the repository, an issue or a log. `scripts/check-public.mjs` looks for the usual leaks.
- Real settings stay in the git-ignored `apps/api/wrangler.deploy.jsonc` and `apps/web/site.deploy.json`.
- A pull request is one change. Its first two sentences say what was wrong and what happens now.
