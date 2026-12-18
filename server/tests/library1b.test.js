/**
 * The company library, phase 1b server parts that touch access
 * (docs/LIBRARY_PLAN.md, "From 1b"): more private folders on every surface,
 * the Needs a look reasons worked out when read, Report a problem and its
 * auto-clear, "Sent (recorded)" claims and who reads their recipient, Ask
 * for it and where its notice goes, and Feature.
 *
 * The access matrix:
 *   sup         a super admin (sees every space as Manages)
 *   admin       an admin on no list (holds library.manage, sees only the open space)
 *   mgr         a manager who Manages the Restricted space and the Sales desk
 *   adder       Can add in the Restricted space; on Orchid terms' list
 *   viewA       Can view the Restricted space; on Orchid terms' and Lotus signed's lists
 *   viewB       Can view the Restricted space; on no folder list
 *   leaver      Can view the Restricted space; on Orchid terms' list; switched off near the end
 *   sales       a member in Sales (sees the Sales desk through the department, not the Restricted space)
 *   sales2      another member in Sales
 *   viewer      the viewer role (the open space only)
 *   mktmgr      Manages the open space by name, nothing else
 *   extra       a member given library.manage as an extra (hears Ask for it)
 *   noask       an admin with library.manage taken away (does not hear it)
 *   adminNoView an admin with library.view taken away (does not hear it)
 *   offadmin    an admin who is switched off (does not hear it)
 *   noview      a member with library.view taken away
 * Spaces: open (Everyone), res (Limited, expects Restricted) with Orchid
 * terms (made more private here), Lotus signed inside it, and a data room;
 * dept (Limited, the Sales department can view, expects Within the company).
 *
 * Made-up people and organisations only.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, closePool, pool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { signToken } from '../src/middleware/auth.js';
import { updateSetting } from '../src/services/settings.js';
import { libraryScope } from '../src/services/library/access.js';
import { needsLookReasons } from '../src/services/library/reasons.js';
import { dispatchNotifications, neverRelayed } from '../src/services/googleChat.js';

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
/** The words a refusal shows: a validation refusal's first message, else the error itself. */
const why = (b) => (b.error === 'Validation failed' ? b.details.map((d) => d.message).join('; ') : b.error);
const ok = (res, status = 200) => { assert.equal(res.status, status, JSON.stringify(res.body)); return res.body; };
const skip = (t) => { if (!available) { t.skip('no database'); return true; } return false; };
const get = async (who, p, status = 200) => ok(await call('GET', p, { who }), status);
const send = async (who, method, p, body, status = 200) => ok(await call(method, p, { who, body }), status);
const keep = (name, body) => {
  const trim = (v) => (Array.isArray(v) ? v.slice(0, 1).map(trim) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x)])) : v);
  examples[name] = trim(body);
  return body;
};
/** A status-only answer (204), kept as an example too. */
const keepStatus = (name, res) => { examples[name] = { status: res.status, body: res.body }; return res; };
const gdoc = (id) => `https://docs.google.com/document/d/${id}/edit`;
const qs = (params) => `?${new URLSearchParams(params).toString()}`;
const titles = (rows) => rows.map((r) => r.title);
const names = (rows) => rows.map((r) => r.full_name);
const sorted = (list) => [...list].sort();
const byNumber = (list) => [...list].map(Number).sort((a, b) => a - b);
const folderPut = (who, folderId, body, status = 200) => send(who, 'PUT', `/library/folders/${folderId}/people`, body, status);
const folderPreview = (who, folderId, body, status = 200) => send(who, 'POST', `/library/folders/${folderId}/people/preview`, body, status);
const needsLook = (who, spaceId, extra = '') => get(who, `/library/spaces/${spaceId}/needs-look${extra}`);
const openRows = async (folderId) => (await query('SELECT user_id FROM library_folder_access WHERE folder_id = $1 AND ended_at IS NULL ORDER BY user_id', [folderId])).rows.map((r) => r.user_id);
const userRow = async (key) => (await query('SELECT * FROM users WHERE id = $1', [ids[key]])).rows[0];
const scopeOf = async (key) => libraryScope(await userRow(key));
const activityText = async () => (await query('SELECT action, detail::text AS detail FROM library_activity ORDER BY id')).rows;

const PEOPLE = [
  // key, name, role, department, revoked, extra
  ['sup', 'Ana Sample', 'super_admin', 'OPS'],
  ['admin', 'Sam Example', 'admin', 'OPS'],
  ['mgr', 'Priya Sample', 'manager', 'OPS'],
  ['adder', 'Ravi Example', 'member', 'OPS'],
  ['viewA', 'Ana Example', 'member', 'OPS'],
  ['viewB', 'Meera Sample', 'member', 'OPS'],
  ['leaver', 'Sam Sample', 'member', 'OPS'],
  ['sales', 'Ravi Sample', 'member', 'SAL'],
  ['sales2', 'Isha Sample', 'member', 'SAL'],
  ['viewer', 'Priya Example', 'viewer', 'OPS'],
  ['mktmgr', 'Sam Demo Example', 'member', 'OPS'],
  ['extra', 'Meera Demo Example', 'member', 'OPS', [], ['library.manage']],
  ['noask', 'Priya Demo Example', 'admin', 'OPS', ['library.manage']],
  ['adminNoView', 'Meera Example', 'admin', 'OPS', ['library.view']],
  ['offadmin', 'Ravi Demo Example', 'admin', 'OPS'],
  ['noview', 'Ana Demo Example', 'member', 'OPS', ['library.view']],
];

/**
 * A document and its first version, by raw SQL so its dates can be set:
 * expires (days from today), age (days since it was added), versionAge.
 */
async function addItem({
  space, folder = null, title, owner = null, creator = 'mgr', fileId, sharing = 'UNKNOWN', kind = 'OTHER', status = 'CURRENT',
  expires = null, age = 0, versionAge = null, archived = false,
}) {
  const { rows: [item] } = await query(
    `INSERT INTO library_items (space_id, folder_id, title, kind, status, owner_user_id, created_by, source_sharing, expires_on, created_at, updated_at, archived_at, archived_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $9::int IS NULL THEN NULL ELSE CURRENT_DATE + $9::int END,
             now() - make_interval(days => $10::int), now() - make_interval(days => $10::int),
             CASE WHEN $11::boolean THEN now() ELSE NULL END, CASE WHEN $11::boolean THEN $7::int ELSE NULL END)
     RETURNING id`,
    [space, folder, title, kind, status, owner && ids[owner], ids[creator], sharing, expires, age, archived],
  );
  await query(
    `INSERT INTO library_versions (item_id, version_no, label, url, link_type, match_key, added_by, added_at)
     VALUES ($1, 1, 'v1', $2, 'GOOGLE_DOC', $3, $4, now() - make_interval(days => $5::int))`,
    [item.id, gdoc(fileId), `google:${fileId}`, ids[creator], versionAge ?? age],
  );
  return item.id;
}
const versionOf = async (itemId, no = 1) => (await query('SELECT id FROM library_versions WHERE item_id = $1 AND version_no = $2', [itemId, no])).rows[0].id;

before(async () => {
  assert.match(config.db.schema, /^taskflow_test/);
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('OPS', 'Sample Operations', '#0a7', 1), ('SAL', 'Sample Sales', '#a50', 2)`);
  for (const r of (await query('SELECT id, key FROM departments')).rows) ids[r.key] = r.id;
  const password = await hashPassword('Password123!');
  let phone = 9800000301;
  for (const [key, full, role, dept, revoked = [], extra = []] of PEOPLE) {
    const { rows: [u] } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password, revoked_permissions, extra_permissions, phone)
       VALUES ($1, $2, $3, $4, $5, FALSE, $6, $7, $8) RETURNING *`,
      [full, `${key.toLowerCase()}.lib1b@example.com`, password, role, ids[dept], revoked, extra, String(phone)],
    );
    phone += 1;
    ids[key] = u.id;
    await query('INSERT INTO employee_work_profiles (user_id, attendance_required) VALUES ($1, FALSE)', [u.id]);
    tokens[key] = signToken(u);
  }
  await updateSetting('library', { enabled: true }, ids.sup);
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });

  ids.open = (await send('sup', 'POST', '/library/spaces', {
    name: 'Sample Brand kit', audience: 'EVERYONE', expected_sharing: 'ANYONE_WITH_LINK', people: [{ user_id: ids.mktmgr, role: 'MANAGE' }],
  }, 201)).space.id;
  ids.res = (await send('sup', 'POST', '/library/spaces', {
    name: 'Example Capital papers', audience: 'LIMITED', expected_sharing: 'RESTRICTED',
    people: [
      { user_id: ids.mgr, role: 'MANAGE' }, { user_id: ids.adder, role: 'ADD' }, { user_id: ids.viewA, role: 'VIEW' },
      { user_id: ids.viewB, role: 'VIEW' }, { user_id: ids.leaver, role: 'VIEW' },
    ],
  }, 201)).space.id;
  ids.dept = (await send('sup', 'POST', '/library/spaces', {
    name: 'Sample Sales desk', audience: 'LIMITED', expected_sharing: 'DOMAIN',
    people: [{ user_id: ids.mgr, role: 'MANAGE' }], departments: [{ department_id: ids.SAL, role: 'VIEW' }],
  }, 201)).space.id;
  ids.fTerms = (await send('mgr', 'POST', '/library/folders', { space_id: ids.res, name: 'Sample Orchid terms' }, 201)).folder.id;
  ids.fSigned = (await send('mgr', 'POST', '/library/folders', { space_id: ids.res, parent_id: ids.fTerms, name: 'Sample Lotus signed' }, 201)).folder.id;
  ids.fData = (await send('mgr', 'POST', '/library/folders', { space_id: ids.res, name: 'Sample data room' }, 201)).folder.id;

  ids.dTerm = await addItem({ space: ids.res, folder: ids.fTerms, title: 'Sample Example term sheet', owner: 'adder', creator: 'adder', fileId: '1TermSheetAbCdEf' });
  ids.dSecret = await addItem({ space: ids.res, folder: ids.fTerms, title: 'Sample Example side letter', owner: 'viewB', fileId: '1SideLetterAbCdE' });
  ids.dSigned = await addItem({ space: ids.res, folder: ids.fSigned, title: 'Sample Example signed copy', owner: 'viewA', fileId: '1SignedCopyAbCdE' });
  ids.dData = await addItem({ space: ids.res, folder: ids.fData, title: 'Sample Example data pack', owner: 'viewB', fileId: '1DataPackAbCdEfG' });
  ids.dTop = await addItem({ space: ids.res, title: 'Sample Example overview', owner: 'mgr', fileId: '1OverviewAbCdEfG' });
  ids.dOpen = await addItem({ space: ids.open, title: 'Sample Example brand deck', owner: 'mktmgr', creator: 'mktmgr', fileId: '1BrandDeckAbCdEf' });
  ids.dDept = await addItem({ space: ids.dept, title: 'Sample Example proposal', owner: 'mgr', fileId: '1ProposalAbCdEfG', sharing: 'ANYONE_WITH_LINK' });
  // Meera Sample starred the term sheet and opened it today, before the folder was made more private
  await query('INSERT INTO library_stars (user_id, item_id) VALUES ($1, $2), ($1, $3)', [ids.viewB, ids.dTerm, ids.dData]);
  await query('INSERT INTO library_opens (item_id, user_id, day, opens) VALUES ($1, $2, CURRENT_DATE, 2), ($3, $2, CURRENT_DATE, 1)', [ids.dTerm, ids.viewB, ids.dData]);
  // switched off before the Library existed for them (raw SQL: no hook)
  await query('UPDATE users SET is_active = FALSE WHERE id = $1', [ids.offadmin]);
});

after(async () => {
  if (EXAMPLE_FILE && Object.keys(examples).length) await fs.writeFile(EXAMPLE_FILE, JSON.stringify(examples, null, 2));
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

// ---------------------------------------------------------------- more private folders

test('private: before a folder is more private everyone in the space sees it; its people page lists the space', async (t) => {
  if (skip(t)) return;
  const space = await get('viewB', `/library/spaces/${ids.res}`);
  const terms = space.folders.find((f) => f.id === ids.fTerms);
  assert.equal(terms.is_private, false);
  assert.equal(terms.people_count, null, 'a count only for more private folders');
  assert.equal(space.needs_look_reasons, null, 'Needs a look is for the managers');
  const home = await get('viewB', '/library/home');
  assert.ok(home.starred.some((r) => r.id === ids.dTerm));
  assert.ok(home.recent.some((r) => r.id === ids.dTerm));
  const page = keep('GET /folders/:id/people (not more private)', await get('viewB', `/library/folders/${ids.fTerms}/people`));
  assert.equal(page.is_private, false);
  assert.equal(page.people, null, 'the folder\'s own list is for the managers');
  assert.deepEqual(names(page.effective), ['Ana Example', 'Meera Sample', 'Priya Sample', 'Ravi Example', 'Sam Sample']);
  assert.deepEqual(page.managers, [{ id: ids.mgr, full_name: 'Priya Sample' }]);
  assert.equal(page.super_admins, 1);
});

test('private: making a folder more private only narrows; the preview gives the numbers the change gives; it saves at once', async (t) => {
  if (skip(t)) return;
  const body = { is_private: true, people: [ids.adder, ids.viewA, { user_id: ids.leaver }] };
  const preview = keep('POST /folders/:id/people/preview', await folderPreview('mgr', ids.fTerms, body));
  assert.equal(preview.is_private, true);
  assert.equal(preview.adds, 0);
  assert.equal(preview.removes, 1);
  assert.deepEqual(preview.sample_adds, []);
  assert.deepEqual(preview.sample_removes, ['Meera Sample']);
  assert.equal(preview.documents, 0, 'nobody new reaches anything');
  assert.deepEqual(names(preview.effective), ['Ana Example', 'Priya Sample', 'Ravi Example', 'Sam Sample']);
  assert.deepEqual(preview.managers, [{ id: ids.mgr, full_name: 'Priya Sample' }]);
  assert.equal(preview.super_admins, 1);
  assert.equal((await query('SELECT is_private FROM library_folders WHERE id = $1', [ids.fTerms])).rows[0].is_private, false, 'a preview saves nothing');
  assert.deepEqual(await openRows(ids.fTerms), []);

  const done = keep('PUT /folders/:id/people', await folderPut('mgr', ids.fTerms, body));
  assert.deepEqual(done.change, { adds: preview.adds, removes: preview.removes, sample_removes: preview.sample_removes }, 'preview = change');
  assert.equal(done.folder.is_private, true);
  assert.equal(done.folder.people_count, 4, 'managers counted, super admins apart');
  assert.equal(done.people.is_private, true);
  assert.equal(done.people.count, 4);
  assert.deepEqual(done.people.people.map((p) => [p.full_name, p.can_see]), [['Ana Example', true], ['Ravi Example', true], ['Sam Sample', true]]);
  assert.deepEqual(await openRows(ids.fTerms), byNumber([ids.adder, ids.viewA, ids.leaver]));
  // the history: ids only, never a name
  const { rows: [entry] } = await query(`SELECT * FROM library_activity WHERE action = 'FOLDER_PEOPLE_CHANGED' AND folder_id = $1 ORDER BY id DESC LIMIT 1`, [ids.fTerms]);
  assert.deepEqual(entry.detail.private, { from: false, to: true });
  assert.deepEqual(sorted(entry.detail.added.map((a) => a.user_id)), sorted([ids.adder, ids.viewA, ids.leaver]));
  assert.equal(entry.detail.lost, 1);
  assert.equal(entry.detail.widened, false);
  assert.ok(!/Sample|Example|Orchid/.test(JSON.stringify(entry.detail)), 'no names in the history');
  // the space's history reads it out for the managers, with the people named now
  const history = await get('mgr', `/library/spaces/${ids.res}/activity`);
  const line = history.entries.find((e) => e.action === 'FOLDER_PEOPLE_CHANGED');
  assert.equal(line.folder.name, 'Sample Orchid terms');
  assert.equal(line.people[ids.viewA], 'Ana Example');
});

test('private: a more private folder is hidden on every surface from someone in the space but not on its list', async (t) => {
  if (skip(t)) return;
  // the space page: neither the folder nor the folder inside it, and no counts that include them
  const page = await get('viewB', `/library/spaces/${ids.res}`);
  assert.deepEqual(page.folders.map((f) => f.name), ['Sample data room']);
  assert.ok(!JSON.stringify(page).includes('Orchid') && !JSON.stringify(page).includes('Lotus'));
  const mine = await get('mgr', `/library/spaces/${ids.res}`);
  const terms = mine.folders.find((f) => f.id === ids.fTerms);
  assert.deepEqual([terms.is_private, terms.people_count, terms.item_count], [true, 4, 2]);
  assert.equal(mine.folders.find((f) => f.id === ids.fSigned).people_count, null);
  keep('GET /spaces/:id (folders with people_count)', { ...mine, folders: [terms] });
  // the space's card counts only what the person can see
  const card = (await get('viewB', '/library/home')).spaces.find((s) => s.id === ids.res);
  const mgrCard = (await get('mgr', '/library/home')).spaces.find((s) => s.id === ids.res);
  assert.deepEqual([card.item_count, mgrCard.item_count], [2, 5]);
  // the folder page and its list
  assert.deepEqual(await get('viewB', `/library/items${qs({ folder_id: ids.fTerms })}`, 404), NOT_FOUND);
  assert.deepEqual(await get('viewB', `/library/items${qs({ folder_id: ids.fSigned })}`, 404), NOT_FOUND);
  assert.deepEqual(await get('viewB', `/library/folders/${ids.fTerms}/people`, 404), NOT_FOUND);
  const all = await get('viewB', `/library/items${qs({ space_id: ids.res, within: '1' })}`);
  assert.deepEqual(sorted(titles(all.items)), ['Sample Example data pack', 'Sample Example overview']);
  assert.equal(all.total, 2);
  // search: the folder's name never makes a result, nor do the documents in it
  for (const q of ['Orchid', 'Lotus', 'term sheet', 'side letter']) {
    const found = await get('viewB', `/library/search${qs({ q })}`);
    assert.deepEqual([found.folders, found.items, found.total], [[], [], 0], q);
  }
  const hers = await get('viewA', `/library/search${qs({ q: 'Orchid' })}`);
  assert.deepEqual(hers.folders.map((f) => f.id), [ids.fTerms]);
  // starred and Recent
  const home = await get('viewB', '/library/home');
  assert.deepEqual(home.starred.map((r) => r.id), [ids.dData]);
  assert.deepEqual(home.recent.map((r) => r.id), [ids.dData]);
  // the document: exactly the answer for a number never used, on every route
  for (const [method, p, body] of [
    ['GET', `/library/items/${ids.dTerm}`], ['GET', `/library/items/${NEVER}`], ['GET', `/library/items/${ids.dSigned}`],
    ['GET', `/library/items/${ids.dSecret}/activity`], ['GET', `/library/items/${ids.dTerm}/claims`],
    ['POST', `/library/items/${ids.dTerm}/claims`, { channel: 'EMAIL' }], ['POST', `/library/items/${ids.dTerm}/report`, { reason: 'DOESNT_OPEN' }],
    ['PUT', `/library/items/${ids.dTerm}/feature`, { featured: true }], ['POST', `/library/items/${ids.dTerm}/used`, { action: 'OPEN' }],
    ['PUT', `/library/folders/${ids.fTerms}/people`, { is_private: false, people: [] }], ['POST', `/library/folders/${ids.fTerms}/people/preview`, { is_private: false }],
  ]) {
    const r = await call(method, p, { who: 'viewB', body });
    assert.equal(r.status, 404, `${method} ${p}`);
    assert.deepEqual(r.body, NOT_FOUND, `${method} ${p}`);
  }
  // Meera Sample is the side letter's owner and still cannot open it or read its history
  assert.deepEqual(await get('viewB', `/library/items/${ids.dSecret}`, 404), NOT_FOUND);
});

test('private: adding someone widens: 409 WIDENS_ACCESS until confirm_widen, with the preview\'s numbers; a name taken off ends and keeps its row', async (t) => {
  if (skip(t)) return;
  const wider = { is_private: true, people: [ids.adder, ids.viewA, ids.leaver, ids.viewB] };
  const preview = await folderPreview('mgr', ids.fTerms, wider);
  assert.deepEqual([preview.adds, preview.removes, preview.sample_adds, preview.documents], [1, 0, ['Meera Sample'], 3]);
  const refused = keep('PUT /folders/:id/people 409 WIDENS_ACCESS', await folderPut('mgr', ids.fTerms, wider, 409));
  assert.equal(refused.details.code, 'WIDENS_ACCESS');
  assert.equal(refused.details.adds, preview.adds);
  assert.equal(refused.details.documents, preview.documents);
  assert.deepEqual(refused.details.sample, ['Meera Sample']);
  assert.match(refused.error, /1 more person/);
  assert.deepEqual(await openRows(ids.fTerms), byNumber([ids.adder, ids.viewA, ids.leaver]), 'nothing saved');
  const done = await folderPut('mgr', ids.fTerms, { ...wider, confirm_widen: true });
  assert.equal(done.change.adds, 1);
  assert.equal((await get('viewB', `/library/items/${ids.dTerm}`)).item.id, ids.dTerm, 'she sees it now');
  // taken off again: narrowing needs no confirmation; her row is ended, not deleted
  const narrowed = await folderPut('mgr', ids.fTerms, { is_private: true, people: [ids.adder, ids.viewA, ids.leaver] });
  assert.deepEqual([narrowed.change.adds, narrowed.change.removes], [0, 1]);
  const { rows } = await query('SELECT ended_at, ended_by, end_reason FROM library_folder_access WHERE folder_id = $1 AND user_id = $2', [ids.fTerms, ids.viewB]);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].ended_at);
  assert.deepEqual([rows[0].ended_by, rows[0].end_reason], [ids.mgr, 'BY_MANAGER']);
  assert.deepEqual(await get('viewB', `/library/items/${ids.dTerm}`, 404), NOT_FOUND);
  // sending the same list again changes nothing and records nothing
  const before = (await query('SELECT COUNT(*)::int AS n FROM library_activity')).rows[0].n;
  const same = await folderPut('mgr', ids.fTerms, { is_private: true, people: [ids.leaver, ids.adder, ids.viewA] });
  assert.deepEqual([same.change.adds, same.change.removes], [0, 0]);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM library_activity')).rows[0].n, before);
  // turning More private off widens too, and takes an empty list
  const bad = keep('PUT /folders/:id/people 400 (not private with people)', await folderPut('mgr', ids.fTerms, { is_private: false, people: [ids.adder] }, 400));
  assert.match(bad.error, /Leave the list empty to turn More private off/);
  const off = await folderPreview('mgr', ids.fTerms, { is_private: false });
  assert.deepEqual([off.adds, off.sample_adds, off.documents], [1, ['Meera Sample'], 3]);
  assert.equal((await folderPut('mgr', ids.fTerms, { is_private: false, people: [] }, 409)).details.adds, 1);
  assert.equal((await query('SELECT is_private FROM library_folders WHERE id = $1', [ids.fTerms])).rows[0].is_private, true, 'still more private');
  // every history line about the folder's list holds ids only
  for (const r of (await query(`SELECT detail::text AS d FROM library_activity WHERE action = 'FOLDER_PEOPLE_CHANGED'`)).rows) {
    assert.ok(!/Sample|Example|Orchid|:\/\//.test(r.d), r.d);
  }
});

test('private: named people only, picked from those who can see the space; managers only; hidden from everyone else', async (t) => {
  if (skip(t)) return;
  const dept = keep('PUT /folders/:id/people 400 NAMED_PEOPLE_ONLY', await folderPut('mgr', ids.fTerms, {
    is_private: true, people: [ids.adder], departments: [{ department_id: ids.OPS, role: 'VIEW' }],
  }, 400));
  assert.equal(dept.details.code, 'NAMED_PEOPLE_ONLY');
  assert.match(dept.error, /named people only, never a department/);
  const outside = keep('PUT /folders/:id/people 400 (not in the space)', await folderPut('mgr', ids.fTerms, { is_private: true, people: [ids.adder, ids.viewA, ids.leaver, ids.sales] }, 400));
  assert.equal(outside.error, "Ravi Sample isn't in this space. Add them to the space first, then to this folder.");
  const off = keep('PUT /folders/:id/people 400 (switched off)', await folderPut('mgr', ids.fTerms, { is_private: true, people: [ids.adder, ids.offadmin] }, 400));
  assert.equal(off.error, 'Ravi Demo Example is switched off. Switch them on from the Team page first.');
  const unknown = keep('PUT /folders/:id/people 400 (not on the team)', await folderPut('mgr', ids.fTerms, { is_private: true, people: [ids.adder, NEVER] }, 400));
  assert.equal(unknown.error, 'Choose people who are on the team');
  // someone who cannot use the Library is not in the space either
  assert.match((await folderPut('mgr', ids.fTerms, { is_private: true, people: [ids.noview] }, 400)).error, /isn't in this space/);
  assert.match((await folderPreview('mgr', ids.fTerms, { is_private: true, people: [ids.sales] }, 400)).error, /isn't in this space/, 'the preview checks the same');
  assert.match(why(keep('PUT /folders/:id/people 400 (validation)', await folderPut('mgr', ids.fTerms, { people: [] }, 400))), /Say whether the folder is more private/);
  // Can add and Can view people may read the effective list, never change it
  const notManager = keep('PUT /folders/:id/people 403', await folderPut('adder', ids.fTerms, { is_private: false, people: [] }, 403));
  assert.equal(notManager.error, "Only the space's managers can make a folder more private or change its list");
  assert.equal(keep('POST /folders/:id/people/preview 403', await folderPreview('viewA', ids.fTerms, { is_private: false }, 403)).error, notManager.error);
  const page = keep('GET /folders/:id/people', await get('viewA', `/library/folders/${ids.fTerms}/people`));
  assert.equal(page.people, null);
  assert.deepEqual(names(page.effective), ['Ana Example', 'Priya Sample', 'Ravi Example', 'Sam Sample']);
  const mgrPage = keep('GET /folders/:id/people (a manager)', await get('mgr', `/library/folders/${ids.fTerms}/people`));
  assert.deepEqual(names(mgrPage.people), ['Ana Example', 'Ravi Example', 'Sam Sample']);
  // library.manage never opens a space; the open space's manager sees nothing here
  for (const who of ['admin', 'mktmgr', 'sales', 'viewer']) {
    assert.deepEqual(await folderPut(who, ids.fTerms, { is_private: false, people: [] }, 404), NOT_FOUND, who);
    assert.deepEqual(keep('GET /folders/:id/people 404', await get(who, `/library/folders/${ids.fTerms}/people`, 404)), NOT_FOUND, who);
  }
  // without library.view the whole Library is closed, before anything is looked up
  assert.equal((await folderPut('noview', ids.fTerms, { is_private: false, people: [] }, 403)).error, 'Requires permission: library.view');
  // super admins manage every space
  assert.equal((await folderPreview('sup', ids.fTerms, { is_private: true, people: [ids.adder, ids.viewA, ids.leaver] })).adds, 0);
});

test('private: nested folders: the one below takes only people on the list above; taken off above, they lose both and keep the row below', async (t) => {
  if (skip(t)) return;
  const refused = keep('PUT /folders/:id/people 400 (not on the list above)', await folderPut('mgr', ids.fSigned, { is_private: true, people: [ids.viewA, ids.viewB] }, 400));
  assert.equal(refused.error, "Meera Sample isn't on the list of Sample Orchid terms, the more private folder above this one. Add them there first.");
  const done = await folderPut('mgr', ids.fSigned, { is_private: true, people: [ids.viewA] });
  assert.deepEqual([done.change.adds, done.change.removes, sorted(done.change.sample_removes)], [0, 2, ['Ravi Example', 'Sam Sample']]);
  assert.equal(done.folder.people_count, 2);
  // Ravi Example sees the folder above with nothing inside it that he cannot see
  const page = await get('adder', `/library/spaces/${ids.res}`);
  const terms = page.folders.find((f) => f.id === ids.fTerms);
  assert.deepEqual([terms.folder_count, terms.item_count], [0, 2]);
  assert.ok(!page.folders.some((f) => f.id === ids.fSigned));
  assert.deepEqual(await get('adder', `/library/items/${ids.dSigned}`, 404), NOT_FOUND);
  assert.deepEqual((await get('adder', `/library/search${qs({ q: 'Lotus' })}`)).folders, []);
  const sub = await get('adder', `/library/items${qs({ folder_id: ids.fTerms, within: '1' })}`);
  assert.deepEqual(sorted(titles(sub.items)), ['Sample Example side letter', 'Sample Example term sheet']);
  // Ana Example's people page for the folder below names the more private folder above
  const hers = await get('viewA', `/library/folders/${ids.fSigned}/people`);
  assert.deepEqual(hers.private_above, [{ id: ids.fTerms, name: 'Sample Orchid terms' }]);
  assert.deepEqual(names(hers.effective), ['Ana Example', 'Priya Sample']);
  // taken off the list above: she loses both; her row below stays, and the managers see she cannot use it
  const preview = await folderPreview('mgr', ids.fTerms, { is_private: true, people: [ids.adder, ids.leaver] });
  assert.deepEqual([preview.adds, preview.removes, preview.sample_removes], [0, 1, ['Ana Example']]);
  const narrowed = await folderPut('mgr', ids.fTerms, { is_private: true, people: [ids.adder, ids.leaver] });
  assert.equal(narrowed.change.removes, preview.removes);
  assert.deepEqual(await get('viewA', `/library/items${qs({ folder_id: ids.fSigned })}`, 404), NOT_FOUND);
  assert.deepEqual(await openRows(ids.fSigned), [ids.viewA]);
  const below = await get('mgr', `/library/folders/${ids.fSigned}/people`);
  assert.deepEqual(below.people.map((p) => [p.full_name, p.can_see]), [['Ana Example', false]]);
  assert.deepEqual(names(below.effective), ['Priya Sample']);
  // and the list below may be sent back unchanged while she is off the list above
  assert.equal((await folderPut('mgr', ids.fSigned, { is_private: true, people: [ids.viewA] })).change.adds, 0);
  // back on the list above: she reaches both again, which widens
  const back = { is_private: true, people: [ids.adder, ids.leaver, ids.viewA] };
  const again = await folderPreview('mgr', ids.fTerms, back);
  assert.deepEqual([again.adds, again.documents], [1, 3]);
  assert.equal((await folderPut('mgr', ids.fTerms, back, 409)).details.adds, 1);
  assert.equal((await folderPut('mgr', ids.fTerms, { ...back, confirm_widen: true })).change.adds, again.adds);
  assert.equal((await get('viewA', `/library/items/${ids.dSigned}`)).item.id, ids.dSigned);
});

test('private: move previews count the folder\'s list; a move out of it widens; the history says "a place you can\'t see"', async (t) => {
  if (skip(t)) return;
  // into the folder below: three people lose the data pack
  const into = await send('mgr', 'POST', '/library/items/move/preview', { item_ids: [ids.dData], space_id: ids.res, folder_id: ids.fSigned });
  assert.deepEqual([into.adds, into.removes, sorted(into.sample_removes)], [0, 3, ['Meera Sample', 'Ravi Example', 'Sam Sample']]);
  // out of Orchid terms to the data room: Meera Sample (the owner) gains it
  const out = await send('mgr', 'POST', '/library/items/move/preview', { item_ids: [ids.dSecret], space_id: ids.res, folder_id: ids.fData });
  assert.deepEqual([out.adds, out.removes, out.sample_adds, out.widening], [1, 0, ['Meera Sample'], 1]);
  assert.equal((await send('mgr', 'POST', '/library/items/move', { item_ids: [ids.dSecret], space_id: ids.res, folder_id: ids.fData }, 409)).details.adds, 1);
  // Ravi Example can add in the space and sees Orchid terms, but moving out of it widens: a manager must
  assert.equal((await send('adder', 'POST', '/library/items/move', { item_ids: [ids.dTerm], space_id: ids.res, folder_id: ids.fData, confirm_widen: true }, 403)).details.code, 'NEEDS_MANAGER');
  const moved = await send('mgr', 'POST', '/library/items/move', { item_ids: [ids.dSecret], space_id: ids.res, folder_id: ids.fData, confirm_widen: true });
  assert.equal(moved.change.adds, out.adds, 'preview = change');
  // the owner now sees it, and its history names the folder it came from only as a place she can't see
  const history = await get('viewB', `/library/items/${ids.dSecret}/activity`);
  const line = history.entries.find((e) => e.action === 'ITEM_MOVED');
  assert.deepEqual(line.detail.from_folder, { id: null, name: "a place you can't see" });
  assert.match(line.text, /a place you can't see/);
  assert.ok(!JSON.stringify(history).includes('Orchid'));
  keep('GET /items/:id/activity (a place you can\'t see)', { entries: [line] });
  const theirs = await get('mgr', `/library/items/${ids.dSecret}/activity`);
  assert.equal(theirs.entries.find((e) => e.action === 'ITEM_MOVED').detail.from_folder.name, 'Sample Orchid terms');
});

test('private: the same file elsewhere: never "already here" or a Needs a look item for someone who cannot see the private copy', async (t) => {
  if (skip(t)) return;
  const url = gdoc('1TermSheetAbCdEf');
  // the open space's manager is not in the Restricted space at all
  assert.deepEqual((await send('mktmgr', 'POST', '/library/items/check-url', { url })).matches, []);
  // Meera Sample is in the space but not on Orchid terms' list
  assert.deepEqual((await send('viewB', 'POST', '/library/items/check-url', { url })).matches, []);
  assert.deepEqual((await send('adder', 'POST', '/library/items/check-url', { url })).matches.map((m) => m.id), [ids.dTerm]);
  const added = await send('mktmgr', 'POST', '/library/items', { space_id: ids.open, title: 'Sample Example term sheet copy', url }, 201);
  ids.dCopy = added.item.id;
  assert.ok(!JSON.stringify(added).includes('Orchid'));
  // the narrower copy's space hears of it; the open space's manager hears nothing
  const flags = (await needsLook('mgr', ids.res)).flags.filter((f) => f.kind === 'SAME_FILE_WIDER');
  assert.deepEqual(flags.map((f) => [f.item.id, f.other_item.id]), [[ids.dTerm, ids.dCopy]]);
  assert.deepEqual((await needsLook('mktmgr', ids.open)).flags, []);
  // Meera Sample now sees the open copy only
  assert.deepEqual((await send('viewB', 'POST', '/library/items/check-url', { url })).matches.map((m) => m.id), [ids.dCopy]);
});

// ---------------------------------------------------------------- Needs a look, the reasons

test('reasons: worked out when read, for the managers, only for documents they can see; each clears when the data does', async (t) => {
  if (skip(t)) return;
  ids.rWide = await addItem({ space: ids.res, title: 'Sample wide deck', fileId: '1ReasonWideAbCdE', sharing: 'ANYONE_WITH_LINK' });
  ids.rPast = await addItem({ space: ids.res, title: 'Sample Example trademark', kind: 'TRADEMARK', fileId: '1ReasonPastAbCdE', expires: -30, age: 90, versionAge: 60 });
  ids.rRenewed = await addItem({ space: ids.res, title: 'Sample renewed trademark', kind: 'TRADEMARK', fileId: '1ReasonRenewAbCd', expires: -30, age: 90, versionAge: 5 });
  // saved only after it ended: the link it was saved with is not a newer version
  ids.rLate = await addItem({ space: ids.res, title: 'Sample saved late trademark', kind: 'TRADEMARK', fileId: '1ReasonLateAbCdE', expires: -30, age: 5 });
  ids.rFuture = await addItem({ space: ids.res, title: 'Sample future trademark', kind: 'TRADEMARK', fileId: '1ReasonFutureAbC', expires: 30 });
  ids.rOwnerOff = await addItem({ space: ids.res, folder: ids.fData, title: 'Sample orphan sheet', owner: 'offadmin', fileId: '1ReasonOwnerOffA' });
  ids.rHidden = await addItem({ space: ids.res, folder: ids.fSigned, title: 'Sample hidden notes', owner: 'adder', fileId: '1ReasonHiddenAbC', sharing: 'DOMAIN' });
  ids.rDraft = await addItem({ space: ids.res, title: 'Sample old draft', status: 'DRAFT', fileId: '1ReasonDraftAbCd', age: 70 });
  ids.rNewDraft = await addItem({ space: ids.res, title: 'Sample new draft', status: 'DRAFT', fileId: '1ReasonNewDraftA', age: 10 });
  ids.rArchived = await addItem({ space: ids.res, title: 'Sample archived deck', fileId: '1ReasonArchivedA', sharing: 'ANYONE_WITH_LINK', archived: true, age: 90, status: 'DRAFT' });

  const look = keep('GET /spaces/:id/needs-look (reasons)', await needsLook('mgr', ids.res));
  const by = (code) => look.reasons.filter((r) => r.code === code).map((r) => r.item?.id);
  assert.deepEqual(sorted(by('WIDER_AT_GOOGLE')), sorted([ids.rWide, ids.rHidden]));
  assert.deepEqual(by('PAST_END_DATE'), [ids.rPast, ids.rLate]);
  assert.deepEqual(by('OWNER_SWITCHED_OFF'), [ids.rOwnerOff]);
  assert.deepEqual(by('OWNER_CANNOT_SEE'), [ids.rHidden], 'Ravi Example is not on Lotus signed\'s list');
  assert.deepEqual(by('OLD_DRAFT'), [ids.rDraft]);
  assert.deepEqual(by('DEPARTMENT_SWITCHED_OFF'), []);
  assert.ok(!look.reasons.some((r) => [ids.rRenewed, ids.rFuture, ids.rNewDraft, ids.rArchived, ids.dDept].includes(r.item?.id)));
  const past = look.reasons.find((r) => r.code === 'PAST_END_DATE');
  assert.equal(past.facts.label, 'Valid until');
  assert.ok(past.facts.days_past >= 29 && past.facts.days_past <= 31, String(past.facts.days_past));
  assert.match(past.text, /^Past its end date \(Valid until .+\), with no newer version$/);
  assert.deepEqual(past.actions, ['NEW_VERSION', 'EDIT', 'ARCHIVE']);
  const wide = look.reasons.find((r) => r.code === 'WIDER_AT_GOOGLE' && r.item.id === ids.rWide);
  assert.deepEqual(wide.facts, { sharing: 'ANYONE_WITH_LINK', expected: 'RESTRICTED' });
  assert.equal(wide.text, 'Recorded as Anyone with the link at Google or Canva; this space expects Restricted');
  assert.deepEqual(look.reasons.find((r) => r.code === 'OWNER_SWITCHED_OFF').facts.owner, { id: ids.offadmin, full_name: 'Ravi Demo Example' });
  const draft = look.reasons.find((r) => r.code === 'OLD_DRAFT');
  assert.ok(draft.facts.days >= 69 && draft.facts.days <= 71, String(draft.facts.days));
  // the space page carries the count, for the managers only
  assert.equal((await get('mgr', `/library/spaces/${ids.res}`)).needs_look_reasons, look.reasons.length);
  assert.equal((await get('sup', `/library/spaces/${ids.res}`)).needs_look_reasons, look.reasons.length);
  assert.equal((await get('viewA', `/library/spaces/${ids.res}`)).needs_look_reasons, null);
  assert.match(keep('GET /spaces/:id/needs-look 403', await get('viewA', `/library/spaces/${ids.res}/needs-look`, 403)).error, /managers/);
  assert.deepEqual((await needsLook('mgr', ids.res, '?resolved=1')).reasons, [], 'reasons are never resolved');
  // only documents the reader can see: the same manager without Lotus signed in their scope gets nothing about it
  const scope = await scopeOf('mgr');
  const narrower = { ...scope, folders: new Map([...scope.folders].filter(([id]) => id !== ids.fSigned)), folderIds: scope.folderIds.filter((id) => id !== ids.fSigned) };
  const fewer = await needsLookReasons(narrower, ids.res);
  assert.ok(!fewer.some((r) => r.item?.id === ids.rHidden));
  assert.equal(fewer.length, look.reasons.length - 2);
  assert.deepEqual(await needsLookReasons(await scopeOf('viewA'), ids.res), [], 'nothing for someone who does not manage the space');
  assert.deepEqual(await needsLookReasons(await scopeOf('admin'), ids.res), []);
  // another space's reasons stay there
  assert.deepEqual((await needsLook('mgr', ids.dept)).reasons.map((r) => [r.code, r.item.id]), [['WIDER_AT_GOOGLE', ids.dDept]]);

  // each clears when the data changes: "Give to…", the sharing recorded again, a new version, made Current
  await send('mgr', 'PATCH', `/library/items/${ids.rHidden}`, { owner_user_id: ids.viewA });
  await send('mgr', 'PUT', `/library/items/${ids.rWide}/sharing`, { source_sharing: 'RESTRICTED' });
  await send('mgr', 'POST', `/library/items/${ids.rPast}/versions`, { url: gdoc('1ReasonPastV2AbC') }, 201);
  await send('mgr', 'POST', `/library/items/${ids.rLate}/versions`, { url: gdoc('1ReasonLateV2AbC') }, 201);
  await send('mgr', 'PATCH', `/library/items/${ids.rDraft}`, { status: 'CURRENT' });
  await send('mgr', 'PATCH', `/library/items/${ids.rOwnerOff}`, { owner_user_id: ids.viewB });
  const after = await needsLook('mgr', ids.res);
  assert.deepEqual(after.reasons.map((r) => [r.code, r.item?.id]), [['WIDER_AT_GOOGLE', ids.rHidden]], 'only the hidden notes\' Within the company sharing is left');
});

test('reasons: a grant to a switched-off department; a bounded number of queries whatever the size', async (t) => {
  if (skip(t)) return;
  await send('sup', 'PATCH', `/departments/${ids.SAL}`, { is_active: false });
  const look = await needsLook('mgr', ids.dept);
  const dept = look.reasons.find((r) => r.code === 'DEPARTMENT_SWITCHED_OFF');
  keep('GET /spaces/:id/needs-look (a switched-off department)', { flags: [], reasons: [dept] });
  assert.deepEqual(dept.facts, { department: { id: ids.SAL, name: 'Sample Sales' }, role: 'VIEW', people: 2 });
  assert.equal(dept.item, null);
  assert.equal(dept.text, 'Sample Sales was switched off, but its grant here (Can view) still works for the 2 people in it');
  assert.deepEqual(dept.actions, ['REMOVE_FROM_SPACE']);
  assert.ok(!(await needsLook('mgr', ids.res)).reasons.some((r) => r.code === 'DEPARTMENT_SWITCHED_OFF'));
  await send('sup', 'PATCH', `/departments/${ids.SAL}`, { is_active: true });
  assert.ok(!(await needsLook('mgr', ids.dept)).reasons.some((r) => r.code === 'DEPARTMENT_SWITCHED_OFF'));

  // the number of queries does not grow with the documents
  const counted = async () => {
    let n = 0;
    const client = { query: (...args) => { n += 1; return pool.query(...args); } };
    await needsLookReasons(await scopeOf('mgr'), ids.res, { client });
    return n;
  };
  const few = await counted();
  for (let i = 0; i < 25; i += 1) await addItem({ space: ids.res, folder: ids.fData, title: `Sample bulk draft ${i}`, status: 'DRAFT', owner: 'offadmin', fileId: `1BulkDraft${String(i).padStart(6, '0')}`, age: 80 });
  const many = await counted();
  assert.equal(many, few, `${few} queries before, ${many} after`);
  assert.ok(few <= 8, `${few} queries`);
  assert.equal((await needsLook('mgr', ids.res)).reasons.filter((r) => r.code === 'OLD_DRAFT').length, 25);
  await query(`UPDATE library_items SET archived_at = now(), archived_by = $1 WHERE title LIKE 'Sample bulk draft %'`, [ids.mgr]);
});

// ---------------------------------------------------------------- Report a problem

test('reports: anyone who can see the document; one open report per person; the note never in the history', async (t) => {
  if (skip(t)) return;
  const first = keepStatus('POST /items/:id/report', await call('POST', `/library/items/${ids.dSigned}/report`, { who: 'viewA', body: { reason: 'DOESNT_OPEN', note: 'Asks me to sign in again' } }));
  assert.equal(first.status, 204);
  assert.equal(first.body, null);
  assert.equal((await call('POST', `/library/items/${ids.dSigned}/report`, { who: 'viewA', body: { reason: 'OUT_OF_DATE', note: 'Asks me to sign in again, and it is old' } })).status, 204);
  assert.equal((await call('POST', `/library/items/${ids.dTerm}/report`, { who: 'adder', body: { reason: 'ASKS_FOR_ACCESS' } })).status, 204);
  assert.equal((await call('POST', `/library/items/${ids.dTop}/report`, { who: 'viewB', body: { reason: 'WRONG_PLACE', note: 'Belongs with the sales papers' } })).status, 204);
  const { rows: open } = await query(`SELECT * FROM library_flags WHERE kind = 'REPORTED' AND resolved_at IS NULL ORDER BY id`);
  assert.equal(open.length, 3, 'a repeat updates the person\'s open report');
  assert.deepEqual(open.map((f) => [f.item_id, f.raised_by, f.reason]), [[ids.dSigned, ids.viewA, 'OUT_OF_DATE'], [ids.dTerm, ids.adder, 'ASKS_FOR_ACCESS'], [ids.dTop, ids.viewB, 'WRONG_PLACE']]);
  const flags = (await needsLook('mgr', ids.res)).flags.filter((f) => f.kind === 'REPORTED');
  const signed = flags.find((f) => f.item.id === ids.dSigned);
  keep('GET /spaces/:id/needs-look (a report)', { flags: [signed], reasons: [] });
  assert.match(signed.text, /^Ana Example reported "Out of date" on \d{1,2} [A-Z][a-z]{2}$/);
  assert.deepEqual(signed.report, { reason: 'OUT_OF_DATE', label: 'Out of date', note: 'Asks me to sign in again, and it is old' });
  assert.deepEqual(signed.raised_by, { id: ids.viewA, full_name: 'Ana Example' });
  assert.deepEqual(signed.actions, ['FIX_LINK', 'NEW_VERSION']);
  assert.equal(signed.cleared, null);
  assert.equal((await get('mgr', `/library/spaces/${ids.res}`)).needs_look >= 3, true);
  // refusals
  const bad = keep('POST /items/:id/report 400 (reason)', await send('viewA', 'POST', `/library/items/${ids.dSigned}/report`, { reason: 'OTHER' }, 400));
  assert.equal(why(bad), "Choose what is wrong: Doesn't open, Asks for access, Out of date or Wrong place");
  const address = keep('POST /items/:id/report 400 (address)', await send('viewA', 'POST', `/library/items/${ids.dSigned}/report`, { reason: 'DOESNT_OPEN', note: 'see https://example.com/x' }, 400));
  assert.equal(address.error, 'Leave web addresses out of the note');
  assert.match(why(keep('POST /items/:id/report 400 (note too long)', await send('viewA', 'POST', `/library/items/${ids.dSigned}/report`, { reason: 'DOESNT_OPEN', note: 'x'.repeat(501) }, 400))), /500 characters/);
  assert.deepEqual(keep('POST /items/:id/report 404', await send('viewB', 'POST', `/library/items/${ids.dSigned}/report`, { reason: 'DOESNT_OPEN' }, 404)), NOT_FOUND);
  assert.equal((await send('noview', 'POST', `/library/items/${ids.dOpen}/report`, { reason: 'DOESNT_OPEN' }, 403)).error, 'Requires permission: library.view', 'the Library is closed to them');
  // the history keeps the choice, never the note; the owner does not read Needs a look lines
  const rows = await activityText();
  assert.ok(rows.some((r) => r.action === 'PROBLEM_REPORTED'));
  assert.ok(!rows.some((r) => /sign in|sales papers/.test(r.detail)));
  const ownerView = await get('adder', `/library/items/${ids.dTerm}/activity`);
  assert.ok(!ownerView.entries.some((e) => ['PROBLEM_REPORTED', 'FLAG_CLEARED', 'FLAG_RESOLVED'].includes(e.action)), 'the owner reads the history without Needs a look lines');
  const mgrView = await get('mgr', `/library/items/${ids.dTerm}/activity`);
  assert.equal(mgrView.entries.find((e) => e.action === 'PROBLEM_REPORTED').text, 'Reported a problem: Asks for access');
});

test('reports: cleared by a new version, by fixing the current link, or Resolved; an open report follows a move', async (t) => {
  if (skip(t)) return;
  const flagOf = async (itemId) => (await query(`SELECT * FROM library_flags WHERE kind = 'REPORTED' AND item_id = $1 ORDER BY id DESC LIMIT 1`, [itemId])).rows[0];
  // a new version
  await send('mgr', 'POST', `/library/items/${ids.dSigned}/versions`, { url: gdoc('1SignedCopyV2AbC') }, 201);
  const signed = await flagOf(ids.dSigned);
  assert.ok(signed.resolved_at);
  assert.equal(signed.resolved_by, ids.mgr);
  assert.deepEqual(JSON.parse(signed.resolution), { cleared: 'NEW_VERSION' });
  const resolved = (await needsLook('mgr', ids.res, '?resolved=1')).flags.find((f) => f.id === signed.id);
  assert.deepEqual([resolved.cleared, resolved.resolution], ['NEW_VERSION', null]);
  // Ravi Example's own report on the term sheet goes when he adds a version
  await send('adder', 'POST', `/library/items/${ids.dTerm}/versions`, { url: gdoc('1TermSheetV2AbCd') }, 201);
  assert.deepEqual(JSON.parse((await flagOf(ids.dTerm)).resolution), { cleared: 'NEW_VERSION' });
  // fixing an old version's link leaves a report; fixing the current one clears it
  await send('adder', 'POST', `/library/items/${ids.dTerm}/report`, { reason: 'DOESNT_OPEN' }, 204);
  await send('adder', 'PATCH', `/library/items/${ids.dTerm}/versions/${await versionOf(ids.dTerm, 1)}`, { url: gdoc('1TermSheetOldFixA') });
  assert.equal((await flagOf(ids.dTerm)).resolved_at, null, 'an old version\'s link');
  await send('adder', 'PATCH', `/library/items/${ids.dTerm}/versions/${await versionOf(ids.dTerm, 2)}`, { url: gdoc('1TermSheetV2Fixed') });
  const term = await flagOf(ids.dTerm);
  assert.deepEqual([Boolean(term.resolved_at), JSON.parse(term.resolution).cleared], [true, 'LINK_FIXED']);
  const cleared = (await query(`SELECT detail FROM library_activity WHERE action = 'FLAG_CLEARED' ORDER BY id`)).rows.map((r) => r.detail);
  assert.deepEqual(cleared.map((d) => [d.kind, d.reason, d.how]), [['REPORTED', 'OUT_OF_DATE', 'NEW_VERSION'], ['REPORTED', 'ASKS_FOR_ACCESS', 'NEW_VERSION'], ['REPORTED', 'DOESNT_OPEN', 'LINK_FIXED']]);
  const line = (await get('mgr', `/library/items/${ids.dTerm}/activity`)).entries.find((e) => e.action === 'FLAG_CLEARED');
  assert.equal(line.text, "A report (Doesn't open) was cleared when the link was fixed");
  // an open report goes with the document to its new space's managers
  const moved = await send('mgr', 'POST', '/library/items/move', { item_ids: [ids.dTop], space_id: ids.dept, confirm_widen: true });
  assert.equal(moved.moved, 1);
  assert.ok(!(await needsLook('mgr', ids.res)).flags.some((f) => f.item?.id === ids.dTop));
  const there = (await needsLook('mgr', ids.dept)).flags.find((f) => f.item?.id === ids.dTop);
  assert.equal(there.report.reason, 'WRONG_PLACE');
  // Resolved, with a note
  const done = await send('mgr', 'POST', `/library/flags/${there.id}/resolve`, { note: 'Moved it to the sales desk' });
  assert.deepEqual([done.flag.cleared, done.flag.resolution], ['RESOLVED', 'Moved it to the sales desk']);
  assert.equal((await query(`SELECT COUNT(*)::int AS n FROM library_flags WHERE kind = 'REPORTED' AND resolved_at IS NULL`)).rows[0].n, 0);
  // a new report after a clear is a new item
  await send('viewA', 'POST', `/library/items/${ids.dSigned}/report`, { reason: 'WRONG_PLACE' }, 204);
  assert.equal((await query(`SELECT COUNT(*)::int AS n FROM library_flags WHERE kind = 'REPORTED' AND item_id = $1`, [ids.dSigned])).rows[0].n, 2);
});

// ---------------------------------------------------------------- Sent (recorded)

test('claims: recorded by anyone who can see the document; the recipient and the note only for the recorder, the owner and the managers', async (t) => {
  if (skip(t)) return;
  const made = keep('POST /items/:id/claims', await send('adder', 'POST', `/library/items/${ids.dData}/claims`, {
    channel: 'EMAIL', recipient: 'Sample Buyer Example', note: 'Sent after the call',
  }, 201));
  assert.equal(made.message, 'Recorded as sent by you. TaskFlow did not send anything.');
  const v1 = await versionOf(ids.dData, 1);
  assert.deepEqual(made.claim.version, { id: v1, no: 1, label: 'v1' }, 'the current version by default');
  assert.deepEqual([made.claim.channel, made.claim.channel_label, made.claim.recipient, made.claim.note, made.claim.details_shown, made.claim.mine],
    ['EMAIL', 'Email', 'Sample Buyer Example', 'Sent after the call', true, true]);
  assert.deepEqual(made.claim.shared_by, { id: ids.adder, full_name: 'Ravi Example' });
  await send('viewA', 'POST', `/library/items/${ids.dData}/claims`, { channel: 'WHATSAPP', recipient: 'Sample Partner Example', version_id: v1 }, 201);
  await send('leaver', 'POST', `/library/items/${ids.dData}/claims`, { channel: 'IN_PERSON' }, 201);

  // who reads what: [recipients shown, newest first]
  const seen = async (who) => (await get(who, `/library/items/${ids.dData}/claims`)).claims.map((c) => c.recipient);
  assert.deepEqual(await seen('mgr'), [null, 'Sample Partner Example', 'Sample Buyer Example'], 'the space\'s manager');
  assert.deepEqual(await seen('sup'), [null, 'Sample Partner Example', 'Sample Buyer Example'], 'a super admin');
  assert.deepEqual(await seen('viewB'), [null, 'Sample Partner Example', 'Sample Buyer Example'], 'the owner');
  assert.deepEqual(await seen('adder'), [null, null, 'Sample Buyer Example'], 'the recorder: their own only');
  assert.deepEqual(await seen('viewA'), [null, 'Sample Partner Example', null]);
  assert.deepEqual(await seen('leaver'), [null, null, null], 'someone else who can see the document');
  const others = keep('GET /items/:id/claims', await get('leaver', `/library/items/${ids.dData}/claims`));
  assert.deepEqual(others.claims[2], { ...others.claims[2], note: null, details_shown: false, mine: false, channel: 'EMAIL' });
  assert.equal(others.next_cursor, null);
  // the document page carries the same rule
  const page = keep('GET /items/:id (claims, can.feature)', await get('viewA', `/library/items/${ids.dData}`));
  assert.deepEqual(page.claims.map((c) => c.recipient), [null, 'Sample Partner Example', null]);
  assert.equal(page.can.feature, false);
  assert.equal((await get('mgr', `/library/items/${ids.dData}`)).can.feature, true);
  assert.deepEqual((await get('adder', `/library/items/${ids.dData}`)).claims.map((c) => c.note), [null, null, 'Sent after the call']);
  // a page at a time
  const one = await get('mgr', `/library/items/${ids.dData}/claims?limit=1`);
  assert.equal(one.claims.length, 1);
  const rest = await get('mgr', `/library/items/${ids.dData}/claims?cursor=${one.next_cursor}`);
  assert.equal(rest.claims.length, 2);
  // a withdrawn version is named only to the managers, and cannot be recorded against by anyone else
  await send('mgr', 'POST', `/library/items/${ids.dData}/versions`, { url: gdoc('1DataPackV2AbCdE') }, 201);
  await send('mgr', 'POST', `/library/items/${ids.dData}/versions/${v1}/withdraw`, { reason: 'Wrong numbers' });
  assert.deepEqual((await get('viewA', `/library/items/${ids.dData}/claims`)).claims.map((c) => c.version), [null, null, null]);
  assert.deepEqual((await get('mgr', `/library/items/${ids.dData}/claims`)).claims.map((c) => c.version?.no), [1, 1, 1]);
  assert.deepEqual(keep('POST /items/:id/claims 404 (withdrawn version)', await send('viewA', 'POST', `/library/items/${ids.dData}/claims`, { channel: 'CALL', version_id: v1 }, 404)), NOT_FOUND);
  assert.deepEqual(await send('viewA', 'POST', `/library/items/${ids.dData}/claims`, { channel: 'CALL', version_id: await versionOf(ids.dOpen) }, 404), NOT_FOUND, 'another document\'s version');
  const later = await send('viewA', 'POST', `/library/items/${ids.dData}/claims`, { channel: 'OTHER' }, 201);
  assert.equal(later.claim.version.no, 2);
  // refusals
  const channel = keep('POST /items/:id/claims 400 (channel)', await send('viewA', 'POST', `/library/items/${ids.dData}/claims`, { channel: 'SMS' }, 400));
  assert.equal(why(channel), 'Choose how you sent it: email, WhatsApp, LinkedIn, in person, a call or another way');
  const address = keep('POST /items/:id/claims 400 (address)', await send('viewA', 'POST', `/library/items/${ids.dData}/claims`, { channel: 'EMAIL', recipient: 'https://example.com/buyer' }, 400));
  assert.equal(address.error, 'Leave web addresses out of the recipient');
  assert.equal(why(keep('POST /items/:id/claims 400 (recipient too long)', await send('viewA', 'POST', `/library/items/${ids.dData}/claims`, { channel: 'EMAIL', recipient: 'x'.repeat(201) }, 400))), 'Keep the recipient to 200 characters');
  assert.match((await send('viewA', 'POST', `/library/items/${ids.dData}/claims`, { channel: 'EMAIL', note: 'see ftp://example.com' }, 400)).error, /Leave web addresses out of the note/);
  for (const who of ['admin', 'sales', 'mktmgr']) {
    assert.deepEqual(keep('GET /items/:id/claims 404', await get(who, `/library/items/${ids.dData}/claims`, 404)), NOT_FOUND, who);
    assert.deepEqual(await send(who, 'POST', `/library/items/${ids.dData}/claims`, { channel: 'EMAIL' }, 404), NOT_FOUND, who);
  }
  // stored as recorded; the history keeps the channel only
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM library_share_claims WHERE item_id = $1', [ids.dData])).rows[0].n, 4);
  const lines = (await query(`SELECT detail FROM library_activity WHERE action = 'CLAIM_RECORDED'`)).rows;
  assert.equal(lines.length, 4);
  for (const l of lines) assert.deepEqual(sorted(Object.keys(l.detail)), ['channel', 'claim_id']);
  const mgrLine = (await get('mgr', `/library/items/${ids.dData}/activity`)).entries.find((e) => e.action === 'CLAIM_RECORDED');
  assert.match(mgrLine.text, /^Recorded as sent \(.+\)\. TaskFlow did not send anything$/);
});

// ---------------------------------------------------------------- Feature

test('feature: the space\'s managers and super admins; recorded in the history; never for an archived document', async (t) => {
  if (skip(t)) return;
  const featured = async (id) => (await query('SELECT is_featured, featured_position, updated_at FROM library_items WHERE id = $1', [id])).rows[0];
  const before = await featured(ids.dData);
  const first = keep('PUT /items/:id/feature', await send('mgr', 'PUT', `/library/items/${ids.dData}/feature`, { featured: true }));
  assert.equal(first.item.id, ids.dData);
  assert.equal(first.can.feature, true);
  const row = await featured(ids.dData);
  assert.deepEqual([row.is_featured, row.featured_position], [true, 0]);
  assert.equal(String(row.updated_at), String(before.updated_at), 'featuring is not an edit of the document');
  await send('sup', 'PUT', `/library/items/${ids.dSecret}/feature`, { featured: true });
  assert.equal((await featured(ids.dSecret)).featured_position, 1, 'after the space\'s others');
  await send('mgr', 'PUT', `/library/items/${ids.dData}/feature`, { featured: true, position: 5 });
  assert.equal((await featured(ids.dData)).featured_position, 5);
  const count = async () => (await query(`SELECT COUNT(*)::int AS n FROM library_activity WHERE action IN ('ITEM_FEATURED', 'ITEM_UNFEATURED')`)).rows[0].n;
  const n = await count();
  await send('mgr', 'PUT', `/library/items/${ids.dData}/feature`, { featured: true, position: 5 });
  assert.equal(await count(), n, 'the same again records nothing');
  await send('mgr', 'PUT', `/library/items/${ids.dData}/feature`, { featured: false });
  assert.deepEqual(Object.values(await featured(ids.dData)).slice(0, 2), [false, null]);
  const history = (await query(`SELECT action, detail FROM library_activity WHERE item_id = $1 AND action IN ('ITEM_FEATURED', 'ITEM_UNFEATURED') ORDER BY id`, [ids.dData])).rows;
  assert.deepEqual(history.map((h) => [h.action, h.detail]), [['ITEM_FEATURED', { position: 0 }], ['ITEM_FEATURED', { position: 5, from_position: 0 }], ['ITEM_UNFEATURED', {}]]);
  // the open space's manager features there, and nowhere else
  await send('mktmgr', 'PUT', `/library/items/${ids.dOpen}/feature`, { featured: true });
  assert.deepEqual(await send('mktmgr', 'PUT', `/library/items/${ids.dData}/feature`, { featured: true }, 404), NOT_FOUND);
  const notManager = keep('PUT /items/:id/feature 403', await send('adder', 'PUT', `/library/items/${ids.dData}/feature`, { featured: true }, 403));
  assert.equal(notManager.error, "Only the space's managers can feature a document");
  assert.equal((await send('admin', 'PUT', `/library/items/${ids.dOpen}/feature`, { featured: false }, 403)).error, notManager.error, 'library.manage alone is not Manages');
  const archived = keep('PUT /items/:id/feature 400 (archived)', await send('mgr', 'PUT', `/library/items/${ids.rArchived}/feature`, { featured: true }, 400));
  assert.equal(archived.error, 'Restore this document before featuring it');
  assert.match(why(keep('PUT /items/:id/feature 400 (validation)', await send('mgr', 'PUT', `/library/items/${ids.dData}/feature`, {}, 400))), /Say whether it is featured/);
  assert.deepEqual(keep('PUT /items/:id/feature 404', await send('viewB', 'PUT', `/library/items/${ids.dTerm}/feature`, { featured: true }, 404)), NOT_FOUND);
});

// ---------------------------------------------------------------- switched off

test('switch-off: switching someone off ends their folder rows; switched on again and back in the space, the folder stays closed', async (t) => {
  if (skip(t)) return;
  assert.ok((await openRows(ids.fTerms)).includes(ids.leaver));
  await send('admin', 'PATCH', `/users/${ids.leaver}`, { is_active: false });
  const { rows } = await query('SELECT ended_at, end_reason FROM library_folder_access WHERE folder_id = $1 AND user_id = $2', [ids.fTerms, ids.leaver]);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].ended_at);
  assert.equal(rows[0].end_reason, 'SWITCHED_OFF');
  const page = await get('mgr', `/library/folders/${ids.fTerms}/people`);
  assert.ok(!page.people.some((p) => p.id === ids.leaver));
  assert.ok(!page.effective.some((p) => p.id === ids.leaver));
  assert.ok((await needsLook('mgr', ids.res)).flags.some((f) => f.kind === 'MEMBER_SWITCHED_OFF' && f.folder?.id === ids.fTerms));
  // switched on, and given the space again by name: the data room, not Orchid terms
  await send('admin', 'PATCH', `/users/${ids.leaver}`, { is_active: true });
  await query('INSERT INTO library_space_access (space_id, user_id, role, granted_by) VALUES ($1, $2, $3, $4)', [ids.res, ids.leaver, 'VIEW', ids.mgr]);
  assert.equal((await get('leaver', `/library/items/${ids.dData}`)).item.id, ids.dData);
  assert.deepEqual(await get('leaver', `/library/items/${ids.dTerm}`, 404), NOT_FOUND);
  assert.ok(!(await get('leaver', `/library/spaces/${ids.res}`)).folders.some((f) => f.id === ids.fTerms));
  // putting them back is a widening the managers confirm
  assert.equal((await folderPut('mgr', ids.fTerms, { is_private: true, people: [ids.adder, ids.viewA, ids.leaver] }, 409)).details.adds, 1);
});

// ---------------------------------------------------------------- Ask for it

test('ask: one in-app notice to each active library manager who can use the Library, naming no space; never Chat or email', async (t) => {
  if (skip(t)) return;
  const outbox = async () => (await query('SELECT (SELECT COUNT(*)::int FROM chat_outbox) AS chat, (SELECT COUNT(*)::int FROM email_outbox) AS email')).rows[0];
  const start = await outbox();
  // Google Chat on, with library_ask listed by a settings change, and a DM for the admin
  await updateSetting('googleChat', { enabled: true, alertTypes: ['assigned', 'library_ask'] }, ids.sup);
  await dispatchNotifications(); // the first run only records where to start
  await query(`INSERT INTO chat_spaces (space_name, kind, user_id, added_by_email, active) VALUES ('spaces/DM-SAMPLE-ADMIN', 'DM', $1, 'admin.lib1b@example.com', TRUE)`, [ids.admin]);

  const asked = keepStatus('POST /ask', await call('POST', '/library/ask', { who: 'viewA', body: { words: 'The Orchid board deck from last year' } }));
  assert.equal(asked.status, 204);
  const { rows } = await query(`SELECT user_id, title, body FROM notifications WHERE type = 'library_ask' ORDER BY user_id`);
  assert.deepEqual(sorted(rows.map((r) => r.user_id)), sorted([ids.sup, ids.admin, ids.extra]), 'super admins and active library.manage holders who can use the Library');
  for (const r of rows) {
    assert.equal(r.title, 'Ana Example is looking for a document');
    assert.equal(r.body, 'The Orchid board deck from last year');
    assert.ok(!/Example Capital|Sample Brand kit|Sample Sales desk|Orchid terms|Lotus/.test(`${r.title} ${r.body}`), 'names no space or folder');
  }
  // the asker never hears their own; a library manager asking reaches the others
  await send('admin', 'POST', '/library/ask', { words: 'A sample cap table' }, 204);
  const second = (await query(`SELECT user_id FROM notifications WHERE type = 'library_ask' AND body = 'A sample cap table' ORDER BY user_id`)).rows.map((r) => r.user_id);
  assert.deepEqual(sorted(second), sorted([ids.sup, ids.extra]));
  // the words may hold an address: a notice is not the Library's history
  await send('viewB', 'POST', '/library/ask', { words: 'The deck at https://example.com/deck' }, 204);
  assert.ok(!(await activityText()).some((r) => /Orchid board|sample cap table|example\.com\/deck/i.test(r.detail)), 'nothing in the history');

  // a control notice is relayed; the Library notices never are
  const { rows: [control] } = await query(`INSERT INTO notifications (user_id, type, title) VALUES ($1, 'assigned', 'Sample task assigned') RETURNING id`, [ids.admin]);
  const relayed = await dispatchNotifications();
  assert.equal(relayed.queued, 1);
  const { rows: chat } = await query('SELECT notification_id FROM chat_outbox');
  assert.deepEqual(chat.map((c) => c.notification_id), [control.id]);
  assert.equal(neverRelayed('library_ask'), true);
  assert.equal(neverRelayed('assigned'), false);
  const end = await outbox();
  assert.deepEqual([end.chat - start.chat, end.email - start.email], [1, 0], 'only the control notice; no email at all');
  await updateSetting('googleChat', { enabled: false }, ids.sup);

  // refusals
  const empty = keep('POST /ask 400', await send('viewA', 'POST', '/library/ask', { words: ' ' }, 400));
  assert.match(why(empty), /Say what you are looking for/);
  assert.match(why(keep('POST /ask 400 (too long)', await send('viewA', 'POST', '/library/ask', { words: 'x'.repeat(301) }, 400))), /300 characters/);
  const closed = keep('POST /ask 403', await send('noview', 'POST', '/library/ask', { words: 'A sample deck' }, 403));
  assert.equal(closed.error, 'Requires permission: library.view');
  // five an hour per person
  for (let i = 2; i <= 5; i += 1) await send('viewA', 'POST', '/library/ask', { words: `Sample deck number ${i}` }, 204);
  const limited = keep('POST /ask 429', await send('viewA', 'POST', '/library/ask', { words: 'Sample deck number 6' }, 429));
  assert.match(limited.error, /^You have asked 5 times in the last hour\. Try again in \d+ minutes?\.$/);
  assert.equal((await query(`SELECT COUNT(*)::int AS n FROM notifications WHERE type = 'library_ask' AND body = 'Sample deck number 6'`)).rows[0].n, 0);
  await send('viewB', 'POST', '/library/ask', { words: 'Another sample deck' }, 204);
  // the people who must never hear it
  const heard = new Set((await query(`SELECT DISTINCT user_id FROM notifications WHERE type = 'library_ask'`)).rows.map((r) => r.user_id));
  for (const who of ['mgr', 'mktmgr', 'noask', 'adminNoView', 'offadmin', 'viewer', 'viewB', 'noview']) assert.ok(!heard.has(ids[who]), who);
});

// ---------------------------------------------------------------- the history, all of it

test('history: no Library history line holds an address, a claim\'s recipient or note, or a report\'s note', async (t) => {
  if (skip(t)) return;
  const rows = await activityText();
  assert.ok(rows.length > 20);
  for (const r of rows) {
    assert.ok(!r.detail.includes('://'), `${r.action} ${r.detail}`);
    assert.ok(!/Sample Buyer Example|Sample Partner Example|Sent after the call|sign in again|sales papers/.test(r.detail), `${r.action} ${r.detail}`);
  }
});
