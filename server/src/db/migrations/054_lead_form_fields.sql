-- The New lead form asks what TeleCRM's asked: a "Date" (date and time) on the
-- lead, and the event as a choice from a list the team keeps.

ALTER TABLE crm_lead_fields DROP CONSTRAINT IF EXISTS crm_lead_fields_type_check;
ALTER TABLE crm_lead_fields ADD CONSTRAINT crm_lead_fields_type_check
  CHECK (type IN ('TEXT', 'LONG_TEXT', 'SELECT', 'MULTI_SELECT', 'NUMBER', 'DATE', 'DATETIME', 'URL'));

INSERT INTO crm_lead_fields (key, label, type, options, help, position, show_in_list, filterable) VALUES
  ('lead_date', 'Date', 'DATETIME', '[]'::jsonb, NULL, 0, FALSE, FALSE)
ON CONFLICT (key) DO NOTHING;

-- ================================================================ event: free text to a list

-- every event already on a lead (archived ones too) becomes a choice; names
-- that differ only in case or spacing are one event, under its commonest form
CREATE TEMP TABLE event_names ON COMMIT DROP AS
SELECT v AS written, lower(regexp_replace(btrim(v), '\s+', ' ', 'g')) AS name, count(*) AS leads
  FROM (SELECT custom_fields->>'event_name' AS v FROM crm_leads WHERE jsonb_typeof(custom_fields->'event_name') = 'string') x
 WHERE btrim(v) <> ''
   AND EXISTS (SELECT 1 FROM crm_lead_fields WHERE key = 'event_name' AND type = 'TEXT')
 GROUP BY v;

CREATE TEMP TABLE event_choices ON COMMIT DROP AS
SELECT DISTINCT ON (name) name, regexp_replace(btrim(written), '\s+', ' ', 'g') AS value
  FROM event_names ORDER BY name, leads DESC, written;

UPDATE crm_leads l SET custom_fields = jsonb_set(l.custom_fields, '{event_name}', to_jsonb(c.value))
  FROM event_names n JOIN event_choices c USING (name)
 WHERE jsonb_typeof(l.custom_fields->'event_name') = 'string'
   AND l.custom_fields->>'event_name' = n.written AND n.written <> c.value;

UPDATE crm_lead_fields SET type = 'SELECT', updated_at = now(),
       options = COALESCE((SELECT jsonb_agg(jsonb_build_object('value', value, 'label', left(value, 120), 'aliases', '[]'::jsonb) ORDER BY name) FROM event_choices), '[]'::jsonb)
 WHERE key = 'event_name' AND type = 'TEXT';
