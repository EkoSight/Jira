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
| `selectors.js` | Every place the extension touches WhatsApp Web's page. |
| `content.js` | Watches the page, shows the badge (with Pause). |
| `background.js` | The only part that talks to TaskFlow; cancels a left chat's requests. |
| `options.html`, `options.js` | Pairing with a one-time code; sign out; pause. |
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

- `npm test`: the row reader, the cache and the sync engine, in Node.
- `tests/e2e.mjs`: the real extension in Chromium, on a stand-in for WhatsApp
  Web, against a local TaskFlow. It needs PostgreSQL. See the header of the
  file for how to run it.

Neither touches the real WhatsApp Web. Before rollout, run the real-phone
checklist in docs/WHATSAPP_CHAT_SYNC.md with two company test phones.
