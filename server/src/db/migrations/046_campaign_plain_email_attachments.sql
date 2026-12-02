-- Normal emails and attachments in email campaigns (docs/EMAIL_MARKETING.md,
-- "Normal email with attachments"). Additive only: two nullable columns, one
-- defaulted column with its CHECK, and one new table. Every campaign that
-- exists keeps format DESIGNED, so it is drawn and approved exactly as before.

-- DESIGNED: the block design in the brand frame (every campaign until now).
-- PLAIN: a normal email, typed like a letter, with the same compliance footer.
ALTER TABLE mkt_campaigns ADD COLUMN IF NOT EXISTS format TEXT NOT NULL DEFAULT 'DESIGNED';
ALTER TABLE mkt_campaigns DROP CONSTRAINT IF EXISTS mkt_campaigns_format_check;
ALTER TABLE mkt_campaigns ADD CONSTRAINT mkt_campaigns_format_check CHECK (format IN ('DESIGNED', 'PLAIN'));
-- the words of a normal email, with merge tags; Hindi optional
ALTER TABLE mkt_campaigns ADD COLUMN IF NOT EXISTS plain_body TEXT;
ALTER TABLE mkt_campaigns ADD COLUMN IF NOT EXISTS plain_body_hi TEXT;

-- Files sent with a campaign, to every recipient. Kept after sending, so what
-- went out can always be seen; they cannot change once sending has started.
CREATE TABLE IF NOT EXISTS mkt_attachments (
  id           SERIAL PRIMARY KEY,
  campaign_id  INTEGER NOT NULL REFERENCES mkt_campaigns(id) ON DELETE CASCADE,
  filename     TEXT NOT NULL,
  mime         TEXT NOT NULL,
  size         INTEGER NOT NULL CHECK (size > 0),
  sha256       TEXT NOT NULL,
  data         BYTEA NOT NULL,
  position     INTEGER NOT NULL DEFAULT 0,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mkt_attachments_campaign_idx ON mkt_attachments (campaign_id, position, id);
