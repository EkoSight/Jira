-- One list for where a lead stands: TeleCRM's statuses and TaskFlow's own six
-- stages, merged. The names are the team's to change (Edit choices on the lead
-- page); crm_leads.status stays underneath as what reports, scoring and the
-- call list read.
--
--   Won, Lost   the same name in both
--   Qualifying  Interested
--   Qualified   Hot
--   Contacted   added: nothing like it in TeleCRM's list
--   Nurture     added: several statuses are kinds of it, none is it

INSERT INTO crm_call_statuses (key, label, lifecycle, outcome, needs_reason, color, position)
SELECT v.key, v.label, v.lifecycle, 'CONNECTED', FALSE, v.color, (SELECT COALESCE(MAX(position), 0) FROM crm_call_statuses) + v.n
  FROM (VALUES ('contacted', 'Contacted', 'CONTACTED', '#2563eb', 1), ('nurture', 'Nurture', 'NURTURE', '#a16207', 2)) AS v (key, label, lifecycle, color, n)
 WHERE NOT EXISTS (SELECT 1 FROM crm_call_statuses s WHERE s.key = v.key OR lower(s.label) = lower(v.label));

-- The status that stands for a stage, unless it was removed or now means something else.
CREATE OR REPLACE FUNCTION taskflow_status_for_stage(stage TEXT) RETURNS INTEGER AS $$
  SELECT s.id FROM crm_call_statuses s,
         (SELECT CASE stage WHEN 'NEW' THEN 'fresh' WHEN 'CONTACTED' THEN 'contacted' WHEN 'QUALIFYING' THEN 'interested'
                            WHEN 'QUALIFIED' THEN 'hot' WHEN 'NURTURE' THEN 'nurture' WHEN 'WON' THEN 'won' WHEN 'DISQUALIFIED' THEN 'lost' END AS key) k
   WHERE s.is_active AND s.lifecycle = stage AND (s.key = k.key OR lower(s.label) = k.key)
   ORDER BY (s.key = k.key) DESC, s.id LIMIT 1
$$ LANGUAGE sql STABLE;

-- A stage that changes without a status being chosen (a new lead, a first
-- WhatsApp message, an import, a bulk change) brings the status along, so the
-- lead page, the lead list and its filter never disagree.
CREATE OR REPLACE FUNCTION taskflow_lead_status_follows_stage() RETURNS trigger AS $$
BEGIN
  IF NEW.status = 'CONVERTED' THEN RETURN NEW; END IF;
  IF NEW.call_status_id IS NOT NULL THEN
    -- chosen along with this change, or the stage did not move
    IF TG_OP = 'INSERT' OR NEW.call_status_id IS DISTINCT FROM OLD.call_status_id OR NEW.status = OLD.status THEN RETURN NEW; END IF;
    IF EXISTS (SELECT 1 FROM crm_call_statuses WHERE id = NEW.call_status_id AND lifecycle = NEW.status) THEN RETURN NEW; END IF;
  END IF;
  NEW.call_status_id := taskflow_status_for_stage(NEW.status);
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS crm_leads_status_follows_stage ON crm_leads;
CREATE TRIGGER crm_leads_status_follows_stage BEFORE INSERT OR UPDATE OF status ON crm_leads
  FOR EACH ROW EXECUTE FUNCTION taskflow_lead_status_follows_stage();

-- ---------------------------------------------------------------- the leads already here

-- moved on with the old "Set stage" after their status was set: the stage is
-- the newer word. The timeline line that moved them keeps the status it replaced.
WITH moved AS (
  SELECT DISTINCT ON (l.id) l.id, l.call_status_id AS from_id, a.id AS activity_id, taskflow_status_for_stage(l.status) AS to_id
    FROM crm_leads l
    JOIN crm_call_statuses s ON s.id = l.call_status_id AND s.lifecycle <> l.status
    JOIN crm_lead_activities a ON a.lead_id = l.id AND a.type = 'STATUS' AND a.subject = 'Status: ' || lower(l.status)
     AND a.occurred_at > COALESCE(l.call_status_at, l.captured_at)
   WHERE l.status <> 'CONVERTED'
   ORDER BY l.id, a.occurred_at DESC, a.id DESC
), noted AS (
  UPDATE crm_lead_activities a SET meta = a.meta || jsonb_build_object('from_status_id', m.from_id, 'to_status_id', m.to_id)
    FROM moved m WHERE a.id = m.activity_id AND m.to_id IS NOT NULL
)
UPDATE crm_leads l SET call_status_id = m.to_id FROM moved m WHERE l.id = m.id AND m.to_id IS NOT NULL;

-- no status yet, or still "Fresh" though they have been in touch. Who set it
-- stays blank, so a later TeleCRM import may still bring its own.
UPDATE crm_leads l SET call_status_id = taskflow_status_for_stage(l.status)
 WHERE l.status <> 'CONVERTED' AND taskflow_status_for_stage(l.status) IS NOT NULL
   AND (l.call_status_id IS NULL
     OR (l.status <> 'NEW' AND EXISTS (SELECT 1 FROM crm_call_statuses s WHERE s.id = l.call_status_id AND s.lifecycle = 'NEW')));
