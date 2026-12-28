# The platform console and support

The side of whoever runs this copy of Protocol: a platform owner makes organisations and invites their first admin; support staff answer the help chat every organisation has. A new organisation starts with a sample project.

## Sub-features

- `console-orgs` making an organisation, inviting its admin, who may do it (owner yes, support no, an unverified address no).
- `console-second-step` owners and support pass the authenticator step first.
- `console-sample` the sample project a new organisation gets.
- `console-chat` the help chat from an organisation and the support thread in the console; both stay on screen when they scroll to a new message.
- `console-chat-long` a conversation past 300 messages: both views show the newest 300, oldest first, with a line saying older messages are not shown; the unread figure in the conversation is the badge's; a read mark carries the time of the newest message the screen showed and covers nothing after it.

## How to get to it (user POV)

- `/console` for platform owners and support; «جهة جديدة» (new organisation) opens its form in a sheet. The «مساعدة» (help) button on every page opens the chat.

## Driving it with vp

Preconditions: `vp doctor` prints only `ok` lines.

- **API.** `vp run console-api`. `scripts/console-check.mjs`: organisations and who may make them, the sample project, the help chat and the support thread, and a conversation of 300 and then 301 messages in both views with its read marks.
- **Screens.** `vp run console-ui`. `scripts/ui-console.cjs`, WebKit iPhone, Arabic: owner, support, a client admin.
- **The chat's scroll.** `vp run chat-scroll-ui`. `scripts/ui-chat-scroll.cjs`, once in Chromium and once in WebKit iPhone.
- The console's WhatsApp tab is in [shared-whatsapp.md](shared-whatsapp.md).
- **Proof.** `run.log` and `shots/`.

## Gotchas

- Platform owners and support staff are named in the Worker's settings (`PLATFORM_OWNERS`, `SUPPORT_STAFF`); `checks.mjs` sets the addresses each script signs up.
- `console-check.mjs` reads and writes the local D1 through the Worker's local explorer (`localSql`), like the other checks.
- Every address is a `.test` address, so no mail goes out.
- `console-check.mjs` marks the owner's and support's addresses verified by hand, as Google marks its own. The "unverified owner" signed up with an address on the owner list but never proved it.
- A fresh sign-in tries the next period's authenticator code first, then the current one: the current code was just used to turn the authenticator on.
- `console-check.mjs` deletes its own fixed-address people and organisations at the start, so it runs again on the same database (`vp serve`).
- `console-ui`: sign-up is limited per address. The script sends no client address and, on a 429, waits 61 s and tries once more.
- `chat-scroll-ui`: from Chromium 150 `scrollIntoView` returns a Promise. An effect that returned it blanked the page, because React called the Promise as the effect's cleanup. The script prints an `INFO` line with what `scrollIntoView` returns in each engine.
- On a phone the help chat covers the top bar, so the help button closes the chat only in a laptop window.
- `console-check.mjs` makes the long conversation by writing 299 older messages straight to the local D1 under the coordinator's thread: the API allows 20 messages in five minutes. Its last check counts the admin's thread only.
- A read mark needs `upTo`, the time of the newest message shown; without it the answer is 400. No screen offers the messages older than the newest 300, and no browser check opens a conversation that long.
