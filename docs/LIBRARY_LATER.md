# Company library: later phases

Split out of `docs/LIBRARY_PLAN.md` when phase 1 was adopted (17 December
2026). Nothing here is built. Phase 2 needs the owner's answers to questions 10
and 14 to 20 in the plan first.

**TaskFlow keeps no files (the owner's decision, 18 December 2026).** A
document is only a link to where the file lives, opened from there. Uploaded
files, PDF copies, file checks and file serving are dropped from every phase
below, and so are questions 11 to 13.


## Phase 2: outside links

Needs answers 10 and 14 to 20 first. No files: an outside link always leads
to the original.

**Two ways to share outside, and what each can take back**

| | What it is | Can it be taken back? | Can you see who opened it? |
|---|---|---|---|
| **Original link** (phase 1) | the Google, Canva or OneDrive address | only by changing its sharing there | no |
| **Outside link to the original** | a TaskFlow page whose button leads on to the original | the page, yes, at once. Anyone who already went through keeps whatever Google or Canva lets them do. **The dialog says this** | page views, and presses of "Open" |

With no copies kept in TaskFlow, what someone outside has already opened can
be taken back only at Google or Canva, by changing the file's sharing there.
The dialog says so in limited places.

**Making a link:** for whom (a label for you; their email optionally); what
they get (always the original); which version ("always
the current" or "this version only", the latter by default in limited
places); an end date within the space's limit (90 days at most); a passcode
(always in spaces that require it, "send it another way"); an optional email
check ("a check, not proof"); tell me on first open; a note;
a preview; one summary sentence; then the link and passcode **shown once**,
already copied, with Copy, Copy for email, Gmail, WhatsApp and Share….

**Only recognised providers** (Google, Canva, OneDrive/SharePoint, Dropbox)
can be shared outside. Any other web address gets no outside link, so
TaskFlow never becomes a company-branded redirect to an address someone
typed. The page prints the destination's host beside the button.

**A link works only while all of this holds**, checked on every request: the
document is Current and its version not withdrawn; its space and folder are
not archived; the space allows outside links; the maker is active, holds
`library.share.outside` and can still see the document; outside links are not
paused; the Library is on. Otherwise the one "isn't available" page shows.
On My outside links such a row reads "A document you can no longer see", and
Extend and New passcode answer 404.

**When things change:** archiving a document, folder or space, a narrowing
move, a stricter space rule or a narrower audience all list the links still
working, "3 outside links still work. End them now?", and never end or keep
them silently. Withdrawing a version ends its links. Adding a version asks two
questions: "Show v8 to the 2 always-current links?" (No by default in limited
places) and "2 links still show v6: keep, end or move to v8?" (no default).

**What the person outside sees:** a server-rendered page with no scripts and
no tracking, in the space's brand (Soil Doctor for customer-facing spaces, or
a plain Company page). `publicPages.js` `page()` is hard-wired to Soil Doctor,
so the Company brand gets its own small page shell. Outside pages never say
"TaskFlow" and use system fonts, not Google Fonts, so a visitor's address is
never sent to Google. One large button; one "isn't available" page for every
failure; chat previews show the title only for links with no gate and not in
limited places.

**Opening:** the button is a form POST, so link checkers that only follow
links never count as an open.

- For the original, the POST records the open and answers a 200 page with a
  plain **Continue to Google Slides ↗ (docs.google.com)** link to the
  document's stored address, never one taken from the request. A 303 would be
  refused: TaskFlow's public pages set `form-action 'self'`, which Chrome
  applies to redirects after a form, and Google and Canva often redirect on
  to their sign-in hosts. A test checks the page's rules and that the link is
  the stored address.

**Address and logs:** the token (24 random bytes, only its SHA-256 stored)
sits in the path, so nginx's access log would keep it. DEPLOY.md gains
`location ^~ /l/` (and `/api/taskflow/l/`) with a log format that leaves out
`$request_uri`, and the app never logs these paths. The public routes are
mounted in app.js **before** the `/api` CORS middleware, so they send no CORS
headers. A separate, cookie-free host is recommended (question 14).

**Gates:** a 30-minute, path-limited, HttpOnly, Secure, SameSite=Lax cookie,
signed with a key derived from the server secret and tied to the passcode's
version; wrong passcodes counted on the link's row (locked 15 minutes after 5,
until unlocked after 20, with a notice to the maker); the in-memory
per-address limit as well.

**Not meant for me:** two steps, a confirm form carrying a signed one-use
value. It is ignored when the visit looks automatic. It **suspends** the link
and lets the maker decide. On a gated link, before the gate is passed, it only
tells the maker.

**What is recorded:** per event, the time, what happened, device and browser
family, "probably automatic", and a per-link keyed hash of the network
address, in an append-only table with nothing personal. **Only addresses that
passed an email check are kept**, in their own table; a wrong one is a count
on the link. After 12 months the sweep clears those addresses and blanks
`label` and `allowed_emails` on ended links, and records that it did.
"Opened means the button on this page was pressed. It does not prove the
document was read."

**Pause all outside links** (super admins), with a reason. The reason and who
paused are in `library_activity`; settings hold only the on/off and limits.

**Files:** none. TaskFlow keeps no files (decided 18 December 2026).

**Phase 2 tables (the next free number).** The SQL was drafted and tried with
phase 1's (see "Notes on the tables"); it is kept beside this plan as
`052_library_outside_draft.sql`. All of it is additive:

| Change | What it holds |
|---|---|
| `library_spaces` gains `outside_links` (NONE, MANAGERS, ADDERS, VIEWERS; default NONE), `passcode_required` (default on), `default_link_days` and `max_link_days` (1 to 90), `page_brand` (SOIL_DOCTOR or COMPANY, chosen when outside links are switched on) | each space's outside-link rules, as named CHECKs |
| `library_outside_links` | `token_hash` (unique) and a 6-character `prefix`, never the link; `passcode_hash` and its version; `allowed_emails` and a `wrong_emails` count; `expires_at` (always set); tries, locks, `suspended_at`; open counts; `ended_at` with `end_reason` (including WITHDRAWN); `details_cleared_at` |
| `library_link_events` | append-only (the 022 trigger): time, event, device, per-link `network_key`, "likely automatic". Nothing personal |
| `library_link_emails` | only addresses that passed an email check, apart so they can be cleared |

**Phase 2 API, in short.** Signed in: `POST /items/:id/outside-links`
(the only answer that ever holds `url` and `passcode`); `GET /outside-links`
(prefixes only); events; end, end-all, extend, unlock, new passcode;
`PUT /outside/pause`; stricter space rules answer
`409 LINKS_STILL_OPEN` unless `end_links` is sent. Public, before sign-in and
before CORS: `GET /l/:token`, `POST /l/:token/unlock`, `POST /l/:token/open`,
`GET|POST /l/:token/not-for-me`.

**Phase 2 tests:** no answer except creation holds a token or its hash;
passcodes hashed and the lock surviving a restart; every failure the same page;
the public headers, no CORS, no Google Fonts; `/open` only on POST and only to
the stored address; each re-check in "A link works only while" ends access at
once (maker switched off, key removed, document moved to a private folder,
space archived, version withdrawn); no request accepts `file_id`.

## Phase 3: the library where the work is

- **Reminders for dates**, in a **Library** group of `RULES`, built like the
  application-deadline trio, starting in TEST: ends and valid-until (30 and 7
  days before), notice dates, review dates, key dates, and (opt-in) outside
  links ending. One planner for Draft and Current documents; coverable while
  the owner is away; **access checked before every send** with
  `canSeeRecord(user, 'LIBRARY_ITEM', id)`.
- **Titles stay out of Chat and email for limited places** (the one test from
  "Limited places", so a more private folder in an open space counts):
  "A document you look after in Agreements & MOUs ends in 30 days". The bell,
  which re-checks access, shows the title.
- **Key dates** for patents and trademarks, each with its own reminder.
- **The Dates view** (`/library/dates`), with **Make a task** (a general title
  such as "Renewal due: see Library" for limited places, because a task's
  title is seen by everyone who can see the task), **Add to my to-dos** and
  **Remind me**.
- **Links to records** ("Where it's used"), shown only to people who can see
  both the document and the record, with a **Documents** card on those
  records.
- **Send to a colleague** (a bell notice; people who cannot see the space
  cannot be picked), **Check-ups** across the spaces you manage, **drag to
  move** (the same Move rules).
- **"Who opened it"**, only if the owner agrees, and then only for opens
  recorded after it is switched on for a space; the space shows that it is on
  and since when.
- **Additive changes:** `ENTITY_TYPES`, `canSeeRecord` and `recordLabel` gain
  `LIBRARY_ITEM`; `notify()` gains optional `entityType` and `entityId` (the
  columns exist since 037); the bell and alert labels gain the library types.
  The migration (drafted and tried) widens `personal_reminders_entity_type_check`
  with every value 039 allows plus `LIBRARY_ITEM`, adds
  `library_spaces.who_opened_since`, and adds `library_item_dates`,
  `library_item_watchers` and `library_item_links` (ended, never removed).

## Phase 4: around the edges (each optional)

- **Share a link into the Library from an Android phone** (iPhones have no
  share target for installed web apps). The manifest keeps its one share
  target and gains `title`, `text` and `url`; sw.js `receiveShare` sends a
  share with no file whose text is one web address to `/library?add=…`
  (Android's Drive and Canva put the address in `text`). Everything else goes
  where it goes today.
- **Also linked from** (read-only): where a document's address already appears
  in TaskFlow, each shown only through that record's own rule. **Built**
  (docs/LIBRARY.md "Also linked from"): matched by the shared match key, read
  when asked for, nothing stored.
- **Collections:** ~~one outside link for several documents ("Investor
  pack")~~. **Built** as a named group inside TaskFlow instead, since outside
  links (phase 2) were not built (docs/LIBRARY.md "Collections", migration
  053): one space's documents in order, to open, Copy for email, Copy links
  or Share… together. No outside link.
- **Previews** inside the document page through the viewer's own sign-in,
  tried first, because blocked third-party cookies often show a sign-in box.
- **Knowing the Google side.** Three ways, each needing the owner's word:
  - **The Google Picker** in the browser, with each person's own sign-in and
    the `drive.file` scope: picking a file gives its title, type and link at
    once, with no token stored on the server. It needs an OAuth client id. This
    is the first to try;
  - **Title lookups** through fixed oEmbed hosts (YouTube, Loom, Figma, and
    possibly Canva): the server calls a fixed host, with the pasted address
    only as a parameter. That is not fetching a typed address, but it is new
    outgoing traffic;
  - **The Drive sharing check** through one Shared Drive with the existing
    service account as a member (`drive.metadata.readonly`, no domain-wide
    access). Two limits: a service account's address counts as **outside the
    company**, so that Shared Drive must allow outside members, which also
    lets people share its files outside; and it sees only that Shared Drive,
    not people's My Drive, where most files are today. Canva stays "as
    recorded".
- **Copying from the CRM's global shared library**, item by item, by a person.


## Draft SQL (not migrations)

These drafts were tried on a throwaway database together with phase 1's
migration. They are not in `server/src/db/migrations` and are not run. Each
gets the next free number when its phase is built, and its final shape follows
the owner's answers.

### Phase 2 draft

```sql
-- Company library, phase 2 (draft): outside links to the original. Additive
-- only. The final shape follows the owner's answers. Trimmed on 18 December
-- 2026 when files were dropped (TaskFlow keeps no files); not run again since.

ALTER TABLE library_spaces ADD COLUMN IF NOT EXISTS outside_links TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE library_spaces ADD CONSTRAINT library_spaces_outside_links_check
  CHECK (outside_links IN ('NONE', 'MANAGERS', 'ADDERS', 'VIEWERS'));
ALTER TABLE library_spaces ADD COLUMN IF NOT EXISTS passcode_required BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE library_spaces ADD COLUMN IF NOT EXISTS default_link_days INTEGER NOT NULL DEFAULT 14
  CHECK (default_link_days BETWEEN 1 AND 90);
ALTER TABLE library_spaces ADD COLUMN IF NOT EXISTS max_link_days INTEGER NOT NULL DEFAULT 30
  CHECK (max_link_days BETWEEN 1 AND 90);
ALTER TABLE library_spaces ADD COLUMN IF NOT EXISTS page_brand TEXT;    -- chosen when outside links are switched on
ALTER TABLE library_spaces ADD CONSTRAINT library_spaces_page_brand_check
  CHECK (page_brand IN ('SOIL_DOCTOR', 'COMPANY'));

CREATE TABLE IF NOT EXISTS library_outside_links (
  id                SERIAL PRIMARY KEY,
  item_id           INTEGER NOT NULL REFERENCES library_items(id),
  version_id        INTEGER REFERENCES library_versions(id),   -- NULL: always the current version
  label             TEXT,                                      -- for the maker; never shown outside; blanked after the keeping period
  note              TEXT,                                      -- shown on the page
  token_hash        TEXT NOT NULL UNIQUE,                      -- SHA-256; the link itself is never kept
  prefix            TEXT NOT NULL,                             -- first 6 characters, for lists
  passcode_hash     TEXT,                                      -- scrypt; NULL means no passcode
  passcode_version  INTEGER NOT NULL DEFAULT 0,
  allowed_emails    TEXT[] NOT NULL DEFAULT '{}',              -- empty means no email check
  wrong_emails      INTEGER NOT NULL DEFAULT 0,                -- addresses that did not match are counted, not kept
  notify_first_open BOOLEAN NOT NULL DEFAULT TRUE,
  expires_at        TIMESTAMPTZ NOT NULL,
  failed_tries      INTEGER NOT NULL DEFAULT 0,
  locked_until      TIMESTAMPTZ,
  hard_locked_at    TIMESTAMPTZ,
  suspended_at      TIMESTAMPTZ,                               -- "Not meant for me": the maker decides
  opens             INTEGER NOT NULL DEFAULT 0,
  first_opened_at   TIMESTAMPTZ,
  last_opened_at    TIMESTAMPTZ,
  created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at          TIMESTAMPTZ,
  ended_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  end_reason        TEXT,
  details_cleared_at TIMESTAMPTZ,
  CHECK (expires_at > created_at)
);
ALTER TABLE library_outside_links ADD CONSTRAINT library_outside_links_end_reason_check
  CHECK (end_reason IN ('BY_PERSON', 'NOT_FOR_ME', 'ARCHIVED', 'MOVED', 'WITHDRAWN', 'POLICY'));
CREATE INDEX IF NOT EXISTS library_outside_links_item ON library_outside_links (item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS library_outside_links_maker ON library_outside_links (created_by) WHERE ended_at IS NULL;

-- what happened on an outside page; only grows, holds nothing personal
CREATE TABLE IF NOT EXISTS library_link_events (
  id               BIGSERIAL PRIMARY KEY,
  link_id          INTEGER NOT NULL REFERENCES library_outside_links(id),
  at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  event            TEXT NOT NULL,
  device           TEXT,
  network_key      TEXT,                 -- keyed per link; the address itself is never kept
  likely_automatic BOOLEAN NOT NULL DEFAULT FALSE
);
ALTER TABLE library_link_events ADD CONSTRAINT library_link_events_event_check
  CHECK (event IN ('PAGE', 'OPEN', 'GATE_PASSED', 'GATE_FAILED', 'LOCKED', 'NOT_FOR_ME'));
CREATE INDEX IF NOT EXISTS library_link_events_link ON library_link_events (link_id, at DESC);
CREATE TRIGGER library_link_events_append_only
  BEFORE UPDATE OR DELETE ON library_link_events
  FOR EACH ROW EXECUTE PROCEDURE taskflow_append_only();

-- addresses that passed an email check, kept apart so they can be cleared after the keeping period
CREATE TABLE IF NOT EXISTS library_link_emails (
  link_id  INTEGER NOT NULL REFERENCES library_outside_links(id),
  email    TEXT NOT NULL,
  first_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  times    INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (link_id, email)
);
```

### Phase 3 draft

```sql
-- Company library, phase 3 (draft): reminders, key dates and links to records.
-- Additive only: one CHECK widened, keeping every value 039 allows.

ALTER TABLE personal_reminders DROP CONSTRAINT IF EXISTS personal_reminders_entity_type_check;
ALTER TABLE personal_reminders ADD CONSTRAINT personal_reminders_entity_type_check
  CHECK (entity_type IN ('TASK', 'LEAD', 'DEAL', 'APPLICATION', 'MEETING', 'ACCOUNT', 'KEY_RESULT', 'OBJECTIVE', 'PROJECT', 'TODO', 'LIBRARY_ITEM'));

ALTER TABLE library_spaces ADD COLUMN IF NOT EXISTS who_opened_since TIMESTAMPTZ;   -- "Who opened it" counts only opens after this

CREATE TABLE IF NOT EXISTS library_item_dates (
  id          SERIAL PRIMARY KEY,
  item_id     INTEGER NOT NULL REFERENCES library_items(id),
  kind        TEXT NOT NULL,
  due_on      DATE NOT NULL,
  remind_days INTEGER NOT NULL DEFAULT 14 CHECK (remind_days BETWEEN 0 AND 365),
  note        TEXT,
  done_at     TIMESTAMPTZ,
  done_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at    TIMESTAMPTZ
);
ALTER TABLE library_item_dates ADD CONSTRAINT library_item_dates_kind_check
  CHECK (kind IN ('FILING', 'EXAMINATION', 'REPLY_DUE', 'HEARING', 'RENEWAL', 'FEE_DUE', 'OTHER'));

CREATE TABLE IF NOT EXISTS library_item_watchers (
  item_id    INTEGER NOT NULL REFERENCES library_items(id),
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  added_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at   TIMESTAMPTZ,
  PRIMARY KEY (item_id, user_id)
);

CREATE TABLE IF NOT EXISTS library_item_links (
  id          SERIAL PRIMARY KEY,
  item_id     INTEGER NOT NULL REFERENCES library_items(id),
  entity_type TEXT NOT NULL,
  entity_id   INTEGER NOT NULL,
  added_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  added_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at    TIMESTAMPTZ,
  ended_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);
ALTER TABLE library_item_links ADD CONSTRAINT library_item_links_entity_type_check
  CHECK (entity_type IN ('ACCOUNT', 'LEAD', 'DEAL', 'APPLICATION', 'PROJECT', 'OBJECTIVE', 'KEY_RESULT', 'TASK', 'MEETING'));
CREATE UNIQUE INDEX IF NOT EXISTS library_item_links_live ON library_item_links (item_id, entity_type, entity_id) WHERE ended_at IS NULL;
```
