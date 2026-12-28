# Contributing

Bug reports and small fixes are welcome. For a new feature, open an issue first, so nobody builds something that does not fit.

**Never attach a real guest list,** a real name or phone number, or a picture of one: not in an issue, a pull request or a test. Use the demo's invented guests.

## Set up

You need Node 24, [pnpm](https://pnpm.io) 12 and Python 3.11 or later. Nothing here needs a Cloudflare account.

```
pnpm install
pnpm demo        # the whole app on your computer, with invented guests and a sign-in for each role
```

To see a change to a screen at once, leave the demo running. In a second terminal, set `PROTOCOL_API` to the address the demo printed, run `pnpm dev:web` and open http://localhost:5173. Sign in there with the demo's accounts.

## Check a change

```
python check.py --fast   # while you work
python check.py          # before a pull request: the same command GitHub runs
```

The screens have their own proofs: they start the app with invented data and use it in real browsers, on Linux or macOS. `node .claude/skills/verify-protocol/vp.mjs list` names them, and [the guide](.claude/skills/verify-protocol/SKILL.md) says how to run one and how to write one.

Before you change how the app behaves, read [the rules it must keep](docs/INVARIANTS.md), and for a screen [how it should look](docs/DESIGN.md). The code carries no comments: a name or a test says it, and what they cannot say goes in [the notes](docs/NOTES.md).

By opening a pull request you agree that your change is published under the same licence as the app, the [GNU AGPL, version 3](LICENSE).
