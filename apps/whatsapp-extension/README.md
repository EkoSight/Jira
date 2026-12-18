# TaskFlow for WhatsApp Web

A Chrome extension (Manifest V3) for **WhatsApp chat sync, Part D**. While a
salesperson has a chat open in WhatsApp Web on a computer, it copies that
one-to-one chat into TaskFlow. It only does so when the chat is with a lead or
customer the person may see. How chat sync works as a whole, and how to switch
this on, is in [docs/WHATSAPP_CHAT_SYNC.md](../../docs/WHATSAPP_CHAT_SYNC.md).

> **WhatsApp's terms do not allow automated collection from WhatsApp Web.**
> This extension is built to keep the risk low (read-only, DOM only, one open
> chat, nothing about people who aren't leads leaves the browser). WhatsApp can
> still restrict a number that uses it. Try it on one company number first.

## Status: WhatsApp Web changed its page (December 2026)

WhatsApp Web's message ids no longer contain the chat's number
(`3EB0…` instead of `false_<number>@c.us_3EB0…`), and no WhatsApp id is left
anywhere on the page. This version (1.0.2) therefore still copies nothing: every
chat shows "cannot tell which chat this is". It adds **diagnose mode** to check,
on the real page, whether a chat can be told apart from what the page *shows*:

- the number in the chat header (a contact not saved on the phone), or
- the number in the contact info panel, which the person opens by clicking the
  name at the top (the extension never clicks);
- and whether each message reads as received or sent. The December 2026 page
  no longer has the `message-in` / `message-out` bubbles or tick icons, so 1.0.2
  reads, in this order (selectors version 3):
  - the bubble's tail (`tail-in` / `tail-out`), on the first bubble of a run;
  - the delivery status label (Read, Delivered, Sent, Pending), which only sent
    messages carry (this sign needs WhatsApp Web in English);
  - for a row with neither, the sender name in the message's time line, but
    only when the rendered rows hold exactly two names and each is already tied
    to one side by the signs above. Names are compared in memory and never
    kept, shown or sent.

  Signs of both sides on one message count as a conflict and that message is
  left unread. A quoted message inside a reply is never read for the reply's
  side. Messages still without a side, or without a time, are skipped.

Syncing from the shown number is built only after this check passes with two
company phones (below). Then come remembered identities (only if they can be
kept unambiguous), regular rescans of the open chat, and a health page.

### Diagnose mode

On the extension's page (its icon in Chrome's toolbar), tick **Diagnose mode**.
On WhatsApp Web the badge turns blue and a panel shows what it can read about
the open chat. While it is on, **nothing is sent to TaskFlow** (not even the
"is this a lead?" question), and it works without pairing. The report has no
message text, no names and no message ids; numbers show as their last four
digits. **Copy report** copies it.

### The check, with two company phones (A on WhatsApp Web, B and C)

Use company phones only, never a real lead.

1. Save B in A's phone contacts by name. Leave C unsaved.
2. Open the chat with **B**: copy the report. Click B's name at the top so the
   contact info opens; copy the report again.
3. Open the chat with **C** (unsaved): copy the report.
4. Send and receive a message in each chat; check each one shows the right
   side (received / sent) in "recent".
5. Save **B and C under the same name** (for example "Test"); open each chat
   with its contact info open; copy both reports.
6. Switch quickly between the chats a few times; check the report follows.
7. Send the copied reports to whoever looks after TaskFlow.

It passes when, for every chat, the number read is the right one (last four
digits), it is never read from another chat, every message's side is right,
and when it cannot tell it says so instead of guessing.

## What it does and does not do

- **It reads.** It reads only the messages already rendered in the chat the
  person opened, using a MutationObserver.
- **It never acts.** It never sends, types, clicks, scrolls or opens a chat in
  WhatsApp. It doesn't load or call WhatsApp's own code, and makes no requests
  to WhatsApp.
- **It asks first.** It asks TaskFlow about the chat's number (`/check`)
  before it sends anything. For anyone who isn't a lead, nothing more leaves
  the browser.
- **It reads ids strictly.** It accepts only one-to-one ids of the exact form
  `true|false_<digits>@c.us_<id>`. Groups, broadcasts, channels,
  username-only (`@lid`) chats and any new id format are skipped. A chat whose
  rows name more than one number is not synced at all.
- **One chat at a time.** Opening another chat, pausing, or any doubt about
  which chat is open drops the old chat's queue and cancels its requests. It
  also forgets the old chat's grant, a short-lived permission signed for that
  one number. The server refuses any batch that isn't wholly that number's.
- **It retries until confirmed.** An id is remembered as synced only when the
  server lists it in `settled`, after its transaction committed. Failed
  uploads are retried.
- **Media is never read.** A photo, voice note or document is kept as its kind
  and file name only. One that has no caption has no readable time, so it is
  skipped.
- **It stops when it can't read the page.** If its selectors stop matching the
  page (`selectors.js`, self-checked), the badge says "needs an update" and
  nothing is sent.

## Files

| File | What it is |
| --- | --- |
| `manifest.json` | Permissions: `storage`, `https://web.whatsapp.com/*` and, in the zip TaskFlow hands out, that TaskFlow server's origin. |
| `rows.js` | Reads one message row strictly; identifies the open chat. No DOM. |
| `sync.js` | The sync engine: generations, grants, queue, retries. No DOM or Chrome APIs. |
| `cache.js` | The ids the server confirmed, per chat. |
| `selectors.js` | Every place the extension touches WhatsApp Web's page, with a version number. Also reads the number the page shows (header or contact info) and each message's side. |
| `diagnose.js` | The diagnose report: what can be told about the open chat, with no text, names or whole numbers. |
| `content.js` | Watches the page, shows the badge (with Pause). |
| `background.js` | The only part that talks to TaskFlow; cancels a left chat's requests. |
| `options.html`, `options.js` | Pairing with a one-time code; sign out; pause; diagnose mode. |
| `defaults.js` | TaskFlow's address, filled in when TaskFlow builds the zip. |

## Installing

TaskFlow serves the zip, built for that server: Sales CRM → My WhatsApp →
WhatsApp Web extension → Download.

1. Unzip it.
2. In Chrome, open `chrome://extensions` and switch on Developer mode.
3. Press **Load unpacked** and choose the folder.
4. Make a code in My WhatsApp and type it into the extension.

To update, download the new zip, replace the folder's contents and press the
reload icon on `chrome://extensions`. The server can refuse old versions with
`WA_EXTENSION_MIN_VERSION`.

## Tests

- `npm test`: the row reader, the cache, the sync engine, phone numbers as
  text, id shapes and the diagnose report, in Node.
- `npm run test:page` (`tests/page.e2e.mjs`): the page-reading code in
  Chromium on the stand-in page in WhatsApp Web's late-2026 shapes (header and
  contact info numbers, another name's panel, two numbers, numbers in the chat
  list or in messages, bubble classes and ticks), then the real extension in
  diagnose mode, which must make no request. No TaskFlow server needed.
- `tests/e2e.mjs`: the real extension in Chromium, on a stand-in for WhatsApp
  Web, against a local TaskFlow. It needs PostgreSQL. See the header of the
  file for how to run it.

None of them touches the real WhatsApp Web. Before rollout, run the real-phone
checklist in docs/WHATSAPP_CHAT_SYNC.md with two company test phones.
