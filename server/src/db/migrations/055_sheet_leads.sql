-- Leads from a linked Google Sheet (docs/CRM_GUIDE.md, "Google Sheets"): a
-- capture key can belong to a sheet, and a lead can say it came in from one.

ALTER TABLE crm_capture_keys DROP CONSTRAINT IF EXISTS crm_capture_keys_entry_channel_check;
ALTER TABLE crm_capture_keys ADD CONSTRAINT crm_capture_keys_entry_channel_check
  CHECK (entry_channel IN ('API', 'WEBHOOK', 'SHEET'));

ALTER TABLE crm_leads DROP CONSTRAINT IF EXISTS crm_leads_entry_channel_check;
ALTER TABLE crm_leads ADD CONSTRAINT crm_leads_entry_channel_check
  CHECK (entry_channel IN ('MANUAL', 'IMPORT', 'FORM', 'API', 'WEBHOOK', 'EMAIL', 'CALL', 'WHATSAPP', 'ORGANIZATION_FORM', 'SHEET'));
