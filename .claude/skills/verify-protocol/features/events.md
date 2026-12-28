# Events

An event has a name, a date, a venue, a kind, sessions and guest categories. Event managers and admins create, edit, close, archive and delete events; a deleted event can be restored for 30 days, then the cron purges it in short batches.

## Sub-features

- `events-create-edit` create an event, edit its name, date or venue (a teammate's change is checked first).
- `events-deleted` the deleted events list, its 30 days and the days left, restore.
- `events-purge` the purge of an event deleted over 30 days ago, while another organisation keeps reading.
- `events-export` the Excel export with the event's details and no phones; category names in the screen's language.
- `events-dashboard-report` the event dashboard, the client's report and its PDF. The report's footer reads «البيانات كما في» / "Data as of" with the time of the last successful read of the guest list; after a failed refresh, or while a guest's save has not landed, one line says so beside Print and the footer carries it.
- `events-english` English names for categories and the language switch.

## How to get to it (user POV)

- `/events`: one line per event, «فعالية جديدة», the search, the more menu («إجراءات أخرى») with «الفعاليات المحذوفة». Delete is in each line's own more menu.
- `/events/new`: name, date and kind; the rest is folded under «المكان والجلسات والفئات والتفاصيل».
- An event's page `/e/<id>`, its menu for edit, close, archive and delete.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **API.** `vp run polish-api`. `scripts/polish-check.mjs`: deleted events and their 30 days, details in the export, a required detail, sessions, English category names, the answer page's session choice.
- **Screens on a phone.** `vp run polish-ui`. `scripts/ui-polish.cjs`, WebKit iPhone, Arabic first: the console's second step, deleted events and restore, sessions, the export, the assistant asking for a required detail, the English switch, the answer page.
- **Events and people in both browsers.** `vp run events-people-ui`. `scripts/ui-events-people.cjs`, one run per browser and language, each on a new seed: event edits, people, copy, the dashboard, the report PDF, the export.
- **The purge.** `vp run purge-ui`. `scripts/ui-purge.cjs`: a 30-day-old deleted event is purged by the cron while another organisation's event still opens and every poll answers 200.
- **Proof.** `run.log`, `shots/`, and the PDFs the scripts open with poppler.

## Gotchas

- `polish-ui` answers the assistant's model search itself (a route fulfilled in the page); the Worker still needs the placeholder model key, or the assistant page shows no form.
- `polish-ui` needs `PLATFORM_OWNERS=owner@polish-check.test`.
- `polish-ui` in English: the event's name is also in the closed side menu, earlier in the page. Wait for the page's heading, not the text.
- A session rename must carry the name and time it was based on (`base`). Without them it gets 400, after the reach check.
- The cron runs by hand: `GET /cdn-cgi/local/scheduled?cron=*/5+*+*+*+*`.
- The report's two freshness lines are held by `apps/web/test/reportFreshness.test.tsx`. No browser check fails a refresh or holds a save on the report page.
