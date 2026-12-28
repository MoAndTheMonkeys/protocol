# Scripts you run by hand

The driver runs none of these by themselves. Two make paid calls to a real model; the third writes the demo's files. All use invented data and only a local Worker, never a deployed app.

| Script | What it does | Why not in the driver |
|---|---|---|
| `scripts/smart-import-real.mjs` | One real model call through a local Worker | Paid, about 3 US cents |
| `scripts/smart-import-proof.mjs run` | The model's quality on invented messy sheets | Paid, stops soon after 4 US dollars |
| `scripts/seed-demo.mjs` | The demo organisation as SQL, and its messy sheet and logo | A tool, not a proof |

The driver does use `smart-import-proof.mjs build` and `seed-demo.mjs sheet`, to make the sheets some screen checks read.

## smart-import-real.mjs

An invented sheet with group rows goes through the map and tidy routes of a local Worker, with a real model behind them. It prints the answer, the time and the cost.

Build the web app once (`pnpm build`), then start a Worker of its own from `apps/api`, with your own Anthropic key in `ANTHROPIC_API_KEY`. In a POSIX shell, with `$DIR` an empty folder:

```
npx wrangler d1 migrations apply DB --local --persist-to "$DIR"
BETTER_AUTH_URL=http://127.0.0.1:8861 BETTER_AUTH_SECRET=local-only-local-only-local-only \
  CLOUDFLARE_INCLUDE_PROCESS_ENV=true \
  npx wrangler dev --local --ip 127.0.0.1 --port 8861 --local-upstream 127.0.0.1:8861 --persist-to "$DIR"
```

Then, from the repo root in a second terminal:

```
node scripts/smart-import-real.mjs http://127.0.0.1:8861
```

- The address is required and must be loopback. It exits 2 when the Worker has no key.
- Do not set `SMART_IMPORT_FAKE`: it puts the fake model in place of the real one.
- It makes an invented admin, organisation and event. Delete `$DIR` after.
- Phones are read by code from the row's own cells, never by the model.

## smart-import-proof.mjs

How well a model reads messy sheets. The sheets and how they are graded: [import.md](import.md).

```
node scripts/smart-import-proof.mjs build <out dir> [<demo messy sheet .xlsx>]
ANTHROPIC_API_KEY=<your key> node scripts/smart-import-proof.mjs run <out dir> <model>[:<effort>][,<model>:<effort>...] [effort]
node scripts/smart-import-proof.mjs report <out dir>
```

- `build` writes `grouped-sheet.xlsx`, `english.xlsx`, `custom-details.xlsx`, `held-out.xlsx`, and `truth.json`, the right answer for every row. The demo's messy sheet joins them when you pass the file `seed-demo.mjs sheet` writes; without it `build` says it skipped that one.
- `run` is paid and stops before the next sheet once it has spent 4 US dollars, counted for each `model:effort` pair. It runs the product's own pipeline (`packages/domain/src/smartMap.ts` and `smartTidy.ts`); several pairs run side by side; effort defaults to the last argument, else `low`. It writes `results-<model>-<effort>-<time>.json`. The key goes to `https://api.anthropic.com` itself, never to a proxy set in the shell. When a model declines a call by policy, the API answers with a fallback model, except for Haiku 5.5, which has none: there a refusal falls back to the product's own rules.
- `report` grades every `results-*.json` against `truth.json`, writes `report.json` and prints one line per run, with the product's rules alone as the first line.

## seed-demo.mjs

The command line over `scripts/lib/demo.mjs`.

```
node scripts/seed-demo.mjs sql <out dir> [--invitations]
node scripts/seed-demo.mjs sheet <out dir>
```

- `sql` writes `seed.sql`, which empties the demo organisation and seeds it again. `--invitations` also empties the invitation tables and seeds the rows the invitation checks read. It gives a member row to each demo account that has signed up already, and makes no account itself. To try the app with the demo's data, use `vp demo` instead: it does all of it.
- `sheet` writes `messy-guest-list-demo.xlsx` and `demo-client-logo.svg` (an invented brand), to try the import and the look with.
- What the data holds: [demo.md](demo.md).
