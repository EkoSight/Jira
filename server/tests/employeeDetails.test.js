/**
 * Employee details and birthdays (docs/EMPLOYEE_DETAILS.md):
 *
 *   - employee ids: unique whatever the case, checked words, who may set them,
 *     on adding someone, and "fill missing ids" (previewed, then applied once);
 *   - joining dates: the existing work-profile field, shown on Employee details
 *     only to those who may see work profiles;
 *   - birthdays: real dates only (29 February only in a leap year), the year
 *     shown only to the person and those who edit their record, never in the
 *     team list;
 *   - each person's choice: everyone / me only / none;
 *   - greetings: off until switched on; once per person per year per channel;
 *     the bell, email (own address) and Chat; the team space only when allowed;
 *     29 February on 28 February in a common year; a missed one recorded;
 *   - celebrating: today's and upcoming birthdays, wishes once a year.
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
import { sendBirthdayGreetings, birthdayKeysFor, nextOccurrence } from '../src/services/celebrations.js';
import { cleanBirthday, cleanEmployeeCode } from '../src/services/employeeDetails.js';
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

test('greetings: off until switched on, then once per person and channel; private choices kept; own address only', async (t) => {
  if (skip(t)) return;
  const D = '2027-03-15';
  await setBirthday('isha', 3, 15, 1994, 'EVERYONE');
  await setBirthday('raj', 3, 15, null, 'ME_ONLY');
  await setBirthday('kiran', 3, 15, null, 'NONE');
  await setBirthday('late', 1, 1);
  await setBirthday('leap', 1, 2);
  // off by default: nothing at all
  await celebrations({});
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
