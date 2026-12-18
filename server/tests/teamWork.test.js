/**
 * Team work (My tasks → Team tasks and Managers): GET /team-work/*.
 * docs/TEAM_WORK_PLAN.md is the specification. What is checked:
 *
 *   access     who may use it and with which options (admin, a default manager,
 *              a member who leads a project, a member who is a reporting
 *              manager, the viewer role, a member with nobody)
 *   scopes     Everyone needs task.view.all; a scope you lack answers 403 with
 *              your scopes; a project you cannot see answers 404
 *   counts     every count on a person's card equals GET /tasks with
 *              countQuery() for the same viewer (deferred, review-date-only,
 *              blocked overdue, due later today, done, archived, hidden project)
 *   HR data    reporting lines and "Who sees whom" grants only behind their gates
 *   waiting    pendingDecisionsByApprover counts named approvers only
 *   board      paging (exclude_ids after a hand-over), user_ids (gone), the No
 *              owner column and how it is narrowed, masked projects, can_edit
 *   modules    Projects off and Goals off remove their parts
 *   figures    report.view or yourself; works with only from visible cards
 *   managers   report.view; attention sentences
 *
 * Made-up people and records only.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, closePool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { updateSetting } from '../src/services/settings.js';
import { deadlineClock } from '../src/services/deadlines.js';
import { pendingDecisionsByApprover } from '../src/services/taskPeople.js';
import { countOf, countQuery } from '../../shared/teamWork.js';

let server;
let baseUrl;
let available = true;
const ids = {};
const tokens = {};
const users = {};
const examples = {};
const EXAMPLE_FILE = process.env.TEAMWORK_EXAMPLES || null;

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
const get = async (who, p, status = 200) => ok(await call('GET', p, { token: tokens[who] }), status);
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)).toString();
const at = (days) => new Date(Date.now() + days * 86_400_000).toISOString();

// role, department, extra permissions
const PEOPLE = [
  ['admin', 'admin', 'OPS'],
  ['mgra', 'manager', 'OPS'],
  ['mgrb', 'manager', 'OPS'],
  ['lead', 'member', 'PRG'],
  ['pm1', 'member', 'SAL'],
  ['boss', 'member', 'PRG'],
  ['rep1', 'member', 'PRG'],
  ['rep2', 'member', 'SAL'],
  ['viewer', 'viewer', 'PRG'],
  ['rep3', 'member', 'OPS'],
  ['alone', 'member', 'SAL'],
  ['hr', 'member', 'OPS', ['attendance.policy', 'report.view']],
  ['arep', 'member', 'SAL'],
  ['goal', 'member', 'OPS'],
  ['krowner', 'member', 'SAL'],
  ['gone', 'member', 'PRG'],
];
const NAMES = {
  admin: 'Sample Admin', mgra: 'Sample Manager Alpha', mgrb: 'Sample Manager Beta', lead: 'Sample Lead',
  pm1: 'Sample Project Member', boss: 'Sample Boss', rep1: 'Sample Report One', rep2: 'Sample Report Two',
  viewer: 'Sample Viewer', rep3: 'Sample Report Three', alone: 'Sample Alone', hr: 'Sample People Keeper',
  arep: 'Sample Report Of Alpha', goal: 'Sample Goal Owner', krowner: 'Sample Result Owner', gone: 'Sample Switched Off',
};

let refNo = 0;
async function addTask({
  title, dept = 'PRG', stage = 'todo', assignee = null, follower = null, reporter = null, creator = 'admin',
  due = null, review = null, completed = null, archived = false, project = null, tagged = [],
}) {
  refNo += 1;
  const { rows } = await query(
    `INSERT INTO tasks (ref, title, department_id, status_id, assignee_id, follower_id, reporter_id, created_by,
                        due_date, review_date, completed_at, is_archived, project_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
    [`TW-${refNo}`, title, ids[dept], ids[`st_${stage}`], assignee && ids[assignee], follower && ids[follower],
      reporter && ids[reporter], creator && ids[creator], due, review, completed, archived, project],
  );
  for (const who of tagged) await query('INSERT INTO task_collaborators (task_id, user_id) VALUES ($1, $2)', [rows[0].id, ids[who]]);
  return rows[0];
}

before(async () => {
  assert.match(config.db.schema, /test/);
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES
    ('OPS', 'Sample Operations', '#0a7', 1), ('PRG', 'Sample Programmes', '#2a78d6', 2), ('SAL', 'Sample Sales', '#a50', 3)`);
  for (const r of (await query('SELECT id, key FROM departments')).rows) ids[r.key] = r.id;
  await query(`INSERT INTO workflow_statuses (name, slug, stage, color, position, is_default) VALUES
    ('Backlog', 'tw-backlog', 'backlog', '#999', 1, FALSE), ('To Do', 'tw-todo', 'todo', '#3b82f6', 2, TRUE),
    ('Doing', 'tw-doing', 'in_progress', '#f59e0b', 3, FALSE), ('Blocked', 'tw-blocked', 'blocked', '#ef4444', 4, FALSE),
    ('Review', 'tw-review', 'review', '#8b5cf6', 5, FALSE), ('Done', 'tw-done', 'done', '#22c55e', 6, FALSE),
    ('Cancelled', 'tw-cancelled', 'cancelled', '#94a3b8', 7, FALSE)`);
  for (const r of (await query('SELECT id, stage FROM workflow_statuses')).rows) ids[`st_${r.stage}`] = r.id;
  const password = await hashPassword('Password123!');
  let phone = 9800000001;
  for (const [key, role, dept, extra = []] of PEOPLE) {
    const { rows } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password, extra_permissions, phone)
       VALUES ($1, $2, $3, $4, $5, FALSE, $6, $7) RETURNING *`,
      [NAMES[key], `${key}.tw@example.com`, password, role, ids[dept], extra, String(phone)],
    );
    phone += 1;
    ids[key] = rows[0].id;
    users[key] = rows[0];
    await query('INSERT INTO employee_work_profiles (user_id, attendance_required) VALUES ($1, FALSE)', [rows[0].id]);
  }
  // reporting lines (HR data)
  const reportsTo = { rep1: 'boss', rep2: 'boss', gone: 'boss', rep3: 'viewer', arep: 'mgra', mgra: 'admin', boss: 'admin' };
  for (const [who, manager] of Object.entries(reportsTo)) {
    await query('UPDATE employee_work_profiles SET reporting_manager_id = $2 WHERE user_id = $1', [ids[who], ids[manager]]);
  }
  // a "Who sees whom" grant: Manager Beta is given Programmes
  await query('INSERT INTO attendance_team_access (manager_id, department_id, granted_by) VALUES ($1, $2, $3)', [ids.mgrb, ids.PRG, ids.admin]);
  // Report One has a small comfortable count, so their open cards overload them
  await query('UPDATE users SET max_concurrent_tasks = 3 WHERE id = $1', [ids.rep1]);

  // projects: P1 led by Sample Lead (an update is overdue); P2 in Sales, department-only
  const { rows: p1 } = await query(
    `INSERT INTO projects (name, department_id, lead_user_id, status, created_by, created_at)
     VALUES ('Sample Website Refresh', $1, $2, 'ACTIVE', $3, now() - interval '20 days') RETURNING *`, [ids.PRG, ids.lead, ids.admin]);
  ids.p1 = p1[0].id;
  await query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2), ($1, $3)', [ids.p1, ids.lead, ids.pm1]);
  const { rows: p2 } = await query(
    `INSERT INTO projects (name, department_id, lead_user_id, status, visibility, created_by)
     VALUES ('Sample Hidden Plan', $1, $2, 'ACTIVE', 'DEPARTMENT', $3) RETURNING *`, [ids.SAL, ids.krowner, ids.admin]);
  ids.p2 = p2[0].id;
  await query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)', [ids.p2, ids.krowner]);

  // a goal: Sample Goal Owner's objective with a key result owned by Sample Result Owner (never checked in)
  const { rows: o } = await query(
    `INSERT INTO objectives (title, scope_type, department_id, owner_user_id, start_date, end_date, status, created_by)
     VALUES ('Sample Better Onboarding', 'DEPARTMENT', $1, $2, CURRENT_DATE - 30, CURRENT_DATE + 60, 'ACTIVE', $2) RETURNING *`,
    [ids.OPS, ids.goal]);
  ids.obj = o[0].id;
  const { rows: kr } = await query(
    `INSERT INTO key_results (objective_id, title, owner_user_id, target_value, created_at)
     VALUES ($1, 'Sample faster first week', $2, 10, now() - interval '10 days') RETURNING *`, [ids.obj, ids.krowner]);
  ids.kr = kr[0].id;

  const c = await deadlineClock();
  // later today, but never within ten minutes of now (the two sides of a count are read seconds apart)
  const laterToday = Math.min(Date.now() + 2 * 3_600_000, c.endToday.getTime() - 60_000);
  const todayDue = laterToday - Date.now() > 10 * 60_000 ? new Date(laterToday).toISOString() : at(3);

  // Report One's cards (Programmes unless said)
  ids.t_overdue = (await addTask({ title: 'Sample overdue card', assignee: 'rep1', reporter: 'boss', due: at(-2) })).id;
  ids.t_today = (await addTask({ title: 'Sample card due later today', assignee: 'rep1', due: todayDue })).id;
  ids.t_upcoming = (await addTask({ title: 'Sample upcoming card', assignee: 'rep1', due: at(3), stage: 'in_progress' })).id;
  ids.t_later = (await addTask({ title: 'Sample later card', assignee: 'rep1', due: at(20), stage: 'review' })).id;
  ids.t_blocked = (await addTask({ title: 'Sample blocked overdue card', assignee: 'rep1', stage: 'blocked', due: at(-1) })).id;
  ids.t_review = (await addTask({ title: 'Sample card with only a review date', assignee: 'rep1', stage: 'backlog', review: c.today })).id;
  const deferred = await addTask({ title: 'Sample deferred card', assignee: 'rep1', due: at(-3), review: at(10).slice(0, 10) });
  const { rows: dc } = await query(
    `INSERT INTO task_deadline_changes (task_id, kind, requested_by, reason, status, review_date)
     VALUES ($1, 'DEFER', $2, 'Sample: waiting on a supplier', 'APPROVED', $3) RETURNING id`,
    [deferred.id, ids.rep1, at(10).slice(0, 10)]);
  await query('UPDATE tasks SET deferral_id = $2 WHERE id = $1', [deferred.id, dc[0].id]);
  ids.t_deferred = deferred.id;
  ids.t_done = (await addTask({ title: 'Sample done card', assignee: 'rep1', stage: 'done', due: at(-4), completed: at(-2) })).id;
  await addTask({ title: 'Sample archived done card', assignee: 'rep1', stage: 'done', due: at(-3), completed: at(-5), archived: true });
  await addTask({ title: 'Sample old done card', assignee: 'rep1', stage: 'done', due: at(-38), completed: at(-40) });
  ids.t_archived = (await addTask({ title: 'Sample archived open card', assignee: 'rep1', due: at(-2), archived: true })).id;
  ids.t_hidden_project = (await addTask({ title: 'Sample card in a hidden project', assignee: 'rep1', due: at(5), project: ids.p2 })).id;
  ids.t_sales = (await addTask({ title: 'Sample Sales card', dept: 'SAL', assignee: 'rep1', due: at(-1) })).id;
  // Report One supports Report Two (follower) on a Sales card Sample Boss cannot open, and is tagged on Sample Lead's
  ids.t_support = (await addTask({ title: 'Sample Sales card followed', dept: 'SAL', assignee: 'rep2', follower: 'rep1', due: at(4) })).id;
  ids.t_tagged = (await addTask({ title: 'Sample tagged card', assignee: 'lead', due: at(6), tagged: ['rep1'], project: ids.p1 })).id;
  // project cards
  ids.t_p1_pm1 = (await addTask({ title: 'Sample project card', dept: 'PRG', assignee: 'pm1', due: at(-1), project: ids.p1 })).id;
  ids.t_p1_none = (await addTask({ title: 'Sample project card with no owner', dept: 'PRG', project: ids.p1, due: at(2) })).id;
  // a switched-off owner's open card, and a card with nobody on it
  ids.t_gone = (await addTask({ title: 'Sample card of a switched-off owner', assignee: 'gone', due: at(-2) })).id;
  ids.t_nobody = (await addTask({ title: 'Sample card with no owner', dept: 'OPS', due: at(1) })).id;
  // Report Three (reports to Sample Viewer) and Alpha's report
  // in Programmes, so Sample Viewer (Programmes) can open it
  ids.t_rep3 = (await addTask({ title: 'Sample card for Report Three', dept: 'PRG', assignee: 'rep3', due: at(2) })).id;
  ids.t_arep = (await addTask({ title: 'Sample card of Alpha report', dept: 'SAL', assignee: 'arep', reporter: 'krowner', due: at(-1) })).id;
  ids.t_arep2 = (await addTask({ title: 'Sample blocked card of Alpha report', dept: 'SAL', stage: 'blocked', assignee: 'arep', reporter: 'arep', due: at(3) })).id;
  // a card linked to the key result, owned by Sample Report Two
  ids.t_kr = (await addTask({ title: 'Sample linked card', dept: 'SAL', assignee: 'rep2', due: at(8) })).id;
  await query('INSERT INTO task_key_result_links (task_id, key_result_id, is_primary) VALUES ($1, $2, TRUE)', [ids.t_kr, ids.kr]);

  // waiting for a decision: a deadline change on Alpha's report's card (asked 3 days ago) and a block (1 day ago)
  await query(
    `INSERT INTO task_deadline_changes (task_id, kind, requested_by, requested_at, reason, from_due, to_due, status)
     VALUES ($1, 'EXTEND', $2, now() - interval '3 days', 'Sample: more time', now() - interval '1 day', now() + interval '5 days', 'PENDING')`,
    [ids.t_arep, ids.arep]);
  await query(
    `INSERT INTO task_blocks (task_id, reason, recorded_by, recorded_at, status) VALUES ($1, 'Sample: waiting on a part', $2, now() - interval '1 day', 'PENDING')`,
    [ids.t_arep2, ids.arep]);

  // switch Sample Switched Off off last (they own a card)
  await query('UPDATE users SET is_active = FALSE WHERE id = $1', [ids.gone]);

  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  for (const [key] of PEOPLE) {
    if (key === 'gone') continue;
    tokens[key] = ok(await call('POST', '/auth/login', { body: { email: `${key}.tw@example.com`, password: 'Password123!' } })).token;
  }
});

after(async () => {
  if (EXAMPLE_FILE && Object.keys(examples).length) await fs.writeFile(EXAMPLE_FILE, JSON.stringify(examples, null, 2));
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

const person = (list, key) => list.find((p) => p.id === ids[key]);
const names = (list) => list.map((p) => p.full_name).sort();

// ---------------------------------------------------------------- access

test('access: an admin sees everyone, figures, managers and reporting lines', async (t) => {
  if (skip(t)) return;
  const a = await get('admin', '/team-work/access');
  examples.access = a;
  assert.equal(a.can_use, true);
  assert.equal(a.everyone, true);
  assert.equal(a.figures, true);
  assert.equal(a.managers, true);
  assert.equal(a.hr, true);
  assert.equal(a.partial, false);
  assert.equal(a.can_create, true);
  assert.equal(a.can_assign, true);
  assert.equal(a.can_set_manager, true);
  assert.deepEqual(a.modules, { projects: true, okr: true });
  assert.equal(a.default_scope, 'everyone');
  assert.deepEqual(a.scopes, ['everyone', 'mine', 'reports']);
  assert.equal(a.manages.reports, 2); // Alpha and Sample Boss
});

test('access: a default manager (no HR keys) has Everyone and their departments, but no reporting lines', async (t) => {
  if (skip(t)) return;
  const a = await get('mgra', '/team-work/access');
  assert.equal(a.can_use, true);
  assert.equal(a.everyone, true);
  assert.equal(a.hr, false);
  assert.equal(a.can_set_manager, false);
  assert.deepEqual(a.scopes, ['everyone', 'mine', 'reports', 'departments']);
  assert.equal(a.default_scope, 'everyone');
  assert.equal(a.manages.departments, 1);
  // Beta's own grant counts for Beta (their own "Who sees whom")
  const b = await get('mgrb', '/team-work/access');
  assert.equal(b.manages.departments, 2);
  const people = await get('mgrb', '/team-work/people?scope=departments');
  assert.ok(person(people.people, 'rep1'), 'Programmes people reach Beta through the grant');
});

test('access: a member who leads a project gets "In my projects", not Everyone', async (t) => {
  if (skip(t)) return;
  const a = await get('lead', '/team-work/access');
  assert.equal(a.can_use, true);
  assert.equal(a.everyone, false);
  assert.equal(a.partial, true);
  assert.equal(a.figures, false);
  assert.equal(a.managers, false);
  assert.deepEqual(a.scopes, ['mine', 'projects']);
  assert.equal(a.default_scope, 'mine');
  assert.equal(a.manages.projects, 1);
  const people = await get('lead', '/team-work/people');
  assert.deepEqual(names(people.people), [NAMES.pm1]);
  assert.deepEqual(person(people.people, 'pm1').via, [{ kind: 'projects', id: ids.p1, name: 'Sample Website Refresh' }]);
});

test('access: a member who is a reporting manager gets "Report to me"', async (t) => {
  if (skip(t)) return;
  const a = await get('boss', '/team-work/access');
  assert.equal(a.can_use, true);
  assert.deepEqual(a.scopes, ['mine', 'reports']);
  assert.equal(a.scope_counts.reports, 2); // the switched-off report is left out
  const people = await get('boss', '/team-work/people?scope=reports');
  assert.deepEqual(names(people.people), [NAMES.rep1, NAMES.rep2]);
  assert.deepEqual(person(people.people, 'rep1').via, [{ kind: 'reports' }]);
  assert.equal(person(people.people, 'rep1').reports_to.id, ids.boss, 'their own line is visible to them');
});

test('access: the viewer role uses it read-only', async (t) => {
  if (skip(t)) return;
  const a = await get('viewer', '/team-work/access');
  assert.equal(a.can_use, true);
  assert.equal(a.can_create, false);
  assert.equal(a.can_assign, false);
  assert.deepEqual(a.scopes, ['mine', 'reports']);
  const page = await get('viewer', `/team-work/people/${ids.rep3}`);
  assert.equal(page.can.create, false);
  assert.equal(page.can.assign, false);
  assert.ok(page.tasks.length > 0);
  assert.ok(page.tasks.every((x) => x.can_edit === false), 'the viewer role edits nothing');
  const board = await get('viewer', '/team-work/board');
  assert.ok(board.people[0].tasks.length > 0);
  assert.ok(board.people[0].tasks.every((x) => x.can_edit === false));
});

test('access: a member with nobody cannot use it, and every endpoint says so', async (t) => {
  if (skip(t)) return;
  const a = await get('alone', '/team-work/access');
  assert.equal(a.can_use, false);
  assert.deepEqual(a.scopes, []);
  assert.equal(a.default_scope, null);
  for (const p of ['/team-work/people', '/team-work/board', `/team-work/people/${ids.rep1}`, '/team-work/managers']) {
    const res = await call('GET', p, { token: tokens.alone });
    assert.equal(res.status, 403, p);
  }
  assert.deepEqual((await call('GET', '/team-work/people', { token: tokens.alone })).body.details, { scopes: [] });
});

test('access: people_ids lists whose page opens, only without Everyone, and matches the person page exactly', async (t) => {
  if (skip(t)) return;
  const sorted = (list) => [...list].sort((a, b) => a - b);
  // with Everyone every page opens, so no list is sent (never the whole company)
  assert.equal((await get('admin', '/team-work/access')).people_ids, null);
  assert.equal((await get('mgra', '/team-work/access')).people_ids, null);
  // a member: their own people and themselves, nobody else (the switched-off report is left out)
  assert.deepEqual((await get('boss', '/team-work/access')).people_ids, sorted([ids.boss, ids.rep1, ids.rep2]));
  assert.deepEqual((await get('lead', '/team-work/access')).people_ids, sorted([ids.lead, ids.pm1]));
  // nobody to open: an empty list
  assert.deepEqual((await get('alone', '/team-work/access')).people_ids, []);
  // no options of their own, but the people on their Managers tab open
  const hr = (await get('hr', '/team-work/access')).people_ids;
  assert.ok(hr.includes(ids.boss));
  assert.ok(!hr.includes(ids.hr), 'their own page does not open without Team tasks');
  // the list and the page never disagree: a listed id opens, any other is refused
  for (const who of ['boss', 'lead', 'viewer', 'goal', 'hr', 'alone']) {
    const listed = new Set((await get(who, '/team-work/access')).people_ids);
    for (const [key] of PEOPLE) {
      const res = await call('GET', `/team-work/people/${ids[key]}`, { token: tokens[who] });
      if (listed.has(ids[key])) assert.equal(res.status, 200, `${who} opens ${key}`);
      else assert.ok([403, 404].includes(res.status), `${who} is refused ${key} (${res.status})`);
    }
  }
});

// ---------------------------------------------------------------- scopes and filters

test('scopes: Everyone needs task.view.all; a scope you lack lists your scopes; a hidden project is 404', async (t) => {
  if (skip(t)) return;
  const res = await call('GET', '/team-work/people?scope=everyone', { token: tokens.lead });
  assert.equal(res.status, 403);
  examples.scope_refused = res.body;
  assert.deepEqual(res.body.details.scopes, ['mine', 'projects']);
  assert.equal((await call('GET', '/team-work/board?scope=everyone', { token: tokens.boss })).status, 403);
  assert.equal((await call('GET', '/team-work/people?scope=departments', { token: tokens.boss })).status, 403);
  assert.equal((await call('GET', '/team-work/people?scope=nonsense', { token: tokens.boss })).status, 400);
  // Sample Hidden Plan is a Sales department project: Sample Boss cannot see it
  assert.equal((await call('GET', `/team-work/people?project_id=${ids.p2}`, { token: tokens.boss })).status, 404);
  assert.equal((await call('GET', `/team-work/board?project_id=${ids.p2}`, { token: tokens.boss })).status, 404);
  assert.equal((await call('GET', '/team-work/people?project_id=999999', { token: tokens.admin })).status, 404);
  // the viewer is never among their own people, except in Everyone
  const mine = await get('mgra', '/team-work/people?scope=mine');
  assert.ok(!person(mine.people, 'mgra'));
  const all = await get('mgra', '/team-work/people?scope=everyone');
  assert.ok(person(all.people, 'mgra'));
});

test('filters: a project narrows the people and the counts; a department and search narrow the people', async (t) => {
  if (skip(t)) return;
  const p = await get('admin', `/team-work/people?scope=everyone&project_id=${ids.p1}`);
  assert.deepEqual(p.filter.project, { id: ids.p1, name: 'Sample Website Refresh', color: null });
  assert.deepEqual(names(p.people), [NAMES.lead, NAMES.pm1]);
  assert.equal(person(p.people, 'pm1').counts.open, 1);
  assert.equal(person(p.people, 'lead').counts.open, 1);
  const d = await get('admin', `/team-work/people?scope=everyone&department_id=${ids.SAL}`);
  assert.ok(d.people.every((x) => x.department_id === ids.SAL));
  const s = await get('admin', '/team-work/people?scope=everyone&search=Report%20T');
  assert.deepEqual(names(s.people), [NAMES.rep3, NAMES.rep2]);
  const g = await get('admin', `/team-work/people?scope=everyone&objective_id=${ids.obj}`);
  assert.deepEqual(names(g.people), [NAMES.rep2, NAMES.krowner].sort(), 'key result owners and linked card owners');
});

// ---------------------------------------------------------------- counts

const KEYS = ['open', 'supporting', 'overdue', 'next7', 'blocked'];

async function assertParity(who, path, { projectId } = {}) {
  const page = await get(who, path);
  assert.ok(page.people.length > 0, `${who} sees somebody`);
  for (const p of page.people) {
    for (const key of KEYS) {
      const board = await get(who, `/tasks?${qs(countQuery(key, p.id, { projectId }))}`);
      assert.equal(countOf(p.counts, key), board.total, `${who}: ${p.full_name} ${key} (${path})`);
    }
  }
  return page;
}

test('counts: every count equals GET /tasks with countQuery for the same viewer', async (t) => {
  if (skip(t)) return;
  const admin = await assertParity('admin', '/team-work/people?scope=everyone');
  examples.people = { ...admin, people: admin.people.filter((x) => x.id === ids.rep1) };
  const r = person(admin.people, 'rep1');
  // overdue, today, upcoming, later, blocked, review, deferred, the hidden project's card and the Sales card;
  // never the done or archived ones
  assert.equal(r.counts.open, 9);
  assert.equal(r.counts.groups.blocked, 1, 'a blocked overdue card counts as Blocked');
  assert.equal(r.counts.groups.overdue, 2, 'the overdue card and the Sales card, never the blocked one');
  assert.equal(r.counts.groups.review, 1);
  assert.equal(r.counts.groups.deferred, 1);
  assert.equal(r.counts.supporting, 2);
  assert.equal(admin.partial, false);
  await assertParity('boss', '/team-work/people');
  await assertParity('lead', '/team-work/people');
  await assertParity('mgra', '/team-work/people?scope=departments');
  await assertParity('viewer', '/team-work/people');
  await assertParity('lead', `/team-work/people?project_id=${ids.p1}`, { projectId: ids.p1 });
  await assertParity('admin', `/team-work/people?scope=everyone&project_id=${ids.p1}`, { projectId: ids.p1 });
});

test('counts: a member sees only the cards they can open, and says so', async (t) => {
  if (skip(t)) return;
  const page = await get('boss', '/team-work/people');
  assert.equal(page.partial, true);
  const r = person(page.people, 'rep1');
  // the Sales card is not one Sample Boss can open; the followed Sales card neither
  assert.equal(r.counts.open, 8);
  assert.equal(r.counts.groups.overdue, 1);
  assert.equal(r.counts.supporting, 1);
  // the load is all their cards, as /reports/workload shows it to everyone
  const workload = (await get('boss', '/reports/workload')).workload.find((w) => w.id === ids.rep1);
  assert.equal(r.load.open_tasks, workload.open_tasks);
  assert.equal(r.load.status, workload.status);
  assert.equal(r.load.status, 'overloaded');
});

// ---------------------------------------------------------------- HR data

test('reporting lines: hidden (null) from a manager without HR keys, visible to an admin; your own always', async (t) => {
  if (skip(t)) return;
  const admin = await get('admin', '/team-work/people?scope=everyone');
  assert.equal(person(admin.people, 'rep1').reports_to.id, ids.boss);
  assert.equal(person(admin.people, 'boss').manages.reports, 2);
  const mgr = await get('mgra', '/team-work/people?scope=everyone');
  assert.equal(person(mgr.people, 'rep1').reports_to, null);
  assert.equal(person(mgr.people, 'rep1').reports_to_visible, false);
  assert.equal(person(mgr.people, 'boss').manages.reports, null);
  // Alpha's own line: who Alpha reports to, and who reports to Alpha
  assert.equal(person(mgr.people, 'mgra').reports_to.id, ids.admin);
  assert.equal(person(mgr.people, 'arep').reports_to.id, ids.mgra);
  assert.equal(person(mgr.people, 'mgra').manages.reports, 1);
  // the person page too
  const bossPage = await get('mgra', `/team-work/people/${ids.boss}`);
  assert.equal(bossPage.reports_to, null);
  assert.equal(bossPage.direct_reports, null);
  assert.equal(bossPage.managing.reports, null);
  const adminView = await get('admin', `/team-work/people/${ids.boss}`);
  assert.equal(adminView.reports_to.id, ids.admin);
  assert.deepEqual(adminView.direct_reports.map((x) => x.full_name), [NAMES.rep1, NAMES.rep2]);
  assert.ok(adminView.direct_reports.every((x) => x.can_open === true));
  // a switched-off manager shows as switched off, never as nobody
  await query('UPDATE employee_work_profiles SET reporting_manager_id = $2 WHERE user_id = $1', [ids.rep3, ids.gone]);
  try {
    const rep3 = await get('admin', `/team-work/people/${ids.rep3}`);
    assert.equal(rep3.reports_to.id, ids.gone);
    assert.equal(rep3.reports_to.is_active, false);
    assert.equal(rep3.reports_to.can_open, false);
  } finally {
    await query('UPDATE employee_work_profiles SET reporting_manager_id = $2 WHERE user_id = $1', [ids.rep3, ids.viewer]);
  }
});

test('grants: other people\'s "Who sees whom" grants only for attendance.policy', async (t) => {
  if (skip(t)) return;
  const policy = await get('hr', '/team-work/managers?kind=departments');
  const beta = policy.managers.find((m) => m.id === ids.mgrb);
  assert.deepEqual(beta.departments.map((d) => d.name).sort(), ['Sample Operations', 'Sample Programmes']);
  const plain = await get('mgra', '/team-work/managers?kind=departments');
  const betaPlain = plain.managers.find((m) => m.id === ids.mgrb);
  assert.deepEqual(betaPlain.departments.map((d) => d.name), ['Sample Operations']);
  const page = await get('mgra', `/team-work/people/${ids.mgrb}`);
  assert.deepEqual(page.managing.departments.map((d) => d.name), ['Sample Operations']);
  const pageHr = await get('admin', `/team-work/people/${ids.mgrb}`);
  assert.deepEqual(pageHr.managing.departments.map((d) => d.name).sort(), ['Sample Operations', 'Sample Programmes']);
});

// ---------------------------------------------------------------- waiting for an answer

test('pendingDecisionsByApprover: named approvers only, never the blanket task.edit.any', async (t) => {
  if (skip(t)) return;
  const admin = (await query('SELECT * FROM users WHERE id = $1', [ids.admin])).rows[0];
  const both = [ids.mgra, ids.mgrb];
  // Alpha and Beta both hold task.edit.any; the card's owner reports to Alpha
  const withLines = await pendingDecisionsByApprover(admin, { approverIds: both, includeReportingManager: true });
  assert.deepEqual(withLines.get(ids.mgra), { changes: 1, blocks: 1, oldest_days: 3 });
  assert.equal(withLines.has(ids.mgrb), false);
  const noLines = await pendingDecisionsByApprover(admin, { approverIds: both, includeReportingManager: false });
  assert.equal(noLines.has(ids.mgra), false);
  const onlyBeta = await pendingDecisionsByApprover(admin, { approverIds: both, includeReportingManager: [ids.mgrb] });
  assert.equal(onlyBeta.has(ids.mgra), false);
  // the reporter is a named approver; the owner never is, even as the reporter
  const named = await pendingDecisionsByApprover(admin, { approverIds: [ids.krowner, ids.arep], includeReportingManager: true });
  assert.deepEqual(named.get(ids.krowner), { changes: 1, blocks: 0, oldest_days: 3 });
  assert.equal(named.has(ids.arep), false);
  // only cards the viewer can open: Sample Boss cannot open Sales cards
  const boss = (await query('SELECT * FROM users WHERE id = $1', [ids.boss])).rows[0];
  const hidden = await pendingDecisionsByApprover(boss, { approverIds: both, includeReportingManager: true });
  assert.equal(hidden.size, 0);
  // through the Managers tab: with the reporting-lines gate Alpha has them; without it, nobody
  const hr = await get('admin', '/team-work/managers?kind=departments');
  assert.deepEqual(hr.managers.find((m) => m.id === ids.mgra).decisions, { changes: 1, blocks: 1, oldest_days: 3 });
  assert.deepEqual(hr.managers.find((m) => m.id === ids.mgrb).decisions, { changes: 0, blocks: 0, oldest_days: null });
  assert.ok(hr.managers.find((m) => m.id === ids.mgra).attention.some((a) => a.text === '2 requests waiting for their answer, oldest 3 days'));
  const plain = await get('mgrb', '/team-work/managers?kind=departments');
  assert.deepEqual(plain.managers.find((m) => m.id === ids.mgra).decisions, { changes: 0, blocks: 0, oldest_days: null });
});

// ---------------------------------------------------------------- board

test('board: owned open cards, most urgent first; masked projects; can_edit per card', async (t) => {
  if (skip(t)) return;
  const board = await get('boss', '/team-work/board');
  const col = person(board.people, 'rep1');
  assert.equal(col.counts.open, 8);
  assert.equal(col.more, 0);
  assert.ok(col.tasks.every((x) => x.assignee_id === ids.rep1), 'owned cards only');
  assert.equal(col.tasks[0].health.code, 'OVERDUE', 'overdue first');
  const hidden = col.tasks.find((x) => x.id === ids.t_hidden_project);
  assert.equal(hidden.project_hidden, true);
  assert.equal(hidden.project_name, null);
  assert.equal(hidden.project_id, null);
  assert.ok(!col.tasks.some((x) => x.id === ids.t_sales), 'a card the viewer cannot open is not shown');
  // Sample Boss reported the overdue card, so may move it; not the others
  assert.equal(col.tasks.find((x) => x.id === ids.t_overdue).can_edit, true);
  assert.equal(col.tasks.find((x) => x.id === ids.t_today).can_edit, false);
  assert.equal(board.unowned, null, '"Report to me" has no No owner column');
  assert.equal(board.partial, true);
  const admin = await get('admin', '/team-work/board?scope=everyone&limit=30');
  assert.ok(person(admin.people, 'rep1').tasks.every((x) => x.can_edit === true));
  assert.equal(person(admin.people, 'rep1').tasks.find((x) => x.id === ids.t_hidden_project).project_name, 'Sample Hidden Plan');
});

test('board: people in pages, per_person, user_ids, and the No owner column', async (t) => {
  if (skip(t)) return;
  const first = await get('admin', '/team-work/board?scope=everyone&limit=2&per_person=2');
  examples.board = { ...first, people: first.people.slice(0, 1).map((p) => ({ ...p, tasks: p.tasks.slice(0, 1) })), unowned: { ...first.unowned, tasks: first.unowned.tasks.slice(0, 1) } };
  assert.equal(first.people.length, 2);
  assert.equal(first.limit, 2);
  assert.equal(first.total, PEOPLE.length - 1);
  const second = await get('admin', '/team-work/board?scope=everyone&limit=2&offset=2&per_person=2');
  assert.equal(second.offset, 2);
  assert.ok(second.people.every((p) => !first.people.some((q) => q.id === p.id)));
  // the same order as People (most overdue first)
  const people = await get('admin', '/team-work/people?scope=everyone');
  assert.deepEqual([...first.people, ...second.people].map((p) => p.id), people.people.slice(0, 4).map((p) => p.id));
  const r1 = person(first.people, 'rep1') || person(second.people, 'rep1');
  assert.equal(r1.tasks.length, 2);
  assert.equal(r1.more, r1.counts.open - 2);
  // the No owner column: no owner, or a switched-off owner
  const unownedIds = first.unowned.tasks.map((x) => x.id);
  assert.ok(unownedIds.includes(ids.t_gone) || first.unowned.more > 0);
  assert.equal(first.unowned.total, 3);
  // refresh two columns only
  const two = await get('admin', `/team-work/board?scope=everyone&user_ids=${ids.rep1},${ids.lead}`);
  assert.deepEqual(two.people.map((p) => p.id).sort(), [ids.rep1, ids.lead].sort());
  // not one of the boss's people, and switched off: no column, listed as gone
  const notMine = await get('boss', `/team-work/board?user_ids=${ids.lead}`);
  assert.deepEqual(notMine.people, []);
  assert.deepEqual(notMine.gone, [ids.lead]);
  const off = await get('admin', `/team-work/board?scope=everyone&user_ids=${ids.gone}`);
  assert.deepEqual(off.people, []);
  assert.deepEqual(off.gone, [ids.gone]);
  // max 30 people, max 50 cards each
  const big = await get('admin', '/team-work/board?scope=everyone&limit=500&per_person=500');
  assert.equal(big.limit, 30);
  assert.equal(big.per_person, 50);
  // No owner, narrowed: by a project; by a department filter; none for "Report to me"
  const proj = await get('lead', `/team-work/board?project_id=${ids.p1}`);
  assert.deepEqual(proj.unowned.tasks.map((x) => x.id), [ids.t_p1_none]);
  const dept = await get('boss', `/team-work/board?department_id=${ids.PRG}`);
  assert.deepEqual(dept.unowned.tasks.map((x) => x.id).sort(), [ids.t_gone, ids.t_p1_none].sort());
  const scoped = await get('mgra', '/team-work/board?scope=departments');
  assert.deepEqual(scoped.unowned.tasks.map((x) => x.id), [ids.t_nobody]);
});

// ---------------------------------------------------------------- people

test('people: switched-off people are left out and their page is 404; their open cards are counted', async (t) => {
  if (skip(t)) return;
  const all = await get('admin', '/team-work/people?scope=everyone');
  assert.ok(!person(all.people, 'gone'));
  assert.equal(all.inactive_open, 1);
  const res = await call('GET', `/team-work/people/${ids.gone}`, { token: tokens.admin });
  assert.equal(res.status, 404);
  examples.person_refused = res.body;
  const mine = await get('boss', '/team-work/people');
  assert.equal(mine.inactive_open, null);
});

test('people: works with comes only from cards the viewer can open', async (t) => {
  if (skip(t)) return;
  const admin = person((await get('admin', '/team-work/people?scope=everyone')).people, 'rep1');
  assert.ok(admin.works_with.some((w) => w.id === ids.rep2), 'they share a Sales card');
  const boss = person((await get('boss', '/team-work/people')).people, 'rep1');
  assert.ok(!boss.works_with.some((w) => w.id === ids.rep2), 'Sample Boss cannot open that card');
  assert.ok(boss.works_with.some((w) => w.id === ids.lead), 'the tagged card is one Sample Boss can open');
});

test('figures: report.view or yourself only; Performance\'s predicates, archived included', async (t) => {
  if (skip(t)) return;
  const admin = person((await get('admin', '/team-work/people?scope=everyone')).people, 'rep1');
  assert.deepEqual(admin.figures, { done_30d: 2, on_time_30d: 1, late_30d: 1, on_time_rate: 50, prev_done_30d: 1, prev_on_time_rate: 100 });
  const boss = await get('boss', '/team-work/people');
  assert.equal(boss.figures, false);
  assert.equal(person(boss.people, 'rep1').figures, null);
  const self = await get('boss', `/team-work/people/${ids.boss}`);
  assert.ok(self.figures);
  assert.ok(self.review);
  assert.equal(self.can.see_review, true);
  const other = await get('boss', `/team-work/people/${ids.rep1}`);
  assert.equal(other.figures, null);
  assert.equal(other.review, null);
  // in Everyone the admin also gets their own
  const mgr = await get('mgra', '/team-work/people?scope=everyone');
  assert.ok(person(mgr.people, 'mgra').figures);
});

test('person page: cards, projects, goals, works with; outside your options is 404', async (t) => {
  if (skip(t)) return;
  const page = await get('admin', `/team-work/people/${ids.rep1}`);
  examples.person = {
    ...page,
    tasks: page.tasks.slice(0, 1),
    works_with: page.works_with.slice(0, 1),
  };
  assert.equal(page.person.id, ids.rep1);
  assert.equal(page.person.counts.open, 9);
  const relations = new Set(page.tasks.map((x) => x.relation));
  assert.deepEqual([...relations].sort(), ['OWNER', 'SUPPORTING']);
  assert.ok(page.tasks.some((x) => x.id === ids.t_done), 'done in the last 14 days');
  assert.ok(!page.tasks.some((x) => x.id === ids.t_archived), 'never archived cards');
  assert.ok(page.tasks.every((x) => typeof x.can_edit === 'boolean'));
  assert.match(page.review.month, /^\d{4}-\d{2}$/);
  assert.ok(['strong', 'good', 'watch', 'needs_action'].includes(page.review.standing));
  assert.equal(page.reports_to.id, ids.boss);
  assert.equal(page.reports_to.can_open, true);
  assert.equal(page.can.set_manager, true);
  // Sample Boss sees fewer of the cards, and the hidden project's name never
  const boss = await get('boss', `/team-work/people/${ids.rep1}`);
  assert.ok(!boss.tasks.some((x) => x.id === ids.t_sales || x.id === ids.t_support));
  assert.equal(boss.tasks.find((x) => x.id === ids.t_hidden_project).project_hidden, true);
  assert.deepEqual(boss.projects, [], 'Sample Report One is in no project');
  // the lead's page: their project with health and their own open cards in it
  const lead = await get('admin', `/team-work/people/${ids.lead}`);
  const p1 = lead.projects.find((x) => x.id === ids.p1);
  assert.equal(p1.is_lead, true);
  assert.equal(p1.person_open, 1);
  assert.equal(lead.managing.projects[0].id, ids.p1);
  assert.ok(lead.works_with.some((w) => w.id === ids.pm1 && w.via.projects === 1));
  // goals: the objective owner and the key result owner
  const goalPage = await get('admin', `/team-work/people/${ids.goal}`);
  assert.equal(goalPage.goals.objectives[0].id, ids.obj);
  const kr = await get('admin', `/team-work/people/${ids.krowner}`);
  assert.equal(kr.goals.key_results[0].id, ids.kr);
  assert.equal(kr.goals.key_results[0].owns, true);
  const rep2 = await get('admin', `/team-work/people/${ids.rep2}`);
  assert.deepEqual(rep2.goals.key_results.map((x) => [x.id, x.owns, x.cards]), [[ids.kr, false, 1]]);
  // outside the viewer's options (and not on a Managers tab): 404 with the plain message
  const res = await call('GET', `/team-work/people/${ids.lead}`, { token: tokens.boss });
  assert.equal(res.status, 404);
  assert.equal(res.body.error, "You can't open this person's page. See the cards you can open on the Board.");
  // a person on the viewer's Managers tab opens, though the viewer has no options of their own
  assert.equal((await get('hr', '/team-work/access')).can_use, false);
  const hrPage = await get('hr', `/team-work/people/${ids.boss}`);
  assert.equal(hrPage.person.id, ids.boss);
  assert.ok(hrPage.tasks.every((x) => x.department_id === ids.OPS || x.assignee_id === ids.hr), 'still only cards Sample People Keeper can open');
  // not someone off their Managers tab (Sample Lead's project is not one they can see)
  assert.equal((await call('GET', `/team-work/people/${ids.lead}`, { token: tokens.hr })).status, 403);
});

// ---------------------------------------------------------------- modules

test('modules: Projects off removes projects everywhere; Goals off removes goals', async (t) => {
  if (skip(t)) return;
  await updateSetting('projects', { enabled: false }, ids.admin);
  try {
    const lead = await get('lead', '/team-work/access');
    assert.equal(lead.can_use, false, 'leading a project no longer counts');
    assert.equal(lead.modules.projects, false);
    assert.equal((await call('GET', '/team-work/people', { token: tokens.lead })).status, 403);
    const admin = await get('admin', '/team-work/people?scope=everyone');
    assert.ok(admin.people.every((p) => p.projects.length === 0 && p.projects_total === 0 && p.manages.projects === 0));
    assert.equal((await call('GET', `/team-work/people?scope=everyone&project_id=${ids.p1}`, { token: tokens.admin })).status, 404);
    const m = await get('admin', '/team-work/managers');
    assert.ok(!m.kinds.includes('projects'));
    assert.ok(m.managers.every((x) => x.projects.length === 0));
    assert.equal((await call('GET', '/team-work/managers?kind=projects', { token: tokens.admin })).status, 403);
    const page = await get('admin', `/team-work/people/${ids.lead}`);
    assert.deepEqual(page.projects, []);
    assert.ok(page.works_with.every((w) => w.via.projects === 0));
  } finally {
    await updateSetting('projects', { enabled: true }, ids.admin);
  }
  await updateSetting('okr', { enabled: false }, ids.admin);
  try {
    const goal = await get('goal', '/team-work/access');
    assert.equal(goal.can_use, false);
    assert.equal(goal.modules.okr, false);
    const admin = await get('admin', '/team-work/people?scope=everyone');
    assert.ok(admin.people.every((p) => p.goals.length === 0 && p.goals_total === 0 && p.manages.goals === 0));
    assert.equal((await call('GET', `/team-work/people?scope=everyone&objective_id=${ids.obj}`, { token: tokens.admin })).status, 404);
    const m = await get('admin', '/team-work/managers');
    assert.ok(!m.kinds.includes('goals'));
    const page = await get('admin', `/team-work/people/${ids.goal}`);
    assert.deepEqual(page.goals, { objectives: [], key_results: [] });
  } finally {
    await updateSetting('okr', { enabled: true }, ids.admin);
  }
  // and with Goals on, the objective owner has "On my goals"
  const goal = await get('goal', '/team-work/access');
  assert.deepEqual(goal.scopes, ['mine', 'goals']);
  const people = await get('goal', '/team-work/people?scope=goals');
  // the linked card is in Sales, which Sample Goal Owner cannot open: its owner is not among their people
  assert.deepEqual(names(people.people), [NAMES.krowner]);
  const admin = await get('admin', `/team-work/people?scope=everyone&objective_id=${ids.obj}`);
  assert.ok(person(admin.people, 'rep2'), 'someone who can open the card sees its owner on the goal');
});

// ---------------------------------------------------------------- managers

test('managers: report.view only; people only behind the reporting-lines gate; attention sentences', async (t) => {
  if (skip(t)) return;
  for (const who of ['boss', 'lead', 'viewer']) {
    assert.equal((await call('GET', '/team-work/managers', { token: tokens[who] })).status, 403, who);
  }
  // a default manager: no "people" choice, departments by default
  const plain = await get('mgra', '/team-work/managers');
  assert.equal(plain.kind, 'departments');
  assert.equal(plain.hr, false);
  assert.deepEqual(plain.kinds, ['departments', 'projects', 'goals']);
  assert.equal((await call('GET', '/team-work/managers?kind=people', { token: tokens.mgra })).status, 403);
  assert.ok(plain.managers.filter((m) => m.id !== ids.mgra).every((m) => m.people === null));
  // with the HR keys: people by default
  const hr = await get('hr', '/team-work/managers');
  examples.managers = { ...hr, managers: hr.managers.filter((m) => m.id === ids.boss) };
  assert.equal(hr.kind, 'people');
  assert.deepEqual(hr.kinds, ['people', 'departments', 'projects', 'goals']);
  assert.deepEqual(hr.managers.map((m) => m.full_name).sort(), [NAMES.admin, NAMES.mgra, NAMES.boss, NAMES.viewer].sort());
  const boss = hr.managers.find((m) => m.id === ids.boss);
  assert.equal(boss.people.count, 2);
  assert.equal(boss.people.overloaded, 1);
  assert.ok(boss.attention.some((a) => a.tone === 'critical' && a.text === '1 of their 2 people is overloaded'));
  assert.equal(boss.attention[0].tone, 'critical', 'worst first');
  // projects: the lead's update is overdue under the existing 14-day rule
  const projects = await get('admin', '/team-work/managers?kind=projects');
  const lead = projects.managers.find((m) => m.id === ids.lead);
  assert.equal(lead.projects[0].update_due, true);
  assert.equal(lead.projects[0].update_days, 20);
  assert.ok(lead.attention.some((a) => a.text === 'No update from the lead on Sample Website Refresh for 20 days'));
  assert.equal(lead.projects[0].unassigned, 1);
  // goals: a key result not checked in within the Goals setting (7 days)
  const goals = await get('admin', '/team-work/managers?kind=goals');
  const owner = goals.managers.find((m) => m.id === ids.goal);
  assert.equal(owner.goals[0].stale_key_results, 1);
  assert.ok(owner.attention.some((a) => a.text === '1 key result on Sample Better Onboarding not checked in for 7 days or more'));
});

test('managers: a choice you may not pick says so plainly; stale_days comes even with nobody listed', async (t) => {
  if (skip(t)) return;
  const res = await call('GET', '/team-work/managers?kind=people', { token: tokens.mgra });
  assert.equal(res.status, 403);
  assert.equal(res.body.error, "You can't list managers this way. Pick another option.");
  assert.deepEqual(res.body.details.kinds, ['departments', 'projects', 'goals']);
  // Sample People Keeper can see no open project, so nobody leads one they can see
  const none = await get('hr', '/team-work/managers?kind=projects');
  assert.deepEqual(none.managers, []);
  assert.equal(none.stale_days, 7);
  assert.equal(none.kind, 'projects');
});

// ---------------------------------------------------------------- board: paging after a hand-over, refreshes, No owner

const handOver = async (taskId, to) => ok(await call('PATCH', `/tasks/${taskId}`, { token: tokens.admin, body: { assignee_id: to ? ids[to] : null } }));
const idsOf = (list) => list.map((p) => p.id);

test('board: "Show more people" with exclude_ids neither skips nor repeats anyone after a hand-over', async (t) => {
  if (skip(t)) return;
  const base = '/team-work/board?scope=everyone&sort=overdue&limit=3&per_person=1';
  const first = await get('admin', base);
  assert.equal(first.people[0].id, ids.rep1, 'Report One has the most overdue cards');
  assert.ok(!person(first.people, 'alone'));
  assert.equal(first.offset, 0);
  assert.equal(first.remaining, first.total - 3);
  assert.equal(first.has_more, true);
  assert.equal(first.gone, null);
  // the plain offset page still works as before
  const plain = await get('admin', `${base}&offset=3`);
  assert.equal(plain.offset, 3);
  assert.equal(plain.remaining, plain.total - 6);
  try {
    // hand Report One's two overdue cards to Sample Alone: Alone jumps to the top, Report One drops back
    await handOver(ids.t_overdue, 'alone');
    await handOver(ids.t_sales, 'alone');
    const fresh = await get('admin', '/team-work/people?scope=everyone&sort=overdue');
    assert.equal(fresh.people[0].id, ids.alone, 'the hand-over reordered the list');
    const shown = idsOf(first.people);
    const more = await get('admin', `${base}&exclude_ids=${shown.join(',')}`);
    assert.equal(more.offset, null, 'offset is not used with exclude_ids');
    assert.equal(more.people.length, 3);
    assert.ok(more.people.every((p) => !shown.includes(p.id)), 'nobody on screen comes again');
    assert.equal(more.people[0].id, ids.alone, 'the person who moved up past the page is not skipped');
    assert.equal(more.remaining, more.total - 6);
    // and so on to the end: everyone exactly once
    let page = more;
    shown.push(...idsOf(more.people));
    for (let i = 0; page.has_more && i < 20; i += 1) {
      page = await get('admin', `${base}&exclude_ids=${shown.join(',')}`);
      shown.push(...idsOf(page.people));
    }
    assert.equal(page.has_more, false);
    assert.equal(page.remaining, 0);
    assert.equal(new Set(shown).size, shown.length, 'nobody twice');
    assert.deepEqual([...shown].sort((a, b) => a - b), idsOf(fresh.people).sort((a, b) => a - b));
    // ids that are not in the list (or not anyone) are simply left out of the count
    const odd = await get('admin', `${base}&exclude_ids=${ids.gone},999999`);
    assert.equal(odd.remaining, odd.total - 3);
  } finally {
    await query('UPDATE tasks SET assignee_id = $2 WHERE id = ANY($1::int[])', [[ids.t_overdue, ids.t_sales], ids.rep1]);
  }
  // checked like user_ids, and at most 600 of them
  assert.equal((await call('GET', '/team-work/board?scope=everyone&exclude_ids=1,x', { token: tokens.admin })).status, 400);
  const many = Array.from({ length: 601 }, (_, i) => i + 1);
  assert.equal((await call('GET', `/team-work/board?scope=everyone&exclude_ids=${many.join(',')}`, { token: tokens.admin })).status, 400);
  assert.equal((await call('GET', `/team-work/board?scope=everyone&exclude_ids=${many.slice(0, 600).join(',')}`, { token: tokens.admin })).status, 200);
});

test('board: a column refresh answers for the people still listed and names the gone ones, outside the scope too', async (t) => {
  if (skip(t)) return;
  const filtered = `/team-work/board?scope=everyone&project_id=${ids.p1}`;
  // Report One is one of the admin's people (Everyone) but not in the project
  const r = await get('admin', `${filtered}&user_ids=${ids.rep1},${ids.pm1}`);
  assert.deepEqual(idsOf(r.people), [ids.pm1]);
  assert.deepEqual(r.gone, [ids.rep1]);
  assert.equal(r.remaining, null);
  try {
    // Report Two is in the project's list only through its ownerless card
    await handOver(ids.t_p1_none, 'rep2');
    const both = await get('admin', `${filtered}&user_ids=${ids.rep2},${ids.pm1}`);
    assert.deepEqual(idsOf(both.people).sort(), [ids.rep2, ids.pm1].sort());
    assert.deepEqual(both.gone, []);
    // handed on to Sample Project Member: Report Two drops out, and the refresh still answers
    await handOver(ids.t_p1_none, 'pm1');
    const after = await get('admin', `${filtered}&user_ids=${ids.rep2},${ids.pm1}`);
    assert.deepEqual(idsOf(after.people), [ids.pm1]);
    assert.deepEqual(after.gone, [ids.rep2]);
    assert.ok(person(after.people, 'pm1').tasks.some((x) => x.id === ids.t_p1_none), 'the new owner\'s column has the card');
  } finally {
    await query('UPDATE tasks SET assignee_id = NULL WHERE id = $1', [ids.t_p1_none]);
  }
  // never one of the viewer's people: no column, listed as gone, the rest still answer
  const res = await get('boss', `/team-work/board?user_ids=${ids.rep1},${ids.lead}`);
  assert.deepEqual(idsOf(res.people), [ids.rep1]);
  assert.deepEqual(res.gone, [ids.lead]);
  // an unknown id answers exactly like a hidden one
  const unknown = await get('boss', `/team-work/board?user_ids=${ids.rep1},987654`);
  assert.deepEqual(unknown.gone, [987654]);
});

test('board: the No owner column says how it is narrowed, for an honest link to the Board', async (t) => {
  if (skip(t)) return;
  const pick = ({ department_id: d, project_id: p, narrowed }) => ({ department_id: d, project_id: p, narrowed });
  const all = await get('admin', '/team-work/board?scope=everyone');
  assert.deepEqual(pick(all.unowned), { department_id: null, project_id: null, narrowed: false });
  // Manager Alpha manages Operations only: one department, which the Board can filter by
  const alpha = await get('mgra', '/team-work/board?scope=departments');
  assert.deepEqual(pick(alpha.unowned), { department_id: ids.OPS, project_id: null, narrowed: false });
  // Manager Beta manages Operations and (by a grant) Programmes: no single Board filter repeats that
  const beta = await get('mgrb', '/team-work/board?scope=departments');
  assert.deepEqual(pick(beta.unowned), { department_id: null, project_id: null, narrowed: true });
  const betaPrg = await get('mgrb', `/team-work/board?scope=departments&department_id=${ids.PRG}`);
  assert.deepEqual(pick(betaPrg.unowned), { department_id: ids.PRG, project_id: null, narrowed: false });
  assert.deepEqual(betaPrg.unowned.tasks.map((x) => x.id).sort(), [ids.t_gone, ids.t_p1_none].sort());
  // Sample Lead leads one project
  const lead = await get('lead', '/team-work/board?scope=projects');
  assert.deepEqual(pick(lead.unowned), { department_id: null, project_id: ids.p1, narrowed: false });
  const leadFiltered = await get('lead', `/team-work/board?project_id=${ids.p1}`);
  assert.deepEqual(pick(leadFiltered.unowned), { department_id: null, project_id: ids.p1, narrowed: false });
});

test('people: key-result chips carry their objective, so they can link to it', async (t) => {
  if (skip(t)) return;
  const all = await get('admin', '/team-work/people?scope=everyone');
  assert.deepEqual(person(all.people, 'krowner').goals,
    [{ id: ids.kr, title: 'Sample faster first week', kind: 'key_result', objective_id: ids.obj }]);
  assert.deepEqual(person(all.people, 'goal').goals,
    [{ id: ids.obj, title: 'Sample Better Onboarding', kind: 'objective', objective_id: ids.obj }]);
});

test('mine: each card says whether its owner may move it, so a viewer is not offered Done', async (t) => {
  if (skip(t)) return;
  const card = await addTask({ title: 'Sample viewer-owned card', assignee: 'viewer' });
  const led = await addTask({ title: 'Sample lead-owned card', assignee: 'lead' });
  try {
    const viewers = await get('viewer', '/tasks/mine');
    const row = viewers.tasks.find((x) => x.id === card.id);
    assert.ok(row, 'the viewer sees the card they own');
    assert.equal(row.can_edit, false, 'the viewer role cannot move cards');
    // and the move it would offer is refused
    assert.equal((await call('POST', `/tasks/${card.id}/move`, { token: tokens.viewer, body: { status_id: ids.st_in_progress } })).status, 403);
    const leads = await get('lead', '/tasks/mine');
    assert.equal(leads.tasks.find((x) => x.id === led.id).can_edit, true, 'a member may move their own card');
  } finally {
    await query('UPDATE tasks SET is_archived = TRUE WHERE id = ANY($1)', [[card.id, led.id]]);
  }
});
