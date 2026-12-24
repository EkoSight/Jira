/**
 * The New lead form, asking what TeleCRM's asked:
 *
 *   N1  the full name and the mobile number are needed, and nothing else, for
 *       every category, whatever the settings ask for elsewhere
 *   N2  everything else is optional and kept: the date, the first call note,
 *       the answers; an answer says who the lead is
 *   N3  choices are added and removed: an unused one goes, one leads hold is
 *       retired and can come back
 *   N4  event names typed as text become the event list, losing none
 *   N5  a TeleCRM file naming a new event adds it to the list
 *   N7  the lead page saves one detail at a time: the others stay as they are,
 *       and the timeline names what changed on one line per sitting
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, withTransaction, closePool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { processImports } from '../src/services/sales/imports.js';

let server;
let baseUrl;
let available = true;
const tokens = {};
const ids = {};

const call = async (method, path, { token, body, rawBody = null, contentType = 'application/json' } = {}) => {
  const res = await fetch(`${baseUrl}/api/taskflow${path}`, {
    method,
    headers: { 'content-type': contentType, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
};
const ok = (res, status = 200) => { assert.equal(res.status, status, JSON.stringify(res.body)); return res.body; };
const skip = (t) => { if (!available) { t.skip('no database'); return true; } return false; };
const csv = (rows) => Buffer.from(`﻿${rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n')}`);
const lead = async (filter, params) => (await query(`SELECT * FROM crm_leads WHERE ${filter}`, params)).rows[0];

before(async () => {
  assert.match(config.db.schema, /test/, 'refusing to run outside a test schema');
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('TEL', 'Tele-sales', '#2a78d6', 1), ('OPS', 'Operations', '#7c3aed', 2)`);
  await query(`INSERT INTO workflow_statuses (name, slug, stage, color, position, is_default) VALUES ('To Do','to-do','todo','#3b82f6',1,TRUE), ('Done','done','done','#22c55e',2,FALSE), ('Cancelled','cancelled','cancelled','#94a3b8',3,FALSE)`);
  const { rows: depts } = await query('SELECT id, key FROM departments');
  const dept = Object.fromEntries(depts.map((d) => [d.key, d.id]));
  const password = await hashPassword('Password123!');
  for (const [key, email, role, d] of [['admin', 'form-admin@test.local', 'admin', 'TEL'], ['manager', 'form-manager@test.local', 'manager', 'TEL'],
    ['isha', 'form-isha@test.local', 'member', 'TEL'], ['ravi', 'form-ravi@test.local', 'member', 'TEL'], ['ops', 'form-ops@test.local', 'member', 'OPS']]) {
    const { rows } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password, phone) VALUES ($1,$2,$3,$4,$5,FALSE,'9800000099') RETURNING id`,
      [key[0].toUpperCase() + key.slice(1), email, password, role, dept[d]],
    );
    ids[key] = rows[0].id;
    ids[`${key}_email`] = email;
  }
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  for (const key of ['admin', 'manager', 'isha', 'ravi', 'ops']) {
    tokens[key] = (await call('POST', '/auth/login', { body: { email: ids[`${key}_email`], password: 'Password123!' } })).body.token;
  }
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

const add = (body, token = tokens.isha) => call('POST', '/sales/leads', { token, body });
let seq = 9844400000;
const phone = () => String(seq++);
const fieldOf = async (key) => (await query('SELECT * FROM crm_lead_fields WHERE key = $1', [key])).rows[0];
const setOptions = (f, options) => call('PATCH', `/sales/lead-fields/${f.id}`, { token: tokens.admin, body: { options } });

test('N1: only the full name and the mobile number are needed, for every category', async (t) => {
  if (skip(t)) return;
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { required: { lead: { B2B_CORPORATE: ['website'], CSR_NGO: ['city'] } } } }));
  const plain = ok(await add({ contact_name: 'Only Name', phone: phone() }), 201).lead;
  assert.equal(plain.category, 'UNCLASSIFIED');
  assert.equal(plain.destination, 'TASKFLOW');
  for (const category of ['B2B_CORPORATE', 'CSR_NGO', 'RETAILER', 'FPO', 'INDIVIDUAL', 'UNCLASSIFIED']) {
    const l = ok(await add({ category, contact_name: `Only ${category}`, phone: phone() }), 201).lead;
    assert.equal(l.category, category);
    assert.equal(l.organization_name, null);
  }
  const noName = await add({ phone: phone(), organization_name: 'Has An Organization', email: 'a@b.example' });
  assert.equal(noName.status, 400);
  assert.match(noName.body.error, /full name/);
  const blankName = await add({ contact_name: '   ', phone: phone() });
  assert.equal(blankName.status, 400);
  const noPhone = await add({ contact_name: 'No Phone', email: 'no-phone@b.example' });
  assert.equal(noPhone.status, 400);
  assert.match(noPhone.body.error, /mobile number/);
  const badPhone = await add({ contact_name: 'Bad Phone', phone: '12' });
  assert.equal(badPhone.status, 400);
  assert.match(badPhone.body.error, /not a phone number/);
  // filled in wrongly is still caught; the website and other ways in keep their own rules
  assert.equal((await add({ contact_name: 'Bad Email', phone: phone(), email: 'nope' })).status, 400);
  const key = ok(await call('POST', '/sales/capture/keys', { token: tokens.admin, body: { name: 'Form test' } }), 201).key;
  const res = await fetch(`${baseUrl}/api/taskflow/s/leads`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key.key}` }, body: JSON.stringify({ email: 'only-email@capture.example' }) });
  assert.equal(res.status, 201, 'an enquiry with only an email still comes in');
});

test('N2: the other answers are optional and kept, and an answer says who the lead is', async (t) => {
  if (skip(t)) return;
  const lead = ok(await add({
    contact_name: 'Kishore', phone: phone(), first_call_note: '  Wants a price for the clinic.  ', designation: 'Owner', state: 'Maharashtra', district: 'Nagpur',
    custom_fields: { lead_date: '2026-12-20T15:05', agri_role: 'agri_retailer', service_needed: ['kit'], shop_duration: '5 years' },
  }), 201).lead;
  assert.equal(lead.category, 'RETAILER');
  assert.equal(lead.status, 'NEW', 'the note is not a logged call');
  const page = ok(await call('GET', `/sales/leads/${lead.id}`, { token: tokens.isha }));
  assert.equal(page.lead.custom_fields.lead_date, '2026-12-20T15:05');
  const { rows: notes } = await query(`SELECT * FROM crm_lead_activities WHERE lead_id = $1 AND type = 'NOTE'`, [lead.id]);
  assert.deepEqual(notes.map((n) => [n.subject, n.body, n.actor_id]), [['First call', 'Wants a price for the clinic.', ids.isha]]);
  assert.equal(page.lead.last_contacted_at, null);
  assert.equal(page.calls.length, 0);
  for (const bad of ['20/12/2026', '2026-02-31T10:00', '2026-12-20T25:00', 'soon']) {
    assert.equal((await add({ contact_name: 'Bad Date', phone: phone(), custom_fields: { lead_date: bad } })).status, 400, bad);
  }
});

test('N3: an unused choice is removed; one leads hold is retired, and can come back', async (t) => {
  if (skip(t)) return;
  let field = await fieldOf('agri_role');
  field = ok(await setOptions(field, [...field.options, { label: 'Dairy farmer' }, { label: 'पशुपालक' }])).field;
  const dairy = field.options.find((o) => o.label === 'Dairy farmer');
  const hindi = field.options.find((o) => o.label === 'पशुपालक');
  assert.ok(dairy && hindi, 'a choice named only in Hindi is kept too');
  const lead = ok(await add({ contact_name: 'Dairy Person', phone: phone(), custom_fields: { agri_role: dairy.value } }), 201).lead;
  const left = field.options.filter((o) => ![dairy.value, hindi.value].includes(o.value));
  field = ok(await setOptions(field, left)).field;
  assert.equal(field.options.some((o) => o.value === hindi.value), false, 'nobody has it: gone');
  assert.equal(field.options.find((o) => o.value === dairy.value).retired, true);
  assert.equal((await query('SELECT custom_fields FROM crm_leads WHERE id = $1', [lead.id])).rows[0].custom_fields.agri_role, dairy.value);
  field = ok(await setOptions(field, field.options.map((o) => ({ ...o, retired: false })))).field;
  assert.equal(field.options.find((o) => o.value === dairy.value).retired, undefined, 'brought back');
  assert.equal((await call('PATCH', `/sales/lead-fields/${field.id}`, { token: tokens.isha, body: { options: [] } })).status, 403);
});

test('N4: event names typed as text become the event list, and no answer is lost', async (t) => {
  if (skip(t)) return;
  const sql = await readFile(new URL('../src/db/migrations/054_lead_form_fields.sql', import.meta.url), 'utf8');
  await query(`UPDATE crm_lead_fields SET type = 'TEXT', options = '[]' WHERE key = 'event_name'`);
  const long = `Kisan Mela ${'x'.repeat(200)}`;
  const typed = ['Pusa Vigyan Mela', 'Pusa Vigyan Mela', ' pusa  vigyan mela ', 'Krishi Expo', 'किसान मेला', long];
  const made = [];
  for (const name of typed) {
    const { id } = ok(await add({ contact_name: 'Event Person', phone: phone() }), 201).lead;
    await query(`UPDATE crm_leads SET custom_fields = custom_fields || jsonb_build_object('event_name', $2::text), is_archived = $3 WHERE id = $1`, [id, name, name === 'Krishi Expo']);
    made.push(id);
  }
  await withTransaction((c) => c.query(sql));
  let field = await fieldOf('event_name');
  assert.equal(field.type, 'SELECT');
  assert.deepEqual(field.options.map((o) => o.value).sort(), ['Pusa Vigyan Mela', 'Krishi Expo', 'किसान मेला', long].sort());
  const { rows } = await query(`SELECT id, custom_fields->>'event_name' AS e FROM crm_leads WHERE id = ANY($1) ORDER BY id`, [made]);
  assert.deepEqual(rows.map((r) => r.e), ['Pusa Vigyan Mela', 'Pusa Vigyan Mela', 'Pusa Vigyan Mela', 'Krishi Expo', 'किसान मेला', long]);
  // the list can be saved from Settings as it stands, and running the migration again changes nothing
  ok(await setOptions(field, field.options));
  field = await fieldOf('event_name');
  await withTransaction((c) => c.query(sql));
  assert.deepEqual((await fieldOf('event_name')).options, field.options);
});

test('N5: a TeleCRM file naming a new event adds it to the list once', async (t) => {
  if (skip(t)) return;
  const file = csv([['Lead id', 'Lead Link', 'Assignee emailid', 'Full Name', 'Mobile Number', 'Event Name', 'Date'],
    ['N-1', 'https://next.telecrm.in/x/l/N-1', ids.isha_email, 'New Event One', '919844500001', 'Agri Tech 2027', '30/10/2026 11:50:36'],
    ['N-2', 'https://next.telecrm.in/x/l/N-2', ids.isha_email, 'New Event Two', '919844500002', 'agri tech 2027', '-'],
    ['N-3', 'https://next.telecrm.in/x/l/N-3', ids.isha_email, 'Known Event', '919844500003', 'PUSA VIGYAN MELA', '-']]);
  const up = ok(await call('POST', '/sales/imports?entity=LEADS&filename=telecrm.csv', { token: tokens.admin, rawBody: file, contentType: 'text/csv' }), 201);
  assert.equal(up.preset, 'TELECRM');
  ok(await call('POST', `/sales/imports/${up.job.id}/validate`, { token: tokens.admin, body: { mapping: up.job.mapping, options: up.preset_options } }));
  assert.equal((await fieldOf('event_name')).options.some((o) => /agri tech/i.test(o.label)), false, 'checking a file changes nothing');
  await call('POST', `/sales/imports/${up.job.id}/run`, { token: tokens.admin, body: {} });
  for (let i = 0; i < 5; i += 1) await processImports();
  const { rows } = await query(`SELECT custom_fields FROM crm_leads WHERE external_id LIKE 'N-%' ORDER BY external_id`);
  assert.deepEqual(rows.map((r) => r.custom_fields.event_name), ['Agri Tech 2027', 'Agri Tech 2027', 'Pusa Vigyan Mela']);
  assert.equal(rows[0].custom_fields.telecrm_date, '30/10/2026 11:50:36');
  assert.equal((await fieldOf('event_name')).options.filter((o) => /agri tech/i.test(o.label)).length, 1);
});

test('N6: the source and campaign can be changed on the lead, and the timeline names who made the last change', async (t) => {
  if (skip(t)) return;
  const lead = ok(await add({ contact_name: 'Source Person', phone: phone() }), 201).lead;
  const source = (await query(`SELECT id, name FROM crm_sources WHERE key = 'referral'`)).rows[0];
  const campaign = (await query(`INSERT INTO crm_campaigns (key, name) VALUES ('n6', 'N6 Campaign') RETURNING id, name`)).rows[0];
  const edit = (body) => call('PATCH', `/sales/leads/${lead.id}`, { token: tokens.isha, body });
  ok(await edit({ source_id: source.id, campaign_id: campaign.id }));
  const page = ok(await call('GET', `/sales/leads/${lead.id}`, { token: tokens.isha }));
  assert.deepEqual([page.lead.source_name, page.lead.campaign_name], [source.name, campaign.name]);
  // the lead page reads "Last changed … by" from this: the change and its entry carry the same moment
  assert.equal(page.timeline[0].occurred_at, page.lead.updated_at);
  assert.equal(page.timeline[0].actor_id, ids.isha);
  ok(await edit({ source_id: null, campaign_id: null }));
  const cleared = ok(await call('GET', `/sales/leads/${lead.id}`, { token: tokens.isha })).lead;
  assert.deepEqual([cleared.source_id, cleared.campaign_id], [null, null]);
});

test('N7: one detail at a time: the others stay, and the timeline keeps one line per sitting', async (t) => {
  if (skip(t)) return;
  const made = ok(await call('POST', '/sales/leads', { token: tokens.admin, body: { contact_name: 'Kamla Devi', phone: '9811122233', state: 'Bihar', owner_user_id: ids.isha } }), 201).lead;
  const save = (token, body) => call('PATCH', `/sales/leads/${made.id}`, { token, body });
  const edits = async () => (await query(`SELECT id, actor_id, meta->'fields' AS fields, occurred_at FROM crm_lead_activities WHERE lead_id = $1 AND type = 'EDIT' ORDER BY id`, [made.id])).rows;

  // two people save different details, neither having seen the other's change
  ok(await save(tokens.isha, { custom_fields: { shop_duration: '4 years' } }));
  ok(await save(tokens.isha, { custom_fields: { lead_date: '2026-12-20T15:05' } }));
  ok(await save(tokens.isha, { district: 'Patna' }));
  const after = await lead('id = $1', [made.id]);
  assert.deepEqual([after.custom_fields.shop_duration, after.custom_fields.lead_date, after.district, after.state, after.contact_name], ['4 years', '2026-12-20T15:05', 'Patna', 'Bihar', 'Kamla Devi']);
  let lines = await edits();
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0].fields, ['custom_fields.shop_duration', 'custom_fields.lead_date', 'district']);
  assert.equal(lines[0].occurred_at.getTime(), after.updated_at.getTime(), 'so "Last changed" can name who it was');

  // someone else, then the first person again: a line each
  ok(await save(tokens.admin, { email: 'kamla@example.com' }));
  ok(await save(tokens.isha, { block: 'Danapur' }));
  assert.deepEqual((await edits()).map((l) => l.fields.join()), ['custom_fields.shop_duration,custom_fields.lead_date,district', 'email', 'block']);
  // after a note, and after a while
  ok(await call('POST', `/sales/leads/${made.id}/activities`, { token: tokens.isha, body: { type: 'NOTE', subject: 'First call', body: 'Wants a price' } }), 201);
  ok(await save(tokens.isha, { city: 'Patna' }));
  await query(`UPDATE crm_lead_activities SET occurred_at = now() - interval '16 minutes' WHERE id = (SELECT max(id) FROM crm_lead_activities WHERE lead_id = $1)`, [made.id]);
  ok(await save(tokens.isha, { pincode: '800001' }));
  lines = await edits();
  assert.deepEqual(lines.slice(3).map((l) => l.fields.join()), ['city', 'pincode']);

  // clearing one; and what is refused leaves the lead and the timeline alone
  ok(await save(tokens.isha, { district: null, custom_fields: { shop_duration: null } }));
  assert.equal((await lead('id = $1', [made.id])).district, null);
  assert.equal((await save(tokens.isha, { email: 'not an address' })).status, 400);
  assert.ok([403, 404].includes((await save(tokens.ravi, { city: 'Gaya' })).status), 'not his lead');
  const other = ok(await call('POST', '/sales/leads', { token: tokens.admin, body: { contact_name: 'Sita Devi', phone: '9811122244' } }), 201).lead;
  ok(await save(tokens.isha, { phone: '9811122244' }));
  const twin = await save(tokens.isha, { contact_name: 'Sita Devi' });
  assert.equal(twin.status, 409);
  assert.deepEqual([twin.body.details.duplicate.id, twin.body.details.duplicate.ref], [other.id, other.ref], 'the page links to it');
  assert.equal((await lead('id = $1', [made.id])).contact_name, 'Kamla Devi');
  assert.equal((await edits()).length, 5);
});
