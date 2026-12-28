# Seating board, door, cards and photos

Event managers place confirmed guests in halls and zones on the board. On the day, door staff open the door list on a phone, find a guest by name or the last four digits of the phone, and tick arrivals. Cards and the door list print as PDFs; a person can have a photo.

## Sub-features

- `seat-place` placing by tap (phone), click and drag (desk), select-all, a group; taking a guest off and undo.
- `seat-suggest` «سكن الضيوف حسب الفئة» (seat the guests by category): a plan the person confirms, each waiting confirmed guest to a place of their own category with room, sent through the ordinary place endpoint and never over capacity. `apps/web/test/seatByCategory.test.ts` proves the plan, `seating-ui` the button.
- `seat-capacity` over capacity with its confirm and red warning; gaps and "fill the gap".
- `seat-live` live sync between two browsers; a placement while offline says so.
- `door-list` the door list on a phone: search with and without a hamza, a guest with no seat yet.
- `door-arrive` the «حضر» tick, a party in part (3 of 4, then 4 of 4), two door phones never count one person twice, the toast clear of the sheet. An offline undo shows the last count and lets staff retry after reconnecting.
- `door-live` a seat a teammate gives shows at the door within a few seconds.
- `door-window` door staff see nothing else, and nothing on another day.
- `door-print` the print: pages counted, the "no seat yet" last page, no whole phone number anywhere.
- `cards` the card designer, the PDF for a filtered list, the picture to share.
- `photos` the photo picker (upload, square crop, remove), the photo on tap and on the door list.
- `client-totals` the client sees totals only; the arrival count on the client's dashboard.
- `arrival-count` the dashboard's arrival card: a guest admitted in several sessions is one arrived guest, seats are counted per session, and each session expects the guests on its door list, a confirmed guest with no session among them.

## How to get to it (user POV)

- `/e/<id>/seating` (the board), `/e/<id>/door`, `/e/<id>/door/print`, `/e/<id>/cards`. A person's page for the photo.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines, with `pdfinfo` and `pdftoppm` on `PATH`.

- **API.** `vp run seating-api`. `scripts/seating-check.mjs`: every role, event access, placing with versions and conflicts, gaps, door lists, the tick, the door's live sync (only the arrivals that changed, or the whole list once a place or a guest changed), the dashboard's arrival count for a guest admitted in both screenings of one event and its agreement with each screening's door list, photos, card designs.
- **The screens.** `vp run seating-ui`. `scripts/ui-seating.cjs`, WebKit as an iPhone 15 and as a 1440x900 laptop window, Arabic and English; admin, event manager, coordinator, door staff, client.
- **The door and the board under a teammate's changes.** `vp run door-seating-ui`. `scripts/ui-door-seating.cjs`, Chromium 1440x900 and WebKit iPhone 15, Arabic and English, one event per profile.
- **Proof.** `run.log`, `shots/`, and the PDFs opened with poppler.

## Gotchas

- The phone's board has a strip above the dock: the button opens the whole list, and each name beside it is placed with two taps (the name, then the place).
- The door remembers its hall and session on the device (localStorage), the board its hall and session for the tab (sessionStorage).
- The card designer shows one group of controls at a time (`.sx-groups`: background, font, wording, place and time, layout): press the group before reading a field in it.
- Door staff work on the event day only, so the seeds and `seating-check.mjs` make the events today in Riyadh time and the door is open. Around midnight in Riyadh a run can meet a closed door. `seating-ui`'s second event is ten days away and `seating-check.mjs`'s "door day" event nine days away, to prove the door is closed there.
- `ONLY=<tag>[,<tag>]` (`chromium-ar`, `chromium-en`, `webkit-ar`, `webkit-en`) narrows `door-seating-ui` by hand. `vp run core` runs it with `webkit-ar,chromium-en`; by its own name it runs all four profiles.
- The local Worker simulates R2 for photos and card backgrounds.
- The dashboard's arrival card counts guests: its heading is «حضر (ضيوف)» / "Arrived (guests)", which `shell-home-ui` waits for. Its note names seats: against the seats expected at one door, or as seats across all sessions when the event has several. No browser check reads the note's words; `apps/web/test/dashboardArrivals.test.tsx` holds them.
- `door-seating-ui` gives each browser and language its own event, so no run sees another run's arrivals. One guest is named with a hamza («أمل»).
- `door-seating-ui`, a seat a teammate gives: the check reloads the door list first, so the door's next whole-list read is a minute away; a seat that shows within 12 s came by the live poll.
- `door-seating-ui`, "a toast never covers the delete question", relies on the step before it: the table's "deleted" toast is still up when the hall's delete question opens. Keep the two steps in that order.
- `door-seating-ui`, placing offline: while the board is offline on purpose its reads fail and log "Failed to load resource", "Failed to fetch", "Load failed" or "NetworkError". The console filter passes those only while `run.offlineOnPurpose` is set.
- `door-seating-ui`, the declined guest's chip: it has two stripes, the danger background (254, 243, 242) and white. The struck name's contrast is measured against both, with the opacity of every ancestor.
- `seating-ui`'s seed seats one guest who then declines, which leaves a striped gap. The Arabic run fills it, so the English board run first makes a second gap (`seed.guests.gap2`).
- `seating-ui`, the door print on a phone: the sheet is laid out at A4 width (794 px) for a frame before `DoorPrint.tsx` scales it to the screen. The overflow check waits up to 5 s for the scale, then measures; no scale fails the proof.
- `seating-ui`, cards: the PDF is saved through the browser's own download, as a person gets it, because the page's rules (CSP) allow no fetch of `blob:` addresses. One card picture uses the download fallback: the proof takes the share sheet away first, because a Mac has one and Linux does not.
- `seating-check.mjs` gives one guest the phone `12345` by SQL, a number too short to be a phone, as an old sheet may have left it. The guest form refuses it today.
- `seating-check.mjs`'s door list order: the VIP zone first (sort 0), by name without the honorific (بدر, ريم, سالم), then the media zone (خالد; نورة declined and فهد was deleted). عمر may sit in the spare zone, so only the first four names are compared.
- `seating-check.mjs`: the VIP zone has 6 seats and 3 are held when the delegation of 12 asks, hence `free 3, over 9`. The zone stays over afterwards, so putting ريم back in B3 needs the confirm even for one seat.
- `seating-check.mjs` plants two halls whose names compare equal by SQL («قاعه المراجعة» beside «قاعة المراجعة»), as an old sheet or two writes at once could have left them.
- Photo uploads are limited to 30 in 10 minutes per person: the 31st answers 429.
