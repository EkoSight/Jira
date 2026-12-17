# WhatsApp chat sync: the plan

Written before the build, on branch `claude/task-management-pwa-62ca7t` from
commit `f770e34`. The user guide is `docs/WHATSAPP_CHAT_SYNC.md`.

## 1. The plain answer for the owner

- **TaskFlow could not do this before this work.** It can be built, but the
  build alone is not enough.
- **On the day this is finished, nothing syncs by itself, and chat sync is
  switched off.** To switch it on, the owner first:
  - saves the staff policy;
  - publishes the customer paragraph;
  - chooses how long chats are kept.

  Then an administrator adds each salesperson's number. From then on, a
  salesperson brings one chat at a time into a lead with WhatsApp's "Export
  chat". Company numbers only, unless the owner allows personal numbers. The
  name and number shown on leads, and the filters, cover only leads whose chats
  were brought in.
- **Only chats with numbers already in TaskFlow as leads or customers are
  kept.** A chat with anyone else is not copied, and no lead is made from it.
  Once the person is added as a lead, automatic sync keeps the chat from that
  day; earlier messages can be brought in with a chat file.
- **Automatic sync of every salesperson's phone needs the company to do this
  first:**
  - move each salesperson's number to the WhatsApp Business app and use it for
    a week or more;
  - open a Meta business account and choose a partner that connects such
    numbers. Ask the partner its fee per number, how many numbers it allows,
    and whether it passes on sent messages and history;
  - each salesperson agrees on their phone;
  - history is imported within 24 hours of connecting, and only once;
  - tell us which partner was chosen. The link to that partner (its sign-up
    step, and its message format if it has its own) is not in this build. It
    is built then.
- **After that, on each such number:**
  - disappearing messages, view-once, live location and broadcast lists stop
    working;
  - WhatsApp Web must be linked again;
  - the app must be opened on the phone at least every 13 days.
- **Even then it is not a complete copy.** Some messages do not arrive:
  - group chats;
  - messages sent from WhatsApp for Windows or a watch;
  - some voice notes and stickers the salesperson sends.
- **Connecting a number this way sends every one-to-one chat on it to Meta's
  servers and the partner**, family and friends included. TaskFlow keeps only
  chats with leads and customers.
  - One exception: when a chat shows no phone number, TaskFlow keeps that
    person's WhatsApp name and the time of the last message, never the words.
    It keeps them for up to 30 days, so the salesperson can say whether it is
    a lead.
  - So this route is for company numbers.
- **The automatic part is written from Meta's documents and has not been tried
  with a real number.** Plan a trial with one phone first.
- **TeleCRM's own way, a Chrome extension, is not built** unless the owner
  says yes in writing:
  - it works only while WhatsApp Web is open on a computer;
  - WhatsApp's terms forbid automated collection;
  - it breaks when WhatsApp changes its page.

**"Tag" is read as:** each lead shows which salesperson, on which of our
numbers, chatted with it, and the lead list can be filtered by either. The
owner confirmed that this is what was meant (no hand-typed tags).

## 2. What exists (checked in the code)

- **Meta Cloud API, one company number.**
  - The service is `server/src/services/sales/comms.js`, and the table is
    `crm_wa_messages` (migration 027).
  - Webhook:
    - `POST /s/whatsapp` is at `server/src/routes/salesPublic.js:78`;
    - `applyWhatsAppWebhook` is at `comms.js:544`, and `applyInbound` at
      `comms.js:563`;
    - `metadata` is never read;
    - an unknown sender becomes a lead (`comms.js:573-578`).
  - The 24-hour window comes from `lastInbound` (`comms.js:404`).
- **JSON body limit:** 1 MB for every route (`server/src/app.js:19`).
- **The share target** has one entry, call recordings:
  - the manifest is built in `server/src/services/branding.js:271`;
  - `receiveShare()` is at `client/public/sw.js:71`.
- **Leads:**
  - one phone each, normalised by `normalizePhone()`
    (`server/src/services/sales/core.js:125`);
  - filters are built in `leadListConditions()` (`leads.js:384`; `wa_optin` at
    `:454`).
- **Broadcast filters** are allow-lists: `FILTER_KEYS` in
  `server/src/services/sales/broadcasts.js:62` and
  `client/src/lib/broadcasts.js:29`. Both are left as they are.
- **Merging:**
  - `merge.js` moves rows that have a foreign key to the merged lead;
  - `LEAD_FIELDS` is at `:25` and `CONTACT_FIELDS` at `:23`.
- **The phone policy** is versioned at `settings.js:338`. Acks are in
  `crm_policy_acks` (migration 036).
- **The privacy notice:**
  - the publish step copies the whole draft
    (`routes/salesPhone.js:289-298`);
  - `noticeDraftChanged()` is at `callingCare.js:76`.
- **The lead page:** the WhatsApp tab draws `WhatsAppPanel`
  (`client/src/components/sales/parts.jsx:507`). It returns early when the
  company number is not connected (`:521`).
- **Report links:** `LINKABLE` is at `client/src/components/sales/SalesWork.jsx:259`.
- **Bug found and fixed in this work:**
  - `leadListConditions()` used `params.length` (`leads.js:436-437`), where
    `params` belongs to `listLeads()`;
  - a Source or Campaign filter threw `ReferenceError` in the lead list, the
    export, saved views and broadcasts.

## 3. Tables (migration 049, additive only)

| Table | What it holds |
|---|---|
| `crm_wa_staff_numbers` | A staff WhatsApp number: number, label, company or personal, Business app or not, state (waiting, on, paused, disconnected, removed). For the official route also: phone number id, account id, token name, connected-at, history state, Meta's connection state. |
| `crm_wa_staff_holders` | Who held a number, from and to dates (company calendar days). |
| `crm_wa_chat_messages` | One synced message: staff number, attributed person, lead, contact, organisation, deal, other party's number, direction, kind, text, file name, own time, route, live, provider id, business-scoped user id, the repeat key parts, removal. |
| `crm_wa_chat_summaries` | Per lead, staff number and attributed person: count, received, sent, first and last time, who wrote last. |
| `crm_wa_chat_imports` | Each chat file brought in: who, when, file name and fingerprint, the name ticked, counts. |
| `crm_wa_dns_entries` | Do-not-sync lists: the company list and each salesperson's list. |
| `crm_wa_user_pairs` | Remembered business-scoped user id to phone number pairs. |
| `crm_wa_chat_links` | Chats to link (no phone number): staff number, user id, display name, last time; or "not a lead". |
| `crm_wa_chat_pending` | An edit or deletion that arrived before its message, for a matched chat. |
| `crm_wa_daily_counts` | Counts only: chats not kept, deliveries for unknown business numbers, messages removed by keep-for. |
| `crm_wa_unknown_numbers` | Business number ids that are not ours or not yet entered: id, display number, count. |
| `crm_wa_chat_reads` | A read of someone else's chat: who, whose, which lead, day. |
| `crm_wa_chat_rate` | Times of chat-file uploads, for the 30-an-hour limit. |

New columns:
- `crm_leads.whatsapp_phone` and `crm_leads.whatsapp_normalized`;
- `account_contacts.whatsapp_normalized`. The migration fills it once from
  `whatsapp`, with `normalizePhone()`'s rule in SQL, and touches only empty
  values.

New timeline types:
- `WHATSAPP_SYNC`: one entry per lead, staff number and day;
- `WHATSAPP_OPENED`;
- `PRIVACY_NOTICE_SHARED`.

Settings live under `crm.sales.whatsapp.chatSync`:
- `enabled`, `keepMonths`, `allowPersonal`, `staffPolicy`,
  `waitingHours`;
- the customer paragraph is `crm.sales.calls.privacyNotice.whatsapp`.

## 4. Behaviour

**Part A, the core.**
- Staff numbers and their holders. "My WhatsApp" for switching on, pausing,
  taking agreement back, the do-not-sync list, chats to link and removing
  one's own chats. These routes are mounted without the check-in guard.
- Matching is a new function. It looks at the main and the WhatsApp number of
  leads and contacts the attributed salesperson may see. Do-not-sync lists
  win.
- On the lead:
  - the WhatsApp tab;
  - chips;
  - one day entry per lead, staff number and day;
  - "Message on WhatsApp" (a `wa.me` link);
  - a live message moves the lead's clocks forwards only. History moves
    nothing.
- Filters: `wa_chat_user`, `wa_chat_number`, `wa_chat_state`, `wa_chat_days`.
- The report.
- The reading rule:
  - the attributed salesperson;
  - the lead's owner;
  - `crm.view.all` or the admin role;
  - `crm.view.team` for their departments.

  Reads of someone else's chat are recorded once a day.
- Keep-for, erasure, own removal, audit.

**Part B, chat files.**
- On a lead, or shared from the phone.
- The browser opens a `.zip` with TaskFlow's own small reader (the browser's
  built-in `DecompressionStream`, no new package). It sends only the first
  `.txt` entry's text.
- The server reads the text tolerantly. It shows a preview, then saves in one
  transaction.

**Part C, the official route.** Switched off until a staff number is given its
phone number id.
- Routing by `metadata.phone_number_id`:
  - a staff number's deliveries never reach the company path;
  - the company number is served exactly as today.
- `account_update` routes by account id.
- A partner address is a secret path, 404 until its secret is set.
- 3 MB on the two webhook addresses only.

**Part D, the Chrome extension.** Built later, at the owner's request, and off
by default (`extensionAllowed`). It is read-only and DOM only. It works with
per-chat grants, strict ids that fail closed, revocable and expiring sign-ins,
and ids marked synced only after the server confirms them. See "The WhatsApp
Web extension" in `docs/WHATSAPP_CHAT_SYNC.md` and `apps/whatsapp-extension/`.
Migration 050 adds its sign-ins, codes and failed-attempt counts.

## 5. Decisions (defaults used)

1. Automatic route: the official one, built and switched off. The extension
   (Part D) came later, also switched off.
2. Numbers: company numbers. Personal numbers are refused unless "Allow
   personal numbers" is on, and then only by chat file.
3. Kept: chats with leads and contacts the salesperson may see.
4. Who reads the words:
   - the salesperson;
   - the lead's owner;
   - team managers, for their departments;
   - people with full CRM view, and the admin role.

   `crm.settings` alone does not.
5. Unknown numbers: nothing stored, no leads made.
6. A live reply from a salesperson counts as the first response and moves New
   to Contacted.
7. History and chat files change nothing on the lead.
8. Photos, documents, voice notes: a kind and a name, nothing stored.
9. Keep-for: must be chosen before switching on; 24 months suggested.
10. "Stop" written to a salesperson: a prompt to record it by hand.
11. A second WhatsApp number on a lead: added. A contact's existing WhatsApp
    field is used for matching.
12. Deleted messages lose their text.
13. Download of chat text: not built.

## 6. Size, for 20 salespeople over a year

Assume 40 messages a day with leads per salesperson, on 300 working days:

| What | Rows | Size |
|---|---|---|
| Messages | 240,000 | about 150 MB with indexes |
| Day entries on timelines | about 90,000 | |
| Summaries | about 40,000 | |

The other new tables stay in the thousands. Keep-for (24 months suggested)
caps the total.
