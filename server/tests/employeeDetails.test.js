/**
 * Employee details and birthdays (docs/EMPLOYEE_DETAILS.md):
 *
 *   - employee ids: unique whatever the case, checked words, who may set them,
 *     on adding someone, and "fill missing ids" (previewed, then applied once);
 *   - automatic employee ids: EKO + department + year and month of joining in
 *     short + a number within that department and month (EKOOPS2104001); new
 *     people when their joining date or department is saved, everyone who had
 *     none, in joining order; renumbering older ids, previewed, some or all;
 *   - joining dates: the existing work-profile field, shown on Employee details
 *     only to those who may see work profiles;
 *   - birthdays: real dates only (29 February only in a leap year), the year
 *     shown only to the person and those who edit their record, never in the
 *     team list;
 *   - each person's choice: everyone / me only / none;
 *   - greetings: automatic (on by default), nothing while switched off; once
 *     per person per year per channel;
 *     the bell, email (own address) and Chat; the team space only when allowed;
 *     29 February on 28 February in a common year; a missed one recorded;
 *   - celebrating: today's and upcoming birthdays, wishes once a year;
 *   - work anniversaries: automatic too, off when switched off; once with the years; not in
 *     the joining year or after leaving; private choices kept; on the home
 *     page with congratulations; a birthday on the same day still greeted.
 *
 * Made-up people (example.com); email goes to the outbox stand-in; Google Chat
 * is a stand-in that records what it was given.
 */
import test, { before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, closePool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { setChatConfig, setChatTransport } from '../src/lib/googleChat.js';
import { updateSetting, getSettings } from '../src/services/settings.js';
import { outbox, clearOutbox } from '../src/services/marketing/providers.js';
import { deliverOutbox } from '../src/services/googleChat.js';
import { sendEmailOutbox } from '../src/services/reminderEmail.js';
import {
  anniversaryWords, sendAnniversaryGreetings, sendBirthdayGreetings, birthdayKeysFor, nextOccurrence,
} from '../src/services/celebrations.js';
import {
  DEFAULT_TEMPLATE, assignMissingEmployeeCodes, cleanBirthday, cleanEmployeeCode, cleanTemplate, formatCode, idNeeds, idParts, nextNumber, usesJoining,
} from '../src/services/employeeDetails.js';
import { resetLimits } from '../src/lib/limits.js';
import { localDate } from '../../shared/deadlineHealth.js';

let server;
let baseUrl;
let available = true;
const ids = {};
const tokens = {};
const chatSent = [];
const IST = (date, hm) => new Date(`${date}T${hm}:00+05:30`);
const call = async (method, p, { token, body } = {}) => {
  const res = await fetch(`${baseUrl}/api/taskflow${p}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const ok = (res, status = 200) => { assert.equal(res.status, status, JSON.stringify(res.body)); return res.body; };
const skip = (t) => { if (!available) { t.skip('no database'); return true; } return false; };
const greetingMails = (to = null) => outbox().filter((m) => String(m.reference || '').startsWith('rem-') && (!to || m.to === to));
const setBirthday = (key, month, day, year = null, visibility = 'EVERYONE') => query(
  'UPDATE users SET birth_month = $2, birth_day = $3, birth_year = $4, birthday_visibility = $5 WHERE id = $1',
  [ids[key], month, day, year, visibility],
);
const celebrations = (on) => updateSetting('celebrations', { ...(on || {}) }, ids.admin);
const SENDER = { senderName: 'TaskFlow', senderEmail: 'hello@example.com', replyTo: '', expiryHours: 24, forgotPassword: true };

before(async () => {
  setChatConfig({ clientEmail: 'taskflow-chat@demo.iam.gserviceaccount.com', privateKey: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }), projectId: 'demo', projectNumber: '1', audience: 'https://x.test/e' });
  setChatTransport(async (space, message) => { chatSent.push({ space, message }); return { name: `${space}/messages/${chatSent.length}` }; });
  assert.match(config.db.schema, /test/, 'refusing to run outside a test schema');
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('OPS', 'Operations', '#2a78d6', 1), ('FLD', 'Field', '#0a7', 2)`);
  ids.ops = (await query(`SELECT id FROM departments WHERE key = 'OPS'`)).rows[0].id;
  ids.fld = (await query(`SELECT id FROM departments WHERE key = 'FLD'`)).rows[0].id;
  const password = await hashPassword('Password123!');
  // [key, role, department, connected to Chat]
  for (const [key, role, dept, connected] of [
    ['admin', 'admin', 'ops', true], ['mgr', 'manager', 'ops', true], ['isha', 'member', 'ops', true],
    ['raj', 'member', 'ops', true], ['kiran', 'member', 'fld', false], ['leap', 'member', 'fld', true], ['late', 'member', 'fld', true],
  ]) {
    const email = `${key}.sample@example.com`;
    const { rows } = await query(
      'INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password) VALUES ($1,$2,$3,$4,$5,FALSE) RETURNING id',
      [`${key[0].toUpperCase()}${key.slice(1)} Sample`, email, password, role, ids[dept]],
    );
    ids[key] = rows[0].id;
    ids[`${key}_email`] = email;
    if (connected) await query(`INSERT INTO chat_spaces (space_name, kind, user_id, added_by_email, active) VALUES ($1, 'DM', $2, $3, TRUE)`, [`spaces/dm-${key}`, rows[0].id, email]);
  }
  await query(`INSERT INTO chat_spaces (space_name, kind, department_id, active, team_summary) VALUES ('spaces/team-ops', 'SPACE', $1, TRUE, TRUE)`, [ids.ops]);
  await updateSetting('googleChat', { ...(await getSettings()).googleChat, enabled: true }, ids.admin);
  await updateSetting('accountEmails', SENDER, ids.admin);
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  for (const key of ['admin', 'mgr', 'isha', 'raj', 'kiran']) tokens[key] = ok(await call('POST', '/auth/login', { body: { email: ids[`${key}_email`], password: 'Password123!' } })).token;
});

afterEach(() => { clearOutbox(); resetLimits(); });

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

test('employee ids: unique whatever the case, checked words, and only for people below you', async (t) => {
  if (skip(t)) return;
  // typed by hand here; the automatic ids have their own test below
  await updateSetting('employeeIds', { auto: false }, ids.admin);
  ok(await call('PUT', `/users/${ids.isha}/employee-details`, { token: tokens.admin, body: { employee_code: '  EMP-001 ' } }));
  assert.equal((await query('SELECT employee_code FROM users WHERE id = $1', [ids.isha])).rows[0].employee_code, 'EMP-001');
  const dup = await call('PUT', `/users/${ids.raj}/employee-details`, { token: tokens.admin, body: { employee_code: 'emp-001' } });
  assert.equal(dup.status, 409);
  assert.match(dup.body.error, /EMP-001 is already Isha Sample's employee ID|emp-001 is already Isha Sample's employee ID/);
  assert.equal((await call('PUT', `/users/${ids.raj}/employee-details`, { token: tokens.admin, body: { employee_code: '#bad' } })).status, 400);
  // a member may not; a manager may for a member; nobody for themselves
  assert.equal((await call('PUT', `/users/${ids.raj}/employee-details`, { token: tokens.isha, body: { employee_code: 'EMP-009' } })).status, 403);
  ok(await call('PUT', `/users/${ids.raj}/employee-details`, { token: tokens.mgr, body: { employee_code: 'EMP-002' } }));
  assert.equal((await call('PUT', `/users/${ids.mgr}/employee-details`, { token: tokens.mgr, body: { employee_code: 'EMP-003' } })).status, 403);
  assert.equal((await call('PUT', `/users/${ids.admin}/employee-details`, { token: tokens.mgr, body: { employee_code: 'EMP-004' } })).status, 403, 'not for someone above');
  // the team list shows it
  const team = ok(await call('GET', '/users', { token: tokens.isha })).users;
  assert.equal(team.find((u) => u.id === ids.isha).employee_code, 'EMP-001');
  // clearing it
  ok(await call('PUT', `/users/${ids.raj}/employee-details`, { token: tokens.admin, body: { employee_code: '' } }));
  assert.equal((await query('SELECT employee_code FROM users WHERE id = $1', [ids.raj])).rows[0].employee_code, null);
  // on adding someone: given, and refused when taken (nobody is created)
  const added = ok(await call('POST', '/users', { token: tokens.admin, body: { full_name: 'New Sample', email: 'new.sample@example.com', role: 'member', employee_code: 'EMP-050' } }), 201);
  assert.equal(added.user.employee_code, 'EMP-050');
  const taken = await call('POST', '/users', { token: tokens.admin, body: { full_name: 'Other Sample', email: 'other.sample@example.com', role: 'member', employee_code: 'emp-050' } });
  assert.equal(taken.status, 409);
  assert.equal((await query(`SELECT COUNT(*)::int AS n FROM users WHERE email = 'other.sample@example.com'`)).rows[0].n, 0);
  await query(`UPDATE users SET is_active = FALSE WHERE email = 'new.sample@example.com'`);
  // the change is in the audit trail
  assert.ok((await query(`SELECT COUNT(*)::int AS n FROM attendance_audit WHERE entity_type = 'EMPLOYEE_DETAILS' AND entity_id = $1`, [ids.isha])).rows[0].n >= 1);
});

test('fill missing employee ids: previewed in joining order, never reusing one, applied once', async (t) => {
  if (skip(t)) return;
  // joining dates through the existing work profile route (attendance policy)
  ok(await call('PUT', `/attendance/profiles/${ids.kiran}`, { token: tokens.admin, body: { joining_date: '2021-04-01' } }));
  ok(await call('PUT', `/attendance/profiles/${ids.raj}`, { token: tokens.admin, body: { joining_date: '2022-06-15' } }));
  const preview = ok(await call('POST', '/users/employee-codes/fill', { token: tokens.admin, body: { prefix: 'EMP-', digits: 3, start: 1 } }));
  assert.equal(preview.applied, 0, 'a preview changes nothing');
  const codes = Object.fromEntries(preview.preview.filter((p) => p.code).map((p) => [p.id, p.code]));
  assert.equal(codes[ids.kiran], 'EMP-002', 'the earliest joiner first; EMP-001 is taken by Isha');
  assert.equal(codes[ids.raj], 'EMP-003');
  assert.ok(!(ids.isha in codes), 'Isha already has one');
  assert.equal((await query('SELECT employee_code FROM users WHERE id = $1', [ids.kiran])).rows[0].employee_code, null);
  const applied = ok(await call('POST', '/users/employee-codes/fill', { token: tokens.admin, body: { prefix: 'EMP-', digits: 3, start: 1, apply: true } }));
  assert.ok(applied.applied >= 2);
  assert.equal((await query('SELECT employee_code FROM users WHERE id = $1', [ids.kiran])).rows[0].employee_code, 'EMP-002');
  const again = ok(await call('POST', '/users/employee-codes/fill', { token: tokens.admin, body: { prefix: 'EMP-', apply: true } }));
  assert.equal(again.applied, 0, 'nothing left to fill');
  // Employee details: joining dates only for those who may see work profiles
  const asAdmin = ok(await call('GET', '/users/employee-details', { token: tokens.admin })).people;
  assert.equal(asAdmin.find((p) => p.id === ids.kiran).joining_date, '2021-04-01');
  const asManager = ok(await call('GET', '/users/employee-details', { token: tokens.mgr })).people;
  assert.equal(asManager.find((p) => p.id === ids.kiran).joining_date, null, 'a manager without attendance policy or payroll does not see it');
  assert.equal((await call('GET', '/users/employee-details', { token: tokens.isha })).status, 403);
});

test('the pattern: EKO, the department, the year and month of joining in short, and a number within that department and month', () => {
  assert.equal(DEFAULT_TEMPLATE, 'EKO{DEPT}{YY}{MM}{NNN}');
  assert.equal(formatCode(idParts(DEFAULT_TEMPLATE, '2021-04-15', 'OPS'), 1), 'EKOOPS2104001');
  assert.equal(formatCode(idParts(DEFAULT_TEMPLATE, '2021-04-15', 'ops'), 2), 'EKOOPS2104002', 'the department code in capitals');
  assert.equal(formatCode(idParts('EKO-{DEPT}-{YY}{MM}-{NNN}', '2025-12-01', 'Sales'), 3), 'EKO-SALES-2512-003');
  assert.equal(formatCode(idParts('EKO{YY}{MM}{NNN}', '2021-04-15', 'OPS'), 1), 'EKO2104001', 'a pattern without the department');
  assert.equal(formatCode(idParts('EKO-{NNN}', null), 1234), 'EKO-1234', 'a number wider than the digits keeps all of them');
  assert.equal(nextNumber(['EKOOPS2104001', 'ekoops2104007', 'EKOFLD2104001', 'EKOOPS2105001'], 'EKOOPS2104'), 8, 'within the department and month; case does not matter');
  assert.equal(nextNumber([], 'EKOFLD2105'), 1, 'each department and month starts at 001');
  assert.equal(nextNumber(['AB1'], 'A.'), 1, 'the text is matched as written, not as a pattern');
  assert.equal(idNeeds(DEFAULT_TEMPLATE, { dept_key: 'OPS' }), 'a joining date');
  assert.equal(idNeeds(DEFAULT_TEMPLATE, { joining_date: '2021-04-01' }), 'a department');
  assert.equal(idNeeds(DEFAULT_TEMPLATE, { joining_date: '2021-04-01', dept_key: 'OPS' }), null);
  assert.equal(idNeeds('EKO-{NNN}', {}), null);
  assert.equal(usesJoining('EKO-{NNN}'), false);
  for (const bad of ['', 'EKO', 'EKO{NN}{NNN}', 'EKO{DD}{NNN}', '#EKO{NNN}']) assert.throws(() => cleanTemplate(bad), /pattern|braces|letters/, bad);
});

test('automatic employee ids: EKO + department + month of joining; people from before in joining order; given when the joining date or department is saved; never twice', async (t) => {
  if (skip(t)) return;
  // people who were there before, without ids
  const mk = async (name, email, dept = ids.ops) => (await query(
    `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password) VALUES ($1, $2, 'x', 'member', $3, FALSE) RETURNING id`,
    [name, email, dept],
  )).rows[0].id;
  const old1 = await mk('Old One Sample', 'old.one@example.com');
  const old2 = await mk('Old Two Sample', 'old.two@example.com');
  const field = await mk('Field Sample', 'field.one@example.com', ids.fld);
  const noDate = await mk('No Date Sample', 'no.date@example.com');
  const noDept = await mk('No Department Sample', 'no.dept@example.com', null);
  const gone = (await query(`INSERT INTO users (full_name, email, password_hash, role, department_id, is_active, must_change_password) VALUES ('Gone Sample', 'gone@example.com', 'x', 'member', $1, FALSE, FALSE) RETURNING id`, [ids.ops])).rows[0].id;
  // joining dates as they are stored (the route would also give the id at once)
  const join = (id, date) => query(`INSERT INTO employee_work_profiles (user_id, joining_date) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET joining_date = EXCLUDED.joining_date`, [id, date]);
  await join(old1, '2021-04-20');
  await join(old2, '2021-04-05');
  await join(field, '2021-04-28');
  await join(noDept, '2021-04-10');
  await updateSetting('employeeIds', { auto: true, template: null }, ids.admin);

  const before = ok(await call('GET', `/users/employee-codes/format?joining=2021-04-01&department_id=${ids.ops}`, { token: tokens.mgr })).format;
  assert.equal(before.template, 'EKO{DEPT}{YY}{MM}{NNN}', 'the owner\'s pattern by default');
  assert.equal(before.next, 'EKOOPS2104001');
  assert.equal(before.next_department.key, 'OPS');
  assert.ok(before.waiting_joining >= 1 && before.waiting_department >= 1, 'people without a joining date or a department wait');

  // what the worker (and the server at start) does
  const { assigned, waiting } = await assignMissingEmployeeCodes();
  const got = Object.fromEntries(assigned.map((a) => [a.id, a.code]));
  assert.equal(got[old2], 'EKOOPS2104001', 'the earliest joiner of the month first');
  assert.equal(got[old1], 'EKOOPS2104002');
  assert.equal(got[field], 'EKOFLD2104001', 'each department counts on its own');
  assert.deepEqual(waiting.filter((w) => [noDate, noDept].includes(w.id)).map((w) => w.needs).sort(), ['a department', 'a joining date']);
  assert.ok(!(gone in got), 'not someone switched off');
  assert.deepEqual((await assignMissingEmployeeCodes()).assigned, [], 'nothing more to give');
  const trail = await query(`SELECT actor_id, source FROM attendance_audit WHERE entity_type = 'EMPLOYEE_DETAILS' AND action = 'EMPLOYEE_ID_ASSIGNED' AND entity_id = $1`, [String(old1)]);
  assert.deepEqual(trail.rows, [{ actor_id: null, source: 'automatic' }]);

  // what was missing arrives: the id is given then
  ok(await call('PUT', `/attendance/profiles/${noDate}`, { token: tokens.admin, body: { joining_date: '2024-11-11' } }));
  assert.equal((await query('SELECT employee_code FROM users WHERE id = $1', [noDate])).rows[0].employee_code, 'EKOOPS2411001');
  ok(await call('PATCH', `/users/${noDept}`, { token: tokens.admin, body: { department_id: ids.fld } }));
  assert.equal((await query('SELECT employee_code FROM users WHERE id = $1', [noDept])).rows[0].employee_code, 'EKOFLD2104002');

  // a new person: added in a department, then their joining date (the Add member dialog does both)
  const added = ok(await call('POST', '/users', { token: tokens.admin, body: { full_name: 'Auto Sample', email: 'auto.sample@example.com', role: 'member', department_id: ids.ops } }), 201);
  assert.equal(added.user.employee_code, null, 'no joining date yet: no id yet');
  ok(await call('PUT', `/attendance/profiles/${added.user.id}`, { token: tokens.admin, body: { joining_date: '2021-04-30' } }));
  assert.equal((await query('SELECT employee_code FROM users WHERE id = $1', [added.user.id])).rows[0].employee_code, 'EKOOPS2104003');
  const typed = ok(await call('POST', '/users', { token: tokens.admin, body: { full_name: 'Typed Sample', email: 'typed.sample@example.com', role: 'member', employee_code: 'SPECIAL-1' } }), 201);
  assert.equal(typed.user.employee_code, 'SPECIAL-1', 'a typed id wins');
  // moving department keeps the id
  ok(await call('PATCH', `/users/${old1}`, { token: tokens.admin, body: { department_id: ids.fld } }));
  assert.equal((await query('SELECT employee_code FROM users WHERE id = $1', [old1])).rows[0].employee_code, 'EKOOPS2104002', 'an id never changes by itself');

  // two passes at once (two servers) never hand out the same id
  const a = await mk('Race A Sample', 'race.a@example.com');
  const b = await mk('Race B Sample', 'race.b@example.com');
  await join(a, '2022-01-10');
  await join(b, '2022-01-10');
  await Promise.all([assignMissingEmployeeCodes(), assignMissingEmployeeCodes(), assignMissingEmployeeCodes()]);
  const race = (await query('SELECT employee_code FROM users WHERE id = ANY($1::int[]) ORDER BY employee_code', [[a, b]])).rows.map((r) => r.employee_code);
  assert.deepEqual(race, ['EKOOPS2201001', 'EKOOPS2201002']);

  // while automatic, an id can be changed but not emptied
  const emptied = await call('PUT', `/users/${ids.raj}/employee-details`, { token: tokens.admin, body: { employee_code: '' } });
  assert.equal(emptied.status, 400);
  assert.match(emptied.body.error, /switch automatic IDs off/);

  // the pattern is an administrator setting; previewed before saving
  assert.equal((await call('PUT', '/users/employee-codes/format', { token: tokens.mgr, body: { template: 'EKO{YY}{MM}{NNN}' } })).status, 403);
  assert.equal((await call('GET', `/users/employee-codes/format?template=${encodeURIComponent('EKO-{DEPT}-{YY}{MM}-{NNN}')}&joining=2021-04-01&department_id=${ids.fld}`, { token: tokens.admin })).body.format.next, 'EKO-FLD-2104-001');
  assert.equal((await call('PUT', '/users/employee-codes/format', { token: tokens.admin, body: { template: 'EKO{DD}{NNN}' } })).status, 400);
  ok(await call('PUT', '/users/employee-codes/format', { token: tokens.admin, body: { auto: false } }));
  const manual = ok(await call('POST', '/users', { token: tokens.admin, body: { full_name: 'Manual Sample', email: 'manual.sample@example.com', role: 'member', department_id: ids.ops } }), 201);
  ok(await call('PUT', `/attendance/profiles/${manual.user.id}`, { token: tokens.admin, body: { joining_date: '2023-07-01' } }));
  assert.equal((await query('SELECT employee_code FROM users WHERE id = $1', [manual.user.id])).rows[0].employee_code, null, 'switched off: nobody is given one');
  const switched = ok(await call('PUT', '/users/employee-codes/format', { token: tokens.admin, body: { auto: true } }));
  assert.deepEqual(switched.assigned.map((x) => [x.id, x.code]), [[manual.user.id, 'EKOOPS2307001']], 'switching on gives the missing ones at once');
});

test('renumbering brings older ids into the pattern: previewed, some or all, applied with the old ids in the audit trail', async (t) => {
  if (skip(t)) return;
  // older ids from before the pattern (EMP-001 style, typed)
  await query(`UPDATE users SET employee_code = 'EMP-001' WHERE id = $1`, [ids.isha]);
  await query(`UPDATE users SET employee_code = 'EMP-777' WHERE id = $1`, [ids.raj]);
  await query(`UPDATE users SET employee_code = 'EKOFLD2104099' WHERE id = $1`, [ids.kiran]);
  await query(`INSERT INTO employee_work_profiles (user_id, joining_date) VALUES ($1, '2020-02-03'), ($2, '2020-02-10'), ($3, '2021-04-15')
                ON CONFLICT (user_id) DO UPDATE SET joining_date = EXCLUDED.joining_date`, [ids.isha, ids.raj, ids.kiran]);
  assert.equal((await call('POST', '/users/employee-codes/renumber', { token: tokens.mgr, body: {} })).status, 403, 'an administrator setting');
  const preview = ok(await call('POST', '/users/employee-codes/renumber', { token: tokens.admin, body: {} }));
  assert.equal(preview.applied, 0, 'a preview changes nothing');
  const plan = Object.fromEntries(preview.changes.map((c) => [c.id, c]));
  assert.deepEqual([plan[ids.isha].from, plan[ids.isha].to], ['EMP-001', 'EKOOPS2002001']);
  assert.deepEqual([plan[ids.raj].from, plan[ids.raj].to], ['EMP-777', 'EKOOPS2002002']);
  assert.ok(!(ids.kiran in plan), 'an id that already fits its department and month is kept');
  assert.equal((await query('SELECT employee_code FROM users WHERE id = $1', [ids.isha])).rows[0].employee_code, 'EMP-001');
  // only Raj, this time: Isha keeps hers, and Raj's number is worked out around it
  const onlyRaj = ok(await call('POST', '/users/employee-codes/renumber', { token: tokens.admin, body: { ids: [ids.raj] } }));
  assert.deepEqual(onlyRaj.changes.map((c) => [c.id, c.to]), [[ids.raj, 'EKOOPS2002001']]);
  assert.ok(onlyRaj.candidates.some((c) => c.id === ids.isha), 'Isha is still offered');
  ok(await call('POST', '/users/employee-codes/renumber', { token: tokens.admin, body: { ids: [ids.raj], apply: true } }));
  assert.equal((await query('SELECT employee_code FROM users WHERE id = $1', [ids.raj])).rows[0].employee_code, 'EKOOPS2002001');
  assert.equal((await query('SELECT employee_code FROM users WHERE id = $1', [ids.isha])).rows[0].employee_code, 'EMP-001', 'not ticked: unchanged');
  // then everyone left
  const rest = ok(await call('POST', '/users/employee-codes/renumber', { token: tokens.admin, body: { apply: true } }));
  assert.equal(rest.applied, rest.changes.length);
  assert.equal((await query('SELECT employee_code FROM users WHERE id = $1', [ids.isha])).rows[0].employee_code, 'EKOOPS2002002');
  const trail = (await query(`SELECT before, after FROM attendance_audit WHERE action = 'EMPLOYEE_ID_RENUMBERED' AND entity_id = $1`, [String(ids.isha)])).rows;
  assert.deepEqual(trail.map((r) => [r.before.employee_code, r.after.employee_code]), [['EMP-001', 'EKOOPS2002002']]);
  const codes = (await query(`SELECT employee_code FROM users WHERE employee_code IS NOT NULL`)).rows.map((r) => r.employee_code.toLowerCase());
  assert.equal(new Set(codes).size, codes.length, 'still no id twice');
  assert.deepEqual(ok(await call('POST', '/users/employee-codes/renumber', { token: tokens.admin, body: { apply: true } })).changes, [], 'nothing left to renumber');
});

test('birthdays: real dates only; the year only for the person and those who edit their record', async (t) => {
  if (skip(t)) return;
  assert.throws(() => cleanBirthday({ month: 4, day: 31 }), /does not exist/);
  assert.throws(() => cleanBirthday({ month: 2, day: 29, year: 1995 }), /29 February did not happen in 1995/);
  assert.deepEqual(cleanBirthday({ month: 2, day: 29, year: 1996 }), { birth_month: 2, birth_day: 29, birth_year: 1996 });
  assert.deepEqual(cleanBirthday({ month: 2, day: 29 }), { birth_month: 2, birth_day: 29, birth_year: null });
  assert.throws(() => cleanBirthday({ month: 3, day: 4, year: 2999 }), /between 1900 and/);
  assert.throws(() => cleanEmployeeCode('x'.repeat(41)), /at most 40/);
  ok(await call('PUT', `/users/${ids.isha}/employee-details`, { token: tokens.mgr, body: { birthday: { month: 8, day: 14, year: 1994 } } }));
  assert.equal((await call('PUT', `/users/${ids.isha}/employee-details`, { token: tokens.mgr, body: { birthday: { month: 4, day: 31 } } })).status, 400);
  // the team list never carries a birthday
  const team = ok(await call('GET', '/users', { token: tokens.raj })).users;
  for (const k of ['birth_month', 'birth_day', 'birth_year']) assert.ok(!(k in team.find((u) => u.id === ids.isha)), `${k} not in the team list`);
  // Employee details: the manager edits Isha, so sees the year; not the admin's
  await setBirthday('admin', 1, 5, 1980);
  const rows = ok(await call('GET', '/users/employee-details', { token: tokens.mgr })).people;
  assert.equal(rows.find((p) => p.id === ids.isha).birth_year, 1994);
  assert.equal(rows.find((p) => p.id === ids.admin).birth_year, null);
  assert.equal(rows.find((p) => p.id === ids.admin).birth_month, 1);
  // the year is not copied into the audit trail
  const audit = (await query(`SELECT after FROM attendance_audit WHERE entity_type = 'EMPLOYEE_DETAILS' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [ids.isha])).rows[0].after;
  assert.ok(!JSON.stringify(audit).includes('1994'));
  // the person sets their own, and chooses how it is celebrated
  ok(await call('PUT', '/celebrations/me', { token: tokens.kiran, body: { birthday: { month: 11, day: 2 }, visibility: 'ME_ONLY' } }));
  const mine = ok(await call('GET', '/celebrations/me', { token: tokens.kiran }));
  assert.deepEqual(mine.birthday, { month: 11, day: 2, year: null });
  assert.equal(mine.visibility, 'ME_ONLY');
  assert.equal((await call('PUT', '/celebrations/me', { token: tokens.kiran, body: { visibility: 'EVERYBODY' } })).status, 400);
});

test('celebrating at work: today and the next week, of those who let everyone celebrate; wishes once a year', async (t) => {
  if (skip(t)) return;
  const today = localDate(new Date(), 'Asia/Kolkata');
  const [, m, d] = today.split('-').map(Number);
  const inThree = new Date(Date.parse(`${today}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10).split('-').map(Number);
  await setBirthday('isha', m, d, 1994, 'EVERYONE');
  await setBirthday('raj', m, d, null, 'ME_ONLY');
  await setBirthday('kiran', m, d, null, 'NONE');
  await setBirthday('late', inThree[1], inThree[2], 1990, 'EVERYONE');
  const seen = ok(await call('GET', '/celebrations', { token: tokens.mgr }));
  assert.deepEqual(seen.birthdays_today.map((p) => p.id), [ids.isha], 'only who lets everyone celebrate');
  assert.ok(!JSON.stringify(seen).includes('1994') && !JSON.stringify(seen).includes('1990'), 'never the year');
  const soon = seen.upcoming.find((p) => p.id === ids.late);
  assert.equal(soon.in_days, 3);
  // Raj sees his own (a private greeting), but nobody can wish him; Kiran chose none
  const rajView = ok(await call('GET', '/celebrations', { token: tokens.raj }));
  assert.ok(rajView.birthdays_today.some((p) => p.id === ids.raj && p.mine && !p.can_wish));
  assert.ok(!ok(await call('GET', '/celebrations', { token: tokens.kiran })).birthdays_today.some((p) => p.id === ids.kiran));
  // wishes
  ok(await call('POST', `/celebrations/${ids.isha}/wish`, { token: tokens.mgr, body: { message: 'Have a lovely day!' } }));
  ok(await call('POST', `/celebrations/${ids.isha}/wish`, { token: tokens.mgr, body: { message: 'Have a lovely day, and a great year!' } }));
  const bell = (await query(`SELECT * FROM notifications WHERE user_id = $1 AND type = 'birthday_wish'`, [ids.isha])).rows;
  assert.equal(bell.length, 1, 'one notification, however often it is changed');
  assert.equal((await call('POST', `/celebrations/${ids.raj}/wish`, { token: tokens.mgr, body: { message: 'Hi' } })).status, 404, 'not someone who chose a private greeting');
  assert.equal((await call('POST', `/celebrations/${ids.late}/wish`, { token: tokens.mgr, body: { message: 'Early!' } })).status, 400, 'on the day only');
  assert.equal((await call('POST', `/celebrations/${ids.isha}/wish`, { token: tokens.isha, body: { message: 'Me!' } })).status, 400);
  const ishaView = ok(await call('GET', '/celebrations', { token: tokens.isha }));
  assert.equal(ishaView.is_my_birthday, true);
  assert.deepEqual(ishaView.my_wishes.map((w) => w.message), ['Have a lovely day, and a great year!']);
  assert.equal(ok(await call('GET', '/celebrations', { token: tokens.mgr })).birthdays_today[0].wished, true);
});

test('greetings: automatic (on by default), nothing while switched off, once per person and channel; private choices kept; own address only', async (t) => {
  if (skip(t)) return;
  const D = '2027-03-15';
  await setBirthday('isha', 3, 15, 1994, 'EVERYONE');
  await setBirthday('raj', 3, 15, null, 'ME_ONLY');
  await setBirthday('kiran', 3, 15, null, 'NONE');
  await setBirthday('late', 1, 1);
  await setBirthday('leap', 1, 2);
  // automatic: on with nobody having switched anything on
  await celebrations({});
  const defaults = ok(await call('GET', '/celebrations/settings', { token: tokens.admin })).celebrations;
  assert.equal(defaults.enabled, true, 'birthday greetings are on by default');
  assert.equal(defaults.anniversaries, true, 'work anniversaries are on by default');
  // switched off by an administrator: nothing at all
  ok(await call('PUT', '/celebrations/settings', { token: tokens.admin, body: { enabled: false } }));
  assert.match((await sendBirthdayGreetings(IST(D, '10:00'))).why, /switched off/);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM celebration_log WHERE year = 2027')).rows[0].n, 0);
  // on, with the team-space post
  ok(await call('PUT', '/celebrations/settings', { token: tokens.admin, body: { enabled: true, announce: true, message: 'Cake at 4 in the meeting room.' } }));
  assert.equal((await sendBirthdayGreetings(IST(D, '09:30'))).greeted, 0, 'not before the set time');
  const first = await sendBirthdayGreetings(IST(D, '10:00'));
  assert.equal(first.greeted, 2, 'Isha and Raj; Kiran chose no greetings');
  const again = await sendBirthdayGreetings(IST(D, '10:05'));
  assert.equal(again.greeted, 0, 'once');
  const log = (await query('SELECT user_id, channel, status FROM celebration_log WHERE year = 2027 AND NOT test ORDER BY user_id, channel')).rows;
  const of = (k) => log.filter((l) => l.user_id === ids[k]).map((l) => `${l.channel}:${l.status}`).sort();
  assert.deepEqual(of('isha'), ['BELL:SENT', 'CHAT:QUEUED', 'EMAIL:QUEUED', 'SPACE:QUEUED']);
  assert.deepEqual(of('raj'), ['BELL:SENT', 'CHAT:QUEUED', 'EMAIL:QUEUED'], 'a private greeting: no team post');
  assert.deepEqual(of('kiran'), []);
  // the bell
  const bell = (await query(`SELECT title, body FROM notifications WHERE user_id = $1 AND type = 'birthday'`, [ids.isha])).rows;
  assert.equal(bell.length, 1);
  assert.equal(bell[0].title, 'Happy birthday, Isha! 🎂');
  assert.match(bell[0].body, /Cake at 4 in the meeting room\./);
  // the email: to her own address, never the year
  await sendEmailOutbox(IST(D, '10:06'));
  const [mail] = greetingMails(ids.isha_email);
  assert.equal(mail.subject, 'Happy birthday, Isha! 🎂');
  assert.ok(!mail.text.includes('1994') && !mail.html.includes('1994'));
  assert.match(mail.text, /Change your birthday settings: .*tab=account#my-birthday/);
  assert.doesNotMatch(mail.html, /unsubscribe/i);
  for (const m of greetingMails()) assert.ok([ids.isha_email, ids.raj_email].includes(m.to), `only their own address (${m.to})`);
  // Chat: a direct message each, and one post in Isha's team space
  await deliverOutbox({ limit: 50 });
  assert.ok(chatSent.some((c) => c.space === 'spaces/dm-isha' && /Happy birthday, Isha/.test(c.message.text)));
  assert.ok(chatSent.some((c) => c.space === 'spaces/dm-raj' && /Happy birthday, Raj/.test(c.message.text)));
  const posts = chatSent.filter((c) => c.space === 'spaces/team-ops');
  assert.equal(posts.length, 1);
  assert.match(posts[0].message.text, /Today is \*Isha Sample\*'s birthday/);
  assert.ok(!posts.some((c) => /Raj/.test(c.message.text)), 'never someone who chose a private greeting');
});

test('29 February on 28 February in a common year; a missed greeting recorded; email not set up said', async (t) => {
  if (skip(t)) return;
  assert.deepEqual(birthdayKeysFor('2027-02-28'), [[2, 28], [2, 29]]);
  assert.deepEqual(birthdayKeysFor('2028-02-28'), [[2, 28]]);
  assert.equal(nextOccurrence(2, 29, '2027-02-01'), '2027-02-28');
  assert.equal(nextOccurrence(2, 29, '2028-02-01'), '2028-02-29');
  await setBirthday('leap', 2, 29, null, 'EVERYONE');
  await setBirthday('isha', 6, 1);
  await setBirthday('raj', 6, 1);
  await setBirthday('kiran', 6, 1);
  ok(await call('PUT', '/celebrations/settings', { token: tokens.admin, body: { enabled: true, announce: false } }));
  await updateSetting('accountEmails', { ...SENDER, senderEmail: '' }, ids.admin);
  try {
    await sendBirthdayGreetings(IST('2027-02-28', '10:00'));
    const leap = (await query(`SELECT channel, status, reason FROM celebration_log WHERE user_id = $1 AND year = 2027 ORDER BY channel`, [ids.leap])).rows;
    assert.deepEqual(leap.map((l) => `${l.channel}:${l.status}`), ['BELL:SENT', 'CHAT:QUEUED', 'EMAIL:SKIPPED']);
    assert.match(leap.find((l) => l.channel === 'EMAIL').reason, /^Email is not set up/);
  } finally {
    await updateSetting('accountEmails', SENDER, ids.admin);
  }
  // too late in the day: recorded as missed, and nothing sent
  await setBirthday('late', 7, 9);
  await sendBirthdayGreetings(IST('2027-07-09', '21:00'));
  const missed = (await query(`SELECT channel, status, reason FROM celebration_log WHERE user_id = $1 AND year = 2027`, [ids.late])).rows;
  assert.deepEqual(missed.map((l) => `${l.channel}:${l.status}`), ['BELL:SKIPPED']);
  assert.match(missed[0].reason, /^Missed: not sent between 09:45 and 20:00/);
  assert.equal((await query(`SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND type = 'birthday'`, [ids.late])).rows[0].n, 0);
});

test('"Send a test to me" goes only to the administrator, labelled TEST; settings are for administrators', async (t) => {
  if (skip(t)) return;
  assert.equal((await call('POST', '/celebrations/test', { token: tokens.mgr })).status, 403);
  assert.equal((await call('PUT', '/celebrations/settings', { token: tokens.mgr, body: { enabled: false } })).status, 403);
  const r = ok(await call('POST', '/celebrations/test', { token: tokens.admin }));
  assert.equal(r.bell, true);
  assert.equal(r.email, true);
  await sendEmailOutbox(new Date(Date.now() + 60_000));
  const mails = greetingMails();
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, ids.admin_email);
  assert.match(mails[0].subject, /^TEST · Happy birthday, Admin!/);
  const log = ok(await call('GET', '/celebrations/log', { token: tokens.admin })).log;
  assert.ok(log.some((l) => l.test && l.channel === 'EMAIL'));
  assert.equal((await call('PUT', '/celebrations/settings', { token: tokens.admin, body: { time: '18:00', until: '09:00' } })).status, 400);
});

const setJoining = (key, date, exit = null) => query(
  `INSERT INTO employee_work_profiles (user_id, joining_date, exit_date) VALUES ($1, $2, $3)
   ON CONFLICT (user_id) DO UPDATE SET joining_date = EXCLUDED.joining_date, exit_date = EXCLUDED.exit_date`,
  [ids[key], date, exit],
);
const anniversaryChoice = (key, v) => query('UPDATE users SET anniversary_visibility = $2 WHERE id = $1', [ids[key], v]);

test('work anniversaries: nothing while switched off; once with the years; not in the joining year or after leaving; private choices kept', async (t) => {
  if (skip(t)) return;
  const D = '2028-09-14';
  await setJoining('isha', '2021-09-14');
  await setJoining('raj', '2025-09-14');
  await setJoining('kiran', '2019-09-14');
  await setJoining('leap', '2028-09-14');            // joins today: nothing yet
  await setJoining('late', '2020-09-14', '2026-03-31'); // has left
  await anniversaryChoice('isha', 'EVERYONE');
  await anniversaryChoice('raj', 'ME_ONLY');
  await anniversaryChoice('kiran', 'NONE');
  // Isha's birthday is the same day: both greetings go
  await setBirthday('isha', 9, 14, null, 'EVERYONE');
  ok(await call('PUT', '/celebrations/settings', { token: tokens.admin, body: { enabled: true, announce: true, anniversaries: false } }));
  assert.match((await sendAnniversaryGreetings(IST(D, '10:00'))).why, /Work anniversaries are switched off/);
  assert.equal((await query(`SELECT COUNT(*)::int AS n FROM celebration_log WHERE kind = 'ANNIVERSARY'`)).rows[0].n, 0, 'off: nothing');

  ok(await call('PUT', '/celebrations/settings', { token: tokens.admin, body: { anniversaries: true, anniversaryMessage: 'Lunch is on us.' } }));
  assert.equal((await sendBirthdayGreetings(IST(D, '10:00'))).greeted, 1, 'Isha\'s birthday');
  const first = await sendAnniversaryGreetings(IST(D, '10:00'));
  assert.equal(first.greeted, 2, 'Isha (7 years) and Raj (3 years); Kiran chose none, Leap joined today, Late has left');
  assert.equal((await sendAnniversaryGreetings(IST(D, '10:05'))).greeted, 0, 'once');
  const bell = (await query(`SELECT title, body FROM notifications WHERE user_id = $1 AND type = 'anniversary'`, [ids.isha])).rows;
  assert.deepEqual(bell.map((b) => b.title), ['Happy work anniversary, Isha! 🎉']);
  assert.match(bell[0].body, /^7 years at .+ today\. Thank you for everything you do\.\nLunch is on us\.$/);
  assert.equal((await query(`SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND type = 'birthday' AND title LIKE 'Happy birthday%'`, [ids.isha])).rows[0].n >= 1, true, 'her birthday greeting still went');
  const log = (await query(`SELECT user_id, channel FROM celebration_log WHERE kind = 'ANNIVERSARY' AND year = 2028 AND NOT test ORDER BY user_id, channel`)).rows;
  const of = (k) => log.filter((l) => l.user_id === ids[k]).map((l) => l.channel).sort();
  assert.deepEqual(of('isha'), ['BELL', 'CHAT', 'EMAIL', 'SPACE']);
  assert.deepEqual(of('raj'), ['BELL', 'CHAT', 'EMAIL'], 'a private greeting: no team post');
  for (const k of ['kiran', 'leap', 'late']) assert.deepEqual(of(k), [], k);
  // the email: own address, the settings link
  await sendEmailOutbox(IST(D, '10:06'));
  const mail = greetingMails(ids.isha_email).find((m) => /work anniversary/.test(m.subject));
  assert.equal(mail.subject, 'Happy work anniversary, Isha! 🎉');
  assert.match(mail.text, /Change your work anniversary settings: .*tab=account#my-anniversary/);
  // the team space post
  await deliverOutbox({ limit: 50 });
  assert.ok(chatSent.some((c) => c.space === 'spaces/team-ops' && /\*Isha Sample\* completes 7 years at .+ today!/.test(c.message.text)));
  assert.ok(!chatSent.some((c) => c.space === 'spaces/team-ops' && /Raj Sample\* completes/.test(c.message.text)));
  // 29 February joiners on 28 February in a common year; 1 year is singular
  assert.match(anniversaryWords({ name: 'Sample', org: 'Org', appName: 'TaskFlow', years: 1 }).body, /^1 year at Org today/);
  await setJoining('leap', '2024-02-29');
  await anniversaryChoice('leap', 'EVERYONE');
  await sendAnniversaryGreetings(IST('2027-02-28', '10:00'));
  assert.equal((await query(`SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND type = 'anniversary' AND title LIKE 'Happy work anniversary%'`, [ids.leap])).rows[0].n, 1);
});

test('work anniversaries on the home page: only while switched on, only who lets everyone celebrate; congratulations once a year', async (t) => {
  if (skip(t)) return;
  const today = localDate(new Date(), 'Asia/Kolkata');
  const [y, m, d] = today.split('-').map(Number);
  const pad = (n) => String(n).padStart(2, '0');
  const inTwo = new Date(Date.parse(`${today}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10).split('-').map(Number);
  // avoid 29 February so the dates exist in the joining years used
  if (m === 2 && d === 29) { t.skip('29 February'); return; }
  await setJoining('isha', `${y - 4}-${pad(m)}-${pad(d)}`);
  await setJoining('raj', `${y - 2}-${pad(m)}-${pad(d)}`);
  await setJoining('kiran', `${y - 1}-${pad(inTwo[1])}-${pad(inTwo[2])}`);
  await anniversaryChoice('isha', 'EVERYONE');
  await anniversaryChoice('raj', 'ME_ONLY');
  await anniversaryChoice('kiran', 'EVERYONE');
  ok(await call('PUT', '/celebrations/settings', { token: tokens.admin, body: { anniversaries: false } }));
  const off = ok(await call('GET', '/celebrations', { token: tokens.mgr }));
  assert.deepEqual(off.anniversaries_today, [], 'switched off: nobody sees joining dates');
  assert.deepEqual(off.anniversaries_upcoming, []);
  assert.equal((await call('POST', `/celebrations/${ids.isha}/wish`, { token: tokens.mgr, body: { message: 'Congrats!', kind: 'ANNIVERSARY' } })).status, 404);

  ok(await call('PUT', '/celebrations/settings', { token: tokens.admin, body: { anniversaries: true } }));
  const seen = ok(await call('GET', '/celebrations', { token: tokens.mgr }));
  assert.deepEqual(seen.anniversaries_today.map((p) => [p.id, p.years]), [[ids.isha, 4]], 'only who lets everyone celebrate');
  const soon = seen.anniversaries_upcoming.find((p) => p.id === ids.kiran);
  assert.equal(soon.in_days, 2);
  assert.equal(soon.years, 1);
  assert.ok(!JSON.stringify(seen).includes(`${y - 4}-`), 'the joining date itself is not sent');
  const rajView = ok(await call('GET', '/celebrations', { token: tokens.raj }));
  assert.ok(rajView.anniversaries_today.some((p) => p.id === ids.raj && p.mine && !p.can_wish), 'his own private one, to him');
  // congratulations
  ok(await call('POST', `/celebrations/${ids.isha}/wish`, { token: tokens.mgr, body: { message: 'Four great years!', kind: 'ANNIVERSARY' } }));
  ok(await call('POST', `/celebrations/${ids.isha}/wish`, { token: tokens.mgr, body: { message: 'Four great years, thank you!', kind: 'ANNIVERSARY' } }));
  assert.equal((await query(`SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND type = 'anniversary_wish'`, [ids.isha])).rows[0].n, 1);
  assert.equal((await call('POST', `/celebrations/${ids.raj}/wish`, { token: tokens.mgr, body: { message: 'Hi', kind: 'ANNIVERSARY' } })).status, 404, 'not a private one');
  assert.equal((await call('POST', `/celebrations/${ids.kiran}/wish`, { token: tokens.mgr, body: { message: 'Early', kind: 'ANNIVERSARY' } })).status, 400, 'on the day only');
  const ishaView = ok(await call('GET', '/celebrations', { token: tokens.isha }));
  assert.equal(ishaView.is_my_anniversary, true);
  assert.equal(ishaView.my_years, 4);
  assert.deepEqual(ishaView.my_anniversary_wishes.map((w) => w.message), ['Four great years, thank you!']);
  // My account: her own joining date and choice
  const me = ok(await call('GET', '/celebrations/me', { token: tokens.isha }));
  assert.equal(me.anniversary.joining_date, `${y - 4}-${pad(m)}-${pad(d)}`);
  assert.equal(me.anniversary.celebrated, true);
  ok(await call('PUT', '/celebrations/me', { token: tokens.isha, body: { anniversary_visibility: 'ME_ONLY' } }));
  assert.deepEqual(ok(await call('GET', '/celebrations', { token: tokens.mgr })).anniversaries_today, [], 'her choice holds at once');
  // the anniversary test greeting
  const r = ok(await call('POST', '/celebrations/test', { token: tokens.admin, body: { kind: 'ANNIVERSARY' } }));
  assert.equal(r.bell, true);
  const testBell = (await query(`SELECT title FROM notifications WHERE user_id = $1 AND type = 'anniversary' ORDER BY id DESC LIMIT 1`, [ids.admin])).rows[0];
  assert.match(testBell.title, /^TEST · Happy work anniversary, Admin!/);
  ok(await call('PUT', '/celebrations/settings', { token: tokens.admin, body: { anniversaries: false } }));
});

