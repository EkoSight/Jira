/**
 * Field days and emergency leave protect that day's deadlines.
 *
 * Synthetic people and tasks only. What is guarded:
 *   - checking in from the field marks the day and moves today's open
 *     deadlines to the next working day — never marks them done;
 *   - a move is recorded, told to whoever assigned the work, not counted as
 *     the person pushing a deadline, and happens once however often asked;
 *   - the black-mark scan then judges the new deadline, not the old one;
 *   - a field-duty correction, once approved, does the same for a day gone,
 *     and waives that day's deadline marks if the reviewer may waive marks;
 *   - emergency leave moves the work at once; planned leave on approval;
 *     whole days always, without being asked; work given to someone for a day
 *     they are already on leave follows at the next scan, once;
 *   - lead follow-ups keep their date during leave;
 *     approval waives the marks for moved deadlines, or leaves them for
 *     someone who may waive them.
 */

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, closePool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { addDays, dateIn } from '../src/services/attendance.js';
import { runBlackMarkScan } from '../src/services/blackmarks.js';
import { nextWorkingDay, shiftLeaveTasks } from '../src/services/dayProtection.js';

const TZ = 'Asia/Kolkata';
let server;
let baseUrl;
let available = true;
const ids = {};
const tokens = {};
let seq = 0;

const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${baseUrl}/api/taskflow${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const skip = (t) => { if (!available) { t.skip('no database'); return true; } return false; };
const today = () => dateIn(TZ);
const at = (date, time) => new Date(`${date}T${time}:00+05:30`);
const here = () => ({ latitude: 20.5, longitude: 78.9, accuracy: 25, timestamp: Date.now(), age_ms: 500 });
const rid = () => `field-${Date.now()}-${(seq += 1)}-abcdef`;

async function task(assignee, due, { title = 'Synthetic task', status = 'todo', reporter = ids.manager } = {}) {
  seq += 1;
  const { rows } = await query(
    `INSERT INTO tasks (ref, title, department_id, status_id, assignee_id, reporter_id, created_by, due_date)
     VALUES ($1, $2, $3, $4, $5, $6, $6, $7) RETURNING id`,
    [`SYN-${seq}`, `${title} ${seq}`, ids.dept, ids[status], assignee, reporter, due],
  );
  return rows[0].id;
}
const taskRow = async (id) => (await query(
  `SELECT t.due_date, t.original_due_date, t.due_date_changes, s.stage FROM tasks t JOIN workflow_statuses s ON s.id = t.status_id WHERE t.id = $1`,
  [id],
)).rows[0];

before(async () => {
  assert.match(config.db.schema, /test/, 'refusing to run outside a test schema');
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('FLD', 'Field team', '#2a78d6', 1)`);
  await query(
    `INSERT INTO workflow_statuses (name, slug, stage, color, position, is_default) VALUES
      ('To Do', 'to-do', 'todo', '#3b82f6', 1, TRUE), ('Done', 'done', 'done', '#22c55e', 2, FALSE)`,
  );
  ids.dept = (await query(`SELECT id FROM departments WHERE key = 'FLD'`)).rows[0].id;
  ids.todo = (await query(`SELECT id FROM workflow_statuses WHERE stage = 'todo'`)).rows[0].id;
  ids.done = (await query(`SELECT id FROM workflow_statuses WHERE stage = 'done'`)).rows[0].id;
  const password = await hashPassword('Password123!');
  for (const [key, role, revoked] of [
    ['admin', 'admin', []],
    ['manager', 'manager', []],
    // reviews leave, but may not waive black marks
    ['lead', 'manager', ['blackmark.waive']],
    ['agent', 'member', []],
    ['rep', 'member', []],
    ['sales', 'member', []],
    ['asha', 'member', []],
    ['ravi', 'member', []],
  ]) {
    const { rows } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password, revoked_permissions)
       VALUES ($1, $2, $3, $4, $5, FALSE, $6) RETURNING id`,
      [`Field ${key}`, `field-${key}@test.local`, password, role, ids.dept, revoked],
    );
    ids[key] = rows[0].id;
  }
  for (const key of ['manager', 'lead']) {
    await query('INSERT INTO attendance_team_access (manager_id, department_id) VALUES ($1, $2)', [ids[key], ids.dept]);
  }
  await query(
    `INSERT INTO blackmark_rules (name, trigger_type, points, grace_hours, is_active) VALUES ('Missed deadline', 'deadline_missed', 1, 0, TRUE)`,
  );
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  for (const key of ['admin', 'manager', 'lead', 'agent', 'rep', 'sales', 'asha', 'ravi']) {
    tokens[key] = (await call('POST', '/auth/login', { body: { email: `field-${key}@test.local`, password: 'Password123!' } })).body.token;
  }
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

// ---------------------------------------------------------------- field day

test('a field day needs a check-in first', async (t) => {
  if (skip(t)) return;
  const res = await call('POST', '/attendance/field-day', { token: tokens.rep, body: {} });
  assert.equal(res.status, 409);
  assert.equal(res.body.details.code, 'NOT_CHECKED_IN');
});

test('checking in from the field moves today\'s open deadlines — never marks them done', async (t) => {
  if (skip(t)) return;
  const d = today();
  const afternoon = await task(ids.agent, at(d, '17:00'));
  const morning = await task(ids.agent, at(d, '10:00'));
  const finished = await task(ids.agent, at(d, '12:00'), { status: 'done' });
  const tomorrow = await task(ids.agent, at(addDays(d, 1), '12:00'));
  const ownTask = await task(ids.agent, at(d, '15:00'), { reporter: ids.agent });

  const preview = await call('GET', '/attendance/field-day/preview', { token: tokens.agent });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.tasks.length, 3, 'open tasks due today');

  const res = await call('POST', '/attendance/check-in', {
    token: tokens.agent,
    body: { request_id: rid(), location: here(), field: true, field_note: 'Dealer visits' },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.session.field_day, true);
  assert.equal(res.body.session.field_note, 'Dealer visits');
  const back = await nextWorkingDay(ids.agent, ids.dept, d);
  assert.equal(res.body.field.moved_to, back);
  assert.deepEqual(res.body.field.moved.map((m) => m.task_id).sort(), [afternoon, morning, ownTask].sort());

  for (const [id, time] of [[afternoon, '17:00'], [morning, '10:00']]) {
    const row = await taskRow(id);
    assert.equal(row.stage, 'todo', 'still open — moved, not done');
    assert.equal(new Date(row.due_date).toISOString(), at(back, time).toISOString(), 'same time, next working day');
    assert.equal(new Date(row.original_due_date).toISOString(), at(d, time).toISOString(), 'the original is kept');
    assert.equal(row.due_date_changes, 0, 'not counted as the person pushing a deadline');
  }
  assert.equal(new Date((await taskRow(finished)).due_date).toISOString(), at(d, '12:00').toISOString(), 'done work is left alone');
  assert.equal(new Date((await taskRow(tomorrow)).due_date).toISOString(), at(addDays(d, 1), '12:00').toISOString(), 'other days are left alone');

  const { rows: history } = await query(
    `SELECT meta FROM task_activity WHERE task_id = $1 AND field = 'due_date'`, [afternoon],
  );
  assert.equal(history[0].meta.reason, 'FIELD_DAY');
  assert.equal(history[0].meta.counted_as_push, false);

  // whoever assigned the work hears once, with both tasks
  const { rows: told } = await query(`SELECT title FROM notifications WHERE user_id = $1 AND type = 'deadline_moved'`, [ids.manager]);
  assert.equal(told.length, 1);
  assert.match(told[0].title, /Field agent is working in the field today — 2 tasks you assigned moved/);

  // asking again moves nothing more
  const again = await call('POST', '/attendance/field-day', { token: tokens.agent, body: {} });
  assert.equal(again.status, 200);
  assert.equal(again.body.moved.length, 0);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM task_deadline_moves WHERE user_id = $1', [ids.agent])).rows[0].n, 3);

  // the black-mark scan judges the new deadline: no mark for the old one
  await runBlackMarkScan({ now: at(d, '23:00') });
  const marks = await query('SELECT COUNT(*)::int AS n FROM black_marks WHERE user_id = $1', [ids.agent]);
  assert.equal(marks.rows[0].n, 0);

  // the team sees who is in the field
  const team = await call('GET', `/attendance/team/today?date=${d}`, { token: tokens.manager });
  assert.equal(team.body.counts.in_field, 1);
});

test('a field day can be marked without moving anything, and later in the day', async (t) => {
  if (skip(t)) return;
  const d = today();
  const due = await task(ids.rep, at(d, '18:00'));
  const checked = await call('POST', '/attendance/check-in', { token: tokens.rep, body: { request_id: rid(), location: here() } });
  assert.equal(checked.status, 201);
  assert.equal(checked.body.session.field_day, false);
  const res = await call('POST', '/attendance/field-day', { token: tokens.rep, body: { note: 'Plans changed', move_tasks: false } });
  assert.equal(res.status, 200);
  assert.equal(res.body.field_day, true);
  assert.equal(res.body.moved.length, 0);
  assert.equal(new Date((await taskRow(due)).due_date).toISOString(), at(d, '18:00').toISOString());
});

// ---------------------------------------------------------------- field duty, after the fact

test('an approved field-duty correction protects that day and waives its deadline marks', async (t) => {
  if (skip(t)) return;
  // the most recent working day before today
  let day = addDays(today(), -1);
  while (new Date(`${day}T00:00:00Z`).getUTCDay() === 0) day = addDays(day, -1);
  const missed = await task(ids.sales, at(day, '11:00'));
  await runBlackMarkScan({ now: new Date() });
  const marked = await query(`SELECT id, status FROM black_marks WHERE task_id = $1`, [missed]);
  assert.equal(marked.rows[0].status, 'active', 'the missed deadline was marked');

  const ask = await call('POST', '/attendance/corrections', {
    token: tokens.sales,
    body: { work_date: day, kind: 'FIELD_DUTY', check_in: '09:30', reason: 'At farmer meetings all day, no signal to check in' },
  });
  assert.equal(ask.status, 201, JSON.stringify(ask.body));
  const decided = await call('POST', `/attendance/corrections/${ask.body.correction.id}/decide`, {
    token: tokens.manager, body: { decision: 'APPROVED', note: 'Confirmed with the area lead' },
  });
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  assert.equal(decided.body.moved_tasks.length, 1);
  assert.equal(decided.body.marks_waived, 1);

  const session = await query('SELECT field_day FROM attendance_sessions WHERE user_id = $1 AND work_date = $2', [ids.sales, day]);
  assert.equal(session.rows[0].field_day, true);
  const mark = await query('SELECT status, waived_by, waived_reason FROM black_marks WHERE id = $1', [marked.rows[0].id]);
  assert.equal(mark.rows[0].status, 'waived');
  assert.equal(mark.rows[0].waived_by, ids.manager, 'waived by the reviewer, on record');
  assert.match(mark.rows[0].waived_reason, /Field duty/);
  const row = await taskRow(missed);
  assert.equal(row.stage, 'todo');
  assert.ok(new Date(row.due_date) > new Date(), 'the work is due again, in the future');
});

// ---------------------------------------------------------------- emergency leave

test('emergency leave moves the work at once; approval waives marks only for someone who may', async (t) => {
  if (skip(t)) return;
  let yesterday = addDays(today(), -1);
  while (new Date(`${yesterday}T00:00:00Z`).getUTCDay() === 0) yesterday = addDays(yesterday, -1);
  const overdue = await task(ids.rep, at(yesterday, '12:00'));
  const later = await task(ids.rep, at(addDays(today(), 1), '16:00'));
  await runBlackMarkScan({ now: new Date() });
  assert.equal((await query('SELECT status FROM black_marks WHERE task_id = $1', [overdue])).rows[0].status, 'active');

  // what the form shows before sending
  const preview = await call('GET', `/leave/preview?start=${yesterday}&end=${addDays(today(), 1)}`, { token: tokens.rep });
  assert.equal(preview.status, 200);
  assert.ok(preview.body.tasks_due.some((x) => x.id === overdue));
  assert.ok(preview.body.back_on > addDays(today(), 1));

  const asked = await call('POST', '/leave', {
    token: tokens.rep,
    body: {
      category: 'CASUAL', start_date: yesterday, end_date: addDays(today(), 1), reason: 'Family emergency',
      is_emergency: true, emergency_explanation: 'Had to travel at once', move_tasks: true,
    },
  });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  assert.equal(asked.body.request.status, 'EMERGENCY_REVIEW');
  const movedIds = asked.body.request.moved_tasks.map((m) => m.task_id);
  assert.ok(movedIds.includes(overdue) && movedIds.includes(later), 'moved before any approval');
  const back = asked.body.request.moved_to;
  assert.ok(back > addDays(today(), 1), 'to the first working day after the leave');
  for (const id of [overdue, later]) {
    const row = await taskRow(id);
    assert.equal(row.stage, 'todo');
    assert.equal(dateIn(TZ, new Date(row.due_date)), back);
  }
  assert.equal((await query('SELECT status FROM black_marks WHERE task_id = $1', [overdue])).rows[0].status, 'active', 'the person cannot clear their own mark');

  // a reviewer without the right to waive approves: the marks wait for someone who has it.
  // How many depends on the time of day the test runs (a task due at 18:00 today may
  // already be marked), so count the marks on the moved tasks rather than assume one.
  const { rows: [{ n: marked }] } = await query(
    `SELECT COUNT(*)::int AS n FROM black_marks WHERE status = 'active' AND task_id = ANY($1::int[])`, [movedIds],
  );
  assert.ok(marked >= 1);
  const decided = await call('POST', `/leave/${asked.body.request.id}/decide`, { token: tokens.lead, body: { decision: 'APPROVED_UNPAID', note: 'ok' } });
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  assert.equal(decided.body.moved_tasks.length, 0, 'nothing moves twice');
  assert.equal(decided.body.marks_waived, 0);
  assert.equal(decided.body.marks_waiting, marked);
  assert.equal((await query('SELECT status FROM black_marks WHERE task_id = $1', [overdue])).rows[0].status, 'active');
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM task_deadline_moves WHERE leave_request_id = $1', [asked.body.request.id])).rows[0].n, movedIds.length);
});

test('planned leave moves its deadlines when approved, and approval by someone who may waive clears the marks', async (t) => {
  if (skip(t)) return;
  // a working day two weeks out
  let start = addDays(today(), 14);
  while (new Date(`${start}T00:00:00Z`).getUTCDay() === 0) start = addDays(start, 1);
  const due = await task(ids.sales, at(start, '13:00'));
  const asked = await call('POST', '/leave', {
    token: tokens.sales,
    body: { category: 'CASUAL', start_date: start, end_date: start, reason: 'Wedding', move_tasks: true },
  });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  assert.equal(asked.body.request.moved_tasks.length, 0, 'planned leave waits for approval');
  assert.equal(dateIn(TZ, new Date((await taskRow(due)).due_date)), start);

  const decided = await call('POST', `/leave/${asked.body.request.id}/decide`, { token: tokens.manager, body: { decision: 'APPROVED_UNPAID', note: 'ok' } });
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  assert.equal(decided.body.moved_tasks.length, 1);
  assert.ok(dateIn(TZ, new Date((await taskRow(due)).due_date)) > start);
});

test('a half day does not move deadlines', async (t) => {
  if (skip(t)) return;
  let start = addDays(today(), 21);
  while (new Date(`${start}T00:00:00Z`).getUTCDay() === 0) start = addDays(start, 1);
  const due = await task(ids.agent, at(start, '16:00'));
  const half = await call('POST', '/leave', {
    token: tokens.agent,
    body: { category: 'CASUAL', start_date: start, end_date: start, day_part: 'FIRST_HALF', reason: 'Doctor', move_tasks: true },
  });
  assert.equal(half.status, 201, JSON.stringify(half.body));
  assert.equal(half.body.request.move_tasks, false, 'the other half is worked');
  await call('POST', `/leave/${half.body.request.id}/decide`, { token: tokens.manager, body: { decision: 'APPROVED_UNPAID', note: 'ok' } });
  assert.equal(dateIn(TZ, new Date((await taskRow(due)).due_date)), start);
});

// ---------------------------------------------------------------- leave always moves the work

/** The first Monday at least this many days out. */
const monday = (days) => {
  let d = addDays(today(), days);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1);
  return d;
};
const dueDay = async (id) => dateIn(TZ, new Date((await taskRow(id)).due_date));
const askLeave = async (who, start, end = start, extra = {}) => {
  const asked = await call('POST', '/leave', { token: tokens[who], body: { category: 'CASUAL', start_date: start, end_date: end, reason: 'Family function', ...extra } });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  return asked.body.request;
};
const decide = async (id, decision = 'APPROVED_UNPAID') => {
  const res = await call('POST', `/leave/${id}/decide`, { token: tokens.manager, body: { decision, note: 'ok' } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};
const followUp = async (assignee, due) => {
  const id = await task(assignee, due, { title: 'Call a farmer' });
  await query(`UPDATE tasks SET followup_kind = 'CALL' WHERE id = $1`, [id]);
  return id;
};
const noticesTo = async (userId, taskId) => (await query(
  `SELECT type, title FROM notifications WHERE user_id = $1 AND task_id = $2 ORDER BY id`, [userId, taskId],
)).rows;

test('approved leave of several days moves every task to the day they are back, without being asked', async (t) => {
  if (skip(t)) return;
  // Thursday to Saturday; Sunday is a day off and Monday a holiday, so back on Tuesday
  const start = addDays(monday(28), 3);
  const end = addDays(start, 2);
  const back = addDays(start, 5);
  await query(`INSERT INTO work_holidays (holiday_date, name) VALUES ($1, 'Test holiday')`, [addDays(start, 4)]);
  const first = await task(ids.asha, at(start, '11:00'));
  const last = await task(ids.asha, at(end, '18:00'));
  const after = await task(ids.asha, at(back, '10:00'));
  const lead = await followUp(ids.asha, at(start, '12:00'));

  const preview = (await call('GET', `/leave/preview?start=${start}&end=${end}`, { token: tokens.asha })).body;
  assert.deepEqual(preview.tasks_due.map((x) => x.id), [first, last]);
  assert.equal(preview.followups_due, 1);
  assert.equal(preview.back_on, back);

  // an old copy of the app that still sends an unticked box changes nothing
  const request = await askLeave('asha', start, end, { move_tasks: false });
  assert.equal(await dueDay(first), start, 'nothing moves before approval');
  const decided = await decide(request.id);
  assert.deepEqual(decided.moved_tasks.map((m) => m.task_id), [first, last]);
  assert.equal(decided.moved_to, back);
  assert.equal(new Date((await taskRow(first)).due_date).getTime(), at(back, '11:00').getTime(), 'the time of day is kept');
  assert.equal(new Date((await taskRow(last)).due_date).getTime(), at(back, '18:00').getTime());
  assert.equal((await taskRow(first)).due_date_changes, 0, 'not the person pushing a deadline');
  assert.equal(await dueDay(after), back);
  assert.equal(await dueDay(lead), start, 'a lead follow-up keeps its date');
  assert.deepEqual(decided.tasks_due_during.map((x) => x.id), [lead], 'only what is still due while they are away');

  const told = (await query(`SELECT type, title FROM notifications WHERE user_id = $1 AND title LIKE 'Field asha%on%leave%' ORDER BY id`, [ids.manager])).rows
    .filter((n) => n.type !== 'leave_request');
  assert.deepEqual(told.map((n) => n.type).sort(), ['availability', 'deadline_moved'], 'one message for what moved, one for the follow-up');
  assert.match(told.find((n) => n.type === 'deadline_moved').title, /2 tasks you assigned moved/);
});

test('work given to someone for a day they are on leave follows at the next scan, once', async (t) => {
  if (skip(t)) return;
  const day = monday(42);
  const back = addDays(day, 1);
  const request = await askLeave('ravi', day);
  await decide(request.id);

  const due = at(day, '15:00');
  const created = await call('POST', '/tasks', {
    token: tokens.manager, body: { title: 'Stock count', department_id: ids.dept, assignee_id: ids.ravi, due_date: due.toISOString() },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { id } = created.body.task;
  const lead = await followUp(ids.ravi, at(day, '12:00'));
  const finished = await task(ids.ravi, at(day, '12:00'), { status: 'done' });

  const check = (taskId) => call('GET', `/availability/check?user_id=${ids.ravi}&due=${encodeURIComponent(due.toISOString())}${taskId ? `&task_id=${taskId}` : ''}`, { token: tokens.manager })
    .then((r) => r.body.conflict);
  assert.equal((await check(id)).moves_by_itself, true);
  assert.equal((await check(id)).suggested_due_date, back);
  assert.equal((await check()).moves_by_itself, true, 'a task not saved yet');
  assert.equal((await check(lead)).moves_by_itself, false, 'a follow-up stays');

  const first = await shiftLeaveTasks();
  assert.deepEqual(first.moved.map((m) => m.task_id), [id]);
  assert.equal(new Date((await taskRow(id)).due_date).getTime(), at(back, '15:00').getTime());
  assert.equal(await dueDay(lead), day);
  assert.equal(await dueDay(finished), day);
  assert.equal((await noticesTo(ids.manager, id)).filter((n) => n.type === 'deadline_moved').length, 1);
  assert.equal((await shiftLeaveTasks()).moved.length, 0, 'a second scan moves nothing');

  // put back on purpose: it stays, and the warning no longer says it will move
  await query('UPDATE tasks SET due_date = $2 WHERE id = $1', [id, due]);
  assert.equal((await shiftLeaveTasks()).moved.length, 0);
  assert.equal(await dueDay(id), day);
  assert.equal((await check(id)).moves_by_itself, false);
});

test('leave asked for, refused, cancelled or over, a half day and "unavailable" move nothing', async (t) => {
  if (skip(t)) return;
  const start = monday(56);
  const kept = [];
  const add = async (day) => { const id = await task(ids.ravi, at(day, '16:00')); kept.push([id, day]); return id; };

  await add(start);
  await askLeave('ravi', start); // waiting
  const tue = addDays(start, 1);
  await add(tue);
  await decide((await askLeave('ravi', tue)).id, 'REJECTED');
  const wed = addDays(start, 2);
  await decide((await askLeave('ravi', wed, wed, { day_part: 'SECOND_HALF' })).id);
  await add(wed);
  const thu = addDays(start, 3);
  await add(thu);
  assert.equal((await call('POST', '/availability', { token: tokens.ravi, body: { status: 'UNAVAILABLE', start_date: thu } })).status, 201);

  // cancelled: what already moved stays moved, and nothing more follows
  const fri = addDays(start, 4);
  const moved = await task(ids.ravi, at(fri, '16:00'));
  const cancelled = await askLeave('ravi', fri);
  await decide(cancelled.id);
  assert.equal(await dueDay(moved), addDays(fri, 1));
  assert.equal((await call('POST', `/leave/${cancelled.id}/cancel`, { token: tokens.ravi, body: {} })).status, 200);
  await add(fri);

  // over: approved leave that ended before today
  const past = addDays(today(), -3);
  await query(
    `INSERT INTO leave_requests (user_id, category, start_date, end_date, day_part, reason, status, created_by)
     VALUES ($1, 'CASUAL', $2, $2, 'FULL', 'Past', 'APPROVED_UNPAID', $1)`, [ids.ravi, past],
  );
  await add(past);

  assert.equal((await shiftLeaveTasks()).moved.length, 0);
  for (const [id, day] of kept) assert.equal(await dueDay(id), day);
  assert.equal(await dueDay(moved), addDays(fri, 1), 'cancelling moves nothing back');
});
