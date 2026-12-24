/**
 * Leads from a linked Google Sheet:
 *
 *   G1  the form's own headings are read, Hindi and all; a tab without a name
 *       or a number column is refused
 *   G2  a new row is a complete lead, dated and assigned like any other
 *   G3  a number TaskFlow has, however it is written, adds a note and no lead
 *   G4  a row sent twice, or twice at once, changes nothing more
 *   G5  old rows: no note, no automation, their own date
 *   G6  a row that cannot be used says why, and the rest go in
 *   G7  a sheet's key opens only the sheet's address, until it is revoked
 *   G8  the script: linking, form answers, typed rows, sorting, TaskFlow down
 *   G9  the script: old rows by date, both days included, in batches of 50
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, closePool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { headingKey } from '../src/services/sales/sheetLeads.js';
import { sheetScript } from '../src/services/sales/sheetScript.js';
import { openSheet } from './support/googleSheet.js';

const HEADER = ['Timestamp', 'Full Name (पूरा नाम)', ' Mobile Number (मोबाइल नंबर)', 'Email ID (ईमेल आईडी) Optional', 'State ',
  'You are associated with agriculture as (आप कृषि से किस रूप में जुड़े हैं?)', 'How did you hear about us? (आपको हमारे बारे में कहाँ से जानकारी मिली?)'];

let server;
let baseUrl;
let available = true;
let admin;
let member;
let isha;
let key;

const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${baseUrl}/api/taskflow${path}`, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const ok = (res, status = 200) => { assert.equal(res.status, status, JSON.stringify(res.body)); return res.body; };
const skip = (t) => { if (!available) { t.skip('no database'); return true; } return false; };
const newSheet = async (name = 'Website enquiries') => {
  const made = ok(await call('POST', '/sales/capture/sheets', { token: admin, body: { name } }), 201);
  return { ...made, key: made.script.match(/"key": "(tfk_[^"]+)"/)[1] };
};
const send = (rows, { header = HEADER, old = false, token = key } = {}) =>
  call('POST', '/s/sheet', { token, body: { header, old, rows: rows.map((values, i) => ({ row: i + 2, values })) } });
const one = async (values, options) => ok(await send([values], options)).results[0];
let seq = 9811100000;
const phone = () => String(seq++);
const leadBy = async (ref) => (await query('SELECT l.*, s.key AS source FROM crm_leads l LEFT JOIN crm_sources s ON s.id = l.source_id WHERE l.ref = $1', [ref])).rows[0];
const notes = async (id) => (await query(`SELECT subject, body, direction, occurred_at FROM crm_lead_activities WHERE lead_id = $1 AND type = 'NOTE' ORDER BY id`, [id])).rows;
const leadCount = async () => (await query('SELECT count(*)::int AS n FROM crm_leads')).rows[0].n;
const row = (over = {}) => {
  const r = { at: '2026-12-20 10:30:00', name: 'Rohit Parmar', phone: phone(), email: '', state: 'Madhya Pradesh', role: 'किसान (Farmer)', heard: 'Instagram', ...over };
  return [r.at, r.name, r.phone, r.email, r.state, r.role, r.heard];
};

before(async () => {
  assert.match(config.db.schema, /test/, 'refusing to run outside a test schema');
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('TEL', 'Tele-sales', '#2a78d6', 1)`);
  await query(`INSERT INTO workflow_statuses (name, slug, stage, color, position, is_default) VALUES ('To Do','to-do','todo','#3b82f6',1,TRUE), ('Done','done','done','#22c55e',2,FALSE)`);
  const password = await hashPassword('Password123!');
  for (const [name, role] of [['Admin', 'admin'], ['Isha', 'member']]) {
    const { rows } = await query(`INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password) VALUES ($1,$2,$3,$4,1,FALSE) RETURNING id`,
      [name, `sheet-${name.toLowerCase()}@test.local`, password, role]);
    if (name === 'Isha') isha = rows[0].id;
  }
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  const login = async (who) => ok(await call('POST', '/auth/login', { body: { email: `sheet-${who}@test.local`, password: 'Password123!' } })).token;
  admin = await login('admin');
  member = await login('isha');
  ok(await call('PUT', '/sales/settings', { token: admin, body: { assignment: { fallbackUserId: isha } } }));
  key = (await newSheet()).key;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

test('G1: the form\'s headings are read, and a tab without a name or number is refused', async (t) => {
  if (skip(t)) return;
  assert.equal(headingKey(HEADER[3]), 'email id');
  assert.equal(headingKey(HEADER[6]), 'how did you hear about us');
  const check = ok(await call('POST', '/s/sheet/check', { token: key, body: { header: [...HEADER, 'Status', 'District', 'Remarks by Ravi'] } }));
  assert.deepEqual(check.recognised.map((c) => c.fills), ['Created date', 'Full name', 'Mobile number', 'Email', 'State', 'Associated with agriculture as', 'How did they hear about us', 'District']);
  assert.deepEqual(check.ignored, ['Status', 'Remarks by Ravi'], 'the team\'s own columns are left alone');
  assert.equal(check.phone, HEADER[2]);
  assert.equal(check.timestamp, 'Timestamp');
  const none = await call('POST', '/s/sheet/check', { token: key, body: { header: ['Timestamp', 'Full Name'] } });
  assert.equal(none.status, 400);
  assert.match(none.body.error, /mobile number/);
});

test('G2: a new row is a complete lead, Hindi or English', async (t) => {
  if (skip(t)) return;
  const r = await one(row({ phone: '+91 98765 40001', email: 'rohit@demo.example', role: 'एफपीओ / एफपीसी FPO / FPC', heard: 'इंस्टाग्राम' }));
  assert.equal(r.result, 'added');
  const l = await leadBy(r.ref);
  assert.equal(l.contact_name, 'Rohit Parmar');
  assert.equal(l.phone_normalized, '919876540001');
  assert.equal(l.email, 'rohit@demo.example');
  assert.equal(l.state, 'Madhya Pradesh');
  assert.equal(l.custom_fields.agri_role, 'fpo_member');
  assert.equal(l.category, 'FPO');
  assert.equal(l.source, 'instagram');
  assert.equal(l.entry_channel, 'SHEET');
  assert.equal(l.source_system, 'Website enquiries');
  assert.equal(l.captured_at.toISOString(), '2026-12-20T05:00:00.000Z', 'the sheet\'s time is India time');
  assert.equal(l.owner_user_id, isha, 'assigned by the rules');
  const { rows: events } = await query(`SELECT 1 FROM crm_events WHERE type = 'lead.captured' AND entity_id = $1`, [l.id]);
  assert.equal(events.length, 1, 'automation hears of it');
  const english = await leadBy((await one(row({ role: 'Agri Retailer or Shop Owner', heard: 'Facebook' }))).ref);
  assert.equal(english.category, 'RETAILER');
  assert.equal(english.source, 'facebook');
  // an answer that fits no choice is kept, and is not taken for the first call
  const odd = await leadBy((await one(row({ role: 'Bee keeper', heard: 'A poster in Nagpur' }))).ref);
  const [note] = await notes(odd.id);
  assert.match(note.subject, /Also in Website enquiries/);
  assert.match(note.body, /Bee keeper/);
  assert.match(note.body, /A poster in Nagpur/);
});

test('G3: a number TaskFlow has adds a note, and changes nothing else', async (t) => {
  if (skip(t)) return;
  const made = ok(await call('POST', '/sales/leads', { token: member, body: { contact_name: 'Known Person', phone: '98765 40002', owner_user_id: isha } }), 201).lead;
  const before = await leadCount();
  for (const [i, written] of ['9876540002', '+91-98765-40002', '09876540002'].entries()) {
    const r = await one(row({ phone: written, name: `Other Name ${i}`, state: 'Gujarat', at: `2026-12-2${i} 09:00:00` }));
    assert.equal(r.result, 'already');
    assert.equal(r.ref, made.ref);
  }
  assert.equal(await leadCount(), before);
  const l = await leadBy(made.ref);
  assert.equal(l.contact_name, 'Known Person');
  assert.equal(l.state, null);
  assert.equal(l.status, 'NEW', 'a repeat enquiry is not a contact');
  assert.equal(l.first_response_at, null);
  const said = await notes(l.id);
  assert.equal(said.length, 3);
  assert.equal(said[0].subject, 'Enquired again from Website enquiries');
  assert.equal(said[0].body, 'Full Name (पूरा नाम): Other Name 0\nState: Gujarat\nYou are associated with agriculture as (आप कृषि से किस रूप में जुड़े हैं?): किसान (Farmer)\nHow did you hear about us? (आपको हमारे बारे में कहाँ से जानकारी मिली?): Instagram');
  // the lead's second number counts too
  const wa = ok(await call('POST', '/sales/leads', { token: member, body: { contact_name: 'Two Numbers', phone: phone(), whatsapp_phone: '9876540003' } }), 201).lead;
  assert.equal((await one(row({ phone: '9876540003' }))).ref, wa.ref);
  // an archived lead says so in the sheet
  ok(await call('POST', `/sales/leads/${wa.id}/archive`, { token: admin, body: { reason: 'test' } }));
  assert.deepEqual(await one(row({ phone: '9876540003' })), { row: 2, result: 'already', ref: wa.ref, message: 'archived' });
});

test('G4: a row sent twice, or twice at once, is stored once', async (t) => {
  if (skip(t)) return;
  const r = row();
  const first = await one(r);
  assert.deepEqual(await one(r), first);
  assert.equal((await notes((await leadBy(first.ref)).id)).length, 0);
  const again = row({ phone: r[2], at: '2026-12-21 10:00:00' });
  assert.equal((await one(again)).result, 'already');
  assert.equal((await one(again)).result, 'already');
  assert.equal((await notes((await leadBy(first.ref)).id)).length, 1, 'one note for one row');
  const before = await leadCount();
  const p = phone();
  const together = await Promise.all([0, 1, 2, 3].map((i) => one(row({ phone: p, at: `2026-12-19 0${i}:00:00` }))));
  assert.equal(await leadCount(), before + 1);
  assert.deepEqual(together.map((x) => x.result).sort(), ['added', 'already', 'already', 'already']);
});

test('G5: old rows are history', async (t) => {
  if (skip(t)) return;
  const token = (await newSheet('Old enquiries')).key;
  const p = phone();
  const r = await one(row({ phone: p, at: '2026-11-02 18:05:00' }), { old: true, token });
  const l = await leadBy(r.ref);
  assert.equal(l.captured_at.toISOString(), '2026-11-02T12:35:00.000Z');
  assert.equal(l.entry_channel, 'IMPORT', 'the first-response clock leaves it alone');
  assert.equal(l.owner_user_id, isha);
  assert.equal((await query(`SELECT 1 FROM crm_events WHERE type = 'lead.captured' AND entity_id = $1`, [l.id])).rows.length, 0);
  assert.equal((await one(row({ phone: p, at: '2026-11-03 10:00:00' }), { old: true, token })).result, 'already');
  assert.equal((await notes(l.id)).length, 0, 'no "enquired again"');
});

test('G6: a row that cannot be used says why, and the rest go in', async (t) => {
  if (skip(t)) return;
  const token = (await newSheet('Mixed')).key;
  const good = row();
  const { results } = ok(await send([row({ phone: '12' }), row({ phone: '' }), row({ name: ' ' }), row({ phone: '9.87654E+09' }), row({ phone: '9876543210 / 9876543211' }), good,
    row({ email: 'not an email' }), row({ at: 'last week' }), row({ at: '2031-01-01 10:00:00' })], { token }));
  assert.deepEqual(results.map((r) => r.result), ['check', 'check', 'check', 'check', 'check', 'added', 'added', 'added', 'added']);
  assert.match(results[0].message, /"12" is not a phone number/);
  assert.match(results[1].message, /mobile number is missing/);
  assert.match(results[2].message, /full name is missing/);
  assert.equal((await leadBy(results[6].ref)).email, null);
  for (const i of [7, 8]) assert.ok(Math.abs((await leadBy(results[i].ref)).captured_at - Date.now()) < 60_000, 'a date that makes no sense is now');
  const many = await send(Array.from({ length: 51 }, () => row()), { token });
  assert.equal(many.status, 400);
  assert.match(many.body.error, /at most 50/);
});

test('G7: a sheet\'s key opens only the sheet\'s address, until it is revoked', async (t) => {
  if (skip(t)) return;
  const made = await newSheet('To revoke');
  const api = ok(await call('POST', '/sales/capture/keys', { token: admin, body: { name: 'Website' } }), 201).key.key;
  assert.equal((await call('POST', '/s/leads', { token: made.key, body: { name: 'X', phone: phone() } })).status, 401);
  assert.equal((await call('POST', `/s/hooks/${made.key}`, { body: { name: 'X', phone: phone() } })).status, 401);
  assert.equal((await send([row()], { token: api })).status, 401);
  assert.equal((await send([row()], { token: 'tfk_nothing' })).status, 401);
  assert.equal((await call('POST', '/s/sheet', { body: {} })).status, 401);
  assert.equal((await call('POST', '/sales/capture/sheets', { token: member, body: { name: 'Mine' } })).status, 403);
  const { sheets } = ok(await call('GET', '/sales/capture/sheets', { token: admin }));
  assert.ok(sheets.some((s) => s.name === 'To revoke'));
  assert.ok(!JSON.stringify(sheets).includes('tfk_'), 'the key is never shown again');
  assert.ok(!ok(await call('GET', '/sales/capture/keys', { token: admin })).keys.some((k) => k.name === 'To revoke'));
  assert.equal((await one(row(), { token: made.key })).result, 'added');
  ok(await call('POST', `/sales/capture/keys/${made.sheet.id}/revoke`, { token: admin }));
  assert.equal((await send([row()], { token: made.key })).status, 401);
  // more than 30 requests in a minute wait for the next check
  const busy = (await newSheet('Busy')).key;
  const answers = await Promise.all(Array.from({ length: 31 }, () => call('POST', '/s/sheet/check', { token: busy, body: { header: HEADER } })));
  assert.equal(answers.filter((a) => a.status === 429).length, 1);
});

const date = (text) => new Date(`${text}+05:30`);
const link = async (name, rows) => {
  const { key: k } = await newSheet(name);
  const sheet = openSheet({ script: sheetScript({ key: k, timeZone: 'Asia/Kolkata', url: `${baseUrl}/api/taskflow/s/sheet` }), grid: [HEADER, ...rows] });
  const linked = await sheet.run('linkThisTab');
  return { sheet, linked, status: (grid, r) => grid[r - 1][7] ?? '' };
};

test('G8: the script sends form answers at once and typed rows at the second check', async (t) => {
  if (skip(t)) return;
  const { sheet, linked, status } = await link('Script sheet', [row({ at: date('2026-12-01T10:00:00') })]);
  try {
    assert.match(linked.alerts[0], /Full Name \(पूरा नाम\) → Full name/);
    assert.match(linked.alerts[0], /1 rows already here will not be sent/);
    assert.equal(linked.grid[0][7], 'TaskFlow');
    assert.equal(status(linked.grid, 2), 'Before linking');
    assert.deepEqual(linked.triggers, ['form', 'every 5']);
    // nothing new: nothing is sent, and only the TaskFlow column is read
    sheet.requests.length = 0;
    const idle = await sheet.run('checkNewRows');
    assert.equal(sheet.requests.length, 0);
    assert.ok(idle.calls <= 3, `${idle.calls} reads`);
    // a form answer, with the number stored as a number
    const p = Number(phone());
    await sheet.edit(Object.fromEntries(row({ at: date('2026-12-21T09:15:00'), phone: p }).map((v, i) => [`3,${i + 1}`, v])));
    const answered = await sheet.run('formSubmitted', 3);
    assert.match(status(answered.grid, 3), /^Added L-\d+$/);
    const l = await leadBy(status(answered.grid, 3).split(' ')[1]);
    assert.equal(l.phone_normalized, `91${p}`);
    assert.equal(l.captured_at.toISOString(), '2026-12-21T03:45:00.000Z');
    // an edited answer is the same row
    sheet.requests.length = 0;
    await sheet.run('formSubmitted', 3);
    assert.equal(sheet.requests.length, 0);
    // typed by hand: a name first, then the number, then sent once it has been complete for a check
    await sheet.edit({ '4,2': 'Typed Person' });
    assert.equal(status((await sheet.run('checkNewRows')).grid, 4), 'Waiting: full name and mobile number needed');
    await sheet.edit({ '4,3': phone(), '5,2': 'Quick Person', '5,3': phone() });
    let g = (await sheet.run('checkNewRows')).grid;
    assert.match(status(g, 4), /^Added/);
    assert.equal(status(g, 5), 'Waiting');
    // the sheet is sorted between checks: rows keep their own answers
    g = (await sheet.sort(2)).grid;
    const quick = g.findIndex((r) => r[1] === 'Quick Person') + 1;
    // TaskFlow is down, then back
    sheet.down = true;
    await assert.rejects(sheet.run('checkNewRows'), /unavailable/);
    sheet.down = false;
    // someone changes the row while it is being sent: it is not marked, and is sent again
    sheet.whileSending = { [`${quick},5`]: 'Gujarat' };
    g = (await sheet.run('checkNewRows')).grid;
    assert.equal(status(g, quick), 'Waiting');
    g = (await sheet.run('checkNewRows')).grid;
    assert.match(status(g, quick), /^(Added|Already) L-\d+$/);
    assert.equal((await query(`SELECT 1 FROM crm_leads WHERE contact_name = 'Quick Person'`)).rows.length, 1);
    // a wrong number is explained; put right and cleared, it goes
    const last = g.length + 1;
    await sheet.edit({ [`${last},2`]: 'Wrong Number', [`${last},3`]: '123' });
    await sheet.run('checkNewRows');
    g = (await sheet.run('checkNewRows')).grid;
    assert.equal(status(g, last), 'Check: "123" is not a phone number');
    await sheet.edit({ [`${last},3`]: phone(), [`${last},8`]: '' });
    await sheet.run('checkNewRows');
    assert.match(status((await sheet.run('checkNewRows')).grid, last), /^Added/);
    const gone = await sheet.run('unlinkThisTab');
    assert.deepEqual(gone.triggers, []);
  } finally { await sheet.close(); }
});

test('G9: old rows by date, both days included, 50 at a time', async (t) => {
  if (skip(t)) return;
  const known = phone();
  ok(await call('POST', '/sales/leads', { token: member, body: { contact_name: 'Here Already', phone: known } }), 201);
  const many = Array.from({ length: 118 }, () => row({ at: date('2026-12-05T12:00:00') }));
  const { sheet, status } = await link('Range sheet', [
    row({ at: date('2026-11-30T23:59:59') }), row({ at: date('2026-12-01T00:00:00') }), ...many,
    row({ at: date('2026-12-10T23:59:59') }), row({ at: date('2026-12-11T00:00:00') }), row({ at: 'no idea' }), row({ at: date('2026-12-02T10:00:00'), phone: known }),
  ]);
  try {
    const { alerts } = await sheet.run('importOldRows');
    assert.match(alerts[0], /type="date"/);
    const count = (await sheet.run('countOldRows', 77, '2026-12-01', '2026-12-10')).result;
    assert.equal(count.rows, 121);
    assert.match(count.text, /1 old rows have no date/);
    sheet.requests.length = 0;
    const done = await sheet.run('sendOldRows', 77, '2026-12-01', '2026-12-10');
    assert.equal(done.result, '120 added, 1 already in TaskFlow, 0 to check (see the TaskFlow column).');
    assert.deepEqual(sheet.requests.map((r) => [r.rows.length, r.old]), [[50, true], [50, true], [21, true]]);
    assert.equal(status(done.grid, 2), 'Before linking', 'the day before is left out');
    assert.match(status(done.grid, 3), /^Added/);
    assert.match(status(done.grid, 122), /^Added/, 'the last minute of the last day is in');
    assert.equal(status(done.grid, 123), 'Before linking', 'the day after is left out');
    assert.equal(status(done.grid, 124), 'Before linking');
    assert.match(status(done.grid, 125), /^Already/);
    assert.equal((await sheet.run('countOldRows', 77, '2026-12-01', '2026-12-10')).result.rows, 0, 'choosing the same dates again sends nothing twice');
  } finally { await sheet.close(); }
});
