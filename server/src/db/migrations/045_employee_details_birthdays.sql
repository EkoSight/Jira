-- Employee details and birthdays (docs/EMPLOYEE_DETAILS.md). Additive only:
-- new nullable or defaulted columns, two new tables, and two CHECKs widened
-- with every value they allowed before. The joining date already lives in
-- employee_work_profiles (attendance, leave and payroll use it) and is not
-- duplicated here.

-- The company's own employee id ("EMP-001"), one per person, compared without
-- regard to case. Empty for everyone until an administrator fills it in.
ALTER TABLE users ADD COLUMN IF NOT EXISTS employee_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_employee_code_unique ON users (lower(employee_code)) WHERE employee_code IS NOT NULL;

-- A birthday: day and month for greetings; the year is optional and shown
-- only to the person and to those who edit their record.
ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_month SMALLINT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_day SMALLINT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_year SMALLINT;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_birthday_valid;
ALTER TABLE users ADD CONSTRAINT users_birthday_valid CHECK (
  ((birth_month IS NULL) = (birth_day IS NULL))
  AND (birth_month IS NULL OR birth_month BETWEEN 1 AND 12)
  AND (birth_day IS NULL OR birth_day BETWEEN 1 AND 31)
  AND (birth_year IS NULL OR (birth_month IS NOT NULL AND birth_year BETWEEN 1900 AND 2100))
);
-- each person's choice: EVERYONE (greeted, and colleagues may celebrate),
-- ME_ONLY (a private greeting only) or NONE (no greetings at all)
ALTER TABLE users ADD COLUMN IF NOT EXISTS birthday_visibility TEXT NOT NULL DEFAULT 'EVERYONE';
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_birthday_visibility_check;
ALTER TABLE users ADD CONSTRAINT users_birthday_visibility_check CHECK (birthday_visibility IN ('EVERYONE', 'ME_ONLY', 'NONE'));

-- What went out for each celebration: one row per person, year and channel
-- (and team space), so a greeting is never sent twice, and "skipped" is never
-- stored as "sent".
CREATE TABLE IF NOT EXISTS celebration_log (
  id          BIGSERIAL PRIMARY KEY,
  log_key     TEXT NOT NULL UNIQUE,
  kind        TEXT NOT NULL CHECK (kind IN ('BIRTHDAY')),
  user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE,
  year        INTEGER NOT NULL,
  channel     TEXT NOT NULL CHECK (channel IN ('BELL', 'EMAIL', 'CHAT', 'SPACE')),
  status      TEXT NOT NULL CHECK (status IN ('SENT', 'QUEUED', 'SKIPPED')),
  reason      TEXT,
  outbox_key  TEXT,
  test        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS celebration_log_user_idx ON celebration_log (user_id, year);

-- Wishes from colleagues on someone's birthday: one each a year.
CREATE TABLE IF NOT EXISTS birthday_wishes (
  id            BIGSERIAL PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year          INTEGER NOT NULL,
  from_user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message       TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, year, from_user_id)
);

-- greetings through the existing email and Chat outboxes
ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS email_outbox_kind_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_kind_check
  CHECK (kind IN ('REMINDER', 'SUMMARY', 'FOLLOW_UP', 'WORKSPACE', 'GREETING'));
ALTER TABLE chat_outbox DROP CONSTRAINT IF EXISTS chat_outbox_kind_check;
ALTER TABLE chat_outbox ADD CONSTRAINT chat_outbox_kind_check
  CHECK (kind IN ('ALERT', 'DIGEST', 'TEAM_SUMMARY', 'TEST', 'WELCOME',
                  'STANDUP_REMINDER', 'STANDUP_POST', 'STANDUP_FEEDBACK', 'STANDUP_NUDGE', 'STANDUP_ESCALATION',
                  'CRM_REMINDER', 'CRM_DIGEST', 'TASK_REMINDER', 'BACKLOG_WEEKLY', 'WORKSPACE_REMINDER',
                  'GREETING'));
