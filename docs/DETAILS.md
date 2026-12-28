# Protocol in detail

What it does, how to try it, what has been tested and where it stops. To put a copy online, read [OPERATE.md](OPERATE.md). For the people who use it: [the quick guide in English](QUICK-GUIDE-EN.md) and [in Arabic](QUICK-GUIDE-AR.md).

## Try it

You need Node 24, [pnpm](https://pnpm.io) 12 and this repository. No account anywhere, and nothing leaves your computer.

```
pnpm install
pnpm demo
```

It builds the app, fills it with an invented event and 180 invented guests, and prints an address with a sign-in for each role. Messages go to a pretend sender. Press Ctrl-C and everything is gone.

## What it does

| Step | What happens |
|---|---|
| **Set up** | Your name, logo and two colours; your words for each answer; the kinds of event you run, each with its own sessions, guest categories and details |
| **Bring guests in** | An Excel or CSV sheet, rows pasted from Excel, a list copied from a past event, or by hand. You see new, repeated and unusable rows before anything is saved, and an import can be undone: guests edited or invited since then stay |
| **Invite** | By email, by WhatsApp, or as a sheet for an outside SMS sender. Reminders and event-day details can go by themselves, with quiet hours, daily limits and a pause |
| **Follow the answers** | A guest answers from a personal link or a WhatsApp button. The team sees it within seconds. A free-text reply is marked for a call, never guessed. If you correct a number or an email after sending, one button stops the old link and sends a new one |
| **Work the list** | Search in Arabic or English spelling, filter by answer, category, session or importance, change a guest and it saves itself |
| **Seat them** | Halls with rows, blocks or tables, numbered or not. A party stays together, and a table or block over its seats asks first. A hall whose blocks add up to more than its own seats shows a warning |
| **Cards** | An invitation card in your look, one page per guest, with working links |
| **The door** | A list on a phone or on paper: search, one tap in, part of a party now and the rest later. Phone numbers show four digits |
| **Report** | A live dashboard, and a report to print or save as a PDF, with no phone numbers |

### Who sees what

| Role | Can do |
|---|---|
| Organisation admin | Everything in the organisation. Must use a two-step sign-in |
| Event manager | Events, imports, invitations, seating, cards, export |
| Coordinator | Calls and answers, sessions, seats and notes. Adds a guest. No sending, no export with phone numbers |
| Door staff | The door list, on the day of the event only |
| Client | The dashboard and the report, read only, no phone numbers |

Anyone but an admin can be limited to chosen events. One copy of Protocol can hold several organisations, and none can see another.

### The optional AI

Off for each organisation until its admin turns it on, and every job works without it. It needs your own Anthropic key.

- **The assistant** searches the public web for people you describe and proposes them, each with its source. You choose whom to add. It never gives a phone number or an email.
- **Help with a messy sheet** matches unusual columns and separates titles, names and positions. You see old beside new and accept or refuse. You see what goes out before you turn it on.

What a messy sheet sends to Anthropic, the company behind the Claude model:

- **To match the columns:** the column names, and at most five rows with every column as written: names, positions, notes and the rest. A row can hold more than one guest, and a title line or a section title counts as a row. The names of your categories, sessions and guest details go too, with the first 20 choices of each detail.
- **To tidy the rows:** the name, title, position, organisation, category, session, seats and notes of every row it tidies, the section title a row sits under, and any other column that mixes these in, with the names of your categories and sessions.
- **Hidden first, on your side:** emails, and numbers of nine digits or more, however they are spaced or punctuated, which covers phone numbers. A shorter number goes out as written.

A monthly spending cap per organisation stops both.

## What was tested

All with invented guests.

| Test | Result |
|---|---|
| 30 people adding a seat to the same guest, five times each, on a live test copy | All 150 changes kept, each with its line in the history |
| 600 changes to different guests at once, same copy | All 600 saved in 8 seconds |
| Opening a list of 2,000 guests for the first time, on an iPhone 15 browser profile with a fast 4G connection added | 1.8 seconds in the middle run of five, 2.2 in the slowest |
| Messy sheets read by the AI: five invented sheets, 40 columns | 40 of 40 columns right, no guest lost. On a sheet it was not tuned on, 130 of 130 names right |
| The app's screens, in Arabic and English, on a phone and a computer, light and dark | About 60 automatic checks in Chromium and WebKit |

The messy sheets were read when up to five guests went out besides title lines and section titles. The limit is now five rows in all, and the test has not been run again since.

The first three were measured in December 2026 on Cloudflare's network. The browser tests use desktop builds of those browsers, not real phones.

The rules the code must keep, how each is held and how each is attacked in tests, are in [INVARIANTS.md](INVARIANTS.md).

## Limits

- **Riyadh time.** "Today", the door's day, quiet hours and scheduled messages follow UTC+3. There is no setting for another time zone yet.
- **Saudi phone numbers first.** A number typed without a country code is read as a Saudi one. Numbers with `+` work for any country.
- **Two languages:** Arabic and English. The mails to your own team (an invitation to join, a confirmation, a new password) are in Arabic only.
- **It needs a connection.** There is no offline mode. A change that did not save says so and can be sent again.
- **No QR codes at the door.** Staff find a guest by name or by the last digits of the phone.
- **No SMS of its own.** It makes the sheet for a sender and reads the answers back.
- **An email that bounces does not show** on the screens. Look in your mail service.
- **WhatsApp needs a business number** and templates that Meta approves, through 360dialog or Meta. Sending through an organisation's own 360dialog number has been tested only with a pretend sender.
- **Some rare jobs need the person who runs the copy.** Deleting an account or a whole organisation, and helping someone who lost both the phone and the backup codes, are done by hand on the database. [OPERATE.md](OPERATE.md) gives the commands.
- **A deleted guest is hidden, not erased,** until the whole event is deleted and 30 days have passed.
- **It runs on Cloudflare only** (Workers, D1, R2, Queues). It has not been moved to another host.
- **No outside security test.** Its makers reviewed it and tools scanned it; no independent firm has.
