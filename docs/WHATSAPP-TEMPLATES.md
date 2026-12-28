# WhatsApp templates for the shared number

One copy of Protocol can send WhatsApp invitations for many organisations from one shared number. Meta must approve the text of each message first. These are the six templates to submit, for whoever runs the copy. An organisation that connects its own WhatsApp number does not need them: it uses its own approved templates. How to set up the shared number with Meta or 360dialog: `OPERATE.md`.

The texts below are copied word for word from `PLATFORM_TEMPLATES` in `packages/domain/src/sends.ts`. The send screen's preview and the real send read them there. If a word changes, it changes there first, then here, then at Meta.

Replace `<your address>` everywhere with the address your copy runs at, for example `guests.example.com`.

## What every template shares

- **Category:** MARKETING (why: below).
- **Languages:** `ar` (Arabic) and `en` (English). Submit each name twice, once per language.
- **Header:** none.
- **Body variables**, positional, in this order:
  - `{{1}}` the organisation's display name (its Arabic name, or its English name in the English template; set on the organisation's setup page),
  - `{{2}}` the event,
  - `{{3}}` the date, written out ("31 ديسمبر 2026", "31 December 2026"),
  - `{{4}}` the place.
  A missing date or place is sent as «يحدد لاحقا» or "to be confirmed".
- **Footer:** «رسالة عبر بروتوكول» (ar), "Sent through Protocol" (en).
- **Buttons:** quick replies first, the link button last. The link button's URL is
  `https://<your address>/a/{{1}}`
  where `{{1}}` is the guest's personal answer token (the link button's own variable, separate from the body's `{{1}}`). The code holds only the part after your address, `PLATFORM_ANSWER_PATH`.

## Sample values for Meta's form

Meta asks for a sample of every variable. Use invented values only, never a real organisation, guest or token:

| Variable | Arabic sample | English sample |
|---|---|---|
| Body `{{1}}` organisation | مؤسسة النموذج للفعاليات | Sample Events Foundation |
| Body `{{2}}` event | حفل افتتاح المعرض | the exhibition opening |
| Body `{{3}}` date | 31 ديسمبر 2026 | 31 December 2026 |
| Body `{{4}}` place | قاعة المثال، الرياض | Sample Hall, Riyadh |
| URL `{{1}}` token | `Smp1eT0ken9xQ` | `Smp1eT0ken9xQ` |

The full sample link is `https://<your address>/a/Smp1eT0ken9xQ` (WhatsApp Manager asks for the variable part; the API's `example` field takes the whole URL).

## The six templates

### 1. `protocol_invitation`, Arabic (`ar`)

Body:
```
تتشرف {{1}} بدعوتكم لحضور {{2}} يوم {{3}} في {{4}}. نرجو التكرم بالرد بأحد الأزرار أدناه أو من رابط الرد الخاص بكم.
```
Footer: `رسالة عبر بروتوكول`

Buttons, in this order:
1. Quick reply: `سأحضر`
2. Quick reply: `أعتذر`
3. Quick reply: `إيقاف الرسائل`
4. Visit website (URL, dynamic): `الرد وتحديد المقاعد`, URL `https://<your address>/a/{{1}}`

### 2. `protocol_invitation`, English (`en`)

Body:
```
Greetings from {{1}}: you are warmly invited to {{2}} on {{3}} at {{4}}. Kindly reply with a button below or through your personal reply link.
```
Footer: `Sent through Protocol`

Buttons, in this order:
1. Quick reply: `I will attend`
2. Quick reply: `Regrets`
3. Quick reply: `Stop messages`
4. Visit website (URL, dynamic): `Reply and seats`, URL `https://<your address>/a/{{1}}`

### 3. `protocol_reminder`, Arabic (`ar`)

Body:
```
تذكير من {{1}}: يسعدنا حضوركم {{2}} يوم {{3}} في {{4}}، ولم يصلنا ردكم بعد. نرجو التكرم بالرد.
```
Footer: `رسالة عبر بروتوكول`

Buttons, in this order:
1. Quick reply: `سأحضر`
2. Quick reply: `أعتذر`
3. Quick reply: `إيقاف الرسائل`
4. Visit website (URL, dynamic): `الرد وتحديد المقاعد`, URL `https://<your address>/a/{{1}}`

### 4. `protocol_reminder`, English (`en`)

Body:
```
A reminder from {{1}}: we would be delighted to see you at {{2}} on {{3}} at {{4}}, and we have not received your reply yet. Kindly reply.
```
Footer: `Sent through Protocol`

Buttons, in this order:
1. Quick reply: `I will attend`
2. Quick reply: `Regrets`
3. Quick reply: `Stop messages`
4. Visit website (URL, dynamic): `Reply and seats`, URL `https://<your address>/a/{{1}}`

### 5. `protocol_event_day`, Arabic (`ar`)

Body:
```
يسعد {{1}} استقبالكم اليوم في {{2}} يوم {{3}} في {{4}}. تجدون تفاصيل دعوتكم في الرابط أدناه.
```
Footer: `رسالة عبر بروتوكول`

Buttons, in this order:
1. Quick reply: `أعتذر`
2. Quick reply: `إيقاف الرسائل`
3. Visit website (URL, dynamic): `تفاصيل الدعوة`, URL `https://<your address>/a/{{1}}`

### 6. `protocol_event_day`, English (`en`)

Body:
```
Greetings from {{1}}: we look forward to welcoming you today at {{2}} on {{3}} at {{4}}. Your invitation details are at the link below.
```
Footer: `Sent through Protocol`

Buttons, in this order:
1. Quick reply: `Regrets`
2. Quick reply: `Stop messages`
3. Visit website (URL, dynamic): `Invitation details`, URL `https://<your address>/a/{{1}}`

## Things to know

- **Names and languages must match exactly.** The app finds each template by its name and language (`protocol_invitation` + `ar`, and so on). A template renamed at Meta, or submitted as `en_US` instead of `en`, is not recognised and the shared number will not send it.
- **The event day template is written but not sent yet.** Nothing in the app sends `protocol_event_day` today; the app refuses to send it. Submit it with the others if you want it approved and waiting, or leave it out.
- **The answer link is fixed at submission.** The URL button points at the address you submitted. If your copy moves to another address, or you use the shared number on a staging copy too, submit a set of templates with that address.
- **Four buttons show as two.** WhatsApp shows two buttons and puts the rest behind "See all options" when a template has more than three. A template with quick replies and a link button cannot be read on WhatsApp's desktop app, only on the phone (Meta, components page).
- **The number's display name is yours, not an organisation's.** Meta rejects a display name that does not belong to the business that owns the number. Each organisation's name appears inside the message, in `{{1}}`.
- **The footer names Protocol.** If your copy goes by another name, change the footer in `PLATFORM_TEMPLATES` before you submit.

## Why marketing

Meta decides the category from the words. Its own example of a marketing template is an event invitation: "Join us at {{location}} on {{date}} to celebrate with friends and family" (template categorization page). Utility is for messages that follow the person's own action or request and carry no persuasion; an invitation does neither. A template submitted as utility that Meta judges to be marketing is approved as marketing anyway, and repeated wrong categories bring penalties up to restrictions on the whole business. So all six go in as MARKETING, and the price per message is Meta's marketing rate for the guest's country (Meta's pricing page, below).

The app records each shared template message as category `marketing` and each free reply inside the guest's 24 hour window as `service`, so the console's monthly usage can be compared with Meta's bill.

Marketing templates also meet Meta's per-person limit: Meta caps how many marketing messages one person receives from all businesses, and a template over that cap fails with error 131049 for that guest alone. Protocol tells the team, and retries once, at least a day later, while the guest has not answered and the event is still open.

## Meta's rules the wording follows

From Meta's components and template review pages:
- A body cannot start or end with a variable: "The message template cannot start or end with a parameter (dangling parameters are not allowed)." Every body here starts with words and ends with a full stop.
- Variables are numbered `{{1}}` to `{{4}}` in order, with no gaps; no two variables touch.
- Body at most 1024 characters; footer at most 60.
- A button's text is at most 25 characters (the longest here, «الرد وتحديد المقاعد», is 19).
- A URL button has at most one variable, at the end of the URL.
- Quick reply buttons come together before any other button ("Quick Reply, Quick Reply, URL" is valid, "Quick Reply, URL, Quick Reply" is not).
- Every variable needs a sample value at submission (table above).
- A template whose body and footer repeat another template's is rejected as a duplicate. The invitation and the reminder differ in their bodies, so both pass.
- Review takes up to 24 hours. A rejected template can be edited and resubmitted, or appealed (decision within 24 hours; the appeal needs a sample).

## Opt-in

Meta requires that a person opted in to messages from the business, and that the opt-in "clearly state the business's name". In Protocol:
- Before any send, the organisation's sender ticks the consent box: «أؤكد أن [the organisation] حصلت على أرقام هؤلاء الضيوف وعناوينهم بطريقة نظامية، وأنهم يتوقعون التواصل منها بخصوص مناسباتها، ولهم طلب إيقاف الرسائل في أي وقت.» The tick, the user and the time are recorded per event.
- Every message names the organisation in `{{1}}`, and the footer says it comes through Protocol.
- Every template has a «إيقاف الرسائل» / "Stop messages" button. A stop to the shared number stops it for every organisation.

**A known limit.** The guest agreed to hear from the organisation, while the number belongs to whoever runs the copy. Meta's opt-in page leaves the method to the business, and the organisation's name is clear in every message, but that page does not say how it treats one number that sends for several organisations. Ask Meta or your provider before you rely on it.

## Meta's pages

- Template components: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components
- Template review: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review
- Template categorization: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization
- Getting opt-in: https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in
- Pricing: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
- Sending messages (how the app fills the variables and buttons): https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages

Read in December 2026. Meta changes these rules, so check them again before you submit.
