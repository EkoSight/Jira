# WhatsApp chat sync

WhatsApp chat sync copies the **one-to-one** WhatsApp chats between a
salesperson's work number and the company's leads and customers into
TaskFlow, onto the lead (or the organization's contact) they are with. It is
**off until an administrator switches it on**, and each salesperson switches
their own number on after reading the staff WhatsApp policy.

The plan, the research behind it and the decisions are in
`docs/WHATSAPP_CHAT_SYNC_PLAN.md`.

## What it does, in short

- **Three ways in.**
  - **Chat file (works today, no outside account).** On the phone, in
    WhatsApp: open the chat → ⋮ → More → Export chat (Without media is
    enough). Share it to TaskFlow, or save it and use **Add a WhatsApp chat**
    on the lead. A `.zip` (with media) is opened in the browser or the
    TaskFlow Android app, and **only the chat text is sent**; photos, voice
    notes and documents never leave the phone.
  - **Automatic (needs Meta or a partner).** A work number that uses the
    WhatsApp Business app can be connected to the WhatsApp Business Platform
    ("coexistence"). Then new messages, the salesperson's replies from the
    phone, and once, up to six months of history, arrive by themselves. This
    is built to Meta's published documentation and **has not been tried with
    a real number**.
  - **WhatsApp Web extension (Part D, off by default).** A Chrome extension
    copies a chat while the salesperson has it open in WhatsApp Web on a
    computer. It only reads what is on screen, and sends a chat only after
    TaskFlow confirms it is with a lead or customer. WhatsApp's terms do not
    allow automated collection, so a number that uses it carries some risk.
    See "The WhatsApp Web extension" below.
- **Only leads and customers.** A chat is kept only when the other person's
  number is a lead's phone or WhatsApp number, or an organization contact's.
  Everyone else is counted (per number, per day), never stored. Group chats,
  status updates, calls and the phone's contacts are never kept. Media is kept
  as its kind and file name only.
- **On the lead:** a **Synced WhatsApp chats** card on the WhatsApp tab,
  grouped by staff number and person, with **Show earlier**; chips in the lead
  list (who chatted, on which number, who wrote last); filters; a report;
  **Message on WhatsApp** (a `wa.me` link). The deal's WhatsApp dialog and the
  organization page show the organization's chats.
- **Nothing else changes.** Synced messages are not calls or follow-ups: the
  agents report, lead scores, "last contacted", follow-ups, automation and
  the WhatsApp opt-out list are untouched. The timeline gets one entry per
  lead, staff number and day ("5 WhatsApp messages with …: 3 received, 2
  sent"), with no words of the chat in it.

## Who can read what

| Who | Sees |
|---|---|
| The salesperson the message is attributed to | the words |
| The lead's (or organization's) owner | the words |
| Managers with team view, for their departments | the words |
| Full CRM view (`crm.view.all`) or the admin role | the words |
| Anyone else who can open the lead | who, which number, how many messages and when; **never the words** |

- Every time someone opens chats attributed to someone else, it is recorded
  (once a day per reader, lead and person) in the audit log. No words go into
  the audit log.
- A **personal number** shows as its last four digits (`…1234`) except to its
  holder and the admin role.
- Messages before the first holder's "from" date are attributed to "an
  earlier holder of the number".

## Set-up for an administrator

Sales CRM → Settings → **WhatsApp chat sync** (direct link:
`/sales?tab=settings&section=wa_chat`):

1. **Staff WhatsApp policy** (English required, Hindi optional). "Use the
   suggested text" fills a draft, which is not legal advice. Changing the
   words makes a new version: each salesperson's number stops storing until
   they read and tick the new one.
2. **How long chats are kept** (months; 24 suggested, 120 at most). Older
   messages are removed by the sales worker every pass.
3. **The customer paragraph.** In the privacy notice settings, the WhatsApp
   paragraph is its own field, empty by default ("Use the suggested text"
   offers wording). Save it, then **publish** the notice. The public privacy
   page shows the paragraph only while chat sync is on.
4. **Switch it on.** It refuses until 1–3 are done and says which is missing.
5. **WhatsApp numbers.** Add each salesperson's work number: the person
   (their profile phone and their phones' SIM numbers are suggested), a
   label, company or personal (personal only when "Allow personal numbers"
   is ticked), whether the phone uses WhatsApp Business, and the date from
   which the number is theirs. The number waits until the salesperson
   switches it on in **My WhatsApp**. Hand over, pause and remove are on the
   same page; removing keeps the chats already copied with their leads.
6. **Company do-not-sync list.** Numbers whose chats are never copied, with
   "also remove chats already copied".

### Automatic sync (Part C), for each connected number

Built to Meta's documentation only; switched off unless all of this is done.

1. With Meta (or a partner), onboard the number to the WhatsApp Business
   Platform **with coexistence** (the salesperson keeps using WhatsApp
   Business on the phone). Subscribe the app to the webhook fields
   `messages`, `smb_message_echoes`, `history`, `account_update` (and
   `smb_app_state_sync`, which TaskFlow ignores: it carries the phone's
   contacts).
2. Point the webhook at the address the company number already uses:
   `https://<server>/api/taskflow/s/whatsapp` (same verify token and app
   secret). A partner that forwards deliveries instead uses
   `https://<server>/api/taskflow/s/whatsapp/partner/<secret>`, with the
   secret set in `WHATSAPP_CHAT_SYNC_PARTNER_SECRET` on the server (any long
   random text; the address answers 404 while it is empty).
3. On the number in TaskFlow, **Official route**: the phone number id, the
   WhatsApp Business account id, the time it was connected (as entered), and,
   only where TaskFlow holds the number's access token, the **name** of the
   server setting that holds it (for example `WHATSAPP_STAFF_TOKEN_1`). The
   token itself is set on the server, never typed into TaskFlow, and no
   screen or API ever shows it. Tick "the partner imports the history" if
   they do.
4. **Import history** (once, within 24 hours of connecting, only with a token
   name): TaskFlow asks Meta for the history; the salesperson must accept on
   the phone. Up to six months arrive in parts; the number page shows the
   progress. Declined on the phone is shown as such.
5. Once **any** staff number is set up, the company number's own messages
   keep working **only while `WHATSAPP_PHONE_NUMBER_ID` is set**: deliveries
   are routed by phone number id, and an id that is neither the company's nor
   a staff number's is counted under "unknown business numbers" and not
   stored.
6. **The 13-day rule:** the salesperson must open WhatsApp Business on the
   phone at least every 13 days, or Meta disconnects the number. A
   disconnection (or reconnection) arrives as an account update; TaskFlow
   marks the number and tells the holder and the CRM settings people.

Chats from a username-only WhatsApp user (no phone number in the delivery)
wait in the salesperson's **Chats to link** on My WhatsApp, for at most 30
days: link to a lead or contact, or **Not a lead** (its name and time are
removed at once; Undo offers it again). This and confirming a name in a chat
file are the only two places where a person, not TaskFlow, decides that a
chat belongs to a lead.

## The WhatsApp Web extension (Part D)

> **Status (December 2026): copying again from 1.1.0.** WhatsApp Web no
> longer shows the chat's number in its message ids. From 1.1.0 the extension
> reads the number the page shows:
> - for a contact not saved on the phone, the chat header;
> - for a saved contact, its contact info, which you open once by clicking the
>   name at the top of the chat. The name is then remembered.
>
> Versions before 1.1.0 copy nothing. Set `WA_EXTENSION_MIN_VERSION=1.1.0` to
> sign them out. Diagnose mode (on the extension's page) shows what it can
> read, and sends nothing.
>
> **2.2 (December 2026): every chat can become a lead.** With "Create a lead
> for every WhatsApp chat" on, no chat is treated as personal: saved contacts
> and chats the salesperson started become leads too, including chats read by
> "Load older messages" (which stays on the extension's own page). When several
> leads share a number, a chat stays on the lead that holds it; "Fetch WhatsApp
> chat" on another of them moves it there.

> **2.1 (December 2026): "Fetch WhatsApp chat".** With "Read all chats" on, a
> lead page has a button that asks the salesperson's own extension to copy that
> lead's chat from the last 30 days now, and shows the result (copied, not found,
> no number shown, not a lead, and so on). `POST /sales/leads/:id/wa-chats/fetch`
> queues it in memory; the extension takes it with `GET /wa-extension/fetches`
> and answers `POST /wa-extension/fetches/:id/done` with counts and one reason.
> See the extension README.

> **2.0 (December 2026): "Read all chats", off by default.** With this second
> switch the extension reads WhatsApp Web's in-page data through the
> open-source WA-JS library, as TeleCRM's extension does: a lead's new messages
> are copied without opening the chat, older messages can be loaded for up to
> 30 days, and (a third switch) any chat whose number TaskFlow does not have
> becomes a lead (2.2: saved contacts and chats where only the salesperson
> wrote too; do-not-sync and own numbers never). The same `/check` and `/messages` rules apply; only
> leads' chats leave the browser. It is against WhatsApp's terms and riskier
> than the read-only mode, and if WhatsApp Web changes it falls back to the
> open chat. Details: `apps/whatsapp-extension/README.md`.

This is the same approach as TeleCRM's WhatsApp CRM extension, built to keep
the risk as low as possible. The code and its own notes are in
`apps/whatsapp-extension/`.

**Before switching it on:** WhatsApp's terms do not allow automated
collection from WhatsApp Web. The extension never sends, clicks, types or
scrolls, and it reads only the chat the person has open. Even so, WhatsApp
could restrict a number that uses it. Use it on company numbers, and try it on
one first.

**For an administrator:**

1. Sales CRM → Settings → WhatsApp chat sync: tick **Allow the WhatsApp Web
   extension**, then save.
2. The **WhatsApp Web extension sign-ins** card lists each paired browser, with
   **End** to sign one out at once.
3. Unticking the box signs every browser out at once.
4. To refuse an old version of the extension, set `WA_EXTENSION_MIN_VERSION`
   on the server (for example `1.1.0`, the first version that reads today's
   WhatsApp Web).
5. 2.0 only: under the extension switch, tick **Read all chats, TeleCRM-style**
   (and, if wanted, **Create leads from new WhatsApp enquiries**), then save.
   Salespeople open the extension's page once (or wait up to 10 minutes) and
   reload WhatsApp Web. Unticking it takes WA-JS out of the page from the next
   load, and the extension stops using it within 10 minutes. Use version 2.0.0 or later
   (`WA_EXTENSION_MIN_VERSION=2.0.0` signs older ones out).

**For a salesperson:** in My WhatsApp, the **WhatsApp Web extension** card
(shown once your number is on):

1. **Download the extension.** The zip is made for this TaskFlow server.
2. Unzip it. In Chrome, open `chrome://extensions`, switch on Developer mode,
   press **Load unpacked** and choose the folder.
3. Press **Connect WhatsApp Web extension** and type the code into the
   extension (its icon in the toolbar). The code works once, for 10 minutes.
4. Open WhatsApp Web. A small TaskFlow badge at the bottom right says what it
   is doing, and has a **Pause** button.
5. For a contact saved on your phone, the badge says "open the contact info
   once". Click the name at the top of the chat. Once the contact info shows
   the number, the chat is copied, and the next time it is known with the
   contact info closed. If two contacts share a name, open the contact info
   each time, or better, save them under distinct names.
6. The extension's page shows **How syncing is going**: when something was
   last copied, what is waiting, retries, and messages not copied and why.

**How it keeps chats apart and safe:**

- **Only leads.** When a chat opens, the extension asks TaskFlow about that
  one number.
  - If it isn't a lead or customer you may see, nothing more leaves the
    browser. The chat is only counted, as for automatic sync.
  - If it is, TaskFlow gives a short-lived grant (30 minutes) signed for this
    browser and this number only.
- **One chat at a time.** Opening another chat, pausing, or any doubt about
  which chat is open drops the old chat's queue, cancels its uploads and
  forgets its grant. The server refuses a whole batch unless the grant, the
  chat number, and every message's own number and message id all name the
  same chat. Nothing of a refused batch is stored.
- **Which chat it is, from what the page shows.**
  - The number comes from the chat header (an unsaved contact) or from the
    contact info you opened (a saved one), never from a guess.
  - A saved contact's name is remembered with its number, in this browser
    only, and deleted on sign-out. A name the contact info once showed with
    another number, or that the chat list shows twice, is never remembered.
  - The one limit: two contacts saved under exactly the same name, where the
    contact info was opened for only one of them and the chat list never
    showed both. A chat with the other one would be copied to the first one's
    lead. Save contacts under distinct names.
  - A chat counts as the same chat only while its pane, header and rows stay;
    anything else is a new chat, and its number is worked out again first.
- **It reads strictly, or stops.**
  - Received or sent is read from the bubble's tail or the delivery status
    (WhatsApp Web in English); a message where that is unsure is not sent.
  - Groups, broadcasts, channels, chats with no phone number (`@lid`), albums
    and any other id format are skipped.
  - When the chat cannot be told for sure, the badge says "cannot tell which
    chat this is" and nothing is sent.
  - When WhatsApp Web's page changes so the extension cannot find its parts,
    the badge says "needs an update" and nothing is sent.
- **Confirmed or retried.**
  - A message counts as synced in the browser only after TaskFlow confirms it
    saved it.
  - A failed upload, or one whose answer was lost, is retried (2 seconds,
    doubling up to a minute), at once when the browser is back online.
  - The open chat is rescanned every 12 seconds, so a missed message is sent,
    and a reloaded page sends only what was not confirmed.
  - Sending something twice is harmless: TaskFlow matches it, also against
    chat files.
- **The sign-in:**
  - A pairing code is single use and lasts 10 minutes.
  - Five wrong tries end a code, and too many wrong codes from one address are
    refused for an hour. Each person can make five codes an hour.
  - A sign-in lasts 30 days, or 7 days unused.
  - It ends at once when the number is paused, handed over or removed, its
    agreement is taken back, the person is deactivated, or chat sync or the
    extension is switched off. Every call checks all of this again.
  - After a pause, switch the number on and pair again.
- **What it does not copy:**
  - chats you never open on the computer;
  - messages that are only on the phone;
  - photos, voice notes and files without a caption (WhatsApp Web shows no
    readable time for them);
  - chats with people who show no phone number;
  - a number that already syncs automatically (it doesn't need the
    extension).

  Messages already on screen when a chat opens are kept like history: they
  move none of the lead's clocks. Messages that arrive while it is open are
  kept as live.

## For a salesperson

**My WhatsApp** (a Sales CRM tab, and under Settings → My WhatsApp, which
opens before the day's check-in, so pausing and removing always work):

- Read the policy and tick it to switch your number on. Pause any time.
  Withdrawing your agreement asks whether to keep or remove the chats
  already copied.
- Your own **do-not-sync** list: numbers whose chats are never copied, with
  "also remove chats already copied".
- **Chats to link** (automatic sync only).
- The chats attributed to you, with **Remove**, even on a lead you can no
  longer open.
- How many chats were not kept today (with people who are not leads).

**Bringing a chat in:** on the lead → WhatsApp → **Add a WhatsApp chat**, or
share the export from WhatsApp to TaskFlow (installed app on Android, or the
TaskFlow Android app) and pick the lead. The preview asks which name in the
file is you, and, when the file shows a name rather than a number, asks you
to confirm it is the same person as the lead. Nothing is saved before you
press Save; a shared file is held on the phone at most an hour and removed on
save, cancel or sign-out. Bringing the same chat in again adds only what is
new. On an iPhone, save the export to Files and use **Add a WhatsApp chat**.

Help text worth knowing:

- A chat with **Advanced Chat Privacy** on cannot be exported.
- View-once and disappearing messages are not in an export.
- Times are read in the company calendar's time zone. A file exported on a
  phone set to another time zone, a message edited between two imports, or a
  message that also came by automatic sync when the two times fall in
  different minutes, can appear twice. **Against an earlier file the repeat
  check is exact; against an automatic copy it is a best match** (same
  number, person, direction, minute and text).
- At most 30 chat files an hour per person, 5 MB of chat text each.

## Privacy rules (as built)

- Off by default; three gates before it can be switched on; each salesperson
  switches on their own number after ticking the current policy version.
- Only lead and customer chats are stored; others are counted only. Nothing
  is stored or counted while chat sync, the number or its holder is off,
  paused, disconnected or removed.
- Words only for the reading rule above; reads of others' chats recorded.
- Kept for the set number of months, then removed by the sales worker.
- **Erase** (admin role): on a lead or an organization contact, with a reason
  and optionally "never copy again" (adds the number to the company
  do-not-sync list). Audited without words or full numbers.
- A salesperson removes their own chats. When a person is deactivated, their
  company numbers are paused and their personal numbers stop syncing.
- Webhook bodies are never logged. The history request is the only call
  TaskFlow makes to Meta for chat sync (`POST /<phone number id>/smb_app_data`).

## What was tested, and what was not

Tested here (automated, with made-up people and numbers, and stand-in Meta
deliveries):

- server: `server/tests/waChatSync.test.js` (17 tests: settings gates,
  numbers, policy, chat files in many formats, matching, reading rule, chips,
  filters, report, merge, privacy, retention) and
  `server/tests/waChatSyncWebhook.test.js` (14 tests: routing, live and
  history deliveries, echoes, edits and deletions in either order, chats to
  link, account updates, the partner address, 3 MB bodies, nothing stored
  while off, the share target in the manifest);
- client: `client/tests/waChat.test.js` (the zip reader, grouping, labels,
  the hour-long hold);
- Android: `ChatTextTest` (the chat text reader, run on the JVM; the rest of
  the Android change was not compiled here, as there is no Android SDK);
- a browser walk-through on a copy with made-up people, at desktop and phone
  width, light and dark, with axe (WCAG 2.1 A and AA): the settings card and
  numbers, the lead list with chips and a chat filter, the report, My
  WhatsApp (also under Settings), a lead's chats for the salesperson, the
  owner and a viewer (who sees no words), a chat file brought in from a .zip
  end to end (nothing is sent before Preview), a shared chat on "Which lead is
  this chat with?", a stand-in delivery for a connected number, pause, the
  do-not-sync list, not a lead and undo, and erase. The `wa.me` link's
  address was read, never opened. No request went to Meta. The only axe
  findings left are in dark mode and come from colours the whole app already
  uses (muted text on raised surfaces, 4.45:1; the green badge, 3.9:1).

Part D, the WhatsApp Web extension:

- server: `server/tests/waChatSyncExtension.test.js` (10 tests). It covers:
  - the gates;
  - codes and pairing (single use, expiry, five wrong tries, the per-address
    limit);
  - `/check`;
  - storing and `settled`;
  - repeats, and a chat file after the extension;
  - a batch with another chat's number, mixed items, odd ids, a forged,
    expired or foreign grant: all refused, nothing stored;
  - do-not-sync;
  - a failed transaction (no `settled`);
  - every way a sign-in ends;
  - versions, the rate limit, sign-ins for people, the zip;
- extension: `apps/whatsapp-extension/tests/sync.test.js` (14 tests). It
  covers the strict id and time reader, identifying the chat, the
  confirmed-only cache, and the engine. The engine tests are: a switch
  mid-upload (cancelled, never marked synced, nothing of the old chat in the
  new one's batch), retries with backoff, partial confirmation, signed out,
  outdated, a stale grant, and pause;
- `apps/whatsapp-extension/tests/e2e.mjs`: the real extension, loaded
  unpacked in Chromium, on a stand-in for WhatsApp Web, against a local
  TaskFlow. It checks:
  - pairing;
  - a lead's chat copied, then a live message;
  - a stranger's chat never sent;
  - switching chats mid-way leaks nothing;
  - an unreadable page stops it;
  - pausing the number signs it out.

  No request went to WhatsApp.

**Not tested, and cannot be here:** the extension on the real WhatsApp Web
with a logged-in number (its selectors are written against WhatsApp Web's
current page and must be checked there first, between two company test
phones); sharing from WhatsApp on a real phone;
the Android manifest change and the native share code on a device; real
export files from many phones and languages; Meta, a partner and real
numbers (the automatic route is built to Meta's documentation only).

### Real-phone checklist

On an Android phone and an iPhone, first in English and then with the phone
set to Hindi, between two **company test phones** (never a real lead):

1. Switch chat sync on in a test copy; add both test numbers; switch one on in
   My WhatsApp.
2. Make a test lead with the other test phone's number.
3. Exchange a few messages, a photo and a voice note.
4. Export the chat (without media, then with media); share it to TaskFlow
   (Android: the installed app and the TaskFlow Android app); on the iPhone,
   save to Files and use Add a WhatsApp chat.
5. Check the preview: names, times (in the company time zone), counts, Hindi
   and emoji; save; bring it in again and see "already" counts.
6. Check a colleague without the right to read sees no words.
7. With the extension allowed: on a computer, pair the WhatsApp Web extension
   with the first test number. Open the chat with the test lead in WhatsApp
   Web and check the badge says "synced". Then check that the messages
   (including emoji and Hindi) appear on the lead as "WhatsApp Web". Send one
   more message from the other phone and see it arrive. Open a chat with a
   number that is not a lead and check that nothing appears. Open a group and
   check that the badge says it cannot tell the chat. Pause the number and
   check that the badge says it is signed out.
8. Remove the chats from My WhatsApp; remove the numbers.

## Switching off

Sales CRM → Settings → WhatsApp chat sync → untick "WhatsApp chat sync is
on" → Save chat sync settings. Nothing more is stored or
counted; chats already copied stay (and are still removed at their
keep-for time). To remove them too, erase per lead, or have each salesperson
remove theirs.

## Going back to the previous release

1. **Remove each staff number at Meta or the partner** (disconnect the
   WhatsApp Business Platform from the phone), so no deliveries keep
   arriving.
2. Switch chat sync off.
3. Deploy the previous release. Migration 049 only added tables and columns;
   they stay and are not used. The company number's WhatsApp keeps working.

## For the owner, in plain words

**With Meta or a partner** (only for automatic sync):

1. Choose a partner (a Meta Business Solution Provider that supports
   "coexistence") or use Meta directly.
2. For each salesperson's work phone: it must use **WhatsApp Business**, not
   plain WhatsApp, and be onboarded with coexistence.
3. Give TaskFlow's administrator the phone number id and business account id
   for each, and decide who imports the history.

**Questions to ask the partner:**

- Do you support coexistence numbers, echoes (`smb_message_echoes`) and the
  history import? Who sends the history request, you or us?
- Will you forward webhooks to our address, or must we subscribe our own app?
- What do you keep of the messages, where, and for how long? Is there a data
  processing agreement?
- What do you charge per number, and for inbound messages?

**What a lawyer still has to confirm:** the staff WhatsApp policy and its
Hindi text; the customer paragraph in the privacy notice; whether copying
staff chats with customers needs anything more under India's DPDP Act and its
rules (notice, purpose, keep-for time); the keep-for period; how a customer's
request to erase is handled.
