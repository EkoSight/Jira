-- WhatsApp chat sync (docs/WHATSAPP_CHAT_SYNC.md): one-to-one chats between
-- salespeople's WhatsApp numbers and leads or customers, copied onto the lead.
-- Additive only: new tables, and new nullable columns on leads and contacts.
-- Nothing existing is changed, except that contacts' WhatsApp numbers are
-- read once into a new matching column, filling only empty values.

-- ---------------------------------------------------------------- staff numbers

CREATE TABLE IF NOT EXISTS crm_wa_staff_numbers (
  id                  SERIAL PRIMARY KEY,
  number              TEXT NOT NULL,
  number_normalized   TEXT NOT NULL,
  label               TEXT,
  kind                TEXT NOT NULL DEFAULT 'COMPANY' CHECK (kind IN ('COMPANY', 'PERSONAL')),
  business_app        BOOLEAN NOT NULL DEFAULT FALSE,
  state               TEXT NOT NULL DEFAULT 'WAITING' CHECK (state IN ('WAITING', 'ON', 'PAUSED', 'DISCONNECTED', 'REMOVED')),
  state_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- the official route (Business app and Business Platform on one number)
  phone_number_id     TEXT,
  waba_id             TEXT,
  token_env           TEXT,
  connected_at        TIMESTAMPTZ,
  history_by_partner  BOOLEAN NOT NULL DEFAULT FALSE,
  history_state       TEXT NOT NULL DEFAULT 'NOT_ASKED' CHECK (history_state IN ('NOT_ASKED', 'ASKED', 'RECEIVING', 'DONE', 'DECLINED', 'FAILED')),
  history_progress    INTEGER,
  history_asked_at    TIMESTAMPTZ,
  history_error       TEXT,
  meta_state          TEXT CHECK (meta_state IN ('CONNECTED', 'DISCONNECTED')),
  meta_state_reason   TEXT,
  meta_state_at       TIMESTAMPTZ,
  last_message_at     TIMESTAMPTZ,
  created_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_at          TIMESTAMPTZ,
  removed_by          INTEGER REFERENCES users(id) ON DELETE SET NULL
);
-- one active entry per number
CREATE UNIQUE INDEX IF NOT EXISTS crm_wa_staff_numbers_active_idx ON crm_wa_staff_numbers (number_normalized) WHERE state <> 'REMOVED';
CREATE UNIQUE INDEX IF NOT EXISTS crm_wa_staff_numbers_pnid_idx ON crm_wa_staff_numbers (phone_number_id) WHERE phone_number_id IS NOT NULL AND state <> 'REMOVED';
CREATE INDEX IF NOT EXISTS crm_wa_staff_numbers_pnid_any_idx ON crm_wa_staff_numbers (phone_number_id) WHERE phone_number_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_wa_staff_numbers_waba_idx ON crm_wa_staff_numbers (waba_id) WHERE waba_id IS NOT NULL;

-- who held a number: from_date inclusive, to_date exclusive (company calendar days)
CREATE TABLE IF NOT EXISTS crm_wa_staff_holders (
  id                SERIAL PRIMARY KEY,
  staff_number_id   INTEGER NOT NULL REFERENCES crm_wa_staff_numbers(id) ON DELETE CASCADE,
  user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_date         DATE NOT NULL,
  to_date           DATE,
  agreed_at         TIMESTAMPTZ,
  agreed_version    INTEGER,
  withdrawn_at      TIMESTAMPTZ,
  withdrawn_choice  TEXT CHECK (withdrawn_choice IN ('KEEP', 'REMOVE')),
  created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_wa_staff_holders_number_idx ON crm_wa_staff_holders (staff_number_id, from_date);
CREATE INDEX IF NOT EXISTS crm_wa_staff_holders_user_idx ON crm_wa_staff_holders (user_id);

-- ---------------------------------------------------------------- imports of chat files

CREATE TABLE IF NOT EXISTS crm_wa_chat_imports (
  id               SERIAL PRIMARY KEY,
  staff_number_id  INTEGER NOT NULL REFERENCES crm_wa_staff_numbers(id) ON DELETE CASCADE,
  user_id          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  lead_id          INTEGER REFERENCES crm_leads(id) ON DELETE SET NULL,
  file_name        TEXT,
  fingerprint      TEXT NOT NULL,
  own_name         TEXT,
  other_name       TEXT,
  name_ticked      BOOLEAN NOT NULL DEFAULT FALSE,
  other_number     TEXT,
  counts           JSONB NOT NULL DEFAULT '{}'::jsonb,
  first_at         TIMESTAMPTZ,
  last_at          TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_wa_chat_imports_lead_idx ON crm_wa_chat_imports (lead_id, created_at DESC);

-- ---------------------------------------------------------------- synced messages

CREATE TABLE IF NOT EXISTS crm_wa_chat_messages (
  id                   BIGSERIAL PRIMARY KEY,
  staff_number_id      INTEGER NOT NULL REFERENCES crm_wa_staff_numbers(id) ON DELETE CASCADE,
  -- the person who held the number at the message's own time; empty: an earlier holder
  user_id              INTEGER REFERENCES users(id) ON DELETE SET NULL,
  lead_id              INTEGER REFERENCES crm_leads(id) ON DELETE SET NULL,
  contact_id           INTEGER REFERENCES account_contacts(id) ON DELETE SET NULL,
  account_id           INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  opportunity_id       INTEGER REFERENCES opportunities(id) ON DELETE SET NULL,
  other_number         TEXT NOT NULL,
  other_name           TEXT,
  matched_via          TEXT,
  direction            TEXT NOT NULL CHECK (direction IN ('INBOUND', 'OUTBOUND')),
  kind                 TEXT NOT NULL DEFAULT 'TEXT' CHECK (kind IN ('TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO', 'STICKER', 'MEDIA', 'CONTACT', 'LOCATION', 'OTHER')),
  body                 TEXT,
  file_name            TEXT,
  sent_at              TIMESTAMPTZ NOT NULL,
  route                TEXT NOT NULL CHECK (route IN ('FILE', 'WEBHOOK', 'HISTORY', 'EXTENSION')),
  live                 BOOLEAN NOT NULL DEFAULT FALSE,
  provider_message_id  TEXT,
  from_user_id         TEXT,
  import_id            INTEGER REFERENCES crm_wa_chat_imports(id) ON DELETE SET NULL,
  -- the repeat key: staff number, other party, direction, minute, words, place
  minute_at            TIMESTAMPTZ NOT NULL,
  text_hash            TEXT NOT NULL,
  place                INTEGER NOT NULL DEFAULT 0,
  edited_at            TIMESTAMPTZ,
  deleted_at           TIMESTAMPTZ,
  removed_at           TIMESTAMPTZ,
  removed_by           INTEGER REFERENCES users(id) ON DELETE SET NULL,
  removed_reason       TEXT,
  received_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- never the lead in a unique index: a merge moves messages freely
CREATE UNIQUE INDEX IF NOT EXISTS crm_wa_chat_messages_repeat_idx
  ON crm_wa_chat_messages (staff_number_id, other_number, direction, minute_at, text_hash, place);
CREATE UNIQUE INDEX IF NOT EXISTS crm_wa_chat_messages_provider_idx
  ON crm_wa_chat_messages (staff_number_id, provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_wa_chat_messages_lead_idx ON crm_wa_chat_messages (lead_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS crm_wa_chat_messages_party_idx ON crm_wa_chat_messages (staff_number_id, other_number, sent_at);
CREATE INDEX IF NOT EXISTS crm_wa_chat_messages_contact_idx ON crm_wa_chat_messages (contact_id, sent_at DESC) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_wa_chat_messages_account_idx ON crm_wa_chat_messages (account_id, sent_at DESC) WHERE account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_wa_chat_messages_user_idx ON crm_wa_chat_messages (user_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS crm_wa_chat_messages_time_idx ON crm_wa_chat_messages (sent_at);

-- per lead, staff number and attributed person: what the chips and filters read
CREATE TABLE IF NOT EXISTS crm_wa_chat_summaries (
  id                SERIAL PRIMARY KEY,
  lead_id           INTEGER NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  staff_number_id   INTEGER NOT NULL REFERENCES crm_wa_staff_numbers(id) ON DELETE CASCADE,
  user_id           INTEGER REFERENCES users(id) ON DELETE SET NULL,
  other_number      TEXT,
  messages          INTEGER NOT NULL DEFAULT 0,
  received          INTEGER NOT NULL DEFAULT 0,
  sent              INTEGER NOT NULL DEFAULT 0,
  first_at          TIMESTAMPTZ,
  last_at           TIMESTAMPTZ,
  last_direction    TEXT CHECK (last_direction IN ('INBOUND', 'OUTBOUND')),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_wa_chat_summaries_key_idx ON crm_wa_chat_summaries (lead_id, staff_number_id, (COALESCE(user_id, 0)));
CREATE INDEX IF NOT EXISTS crm_wa_chat_summaries_user_idx ON crm_wa_chat_summaries (user_id, last_at DESC);
CREATE INDEX IF NOT EXISTS crm_wa_chat_summaries_number_idx ON crm_wa_chat_summaries (staff_number_id, last_at DESC);

-- ---------------------------------------------------------------- privacy and matching aids

-- do-not-sync lists: the company's (every staff number) and each salesperson's
CREATE TABLE IF NOT EXISTS crm_wa_dns_entries (
  id                 SERIAL PRIMARY KEY,
  scope              TEXT NOT NULL CHECK (scope IN ('COMPANY', 'PERSON')),
  user_id            INTEGER REFERENCES users(id) ON DELETE CASCADE,
  number_normalized  TEXT NOT NULL,
  note               TEXT,
  created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_at         TIMESTAMPTZ,
  removed_by         INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_wa_dns_entries_active_idx
  ON crm_wa_dns_entries (scope, (COALESCE(user_id, 0)), number_normalized) WHERE removed_at IS NULL;

-- a business-scoped user id and the phone number it was seen with, on a matched message
CREATE TABLE IF NOT EXISTS crm_wa_user_pairs (
  from_user_id       TEXT PRIMARY KEY,
  number_normalized  TEXT NOT NULL,
  source             TEXT NOT NULL DEFAULT 'MESSAGE' CHECK (source IN ('MESSAGE', 'LINK')),
  created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- chats that showed no phone number: a name and a time only, never words
CREATE TABLE IF NOT EXISTS crm_wa_chat_links (
  id                 SERIAL PRIMARY KEY,
  staff_number_id    INTEGER NOT NULL REFERENCES crm_wa_staff_numbers(id) ON DELETE CASCADE,
  from_user_id       TEXT NOT NULL,
  user_id            INTEGER REFERENCES users(id) ON DELETE CASCADE,
  display_name       TEXT,
  last_at            TIMESTAMPTZ,
  state              TEXT NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN', 'NOT_A_LEAD', 'LINKED')),
  linked_lead_id     INTEGER REFERENCES crm_leads(id) ON DELETE SET NULL,
  linked_contact_id  INTEGER REFERENCES account_contacts(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_wa_chat_links_key_idx ON crm_wa_chat_links (staff_number_id, from_user_id);

-- an edit or a deletion that arrived before its message (matched chats only)
CREATE TABLE IF NOT EXISTS crm_wa_chat_pending (
  id                   SERIAL PRIMARY KEY,
  staff_number_id      INTEGER NOT NULL REFERENCES crm_wa_staff_numbers(id) ON DELETE CASCADE,
  provider_message_id  TEXT NOT NULL,
  change               TEXT NOT NULL CHECK (change IN ('EDIT', 'DELETE')),
  body                 TEXT,
  changed_at           TIMESTAMPTZ NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_wa_chat_pending_key_idx ON crm_wa_chat_pending (staff_number_id, provider_message_id, change);

-- counts only, never what a message said or who it was with
CREATE TABLE IF NOT EXISTS crm_wa_daily_counts (
  day              DATE NOT NULL,
  staff_number_id  INTEGER NOT NULL DEFAULT 0,
  kind             TEXT NOT NULL,
  n                INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, staff_number_id, kind)
);

-- deliveries for a business number that is not one of ours, or not entered yet
CREATE TABLE IF NOT EXISTS crm_wa_unknown_numbers (
  phone_number_id  TEXT PRIMARY KEY,
  display_number   TEXT,
  deliveries       INTEGER NOT NULL DEFAULT 0,
  first_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- reads of someone else's chat: who, whose, which lead or contact, once a day; never words
CREATE TABLE IF NOT EXISTS crm_wa_chat_reads (
  reader_id      INTEGER NOT NULL,
  lead_id        INTEGER NOT NULL DEFAULT 0,
  contact_id     INTEGER NOT NULL DEFAULT 0,
  whose_user_id  INTEGER NOT NULL DEFAULT 0,
  day            DATE NOT NULL,
  at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (reader_id, lead_id, contact_id, whose_user_id, day)
);

-- chat files brought in, for the per-hour limit
CREATE TABLE IF NOT EXISTS crm_wa_chat_rate (
  id       BIGSERIAL PRIMARY KEY,
  user_id  INTEGER NOT NULL,
  at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_wa_chat_rate_user_idx ON crm_wa_chat_rate (user_id, at);

-- ---------------------------------------------------------------- a second number for WhatsApp

ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS whatsapp_phone TEXT;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS whatsapp_normalized TEXT;
CREATE INDEX IF NOT EXISTS crm_leads_whatsapp_idx ON crm_leads (whatsapp_normalized) WHERE whatsapp_normalized IS NOT NULL;

ALTER TABLE account_contacts ADD COLUMN IF NOT EXISTS whatsapp_normalized TEXT;
CREATE INDEX IF NOT EXISTS account_contacts_whatsapp_idx ON account_contacts (whatsapp_normalized) WHERE whatsapp_normalized IS NOT NULL;

-- contacts' existing WhatsApp numbers, read the way normalizePhone() reads a
-- number: digits only; fewer than 6 is no number; 10 digits get 91 in front;
-- 0 and 10 digits become 91 and the 10; a leading 00 goes. Only empty values
-- are filled, so running this again changes nothing.
UPDATE account_contacts c
   SET whatsapp_normalized = n.value
  FROM (
    SELECT id,
           CASE
             WHEN length(d) < 6 THEN NULL
             WHEN length(d) = 10 THEN '91' || d
             WHEN d ~ '^0[0-9]{10}$' THEN '91' || substr(d, 2)
             WHEN d ~ '^00[0-9]+' THEN substr(d, 3)
             ELSE d
           END AS value
      FROM (SELECT id, regexp_replace(whatsapp, '[^0-9]', '', 'g') AS d
              FROM account_contacts
             WHERE whatsapp IS NOT NULL AND btrim(whatsapp) <> '' AND whatsapp_normalized IS NULL) raw
  ) n
 WHERE c.id = n.id AND n.value IS NOT NULL AND c.whatsapp_normalized IS NULL;
