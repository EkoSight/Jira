-- WhatsApp chat sync, Part D (docs/WHATSAPP_CHAT_SYNC.md): the read-only
-- WhatsApp Web extension. Additive only: three new tables. Messages it brings
-- are stored in crm_wa_chat_messages with route 'EXTENSION' (allowed since 049).

-- a browser signed in to one staff number of one person
CREATE TABLE IF NOT EXISTS crm_wa_ext_sessions (
  id               SERIAL PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  staff_number_id  INTEGER NOT NULL REFERENCES crm_wa_staff_numbers(id) ON DELETE CASCADE,
  token_hash       TEXT NOT NULL UNIQUE,
  browser_label    TEXT,
  extension_version TEXT,
  started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at       TIMESTAMPTZ NOT NULL,
  last_used_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at         TIMESTAMPTZ,
  end_reason       TEXT,
  ended_by         INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS crm_wa_ext_sessions_open ON crm_wa_ext_sessions (staff_number_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS crm_wa_ext_sessions_user ON crm_wa_ext_sessions (user_id) WHERE ended_at IS NULL;

-- one-time pairing codes: a short public key to find the code, and the secret part kept only as a hash
CREATE TABLE IF NOT EXISTS crm_wa_ext_codes (
  id               SERIAL PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  staff_number_id  INTEGER NOT NULL REFERENCES crm_wa_staff_numbers(id) ON DELETE CASCADE,
  code_key         TEXT NOT NULL,
  code_hash        TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at       TIMESTAMPTZ NOT NULL,
  used_at          TIMESTAMPTZ,
  burned_at        TIMESTAMPTZ,
  failed_attempts  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS crm_wa_ext_codes_user ON crm_wa_ext_codes (user_id, created_at);
CREATE INDEX IF NOT EXISTS crm_wa_ext_codes_key ON crm_wa_ext_codes (code_key) WHERE used_at IS NULL AND burned_at IS NULL;

-- failed pairing attempts, by a hash of the caller's address, for the per-address limit
CREATE TABLE IF NOT EXISTS crm_wa_ext_pair_failures (
  id       BIGSERIAL PRIMARY KEY,
  ip_hash  TEXT NOT NULL,
  at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_wa_ext_pair_failures_ip ON crm_wa_ext_pair_failures (ip_hash, at);
