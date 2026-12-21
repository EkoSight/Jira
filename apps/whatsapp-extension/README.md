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

## 2.0: "Read all chats" (TeleCRM-style, off unless an administrator switches it on)

By default the extension copies only the chat that is open (below). With
**Read all chats** on (Sales CRM settings, under "Allow the WhatsApp Web
extension"), it reads WhatsApp Web's own in-page data the way TeleCRM's
extension does, so a lead's new messages are copied **without opening the
chat**, and older messages can be loaded for up to 30 days.

> **Higher risk.** This reads WhatsApp Web's internal code, which WhatsApp's
> terms forbid. The chance of a number being restricted is higher than in the
> read-only mode, and it can stop working whenever WhatsApp updates WhatsApp
> Web. It reads every chat inside the browser, though only leads' chats leave it.

Four layers, each replaceable:

1. **WA-JS** (`vendor/wa-js.js`, [@wppconnect/wa-js](https://github.com/wppconnect-team/wa-js)
   4.8.6, Apache-2.0, pinned, see `vendor/README.md`). It is the only code that
   touches WhatsApp's modules. The background worker puts it into WhatsApp Web's
   page (with `wa-config.js` before it and `wa-adapter.js` after it) **only while
   TaskFlow says the switch is on**, from the next page load; signing out or
   switching off takes it out again. `wa-config.js` switches off WA-JS's Google
   Analytics, its device name and its live-location checks.
2. **The adapter** (`wa-adapter.js`, in the page). It uses only WA-JS's read
   side, all listed in its `NEEDS` table: wait until ready, `chat.new_message`,
   `chat.list`, `chat.getMessages`, `contact.get` and `contact.getPnLidEntry`
   (a "lid" chat's phone number). It never calls anything that sends, opens a
   chat, marks as read, deletes, archives or blocks. It turns each message into
   TaskFlow's own record (number, id, side, exact time, kind, text or caption,
   file name, deleted, edited, new) and skips groups, broadcasts, status updates,
   channels, system notices, reactions and lid chats with no phone number. It
   hands records to the extension over `window.postMessage`, on a random channel
   the extension names afresh on every page load; the extension checks every
   record strictly.
3. **The existing TaskFlow path** (`allchats.js`). Per chat: `/check` first (lead
   matching, visibility, do-not-sync, own number, a grant for that one number),
   then `/messages` with `web:<number>:<id>` ids, the same ids the open-chat mode
   makes, so the two never double up. `settled`-only confirmation, the shared
   confirmed-ids cache, jittered retries per chat, one chat at a time, under 500
   messages a minute. A chat that is not a lead's is asked about once per 30
   minutes and never sent; a do-not-sync number or one's own number is not asked
   about again until the page reloads. `live` only for a new message under 5
   minutes old.
4. **Falling back.** While all-chats mode runs, the open-chat reading is idle.
   When the adapter says WA-JS is incompatible (a needed function is missing, or
   it is not ready within a minute), or goes quiet for 2 minutes (it reports
   every 30 s), the extension goes back to reading the open chat at once; the
   badge adds "reading one chat at a time" and the health section shows why.
   When WA-JS works again, all-chats mode comes back.

**New leads (a second switch, "Create a lead for every WhatsApp chat", 2.2).**
Any one-to-one chat becomes a new unclassified lead, owned by the salesperson,
when: the switch is on; the person may add leads; the number is not on a
do-not-sync list and is not their own; and no lead or customer contact anywhere
in TaskFlow has the number. Saved contacts count, and so do chats where only
the salesperson wrote (2.0 and 2.1 skipped both). Chats read by "Load older
messages" and the catch-up become leads the same way. The lead is named with
the phone's saved name, else the WhatsApp profile name, else `WhatsApp
<number>`, and is audited (`WA_EXTENSION_LEAD_CREATED`). The open-chat mode
never makes leads. To keep a personal chat out, put the number on the
do-not-sync list in My WhatsApp.

**Several leads with one number.** A chat is stored on one lead: the one that
already holds it, else the lead with the number as its main phone, then open,
then newest. "Fetch WhatsApp chat" pressed on another of them moves that
salesperson's chat to the lead it was pressed on (audited `WA_CHAT_MOVED`), and
new messages follow it there.

**Older messages.** On the extension's page, "Load older messages" with From and
To (at most 30 days back). It goes through the chats with activity in that
range, one at a time, a page of 50 at a time with pauses, never opening one;
messages with leads are copied as not live, so no CRM clock moves. After a page
reload it also catches up from when it last ran (at most 7 days back).

**"Fetch WhatsApp chat" on a lead (2.1).** For a lead added after its chat
began, or any chat that did not come in. On the lead page, beside "Message on
WhatsApp" (shown while "Read all chats" is on), the button asks the person's
own signed-in extension for that lead's chat. The extension asks TaskFlow for
requests every 20 seconds, and at once when the WhatsApp Web tab gets focus.
It finds the chat by the lead's phone or WhatsApp number (also chats that
WhatsApp Web keeps under a hidden id, once it can resolve their number), forgets
any earlier "not a lead" answer for it, and reads its last 30 days whatever the
chat's last activity. Then it sends them through the usual check, as not live.
The lead page shows one line:

| Result | Meaning |
| --- | --- |
| Copied N new messages | Done. |
| Nothing new | The chat was found; all of it was in TaskFlow already, and is shown on this lead. |
| No chat with this number | WhatsApp Web has no one-to-one chat with the lead's numbers. |
| No chat found by number | Some chats hide their number; open the chat once on WhatsApp Web and try again. |
| Not counted as yours | TaskFlow's check said it is not your lead (number or visibility). |
| Do-not-sync / your own number | Never copied. |
| Not reading all chats | The tab is in open-chat mode; reload WhatsApp Web. |
| Busy / could not finish | It was loading older messages, or failed; try again in a minute. |
| Did not pick this up | No answer within 15 minutes: WhatsApp Web was closed or on another computer. |

Requests are kept in server memory only (15 minutes waiting, an hour shown),
with the numbers dropped once answered. Nothing is clicked or opened.

**What it can't do.** It works only while WhatsApp Web is open in Chrome on a
computer, signed in. It doesn't fetch media. A WhatsApp Web update can break
WA-JS until a new WA-JS version is vendored (it then falls back to the open
chat). Messages edited or deleted after they were copied are not updated.
A server restart forgets waiting fetch requests: press the button again.

## How it knows which chat is open (1.1.0, WhatsApp Web since December 2026)

WhatsApp Web's message ids no longer contain the chat's number (`3EB0…`
instead of `false_<number>@c.us_3EB0…`). From 1.1.0 the extension reads the
number from what the page **shows**:

1. **A contact not saved on the phone:** the chat header shows the number.
   That chat is synced straight away.
2. **A saved contact (or a business that shows a name):** the number is shown
   only in the contact info, which the person opens by clicking the name at
   the top of the chat (the extension never clicks). While the contact info is
   open and shows exactly one number next to that name, the chat is synced,
   and the name is **remembered** with that number. Later the chat is known
   with the contact info closed. The badge asks for this: "open the contact
   info once".
3. **A name is never remembered** when it could be two people:
   - the contact info once showed another number for it, or
   - the chat list shows that exact name more than once.

   Such a name is marked ambiguous for good. Its chats sync only while the
   contact info is open, and the badge says "two contacts share this name".
   Whenever the contact info is open, its number wins over what was
   remembered, and a different number marks the name ambiguous.
4. **Remembered names stay in this browser**, per paired number. They are
   never sent, logged or shown in the health report, and they are deleted on
   sign-out or a new pairing.
5. **Telling one chat from the next:** a chat stays the same chat only while
   the chat pane, its header and its rows stay the same. When none of the rows
   from the last look are still shown, it counts as another chat (this catches
   two chats under the same name). The extension then works out the number
   again before anything is sent.

**The limit of remembering by name.** Say two contacts are saved under exactly
the same name, the contact info was opened for only one of them, and the chat
list never shows both names at once. Then a chat with the other one is taken
for the remembered number, and its messages are copied to that lead. Save
contacts under distinct names, or open the contact info once in each chat.

**Received or sent** is read, in this order (selectors version 3):
- the bubble's tail (`tail-in` / `tail-out`), on the first bubble of a run;
- the delivery status label (Read, Delivered, Sent, Pending), which only sent
  messages carry (this sign needs WhatsApp Web in English);
- for a row with neither, the sender name in the message's time line, but only
  when the rendered rows hold exactly two names and each is already tied to one
  side by the signs above. Names are compared in memory and never kept, shown
  or sent.

Signs of both sides on one message count as a conflict, and that message is
not sent. A quoted message inside a reply is never read for the reply's side.
Messages still without a side, or without a time (mostly photos, voice notes
and files without a caption), are skipped and counted in the health report.

Messages are sent as `web:<chat number>:<message id>` with their side. The
server checks that the number is the one TaskFlow allowed, and that the side is
INBOUND or OUTBOUND.

## Reliability

- **Rescans.** Every 12 seconds, and when the tab comes back into view, the
  open chat's rows are offered again. Anything that was missed, or sent but
  not confirmed, is sent. Rows the server already confirmed are not.
- **Confirmed only.** An id counts as synced only when the server lists it in
  `settled`, after the commit. An answer that is lost, or that confirms
  nothing, leaves the rows queued. They are sent again later, and the server,
  which knows the id, only confirms them, so nothing is stored twice.
- **Retries.** Retries back off from 2 to 60 seconds, give or take a fifth,
  and go at once when the browser is back online or the tab is shown again.
- **Reloads.** After a page reload, only what the server has not confirmed is
  sent. The confirmed ids are kept in the browser for 60 days.
- **Live messages.** A message counts as live (it moves the CRM clocks) only
  when it appeared while the chat was open and is less than 5 minutes old.
  What was on screen when the chat opened, rescans, and rows that render
  after a scroll are never live.
- **How syncing is going.** The extension's page shows:
  - when something was last copied;
  - what is waiting to be confirmed, and the retries;
  - messages not copied, and why;
  - chats not known, and why;
  - whether WhatsApp Web could not be read;
  - the versions.

  Counts only: no text, names or numbers.

## Diagnose mode

On the extension's page (its icon in Chrome's toolbar), tick **Diagnose mode**.
On WhatsApp Web the badge turns blue and a panel shows what it can read about
the open chat. While it is on, **nothing is sent to TaskFlow** (not even the
"is this a lead?" question), and it works without pairing. The report has no
message text, no names and no message ids; numbers show as their last four
digits. **Copy report** copies it.

### The check, with two company phones (A on WhatsApp Web, B and C)

Run this before relying on the extension, and again whenever the badge says
"needs an update" or the health report shows many messages without a side.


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
  WhatsApp, and makes no requests to WhatsApp. Unless "Read all chats" is on
  (2.0, above), it doesn't load or call WhatsApp's own code either.
- **It asks first.** It asks TaskFlow about the chat's number (`/check`)
  before it sends anything. For anyone who isn't a lead, nothing more leaves
  the browser.
- **It reads ids strictly.** It accepts the old one-to-one ids
  (`true|false_<digits>@c.us_<id>`) and today's bare ids (letters and digits
  only), these only for a chat whose number the page showed. Groups,
  broadcasts, channels, username-only (`@lid`) chats, albums and any other id
  format are skipped. A chat whose rows name more than one number is not
  synced at all.
- **One chat at a time.** Opening another chat, pausing, or any doubt about
  which chat is open drops the old chat's queue and cancels its requests. It
  also forgets the old chat's grant, a short-lived permission signed for that
  one number. The server refuses any batch that isn't wholly that number's.
- **Media is never read.** A photo, voice note or document is kept as its kind
  and file name only. One that has no caption has no readable time, so it is
  skipped.
- **It stops when it can't read the page.** If its selectors stop matching the
  page (`selectors.js`, self-checked), the badge says "needs an update" and
  nothing is sent.

## Files

| File | What it is |
| --- | --- |
| `manifest.json` | Permissions: `storage`, `scripting` (to put WA-JS into the page only when "Read all chats" is on), `https://web.whatsapp.com/*` and, in the zip TaskFlow hands out, that TaskFlow server's origin. |
| `vendor/wa-js.js`, `vendor/LICENSE`, `vendor/THIRD-PARTY.txt`, `vendor/README.md` | WA-JS 4.8.6, unchanged, with its licences and how to update it (2.0). |
| `wa-config.js` | WA-JS's settings, in the page before it: no analytics, no device name (2.0). |
| `wa-adapter.js` | In the page: WA-JS's messages → TaskFlow's records; history; the readiness check (2.0). |
| `allchats.js` | Syncing every chat from the adapter's records, per chat, through `/check` and `/messages`. No DOM or Chrome APIs (2.0). |
| `rows.js` | Reads one message row strictly; identifies the open chat from old ids. No DOM. |
| `names.js` | Which number the open chat is, from the page; the remembered names. No DOM. |
| `health.js` | The health report (counts only) for the extension's page. |
| `sync.js` | The sync engine: generations, grants, queue, retries. No DOM or Chrome APIs. |
| `cache.js` | The ids the server confirmed, per chat. |
| `selectors.js` | Every place the extension touches WhatsApp Web's page, with a version number. Also reads the number the page shows (header or contact info) and each message's side. |
| `diagnose.js` | The diagnose report: what can be told about the open chat, with no text, names or whole numbers. |
| `content.js` | Watches the page, tells one chat from the next, rescans every 12 s, shows the badge (with Pause); runs all-chats mode while the adapter is ready, and falls back. |
| `background.js` | The only part that talks to TaskFlow; cancels a left chat's requests; registers the WA-JS scripts while "Read all chats" is on. |
| `options.html`, `options.js` | Pairing with a one-time code; sign out; pause; how syncing is going; load older messages; diagnose mode. |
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
`WA_EXTENSION_MIN_VERSION`. Versions before 1.1.0 copy nothing from today's
WhatsApp Web, so `WA_EXTENSION_MIN_VERSION=1.1.0` is a sensible setting; it
signs out older ones with "needs an update". 2.0 asks Chrome for one more
permission (`scripting`); after switching on "Read all chats", reload WhatsApp
Web once.

## Tests

- `npm test`: in Node.
  - 2.0: the adapter against a stand-in WA-JS (kinds, captions, lids, skipped
    groups and notices, readiness and incompatibility, history range and paging,
    no send/open/read calls), record checks, and the all-chats engine (a grant
    per chat, not-a-lead answers kept, new-lead hints, retries, pacing, pause);
  - the row reader (old and bare ids), the cache and the sync engine;
  - remembered names and the chat's identity;
  - jittered retries, back online, a lost answer, a reload;
  - the health report, phone numbers as text, id shapes and the diagnose report.
- `npm run test:page` (`tests/page.e2e.mjs`): the page-reading code in
  Chromium on the stand-in page in WhatsApp Web's late-2026 shapes (header and
  contact info numbers, another name's panel, two numbers, numbers in the chat
  list or in messages, bubble classes and ticks), then the real extension in
  diagnose mode, which must make no request. No TaskFlow server needed.
- `tests/e2e.mjs`: the real extension in Chromium, on a stand-in for WhatsApp
  Web in today's shapes, against a local TaskFlow behind a proxy that can drop
  requests or lose answers. It covers:
  - unsaved and saved contacts, remembering, and two contacts under one name;
  - fast switching, a dropped request and a lost answer, a reload;
  - the health report, a broken page, and signing out.

  It needs PostgreSQL. See the header of the file for how to run it.

None of them touches the real WhatsApp Web. Before rollout, run the real-phone
checklist in docs/WHATSAPP_CHAT_SYNC.md with two company test phones.
