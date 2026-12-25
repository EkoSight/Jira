-- Choosing a campaign's recipients by state (docs/EMAIL_MARKETING.md,
-- "Choosing recipients by state"). Additive only: two defaulted columns. Every
-- campaign that exists has no states chosen, so it goes to exactly the people
-- it did before and keeps the approval it was given.

-- the states it is limited to, by standard name; empty means every state
ALTER TABLE mkt_campaigns ADD COLUMN IF NOT EXISTS states TEXT[] NOT NULL DEFAULT '{}';
-- with states chosen, whether people with no state recorded get it as well
ALTER TABLE mkt_campaigns ADD COLUMN IF NOT EXISTS include_no_state BOOLEAN NOT NULL DEFAULT FALSE;
