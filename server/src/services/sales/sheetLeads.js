/**
 * Leads from a linked Google Sheet. A script inside the sheet (sheetScript.js)
 * sends its new rows here; TaskFlow never opens or checks the sheet, so a
 * sheet nobody adds to costs nothing.
 *
 *   POST /api/taskflow/s/sheet/check   the headings, when a tab is linked
 *   POST /api/taskflow/s/sheet         up to 50 rows
 *
 * A row whose mobile number no lead has becomes a lead, read exactly as the
 * importer reads a file. One whose number is known adds a note to that lead
 * and changes nothing else. Sending a row again does nothing.
 */
import crypto from 'node:crypto';
import { query, withTransaction } from '../../db/pool.js';
import { badRequest } from '../../lib/errors.js';
import { allow } from './capture.js';
import { cleanText, normalizePhone, parseImportDate } from './core.js';
import { IMPORT_FIELDS, TELECRM_COLUMNS, leadRow, lookups } from './imports.js';
import { createLead, logLeadActivity } from './leads.js';

export const SHEET_BATCH = 50;

/**
 * What a sheet may fill. Not the team's own columns (a "Status", "Owner" or
 * "Rating" someone keeps beside the answers), which mean something else there.
 */
const FILLS = {
  contact_name: 'Full name', phone: 'Mobile number', email: 'Email', captured_at: 'Created date', state: 'State', district: 'District',
  city: 'City, town or village', block: 'Block or tehsil', address_line1: 'Address', address_line2: 'Address line 2', pincode: 'PIN code',
  organization_name: 'Company or shop name', designation: 'Designation', source: 'How did they hear about us', campaign: 'Campaign',
  requirement: 'What they need', enquiry: 'Enquiry', website: 'Website', notes: 'First call description',
};
const ALSO = { captured_at: ['timestamp'], email: ['email id', 'mail id'], phone: ['mobile no', 'phone no', 'whatsapp number'], contact_name: ['your name'] };

/** A heading as TaskFlow compares it: no brackets (the Hindi), no "optional", no punctuation. */
export const headingKey = (text) => String(text ?? '').toLowerCase()
  .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\boptional\b/g, ' ').replace(/[^\p{L}\p{M}\p{N}/-]+/gu, ' ').trim();

/** Which column (its position, as text) fills which field. The first heading that fits wins; a column fills one field. */
export function sheetMapping(header, fields = []) {
  const keys = header.map(headingKey);
  const mapping = {};
  const taken = new Set();
  const claim = (field, names) => {
    if (mapping[field]) return;
    for (const name of names) {
      const i = keys.findIndex((k, at) => k && !taken.has(at) && k === headingKey(name));
      if (i >= 0) { mapping[field] = String(i); taken.add(i); return; }
    }
  };
  const telecrm = (field) => Object.entries(TELECRM_COLUMNS).filter(([, f]) => f === field).map(([name]) => name);
  // the lead's own questions before the general names ("Event" is a question, not anything else)
  for (const f of fields) claim(`cf:${f.key}`, [f.label, f.key.replace(/_/g, ' '), ...telecrm(`cf:${f.key}`)]);
  for (const field of Object.keys(FILLS)) claim(field, [...(ALSO[field] || []), ...telecrm(field), ...(IMPORT_FIELDS.LEADS[field] || [])]);
  return mapping;
}

function readHeader(header, fields) {
  const mapping = sheetMapping(header, fields);
  const missing = [!mapping.contact_name && 'the full name', !mapping.phone && 'the mobile number'].filter(Boolean);
  if (missing.length) throw badRequest(`No column for ${missing.join(' or ')} was found. Name the columns "Full Name" and "Mobile Number".`);
  return mapping;
}

/** What linking a tab would read: shown to the person before they agree. */
export async function checkSheet(header) {
  const { fieldList } = await lookups();
  const mapping = readHeader(header, fieldList);
  const label = (f) => (f.startsWith('cf:') ? fieldList.find((x) => x.key === f.slice(3))?.label : FILLS[f]);
  const used = new Map(Object.entries(mapping).map(([f, i]) => [Number(i), label(f)]));
  return {
    recognised: header.map((h, i) => ({ heading: h, fills: used.get(i) })).filter((c) => c.fills),
    ignored: header.filter((h, i) => h.trim() && !used.has(i)),
    name: header[mapping.contact_name],
    phone: header[mapping.phone],
    timestamp: mapping.captured_at ? header[mapping.captured_at] : null,
  };
}

/** The mobile number in a cell, or why it is not one. */
function phoneIn(text) {
  const t = String(text ?? '').trim();
  if (!t) return { problem: 'the mobile number is missing' };
  const phone = normalizePhone(t);
  // 9.87654E+09 has lost digits; a cell holding two numbers is not one
  if (!phone || phone.length > 15 || /\de\+?\d/i.test(t)) return { problem: `"${t.slice(0, 40)}" is not a phone number` };
  return { phone };
}

async function applySheetRow(key, { header, values, mapping, old, look }) {
  const cell = (f) => (mapping[f] === undefined ? '' : String(values[mapping[f]] ?? '').trim());
  if (!cell('contact_name')) return { result: 'check', message: 'the full name is missing' };
  const { phone, problem } = phoneIn(cell('phone'));
  if (problem) return { result: 'check', message: problem };

  // a date that cannot be read, or is still to come, does not cost us the lead: it is dated now
  const raw = { ...values };
  const at = parseImportDate(cell('captured_at'), look.tz);
  if (mapping.captured_at && (!at || new Date(at) > new Date())) raw[mapping.captured_at] = '';
  // the notes column is what was said, not a leftover of the import
  const { notes: said, ...columns } = mapping;
  const { data, errors } = leadRow(raw, columns, { source_id: key.source_id, campaign_id: key.campaign_id }, look);
  if (errors.length) return { result: 'check', message: errors[0] };

  const leftovers = [...(data.import_notes || [])];
  delete data.import_notes;
  if (cell('source') && !data.source_id) leftovers.push(`${FILLS.source}: ${cell('source')}`);
  if (cell('campaign') && !data.campaign_id) leftovers.push(`${FILLS.campaign}: ${cell('campaign')}`);

  // the same row, however often it is sent
  const rowKey = `sheet:${crypto.createHash('sha256').update(JSON.stringify([phone, cell('captured_at') || Object.values(values)])).digest('hex')}`;
  return withTransaction(async (client) => {
    // two rows with one number arriving together wait for each other
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`sheet-lead:${phone}`]);
    const { rows: [made] } = await client.query('SELECT ref FROM crm_leads WHERE idempotency_key = $1', [rowKey]);
    if (made) return { result: 'added', ref: made.ref };
    const { rows: [known] } = await client.query(
      `SELECT id, ref, is_archived FROM crm_leads
        WHERE merged_into_id IS NULL AND (phone_normalized = $1 OR whatsapp_normalized = $1)
        ORDER BY is_archived, captured_at DESC LIMIT 1`, [phone],
    );
    if (known) {
      // an old row is most likely the enquiry the lead was made from, not a second one
      if (!old) {
        const answers = Object.entries(mapping).filter(([f]) => !['phone', 'captured_at'].includes(f) && cell(f))
          .sort((a, b) => a[1] - b[1]).map(([f, i]) => `${header[i].trim()}: ${cell(f)}`);
        await logLeadActivity(client, known.id, {
          type: 'NOTE', subject: `Enquired again from ${key.name}`, body: cleanText(answers.join('\n'), 5000), externalRef: rowKey, occurredAt: data.captured_at ?? null,
        });
      }
      return { result: 'already', ref: known.ref, message: known.is_archived ? 'archived' : undefined };
    }
    const { lead } = await createLead({ ...data, first_call_note: said === undefined ? undefined : cell('notes') }, {
      client, idempotencyKey: rowKey, sourceSystem: key.name, origin: 'INTEGRATION', nameAndPhoneOnly: true,
      // an old enquiry is history: nothing greets it or chases it for an answer
      channel: old ? 'IMPORT' : 'SHEET', quiet: old,
    });
    if (leftovers.length) await logLeadActivity(client, lead.id, { type: 'NOTE', subject: `Also in ${key.name}`, body: cleanText(leftovers.join('\n'), 5000) });
    return { result: 'added', ref: lead.ref };
  });
}

/** Rows from a linked sheet, in order; each ends with its own result, and one going wrong never stops the rest. */
export async function receiveSheetRows(key, { header, rows, old = false }) {
  const look = await lookups();
  const mapping = readHeader(header, look.fieldList);
  const results = [];
  for (const { row, values } of rows) {
    try {
      results.push({ row, ...(await applySheetRow(key, { header, values, mapping, old, look })) });
    } catch (err) {
      const status = err.status || err.statusCode || 500;
      if (status >= 500) console.error(`[taskflow] sheet "${key.name}": a row was not stored:`, err.message);
      // "retry" leaves the row unmarked in the sheet, so the next check sends it again
      results.push(status >= 500 ? { row, result: 'retry' } : { row, result: 'check', message: err.message });
    }
  }
  return { results };
}

/** At most 30 requests a minute from one sheet. */
export function sheetAllowed(key) {
  if (allow(`sheet:${key.id}`, 30)) return;
  const err = new Error('Too many requests from this sheet in the last minute; the rows are sent at the next check');
  err.status = 429;
  throw err;
}

export const sheetKeys = () => query(
  `SELECT k.id, k.name, k.last_used_at, k.created_at, k.revoked_at, c.name AS campaign_name
     FROM crm_capture_keys k LEFT JOIN crm_campaigns c ON c.id = k.campaign_id
    WHERE k.entry_channel = 'SHEET' ORDER BY k.created_at DESC`,
).then((r) => r.rows);
