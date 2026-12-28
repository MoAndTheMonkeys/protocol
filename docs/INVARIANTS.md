# Invariants

The rules Protocol's code must keep, whoever changes it. For each: what holds, where it is enforced, how the tests attack it, and what it does not cover. Read this before you change a write route, the access checks, seating, imports, the purge or the shared WhatsApp number.

Test titles name a rule by its number here: `INV-5` is rule 5.

## Run the proofs

| What | Command | Time | Runs in |
|---|---|---|---|
| Property tests over the shared rules and the API routes (a stand-in D1 with real SQL), and the ties between the models and the code | `python check.py`, steps `tests` and `generated-tests` | about 20 s on a desktop machine | every pull request |
| The three TLA+ models, checked by TLC, and the sensitivity runs | `node scripts/model-check.mjs --sensitivity` (Java 11 or later) | 40 s on a desktop machine, about 5 minutes on a small CI runner | `.github/workflows/models.yml`, when the models, the runner, `packages/domain/src` or `apps/api/src` change: the four model checks on a pull request, the sensitivity runs too on `main` or by hand |
| Generated request sequences against a real local Worker | `node .claude/skills/verify-protocol/vp.mjs run invariants-api` | about 45 s | the verify driver's `main` set (`.github/workflows/browser.yml`) |

`invariants-api` replays a failure from its seed: see `features/invariants.md` in the verify skill. It stays out of `python check.py` because the Worker's start alone takes 10 to 20 s.

**The models prove the models, not the TypeScript.** TLC checks every reachable state of each small model. The tie tests then run the same generated action sequences through a TypeScript copy of each model and through the real functions or routes, and require both to agree after every step. That is evidence that the code follows the model on those sequences. It is not a proof about the code.

**Why TLA+.** Its checker, TLC, tries every possible order of the steps in a small model of who may reach what, how seats are given and how history is written. It is free and needs only Java. Quint and Alloy read more like code but have smaller communities.

## Summary

| # | What holds | Held by |
|---|---|---|
| 1 | No read or write reaches another organisation's data, or an event beyond a member's access | Code; tested and modelled. Access is decided when a request starts |
| 2a | A zone or table is never booked past its seats without a person's confirm | Code; tested and modelled |
| 2b | A seat number is never held by two live places in one zone and session | Code; tested and modelled |
| 2c | A guest has one place per session | The database |
| 2d | A hall's own seat count | **Not held:** an open hall's seat count is advisory |
| 2e | A live place or a recorded arrival is always under a session the board shows | Code; tested |
| 3 | Every landed change has exactly one set of history lines, and versions only grow | Code; tested and modelled |
| 4 | An answer link never confirms more seats than its allotment | Code; tested |
| 5 | A closed or archived event takes no write, except the ones listed, and sends no message | Code; tested |
| 6 | An import's undo restores what was there before the import | Code; tested |
| 7 | The purge removes every row of a deleted event and nothing else | The database's cascades and code; tested |
| 8 | The shared WhatsApp number never exceeds an organisation's daily and monthly limit | Code; tested. One provider case cannot be proven here |
| 9 | A guest's answer link reaches that guest only | Code; tested |
| 10 | A WhatsApp webhook reaches the organisation it names only | Code; tested |
| 11 | A refused request changes nothing | Code; tested on a local Worker |
| 12 | A returned sender sheet never replaces a status a person set after the sheet was made, without the tick | Code; tested |
| 13 | An outside sender's export counts as an invitation only once it was handed to the sender | Code; tested |

## 1. Access

**Holds.** A request is answered, or its write lands, only when three things are true: the caller is a member of the organisation that owns the data; their role grants the action (less the organisation-wide actions when an admin narrowed them to some events); and every event it touches is live and within their reach. Admins are never narrowed. Door staff see names only on the event's door day: the event's date from midnight to 6 the next morning, Riyadh time. The client role and door staff never get a full phone number. The platform owner and support read no guest, list or report.

**Enforced.** `requireMember` in `apps/api/src/context.ts` reads the membership and the narrowing on every request, with no cache. Routes whose address names an event pass `eventInReach`, mounted once in `memberRoutes.ts`. Routes that reach an event another way (a guest, an import, a person, a photo, the assistant, a copy) check `inReach` themselves. Every query names the organisation. The grants are `can` and `canWithin` in `packages/domain/src/permissions.ts` and `eventAccess.ts`. The console is `requirePlatform`.

The database holds only that referenced rows exist and that they go with their organisation, event or guest. That a row's organisation matches its event's, that an assignment names an event of the member's own organisation, and every role and reach check rest on code alone.

**Attacked.** `apps/api/test/invariants-access.prop.test.ts` (its world is in `invariantsAccessWorld.ts`) has two organisations, an event within reach, one in the same organisation beyond reach and one in the other. It runs random sequences of any member route by any of six actors, with ids from everywhere, also in the route's `:eventId`, and with the narrowing, the role or the membership changed between calls. A call fails the test when it changes a row holding an out-of-reach id, answers with an out-of-reach id or name it was not sent, gives a full phone to the client role or door staff, or gives door staff names off the door day. Removing the reach check from `PATCH /guests/:id` turns it red. `apps/api/test/eventAccess.test.ts` lists every route. `scripts/event-access-check.mjs` and `invariants-api` do the same on a local Worker: a narrowing holds from the member's very next request.

**Limit.** Access is decided when a request starts. A narrowing or a lower role saved while a member's write is between its read and its batch does not stop that write. The window is one request. Closing it would mean the reach condition inside every write batch.

## 2. Seats

**2a holds.** A live placement never takes a zone (or a table) past its seats unless a person confirmed it. The confirmed cases: a place sent with `allowOver`; a zone or table shrunk below its guests with `confirm`; a zone deleted with its guests moved into another, confirmed for exactly the sessions the answer listed. One case needs no confirm: a placed guest's party growing, by a guest edit or the guest's own answer. The board shows it red until someone solves it. Declined and deleted guests stay as gaps that hold their seats.

**2b holds.** Among live placements of one zone and session, no seat label is held twice, every held label is one of the zone's own, and a place holds at most its party's size in labels.

**2c holds** in the database: `placement_guest_session_idx` (one place per guest and session). `zone_hall_table_idx` and `zone_hall_name_idx` keep a table number and a zone name once per hall.

**Enforced (2a, 2b).** Code only, since labels are JSON in `placement.seat_nos`: the place route's in-batch condition in `apps/api/src/routes/seating/places.ts` (`at`, `partyAsRead`, `zoneLive`, `fits`, `seatsFree`, the event taking writes); the move's claim (`moveItems`); `seatsStillFit` for a resize; guards inside hall and zone deletes. The trigger `trim_placement_seat_numbers_after_guest_shrinks` (migration 0017) trims labels when a party shrinks. The plans are `planPlacement`, `seatAllocator`, `checkSeatChange` and `planMove` in `packages/domain`.

**Attacked.** `apps/api/test/invariants-seating.prop.test.ts`: two actors over place, take off, party size, decline, delete, restore, zone resize and renumber, table ranges, zone delete with a move and hall delete, with stale and fresh versions, one landing inside the other's write. `INVARIANTS_DEEP=5` runs five times as many sequences. Taking out any one of six guards (the place's `seatsFree` and `fits`, the move's `seatsFree` and `fits`, the resize's two checks) turns it red. The Seats model and `invariants-api` (two places at once asking for the same labels) cover the same rules.

**2d, a known limit.** An open hall's seat count is not enforced. Its zones may add up to more than the hall, and placing guests into them then takes the hall over with no confirm: a hall of 4, a zone of 6, six guests placed. The board shows the hall over and warns that the zones exceed it, so it is never silent, but no person confirmed it. The way to close it is the confirm a zone already asks for, when a zone is added or grown past the hall's free seats. Halls set up by tables are not affected: their seats are the sum of their tables, kept in the same write.

**2e holds.** Every live place and every arrival with seats sits under a session the board can show: the event's session id while the event has sessions, the key `''` while it has none. Otherwise a guest would hold seats in a zone while shown on no board.

- Adding the event's first session moves the places and arrivals under `''` into it, in the same guarded batch.
- Deleting a session is refused (409 `session_seated`, with the counts) while it holds a live place or an arrival with seats, and (409 `session_in_use`) while a guest's own session is that one. The delete's batch carries both conditions, so a place landing between its read and its write keeps the session.
- A place and an arrival land only while their session is still the one the board showed.

Deleting does not move the places to another session: a guest may already sit there, its seat numbers may be held there, and an arrival records who came to that session.

**Enforced (2e).** Code only: `POST` and `DELETE /events/:eventId/sessions` in `routes/library/sessions.ts`, `sessionRemoval` in `packages/domain/src/sessions.ts`, and `sessionStillShown` in `routes/seating/venue.ts`, which the writes in `places.ts` and `arrivals.ts` carry. **Attacked** by `apps/api/test/sessionSeats.test.ts`, with a teammate's add, place or delete landing inside the other write.

## 3. History and versions

**Holds.** Each landed change to a versioned row moves its version by exactly one and writes its history lines in the same batch: for a guest one line per changed field, and one line per place step, per arrival step and per event details edit. A stale, refused or failed write leaves no line and no version change. Versions never go down, and the lines chain truthfully from the old value to the new.

**Exceptions by design.**
- An import and its undo write one job line, not a line per guest.
- Hall and zone edits move their version and write no history line.
- An event's close, archive, delete and restore write a line but do not move the event's version.
- The trim of migration 0017 moves the place's version with no line of its own: the guest's seats line covers it.
- Clearing a guest's needs-call flag changes neither version nor history.
- Adding an event's first session moves its places and arrivals into that session with no version change and no line, since the place itself does not change (2e).
- The automatic rule has no version column: its `updatedAt` is its version. Each landed save or turn-off moves it by at least 1 ms, and a save lands only at the `updatedAt` its card read, else 409 `stale` with the current rule (`apps/api/test/autoStale.test.ts`). Its saves write no history line.
- An import that fills a directory person's blanks moves the person's version. People have no history lines.

**Enforced.** Code only: `insertIf` and `guestAt` in `apps/api/src/writes.ts` write the line first, on the change's own condition, in one D1 batch, which is one transaction. So a line exists exactly when its change landed. `guests.ts`, `events.ts`, the files of `routes/seating/`, `invitations/answers.ts` and `people.ts` use them.

**Attacked.** `apps/api/test/invariants-history.prop.test.ts`: two teammates racing guest edits, the directory edit, deletes, restores, door ticks, event edits and close and reopen, one landing inside the other's write. `guestConflicts.prop.test.ts` and `writes.test.ts`, the History model with its tie, and `invariants-api` (stale and duplicate submissions sent at once) cover the same rule.

**A trap it caught: a directory edit over a teammate's change.** `PATCH /people/:id` writes a person's fields through to their guest rows. Without each row's version in the write, a teammate's guest edit landing between the read and the batch was overwritten, the version moved twice, and the history said A to B, then A to C. Each guest row is now written only at the version read (`apps/api/src/personEdit.ts`), and a row changed meanwhile keeps the teammate's value.

## 4. Answer link allotment

**Holds.** A guest's own answer through a link confirms from 1 up to the allotment the team set on the link (`answer_token.seats_max`). Attending without a number keeps the team's seats. Declining changes only the status. Repeated and concurrent answers never go past the allotment, and a team seat edit moves it.

**Enforced.** Code only: `answerPatch` in `packages/domain/src/invitations.ts` checks the number. `applyAnswer` in `apps/api/src/invitations/answers.ts` writes only while the guest is at the version it read, the link is live and the event takes writes. A team seat edit moves every link's allotment and the guest's version in one batch, so an answer racing it reads again.

**Attacked.** `invariants-allotment.prop.test.ts` (team seat edits, answers with any seats, declines, an edit landing mid-answer), `answerSeats.test.ts`, and `invariants-api` (answers inside and above the allotment, twice at once). Loosening the cap in the domain turns the first red.

## 5. Closed and archived events

**Holds.** Once an event is closed or archived, no write lands on it, even a write that read it open a moment earlier, and no message goes out for it. The writes that stop something stay allowed: cancelling a scheduled send, revoking answer links, switching automatic sending off, and the close, archive or reopen itself.

**Queued messages.** A message queued before the close, by hand or automatic, is withdrawn when the queue reaches it (`processSend` in `invitations/deliver.ts`). It is deleted before any answer link is made or any provider is called, and its send counts it as withdrawn (`send_batch.withdrawn`), so the send history reads "stopped" or "failed", never "partly sent", when none went. Its answer link is minted in a guarded batch, so a close landing just before it withdraws the message too.

- A send by hand refused part way, by a close landing between two of its batches, takes back what its earlier batches queued: new messages are deleted, a failed message it was sending again is put back as it was, unless a later send took it meanwhile, and nothing goes on the queue. A later reopen delivers nothing of it.
- Scheduling a send on a closed event is refused (409). A scheduled send due after the close is marked failed with `event_closed` when it is dispatched (`dispatchDue` in `invitations/sends.ts`), and one refused part way takes back its messages the same way.
- A held WhatsApp retry is written only while its event takes writes.
- A message already with the provider is not recalled. Its delivery and read receipts still update it.

**Under a pause.** A pause of automatic sending is not a close. A person's send during a pause takes the place of an automatic message or a held WhatsApp retry the pause stopped while it was still queued: the stopped message is withdrawn in the same batch and the person's message goes (`queueMessages`, with `stoppedRules` in `invitations/auto.ts`). Outside a pause the live automatic message or retry covers the guest, and one already being handed to the provider always does.

**Enforced.** Code only. Every write batch on an event starts with the guard in `apps/api/src/eventWrites.ts`: `landOnEvent` and `batchOnWritableEvent`, or `groupsOnWritableEvent` for a write too long for one batch, which keeps each guest's statements together. The guard is a statement that fails the batch when the event is closed, archived or deleted, so nothing of it lands, and the route answers 409 `event_closed` (404 for a deleted event). Conditional writes that answer from what landed carry `eventTakesWrites` from `writes.ts` in their condition instead. Route by route:

| Guard | Writes |
|---|---|
| `landOnEvent` or `batchOnWritableEvent` | add, change, delete and restore a guest; sessions (add, rename, order, remove); categories, details and answer options of the event; halls, zones and tables (add, change, order, remove); arrivals; consent; automatic rules on; the card design, its background (upload, remove) and its answer links; clearing a needs-call flag; adding a person from the directory; the outside sender's export (its messages and links, then its record in the last batch), its handoff and its cancel; scheduling an invitation or a reminder (`sendLater`); a guest's needs-call flag from the automatic run; the answer link of a queued message; the directory read's links (below) |
| `groupsOnWritableEvent` | taking guests off the board; invitations and reminders sent now or dispatched when scheduled (their messages, then the send's record in the last batch) |
| `eventTakesWrites` in the condition | placing guests; the event's own edit (`PATCH /events/:id`, by status in its condition); a guest's answer (`applyAnswer`); a copy from another event; the outside sender's answers (with the handoff they prove, in the same batch) and their undo; a directory edit's write-through to guest rows (`personEdit.ts`); the import and its undo (`eventOpen` in their condition); a WhatsApp reply's needs-call flag; a held WhatsApp retry (`retryHeld` in `heldRetry.ts`); renaming or recolouring a category of the library, whose copy on each event (`guest_type`) changes only while that event takes writes, so a closed event keeps its record |
| the event's status in its condition | close, archive and reopen (`POST /events/:id/status`), which also require the event not deleted |

**Allowed on a closed event, by choice.**
- A guest's opt-out (`POST /answer/:token/stop`, a WhatsApp "stop"). The organisation's "do not message" list and the guest's history line are written whatever the event's state, since an opt-out is honoured everywhere.
- A WhatsApp reply is kept in the message history. It flags nobody for a call, because staff could not clear the flag.
- The Excel export's log line (`POST /events/:id/export`), since every export is logged.
- Deleting or restoring the event.
- The assistant's own request record, and marking its proposals as accepted. The guests themselves were added by a guarded write.
- The automatic run's lease on its rule.
- The bookkeeping of the sends the close stopped: a refused send or export taking back its rows, the queue deleting a withdrawn message and counting it, and a scheduled send marked failed.
- Deleting a person from the directory, which unlinks only deleted guest rows. It is refused while the person is on any live guest list.

**Reading the directory.** `GET /people` and a copy between events first link guest rows that have no person yet (`linkUnlinked`). They link only on events the reader reaches and that take writes, in a guarded batch per event: a read never writes beyond its reader's reach, and a closed event's old rows link once it is reopened.

**Attacked.** `apps/api/test/invariants-closed.prop.test.ts` runs each write in its list with the close landing at each of the first 13 statements, and at the first write or batch when the route has fewer. It also covers the status change, the directory read, a renamed category and a refused export. A route that checks the event's state only before its write lets a close land in between, which is why each batch carries the guard: taking it out of a route turns that route's case red. A new write route on an event belongs in that list. `invariants-closed-queue.test.ts` covers the queue, replies, the automatic run, partial sends and the send history; `heldRetry.test.ts` the retry; `stopWrites.test.ts` the allowed writes; `invariants-api` a local Worker.

**Limits.** A write too long for one batch is split into guarded batches. A close landing between two of them leaves the earlier batches landed, and the route answers 409 `event_closed`. This holds for:
- taking guests off the board (more than 99 statements);
- card answer links for more than 90 guests (each 90 in a batch). Links that landed open nothing, since a closed event takes no answer;
- the automatic run's batches of 50 messages or 25 marks. Its landed messages go on the queue, which withdraws them while the event is closed.

A send by hand or a scheduled send of more than 99 messages, and an outside sender's export of more than 60 guests, take back what their earlier batches wrote, so they leave nothing.

## 6. Import undo

**Holds.** Undoing an import puts back what was there before it. It keeps guests edited since the import, guests with an active answer link and guests with an outgoing message that has not failed. It soft-deletes the other rows it added. Its guest details are switched off for the event. The blanks it filled on directory people (phone, email, honorific, position, entity) are cleared where the person was not edited since. Its history lines stay. An undo sent twice lands once.

**By design.** Guest details an import created in the organisation's library stay there, switched off for the event. An imported guest placed on the board and then undone leaves a gap, as any deleted guest does (2a). The answers import (`routes/sender/answerImports.ts`) puts back statuses and the needs-call flag only where untouched since, and its undo is not a decision about attendance (12).

**Enforced.** Code only: the undo in `apps/api/src/routes/imports.ts`, `unfillBlanksItems` and `readFilledBlanks` in `apps/api/src/people.ts`. The import records what it filled with each person's version, so a wrong sheet's phone numbers do not stay on people after the undo.

**Attacked.** `invariants-import.prop.test.ts`, and `invariants-api` for the undo sent twice.

## 7. Purge

**Holds.** The purge of an event deleted more than 30 days ago removes every row of that event and nothing else. Allowed side effects: a person who had no other event goes with their photo (its key queued for cleanup), the import changes of its imports go, and the shared number's links to its messages are cleared.

**Enforced.** `purgeEvent` in `apps/api/src/purge.ts`, and the database: deleting the event cascades to most child tables. `activity`, `import_job` and `assistant_request` have no foreign key to the event and rely on the code.

**Attacked.** `invariants-purge.prop.test.ts` finds every table with an event column from the schema itself, so a new table is covered without a change here. It fills each for the due event, a live event of the same organisation and another organisation's recently deleted event, and requires every other row unchanged after the purge. Removing the history delete turns it red. `purgeInParts.test.ts` covers a purge cut into parts.

## 8. Shared WhatsApp number limits

**Holds.** Sends through the shared Protocol number never exceed an organisation's daily or monthly limit (Riyadh days and months), under concurrent queue batches, retries and failures. A refusal comes only when a limit is full.

**Enforced.** Code only: `reservePlatformSend` in `apps/api/src/invitations/platform.ts` counts and reserves in one statement, against the day and month starts from `packages/domain/src/platformWhatsApp.ts`. A withdrawn retry settles its reservation as failed. A send that crashes between reservation and settlement stays counted, which errs on the safe side.

**Attacked.** `invariants-whatsapp.prop.test.ts`: two organisations across a Riyadh month end, provider failures, a second send landing mid-reserve, limits from 0 up. An off-by-one in the limit turns it red.

**Limit.** A provider timeout that in fact delivered is counted as failed, so a later retry could send a second real message beyond the count. It depends on the provider and cannot be reproduced locally.

## 9 to 11. Links, webhooks and refusals

- **9. A guest's answer link reaches that guest only.** `tokenRow` in `routes/public.ts` joins token, guest and event on one organisation and refuses a revoked link or a deleted guest. `invariants-access.prop.test.ts` answers with any seats and session id: nothing of another guest or event is shown or changed. When the team corrects a number or an email a link already went to, that link still opens until a person stops it: the guest's panel and the person's page say so and offer the button, because a change that keeps the guest reachable at the old contact must not cut the guest off. `oldLinks.test.ts` proves both sides, and `whoReplied.test.ts` stops an invitation in the middle of a reply. A card's link names no recipient, so the panel cannot offer it; «Cancel the answer links» stops it.
- **10. A WhatsApp webhook reaches the organisation it names only.** `processHook`, `outboundBy` and `whoseNumber` in `invitations/replies.ts` all filter by organisation. The same test sends statuses and replies naming another organisation's message ids, references and numbers: they change nothing there. A reply and its call mark land together. Follow-up clears only the mark the host read with the messages. `whoReplied.test.ts` covers two replies in the same second.
- **11. A refused request changes nothing.** `invariants-api` compares the organisation's rows before and after each refused request, about 200 in a run.

## 12. A returned sender sheet

An outside sender is a company that sends the invitations itself, by SMS for example. Protocol gives it a sheet of guests with their answer links and reads back the sheet it returns.

**Holds.** Saving a returned sheet never replaces a status a person set after that sheet was made, unless the user ticks that row, for any number of exports. A returned sheet does not say which export it answers, so the rule leans to conflict: a false conflict costs a tick, a silent overwrite costs a decision.

**Enforced.** `isConflict` in `packages/domain/src/senderPlan.ts`, with the times read by `planGuests` in `apps/api/src/routes/sender/answerPlan.ts`. For a row whose answer differs from the guest's status:

- The guest was never in an export: a decided status (confirmed, declined) is a conflict. Any other takes the sender's answer.
- The status was last set by a person (a caller, a manager, the guest's own link or WhatsApp answer; any change whose history line is not `via = "sender"`): a conflict when that change is later than the guest's **first** outside export. The sheet may be the reply to any export since then, so it may be older than the decision.
- The status was last set by a returned sheet (`via = "sender"`): a conflict only when that change is later than the guest's **last** outside export. So the answer to a second export needs no tick.
- A status set before the first export, or never set, takes the sender's answer.
- **An undo is not a decision.** Undoing a returned sheet's save writes a history line with `via = "sender_undo"` for each guest it restores. Such a line and the save's line it takes back are both left out when the rule asks who set the status (`standingStatusChange` in `packages/domain/src/senderPlan.ts`). So the same sheet, or the right one after a wrong one, is taken again with no tick, and a caller's decision the undone save had overwritten needs the tick again. An undo line with no `via`, in older saved data, still reads as a person's decision, which leans to conflict.

A cancelled export has no messages left and counts for neither time. Measuring from "the earliest export no sheet answered yet" is not enough: a sender can return several sheets for one export, and a late one would still overwrite a decision made after the first.

## 13. An outside sender's export

**Holds.** An export is **prepared** until a person says it was handed to the sender. A guest of a prepared export is not invited: no reminder is planned for them, a manual reminder does not take them, and they count in no "sent" figure. While a guest has a prepared invitation, Protocol offers and queues no other invitation for them, on any channel, by hand, scheduled or automatic, so nobody is invited twice while the sheet may yet go out. To invite them another way the export is cancelled first. After the handoff the reminder clock starts at the handoff time, not at the export.

**Enforced.**

- **Stored.** A prepared invitation is a `message` in state `prepared` with no `sent_at`. The handoff (`POST /events/:eventId/sender-exports/:id/handoff`) sets the export's messages to `sent` at the handoff time and stamps `send_batch.handed_off_at` and `handed_off_by`, with one history line `sender_handoff`. The export's grants apply (`invite.send` and `guest.exportPhones`).
- **Proof for one guest, by a returned sheet.** A saved sheet proves the handoff only for a guest whose row the save changed or marked for a call (a row in `answer_import_change`). A blank row, an "already so" row, a row that matched nobody and a conflict the user did not tick prove nothing. Nor does it prove anything for a guest who already has an outside invitation that was handed off or answered: the sheet answers that one. Otherwise it proves exactly one invitation, the guest's **oldest** prepared one, which leaves `prepared` at the save's time. This matches rule 12, which also measures from the earliest export a sheet could be answering. An undo of that save does not take the proof back (`handoffProvenByThisSave` in `routes/sender/answerWrites.ts`).
- **Proof for one guest, by the guest.** A guest's own answer through an export's link proves that export's invitation for that guest: it becomes `answered`.
- **Handoff.** It confirms the export's still-prepared invitations. An export with none left (handed off, or every guest proven) takes no handoff: the answer is the export as it reads, with no history line and no handoff time written.
- **Cancel.** `POST .../cancel` removes the export's still-prepared invitations and revokes their answer links, keeps the proven ones (sent or answered) with their links, and marks the record `cancelled`, with one history line `sender_cancel` (removed count in `new_value`, kept count in `field`). The removed guests are open to invitation again, so a partly proven export is never locked. An export with no prepared invitation left has nothing to cancel and answers 409 `export_handed_off`. A handoff of a cancelled export answers 409 `export_cancelled`.
- **Read.** `exportHandoff` in `packages/domain/src/senderExport.ts`: cancelled; handed off when the record has a handoff time or none of its invitations is still prepared; else prepared. It carries how many of the export's invitations are still `prepared` and how many are `proven`. On a cancelled export `proven` is what the cancel kept.
- **A sheet takes back automatic invitations still queued.** Making an export withdraws, in the same batch as its own rows, the automatic invitations (rules invite and fallback) still queued for its guests, as a pause withdraws them: deleted, so their key is free. One already being handed to the provider stays. An export of more than 60 guests refused part way has withdrawn its earlier batches' messages; only a close refuses it, and a close stops those messages anyway. After a cancel the planner invites the guest again by its normal rules. A held WhatsApp retry is not withdrawn, since the next run would queue it again.
- **No other invitation while prepared.** A send by hand, and a scheduled send when it is dispatched, skips a guest who has a prepared outside invitation, with the reason `in_prepared_sheet`, before any other reason and on every channel. The insert, and the re-send of a failed invitation, carry the same condition, so a sheet made between the send's read and its write holds its guests too (`queueMessages` in `invitations/queueMessages.ts`). The automatic invitation is written only while the guest has no outside invitation at all. The automatic fallback email is written only while no outside invitation was made at or after the send it answers and, for a fallback invitation, none is prepared: exactly what `planAuto` plans, held again inside the insert (`executePlan` in `invitations/auto.ts`). The three conditions live in one place, `invitations/plan.ts`.
- **On the screens.** The "not invited yet" audience of the Invitations page, the guest list's "select not invited" and the automatic card's count leave such guests out through one function (`firstInvitation` in `packages/domain/src/sends.ts`). A guest picked another way is set apart by `reach`, and the send step says how many were left out and that cancelling the sheet opens them.
- **Counts, stages and audiences.** A prepared row never stands in for a real message. Where a guest's latest message decides a count, a stage, a filter or an audience, a prepared row is passed over when the guest has any other outbound message, and a guest whose only outbound row is prepared is "not invited yet" for the home counts, the stages and the results (`latestByGuest` and `inviteStage` in `packages/domain/src/sends.ts` for the screens and the home counts; `decidingMessageFirst` in `invitations/plan.ts` for the two SQL reads, tied to `latestByGuest` by a generated test in `overview.test.ts`).
- **Closed events.** Both actions run in `landOnEvent` (section 5).

**Not covered.** A guest whose outside invitation was handed over follows the one-per-channel rule, so another channel may still invite them. A held WhatsApp retry that is already queued still goes.

**Attacked (12 and 13).** `packages/domain/test/properties/sender.prop.test.ts` generates exports, decisions, returned sheets and their undo, handoffs, cancels and cron runs. In `apps/api/test`: `senderStaleSheet.test.ts` (with the undo sequences), `senderHandoff.test.ts` (the proof, the partial cancel, the withdrawn automatic invitation, the migration's backfill) and `senderHoldsGuests.test.ts` (no invitation by hand, scheduled or as a fallback for a guest a sheet holds, with the sheet landing between the read and the write). `packages/domain/test/sends.test.ts`, `packages/domain/test/auto.test.ts` and `apps/api/test/overview.test.ts` cover the shared audience, the fallback and the counts; `apps/web/test/senderExportLine.test.tsx` and `heldByASheet.test.tsx` the screens. On a local Worker: `sender-api`, `sender-ui` and `auto-invite-api`.

## What the database holds

- Foreign keys, enforced by D1: rows cascade with their organisation, event or guest. A placement, an arrival, a message or an answer token cannot name a missing guest or event.
- Unique indexes: one place and one arrival per guest and session; a table number and a zone name once per hall; one answer token per hash; a message's reference, dedupe key and provider id once; one channel connection per organisation and channel; one automatic rule per event; one support thread per member.
- Triggers: the seat trim when a party shrinks (0017), and (0019) a guest's link to a person dropped when that person is missing or belongs to another organisation. That is the one cross-organisation match the database holds itself.
- Everything else here (organisation matching across references, reach and roles, capacity, labels, history, allotment, closed events, undo, limits) rests on code, and on the tests above.

## The formal models

All three are in `models/`, each a `.tla` specification and a `.cfg` with its constants, checked by `scripts/model-check.mjs`. It uses TLC 1.7.4, the last stable release, and checks `tla2tools.jar` by its SHA-256. It does not use 1.8.0, a pre-release rebuilt in place under the same address, so its hash changes. Times are on a desktop machine, then on a small CI runner.

| Model | What it models | Constants | States | Time |
|---|---|---|---|---|
| `Access` | Members per organisation with roles, narrowing rows and assignments; events made, deleted, restored and purged; invitations; the session's active organisation. Actions: invite, accept, change role, clear the limit after a role change, remove, narrow, widen, create an event (its creator reaches it), delete, restore, purge, switch organisation | 1 user, 2 organisations, 2 events each, roles admin, manager, coordinator | 1,211,355 | 17 s; 165 s |
| `Seats` | One zone, guests with party sizes and declines, two actors who read and plan (`planPlacement`'s guards) then write the batch with its in-batch checks; take off, a party growing and shrinking (the trim), a decline | 3 guests, 2 actors, capacity 2, 2 labels, party up to 2, versions up to 2; numbered and not | 1,403,976 and 151,184 | 10 s and 2 s; 122 s and 17 s |
| `History` | One guest row, three actors who read, then change, delete or restore with the batch (line where version is v; change where version is v) | 3 actors | 2,444 | 1 s; 1 s |

Invariants checked: `NoRequestBeyondAccess`, `AssignedOnlyWhatWasGranted`, `AdminsNeverNarrowed`, `PlatformReadsNoGuest` (Access); `NoSeatGivenTwice`, `SeatsWithinParty`, `ZoneNotOverUnlessAgreed`, `VersionsOnlyGrow` (Seats; a confirmed over or a grown party is a ghost flag, cleared once the zone fits again); `OneLinePerLandedChange`, `VersionsOnlyGrow` (History).

**Sensitivity.** `--sensitivity` runs each model again with one check taken out, and TLC must find the violation. Without the organisation, the live-event or the reach check, `NoRequestBeyondAccess` breaks. Without `at`, `partyAsRead`, `fits` or `seatsFree`, the matching seats invariant breaks. With the line and the change as two statements (`NonAtomic`), two callers on version 1 both write their line and only one change lands. So every invariant can fail, and holds because of the check. These eight runs take about 1 s each.

**What the models leave out.** History models one guest row and one history line per change, not the directory's write-through to many guest rows: only the property test can find a fault like the directory edit in section 3. Access covers the roles admin, manager and coordinator in TLC; door staff's day and the client role's limits are left to the tie test and the property tests. `PlatformReadsNoGuest` checks a constant table in the model; its real proof is the tie to `canPlatform`. The model decides access in one step, while the code decides it when a request starts and writes later (the limit in section 1).

**Ties to the code.** `packages/domain/test/properties/models-access.prop.test.ts` runs 600 generated sequences of up to 60 steps through the Access actions and through `cleanEventLimit`, `assignmentsToSave`, `assignsCreator`, `eventScopeOf`, `reaches` and `canWithin`, and checks the model's grant table against `can`, `canBeNarrowed`, `ORG_WIDE_ACTIONS` and `canPlatform`. `models-seats.prop.test.ts` (copy in `seatsModel.ts`) requires `planPlacement` to refuse exactly where the model refuses and `zoneUsage` to match its counts. `apps/api/test/models-seats.prop.test.ts` runs the model against the real place, take-off and guest routes with teammates' writes injected between a place's read and its batch. `apps/api/test/models-history.prop.test.ts` runs real change, delete and restore calls against the History model. Breaking one rule on purpose in a copy makes its tie fail.
