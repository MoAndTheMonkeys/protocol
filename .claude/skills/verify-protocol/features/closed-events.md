# Closed and archived events

A closed or archived event is read only on every page. Writes that only stop something stay allowed. When a teammate closes an event while a page is open on it, the page says so at once and keeps what was typed, marked as not saved.

## Sub-features

- `closed-sweep` every page of a closed and of an archived event: no write control, the closed sentence, the reason on disabled actions.
- `closed-stop-writes` cancelling a scheduled send, revoking a guest's answer links and turning every automatic rule off still work.
- `closed-late` a teammate's close under an open page: guest list, add guest, import, assistant, people, cards, invitations, sender answers, halls, seating, door, settings.
- `closed-reopen` the same pages after a reopen: drafts editable again, Undo back.
- `closed-cards-seat` cards with every session and one hall print each guest's seat in that hall.

## How to get to it (user POV)

- An event's menu, «إغلاق الفعالية» (close) or «أرشفة» (archive). The pages are the event's usual routes.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **What still works, and the cards.** `vp run known-fixes-ui`. `scripts/ui-known-fixes.cjs` with `known-fixes-ui-seed.mjs` (two closed and two archived events, each with a scheduled send, automatic rules, a message and a live answer link).
- **The sweep.** `vp run closed-controls-ui`. `scripts/ui-closed-controls.cjs` on the same seed: both statuses on every page.
- **A late close.** `vp run late-close-ui`. `scripts/ui-late-close.cjs`: a manager's own session closes the event under the admin's page.
- All three: Chromium 1440x900 and WebKit iPhone 15, Arabic and English.
- **Proof.** `run.log` and `shots/`.

## Gotchas

- `late-close-ui` types into the assistant page and the import's AI control, so its Worker gets the placeholder model key and the fake model. Without them those eight cases per profile time out.
- `LATE_CLOSE_CASE` and `LATE_CLOSE_PROFILE` narrow `late-close-ui` when you debug by hand.
- `known-fixes-ui`'s seed writes everything straight into D1, so nothing is sent. Each of the four read-only events (closed, archived, archived, closed) has a scheduled send, the automatic rules on, a guest with a message, a live answer link and "needs a call".
- On its cards event, TEST-01 sits in the main hall in both sessions; TEST-02 only in the small hall; TEST-03 (second session) in the main hall in the second session only; TEST-04 (first session) in the small hall in the first session and in the main hall in the second.
- `late-close-ui`: the manager ("teammate") makes and closes the events through its own session while the admin's pages stay open. The copy step copies from the open event with guests the seed makes («فعالية سابقة للنسخ», "Past event to copy").
- `late-close-ui`: "coming back to the tab" brings the page to the front and dispatches `visibilitychange`, which TanStack Query answers by reading what is stale again.
- `late-close-ui`: a text that should appear gets up to 3 s, as a read the refusal started may still be on its way; a text that should not be there is checked as the page stands.
- `late-close-ui`'s event-read outage blocks `/api/events/<id>` for 20 s from its start.
- `late-close-ui` leaves its hold on the refused request in place: with Playwright on Chromium, `page.unroute` at the moment the page sends another request lost that request in 17 of 400 tries, and the page then waits for an answer that never comes.
