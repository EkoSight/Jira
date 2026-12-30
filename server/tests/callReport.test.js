/**
 * Reports → Calls:
 *
 *   C1  the totals count calls once each, whatever they are linked to: a call
 *       on a converted lead's deal stays with the lead, one on an organization
 *       with the organization; marked repeats, unlinked calls and TeleCRM leads
 *       are left out, the first two stated
 *   C2  every bar, breakdown row and person opens a list with the same count
 *   C3  days are local days: 23:59 and 00:00 India time fall on either side
 *   C4  the bars: hours, days, weeks and months, with nothing between them lost
 *   C5  caller means who made the call, not who owns the lead
 *   C6  sales are the won commercial deals, CSR and other currencies apart
 *   C7  record-level access limits every number and list alike; an export needs
 *       its permission, and phone numbers need theirs
 *   C8  a request that makes no sense is refused, not guessed at
 *
 * Every name and number here is made up.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, closePool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { BREAK_DOWN_BY, bucketsFor } from '../src/services/sales/callReport.js';

let server;
let baseUrl;
let available = true;
const tokens = {};
const ids = {};

const raw = (method, path, { token, body } = {}) => fetch(`${baseUrl}/api/taskflow${path}`, {
  method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
});
const call = async (method, path, options) => { const res = await raw(method, path, options); return { status: res.status, body: await res.json().catch(() => null) }; };
const ok = (res, status = 200) => { assert.equal(res.status, status, JSON.stringify(res.body)); return res.body; };
const skip = (t) => { if (!available) { t.skip('no database'); return true; } return false; };
const get = async (path, params = {}, who = 'admin') => ok(await call('GET', `/sales/reports/calls${path}?${new URLSearchParams({ ...WEEK, ...params })}`, { token: tokens[who] }));
const sum = (rows, key) => rows.reduce((n, r) => n + Number(r[key]), 0);

// Monday to Sunday, a week in the past
const WEEK = { from: '2026-11-16', to: '2026-11-22' };
const at = (day, time) => new Date(`2026-11-${day}T${time}+05:30`);

async function addLead(key, { name, owner, status = 'CONTACTED', stage = 'busy', category = 'RETAILER', state = 'Madhya Pradesh', destination = 'TASKFLOW', routing = 'ACTIVE', reason = null, rating = null, source = null, fields = {} }) {
  const { rows } = await query(
    `INSERT INTO crm_leads (ref, contact_name, phone, category, destination, routing_status, status, owner_user_id, state, disqualify_reason, rating, source_id, custom_fields, call_status_id, captured_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,(SELECT id FROM crm_call_statuses WHERE key = $14),'2026-10-05T06:00:00Z') RETURNING id`,
    [`CR-${key}`, name, `+9198000000${String(Object.keys(ids).length).padStart(2, '0')}`, category, destination, routing, status, owner, state, reason, rating, source, fields, stage],
  );
  ids[key] = rows[0].id;
}
async function addCall({ who, lead = null, account = null, deal = null, when, outcome = 'CONNECTED', status = outcome === 'NO_ANSWER' ? 'NO_ANSWER' : outcome === 'BUSY' ? 'BUSY' : 'COMPLETED', sec = null, source = null, voided = false }) {
  await query(
    `INSERT INTO crm_calls (provider, direction, status, outcome, agent_user_id, lead_id, account_id, opportunity_id, started_at, duration_sec, duration_source, voided_at)
     VALUES ('manual','OUTBOUND',$1,$2,$3,$4,$5,$6,$7,$8,$9,CASE WHEN $10 THEN now() END)`,
    [status, outcome, who, lead, account, deal, when, sec, source, voided],
  );
}

before(async () => {
  assert.match(config.db.schema, /test/, 'refusing to run outside a test schema');
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  const { rows: [dept] } = await query(`INSERT INTO departments (key, name, color, position) VALUES ('TEL', 'Tele-sales', '#2a78d6', 1) RETURNING id`);
  const password = await hashPassword('Password123!');
  for (const [key, role] of [['admin', 'admin'], ['asha', 'member'], ['kiran', 'member'], ['vivek', 'member']]) {
    const { rows } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password) VALUES ($1,$2,$3,$4,$5,FALSE) RETURNING id`,
      [`${key[0].toUpperCase()}${key.slice(1)}`, `cr-${key}@test.local`, password, role, dept.id],
    );
    ids[key] = rows[0].id;
  }
  const { rows: [src] } = await query('SELECT id FROM crm_sources ORDER BY id LIMIT 1');
  ids.source = src.id;

  await addLead('busy', { name: 'Ramesh Patel', owner: ids.asha, stage: 'busy', source: src.id, fields: { service_needed: ['clinic_setup', 'kit'] } });
  await addLead('lost', { name: 'Sunita Yadav', owner: ids.asha, stage: 'lost', status: 'DISQUALIFIED', reason: 'Price too high', state: 'Gujarat', category: 'FPO' });
  await addLead('hot', { name: 'Prakash Jadhav', owner: ids.kiran, stage: 'hot', rating: 5 });
  await addLead('converted', { name: 'Meena Chouhan', owner: ids.kiran, stage: 'interested', status: 'CONVERTED', category: 'B2B_CORPORATE' });
  await addLead('telecrm', { name: 'Handed Over', owner: null, destination: 'TELECRM', routing: 'HANDED_OFF' });

  const account = async (name, category) => (await query(`INSERT INTO accounts (name, lead_category, owner_user_id) VALUES ($1,$2,$3) RETURNING id`, [name, category, ids.kiran])).rows[0].id;
  ids.org = await account('Made-up Agro', 'B2B_CORPORATE');
  ids.org2 = await account('Made-up Seeds', 'B2B_CORPORATE');
  ids.csr = await account('Made-up Trust', 'CSR_NGO');
  const deal = async (name, accountId, pipeline, { value, currency = 'INR', closed, owner = ids.kiran, lead = null }) => (await query(
    `INSERT INTO opportunities (name, account_id, pipeline_id, status, closed_at, agreed_value, currency, owner_user_id, source_lead_id)
     VALUES ($1,$2,(SELECT id FROM crm_pipelines WHERE key = $3),'WON',$4,$5,$6,$7,$8) RETURNING id`,
    [name, accountId, pipeline, closed, value, currency, owner, lead],
  )).rows[0].id;
  ids.deal = await deal('Clinic set-up', ids.org, 'b2b', { value: '32500.50', closed: at(18, '23:59:00'), lead: ids.converted });
  await deal('Second order', ids.org2, 'b2b', { value: '10000.25', closed: at(20, '12:00:00'), owner: ids.asha });
  await deal('In dollars', ids.org2, 'b2b', { value: '900', currency: 'USD', closed: at(20, '13:00:00') });
  await deal('Village programme', ids.csr, 'csr', { value: '500000', closed: at(19, '12:00:00') });
  await deal('Won before', ids.org2, 'b2b', { value: '70000', closed: at(15, '23:59:00') });

  // Monday: Asha, on her own lead twice and on Kiran's once; Kiran once
  await addCall({ who: ids.asha, lead: ids.busy, when: at(16, '10:05:00'), outcome: 'BUSY' });
  await addCall({ who: ids.asha, lead: ids.busy, when: at(16, '15:30:00'), outcome: 'CONNECTED', sec: 120, source: 'DEVICE_LOG' });
  await addCall({ who: ids.asha, lead: ids.hot, when: at(16, '15:45:00'), outcome: 'INTERESTED', sec: 60, source: 'TYPED' });
  await addCall({ who: ids.kiran, lead: ids.hot, when: at(16, '16:00:00'), outcome: 'LEFT_MESSAGE', sec: 20, source: 'ESTIMATED' });
  // Tuesday 23:59 and Wednesday 00:00, India time
  await addCall({ who: ids.kiran, lead: ids.lost, when: at(17, '23:59:30'), outcome: 'NOT_INTERESTED', sec: 45, source: 'TYPED' });
  await addCall({ who: ids.kiran, lead: ids.lost, when: at(18, '00:00:00'), outcome: 'NO_ANSWER' });
  // on the deal of a lead since converted, on an organization, and dialled with no outcome
  await addCall({ who: ids.kiran, account: ids.org, deal: ids.deal, when: at(19, '11:00:00'), outcome: 'CONNECTED', sec: 300, source: 'DEVICE_LOG' });
  await addCall({ who: ids.kiran, lead: ids.converted, when: at(19, '12:00:00'), outcome: 'WRONG_NUMBER' });
  await addCall({ who: ids.asha, account: ids.org2, when: at(20, '11:00:00'), outcome: 'CONNECTED', sec: 30, source: 'TYPED' });
  await addCall({ who: ids.asha, lead: ids.busy, when: at(22, '23:59:59'), outcome: 'NOT_GIVEN', status: 'DIALLED' });
  // left out: a marked repeat, one linked to nothing, a TeleCRM lead, and the weeks around it
  await addCall({ who: ids.asha, lead: ids.busy, when: at(16, '10:06:00'), voided: true });
  await addCall({ who: ids.asha, when: at(17, '10:00:00') });
  await addCall({ who: ids.asha, lead: ids.telecrm, when: at(17, '10:00:00') });
  await addCall({ who: ids.asha, lead: ids.busy, when: at(15, '23:59:59') });
  await addCall({ who: ids.asha, lead: ids.busy, when: at(23, '00:00:00') });

  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  for (const key of ['admin', 'asha', 'kiran', 'vivek']) tokens[key] = (await call('POST', '/auth/login', { body: { email: `cr-${key}@test.local`, password: 'Password123!' } })).body.token;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

test('C1: totals count each call once, with its lead or organization, and state what was left out', async (t) => {
  if (skip(t)) return;
  const r = await get('');
  assert.equal(r.totals.calls, 10);
  // the deal's call belongs to the lead it came from, so Meena counts once
  assert.equal(r.totals.leads, 4);
  assert.equal(r.totals.organizations, 1);
  // reached someone: not busy, no answer, wrong number, a left message, or no outcome given
  assert.equal(r.totals.connected, 5);
  assert.equal(r.totals.connect_rate, 50);
  assert.equal(r.totals.talk_seconds, 575);
  assert.deepEqual([r.totals.talk_measured_seconds, r.totals.talk_typed_seconds, r.totals.talk_estimated_seconds], [420, 135, 20]);
  assert.equal(r.repeats, 1);
  assert.equal(r.unlinked, 1);
});

test('C2: every bar, breakdown row and person opens a list with the same count', async (t) => {
  if (skip(t)) return;
  const r = await get('');
  const same = async (what, params, { calls, records }) => {
    const list = await get('/records', params);
    if (calls !== undefined) { assert.equal(list.total.calls, calls, `${what}: calls`); assert.equal(sum(list.rows, 'calls'), calls, `${what}: calls in the rows`); }
    if (records !== undefined) { assert.equal(list.total.records, records, `${what}: records`); assert.equal(list.rows.length, records, `${what}: rows`); }
  };
  await same('everything', {}, { calls: r.totals.calls, records: r.totals.leads + r.totals.organizations });
  for (const b of r.buckets) {
    await same(b.key, { bucket: b.key }, { calls: b.calls });
    await same(`${b.key} orders`, { bucket: b.key, kind: 'orders' }, { records: b.orders });
  }
  assert.equal(sum(r.buckets, 'calls'), r.totals.calls);
  assert.equal(sum(r.buckets, 'connected'), r.totals.connected);
  assert.equal(sum(r.buckets, 'talk_seconds'), r.totals.talk_seconds);
  for (const p of r.people) {
    await same(p.full_name, { person_id: p.id }, { calls: p.calls, records: p.leads });
    await same(`${p.full_name} connected`, { person_id: p.id, connected: '1' }, { calls: p.connected });
    await same(`${p.full_name} orders`, { person_id: p.id, kind: 'orders' }, { records: p.orders });
  }
  assert.equal(sum(r.people, 'calls'), r.totals.calls);
  assert.equal(sum(r.people, 'orders'), r.totals.orders);

  for (const by of [...BREAK_DOWN_BY, 'cf:service_needed']) {
    for (const split of ['', 'caller', 'result']) {
      const d = await get('/breakdown', { by, split });
      assert.ok(d.rows.length, `${by} has rows`);
      for (const row of d.rows) {
        assert.ok(row.label, `${by} ${row.value} has a name`);
        await same(`${by} = ${row.value}`, { by, value: row.value }, { calls: row.calls, records: row.leads });
        if (split) assert.equal(Object.values(row.parts).reduce((a, b) => a + b, 0), row.calls, `${by} ${row.value}: the parts add up`);
      }
      // one value per call, except a question with several answers, and lost reasons, which only lost leads have
      if (!by.startsWith('cf:')) assert.equal(sum(d.rows, 'calls'), d.total.calls, by);
      if (by !== 'lost') assert.equal(d.total.calls, r.totals.calls, by);
    }
  }
  const lost = await get('/breakdown', { by: 'lost' });
  assert.deepEqual(lost.rows.map((x) => [x.label, x.leads, x.calls]), [['Price too high', 1, 2]]);
  const made = await get('/breakdown', { by: 'made' });
  assert.deepEqual(made.rows.map((x) => [x.label, x.leads, x.calls]), [['1 call', 1, 1], ['2 calls', 3, 6], ['3 calls', 1, 3]]);
  const service = await get('/breakdown', { by: 'cf:service_needed' });
  assert.equal(service.rows.find((x) => x.value === 'kit').calls, 3, 'a lead with two answers counts under both');
  assert.equal(service.total.calls, 10, 'but once in the total');
  const result = await get('/breakdown', { by: 'result' });
  assert.equal(result.rows.find((x) => x.value === 'CONNECTED').calls, r.totals.connected);
  // newest call first, or the longest talked with
  const newest = await get('/records');
  assert.equal(newest.rows[0].name, 'Ramesh Patel');
  assert.equal(newest.rows[0].last_result_label, 'Outcome not given');
  assert.equal((await get('/records', { sort: 'talk' })).rows[0].name, 'Meena Chouhan');
});

test('C3: a day is a local day', async (t) => {
  if (skip(t)) return;
  const { buckets } = await get('');
  assert.deepEqual(buckets.map((b) => b.calls), [4, 1, 1, 2, 1, 0, 1]);
  assert.equal(buckets[2].orders, 1, 'won at 23:59 on Wednesday');
  const day = await get('', { from: '2026-11-16', to: '2026-11-16' });
  assert.equal(day.unit, 'hour');
  assert.equal(day.buckets.length, 24);
  assert.deepEqual([10, 15, 16].map((h) => day.buckets[h].calls), [1, 2, 1]);
  const list = await get('/records', { from: '2026-11-16', to: '2026-11-16', bucket: 'h:15' });
  assert.equal(list.total.calls, 2);
});

test('C4: the period is cut into bars with no gap and no overlap', () => {
  for (const [from, to, unit, count] of [['2026-11-16', '2026-11-22', 'day', 7], ['2026-02-01', '2026-02-28', 'day', 28], ['2026-10-01', '2026-11-30', 'week', 9],
    ['2026-04-01', '2027-03-31', 'month', 12], ['2026-01-15', '2026-12-10', 'month', 12]]) {
    const { unit: u, buckets } = bucketsFor(from, to);
    assert.equal(u, unit, `${from} to ${to}`);
    assert.equal(buckets.length, count, `${from} to ${to}`);
    assert.equal(buckets[0].from, from);
    assert.equal(buckets.at(-1).to, to);
    for (let i = 1; i < buckets.length; i += 1) assert.equal(Date.parse(buckets[i].from) - Date.parse(buckets[i - 1].to), 86_400_000);
  }
});

test('C5: the caller filter is who made the call; category and source are the lead’s', async (t) => {
  if (skip(t)) return;
  const asha = await get('', { caller_id: ids.asha });
  assert.equal(asha.totals.calls, 5);
  assert.deepEqual(asha.people.map((p) => p.full_name), ['Asha']);
  const list = await get('/records', { caller_id: ids.asha });
  assert.ok(list.rows.some((x) => x.name === 'Prakash Jadhav' && x.owner_name === 'Kiran' && x.calls === 1), 'her call to Kiran’s lead, and only hers');
  assert.equal((await get('', { category: 'FPO' })).totals.calls, 2);
  assert.equal((await get('', { source_id: ids.source })).totals.calls, 3);
});

test('C6: sales are won commercial deals; CSR is not in them, another currency is said and not added', async (t) => {
  if (skip(t)) return;
  const r = await get('');
  assert.equal(r.totals.orders, 3);
  assert.equal(r.totals.sales, '42500.75');
  assert.equal(r.totals.orders_other_currency, 1);
  assert.equal(sum(r.buckets, 'orders'), 3);
  assert.equal(sum(r.buckets, 'sales').toFixed(2), '42500.75');
  assert.equal(sum(r.people, 'sales').toFixed(2), '42500.75');
  assert.equal(r.people.find((p) => p.full_name === 'Kiran').sales, '32500.50');
  const orders = await get('/records', { kind: 'orders' });
  assert.equal(orders.total.sales, '42500.75');
  assert.deepEqual(orders.rows.map((o) => o.name), ['In dollars', 'Second order', 'Clinic set-up']);
  assert.equal((await get('', { currency: 'USD' })).totals.sales, '900.00');
  assert.equal((await get('', { caller_id: ids.asha })).totals.sales, '10000.25', 'a caller’s sales are the deals they own');
});

test('C7: what a person may see limits the numbers, the lists and the export alike', async (t) => {
  if (skip(t)) return;
  const sheet = async (params, who = 'admin') => {
    const res = await raw('GET', `/sales/exports/calls-report?${new URLSearchParams({ ...WEEK, ...params })}`, { token: tokens[who] });
    if (res.status !== 200) return { status: res.status };
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await res.arrayBuffer()));
    const rows = [];
    wb.worksheets[0].eachRow((row) => rows.push(row.values.slice(1)));
    return { status: 200, header: rows[0], rows: rows.slice(1) };
  };
  const all = await sheet({});
  assert.equal(all.rows.length, 5);
  assert.equal(all.rows.reduce((n, r) => n + r[all.header.indexOf('Calls')], 0), 10);
  assert.ok(all.header.includes('Phone'));
  assert.equal((await sheet({ by: 'result', value: 'BUSY' })).rows.length, 1);
  assert.equal((await sheet({ kind: 'orders' })).rows.length, 3);
  const { rows: [audit] } = await query(`SELECT summary FROM crm_audit_events WHERE action = 'CRM_EXPORT' ORDER BY id DESC LIMIT 1`);
  assert.equal(audit.summary, 'calls report orders: 3 row(s)');

  await query(`UPDATE users SET revoked_permissions = ARRAY['crm.export'] WHERE id = $1`, [ids.vivek]);
  assert.equal((await sheet({}, 'vivek')).status, 403);
  await query(`UPDATE users SET extra_permissions = ARRAY['crm.export'], revoked_permissions = ARRAY['crm.export.sensitive'] WHERE id = $1`, [ids.asha]);
  const plain = await sheet({}, 'asha');
  assert.equal(plain.status, 200);
  assert.ok(!plain.header.includes('Phone'));

  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { visibility: { agents: 'OWN', enforced: true } } }));
  // Asha: the five calls she made, and Kiran's two on her lost lead
  const mine = await get('', {}, 'asha');
  assert.equal(mine.totals.calls, 7);
  const list = await get('/records', {}, 'asha');
  assert.equal(list.total.calls, 7);
  assert.equal(list.rows.find((x) => x.name === 'Prakash Jadhav').can_open, false, 'she called him, but he is Kiran’s lead');
  assert.equal(list.rows.find((x) => x.name === 'Ramesh Patel').can_open, true);
  assert.equal(mine.totals.orders, 1);
  assert.equal((await sheet({}, 'asha')).rows.length, list.total.records);
  const none = await get('', {}, 'vivek');
  assert.equal(none.totals.calls, 0);
  assert.equal(none.totals.connect_rate, null);
  assert.deepEqual(none.people, []);
  assert.equal(none.repeats + none.unlinked, 0);
  assert.equal((await get('/records', { person_id: ids.kiran }, 'vivek')).total.calls, 0);
});

test('C8: a request that makes no sense is refused', async (t) => {
  if (skip(t)) return;
  const refused = async (path, params) => assert.equal((await call('GET', `/sales/reports/calls${path}?${new URLSearchParams({ ...WEEK, ...params })}`, { token: tokens.admin })).status, 400, `${path} ${JSON.stringify(params)}`);
  await refused('', { from: '2026-11-30', to: '2026-11-01' });
  await refused('', { from: '2026-02-30', to: '2026-03-10' });
  await refused('', { from: '1900-01-01' });
  await refused('', { caller_id: 'x' });
  await refused('/breakdown', { by: 'toString' });
  await refused('/breakdown', { by: 'cf:not_a_field' });
  await refused('/breakdown', { split: 'owner' });
  await refused('/records', { bucket: 'd:2026-11-01:2026-11-30' });
  await refused('/records', { person_id: '-1' });
  assert.equal((await call('GET', '/sales/reports/calls')).status, 401);
});
