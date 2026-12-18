/**
 * The company library, phase 1a server core (docs/LIBRARY_PLAN.md): the
 * switch, the one access rule, spaces, folders, people, Needs a look, the
 * history and the hooks from the Team page. Documents are inserted with raw
 * SQL here; their own routes are tested beside them.
 *
 * One access matrix, built once:
 *   sup, sup2   super admins (see every space as Manages)
 *   admin       an admin on no list (library.manage, sees only open spaces)
 *   mgr         a manager who manages the two limited spaces
 *   sales       a member in Sales (sees the Sales space through the department)
 *   other       a member elsewhere (manages the open space by name, nothing else)
 *   viewer      the viewer role (open spaces only)
 *   off         a switched-off member in Sales
 *   adder       a member who can add in the Restricted space, and is on its more private folder's list
 *   owner       a document's owner, later removed from the Restricted space
 *   revoked     a member in Sales with library.view taken away
 *   mover       a manager in Operations who moves themselves into Sales
 * Spaces: open (Everyone), dept (Limited, takes departments, expects
 * "Within the company"), res (Limited, expects Restricted) with a more
 * private folder (raw SQL is_private and folder access).
 *
 * Made-up people and organisations only.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, closePool, withTransaction } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { signToken } from '../src/middleware/auth.js';
import { updateSetting } from '../src/services/settings.js';
import { effectiveAudience, isLimitedPlace, libraryScope } from '../src/services/library/access.js';
import { assertNoAddress, logActivity } from '../src/services/library/activity.js';
import { runLibrarySweep } from '../src/jobs/librarySweep.js';
import { libraryOnAccountReset, libraryOnPersonChanged, libraryOnUserDeactivated } from '../src/services/library/hooks.js';
import { STARTER_KEYS } from '../../shared/libraryStarter.js';

let server;
let baseUrl;
let available = true;
const ids = {};
const tokens = {};
const examples = {};
const EXAMPLE_FILE = process.env.LIBRARY_EXAMPLES || null;
const NOT_FOUND = { error: 'Not found' };
const NEVER = 2000000000;

const call = async (method, p, { who, body } = {}) => {
  const res = await fetch(`${baseUrl}/api/taskflow${p}`, {
    method,
    headers: { 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${tokens[who]}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const ok = (res, status = 200) => { assert.equal(res.status, status, JSON.stringify(res.body)); return res.body; };
const skip = (t) => { if (!available) { t.skip('no database'); return true; } return false; };
const get = async (who, p, status = 200) => ok(await call('GET', p, { who }), status);
const send = async (who, method, p, body, status = 200) => ok(await call(method, p, { who, body }), status);
const keep = (name, body) => {
  const trim = (v) => (Array.isArray(v) ? v.slice(0, 1).map(trim) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x)])) : v);
  examples[name] = trim(body);
  return body;
};
const resign = async (key) => {
  const { rows: [u] } = await query('SELECT * FROM users WHERE id = $1', [ids[key]]);
  tokens[key] = signToken(u);
};
const flagsOf = async (who, spaceId) => (await get(who, `/library/spaces/${spaceId}/needs-look`)).flags;
const countFlags = async () => (await query('SELECT COUNT(*)::int AS n FROM library_flags')).rows[0].n;

const PEOPLE = [
  // key, name, role, department
  ['sup', 'Ana Sample', 'super_admin', 'OPS'],
  ['sup2', 'Sam Sample', 'super_admin', 'OPS'],
  ['admin', 'Sam Example', 'admin', 'OPS'],
  ['mgr', 'Priya Sample', 'manager', 'OPS'],
  ['sales', 'Ravi Sample', 'member', 'SAL'],
  ['other', 'Meera Sample', 'member', 'OPS'],
  ['viewer', 'Priya Example', 'viewer', 'OPS'],
  ['off', 'Meera Example', 'member', 'SAL'],
  ['adder', 'Ravi Example', 'member', 'OPS'],
  ['owner', 'Ana Example', 'member', 'OPS'],
  ['revoked', 'Sam Demo', 'member', 'SAL', ['library.view']],
  ['mover', 'Ravi Demo', 'manager', 'OPS'],
  ['sales2', 'Priya Demo', 'member', 'SAL'],
  ['gone', 'Meera Demo', 'member', 'OPS'],
];

async function addItem({ space, folder = null, title, owner = null, creator = 'mgr', url, sharing = 'UNKNOWN', kind = 'OTHER' }) {
  const { rows: [item] } = await query(
    `INSERT INTO library_items (space_id, folder_id, title, kind, owner_user_id, created_by, source_sharing)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [space, folder, title, kind, owner && ids[owner], ids[creator], sharing],
  );
  await query(
    `INSERT INTO library_versions (item_id, version_no, label, url, link_type, match_key, added_by)
     VALUES ($1, 1, 'v1', $2, 'GOOGLE_SLIDES', $3, $4)`,
    [item.id, url, `google:${item.id}`, ids[creator]],
  );
  return item.id;
}

before(async () => {
  assert.match(config.db.schema, /test/);
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES
    ('OPS', 'Sample Operations', '#0a7', 1), ('SAL', 'Sample Sales', '#a50', 2), ('MKT', 'Sample Marketing', '#2a78d6', 3)`);
  for (const r of (await query('SELECT id, key FROM departments')).rows) ids[r.key] = r.id;
  const password = await hashPassword('Password123!');
  let phone = 9800000101;
  for (const [key, full, role, dept, revoked = []] of PEOPLE) {
    const { rows: [u] } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password, revoked_permissions, phone)
       VALUES ($1, $2, $3, $4, $5, FALSE, $6, $7) RETURNING *`,
      [full, `${key}.lib@example.com`, password, role, ids[dept], revoked, String(phone)],
    );
    phone += 1;
    ids[key] = u.id;
    await query('INSERT INTO employee_work_profiles (user_id, attendance_required) VALUES ($1, FALSE)', [u.id]);
    tokens[key] = signToken(u);
  }
  await updateSetting('library', { enabled: true }, ids.sup);
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });

  // the open space, made by a super admin; Meera Sample manages it by name
  const open = await send('sup', 'POST', '/library/spaces', {
    name: 'Sample Brand kit', description: 'Logos and decks', icon: 'image', color: 'violet', audience: 'EVERYONE',
    expected_sharing: 'ANYONE_WITH_LINK', people: [{ user_id: ids.other, role: 'MANAGE' }],
  }, 201);
  keep('POST /spaces', open);
  ids.open = open.space.id;
  // the Limited space that takes departments: Sales can view it; Priya Sample manages it
  const dept = await send('mgr', 'POST', '/library/spaces', {
    name: 'Sample Sales desk', audience: 'LIMITED', expected_sharing: 'DOMAIN', departments: [{ department_id: ids.SAL, role: 'VIEW' }],
  }, 403);
  assert.match(dept.error, /Make library spaces/);
  const deptSpace = await send('sup', 'POST', '/library/spaces', {
    name: 'Sample Sales desk', audience: 'LIMITED', expected_sharing: 'DOMAIN',
    people: [{ user_id: ids.mgr, role: 'MANAGE' }], departments: [{ department_id: ids.SAL, role: 'VIEW' }],
  }, 201);
  ids.dept = deptSpace.space.id;
  // the Restricted space: Priya manages, Ravi Example can add, Ana Example can view
  const res = await send('sup', 'POST', '/library/spaces', {
    name: 'Example Capital papers', audience: 'LIMITED', folders_from_starter: 'investors_fundraising',
    people: [{ user_id: ids.mgr, role: 'MANAGE' }, { user_id: ids.adder, role: 'ADD' }, { user_id: ids.owner, role: 'VIEW' }],
  }, 201);
  ids.res = res.space.id;
  for (const r of (await query('SELECT id, name, is_private FROM library_folders WHERE space_id = $1', [ids.res])).rows) ids[`f:${r.name}`] = r.id;
  ids.fPitch = ids['f:Pitch decks'];
  ids.fTerms = ids['f:Term sheets & agreements'];
  ids.fCap = ids['f:Cap table'];
  // the more private folder's own list: Ravi Example only (raw SQL; its routes arrive with 1b)
  await query('INSERT INTO library_folder_access (folder_id, user_id, granted_by) VALUES ($1, $2, $3)', [ids.fCap, ids.adder, ids.sup]);
  // a folder in the Sales space
  const { rows: [pf] } = await query(`INSERT INTO library_folders (space_id, name, created_by) VALUES ($1, 'Proposals sent', $2) RETURNING id`, [ids.dept, ids.mgr]);
  ids.fProposals = pf.id;

  // documents (raw SQL)
  ids.dOpen = await addItem({ space: ids.open, title: 'Sample Agro company deck', owner: 'other', creator: 'other', url: 'https://docs.google.com/presentation/u/1/d/OPENDECK1/edit?authuser=1', sharing: 'ANYONE_WITH_LINK', kind: 'COMPANY_DECK' });
  ids.dDept = await addItem({ space: ids.dept, folder: ids.fProposals, title: 'Sample Agro proposal', owner: 'mgr', url: 'https://docs.google.com/document/d/DEPTPROP1/edit' });
  ids.dRes = await addItem({ space: ids.res, folder: ids.fPitch, title: 'Example Capital pitch deck', owner: 'owner', url: 'https://docs.google.com/presentation/d/RESDECK1/edit', sharing: 'ANYONE_WITH_LINK', kind: 'PITCH_DECK' });
  ids.dCap = await addItem({ space: ids.res, folder: ids.fCap, title: 'Example Capital cap table', owner: 'mgr', url: 'https://docs.google.com/spreadsheets/d/CAPTABLE1/edit' });
  // stars and Recent
  await query('INSERT INTO library_stars (user_id, item_id) VALUES ($1, $2), ($1, $3), ($4, $5)', [ids.owner, ids.dRes, ids.dOpen, ids.viewer, ids.dOpen]);
  await query(`INSERT INTO library_opens (item_id, user_id, day, opens) VALUES ($1, $2, CURRENT_DATE, 2), ($3, $2, CURRENT_DATE - 3, 1), ($4, $2, CURRENT_DATE - 40, 1)`,
    [ids.dDept, ids.sales, ids.dOpen, ids.dOpen]);
  // switched off before the Library existed for them (raw SQL: no hook)
  await query('UPDATE users SET is_active = FALSE WHERE id = $1', [ids.off]);
});

after(async () => {
  if (EXAMPLE_FILE && Object.keys(examples).length) await fs.writeFile(EXAMPLE_FILE, JSON.stringify(examples, null, 2));
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

const spaceNames = (home) => home.spaces.map((s) => s.name).sort();

// ---------------------------------------------------------------- the switch

test('switch: off by default; while off every Library address answers 404 and the data is kept', async (t) => {
  if (skip(t)) return;
  await updateSetting('library', { enabled: false }, ids.sup);
  const ws = await get('admin', '/workspace/settings');
  assert.equal(ws.modules.library, false);
  for (const [method, p] of [['GET', '/library/access'], ['GET', '/library/home'], ['GET', `/library/spaces/${ids.open}`],
    ['POST', '/library/spaces'], ['PATCH', `/library/folders/${ids.fPitch}`], ['POST', '/library/spaces/starter'], ['GET', '/library/spaces/1/people']]) {
    const r = await call(method, p, { who: 'sup', body: method === 'GET' ? undefined : {} });
    assert.equal(r.status, 404, `${method} ${p}`);
    assert.deepEqual(r.body, { error: 'The Library is switched off' });
  }
  // switched on from Settings → Workspace (settings.manage), as projects and to-dos are
  const on = await send('admin', 'PUT', '/workspace/settings', { modules: { library: true } });
  assert.equal(on.modules.library, true);
  assert.equal(on.modules.projects, true);
  assert.equal(on.modules.todos, true);
  assert.equal((await send('viewer', 'PUT', '/workspace/settings', { modules: { library: false } }, 403)).error.includes('settings.manage'), true);
  ok(await call('GET', '/library/access', { who: 'viewer' }));
  // GET /settings is read by everyone: it holds the switch and no names
  const settings = JSON.stringify(await get('viewer', '/settings'));
  for (const n of ['Sample Brand kit', 'Sample Sales desk', 'Example Capital papers', 'Cap table', 'Proposals sent']) assert.ok(!settings.includes(n), n);
  assert.deepEqual((await get('viewer', '/settings')).settings.library, { enabled: true });
});

// ---------------------------------------------------------------- access

test('access: has_spaces and can_make_space; set-up and starter names only for super admins', async (t) => {
  if (skip(t)) return;
  const sup = keep('GET /access', await get('sup', '/library/access'));
  assert.deepEqual({ ...sup, starters_left: sup.starters_left.length }, { has_spaces: true, can_make_space: true, can_set_up: true, starters_left: 13 });
  assert.deepEqual(sup.starters_left[0], { key: 'company_papers', name: 'Company papers' });
  assert.deepEqual(await get('admin', '/library/access'), { has_spaces: true, can_make_space: true, can_set_up: false, starters_left: [] });
  assert.deepEqual(await get('viewer', '/library/access'), { has_spaces: true, can_make_space: false, can_set_up: false, starters_left: [] });
  // library.view taken away: no Library at all
  const r = await call('GET', '/library/access', { who: 'revoked' });
  assert.equal(r.status, 403);
  assert.match(r.body.error, /library\.view/);
  // switched off: not signed in at all
  assert.equal((await call('GET', '/library/access', { who: 'off' })).status, 403);
});

// ---------------------------------------------------------------- home and counts

test('home: each person sees their spaces with true counts, their own stars and Recent', async (t) => {
  if (skip(t)) return;
  const all = ['Example Capital papers', 'Sample Brand kit', 'Sample Sales desk'];
  assert.deepEqual(spaceNames(await get('sup', '/library/home')), all);
  assert.deepEqual(spaceNames(await get('mgr', '/library/home')), all);
  assert.deepEqual(spaceNames(await get('sales', '/library/home')), ['Sample Brand kit', 'Sample Sales desk']);
  assert.deepEqual(spaceNames(await get('admin', '/library/home')), ['Sample Brand kit'], 'an admin on no list sees only open spaces');
  assert.deepEqual(spaceNames(await get('viewer', '/library/home')), ['Sample Brand kit'], 'viewers see spaces open to everyone');
  assert.deepEqual(spaceNames(await get('adder', '/library/home')), ['Example Capital papers', 'Sample Brand kit']);
  assert.deepEqual(spaceNames(await get('mover', '/library/home')), ['Sample Brand kit']);

  const card = (home, id) => home.spaces.find((s) => s.id === id);
  const mgrHome = await get('mgr', '/library/home');
  // effective access, super admins apart: Sales has Ravi Sample and Priya Demo (Sam Demo lacks the key, Meera Example is off) plus Priya
  assert.equal(card(mgrHome, ids.dept).people_count, 3);
  assert.equal(card(mgrHome, ids.res).people_count, 3);
  assert.equal(card(mgrHome, ids.open).people_count, null);
  assert.equal(card(mgrHome, ids.res).item_count, 2, 'a manager sees the more private folder');
  assert.equal(card(mgrHome, ids.res).my_role, 'MANAGE');
  assert.equal(card(await get('owner', '/library/home'), ids.res).item_count, 1, 'the cap table is in a folder Ana Example is not on');
  assert.equal(card(await get('adder', '/library/home'), ids.res).item_count, 2);
  assert.equal(card(await get('adder', '/library/home'), ids.res).my_role, 'ADD');
  assert.equal(card(await get('viewer', '/library/home'), ids.open).my_role, 'VIEW');

  const owner = keep('GET /home', await get('owner', '/library/home'));
  assert.deepEqual(owner.starred.map((r) => r.title).sort(), ['Example Capital pitch deck', 'Sample Agro company deck']);
  assert.equal(owner.starred.length, 2);
  const row = owner.starred.find((r) => r.id === ids.dRes);
  assert.deepEqual(Object.keys(row).sort(), ['archived', 'can', 'created_at', 'featured', 'folder', 'id', 'kind', 'limited', 'next_date', 'next_date_label', 'notice_on', 'owner', 'path', 'sharing', 'space', 'starred', 'status', 'tags', 'title', 'version'].sort());
  // each row carries the limited-place test, so copy and share words need no guess about its space
  assert.equal(row.limited, true, 'a Limited space');
  assert.deepEqual(row.space, { id: ids.res, name: 'Example Capital papers' });
  assert.deepEqual(row.folder, { id: ids.fPitch, name: 'Pitch decks' });
  assert.deepEqual(row.path, [{ id: ids.fPitch, name: 'Pitch decks' }]);
  assert.equal(row.sharing.wider, true, 'anyone with the link in a space that expects Restricted');
  assert.deepEqual(row.can, { edit: true, move: true, archive: true }, 'the owner may edit while they can see it');
  assert.equal(row.starred, true);
  const open = owner.starred.find((r) => r.id === ids.dOpen);
  assert.equal(open.limited, false, 'a space open to everyone, outside any folder');
  assert.equal(open.version.url, 'https://docs.google.com/presentation/d/OPENDECK1/edit', 'the clean form: /u/1/ and authuser= removed');
  assert.deepEqual(open.can, { edit: false, move: false, archive: false });
  // 1b: what others added this fortnight in places Ana Example can see (library1bItems.test.js checks the rules)
  assert.ok(owner.new_in_spaces.length > 0 && owner.new_in_spaces.every((r) => r.news.by?.id !== ids.owner));
  assert.deepEqual(owner.featured, []);
  assert.deepEqual(owner.coming_up, []);
  // Recent: the person's own, last 30 days, newest first
  const sales = await get('sales', '/library/home');
  assert.deepEqual(sales.recent.map((r) => r.id), [ids.dDept, ids.dOpen]);
  assert.deepEqual((await get('viewer', '/library/home')).recent, [], 'nobody else\'s Recent');
  assert.deepEqual((await get('viewer', '/library/home')).starred.map((r) => r.id), [ids.dOpen]);
});

// ---------------------------------------------------------------- a space and its folders

test('space page: folders the person can see, with their counts; hidden and never-used ids answer the same 404', async (t) => {
  if (skip(t)) return;
  const owner = await get('owner', `/library/spaces/${ids.res}`);
  const names = owner.folders.map((f) => f.name);
  assert.ok(!names.includes('Cap table'), 'a more private folder does not exist for someone off its list');
  assert.ok(names.includes('Pitch decks'));
  assert.equal(owner.my_role, 'VIEW');
  assert.equal(owner.needs_look, null);
  assert.deepEqual(owner.can, { add: false, manage: false });
  assert.equal(owner.space.starter_key, undefined);
  const adder = await get('adder', `/library/spaces/${ids.res}`);
  assert.ok(adder.folders.map((f) => f.name).includes('Cap table'));
  assert.deepEqual(adder.can, { add: true, manage: false });
  const mgr = keep('GET /spaces/:id', await get('mgr', `/library/spaces/${ids.res}`));
  assert.equal(mgr.folders.find((f) => f.name === 'Pitch decks').item_count, 1);
  assert.equal(mgr.folders.find((f) => f.name === 'Cap table').is_private, true);
  assert.equal(mgr.folders.length, 6);
  assert.equal(mgr.needs_look, 0);
  assert.equal(mgr.space.expected_sharing, 'RESTRICTED');

  const hidden = await call('GET', `/library/spaces/${ids.res}`, { who: 'sales' });
  const never = await call('GET', `/library/spaces/${NEVER}`, { who: 'sales' });
  const junk = await call('GET', '/library/spaces/abc', { who: 'sales' });
  const huge = await call('GET', '/library/spaces/99999999999', { who: 'sales' });
  for (const r of [hidden, never, junk, huge]) { assert.equal(r.status, 404); assert.deepEqual(r.body, NOT_FOUND); }
});

test('people list: everyone in the space can read it; it ends with the super admins count', async (t) => {
  if (skip(t)) return;
  const list = keep('GET /spaces/:id/people', await get('sales', `/library/spaces/${ids.dept}/people`));
  assert.equal(list.audience, 'LIMITED');
  assert.deepEqual(list.people.map((p) => [p.full_name, p.role]), [['Ana Sample', 'MANAGE'], ['Priya Sample', 'MANAGE']], 'the maker manages it');
  assert.equal(list.departments.length, 1);
  assert.equal(list.departments[0].name, 'Sample Sales');
  assert.equal(list.departments[0].switched_off, false);
  assert.deepEqual(list.departments[0].people.map((p) => p.full_name).sort(), ['Priya Demo', 'Ravi Sample', 'Sam Demo']);
  assert.equal(list.departments[0].people.find((p) => p.full_name === 'Sam Demo').uses_library, false);
  assert.equal(list.super_admins, 2);
  assert.deepEqual(await get('other', `/library/spaces/${ids.dept}/people`, 404), NOT_FOUND);
});

// ---------------------------------------------------------------- every write: 403 for visible, 404 for hidden

test('writes: 403 in plain words when visible but not allowed, 404 with the same body as a never-used id when hidden', async (t) => {
  if (skip(t)) return;
  const writes = (space) => [
    ['PATCH', `/library/spaces/${space}`, { name: 'Sample new name' }],
    ['POST', `/library/spaces/${space}/people/preview`, { people: [] }],
    ['PUT', `/library/spaces/${space}/people`, { people: [] }],
    ['POST', `/library/spaces/${space}/archive`, {}],
    ['POST', `/library/spaces/${space}/restore`, {}],
    ['GET', `/library/spaces/${space}/activity`],
    ['GET', `/library/spaces/${space}/needs-look`],
  ];
  // visible but not a manager: 403
  for (const [method, p, body] of writes(ids.open)) {
    const r = await call(method, p, { who: 'viewer', body });
    assert.equal(r.status, 403, `${method} ${p}`);
    assert.ok(r.body.error && !/Not found/.test(r.body.error));
  }
  // hidden and never used: the same 404
  for (const space of [ids.res, NEVER]) {
    for (const [method, p, body] of writes(space)) {
      const r = await call(method, p, { who: 'sales', body });
      assert.equal(r.status, 404, `${method} ${p}`);
      assert.deepEqual(r.body, NOT_FOUND);
    }
  }
  // folders
  assert.match((await send('viewer', 'POST', '/library/folders', { space_id: ids.open, name: 'Sample folder' }, 403)).error, /not add/);
  for (const body of [{ space_id: ids.res, name: 'x' }, { space_id: NEVER, name: 'x' }, { space_id: ids.res, parent_id: ids.fCap, name: 'x' }]) {
    assert.deepEqual(await send('sales', 'POST', '/library/folders', body, 404), NOT_FOUND);
  }
  assert.deepEqual(await send('owner', 'POST', '/library/folders', { space_id: ids.res, parent_id: ids.fCap, name: 'x' }, 404), NOT_FOUND, 'the more private folder is hidden from Ana Example');
  for (const folder of [ids.fCap, NEVER]) {
    for (const [p, body] of [[`/library/folders/${folder}`, { name: 'Sample' }], [`/library/folders/${folder}/archive`, {}], [`/library/folders/${folder}/restore`, {}]]) {
      const r = await call(p.endsWith(`${folder}`) ? 'PATCH' : 'POST', p, { who: 'owner', body });
      assert.equal(r.status, 404, p);
      assert.deepEqual(r.body, NOT_FOUND);
    }
  }
  assert.match((await send('owner', 'PATCH', `/library/folders/${ids.fPitch}`, { name: 'Sample' }, 403)).error, /rename/);
  assert.match((await send('adder', 'POST', `/library/folders/${ids.fPitch}/archive`, {}, 403)).error, /managers/);
  assert.match((await send('adder', 'POST', `/library/folders/${ids.fPitch}/restore`, {}, 403)).error, /managers/);
  // the starter's "Term sheets & agreements" is more private too: Ravi Example is not on its list
  assert.deepEqual(await send('adder', 'PATCH', `/library/folders/${ids.fTerms}`, { name: 'Sample' }, 404), NOT_FOUND);
  // the maker may rename their own folder, but moving it is for the managers
  const made = keep('POST /folders', await send('adder', 'POST', '/library/folders', { space_id: ids.res, parent_id: ids.fCap, name: 'Sample round' }, 201));
  assert.equal(made.folder.name, 'Sample round');
  assert.equal(made.folder.can.rename, true);
  const renamed = await send('adder', 'PATCH', `/library/folders/${made.folder.id}`, { name: 'Sample seed round' });
  assert.equal(renamed.folder.name, 'Sample seed round');
  assert.match((await send('adder', 'PATCH', `/library/folders/${made.folder.id}`, { parent_id: null }, 403)).error, /managers/);
  ids.fRound = made.folder.id;
  // making spaces, and the starter set-up
  assert.match((await send('other', 'POST', '/library/spaces', { name: 'x', audience: 'EVERYONE' }, 403)).error, /Make library spaces/);
  assert.match((await send('admin', 'POST', '/library/spaces/starter', {}, 403)).error, /super admin/);
  // flags: hidden and never used
  assert.deepEqual(await send('sales', 'POST', `/library/flags/${NEVER}/resolve`, {}, 404), NOT_FOUND);
});

// ---------------------------------------------------------------- widening

test('widening: 409 WIDENS_ACCESS without confirm_widen; the preview equals the change; ended grants stop at once', async (t) => {
  if (skip(t)) return;
  const current = [{ user_id: ids.mgr, role: 'MANAGE' }, { user_id: ids.adder, role: 'ADD' }, { user_id: ids.owner, role: 'VIEW' }];
  const wider = [...current, { user_id: ids.viewer, role: 'VIEW' }, { user_id: ids.admin, role: 'VIEW' }];
  const preview = keep('POST /spaces/:id/people/preview', await send('mgr', 'POST', `/library/spaces/${ids.res}/people/preview`, { people: wider }));
  assert.equal(preview.adds, 2);
  assert.equal(preview.removes, 0);
  assert.deepEqual(preview.sample_adds.sort(), ['Priya Example', 'Sam Example']);
  assert.equal(preview.documents, 1, 'the pitch deck; the cap table keeps its own list');
  const viewerFolders = preview.folders_for.find((f) => f.user_id === ids.viewer).folders.map((f) => f.name);
  assert.deepEqual(viewerFolders, ['Pitch decks', 'Investor updates', 'Data room', 'Financial model'], 'the more private folders are left out');
  // the viewer can be reset by admins and managers (who do not already see the space)
  assert.ok(preview.can_be_reset_by >= 1);
  assert.equal(preview.can_move_people_in, 0);

  const refused = await call('PUT', `/library/spaces/${ids.res}/people`, { who: 'mgr', body: { people: wider } });
  assert.equal(refused.status, 409);
  keep('PUT /spaces/:id/people (409)', refused.body);
  assert.deepEqual({ ...refused.body.details, sample: refused.body.details.sample.sort() }, { code: 'WIDENS_ACCESS', adds: 2, sample: ['Priya Example', 'Sam Example'], documents: 1 });
  assert.match(refused.body.error, /2 more people will be able to see/);
  assert.equal((await effectiveAudience(ids.res)).count, 3, 'nothing changed');

  const done = keep('PUT /spaces/:id/people', await send('mgr', 'PUT', `/library/spaces/${ids.res}/people`, { people: wider, confirm_widen: true }));
  assert.deepEqual(done.change, { adds: preview.adds, removes: preview.removes });
  assert.equal((await effectiveAudience(ids.res)).count, 3 + preview.adds, 'the preview\'s number is what changed');
  ok(await call('GET', `/library/spaces/${ids.res}`, { who: 'viewer' }));
  // narrowing needs no confirmation, and ends at once
  const back = await send('mgr', 'PUT', `/library/spaces/${ids.res}/people`, { people: current });
  assert.deepEqual(back.change, { adds: 0, removes: 2 });
  assert.deepEqual(await get('viewer', `/library/spaces/${ids.res}`, 404), NOT_FOUND);
  assert.deepEqual(await get('admin', `/library/spaces/${ids.res}`, 404), NOT_FOUND);
  const { rows: ended } = await query(`SELECT end_reason, ended_by FROM library_space_access WHERE space_id = $1 AND user_id = $2`, [ids.res, ids.viewer]);
  assert.deepEqual(ended, [{ end_reason: 'BY_MANAGER', ended_by: ids.mgr }], 'the ended grant keeps its row');
  // a manager cannot take away their own Manages; a super admin can change anything
  assert.match((await send('mgr', 'PUT', `/library/spaces/${ids.res}/people`, { people: [{ user_id: ids.adder, role: 'ADD' }] }, 400)).error, /own Manages/);
  // a switched-off person cannot be added
  assert.match((await send('mgr', 'PUT', `/library/spaces/${ids.res}/people`, { people: [...current, { user_id: ids.off, role: 'VIEW' }] }, 400)).error, /switched off/);

  // Limited → Everyone needs the confirmation; the preview with that audience gives the same number
  const deptCurrent = { people: [{ user_id: ids.mgr, role: 'MANAGE' }], departments: [{ department_id: ids.SAL, role: 'VIEW' }] };
  const p2 = await send('mgr', 'POST', `/library/spaces/${ids.dept}/people/preview`, { ...deptCurrent, audience: 'EVERYONE' });
  assert.equal(p2.can_move_people_in > 0, true, 'a department grant says how many people can move others into it');
  const r2 = await call('PATCH', `/library/spaces/${ids.dept}`, { who: 'mgr', body: { audience: 'EVERYONE' } });
  assert.equal(r2.status, 409);
  assert.equal(r2.body.details.code, 'WIDENS_ACCESS');
  assert.equal(r2.body.details.adds, p2.adds);
  assert.equal(r2.body.details.documents, 1);

  // a department grant on a space that expects Restricted: 400
  const r3 = await call('PUT', `/library/spaces/${ids.res}/people`, { who: 'mgr', body: { people: current, departments: [{ department_id: ids.SAL, role: 'VIEW' }], confirm_widen: true } });
  assert.equal(r3.status, 400);
  assert.match(r3.body.error, /named people only/);
  // a department is never Manages
  assert.equal((await call('PUT', `/library/spaces/${ids.dept}/people`, { who: 'mgr', body: { ...deptCurrent, departments: [{ department_id: ids.SAL, role: 'MANAGE' }] } })).status, 400);
});

test('widening: raising someone to Manages opens the more private folders, so it counts and needs the confirmation', async (t) => {
  if (skip(t)) return;
  const current = [{ user_id: ids.mgr, role: 'MANAGE' }, { user_id: ids.adder, role: 'ADD' }, { user_id: ids.owner, role: 'VIEW' }];
  const raised = [{ user_id: ids.mgr, role: 'MANAGE' }, { user_id: ids.adder, role: 'ADD' }, { user_id: ids.owner, role: 'MANAGE' }];
  assert.equal((await effectiveAudience(ids.res, ids.fCap)).people.has(ids.owner), false, 'Ana Example sees the space, not the Cap table');
  const preview = await send('mgr', 'POST', `/library/spaces/${ids.res}/people/preview`, { people: raised });
  assert.equal(preview.adds, 1, 'she already sees the top of the space, but gains the more private folders');
  assert.deepEqual(preview.sample_adds, ['Ana Example']);
  assert.equal(preview.documents, 1, 'the cap table');
  const hers = preview.folders_for.find((f) => f.user_id === ids.owner);
  assert.deepEqual(hers.folders.map((f) => f.name).sort(), ['Cap table', 'Term sheets & agreements']);
  const refused = await call('PUT', `/library/spaces/${ids.res}/people`, { who: 'mgr', body: { people: raised } });
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.body.details, { code: 'WIDENS_ACCESS', adds: 1, sample: ['Ana Example'], documents: 1 });
  assert.equal((await effectiveAudience(ids.res, ids.fCap)).people.has(ids.owner), false, 'nothing changed');
  const done = await send('mgr', 'PUT', `/library/spaces/${ids.res}/people`, { people: raised, confirm_widen: true });
  assert.deepEqual(done.change, { adds: preview.adds, removes: 0 });
  assert.equal((await effectiveAudience(ids.res, ids.fCap)).people.has(ids.owner), true, 'the preview said what changed');
  // and back: she loses the more private folders, which counts as a removal
  const back = await send('mgr', 'POST', `/library/spaces/${ids.res}/people/preview`, { people: current });
  assert.deepEqual({ adds: back.adds, removes: back.removes, sample_removes: back.sample_removes }, { adds: 0, removes: 1, sample_removes: ['Ana Example'] });
  assert.deepEqual((await send('mgr', 'PUT', `/library/spaces/${ids.res}/people`, { people: current })).change, { adds: 0, removes: 1 });
  assert.equal((await effectiveAudience(ids.res, ids.fCap)).people.has(ids.owner), false);
});

test('rules: PATCH a space; Restricted with department grants answers NAMED_PEOPLE_ONLY until converted, which changes nobody\'s access', async (t) => {
  if (skip(t)) return;
  const made = await send('sup', 'POST', '/library/spaces', {
    name: 'Sample Grants desk', audience: 'LIMITED', expected_sharing: 'DOMAIN',
    people: [{ user_id: ids.mgr, role: 'MANAGE' }], departments: [{ department_id: ids.SAL, role: 'ADD' }],
  }, 201);
  const id = made.space.id;
  const before = await effectiveAudience(id);
  const refused = await call('PATCH', `/library/spaces/${id}`, { who: 'mgr', body: { expected_sharing: 'RESTRICTED' } });
  assert.equal(refused.status, 409);
  keep('PATCH /spaces/:id (409 NAMED_PEOPLE_ONLY)', refused.body);
  assert.equal(refused.body.details.code, 'NAMED_PEOPLE_ONLY');
  assert.deepEqual(refused.body.details.departments.map((d) => [d.name, d.people]), [['Sample Sales', 3]]);
  const changed = keep('PATCH /spaces/:id', await send('mgr', 'PATCH', `/library/spaces/${id}`, { expected_sharing: 'RESTRICTED', convert_departments: true, name: 'Sample Grants papers', color: 'teal' }));
  assert.equal(changed.space.name, 'Sample Grants papers');
  assert.equal(changed.space.expected_sharing, 'RESTRICTED');
  const afterAudience = await effectiveAudience(id);
  assert.deepEqual([...afterAudience.people].sort(), [...before.people].sort(), 'the same people, with the same part, now by name');
  const { rows } = await query(`SELECT end_reason FROM library_space_access WHERE space_id = $1 AND department_id IS NOT NULL`, [id]);
  assert.deepEqual(rows, [{ end_reason: 'CONVERTED' }]);
  // a non-manager who can see it gets 403
  assert.equal((await call('PATCH', `/library/spaces/${id}`, { who: 'sales', body: { name: 'x' } })).status, 403);
  ids.grants = id;
});

test('archive and restore: archived spaces show only to their managers; restoring needs the confirmation', async (t) => {
  if (skip(t)) return;
  const archived = keep('POST /spaces/:id/archive', await send('mgr', 'POST', `/library/spaces/${ids.grants}/archive`, {}));
  assert.equal(archived.space.archived, true);
  assert.deepEqual(await get('sales', `/library/spaces/${ids.grants}`, 404), NOT_FOUND);
  assert.ok(!spaceNames(await get('sales', '/library/home')).includes('Sample Grants papers'));
  ok(await call('GET', `/library/spaces/${ids.grants}`, { who: 'sup2' }));
  const refused = await call('POST', `/library/spaces/${ids.grants}/restore`, { who: 'mgr', body: {} });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.details.code, 'WIDENS_ACCESS');
  assert.equal(refused.body.details.adds, 2);
  const restored = keep('POST /spaces/:id/restore', await send('mgr', 'POST', `/library/spaces/${ids.grants}/restore`, { confirm_widen: true }));
  assert.equal(restored.space.archived, false);
  assert.deepEqual(restored.change, { adds: 2, removes: 0 });
  ok(await call('GET', `/library/spaces/${ids.grants}`, { who: 'sales' }));
});

// ---------------------------------------------------------------- folders

test('folders: three levels at most, no cycles, moves within the space only, widening moves need the confirmation', async (t) => {
  if (skip(t)) return;
  const a = (await send('other', 'POST', '/library/folders', { space_id: ids.open, name: 'Sample A' }, 201)).folder;
  const b = (await send('other', 'POST', '/library/folders', { space_id: ids.open, parent_id: a.id, name: 'Sample B' }, 201)).folder;
  const c = (await send('other', 'POST', '/library/folders', { space_id: ids.open, parent_id: b.id, name: 'Sample C' }, 201)).folder;
  assert.equal(c.depth, 3);
  assert.match((await send('other', 'POST', '/library/folders', { space_id: ids.open, parent_id: c.id, name: 'Sample D' }, 400)).error, /three|3 levels/);
  assert.match((await send('other', 'PATCH', `/library/folders/${a.id}`, { parent_id: c.id }, 400)).error, /inside itself/);
  assert.match((await send('other', 'PATCH', `/library/folders/${a.id}`, { parent_id: b.id }, 400)).error, /inside itself/);
  assert.equal((await call('PATCH', `/library/folders/${a.id}`, { who: 'other', body: { parent_id: a.id } })).status, 400);
  const e = (await send('other', 'POST', '/library/folders', { space_id: ids.open, name: 'Sample E' }, 201)).folder;
  const f = (await send('other', 'POST', '/library/folders', { space_id: ids.open, parent_id: e.id, name: 'Sample F' }, 201)).folder;
  assert.match((await send('other', 'PATCH', `/library/folders/${b.id}`, { parent_id: f.id }, 400)).error, /levels deep/, 'B and C under F would make four levels');
  const moved = keep('PATCH /folders/:id', await send('other', 'PATCH', `/library/folders/${c.id}`, { parent_id: e.id, position: 2 }));
  assert.equal(moved.folder.parent_id, e.id);
  // another space's folder: a folder stays in its space
  assert.equal((await call('PATCH', `/library/folders/${c.id}`, { who: 'sup', body: { parent_id: ids.fPitch } })).status, 400);
  // the database refuses it too
  await assert.rejects(query('UPDATE library_folders SET parent_id = $1 WHERE id = $2', [ids.fPitch, c.id]));

  // out from under a more private folder: more people would see it
  const r = await call('PATCH', `/library/folders/${ids.fRound}`, { who: 'mgr', body: { parent_id: null } });
  assert.equal(r.status, 409);
  assert.equal(r.body.details.code, 'WIDENS_ACCESS');
  assert.equal(r.body.details.adds, 1, 'Ana Example would see it');
  const ok2 = await send('mgr', 'PATCH', `/library/folders/${ids.fRound}`, { parent_id: null, confirm_widen: true });
  assert.deepEqual(ok2.change, { adds: 1, removes: 0 });
  ok(await call('GET', `/library/spaces/${ids.res}`, { who: 'owner' }));
  assert.ok((await get('owner', `/library/spaces/${ids.res}`)).folders.some((x) => x.id === ids.fRound));
});

test('folders: archiving asks to move current documents first; restoring counts as widening', async (t) => {
  if (skip(t)) return;
  const refused = await call('POST', `/library/folders/${ids.fProposals}/archive`, { who: 'mgr', body: {} });
  assert.equal(refused.status, 409);
  keep('POST /folders/:id/archive (409)', refused.body);
  assert.deepEqual(refused.body.details, { code: 'FOLDER_HAS_DOCUMENTS', documents: 1 });
  const archived = keep('POST /folders/:id/archive', await send('mgr', 'POST', `/library/folders/${ids.fProposals}/archive`, { with_documents: true }));
  assert.equal(archived.folder.archived, true);
  assert.deepEqual(await send('sales', 'PATCH', `/library/folders/${ids.fProposals}`, { name: 'x' }, 404), NOT_FOUND, 'an archived folder is hidden from all but managers');
  assert.equal((await get('sales', '/library/home')).spaces.find((s) => s.id === ids.dept).item_count, 0);
  const r = await call('POST', `/library/folders/${ids.fProposals}/restore`, { who: 'mgr', body: {} });
  assert.equal(r.status, 409);
  assert.equal(r.body.details.code, 'WIDENS_ACCESS');
  const restored = keep('POST /folders/:id/restore', await send('mgr', 'POST', `/library/folders/${ids.fProposals}/restore`, { confirm_widen: true }));
  assert.equal(restored.folder.archived, false);
  assert.equal((await get('sales', '/library/home')).spaces.find((s) => s.id === ids.dept).item_count, 1);
});

// ---------------------------------------------------------------- hooks from the Team page

test('hooks: a manager moving their own department into Sales gains the space, with a flag and a history entry', async (t) => {
  if (skip(t)) return;
  await send('mover', 'PATCH', `/users/${ids.mover}`, { department_id: ids.SAL });
  ok(await call('GET', `/library/spaces/${ids.dept}`, { who: 'mover' }));
  const flags = await flagsOf('mgr', ids.dept);
  const flag = flags.find((f) => f.subject?.id === ids.mover);
  assert.equal(flag.kind, 'ACCESS_GAINED_BY_DEPARTMENT');
  assert.match(flag.text, /^Ravi Demo moved to Sample Sales on \d+ \w+ \(moved by Ravi Demo\) and can now see this space$/);
  assert.deepEqual(flag.actions, ['REMOVE_FROM_SPACE', 'KEEP']);
  const history = (await get('mgr', `/library/spaces/${ids.dept}/activity`)).entries;
  const entry = history.find((e) => e.action === 'ACCESS_GAINED_BY_DEPARTMENT' && e.detail.subject_user_id === ids.mover);
  assert.ok(entry);
  assert.equal(entry.detail.to_department.name, 'Sample Sales');
  assert.equal(entry.actor.id, ids.mover);
  // and moving back out is flagged too
  await send('mover', 'PATCH', `/users/${ids.mover}`, { department_id: ids.OPS });
  assert.deepEqual(await get('mover', `/library/spaces/${ids.dept}`, 404), NOT_FOUND);
  const lost = (await flagsOf('mgr', ids.dept)).find((f) => f.kind === 'ACCESS_LOST_BY_DEPARTMENT' && f.subject?.id === ids.mover);
  assert.match(lost.text, /moved out of Sample Sales/);
  assert.deepEqual(lost.actions, ['ADD_BACK']);
  // the users route answered as before: no library words in it
  const me = await get('mover', `/users/${ids.mover}`);
  assert.equal(me.user.department_id, ids.OPS);
});

test('hooks: POST /users into Sales gains the space and raises the flag', async (t) => {
  if (skip(t)) return;
  const made = await send('admin', 'POST', '/users', { full_name: 'Priya Newhire', email: 'priya.newhire.lib@example.com', role: 'member', department_id: ids.SAL, password: 'Password123!' }, 201);
  ids.newhire = made.user.id;
  const flag = (await flagsOf('mgr', ids.dept)).find((f) => f.subject?.id === ids.newhire);
  assert.equal(flag.kind, 'ACCESS_GAINED_BY_DEPARTMENT');
  assert.equal(flag.facts.cause, 'NEW_PERSON');
  assert.match(flag.text, /was added to the team in Sample Sales/);
  assert.ok((await get('mgr', `/library/spaces/${ids.dept}/activity`)).entries.some((e) => e.action === 'ACCESS_GAINED_BY_DEPARTMENT' && e.detail.subject_user_id === ids.newhire));
});

test('hooks: switching someone off ends their named grants; switching back on restores nothing and leaves "Add back"', async (t) => {
  if (skip(t)) return;
  const people = [{ user_id: ids.mgr, role: 'MANAGE' }, { user_id: ids.adder, role: 'ADD' }, { user_id: ids.owner, role: 'VIEW' }, { user_id: ids.other, role: 'VIEW' }];
  await send('mgr', 'PUT', `/library/spaces/${ids.res}/people`, { people, confirm_widen: true });
  ok(await call('GET', `/library/spaces/${ids.res}`, { who: 'other' }));
  await send('admin', 'PATCH', `/users/${ids.other}`, { is_active: false });
  const { rows: grants } = await query('SELECT space_id, end_reason, ended_by FROM library_space_access WHERE user_id = $1 ORDER BY space_id', [ids.other]);
  assert.ok(grants.every((g) => g.end_reason === 'SWITCHED_OFF' && g.ended_by === ids.admin), JSON.stringify(grants));
  assert.ok(grants.some((g) => g.space_id === ids.open), 'their Manages on the open space ended too');
  await send('admin', 'PATCH', `/users/${ids.other}`, { is_active: true });
  await resign('other');
  assert.deepEqual(await get('other', `/library/spaces/${ids.res}`, 404), NOT_FOUND);
  const flag = (await flagsOf('mgr', ids.res)).find((f) => f.kind === 'MEMBER_SWITCHED_OFF' && f.subject?.id === ids.other);
  keep('GET /spaces/:id/needs-look', { flags: [flag], reasons: [] });
  assert.match(flag.text, /^Meera Sample was switched off on \d+ \w+ \(by Sam Example\); their access here was ended$/);
  assert.deepEqual(flag.actions, ['ADD_BACK']);
  // Add back is a widening like any other
  const r = await call('PUT', `/library/spaces/${ids.res}/people`, { who: 'mgr', body: { people } });
  assert.equal(r.status, 409);
  // they still manage nothing: the open space is managed by super admins only now
  assert.equal((await get('other', '/library/home')).spaces.find((s) => s.id === ids.open).my_role, 'VIEW');
  // the other switch-off, DELETE /users/:id, does the same
  await send('sup', 'PUT', `/library/spaces/${ids.open}/people`, { people: [{ user_id: ids.other, role: 'MANAGE' }, { user_id: ids.gone, role: 'ADD' }] });
  await send('admin', 'DELETE', `/users/${ids.gone}`);
  const { rows: gone } = await query('SELECT end_reason FROM library_space_access WHERE user_id = $1', [ids.gone]);
  assert.deepEqual(gone, [{ end_reason: 'SWITCHED_OFF' }]);
  assert.ok((await flagsOf('other', ids.open)).some((f) => f.kind === 'MEMBER_SWITCHED_OFF' && f.subject?.id === ids.gone));
  // the history still says who: switched-off people are named by the server, as Needs a look names them
  const history = (await get('sup', `/library/spaces/${ids.open}/activity`)).entries;
  const ended = history.find((e) => e.action === 'GRANT_ENDED' && e.detail.subject_user_id === ids.gone);
  assert.deepEqual(ended.people, { [ids.gone]: 'Meera Demo' });
  const added = history.find((e) => e.action === 'PEOPLE_CHANGED' && e.detail.added?.some((g) => g.user_id === ids.gone));
  assert.equal(added.people[ids.gone], 'Meera Demo');
});

test('hooks: department access regained by switching back on is flagged', async (t) => {
  if (skip(t)) return;
  await send('admin', 'PATCH', `/users/${ids.sales2}`, { is_active: false });
  assert.equal((await effectiveAudience(ids.dept)).people.has(ids.sales2), false);
  await send('admin', 'PATCH', `/users/${ids.sales2}`, { is_active: true });
  const flag = (await flagsOf('mgr', ids.dept)).find((f) => f.kind === 'ACCESS_GAINED_BY_DEPARTMENT' && f.subject?.id === ids.sales2);
  assert.equal(flag.facts.cause, 'SWITCHED_ON');
  assert.match(flag.text, /^Priya Demo was switched on again on \d+ \w+ \(by Sam Example\) and can see this space through Sample Sales$/);
});

/** A made-up person added straight to the database (no hook), for the tests below. */
let nextPhone = 9800000180;
async function addPerson(key, fullName, role, dept) {
  const { rows: [u] } = await query(
    `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password, phone)
     VALUES ($1, $2, (SELECT password_hash FROM users WHERE id = $3), $4, $5, FALSE, $6) RETURNING *`,
    [fullName, `${key}.lib@example.com`, ids.sup, role, ids[dept], String(nextPhone++)],
  );
  await query('INSERT INTO employee_work_profiles (user_id, attendance_required) VALUES ($1, FALSE)', [u.id]);
  ids[key] = u.id;
  tokens[key] = signToken(u);
  return u.id;
}

test('hooks: library.view taken away, a move into Sales, library.view given back: flagged at the move; a reset in between is flagged too', async (t) => {
  if (skip(t)) return;
  const who = await addPerson('quiet', 'Sample Quiet Mover', 'member', 'OPS');
  const flagsNaming = async () => (await flagsOf('sup', ids.dept)).filter((f) => f.subject?.id === who);
  await send('admin', 'PATCH', `/users/${who}`, { revoked_permissions: ['library.view'] });
  await send('admin', 'PATCH', `/users/${who}`, { department_id: ids.SAL });
  let flags = await flagsNaming();
  assert.equal(flags.length, 1, 'the move is flagged while the key is taken away: the access comes back with it');
  assert.equal(flags[0].kind, 'ACCESS_GAINED_BY_DEPARTMENT');
  assert.equal(flags[0].facts.uses_library, false);
  assert.match(flags[0].text, /^Sample Quiet Mover moved to Sample Sales on \d+ \w+ \(moved by Sam Example\) and will see this space once they can use the Library again$/);
  // a password reset while the key is taken away
  const reset = await send('admin', 'POST', `/users/${who}/reset-password`, {});
  assert.ok(reset);
  assert.ok((await flagsNaming()).some((f) => f.kind === 'MEMBER_ACCOUNT_RESET'), 'the reset counts the spaces that come back with the key');
  assert.ok((await get('sup', `/library/spaces/${ids.dept}/activity`)).entries.some((e) => e.action === 'MEMBER_ACCOUNT_RESET' && e.detail.subject_user_id === who));
  // the key given back: they see it; the open item is not shown twice
  await send('admin', 'PATCH', `/users/${who}`, { revoked_permissions: [] });
  await resign('quiet');
  ok(await call('GET', `/library/spaces/${ids.dept}`, { who: 'quiet' }));
  flags = await flagsNaming();
  assert.equal(flags.filter((f) => f.kind === 'ACCESS_GAINED_BY_DEPARTMENT').length, 1);
  const entry = (await get('sup', `/library/spaces/${ids.dept}/activity`)).entries.find((e) => e.detail.subject_user_id === who && e.detail.cause === 'PERMISSIONS');
  assert.equal(entry.action, 'ACCESS_GAINED_BY_DEPARTMENT');

  // once that item is resolved, giving the key back again is shown on its own
  for (const f of flags) await send('sup', 'POST', `/library/flags/${f.id}/resolve`, { note: 'Sample check' });
  await send('admin', 'PATCH', `/users/${who}`, { revoked_permissions: ['library.view'] });
  assert.deepEqual(await flagsNaming(), [], 'taking access away only narrows: history, no item');
  await send('admin', 'PATCH', `/users/${who}`, { revoked_permissions: [] });
  flags = await flagsNaming();
  assert.equal(flags.length, 1);
  assert.equal(flags[0].facts.cause, 'PERMISSIONS');
  assert.match(flags[0].text, /^Sample Quiet Mover can use the Library again from \d+ \w+ \(changed by Sam Example\) and can see this space through Sample Sales$/);
});

test('hooks: a named person given library.view back is shown to the managers of each limited space they see again', async (t) => {
  if (skip(t)) return;
  const who = await addPerson('named', 'Sample Named Person', 'member', 'OPS');
  const people = (await get('mgr', `/library/spaces/${ids.res}/people`)).people.map((p) => ({ user_id: p.id, role: p.role }));
  await send('mgr', 'PUT', `/library/spaces/${ids.res}/people`, { people: [...people, { user_id: who, role: 'VIEW' }], confirm_widen: true });
  await send('admin', 'PATCH', `/users/${who}`, { revoked_permissions: ['library.view'] });
  await send('admin', 'PATCH', `/users/${who}`, { revoked_permissions: [] });
  const flag = (await flagsOf('mgr', ids.res)).find((f) => f.subject?.id === who);
  assert.equal(flag.kind, 'ACCESS_GAINED_BY_DEPARTMENT');
  assert.equal(flag.facts.via, 'NAMED');
  assert.match(flag.text, /^Sample Named Person can use the Library again from \d+ \w+ \(changed by Sam Example\) and can see this space$/);
  // the history line names them, and says it came from the Team page
  const entry = (await get('mgr', `/library/spaces/${ids.res}/activity`)).entries.find((e) => e.detail.subject_user_id === who && e.action.startsWith('ACCESS_GAINED'));
  assert.equal(entry.action, 'ACCESS_GAINED_FROM_TEAM_PAGE');
  assert.equal(entry.people[who], 'Sample Named Person');
  await send('mgr', 'POST', `/library/flags/${flag.id}/resolve`, {});
  await send('mgr', 'PUT', `/library/spaces/${ids.res}/people`, { people });
});

test('hooks: a department name holding "://" is kept readable in the history and Needs a look, never refused', async (t) => {
  if (skip(t)) return;
  const who = await addPerson('odd', 'Sample Odd Mover', 'member', 'OPS');
  const said = [];
  const real = console.error;
  console.error = (...args) => said.push(args.join(' '));
  try {
    await send('admin', 'PATCH', `/departments/${ids.SAL}`, { name: 'Sample Sales ://x' });
    await send('admin', 'PATCH', `/users/${who}`, { department_id: ids.SAL });
    const flag = (await flagsOf('mgr', ids.dept)).find((f) => f.subject?.id === who);
    assert.equal(flag.kind, 'ACCESS_GAINED_BY_DEPARTMENT', 'the move is still flagged');
    assert.match(flag.text, /moved to Sample Sales :\/ \/x on/);
    assert.ok((await get('mgr', `/library/spaces/${ids.dept}/activity`)).entries.some((e) => e.action === 'ACCESS_GAINED_BY_DEPARTMENT' && e.detail.subject_user_id === who));
    // a manager changing the department's part writes its name into the history: 200, not 500
    const mine = [{ user_id: ids.mgr, role: 'MANAGE' }];
    await send('mgr', 'PUT', `/library/spaces/${ids.dept}/people`, { people: mine, departments: [{ department_id: ids.SAL, role: 'ADD' }] });
    await send('mgr', 'PUT', `/library/spaces/${ids.dept}/people`, { people: mine, departments: [{ department_id: ids.SAL, role: 'VIEW' }] });
    const changed = (await get('mgr', `/library/spaces/${ids.dept}/activity`)).entries.find((e) => e.action === 'PEOPLE_CHANGED' && e.detail.departments_changed);
    assert.equal(changed.detail.departments_changed[0].department_name, 'Sample Sales :/ /x');
    await send('mgr', 'POST', `/library/flags/${flag.id}/resolve`, {});
  } finally {
    console.error = real;
    await query('UPDATE departments SET name = $2 WHERE id = $1', [ids.SAL, 'Sample Sales']);
  }
  assert.deepEqual(said.filter((line) => line.includes('library')), [], 'no hook stopped');
  const { rows: [{ n }] } = await query(`SELECT COUNT(*)::int AS n FROM library_activity WHERE detail::text LIKE '%://%'`);
  assert.equal(n, 0);
});

test('hooks: a Team page save that sends the department back unchanged runs no library work', async (t) => {
  if (skip(t)) return;
  const { default: pg } = await import('pg');
  const real = pg.Client.prototype.query;
  const seen = [];
  pg.Client.prototype.query = function spy(config, ...rest) {
    const text = typeof config === 'string' ? config : config?.text;
    if (text) seen.push(text);
    return real.call(this, config, ...rest);
  };
  try {
    const { rows: [u] } = await query('SELECT department_id FROM users WHERE id = $1', [ids.sales]);
    seen.length = 0;
    await send('admin', 'PATCH', `/users/${ids.sales}`, { phone: '9800000199', department_id: u.department_id, full_name: 'Ravi Sample' });
    assert.deepEqual(seen.filter((q) => /library_/.test(q)), [], 'the same department is not a move');
    seen.length = 0;
    await send('admin', 'PATCH', `/users/${ids.sales}`, { department_id: ids.OPS });
    assert.ok(seen.some((q) => /FROM library_spaces/.test(q)), 'a real move still runs the hook');
  } finally {
    pg.Client.prototype.query = real;
  }
  await send('admin', 'PATCH', `/users/${ids.sales}`, { department_id: ids.SAL });
  await resign('sales');
  ok(await call('GET', `/library/spaces/${ids.dept}`, { who: 'sales' }));
  // the two moves were flagged as moves; resolve them so later counts are unchanged
  for (const f of (await flagsOf('mgr', ids.dept)).filter((x) => x.subject?.id === ids.sales)) await send('mgr', 'POST', `/library/flags/${f.id}/resolve`, {});
});

test('hooks: a password or email reset by another person is flagged in each limited space they see; nothing for open-only', async (t) => {
  if (skip(t)) return;
  await send('admin', 'POST', `/users/${ids.adder}/reset-password`, {});
  const flag = (await flagsOf('mgr', ids.res)).find((f) => f.kind === 'MEMBER_ACCOUNT_RESET' && f.subject?.id === ids.adder);
  assert.match(flag.text, /^Ravi Example's password was reset by Sam Example on \d+ \w+\. Ravi Example can see this space$/);
  assert.equal((await flagsOf('mgr', ids.dept)).filter((f) => f.kind === 'MEMBER_ACCOUNT_RESET').length, 0, 'not in a space they cannot see');
  // someone who sees only open spaces: nothing
  const n = await countFlags();
  await send('admin', 'POST', `/users/${ids.viewer}/reset-password`, {});
  await send('admin', 'PATCH', `/users/${ids.viewer}`, { email: 'priya.example2.lib@example.com' });
  assert.equal(await countFlags(), n);
  // an email change by another person, through PATCH
  await send('admin', 'PATCH', `/users/${ids.owner}`, { email: 'ana.example2.lib@example.com' });
  const email = (await flagsOf('mgr', ids.res)).find((f) => f.kind === 'MEMBER_ACCOUNT_RESET' && f.subject?.id === ids.owner);
  assert.match(email.text, /sign-in email was changed by Sam Example/);
  // a password typed by an administrator in PATCH
  await send('admin', 'PATCH', `/users/${ids.sales}`, { password: 'Password456!' });
  assert.ok((await flagsOf('mgr', ids.dept)).some((f) => f.kind === 'MEMBER_ACCOUNT_RESET' && f.subject?.id === ids.sales));
  await resign('adder');
  await resign('viewer');
  await resign('sales');
});

test('Needs a look: Resolved, with a note, is recorded; an address in the note is refused', async (t) => {
  if (skip(t)) return;
  const flag = (await flagsOf('mgr', ids.res)).find((f) => f.kind === 'MEMBER_ACCOUNT_RESET' && f.subject?.id === ids.adder);
  assert.deepEqual(await send('adder', 'POST', `/library/flags/${flag.id}/resolve`, {}, 404), NOT_FOUND, 'not a manager: the flag does not exist for them');
  assert.match((await send('mgr', 'POST', `/library/flags/${flag.id}/resolve`, { note: 'see https://example.com' }, 400)).error, /web addresses/);
  const done = keep('POST /flags/:id/resolve', await send('mgr', 'POST', `/library/flags/${flag.id}/resolve`, { note: 'Asked Ravi; it was him' }));
  assert.equal(done.flag.resolution, 'Asked Ravi; it was him');
  assert.equal(done.flag.resolved_by.id, ids.mgr);
  assert.ok(!(await flagsOf('mgr', ids.res)).some((f) => f.id === flag.id));
  const entry = (await get('mgr', `/library/spaces/${ids.res}/activity`)).entries.find((e) => e.action === 'FLAG_RESOLVED');
  assert.deepEqual(entry.detail, { flag_id: flag.id, kind: 'MEMBER_ACCOUNT_RESET', subject_user_id: ids.adder, note: 'Asked Ravi; it was him' });
  // twice is harmless
  assert.equal((await send('mgr', 'POST', `/library/flags/${flag.id}/resolve`, {})).flag.resolution, 'Asked Ravi; it was him');
});

test('the removed owner: off the list, their document and its place no longer exist for them', async (t) => {
  if (skip(t)) return;
  await send('mgr', 'PUT', `/library/spaces/${ids.res}/people`, { people: [{ user_id: ids.mgr, role: 'MANAGE' }, { user_id: ids.adder, role: 'ADD' }] });
  await resign('owner');
  assert.deepEqual(await get('owner', `/library/spaces/${ids.res}`, 404), NOT_FOUND);
  const home = await get('owner', '/library/home');
  assert.deepEqual(home.starred.map((r) => r.id), [ids.dOpen], 'their own star on it is not shown');
  assert.ok(!spaceNames(home).includes('Example Capital papers'));
  assert.deepEqual(await send('owner', 'POST', '/library/folders', { space_id: ids.res, name: 'x' }, 404), NOT_FOUND);
});

// ---------------------------------------------------------------- history

test('history: names are looked up when read; a place the reader cannot see reads "a place you can\'t see"', async (t) => {
  if (skip(t)) return;
  await send('sup', 'PUT', `/library/spaces/${ids.open}/people`, { people: [{ user_id: ids.other, role: 'MANAGE' }] });
  await resign('other');
  // as a document moved in from the Restricted space would be written (the move itself arrives with the documents routes)
  await withTransaction((c) => logActivity(c, { space_id: ids.open, item_id: ids.dOpen, actor_id: ids.mgr, action: 'ITEM_MOVED', detail: { from_space_id: ids.res, from_folder_id: ids.fPitch, to_space_id: ids.open, to_folder_id: null } }));
  // an entry about a document Meera Sample cannot see
  await withTransaction((c) => logActivity(c, { space_id: ids.open, item_id: ids.dRes, actor_id: ids.mgr, action: 'ITEM_MOVED', detail: { to_space_id: ids.res } }));
  const read = keep('GET /spaces/:id/activity', await get('other', `/library/spaces/${ids.open}/activity`));
  const moved = read.entries.filter((e) => e.action === 'ITEM_MOVED');
  assert.equal(moved.length, 1, 'the entry about a hidden document is left out');
  assert.deepEqual(moved[0].detail.from_space, { id: null, name: "a place you can't see" });
  assert.deepEqual(moved[0].detail.from_folder, { id: null, name: "a place you can't see" });
  assert.deepEqual(moved[0].detail.to_space, { id: ids.open, name: 'Sample Brand kit' });
  assert.deepEqual(moved[0].item, { id: ids.dOpen, title: 'Sample Agro company deck' });
  assert.ok(!JSON.stringify(read).includes('Example Capital'), 'no hidden name anywhere in the answer');
  // a super admin sees the names
  const sup = (await get('sup', `/library/spaces/${ids.open}/activity`)).entries.filter((e) => e.action === 'ITEM_MOVED');
  assert.equal(sup.length, 2);
  assert.equal(sup.find((e) => e.item.id === ids.dOpen).detail.from_space.name, 'Example Capital papers');
  // the cursor pages back
  const first = await get('sup', `/library/spaces/${ids.open}/activity?limit=1`);
  assert.equal(first.entries.length, 1);
  const second = await get('sup', `/library/spaces/${ids.open}/activity?limit=1&cursor=${first.next_cursor}`);
  assert.ok(second.entries[0].id < first.entries[0].id);
  // history refuses an address, and the table refuses change
  assert.throws(() => assertNoAddress({ a: ['ok', 'https://docs.google.com/x'] }), /address/);
  await assert.rejects(withTransaction((c) => logActivity(c, { space_id: ids.open, action: 'X', detail: { note: 'http://example.com' } })), /address/);
  await assert.rejects(query('UPDATE library_activity SET action = $1', ['X']));
  // no entry anywhere holds "http"
  const { rows: [{ n }] } = await query(`SELECT COUNT(*)::int AS n FROM library_activity WHERE detail::text ILIKE '%http%' OR action ILIKE '%http%'`);
  assert.equal(n, 0);
  const { rows: [{ f }] } = await query(`SELECT COUNT(*)::int AS f FROM library_flags WHERE COALESCE(note, '') ILIKE '%http%'`);
  assert.equal(f, 0);
});

// ---------------------------------------------------------------- starters, departments, the sweep

test('starters: super admins create the ones not made yet, with their folders; again is a no-op; admins make plain spaces', async (t) => {
  if (skip(t)) return;
  const made = keep('POST /spaces/starter', await send('sup', 'POST', '/library/spaces/starter', { spaces: [{ key: 'investors_fundraising' }, { key: 'marketing', name: 'Sample Marketing' }] }, 201));
  assert.deepEqual(made.spaces.map((s) => s.name).sort(), ['Investors & fundraising', 'Sample Marketing']);
  assert.deepEqual((await send('sup', 'POST', '/library/spaces/starter', { spaces: [{ key: 'marketing' }] })).spaces, []);
  const inv = made.spaces.find((s) => s.name === 'Investors & fundraising');
  const page = await get('sup2', `/library/spaces/${inv.id}`);
  assert.equal(page.space.starter_key, 'investors_fundraising');
  assert.equal(page.folders.length, 6);
  assert.deepEqual(page.folders.filter((f) => f.is_private).map((f) => f.name).sort(), ['Cap table', 'Term sheets & agreements']);
  assert.deepEqual((await get('sup', `/library/spaces/${inv.id}/people`)).people.map((p) => p.id), [ids.sup], 'Limited spaces start with only the maker');
  assert.deepEqual(await get('admin', `/library/spaces/${inv.id}`, 404), NOT_FOUND);
  assert.equal((await get('sup', '/library/access')).starters_left.length, STARTER_KEYS.length - 2);
  assert.deepEqual((await get('admin', '/library/access')).starters_left, []);
  // an admin's plain space may reuse a starter's folders, and carries no starter mark
  const plain = await send('admin', 'POST', '/library/spaces', { name: 'Sample Fundraising', audience: 'LIMITED', folders_from_starter: 'investors_fundraising' }, 201);
  assert.equal(plain.space.starter_key, undefined);
  const { rows: [row] } = await query('SELECT starter_key FROM library_spaces WHERE id = $1', [plain.space.id]);
  assert.equal(row.starter_key, null);
  assert.equal(plain.my_role, 'MANAGE');
  assert.equal((await get('admin', `/library/spaces/${plain.space.id}`)).folders.length, 6);
});

test('departments: removing an empty department works while it holds a library grant; the history keeps its name', async (t) => {
  if (skip(t)) return;
  const { rows: [d] } = await query(`INSERT INTO departments (key, name, position) VALUES ('EMP', 'Sample Empty', 9) RETURNING id`);
  await send('mgr', 'PUT', `/library/spaces/${ids.dept}/people`, {
    people: [{ user_id: ids.mgr, role: 'MANAGE' }], departments: [{ department_id: ids.SAL, role: 'VIEW' }, { department_id: d.id, role: 'ADD' }],
  });
  const removed = await send('admin', 'DELETE', `/departments/${d.id}`);
  assert.equal(removed.deactivated, false);
  const { rows } = await query('SELECT COUNT(*)::int AS n FROM library_space_access WHERE department_id = $1', [d.id]);
  assert.equal(rows[0].n, 0, 'its grant went with it, which only narrows');
  const entry = (await get('mgr', `/library/spaces/${ids.dept}/activity`)).entries.find((e) => e.action === 'PEOPLE_CHANGED' && e.detail.departments_added);
  assert.equal(entry.detail.departments_added[0].department_name, 'Sample Empty');
});

test('the limited-place test, and the nightly sweep of Recent older than 90 days', async (t) => {
  if (skip(t)) return;
  assert.equal(isLimitedPlace({ audience: 'EVERYONE' }, []), false);
  assert.equal(isLimitedPlace({ audience: 'EVERYONE' }, [{ is_private: true }]), true);
  assert.equal(isLimitedPlace({ audience: 'LIMITED' }, []), true);
  assert.equal(isLimitedPlace({ audience: 'EVERYONE', archived: true }, []), true);
  const scope = await libraryScope((await query('SELECT * FROM users WHERE id = $1', [ids.revoked])).rows[0]);
  assert.equal(scope.canUse, false);
  assert.equal(scope.spaces.size, 0, 'a revoked key sees nothing, department grant or not');
  await query(`INSERT INTO library_opens (item_id, user_id, day) VALUES ($1, $2, CURRENT_DATE - 91), ($1, $3, CURRENT_DATE - 90)`, [ids.dOpen, ids.viewer, ids.admin]);
  const swept = await runLibrarySweep({ force: true });
  assert.equal(swept.removed, 1);
  const { rows } = await query('SELECT user_id FROM library_opens ORDER BY user_id');
  assert.ok(rows.some((r) => r.user_id === ids.admin), 'exactly 90 days is kept');
  assert.ok(!rows.some((r) => r.user_id === ids.viewer));
  assert.deepEqual(await runLibrarySweep(), { skipped: 'already_today', removed: 0 });
});

test('hooks never throw into the Team page: a failure is logged by name and the change stands', async (t) => {
  if (skip(t)) return;
  const said = [];
  const real = console.error;
  console.error = (...args) => said.push(args.join(' '));
  try {
    assert.equal(await libraryOnAccountReset({ userId: 'not a number', actorId: ids.admin }), null);
    assert.equal(await libraryOnPersonChanged({ userId: 'not a number', before: { role: 'member', is_active: true }, after: { role: 'member', is_active: true, department_id: 'x' }, actorId: ids.admin }), null);
    assert.equal(await libraryOnUserDeactivated('not a number', ids.admin), null);
  } finally {
    console.error = real;
  }
  assert.equal(said.length, 3);
  assert.ok(said.every((line) => line.startsWith('[taskflow] library: libraryOn')));
});

test('the installed app has a Library shortcut', async (t) => {
  if (skip(t)) return;
  const res = await fetch(`${baseUrl}/manifest.webmanifest`);
  const m = await res.json();
  assert.ok(m.shortcuts.some((s) => s.url === '/library' && s.name === 'Library'));
});

// ---------------------------------------------------------------- after the walks: hooks, previews, starters, lists

test('hooks: in, out and in again shows both moves in; switched off and on again with department access is shown too', async (t) => {
  if (skip(t)) return;
  // Sales and Marketing both see this space (departments only)
  const two = await send('sup', 'POST', '/library/spaces', {
    name: 'Sample Two desks', audience: 'LIMITED', expected_sharing: 'DOMAIN',
    people: [{ user_id: ids.mgr, role: 'MANAGE' }], departments: [{ department_id: ids.SAL, role: 'VIEW' }, { department_id: ids.MKT, role: 'VIEW' }],
  }, 201);
  ids.two = two.space.id;
  const who = await addPerson('inout', 'Sample In Out', 'member', 'OPS');
  const naming = async () => (await flagsOf('mgr', ids.two)).filter((f) => f.subject?.id === who);
  await send('admin', 'PATCH', `/users/${who}`, { department_id: ids.SAL });
  await send('admin', 'PATCH', `/users/${who}`, { department_id: ids.OPS });
  await send('admin', 'PATCH', `/users/${who}`, { department_id: ids.SAL });
  await resign('inout');
  ok(await call('GET', `/library/spaces/${ids.two}`, { who: 'inout' }));
  let flags = await naming();
  // newest first: the second move in is not hidden by the first one's open item
  assert.deepEqual(flags.map((f) => [f.kind, f.facts.cause]), [
    ['ACCESS_GAINED_BY_DEPARTMENT', 'MOVED'], ['ACCESS_LOST_BY_DEPARTMENT', 'MOVED'], ['ACCESS_GAINED_BY_DEPARTMENT', 'MOVED'],
  ]);
  assert.match(flags[0].text, /^Sample In Out moved to Sample Sales on \d+ \w+ \(moved by Sam Example\) and can now see this space$/);
  // switched off and on again, seeing it only through Sales, while those items are still open
  await send('admin', 'PATCH', `/users/${who}`, { is_active: false });
  await send('admin', 'PATCH', `/users/${who}`, { is_active: true });
  flags = await naming();
  assert.equal(flags.length, 4);
  assert.deepEqual([flags[0].kind, flags[0].facts.cause], ['ACCESS_GAINED_BY_DEPARTMENT', 'SWITCHED_ON']);
  assert.match(flags[0].text, /^Sample In Out was switched on again on \d+ \w+ \(by Sam Example\) and can see this space through Sample Sales$/);
  for (const f of flags) await send('mgr', 'POST', `/library/flags/${f.id}/resolve`, {});
});

test('hooks: library.view taken away in the same save as a move is put down to the key, not the move; given back the same way too', async (t) => {
  if (skip(t)) return;
  const who = await addPerson('keymove', 'Sample Key Mover', 'member', 'SAL');
  const naming = async () => (await flagsOf('mgr', ids.two)).filter((f) => f.subject?.id === who);
  const history = async () => (await get('mgr', `/library/spaces/${ids.two}/activity`)).entries.filter((e) => e.detail.subject_user_id === who);
  // Sales to Marketing, both of which see the space: only the key explains the loss
  await send('admin', 'PATCH', `/users/${who}`, { revoked_permissions: ['library.view'], department_id: ids.MKT });
  assert.deepEqual(await naming(), [], 'not "moved out of Sample Sales": with the key they would still see it through Sample Marketing');
  assert.deepEqual((await history()).map((e) => [e.action, e.detail.cause]), [['ACCESS_LOST_FROM_TEAM_PAGE', 'PERMISSIONS']]);
  // the Sales desk is lost by the move itself: that one is the move's
  const desk = (await flagsOf('mgr', ids.dept)).filter((f) => f.subject?.id === who);
  assert.deepEqual(desk.map((f) => [f.kind, f.facts.cause]), [['ACCESS_LOST_BY_DEPARTMENT', 'MOVED']]);
  // the key given back: shown, and put down to the key
  await send('admin', 'PATCH', `/users/${who}`, { revoked_permissions: [] });
  let flags = await naming();
  assert.deepEqual(flags.map((f) => f.facts.cause), ['PERMISSIONS']);
  assert.match(flags[0].text, /^Sample Key Mover can use the Library again from \d+ \w+ \(changed by Sam Example\) and can see this space through Sample Marketing$/);
  await send('mgr', 'POST', `/library/flags/${flags[0].id}/resolve`, {});

  // the mirror: the key given back in the same save as a move between two departments that both see the space
  await send('admin', 'PATCH', `/users/${who}`, { revoked_permissions: ['library.view'] });
  await send('admin', 'PATCH', `/users/${who}`, { revoked_permissions: [], department_id: ids.SAL });
  flags = await naming();
  assert.deepEqual(flags.map((f) => [f.kind, f.facts.cause]), [['ACCESS_GAINED_BY_DEPARTMENT', 'PERMISSIONS']], 'the key explains it, not the move');
  assert.match(flags[0].text, /^Sample Key Mover can use the Library again from \d+ \w+ \(changed by Sam Example\) and can see this space through Sample Sales$/);
  // while the move into Sales is what opens the Sales desk again
  const back = (await flagsOf('mgr', ids.dept)).filter((f) => f.subject?.id === who && f.kind === 'ACCESS_GAINED_BY_DEPARTMENT');
  assert.deepEqual(back.map((f) => f.facts.cause), ['MOVED']);
  for (const f of [...flags, ...(await flagsOf('mgr', ids.dept)).filter((x) => x.subject?.id === who)]) await send('mgr', 'POST', `/library/flags/${f.id}/resolve`, {});
});

test('hooks: a reset while library.view is taken away says they will see the space once it is given back', async (t) => {
  if (skip(t)) return;
  const who = await addPerson('resetkey', 'Sample Reset Key', 'member', 'SAL');
  await send('admin', 'PATCH', `/users/${who}`, { revoked_permissions: ['library.view'] });
  await send('admin', 'PATCH', `/users/${who}`, { password: 'Password456!' });
  const flag = (await flagsOf('mgr', ids.two)).find((f) => f.kind === 'MEMBER_ACCOUNT_RESET' && f.subject?.id === who);
  assert.equal(flag.facts.uses_library, false);
  assert.match(flag.text, /^Sample Reset Key's password was reset by Sam Example on \d+ \w+\. Sample Reset Key will see this space once they can use the Library again$/);
  const entry = (await get('mgr', `/library/spaces/${ids.two}/activity`)).entries.find((e) => e.action === 'MEMBER_ACCOUNT_RESET' && e.detail.subject_user_id === who);
  assert.equal(entry.detail.uses_library, false);
  await resign('resetkey');
  assert.equal((await call('GET', `/library/spaces/${ids.two}`, { who: 'resetkey' })).status, 403, 'they cannot see it now');
  // with the key, the words stay as they were
  await send('admin', 'PATCH', `/users/${ids.sales}`, { password: 'Password789!' });
  const sales = (await flagsOf('mgr', ids.two)).find((f) => f.kind === 'MEMBER_ACCOUNT_RESET' && f.subject?.id === ids.sales);
  assert.match(sales.text, /\. Ravi Sample can see this space$/);
  assert.equal(sales.facts.uses_library, null);
  await resign('sales');
});

test('preview: someone added as Manages is told every top folder, archived ones too, as someone raised to Manages is', async (t) => {
  if (skip(t)) return;
  const made = await send('sup', 'POST', '/library/spaces', { name: 'Sample Folder rules', audience: 'LIMITED', people: [{ user_id: ids.mgr, role: 'MANAGE' }] }, 201);
  const id = made.space.id;
  await query(
    `INSERT INTO library_folders (space_id, name, position, is_private, created_by) VALUES ($1, 'Sample Open folder', 0, FALSE, $2), ($1, 'Sample Private folder', 1, TRUE, $2)`,
    [id, ids.mgr],
  );
  await query(`INSERT INTO library_folders (space_id, name, position, created_by, archived_at, archived_by) VALUES ($1, 'Sample Old folder', 2, $2, now(), $2)`, [id, ids.mgr]);
  const people = (await get('mgr', `/library/spaces/${id}/people`)).people.map((p) => ({ user_id: p.id, role: p.role }));
  const asManager = await send('mgr', 'POST', `/library/spaces/${id}/people/preview`, { people: [...people, { user_id: ids.other, role: 'MANAGE' }] });
  assert.deepEqual(asManager.folders_for.find((f) => f.user_id === ids.other).folders.map((f) => [f.name, Boolean(f.archived)]),
    [['Sample Open folder', false], ['Sample Private folder', false], ['Sample Old folder', true]]);
  const asViewer = await send('mgr', 'POST', `/library/spaces/${id}/people/preview`, { people: [...people, { user_id: ids.other, role: 'VIEW' }] });
  assert.deepEqual(asViewer.folders_for.find((f) => f.user_id === ids.other).folders.map((f) => f.name), ['Sample Open folder']);
});

test('starters: a new name holding a web address is refused before anything is made, as POST /spaces refuses it', async (t) => {
  if (skip(t)) return;
  const left = (await get('sup', '/library/access')).starters_left.map((s) => s.key);
  assert.ok(left.includes('grants_schemes'));
  const refused = await call('POST', '/library/spaces/starter', { who: 'sup', body: { spaces: [{ key: 'grants_schemes', name: 'Sample https://example.com/x' }] } });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /Leave web addresses out of the name/);
  assert.deepEqual((await get('sup', '/library/access')).starters_left.map((s) => s.key), left, 'nothing was made');
});

test('lists: the people list marks a named super admin; the Owner filter lists owners of documents the caller can see; settings say spaces exist', async (t) => {
  if (skip(t)) return;
  // Ana Sample made the space, so she is on its list, counted apart as the card counts
  const list = await get('mgr', `/library/spaces/${ids.two}/people`);
  assert.deepEqual(list.people.map((p) => [p.full_name, p.super_admin]).sort(), [['Ana Sample', true], ['Priya Sample', false]]);
  assert.ok(list.departments.every((d) => d.people.every((p) => p.super_admin === false)));
  const card = (await get('mgr', '/library/home')).spaces.find((s) => s.id === ids.two);
  const named = list.people.filter((p) => !p.super_admin && p.uses_library !== false).length;
  assert.equal(named, 1, 'Priya Sample alone, as the space page counts her');
  assert.ok(Number.isInteger(card.people_count));

  // the Owner filter: a document in a more private folder names its owner only to those who can see it
  await addPerson('hidowner', 'Sample Hidden Owner', 'member', 'OPS');
  const { rows: [pf] } = await query(`INSERT INTO library_folders (space_id, name, is_private, created_by) VALUES ($1, 'Sample Private notes', TRUE, $2) RETURNING id`, [ids.two, ids.mgr]);
  await addItem({ space: ids.two, title: 'Sample Two desk list', owner: 'sales', url: 'https://docs.google.com/document/d/TWODESKLIST1/edit' });
  await addItem({ space: ids.two, folder: pf.id, title: 'Sample Private note', owner: 'hidowner', url: 'https://docs.google.com/document/d/TWODESKNOTE1/edit' });
  const forSales = (await get('sales', `/library/spaces/${ids.two}`)).owners.map((o) => o.full_name);
  assert.deepEqual(forSales, ['Ravi Sample']);
  assert.deepEqual((await get('mgr', `/library/spaces/${ids.two}`)).owners.map((o) => o.full_name), ['Ravi Sample', 'Sample Hidden Owner']);
  const home = (await get('sales', '/library/home')).owners.map((o) => o.full_name);
  assert.ok(home.includes('Ravi Sample'));
  assert.ok(!home.includes('Sample Hidden Owner'), 'never the owner of a document the caller cannot see');
  assert.ok(!(await get('viewer', '/library/home')).owners.some((o) => o.full_name === 'Ravi Sample'), 'nor of one in a space they cannot see');

  // Settings → Workspace says whether any space exists, so every browser shows the same switch words
  assert.equal((await get('admin', '/workspace/settings')).library_has_spaces, true);
});
