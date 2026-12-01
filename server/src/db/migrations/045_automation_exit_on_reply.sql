-- Automations: leave when the person replies (docs/EMAIL_MARKETING.md, "Automations").
-- Additive only. Automations that already exist keep working exactly as they
-- do now (FALSE), so nothing approved changes under its approver; every
-- automation made from here on stops for a person as soon as they reply (TRUE).
ALTER TABLE mkt_workflows ADD COLUMN IF NOT EXISTS exit_on_reply BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE mkt_workflows ALTER COLUMN exit_on_reply SET DEFAULT TRUE;
