-- Work anniversaries (docs/EMPLOYEE_DETAILS.md, "Work anniversaries").
-- Additive only:
--   - one defaulted column with its CHECK;
--   - one CHECK widened, keeping every value it allowed;
--   - one new table.
-- The joining date is not copied: it stays in employee_work_profiles, where
-- attendance, leave and payroll read it. Greetings are on by default; an
-- administrator can switch them off (Settings -> Celebrations).

-- Each person's choice for their work anniversary: EVERYONE (greeted, and
-- colleagues may celebrate it), ME_ONLY (a private greeting only) or NONE
-- (no greetings at all). The same three choices as for birthdays.
ALTER TABLE users ADD COLUMN IF NOT EXISTS anniversary_visibility TEXT NOT NULL DEFAULT 'EVERYONE';
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_anniversary_visibility_check;
ALTER TABLE users ADD CONSTRAINT users_anniversary_visibility_check CHECK (anniversary_visibility IN ('EVERYONE', 'ME_ONLY', 'NONE'));

-- The greetings log records work anniversaries too (BIRTHDAY kept)
ALTER TABLE celebration_log DROP CONSTRAINT IF EXISTS celebration_log_kind_check;
ALTER TABLE celebration_log ADD CONSTRAINT celebration_log_kind_check CHECK (kind IN ('BIRTHDAY', 'ANNIVERSARY'));

-- Congratulations from colleagues on someone's work anniversary: one each a year
CREATE TABLE IF NOT EXISTS anniversary_wishes (
  id            BIGSERIAL PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year          INTEGER NOT NULL,
  from_user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message       TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, year, from_user_id)
);
