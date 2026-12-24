/**
 * One list for where a lead stands: TeleCRM's statuses and the six stages.
 *
 *   L1  the list holds both without duplicates, and leads already here get the
 *       status that stands for their stage; one TeleCRM gave them stays
 *   L2  a stage that changes by any other road brings its status along
 *   L3  choosing a status on the lead page: no call, no attempt, same owner
 *   L4  closing a lead asks why where the status says so, and cancels follow-ups
 *   L5  a status added, renamed or removed; who may do it
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, closePool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';

let server;
let baseUrl;
let available = true;
const tokens = {};
const ids = {};

const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${baseUrl}/api/taskflow${path}`, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
};
const ok = (res, status = 200) => { assert.equal(res.status, status, JSON.stringify(res.body)); return res.body; };
const skip = (t) => { if (!available) { t.skip('no database'); return true; } return false; };
const statusId = async (key) => (await query('SELECT id FROM crm_call_statuses WHERE key = $1', [key])).rows[0]?.id;
const standing = async (id) => (await query(
  `SELECT l.status, s.key, l.call_attempts, l.owner_user_id, l.last_called_at, l.disqualify_reason, l.call_status_source FROM crm_leads l LEFT JOIN crm_call_statuses s ON s.id = l.call_status_id WHERE l.id = $1`, [id])).rows[0];
let n = 0;
const newLead = async (token, more = {}) => {
  n += 1;
  return ok(await call('POST', '/sales/leads', { token, body: { category: 'RETAILER', contact_name: `Lead ${n}`, phone: `98111${String(10000 + n)}`, ...more } }), 201).lead.id;
};
const setStatus = async (id, key, token, more = {}) => call('POST', `/sales/leads/${id}/call-status`, { token, body: { status_id: await statusId(key), log_call: false, ...more } });

before(async () => {
  assert.match(config.db.schema, /test/, 'refusing to run outside a test schema');
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('TEL', 'Tele-sales', '#2a78d6', 1)`);
  await query(`INSERT INTO workflow_statuses (name, slug, stage, color, position, is_default) VALUES ('To Do','to-do','todo','#3b82f6',1,TRUE), ('Done','done','done','#22c55e',2,FALSE), ('Cancelled','cancelled','cancelled','#94a3b8',3,FALSE)`);
  const password = await hashPassword('Password123!');
  for (const [key, role] of [['admin', 'admin'], ['manager', 'manager'], ['isha', 'member'], ['ravi', 'member']]) {
    const { rows } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password, phone)
       VALUES ($1,$2,$3,$4,(SELECT id FROM departments LIMIT 1),FALSE,'9800000099') RETURNING id`, [key, `stage-${key}@test.local`, password, role]);
    ids[key] = rows[0].id;
  }
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  for (const key of ['admin', 'manager', 'isha', 'ravi']) tokens[key] = (await call('POST', '/auth/login', { body: { email: `stage-${key}@test.local`, password: 'Password123!' } })).body.token;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

test('L1: one list without duplicates; leads already here get the status for their stage', async (t) => {
  if (skip(t)) return;
  const { rows: list } = await query('SELECT key, lifecycle FROM crm_call_statuses WHERE is_active');
  assert.equal(list.length, 16);
  for (const key of ['contacted', 'nurture', 'won', 'lost', 'hot', 'interested']) assert.equal(list.filter((s) => s.key === key).length, 1);
  assert.ok(!list.some((s) => ['qualifying', 'qualified'].includes(s.key)), 'Interested and Hot already say these');

  // leads as they were before the lists were merged
  const old = {};
  for (const k of ['new', 'contacted', 'qualifying', 'qualified', 'nurture', 'won', 'disqualified', 'converted', 'telecrm', 'unanswered', 'moved', 'touched']) old[k] = await newLead(tokens.isha);
  await query('ALTER TABLE crm_leads DISABLE TRIGGER crm_leads_status_follows_stage');
  for (const k of ['contacted', 'qualifying', 'qualified', 'nurture', 'won', 'disqualified', 'converted']) await query('UPDATE crm_leads SET status = $2, call_status_id = NULL WHERE id = $1', [old[k], k.toUpperCase()]);
  await query('UPDATE crm_leads SET call_status_id = NULL WHERE id = $1', [old.new]);
  const had = (id, status, key) => query(`UPDATE crm_leads SET status = $2, call_status_id = (SELECT id FROM crm_call_statuses WHERE key = $3), call_status_at = now() - interval '2 days' WHERE id = $1`, [id, status, key]);
  await had(old.telecrm, 'QUALIFIED', 'under-negotiation');
  await had(old.unanswered, 'QUALIFYING', 'busy'); // interested before, no answer this time
  await had(old.moved, 'NURTURE', 'interested');
  await query(`INSERT INTO crm_lead_activities (lead_id, type, subject, occurred_at) VALUES ($1, 'STATUS', 'Status: nurture', now() - interval '1 day')`, [old.moved]);
  await had(old.touched, 'CONTACTED', 'fresh');
  await query('ALTER TABLE crm_leads ENABLE TRIGGER crm_leads_status_follows_stage');

  const sql = await readFile(new URL('../src/db/migrations/056_merged_lead_stages.sql', import.meta.url), 'utf8');
  for (let i = 0; i < 2; i += 1) { // the second time changes nothing
    await query(sql);
    const got = {};
    for (const [k, id] of Object.entries(old)) got[k] = (await standing(id)).key;
    assert.deepEqual(got, { new: 'fresh', contacted: 'contacted', qualifying: 'interested', qualified: 'hot', nurture: 'nurture', won: 'won', disqualified: 'lost', converted: null,
      telecrm: 'under-negotiation', unanswered: 'busy', moved: 'nurture', touched: 'contacted' });
    assert.equal((await query('SELECT COUNT(*)::int AS n FROM crm_call_statuses')).rows[0].n, 16);
  }
  const { rows: [line] } = await query(`SELECT meta FROM crm_lead_activities WHERE lead_id = $1 AND type = 'STATUS'`, [old.moved]);
  assert.equal(line.meta.from_status_id, await statusId('interested'), 'what it replaced is kept on the timeline line');
  assert.equal((await standing(old.contacted)).status, 'CONTACTED', 'the stage underneath is as it was');
});

test('L2: a stage changed by another road brings its status along', async (t) => {
  if (skip(t)) return;
  const id = await newLead(tokens.isha);
  assert.equal((await standing(id)).key, 'fresh');
  ok(await call('PATCH', `/sales/leads/${id}`, { token: tokens.isha, body: { status: 'QUALIFIED' } }));
  assert.deepEqual([(await standing(id)).key, (await standing(id)).call_status_source], ['hot', 'USER']);
  ok(await call('PATCH', `/sales/leads/${id}`, { token: tokens.isha, body: { city: 'Indore' } }));
  assert.equal((await standing(id)).key, 'hot', 'editing something else leaves it alone');
  // a call that is not answered: the status says so, the stage they reached stays
  ok(await call('POST', `/sales/leads/${id}/call-status`, { token: tokens.isha, body: { status_id: await statusId('busy') } }));
  assert.deepEqual([(await standing(id)).key, (await standing(id)).status], ['busy', 'QUALIFIED']);
  // removed from the list: nothing stands in for it with another meaning
  await query(`UPDATE crm_call_statuses SET is_active = FALSE WHERE key = 'nurture'`);
  await query(`UPDATE crm_leads SET status = 'NURTURE' WHERE id = $1`, [id]);
  assert.equal((await standing(id)).key, null);
  await query(`UPDATE crm_call_statuses SET is_active = TRUE WHERE key = 'nurture'`);
  const rated = await newLead(tokens.isha, { rating: 4 });
  assert.equal((await standing(rated)).key, 'fresh', 'a lead added with stars has its status too');
});

test('L3: chosen on the lead page: no call, no attempt, the same owner', async (t) => {
  if (skip(t)) return;
  const id = await newLead(tokens.isha);
  ok(await setStatus(id, 'interested', tokens.isha));
  const now = await standing(id);
  assert.deepEqual([now.key, now.status, now.call_attempts, now.last_called_at], ['interested', 'QUALIFYING', 0, null]);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM crm_calls WHERE lead_id = $1', [id])).rows[0].n, 0);

  await query('UPDATE crm_leads SET owner_user_id = NULL WHERE id = $1', [id]);
  ok(await setStatus(id, 'hot', tokens.manager));
  assert.deepEqual([(await standing(id)).key, (await standing(id)).owner_user_id], ['hot', null], 'nobody took it by setting its status');
  assert.ok([403, 404].includes((await setStatus(id, 'busy', tokens.ravi)).status), 'not for someone who may not change the lead');
  assert.equal((await standing(id)).key, 'hot');
});

test('L4: closing a lead asks why where it should, and cancels its follow-ups', async (t) => {
  if (skip(t)) return;
  const id = await newLead(tokens.isha);
  ok(await call('POST', '/sales/followups', { token: tokens.isha, body: { lead_id: id, kind: 'CALL', due_at: new Date(Date.now() + 86400_000).toISOString() } }), 201);
  assert.equal((await setStatus(id, 'lost', tokens.isha)).status, 400);
  assert.equal((await standing(id)).status, 'NEW');
  ok(await setStatus(id, 'lost', tokens.isha, { lost_reason: 'Price too high' }));
  const now = await standing(id);
  assert.deepEqual([now.key, now.status, now.disqualify_reason], ['lost', 'DISQUALIFIED', 'Price too high']);
  const { rows } = await query('SELECT crm_cancel_reason FROM tasks WHERE crm_lead_id = $1', [id]);
  assert.match(rows[0].crm_cancel_reason, /Price too high/);
  ok(await setStatus(id, 'interested', tokens.isha));
  assert.equal((await standing(id)).status, 'QUALIFYING', 'another status opens it again');
});

test('L5: a kind of lost is added, renamed and removed by whoever may change the settings', async (t) => {
  if (skip(t)) return;
  const body = { label: 'Wrong number', lifecycle: 'DISQUALIFIED', outcome: 'NOT_CONNECTED' };
  assert.equal((await call('POST', '/sales/call-statuses', { token: tokens.isha, body })).status, 403);
  const { status } = ok(await call('POST', '/sales/call-statuses', { token: tokens.admin, body }), 201);
  const id = await newLead(tokens.isha);
  ok(await setStatus(id, 'wrong-number', tokens.isha));
  assert.deepEqual([(await standing(id)).status, (await standing(id)).disqualify_reason], ['DISQUALIFIED', 'Wrong number']);
  const lost = ok(await call('GET', '/sales/leads?view=disqualified', { token: tokens.isha })).leads.find((l) => l.id === id);
  assert.equal(lost.call_status_label, 'Wrong number', 'under Lost in the lead list, by its own name');

  ok(await call('PATCH', `/sales/call-statuses/${status.id}`, { token: tokens.admin, body: { label: 'Number is wrong' } }));
  ok(await call('PATCH', `/sales/call-statuses/${status.id}`, { token: tokens.admin, body: { is_active: false } }));
  const kept = ok(await call('GET', `/sales/leads/${id}`, { token: tokens.isha })).lead;
  assert.deepEqual([kept.call_status_label, kept.status], ['Number is wrong', 'DISQUALIFIED'], 'renamed on the lead, which keeps it once it is removed');
  assert.equal((await setStatus(await newLead(tokens.isha), 'wrong-number', tokens.isha)).status, 400, 'not offered any more');
});
