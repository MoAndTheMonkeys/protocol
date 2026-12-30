# Design

How Protocol looks and behaves. Where this page and the code differ, the code is right. The tokens are in `apps/web/src/styles.css` (`:root`), the shell in `styles-shell.css`, the shared parts in `ui.tsx` and `kit.tsx`.

## The idea

The person using this has a list of names, a phone in the hand and a guest of honour at the door. Each screen answers three questions in this order: where do we stand, what needs me now, who is it. Everything else is one tap away.

- **The organisation's colour carries the navigation; the content stays quiet.** The menu is the organisation's primary colour. Every grey carries a drop of it, so each organisation's Protocol feels like its own. The secondary colour marks one thing only: where you are, or what needs you.
- **Protocol has one sign: its icon with its plain name.** It opens the app at full size on the sign-in page (`AuthFrame.tsx`), stands at the head of the menu on every working screen and leads home (`AppHome` in `kit.tsx`), stands in a phone's top bar until the organisation has its own logo, and waits with the person while the app loads (`Screenful`). The drawing is never changed, and it shows once on a screen. A guest never sees it: guest pages carry the organisation's logo alone.
- **The house look is the logo's own.** Until an organisation picks its colours, Protocol wears Night `#11131B` and lilac `#B299FF`: lilac fills the main button and what is chosen, with dark words on it. `--color-action` holds that fill; for an organisation with its own colours it is their primary colour.
- **The pulse is the signature.** One proportional bar of the guests' answers (`Pulse` in `kit.tsx`), the same on home, the event, the list. Where it can filter, tapping a status filters.
- **Density follows the device.** A desk shows many guests in a table; a phone shows compact rows. Neither shows a page of controls before the first name.

## Rules

- **Tokens only.** No colour literal in a screen's CSS, except paper (print, a card's own art, a WhatsApp or mail preview, which look like the real thing in both themes and set their own text colour).
- **Dark and light both.** `data-theme="dark"` on `<html>`; print and the guest's answer page stay light.
- **One primary button on a screen.** Second actions are plain buttons; the rest go in `MoreMenu`.
- **The page's title names the page.** The event's name, date and days left are in the top bar already: do not repeat them.
- **No card around a single thing, no card in a card.** Group with space and a hairline first.
- **Figures sit with what they mean**: a number with its share or its next step, never six equal boxes.
- **Type:** title 24 to 30, section 17, body 16, secondary 14, smallest 13 (12 only in the dock and on keys). Weights 400, 600, 700.
- **Space:** 4, 8, 12, 16, 24, 40. Radius: control 10, card 16, sheet 24, pill full.
- **Motion:** 160 to 220 ms, `--ease-out`, only to show where something came from. Nothing moves under `prefers-reduced-motion`.
- **Touch:** every target 44 px on a touch screen. Anything fixed to the bottom sits at `--float-bottom`, above the dock.
- **Arabic first.** Logical properties only (`inline-start`, never left or right). Counts through the count helpers.
- **States are designed:** loading keeps the page's shape, empty says what to do next with the button to do it, an error says what failed and offers the way on.
- **Reports are paper.** The executive report shows no activity log, no team activity and no AI text.

## Finding things

- `Ctrl K`, `/` or the search button opens quick find (`QuickFind.tsx`): guests of the open event, events, pages.
- `/e/:id?guest=<guest id>` opens the list on that guest.
- Phones have the dock (`Dock.tsx`): the event's five places, the door taking the seating's place on the day.

## Proof

`node .claude/skills/verify-protocol/vp.mjs run gallery-ui` opens every screen on a phone and a desk, light and dark, and fails on a sideways scroll, a screen that never draws, a browser error, or text under the WCAG AA contrast. Its pictures are in the run's `shots/` folder.
