# Narrowing a member to events

An admin can narrow an event manager, a coordinator or door staff to chosen events. A narrowed member sees only those events, their guests and their people, and a page that is open when the access changes clears at once.

## Sub-features

- `access-routes` every route family that reaches an event answers 404 outside the member's events.
- `access-team-screen` the team screen's events column and its sheet, and the invite form's choice.
- `access-narrowed-view` what a narrowed member sees: only their events, the note that says so, the empty state with no event yet.
- `access-live-change` a reach that shrinks while pages are open: the people directory, a person's page, Settings' counts and the halls editor leave within the poll interval.

## How to get to it (user POV)

- `/users`, a member's «الفعاليات» button, then «كل الفعاليات» or «فعاليات محددة».
- «دعوة مستخدم» on the same page opens the invitation form in a sheet, with the same choice.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **API.** `vp run event-access-api`. `scripts/event-access-check.mjs`: every role narrowed and not, every route family, the owner rule, deleted and purged events, two organisations.
- **Screens.** `vp run event-access-ui`. `scripts/ui-event-access.cjs`, WebKit iPhone 15 and a 1280 px laptop window, Arabic and English.
- **After a change of access.** `vp run access-followup-ui`. `scripts/ui-access-followup.cjs`, Chromium 1440x900 and WebKit iPhone 15, Arabic and English; it also counts the halls page's requests in one idle minute.
- **Proof.** `run.log` and `shots/`.

## Gotchas

- `access-followup-ui` holds "who am I" back for 12 s on purpose; it takes several minutes.
- On a laptop the team page has two tables with an events column (members, pending invitations). Scope a locator to the table you mean.
- `event-access-ui` runs Arabic then English on the same member. The Arabic pass sets the member back to every event at its end, so the English pass starts from the default. Before that second save it waits for the first save's toast to go, so the toast it then waits for is the second save's.
- `access-followup-ui`: the halls editor reads every 4 s, as the board does; it must leave within that read plus one second.
- `access-followup-ui` reads "who am I" answers and the last time the old answer was on screen on the page's own clock (`performance.now()`). A paint more than one render (400 ms) after the smaller reach arrived counts as the old answer on screen.
