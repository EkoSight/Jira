/**
 * The company library, phase 1a documents and search (docs/LIBRARY_PLAN.md,
 * "Documents", "Search", "Tests"): adding one and several, "already here",
 * the document page, versions, Fix this link, withdraw, move with its
 * safeguards, archive, stars, Recent, search, the same file in a wider place,
 * and the history. The spaces and folders are made through the API.
 *
 * The access matrix:
 *   sup        a super admin (sees every space as Manages)
 *   admin      an admin on no list (sees only the open space)
 *   mgr        a manager: Manages Investors and the Sales desk, Can add in Marketing
 *   mgr2       a manager: Manages Agreements only
 *   mktmgr     a member who Manages Marketing by name
 *   sales      a member in Sales (sees the Sales desk through the department)
 *   sales2     another member in Sales
 *   viewer     the viewer role (Marketing only)
 *   adder      a member: Can add in Investors (and is on its Cap table list), in Agreements and in Marketing
 *   owner      a member: Can view Investors and owns a document there; removed from Investors near the end
 *   other      a member elsewhere: Can add in Marketing, nothing else
 *   revoked    a member in Sales with library.view taken away
 * Spaces: Marketing (Everyone), Investors (Limited, Restricted, the starter
 * folders: Cap table and Term sheets more private), the Sales desk (Limited,
 * takes the Sales department), Agreements (Limited, Restricted).
 *
 * Made-up people and organisations only.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, closePool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { signToken } from '../src/middleware/auth.js';
import { updateSetting } from '../src/services/settings.js';
import { effectiveAudience } from '../src/services/library/access.js';
import { entryText, titleStart } from '../src/services/library/items.js';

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
const add = (who, body, status = 201) => send(who, 'POST', '/library/items', body, status);
const keep = (name, body) => {
  const trim = (v) => (Array.isArray(v) ? v.slice(0, 1).map(trim) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x)])) : v);
  examples[name] = trim(body);
  return body;
};
const gslides = (id) => `https://docs.google.com/presentation/d/${id}/edit`;
const gdoc = (id) => `https://docs.google.com/document/d/${id}/edit`;
const gsheet = (id) => `https://docs.google.com/spreadsheets/d/${id}/edit`;
const qs = (params) => `?${new URLSearchParams(params).toString()}`;
const search = (who, params, status = 200) => get(who, `/library/search${qs(params)}`, status);
const list = (who, params, status = 200) => get(who, `/library/items${qs(params)}`, status);
const titles = (rows) => rows.map((r) => r.title);
const flagsOf = async (who, spaceId) => (await get(who, `/library/spaces/${spaceId}/needs-look`)).flags;
const versionsOf = async (itemId) => (await query('SELECT * FROM library_versions WHERE item_id = $1 ORDER BY version_no', [itemId])).rows;

const PEOPLE = [
  // key, name, role, department, revoked
  ['sup', 'Ana Sample', 'super_admin', 'OPS'],
  ['admin', 'Sam Example', 'admin', 'OPS'],
  ['mgr', 'Priya Sample', 'manager', 'OPS'],
  ['mgr2', 'Ravi Demo', 'manager', 'OPS'],
  ['mktmgr', 'Meera Sample', 'member', 'OPS'],
  ['sales', 'Ravi Sample', 'member', 'SAL'],
  ['sales2', 'Priya Demo', 'member', 'SAL'],
  ['viewer', 'Priya Example', 'viewer', 'OPS'],
  ['adder', 'Ravi Example', 'member', 'OPS'],
  ['owner', 'Ana Example', 'member', 'OPS'],
  ['other', 'Sam Demo', 'member', 'OPS'],
  ['revoked', 'Meera Demo', 'member', 'SAL', ['library.view']],
];

before(async () => {
  assert.match(config.db.schema, /test/);
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('OPS', 'Sample Operations', '#0a7', 1), ('SAL', 'Sample Sales', '#a50', 2)`);
  for (const r of (await query('SELECT id, key FROM departments')).rows) ids[r.key] = r.id;
  const password = await hashPassword('Password123!');
  let phone = 9800000201;
  for (const [key, full, role, dept, revoked = []] of PEOPLE) {
    const { rows: [u] } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password, revoked_permissions, phone)
       VALUES ($1, $2, $3, $4, $5, FALSE, $6, $7) RETURNING *`,
      [full, `${key}.items@example.com`, password, role, ids[dept], revoked, String(phone)],
    );
    phone += 1;
    ids[key] = u.id;
    await query('INSERT INTO employee_work_profiles (user_id, attendance_required) VALUES ($1, FALSE)', [u.id]);
    tokens[key] = signToken(u);
  }
  await updateSetting('library', { enabled: true }, ids.sup);
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });

  const open = await send('sup', 'POST', '/library/spaces', {
    name: 'Sample Marketing', audience: 'EVERYONE', expected_sharing: 'ANYONE_WITH_LINK',
    people: [{ user_id: ids.mktmgr, role: 'MANAGE' }, { user_id: ids.other, role: 'ADD' }, { user_id: ids.adder, role: 'ADD' }, { user_id: ids.mgr, role: 'ADD' }],
  }, 201);
  ids.open = open.space.id;
  ids.fDecks = (await send('mktmgr', 'POST', '/library/folders', { space_id: ids.open, name: 'Company decks' }, 201)).folder.id;
  const res = await send('sup', 'POST', '/library/spaces', {
    name: 'Investors', audience: 'LIMITED', folders_from_starter: 'investors_fundraising',
    people: [{ user_id: ids.mgr, role: 'MANAGE' }, { user_id: ids.adder, role: 'ADD' }, { user_id: ids.owner, role: 'VIEW' }],
  }, 201);
  ids.res = res.space.id;
  for (const r of (await query('SELECT id, name FROM library_folders WHERE space_id = $1', [ids.res])).rows) ids[`f:${r.name}`] = r.id;
  ids.fPitch = ids['f:Pitch decks'];
  ids.fUpdates = ids['f:Investor updates'];
  ids.fData = ids['f:Data room'];
  ids.fCap = ids['f:Cap table'];
  ids.fTerms = ids['f:Term sheets & agreements'];
  // the Cap table's own list: Ravi Example only (its routes arrive with 1b)
  await query('INSERT INTO library_folder_access (folder_id, user_id, granted_by) VALUES ($1, $2, $3)', [ids.fCap, ids.adder, ids.sup]);
  const dept = await send('sup', 'POST', '/library/spaces', {
    name: 'Sample Sales desk', audience: 'LIMITED', expected_sharing: 'DOMAIN',
    people: [{ user_id: ids.mgr, role: 'MANAGE' }], departments: [{ department_id: ids.SAL, role: 'VIEW' }],
  }, 201);
  ids.dept = dept.space.id;
  ids.fProposals = (await send('mgr', 'POST', '/library/folders', { space_id: ids.dept, name: 'Proposals sent' }, 201)).folder.id;
  const agree = await send('sup', 'POST', '/library/spaces', {
    name: 'Sample Agreements', audience: 'LIMITED',
    people: [{ user_id: ids.mgr2, role: 'MANAGE' }, { user_id: ids.adder, role: 'ADD' }],
  }, 201);
  ids.agree = agree.space.id;
  ids.fMous = (await send('mgr2', 'POST', '/library/folders', { space_id: ids.agree, name: 'MOUs' }, 201)).folder.id;
});

after(async () => {
  if (EXAMPLE_FILE && Object.keys(examples).length) await fs.writeFile(EXAMPLE_FILE, JSON.stringify(examples, null, 2));
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

// ---------------------------------------------------------------- adding one

test('add: POST /items saves a document and its first version; the clean form, the kind, the history without the address', async (t) => {
  if (skip(t)) return;
  const pasted = 'https://docs.google.com/presentation/u/1/d/1PitchDeckAbCdEf/edit?authuser=1&usp=sharing';
  const made = keep('POST /items', await add('adder', { space_id: ids.res, folder_id: ids.fPitch, title: 'Example Capital pitch deck', url: pasted, file_id: 99 }));
  const item = made.item;
  ids.dPitch = item.id;
  assert.equal(item.kind, 'PITCH_DECK', 'suggested from the title');
  assert.equal(item.status, 'CURRENT');
  assert.equal(item.version.link_type, 'GOOGLE_SLIDES');
  assert.equal(item.version.no, 1);
  assert.equal(item.version.url, 'https://docs.google.com/presentation/d/1PitchDeckAbCdEf/edit?usp=sharing', '/u/1/ and authuser= removed');
  assert.deepEqual(item.owner && item.owner.id, ids.adder, 'the person adding it owns it by default');
  assert.deepEqual(item.sharing, { value: 'UNKNOWN', how: null, by_name: null, at: null, wider: false, narrower: false });
  assert.deepEqual(item.path, [{ id: ids.fPitch, name: 'Pitch decks' }]);
  assert.equal(item.place, 'Investors › Pitch decks');
  assert.deepEqual(item.can, { edit: true, move: true, archive: true });
  const [v] = await versionsOf(item.id);
  assert.equal(v.url, pasted, 'the address is stored as pasted');
  assert.equal(v.match_key, 'google:1PitchDeckAbCdEf');
  assert.equal(v.file_id, null, 'file_id is never accepted');
  const { rows: history } = await query('SELECT action, version_id, detail FROM library_activity WHERE item_id = $1', [item.id]);
  assert.equal(history.length, 1);
  assert.equal(history[0].action, 'ITEM_ADDED');
  assert.equal(history[0].version_id, v.id);
  assert.equal(history[0].detail.link_type, 'GOOGLE_SLIDES');
  assert.equal(history[0].detail.host, 'docs.google.com');
  assert.ok(!JSON.stringify(history).includes('http'), 'no address in the history');

  // the owner must be someone who can see the place
  assert.match((await add('mgr', { space_id: ids.res, folder_id: ids.fPitch, title: 'Sample notes', url: gdoc('1OwnerCheckAbCd'), owner_user_id: ids.sales }, 400)).error, /owner who can see/);
  const owned = await add('mgr', { space_id: ids.res, folder_id: ids.fPitch, title: 'Ana pitch notes', url: gdoc('1AnaPitchNotesAb'), owner_user_id: ids.owner, kind: 'REPORT' });
  ids.dOwned = owned.item.id;
  assert.equal(owned.item.owner.id, ids.owner);

  // where the person may not add: 403 when they can see it, 404 when they cannot (the same body as a number never used)
  assert.match((await add('viewer', { space_id: ids.open, title: 'Sample', url: gdoc('1ViewerTriesAbc') }, 403)).error, /not add/);
  assert.match((await add('owner', { space_id: ids.res, folder_id: ids.fPitch, title: 'Sample', url: gdoc('1OwnerTriesAbcd') }, 403)).error, /not add/);
  for (const body of [{ space_id: ids.res }, { space_id: NEVER }, { space_id: ids.res, folder_id: ids.fPitch }]) {
    assert.deepEqual(await add('sales', { ...body, title: 'Sample', url: gdoc('1SalesTriesAbcd') }, 404), NOT_FOUND);
  }
  assert.deepEqual(await add('adder', { space_id: ids.res, folder_id: ids.fTerms, title: 'Sample', url: gdoc('1TermSheetAbcde') }, 404), NOT_FOUND, 'a more private folder Ravi Example is not on');
  assert.deepEqual(await add('owner', { space_id: ids.res, folder_id: ids.fCap, title: 'Sample', url: gdoc('1CapTriesAbcdef') }, 404), NOT_FOUND);
  assert.match((await add('adder', { space_id: ids.open, folder_id: ids.fPitch, title: 'Sample', url: gdoc('1OtherSpaceAbcd') }, 400)).error, /another space/);

  // addresses that cannot be saved, and an address in the title
  for (const [address, words] of [
    ['javascript:alert(1)', /http and https/], ['http://localhost/x', /not reachable/], ['http://192.168.1.4/x', /not reachable/],
    ['https://ana:pw@example.com/', /user name or password/], ['not a link', /does not look like/], ['', /Paste the link/],
  ]) {
    assert.match((await add('adder', { space_id: ids.open, title: 'Sample', url: address }, 400)).error, words, address);
  }
  assert.match((await add('adder', { space_id: ids.open, title: 'See https://example.com/x', url: gdoc('1TitleAddressAb') }, 400)).error, /web addresses/);
  assert.equal((await call('POST', '/library/items', { who: 'adder', body: { space_id: ids.open, url: gdoc('1NoTitleAbcdefg') } })).status, 400);

  // a Google link published on the web is recorded from its own address; an answer a person gives, with who gave it
  const pub = await add('other', { space_id: ids.open, title: 'Sample Agro price list', url: 'https://docs.google.com/document/d/e/2PACX-1vSamplePublishedDoc/pub', source_sharing: 'RESTRICTED' });
  ids.dPub = pub.item.id;
  assert.equal(pub.item.version.link_type, 'GOOGLE_DOC');
  assert.equal(pub.item.kind, 'PRICE_LIST');
  assert.deepEqual({ value: pub.item.sharing.value, how: pub.item.sharing.how, by: pub.item.sharing.by_name }, { value: 'PUBLIC', how: 'ADDRESS', by: null });
  const told = await add('other', { space_id: ids.open, folder_id: ids.fDecks, title: 'Sample Agro brochure', url: 'https://www.example.com/sample-brochre', source_sharing: 'ANYONE_WITH_LINK', tags: ['print', 'Print', ' farmers '] });
  ids.dBrochure = told.item.id;
  assert.deepEqual({ value: told.item.sharing.value, how: told.item.sharing.how, by: told.item.sharing.by_name }, { value: 'ANYONE_WITH_LINK', how: 'PERSON', by: 'Sam Demo' });
  assert.ok(told.item.sharing.at);
  assert.deepEqual(told.item.tags, ['print', 'farmers'], 'tags without repeats');
  assert.equal(told.item.version.link_type, 'WEB');
  ids.dMkt = (await add('mktmgr', { space_id: ids.open, title: 'Sample Marketing plan', url: gdoc('1MarketingPlanAb'), kind: 'BUSINESS_PLAN' })).item.id;
});

// ---------------------------------------------------------------- "already here" and check-url

test('already here: 409 ALREADY_HERE names only copies the caller can see; confirm_duplicate saves anyway; check-url', async (t) => {
  if (skip(t)) return;
  const capUrl = gsheet('1CapTableAbCdEfG');
  ids.dCap = (await add('adder', { space_id: ids.res, folder_id: ids.fCap, title: 'Example Capital cap table', url: capUrl })).item.id;

  // check-url: what the address is, and what the caller can see already holds it
  const seen = keep('POST /items/check-url', await send('adder', 'POST', '/library/items/check-url', { url: `${capUrl}?usp=sharing` }));
  assert.equal(seen.link_type, 'GOOGLE_SHEET');
  assert.equal(seen.label, 'Google Sheet');
  assert.equal(seen.published, false);
  assert.equal(seen.canva_edit, false);
  assert.deepEqual(seen.matches.map((m) => [m.id, m.place, m.current]), [[ids.dCap, 'Investors › Cap table', true]]);
  // Ana Example is not on the Cap table's list: the copy there is never mentioned
  const hidden = await send('owner', 'POST', '/library/items/check-url', { url: capUrl });
  assert.deepEqual(hidden.matches, []);
  assert.ok(!JSON.stringify(hidden).includes('Cap table'));
  // a Canva edit link carries its note's flag
  const canva = await send('other', 'POST', '/library/items/check-url', { url: 'https://www.canva.com/design/DAFsample123/abcdEFG/edit' });
  assert.deepEqual([canva.link_type, canva.canva_edit], ['CANVA_DESIGN', true]);
  // the same title in the same folder: "Add as a new version of …?"
  const again = await send('adder', 'POST', '/library/items/check-url', { url: gslides('1PitchDeckV8AbCd'), title: 'Example Capital pitch deck v8 (final)', space_id: ids.res, folder_id: ids.fPitch, kind: 'PITCH_DECK' });
  assert.deepEqual(again.same_title.map((s) => s.id), [ids.dPitch]);
  assert.deepEqual(again.matches, []);
  assert.equal(again.same_title[0].can_add_version, true, 'Ravi Example added it, so he may add a version');
  // "Add as a new version" only where the caller may change the document: Ana Example can view Investors, owns her notes, and nothing else
  const ana = await send('owner', 'POST', '/library/items/check-url', { url: gslides('1PitchDeckV9AbCd'), title: 'Example Capital pitch deck v9', space_id: ids.res, folder_id: ids.fPitch, kind: 'PITCH_DECK' });
  assert.deepEqual(ana.same_title.map((s) => [s.id, s.can_add_version]), [[ids.dPitch, false]]);
  const notes = await send('owner', 'POST', '/library/items/check-url', { url: gdoc('1AnaPitchNotesV2'), title: 'Ana pitch notes v2', space_id: ids.res, folder_id: ids.fPitch, kind: 'REPORT' });
  assert.deepEqual(notes.same_title.map((s) => [s.title, s.can_add_version]), [['Ana pitch notes', true]], 'her own document');
  const sameFile = await send('owner', 'POST', '/library/items/check-url', { url: 'https://docs.google.com/presentation/d/1PitchDeckAbCdEf/edit' });
  assert.deepEqual(sameFile.matches.map((m) => [m.id, m.can_add_version]), [[ids.dPitch, false]]);
  assert.deepEqual((await send('mgr', 'POST', '/library/items/check-url', { url: 'https://docs.google.com/presentation/d/1PitchDeckAbCdEf/edit' })).matches.map((m) => [m.id, m.can_add_version]), [[ids.dPitch, true]], 'the space\'s manager');
  assert.equal(titleStart('Investor deck v8 (final)'), 'investor deck');
  // a hidden place answers like one never used; a bad address is 400
  assert.deepEqual(await send('sales', 'POST', '/library/items/check-url', { url: capUrl, space_id: ids.res }, 404), NOT_FOUND);
  assert.deepEqual(await send('sales', 'POST', '/library/items/check-url', { url: capUrl, space_id: NEVER }, 404), NOT_FOUND);
  assert.match((await send('adder', 'POST', '/library/items/check-url', { url: 'http://10.0.0.5/deck' }, 400)).error, /not reachable/);

  // POST /items: 409 for the same file in a place the caller can see
  const updateUrl = gdoc('1InvestorUpdateA');
  ids.dUpdate = (await add('adder', { space_id: ids.res, folder_id: ids.fUpdates, title: 'Sample Agro investor update', url: updateUrl })).item.id;
  const refused = await call('POST', '/library/items', { who: 'adder', body: { space_id: ids.res, folder_id: ids.fUpdates, title: 'Investor update copy', url: `${updateUrl}?usp=sharing` } });
  assert.equal(refused.status, 409);
  keep('POST /items (409 ALREADY_HERE)', refused.body);
  assert.equal(refused.body.details.code, 'ALREADY_HERE');
  assert.deepEqual(refused.body.details.matches.map((m) => m.id), [ids.dUpdate]);
  assert.match(refused.body.error, /^Already here: Sample Agro investor update in Investors › Investor updates/);
  const anyway = await add('adder', { space_id: ids.res, folder_id: ids.fUpdates, title: 'Investor update copy', url: updateUrl, confirm_duplicate: true });
  ids.dUpdateCopy = anyway.item.id;
  const { rows: [entry] } = await query(`SELECT detail FROM library_activity WHERE item_id = $1 AND action = 'ITEM_ADDED'`, [ids.dUpdateCopy]);
  assert.equal(entry.detail.saved_anyway, true);
});

// ---------------------------------------------------------------- the same file in a wider place

test('same file in a wider place: raised on the narrower space, shown only to readers who can see the other copy, always to super admins; the person saving is never told', async (t) => {
  if (skip(t)) return;
  // Sam Demo saves the cap table's file in Marketing, which everyone sees; he cannot see the Cap table
  const saved = await add('other', { space_id: ids.open, title: 'Sample cap table for the team', url: gsheet('1CapTableAbCdEfG') });
  ids.dCapCopy = saved.item.id;
  for (const word of ['Cap table', 'Investors', 'Already', 'already']) assert.ok(!JSON.stringify(saved).includes(word), word);
  const flag = (await flagsOf('mgr', ids.res)).find((f) => f.kind === 'SAME_FILE_WIDER');
  assert.ok(flag, 'Priya Sample manages Investors and can see the Marketing copy');
  assert.equal(flag.text, 'This file is also saved in Sample Marketing, where more people can see it');
  assert.equal(flag.item.id, ids.dCap);
  assert.equal(flag.other_item.id, ids.dCapCopy);
  assert.equal(flag.tone, 'amber');
  assert.equal((await flagsOf('mktmgr', ids.open)).filter((f) => f.kind === 'SAME_FILE_WIDER').length, 0, 'nothing on the wider space');
  // saving again raises nothing new
  const n = (await query(`SELECT COUNT(*)::int AS n FROM library_flags WHERE kind = 'SAME_FILE_WIDER'`)).rows[0].n;

  // two places, each with people the other lacks: each side is flagged, and each manager sees it only if they can see the other copy
  const sheet = gsheet('1SharedPriceSheet');
  ids.dAgreeCopy = (await add('adder', { space_id: ids.agree, title: 'Sample shared price sheet', url: sheet })).item.id;
  const second = await add('mgr', { space_id: ids.dept, folder_id: ids.fProposals, title: 'Sample price sheet', url: sheet });
  ids.dDeptCopy = second.item.id;
  assert.ok(!JSON.stringify(second).includes('Sample Agreements'), 'Priya Sample is never told about a copy she cannot see');
  assert.equal((await query(`SELECT COUNT(*)::int AS n FROM library_flags WHERE kind = 'SAME_FILE_WIDER'`)).rows[0].n, n + 2);
  assert.equal((await flagsOf('mgr2', ids.agree)).filter((f) => f.kind === 'SAME_FILE_WIDER').length, 0, 'Ravi Demo cannot see the Sales desk copy');
  assert.equal((await flagsOf('mgr', ids.dept)).filter((f) => f.kind === 'SAME_FILE_WIDER').length, 0, 'Priya Sample cannot see the Agreements copy');
  const supAgree = (await flagsOf('sup', ids.agree)).find((f) => f.kind === 'SAME_FILE_WIDER');
  assert.equal(supAgree.text, 'This file is also saved in Sample Sales desk › Proposals sent, where more people can see it');
  assert.ok((await flagsOf('sup', ids.dept)).some((f) => f.kind === 'SAME_FILE_WIDER' && f.other_item.id === ids.dAgreeCopy));
  // the same place, the same people: nothing
  const before = (await query('SELECT COUNT(*)::int AS n FROM library_flags')).rows[0].n;
  await add('adder', { space_id: ids.res, folder_id: ids.fUpdates, title: 'Another investor update copy', url: gdoc('1InvestorUpdateA'), confirm_duplicate: true });
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM library_flags')).rows[0].n, before);
  await query('UPDATE library_items SET archived_at = now() WHERE title = $1', ['Another investor update copy']);
});

test('same file in a wider place, resolved: the resolution and its note reach no history whose reader cannot see the other copy, nor the owner\'s', async (t) => {
  if (skip(t)) return;
  const resolvedIn = (history) => history.entries.filter((e) => e.action === 'FLAG_RESOLVED');
  // the Agreements copy's item names the Sales desk copy, which neither Ravi Example (its owner) nor Ravi Demo (its manager) can see
  const hidden = (await flagsOf('sup', ids.agree)).find((f) => f.kind === 'SAME_FILE_WIDER' && f.item.id === ids.dAgreeCopy);
  const note = 'Same sheet as the one in Sample Sales desk; left as is';
  await send('sup', 'POST', `/library/flags/${hidden.id}/resolve`, { note });
  for (const [who, p] of [['adder', `/library/items/${ids.dAgreeCopy}/activity`], ['mgr2', `/library/items/${ids.dAgreeCopy}/activity`], ['mgr2', `/library/spaces/${ids.agree}/activity`]]) {
    const history = await get(who, p);
    assert.deepEqual(resolvedIn(history), [], `${who} ${p}`);
    assert.ok(!JSON.stringify(history).includes('Sales desk') && !JSON.stringify(history).includes('SAME_FILE_WIDER'), `${who} ${p}`);
  }
  const supSees = resolvedIn(await get('sup', `/library/spaces/${ids.agree}/activity`));
  assert.equal(supSees.length, 1, 'the super admin sees both copies');
  assert.equal(supSees[0].detail.note, note);

  // a resolution the owner could see in Needs a look terms is still for the managers: not in the owner's history
  const capFlag = (await flagsOf('mgr', ids.res)).find((f) => f.kind === 'SAME_FILE_WIDER' && f.item.id === ids.dCap);
  await send('mgr', 'POST', `/library/flags/${capFlag.id}/resolve`, { note: 'Checked with Sample Agro' });
  assert.deepEqual(resolvedIn(await get('adder', `/library/items/${ids.dCap}/activity`)), [], 'Ravi Example owns it and sees both copies, but is not a manager');
  const mgrSees = resolvedIn(await get('mgr', `/library/items/${ids.dCap}/activity`));
  assert.equal(mgrSees.length, 1);
  assert.equal(mgrSees[0].detail.note, 'Checked with Sample Agro');
  assert.equal(resolvedIn(await get('mgr', `/library/spaces/${ids.res}/activity`)).length, 1);
});

// ---------------------------------------------------------------- the document page

test('document page: GET /items/:id gives the fields, the versions, who can see it and what the caller may do', async (t) => {
  if (skip(t)) return;
  const page = keep('GET /items/:id', await get('owner', `/library/items/${ids.dOwned}`));
  assert.equal(page.item.title, 'Ana pitch notes');
  assert.equal(page.item.created_by.id, ids.mgr);
  assert.equal(page.item.kind_label, 'Report');
  assert.equal(page.versions.length, 1);
  assert.equal(page.versions[0].current, true);
  assert.equal(page.versions[0].withdrawn, undefined, 'withdrawn details only for managers');
  assert.deepEqual(page.claims, []);
  assert.deepEqual(page.people_summary, { audience: 'LIMITED', limited: true, private: false, count: 3, super_admins: 1 });
  assert.equal(page.item.limited, true, 'the row carries the same test');
  assert.deepEqual(page.can, { edit: true, add_version: true, fix: true, withdraw: false, move: true, archive: true, restore: true, feature: false, history: true });
  const mgr = await get('mgr', `/library/items/${ids.dOwned}`);
  assert.equal(mgr.can.withdraw, true);
  assert.equal(mgr.versions[0].withdrawn, false);
  const open = await get('viewer', `/library/items/${ids.dMkt}`);
  assert.deepEqual(open.can, { edit: false, add_version: false, fix: false, withdraw: false, move: false, archive: false, restore: false, feature: false, history: false });
  assert.equal(open.people_summary.audience, 'EVERYONE');
  assert.equal(open.people_summary.limited, false);
  assert.equal(open.people_summary.count, 10, 'everyone who can use the Library, super admins apart');
  // hidden, never used and nonsense ids: the same 404
  for (const id of [ids.dPitch, NEVER, 'abc', '99999999999']) assert.deepEqual(await get('sales', `/library/items/${id}`, 404), NOT_FOUND);
  assert.deepEqual(await get('owner', `/library/items/${ids.dCap}`, 404), NOT_FOUND, 'a document in a more private folder Ana Example is not on');
  // in a more private folder: limited, and only its space's managers can own it
  const cap = await get('mgr', `/library/items/${ids.dCap}`);
  assert.equal(cap.people_summary.private, true);
  assert.equal(cap.item.limited, true);
});

// ---------------------------------------------------------------- editing, sharing

test('edit and sharing: PATCH keeps before and after for status, owner, dates and sharing; PUT sharing records who and when', async (t) => {
  if (skip(t)) return;
  const edited = keep('PATCH /items/:id', await send('owner', 'PATCH', `/library/items/${ids.dOwned}`, {
    status: 'DRAFT', expires_on: '2027-03-31', notice_days: 30, counterparty: 'Example Capital', description: 'Notes for the Example Capital call', space_id: ids.open, folder_id: null,
  }));
  assert.equal(edited.item.status, 'DRAFT');
  assert.equal(edited.item.expires_on, '2027-03-31');
  assert.equal(edited.item.notice_on, '2027-03-01', 'worked out, never typed');
  assert.equal(edited.item.next_date, null, '1b: a Report has no dates that matter for its kind, so no next date');
  assert.equal(edited.item.space.id, ids.res, 'the place never changes through PATCH');
  const { rows: [entry] } = await query(`SELECT detail FROM library_activity WHERE item_id = $1 AND action = 'ITEM_EDITED' ORDER BY id DESC LIMIT 1`, [ids.dOwned]);
  assert.deepEqual(entry.detail.changes.status, { from: 'CURRENT', to: 'DRAFT' });
  assert.deepEqual(entry.detail.changes.expires_on, { from: null, to: '2027-03-31' });
  assert.ok(!('counterparty' in entry.detail.changes) && entry.detail.fields.includes('counterparty'), 'other fields are named, not copied');
  assert.ok(!JSON.stringify(entry).includes('Example Capital'));
  // the owner hands it to Ravi Example, who hands it back
  await send('owner', 'PATCH', `/library/items/${ids.dOwned}`, { owner_user_id: ids.adder });
  assert.equal((await get('owner', `/library/items/${ids.dOwned}`)).can.edit, false, 'no longer the owner, never the maker');
  await send('adder', 'PATCH', `/library/items/${ids.dOwned}`, { owner_user_id: ids.owner, status: 'CURRENT' });
  assert.match((await send('owner', 'PATCH', `/library/items/${ids.dOwned}`, { owner_user_id: ids.sales }, 400)).error, /owner who can see/);
  assert.match((await send('owner', 'PATCH', `/library/items/${ids.dOwned}`, { notice_days: 5000 }, 400)).details[0].message, /0 to 3650/);
  assert.equal((await send('owner', 'PATCH', `/library/items/${ids.dOwned}`, { expires_on: '2027-02-30' }, 400)).details[0].message, 'That date does not exist');

  const shared = keep('PUT /items/:id/sharing', await send('owner', 'PUT', `/library/items/${ids.dOwned}/sharing`, { source_sharing: 'RESTRICTED' }));
  assert.equal(shared.item.sharing.value, 'RESTRICTED');
  assert.equal(shared.item.sharing.how, 'PERSON');
  assert.equal(shared.item.sharing.by_name, 'Ana Example');
  assert.ok(shared.item.sharing.at);
  const { rows: [recorded] } = await query(`SELECT detail FROM library_activity WHERE item_id = $1 AND action = 'SHARING_RECORDED'`, [ids.dOwned]);
  assert.deepEqual(recorded.detail, { from: 'UNKNOWN', to: 'RESTRICTED' });
  // wider than the space expects: Investors expects Restricted
  const wide = await send('owner', 'PUT', `/library/items/${ids.dOwned}/sharing`, { source_sharing: 'ANYONE_WITH_LINK' });
  assert.equal(wide.item.sharing.wider, true);
  await send('owner', 'PUT', `/library/items/${ids.dOwned}/sharing`, { source_sharing: 'RESTRICTED' });
  assert.equal((await send('owner', 'PUT', `/library/items/${ids.dOwned}/sharing`, { source_sharing: 'SOMETIMES' }, 400)).error, 'Validation failed');
});

// ---------------------------------------------------------------- versions

test('versions: a new version supersedes the old one; exactly one is current; stars, place and history follow the document', async (t) => {
  if (skip(t)) return;
  await send('owner', 'PUT', `/library/items/${ids.dPitch}/star`, {});
  await send('adder', 'PUT', `/library/items/${ids.dPitch}/sharing`, { source_sharing: 'RESTRICTED' });
  const next = keep('POST /items/:id/versions', await send('adder', 'POST', `/library/items/${ids.dPitch}/versions`, {
    url: gslides('1PitchDeckV8AbCd'), label: 'v8', note: 'After the Example Capital call', expires_on: '2027-06-30',
  }, 201));
  assert.equal(next.item.version.no, 2);
  assert.equal(next.item.version.label, 'v8');
  assert.equal(next.item.id, ids.dPitch, 'the same document: the TaskFlow link opens the new version');
  assert.equal(next.item.expires_on, '2027-06-30');
  assert.deepEqual(next.versions.map((v) => [v.no, v.current]), [[2, true], [1, false]]);
  assert.ok(next.versions[1].superseded_at);
  assert.equal(next.versions[1].superseded_by.id, ids.adder);
  assert.equal(next.item.sharing.value, 'UNKNOWN', 'a recorded answer about the old file is not carried to another file');
  const rows = await versionsOf(ids.dPitch);
  assert.equal(rows.filter((v) => v.superseded_at === null).length, 1, 'exactly one current');
  // the star and the place follow
  const home = await get('owner', '/library/home');
  const star = home.starred.find((r) => r.id === ids.dPitch);
  assert.equal(star.version.no, 2);
  assert.deepEqual(star.path, [{ id: ids.fPitch, name: 'Pitch decks' }]);
  // the history follows too
  const read = await get('mgr', `/library/items/${ids.dPitch}/activity`);
  assert.deepEqual(read.entries.map((e) => e.action).slice(0, 3), ['VERSION_ADDED', 'SHARING_RECORDED', 'ITEM_ADDED']);
  assert.equal(read.entries[0].text, 'Added version 2: Google Slides (docs.google.com)');
  // with how it is shared said in the same request
  const third = await send('adder', 'POST', `/library/items/${ids.dPitch}/versions`, { url: gslides('1PitchDeckV9AbCd'), source_sharing: 'RESTRICTED' }, 201);
  assert.equal(third.item.version.no, 3);
  assert.equal(third.item.sharing.value, 'RESTRICTED');
  assert.equal((await versionsOf(ids.dPitch)).filter((v) => v.superseded_at === null).length, 1);
  // only its editors
  assert.match((await send('owner', 'POST', `/library/items/${ids.dPitch}/versions`, { url: gslides('1PitchDeckV0AbCd') }, 403)).error, /owner, the person who added it/);
});

// ---------------------------------------------------------------- Fix this link

test('fix this link: editors only; checked again; the history keeps the old and new type and host, never the address', async (t) => {
  if (skip(t)) return;
  const [v1] = await versionsOf(ids.dBrochure);
  assert.match((await send('viewer', 'PATCH', `/library/items/${ids.dBrochure}/versions/${v1.id}`, { url: 'https://www.canva.com/design/DAFbrochure1/view' }, 403)).error, /owner, the person who added it/);
  assert.deepEqual(await send('sales', 'PATCH', `/library/items/${ids.dPitch}/versions/${v1.id}`, { label: 'x' }, 404), NOT_FOUND);
  assert.deepEqual(await send('other', 'PATCH', `/library/items/${ids.dBrochure}/versions/${NEVER}`, { label: 'x' }, 404), NOT_FOUND);
  const [pitchV1] = await versionsOf(ids.dPitch);
  assert.deepEqual(await send('other', 'PATCH', `/library/items/${ids.dBrochure}/versions/${pitchV1.id}`, { label: 'x' }, 404), NOT_FOUND, 'a version of another document');
  assert.match((await send('other', 'PATCH', `/library/items/${ids.dBrochure}/versions/${v1.id}`, { url: 'javascript:alert(1)' }, 400)).error, /http and https/);
  // the same file as another document the caller can see
  const dup = await call('PATCH', `/library/items/${ids.dBrochure}/versions/${v1.id}`, { who: 'other', body: { url: 'https://docs.google.com/document/d/e/2PACX-1vSamplePublishedDoc/pub' } });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.details.code, 'ALREADY_HERE');
  assert.deepEqual(dup.body.details.matches.map((m) => m.id), [ids.dPub]);
  const fixed = keep('PATCH /items/:id/versions/:versionId', await send('other', 'PATCH', `/library/items/${ids.dBrochure}/versions/${v1.id}`, {
    url: 'https://www.canva.com/design/DAFbrochure1/view', label: 'Print run',
  }));
  assert.equal(fixed.item.version.link_type, 'CANVA_DESIGN');
  assert.equal(fixed.item.version.no, 1, 'no false v2');
  assert.equal(fixed.item.version.label, 'Print run');
  assert.equal(fixed.versions.length, 1);
  const { rows } = await query(`SELECT action, detail FROM library_activity WHERE item_id = $1 AND action IN ('LINK_FIXED', 'VERSION_EDITED') ORDER BY id`, [ids.dBrochure]);
  assert.deepEqual(rows.map((r) => r.action), ['LINK_FIXED', 'VERSION_EDITED']);
  assert.deepEqual(rows[0].detail, { version_no: 1, from_link_type: 'WEB', from_host: 'www.example.com', to_link_type: 'CANVA_DESIGN', to_host: 'www.canva.com' });
  const everywhere = JSON.stringify((await query('SELECT * FROM library_versions')).rows) + JSON.stringify((await query('SELECT * FROM library_activity')).rows);
  assert.ok(!everywhere.includes('sample-brochre'), 'the wrong address is not kept anywhere');
});

// ---------------------------------------------------------------- withdraw

test('withdraw: the withdrawn address appears in no answer to a non-manager; withdrawing the current version makes the previous one current', async (t) => {
  if (skip(t)) return;
  const right = gdoc('1WithdrawOneAbc');
  const wrong = gdoc('1WrongFileXyz12');
  const made = await add('adder', { space_id: ids.res, folder_id: ids.fPitch, title: 'Sample Agro term notes', url: right, owner_user_id: ids.owner });
  ids.dW = made.item.id;
  await send('adder', 'POST', `/library/items/${ids.dW}/versions`, { url: wrong, label: 'Signed copy' }, 201);
  const [v1, v2] = await versionsOf(ids.dW);
  assert.match((await send('adder', 'POST', `/library/items/${ids.dW}/versions/${v2.id}/withdraw`, { reason: 'Wrong file' }, 403)).error, /managers/);
  assert.equal((await call('POST', `/library/items/${ids.dW}/versions/${v2.id}/withdraw`, { who: 'mgr', body: {} })).status, 400, 'a reason is needed');
  assert.match((await send('mgr', 'POST', `/library/items/${ids.dW}/versions/${v2.id}/withdraw`, { reason: 'see https://example.com' }, 400)).error, /web addresses/);
  const done = keep('POST /items/:id/versions/:versionId/withdraw', await send('mgr', 'POST', `/library/items/${ids.dW}/versions/${v2.id}/withdraw`, { reason: 'Wrong file' }));
  assert.equal(done.item.version.id, v1.id, 'the previous version is current again');
  const w = done.versions.find((v) => v.id === v2.id);
  assert.deepEqual([w.withdrawn, w.withdrawn_by.id, w.withdrawn_reason, w.current], [true, ids.mgr, 'Wrong file', false]);
  assert.ok(w.url.includes('1WrongFileXyz12'), 'managers still see it');
  const rows = await versionsOf(ids.dW);
  assert.equal(rows.filter((v) => v.superseded_at === null).length, 1);

  // no answer to a non-manager holds it: the document, lists, search, home, history (the history never holds an address at all)
  const answers = [
    await get('adder', `/library/items/${ids.dW}`),
    await list('adder', { folder_id: ids.fPitch }),
    await search('adder', { q: 'term notes' }),
    await get('owner', '/library/home'),
    await get('owner', `/library/items/${ids.dW}/activity`),
    await get('mgr', `/library/items/${ids.dW}/activity`),
  ];
  for (const a of answers) assert.ok(!JSON.stringify(a).includes('1WrongFileXyz12'), JSON.stringify(a).slice(0, 200));
  assert.equal(answers[0].versions.length, 1);
  // check-url gives back the clean form of what was pasted, and never says a withdrawn version holds it
  const pasted = await send('adder', 'POST', '/library/items/check-url', { url: wrong });
  assert.deepEqual(pasted.matches, []);
  assert.deepEqual((await send('mgr', 'POST', '/library/items/check-url', { url: wrong })).matches, [], 'not even to a manager: a withdrawn version is not "already here"');
  // fixing or reading a withdrawn version as a non-manager: it does not exist
  assert.deepEqual(await send('adder', 'PATCH', `/library/items/${ids.dW}/versions/${v2.id}`, { label: 'x' }, 404), NOT_FOUND);
  assert.match((await send('mgr', 'PATCH', `/library/items/${ids.dW}/versions/${v2.id}`, { label: 'x' }, 400)).error, /Restore this version/);

  // withdrawing the last one leaves "No link"; restoring then makes it current; another restored version stays older
  const none = await send('mgr', 'POST', `/library/items/${ids.dW}/versions/${v1.id}/withdraw`, { reason: 'Superseded at Google' });
  assert.equal(none.item.version, null);
  assert.equal((await get('adder', `/library/items/${ids.dW}`)).versions.length, 0);
  const back = keep('POST /items/:id/versions/:versionId/restore', await send('mgr', 'POST', `/library/items/${ids.dW}/versions/${v1.id}/restore`, {}));
  assert.equal(back.item.version.id, v1.id, 'no version was current, so the restored one is');
  const older = await send('sup', 'POST', `/library/items/${ids.dW}/versions/${v2.id}/restore`, {});
  assert.equal(older.item.version.id, v1.id, 'the current link does not change under anyone');
  assert.equal(older.versions.find((v) => v.id === v2.id).current, false);
  // and withdrawn again, for the rest of the tests
  await send('mgr', 'POST', `/library/items/${ids.dW}/versions/${v2.id}/withdraw`, { reason: 'Wrong file' });
  const actions = (await get('mgr', `/library/items/${ids.dW}/activity`)).entries.map((e) => e.text);
  assert.ok(actions.includes('Withdrew version 2; version 1 is current again'), actions.join(' | '));
  assert.ok(actions.includes('Withdrew version 1; no link is left'));
  assert.ok(actions.includes('Restored version 1 as the current one'));
});

// ---------------------------------------------------------------- lists

test('list: GET /items for a folder or the top of a space; sort; starred; total; archived_hidden; cursor', async (t) => {
  if (skip(t)) return;
  const pitch = keep('GET /items', await list('adder', { folder_id: ids.fPitch }));
  assert.deepEqual(titles(pitch.items).sort(), ['Ana pitch notes', 'Example Capital pitch deck', 'Sample Agro term notes']);
  assert.equal(pitch.total, 3);
  assert.equal(pitch.archived_hidden, 0);
  assert.equal(pitch.next_cursor, null);
  assert.deepEqual(titles((await list('adder', { folder_id: ids.fPitch, sort: 'newest' })).items), ['Sample Agro term notes', 'Ana pitch notes', 'Example Capital pitch deck']);
  assert.deepEqual(titles((await list('adder', { folder_id: ids.fPitch, sort: 'date' })).items), ['Ana pitch notes', 'Example Capital pitch deck', 'Sample Agro term notes'], '1b: none has a next date, so by title');
  assert.deepEqual(titles((await list('adder', { folder_id: ids.fPitch, sort: 'title' })).items), ['Ana pitch notes', 'Example Capital pitch deck', 'Sample Agro term notes']);
  // pages
  const first = await list('adder', { folder_id: ids.fPitch, sort: 'title', limit: 2 });
  assert.equal(first.items.length, 2);
  assert.equal(first.total, 3);
  const rest = await list('adder', { folder_id: ids.fPitch, sort: 'title', limit: 2, cursor: first.next_cursor });
  assert.deepEqual(titles(rest.items), ['Sample Agro term notes']);
  assert.equal(rest.next_cursor, null);
  assert.equal((await call('GET', `/library/items${qs({ folder_id: ids.fPitch, cursor: 'nonsense!' })}`, { who: 'adder' })).status, 400);
  assert.equal((await call('GET', `/library/items${qs({ folder_id: ids.fPitch, sort: 'newest', cursor: first.next_cursor })}`, { who: 'adder' })).status, 400, 'a marker for another sort');
  // a forged marker with the right shape but a time that does not exist: 400 in plain words, never a 500
  const forged = (parts) => Buffer.from(JSON.stringify(parts)).toString('base64url');
  const said = [];
  const real = console.error;
  console.error = (...args) => said.push(args.join(' '));
  try {
    for (const [p, parts] of [
      ['/library/items', { folder_id: ids.fPitch, sort: 'newest', cursor: forged(['newest', '2026-02-31 10:00:00+00', 1]) }],
      ['/library/items', { folder_id: ids.fPitch, sort: 'newest', cursor: forged(['newest', '2026-12-18 10:00:00+99', 1]) }],
      ['/library/search', { q: 'sample', cursor: forged(['relevance', 1, '2026-99-99 99:99:99+00', 1]) }],
    ]) {
      const r = await call('GET', `${p}${qs(parts)}`, { who: 'adder' });
      assert.equal(r.status, 400, `${p} ${parts.cursor}`);
      assert.deepEqual(r.body, { error: 'That page marker is not one TaskFlow gave' });
    }
  } finally {
    console.error = real;
  }
  assert.deepEqual(said, [], 'nothing reached the error log');
  // a real time a marker may hold, with its fraction and offset, still pages
  assert.equal((await call('GET', `/library/items${qs({ folder_id: ids.fPitch, sort: 'newest', cursor: forged(['newest', 0, '2024-02-29 23:59:59.123456+05:30', NEVER]) })}`, { who: 'adder' })).status, 200);
  // the top of a space holds only what is not in a folder
  assert.deepEqual(titles((await list('adder', { space_id: ids.agree })).items), ['Sample shared price sheet']);
  assert.equal((await list('adder', { space_id: ids.res })).total, 0);
  // starred: the caller's own
  assert.deepEqual((await list('owner', { folder_id: ids.fPitch, starred: 1 })).items.map((r) => r.id), [ids.dPitch]);
  assert.deepEqual((await list('adder', { folder_id: ids.fPitch, starred: 1 })).items, []);
  // filters
  assert.deepEqual((await list('adder', { folder_id: ids.fPitch, kind: 'REPORT' })).items.map((r) => r.id), [ids.dOwned]);
  assert.equal((await call('GET', `/library/items${qs({ folder_id: ids.fPitch, kind: 'mou' })}`, { who: 'adder' })).status, 400);
  // hidden places answer like places never used
  assert.deepEqual(await list('owner', { folder_id: ids.fCap }, 404), NOT_FOUND);
  assert.deepEqual(await list('owner', { folder_id: NEVER }, 404), NOT_FOUND);
  assert.deepEqual(await list('sales', { space_id: ids.res }, 404), NOT_FOUND);
  assert.deepEqual(await list('sales', { space_id: NEVER }, 404), NOT_FOUND);
  assert.equal((await call('GET', `/library/items${qs({ space_id: ids.open, folder_id: ids.fPitch })}`, { who: 'adder' })).status, 400);
  // every document the caller can see, with nothing named
  const everything = await list('viewer', {});
  assert.ok(everything.items.every((r) => r.space.id === ids.open));
});

// ---------------------------------------------------------------- search

test('search: "latest investor deck", "mous" and "sample agro mou"; every word must match; a hidden folder\'s name never makes a result', async (t) => {
  if (skip(t)) return;
  ids.dMou1 = (await add('adder', { space_id: ids.agree, folder_id: ids.fMous, title: 'Distribution MOU 2026', url: gdoc('1DistributionMou'), counterparty: 'Sample Agro', tags: ['renewal'] })).item.id;
  ids.dMou2 = (await add('adder', { space_id: ids.agree, folder_id: ids.fMous, title: 'Field partner MOU', url: gdoc('1FieldPartnerMou'), counterparty: 'Example Capital', reference_no: 'EC-2026-07' })).item.id;
  assert.equal((await get('adder', `/library/items/${ids.dMou1}`)).item.kind, 'MOU');

  const deck = keep('GET /search', await search('adder', { q: 'latest investor deck' }));
  assert.deepEqual(deck.words, ['investor', 'deck']);
  assert.equal(deck.items[0].id, ids.dPitch, 'the pitch deck in Investors › Pitch decks, first');
  assert.deepEqual(deck.items[0].path, [{ id: ids.fPitch, name: 'Pitch decks' }]);
  assert.deepEqual(deck.folders, [{ id: ids.fPitch, name: 'Pitch decks', space: { id: ids.res, name: 'Investors' }, path: [{ id: ids.fPitch, name: 'Pitch decks' }] }]);
  assert.ok(deck.items.every((r) => r.space.id === ids.res));
  assert.deepEqual((await search('adder', { q: 'mous' })).items.map((r) => r.id).sort(), [ids.dMou1, ids.dMou2].sort());
  assert.deepEqual((await search('adder', { q: 'memorandum of understanding' })).items.map((r) => r.id).sort(), [ids.dMou1, ids.dMou2].sort(), 'the kind\'s search words');
  assert.deepEqual((await search('adder', { q: 'sample agro mou' })).items.map((r) => r.id), [ids.dMou1], 'the other party is searched');
  assert.deepEqual((await search('adder', { q: 'EC-2026' })).items.map((r) => r.id), [ids.dMou2], 'the reference no. is searched');
  assert.deepEqual((await search('adder', { q: 'renewals' })).items.map((r) => r.id), [ids.dMou1], 'tags, plurals folded');
  assert.deepEqual((await search('adder', { q: 'investor banana' })).items, [], 'every word must match');
  assert.equal((await search('adder', { q: '100%_sure' })).total, 0, '% and _ are taken literally');
  // ranking: a title match before a match on the kind or the place
  const decks = (await search('adder', { q: 'pitch' })).items.map((r) => r.id);
  assert.ok(decks.indexOf(ids.dPitch) < decks.indexOf(ids.dOwned), decks.join(','));

  // a hidden folder's name: nothing, not even the folder
  for (const q of ['term sheets', 'cap table']) {
    const r = await search('owner', { q });
    assert.ok(!r.items.some((x) => x.id === ids.dCap));
    assert.deepEqual(r.folders, []);
    assert.ok(!JSON.stringify(r).includes('Term sheets') && !JSON.stringify(r).includes('Cap table'), q);
  }
  assert.ok((await search('mgr', { q: 'term sheets' })).folders.some((f) => f.id === ids.fTerms), 'its managers see it');
  assert.deepEqual((await search('adder', { q: 'cap table' })).folders.map((f) => f.id), [ids.fCap]);
  // someone outside Investors: no result, no name
  const sales = await search('sales', { q: 'investor deck' });
  assert.ok(!sales.items.some((r) => r.space.id === ids.res));
  assert.ok(!JSON.stringify(sales).includes('Investors') && !JSON.stringify(sales).includes('Pitch decks'));

  // archived documents are left out and counted
  await send('adder', 'POST', '/library/items/archive', { item_ids: [ids.dUpdateCopy] });
  const updates = await search('adder', { q: 'investor update' });
  assert.ok(updates.items.some((r) => r.id === ids.dUpdate));
  assert.ok(!updates.items.some((r) => r.id === ids.dUpdateCopy));
  assert.equal(updates.archived_hidden, 2, 'this copy and the one archived earlier');
  const withArchived = await search('adder', { q: 'investor update', archived: 1 });
  assert.ok(withArchived.items.some((r) => r.id === ids.dUpdateCopy && r.archived));
  assert.equal(withArchived.archived_hidden, 0);
  assert.equal(withArchived.total, updates.total + 2);

  // filters
  assert.deepEqual((await search('adder', { kind: 'MOU' })).items.map((r) => r.id).sort(), [ids.dMou1, ids.dMou2].sort());
  assert.deepEqual((await search('other', { type: 'CANVA_DESIGN' })).items.map((r) => r.id), [ids.dBrochure]);
  assert.deepEqual((await search('other', { sharing: 'PUBLIC' })).items.map((r) => r.id), [ids.dPub]);
  assert.deepEqual((await search('adder', { tag: 'Renewal' })).items.map((r) => r.id), [ids.dMou1]);
  assert.deepEqual((await search('adder', { owner_id: ids.owner, q: 'notes' })).items.map((r) => r.id).sort(), [ids.dOwned, ids.dW].sort());
  assert.deepEqual((await search('adder', { q: 'mou', space_id: ids.agree, folder_id: ids.fMous })).items.length, 2);
  assert.deepEqual((await search('adder', { q: 'pitch', folder_id: ids.fCap })).items, []);
  assert.deepEqual((await search('adder', { q: 'deck', kind: 'PITCH_DECK' })).folders, [], 'document filters leave the folders out');
  assert.deepEqual((await search('owner', { has_date_within: 120 })).items.map((r) => r.id), [], '1b: a Report has no dates that matter for its kind (library1bItems.test.js checks the dates)');
  for (const params of [{ kind: 'nope' }, { type: 'NOPE' }, { status: 'ARCHIVED' }, { sharing: 'x' }, { sort: 'size' }, { owner_id: 'x' }]) {
    assert.equal((await call('GET', `/library/search${qs(params)}`, { who: 'adder' })).status, 400, JSON.stringify(params));
  }
  for (const params of [{ space_id: ids.res }, { space_id: NEVER }, { folder_id: ids.fCap }, { folder_id: NEVER }]) {
    assert.deepEqual(await search('sales', params, 404), NOT_FOUND);
  }

  // pages are stable: the same rows, in the same order, as one long page
  for (const letter of ['A', 'B', 'C', 'D', 'E']) await add('other', { space_id: ids.open, folder_id: ids.fDecks, title: `Sample paging deck ${letter}`, url: `https://www.example.com/paging/${letter}` });
  for (const sort of ['relevance', 'title', 'updated']) {
    const whole = await search('other', { q: 'paging', sort, limit: 50 });
    assert.equal(whole.items.length, 5);
    const seen = [];
    let cursor = null;
    let pages = 0;
    do {
      const page = await search('other', { q: 'paging', sort, limit: 2, ...(cursor ? { cursor } : {}) });
      assert.equal(page.total, 5);
      if (cursor) assert.deepEqual(page.folders, []);
      seen.push(...page.items.map((r) => r.id));
      cursor = page.next_cursor;
      pages += 1;
    } while (cursor && pages < 10);
    assert.deepEqual(seen, whole.items.map((r) => r.id), sort);
  }
  assert.deepEqual(titles((await search('other', { q: 'paging', sort: 'title' })).items), ['Sample paging deck A', 'Sample paging deck B', 'Sample paging deck C', 'Sample paging deck D', 'Sample paging deck E']);
  assert.ok((await search('other', { q: 'deck' })).folders.some((f) => f.id === ids.fDecks), '"Go to folder" for Company decks');
});

// ---------------------------------------------------------------- archive, restore

test('archive and restore: kept out of lists, not hidden from its readers; only its editors', async (t) => {
  if (skip(t)) return;
  const archived = keep('POST /items/archive', await send('owner', 'POST', '/library/items/archive', { item_ids: [ids.dOwned] }));
  assert.equal(archived.archived, 1);
  assert.equal(archived.items[0].archived, true);
  const folder = await list('adder', { folder_id: ids.fPitch });
  assert.ok(!folder.items.some((r) => r.id === ids.dOwned));
  assert.equal(folder.archived_hidden, 1);
  assert.ok((await list('adder', { folder_id: ids.fPitch, archived: 1 })).items.some((r) => r.id === ids.dOwned));
  assert.equal((await get('adder', `/library/items/${ids.dOwned}`)).item.archived, true, 'archiving does not change who can see it');
  assert.equal((await send('owner', 'POST', '/library/items/archive', { item_ids: [ids.dOwned] })).archived, 0, 'twice is harmless');
  const restored = keep('POST /items/:id/restore', await send('owner', 'POST', `/library/items/${ids.dOwned}/restore`, {}));
  assert.equal(restored.item.archived, false);
  assert.match((await send('viewer', 'POST', '/library/items/archive', { item_ids: [ids.dMkt] }, 403)).error, /owner, the person who added it/);
  assert.deepEqual(await send('owner', 'POST', '/library/items/archive', { item_ids: [ids.dOwned, ids.dCap] }, 404), NOT_FOUND, 'one hidden document: the whole request is 404');
  assert.equal((await query('SELECT archived_at FROM library_items WHERE id = $1', [ids.dOwned])).rows[0].archived_at, null, 'and nothing was archived');
  const { rows } = await query(`SELECT action FROM library_activity WHERE item_id = $1 AND action IN ('ITEM_ARCHIVED', 'ITEM_RESTORED') ORDER BY id`, [ids.dOwned]);
  assert.deepEqual(rows.map((r) => r.action), ['ITEM_ARCHIVED', 'ITEM_RESTORED']);
});

// ---------------------------------------------------------------- stars and Recent

test('stars and Recent are each person\'s own; used answers 204 for anyone who can see it', async (t) => {
  if (skip(t)) return;
  const r1 = await call('POST', `/library/items/${ids.dMkt}/used`, { who: 'viewer', body: { action: 'OPEN' } });
  assert.equal(r1.status, 204);
  assert.equal(r1.body, null);
  await send('viewer', 'POST', `/library/items/${ids.dMkt}/used`, { action: 'COPY' }, 204);
  await send('viewer', 'POST', `/library/items/${ids.dMkt}/used`, { action: 'EMAIL' }, 204);
  const { rows } = await query('SELECT opens, copies FROM library_opens WHERE item_id = $1 AND user_id = $2', [ids.dMkt, ids.viewer]);
  assert.deepEqual(rows, [{ opens: 1, copies: 2 }], 'one row per person, document and day');
  assert.deepEqual((await get('viewer', '/library/home')).recent.map((r) => r.id), [ids.dMkt]);
  assert.deepEqual((await get('other', '/library/home')).recent, [], 'nobody else sees my Recent');
  assert.deepEqual((await get('mktmgr', '/library/home')).recent, [], 'not even the space\'s manager');
  assert.equal((await call('POST', `/library/items/${ids.dMkt}/used`, { who: 'viewer', body: { action: 'PRINT' } })).status, 400);
  assert.deepEqual(await send('viewer', 'POST', `/library/items/${ids.dPitch}/used`, { action: 'OPEN' }, 404), NOT_FOUND);

  const starred = keep('PUT /items/:id/star', await send('viewer', 'PUT', `/library/items/${ids.dMkt}/star`, {}));
  assert.deepEqual(starred, { starred: true });
  await send('viewer', 'PUT', `/library/items/${ids.dMkt}/star`, {});
  assert.deepEqual((await get('viewer', '/library/home')).starred.map((r) => r.id), [ids.dMkt]);
  assert.deepEqual((await get('other', '/library/home')).starred, []);
  assert.equal((await search('viewer', { q: 'marketing plan' })).items[0].starred, true);
  assert.equal((await search('other', { q: 'marketing plan' })).items[0].starred, false);
  keep('DELETE /items/:id/star', await send('viewer', 'DELETE', `/library/items/${ids.dMkt}/star`));
  assert.deepEqual((await get('viewer', '/library/home')).starred, []);
  assert.deepEqual(await send('viewer', 'PUT', `/library/items/${ids.dPitch}/star`, {}, 404), NOT_FOUND);
});

// ---------------------------------------------------------------- move

test('move: an Adder sending confirm_widen on a widening move gets 403 NEEDS_MANAGER; the preview equals the change; the history never names a hidden place', async (t) => {
  if (skip(t)) return;
  ids.dMove = (await add('adder', { space_id: ids.res, folder_id: ids.fData, title: 'Sample Agro one-pager', url: gdoc('1OnePagerMoveAb') })).item.id;
  const before = (await effectiveAudience(ids.res, ids.fData)).count;
  const openCount = (await effectiveAudience(ids.open)).count;
  const body = { item_ids: [ids.dMove], space_id: ids.open };

  const preview = keep('POST /items/move/preview', await send('adder', 'POST', '/library/items/move/preview', body));
  assert.equal(preview.documents, 1);
  assert.equal(preview.adds, openCount - before);
  assert.equal(preview.widening, 1);
  assert.equal(preview.needs_manager, true);
  assert.deepEqual(preview.needs_manager_spaces, [{ id: ids.res, name: 'Investors' }]);
  assert.ok(preview.managers.includes('Priya Sample'));
  // with a second document whose move widens nothing, only the space whose move widens is named
  const draft = (await add('adder', { space_id: ids.open, folder_id: ids.fDecks, title: 'Sample one-pager draft', url: gdoc('1OnePagerDraftAb') })).item.id;
  const both = await send('adder', 'POST', '/library/items/move/preview', { item_ids: [ids.dMove, draft], space_id: ids.open });
  assert.deepEqual(both.from.map((f) => f.space.name).sort(), ['Investors', 'Sample Marketing']);
  assert.deepEqual(both.needs_manager_spaces, [{ id: ids.res, name: 'Investors' }], 'not Sample Marketing, whose move widens nothing');
  await query('UPDATE library_items SET archived_at = now() WHERE id = $1', [draft]);
  assert.deepEqual(preview.to, { space: { id: ids.open, name: 'Sample Marketing' }, path: [], place: 'Sample Marketing' });
  const refused = await call('POST', '/library/items/move', { who: 'adder', body: { ...body, confirm_widen: true } });
  assert.equal(refused.status, 403, 'a confirmation is not a permission');
  keep('POST /items/move (403 NEEDS_MANAGER)', refused.body);
  assert.equal(refused.body.details.code, 'NEEDS_MANAGER');
  assert.ok(refused.body.details.managers.includes('Priya Sample'));
  assert.match(refused.body.error, new RegExp(`^Moving to Sample Marketing would let ${preview.adds} more people see it\\. Ask a manager of Investors to move it \\(`));

  // a manager of the space it leaves: the confirmation, then the move
  const p2 = await send('mgr', 'POST', '/library/items/move/preview', body);
  assert.equal(p2.needs_manager, false);
  assert.deepEqual(p2.needs_manager_spaces, []);
  assert.equal(p2.adds, preview.adds);
  const wait = await call('POST', '/library/items/move', { who: 'mgr', body });
  assert.equal(wait.status, 409);
  keep('POST /items/move (409 WIDENS_ACCESS)', wait.body);
  assert.deepEqual({ code: wait.body.details.code, adds: wait.body.details.adds, documents: wait.body.details.documents }, { code: 'WIDENS_ACCESS', adds: p2.adds, documents: 1 });
  assert.equal(wait.body.details.sample.length, Math.min(5, p2.adds));
  const moved = keep('POST /items/move', await send('mgr', 'POST', '/library/items/move', { ...body, confirm_widen: true }));
  assert.equal(moved.moved, 1);
  assert.deepEqual(moved.items[0].space, { id: ids.open, name: 'Sample Marketing' });
  assert.equal((await effectiveAudience(ids.open)).count - before, p2.adds, 'the preview\'s number is what changed');
  ok(await call('GET', `/library/items/${ids.dMove}`, { who: 'viewer' }));

  // the Marketing manager reads its history: Investors is never named
  const history = keep('GET /items/:id/activity', await get('mktmgr', `/library/items/${ids.dMove}/activity`));
  const text = JSON.stringify(history);
  assert.ok(!text.includes('Investors') && !text.includes('Data room'), text);
  const move = history.entries.find((e) => e.action === 'ITEM_MOVED');
  assert.deepEqual(move.detail.from_space, { id: null, name: "a place you can't see" });
  assert.deepEqual(move.detail.to_space, { id: ids.open, name: 'Sample Marketing' });
  assert.equal(move.detail.widened, true);
  assert.equal(move.text, "Moved from a place you can't see to Sample Marketing, which let more people see it");
  assert.deepEqual(history.entries.find((e) => e.action === 'ITEM_ADDED').space, { id: null, name: "a place you can't see" });
  const sup = await get('sup', `/library/items/${ids.dMove}/activity`);
  assert.equal(sup.entries.find((e) => e.action === 'ITEM_MOVED').text, 'Moved from Investors › Data room to Sample Marketing, which let more people see it');

  // narrowing: no confirmation, and the answer says who loses access
  const back = await send('adder', 'POST', '/library/items/move/preview', { item_ids: [ids.dMove], space_id: ids.res, folder_id: ids.fData });
  assert.equal(back.adds, 0);
  assert.equal(back.removes, p2.adds);
  assert.equal(back.sample_removes.length, 5);
  assert.equal(back.needs_manager, false);
  const narrowed = await send('adder', 'POST', '/library/items/move', { item_ids: [ids.dMove], space_id: ids.res, folder_id: ids.fData });
  assert.equal(narrowed.change.removes, back.removes);
  assert.deepEqual(await get('mktmgr', `/library/items/${ids.dMove}`, 404), NOT_FOUND, 'gone at once for the people who lost it');

  // hidden documents and places answer 404; edit rights where it is, add rights where it goes
  assert.deepEqual(await send('other', 'POST', '/library/items/move', { item_ids: [ids.dBrochure, ids.dPitch], space_id: ids.open }, 404), NOT_FOUND);
  assert.deepEqual(await send('other', 'POST', '/library/items/move', { item_ids: [NEVER], space_id: ids.open }, 404), NOT_FOUND);
  assert.deepEqual(await send('other', 'POST', '/library/items/move/preview', { item_ids: [ids.dBrochure], space_id: ids.res }, 404), NOT_FOUND);
  assert.match((await send('viewer', 'POST', '/library/items/move', { item_ids: [ids.dMkt], space_id: ids.open, folder_id: ids.fDecks }, 403)).error, /not add/);
  assert.match((await send('other', 'POST', '/library/items/move', { item_ids: [ids.dMkt], space_id: ids.open, folder_id: ids.fDecks }, 403)).error, /can't move Sample Marketing plan/);
  assert.equal((await call('POST', '/library/items/move', { who: 'other', body: { item_ids: [], space_id: ids.open } })).status, 400);
  // the same place: nothing to do
  assert.equal((await send('other', 'POST', '/library/items/move', { item_ids: [ids.dBrochure], space_id: ids.open, folder_id: ids.fDecks })).moved, 0);
});

// ---------------------------------------------------------------- add several

test('add several: 100 rows, per-row refusals and duplicates, one history entry per document with a shared batch number', async (t) => {
  if (skip(t)) return;
  const rows = Array.from({ length: 100 }, (_, i) => ({ title: `Sample bulk link ${i}`, url: `https://www.example.com/sample/bulk-${i}` }));
  rows[3] = { url: 'https://www.example.com/sample/no-title' };
  rows[7] = { title: 'Sample script', url: 'javascript:alert(1)' };
  rows[9] = { title: 'Sample machine', url: 'http://localhost/x' };
  rows[11] = { title: 'Sample repeat', url: rows[10].url };
  rows[13] = { title: 'Sample hidden folder', url: 'https://www.example.com/sample/hidden', folder_id: ids.fCap };
  rows[15] = { title: 'Sample never folder', url: 'https://www.example.com/sample/never', folder_id: NEVER };
  rows[17] = { title: 'Sample price list again', url: 'https://docs.google.com/document/d/e/2PACX-1vSamplePublishedDoc/pub' };
  rows[19] = { title: 'Sample price list on purpose', url: 'https://docs.google.com/document/d/e/2PACX-1vSamplePublishedDoc/pub', confirm_duplicate: true };
  rows[21] = { title: 'Sample in a folder', url: 'https://www.example.com/sample/in-folder', folder_id: ids.fDecks, kind: 'BROCHURE' };
  rows[23] = 'not a row';
  const result = keep('POST /items/bulk', await send('other', 'POST', '/library/items/bulk', { space_id: ids.open, source_sharing: 'ANYONE_WITH_LINK', rows }));
  const refused = Object.fromEntries(result.refused.map((r) => [r.row, r]));
  assert.deepEqual(Object.keys(refused).map(Number), [3, 7, 9, 11, 13, 15, 17, 23]);
  assert.match(refused[3].error, /title/);
  assert.match(refused[7].error, /http and https/);
  assert.match(refused[9].error, /not reachable/);
  assert.equal(refused[11].code, 'ALREADY_HERE', 'an earlier row of the same batch counts');
  assert.deepEqual(refused[11].matches.map((m) => m.title), ['Sample bulk link 10']);
  assert.equal(refused[13].error, 'Not found');
  assert.deepEqual(refused[13], { ...refused[15], row: 13 }, 'a hidden folder and one never used are refused alike');
  assert.deepEqual(refused[17].matches.map((m) => m.id), [ids.dPub]);
  assert.equal(refused[23].error, 'Each row needs a title and a link');
  assert.equal(result.saved.length, 92);
  const savedRow = (n) => result.saved.find((s) => s.row === n).item;
  assert.equal(savedRow(19).title, 'Sample price list on purpose');
  assert.deepEqual([savedRow(21).folder.id, savedRow(21).kind], [ids.fDecks, 'BROCHURE']);
  assert.equal(savedRow(0).sharing.value, 'ANYONE_WITH_LINK');
  assert.equal(savedRow(0).sharing.how, 'PERSON');
  const { rows: history } = await query(`SELECT item_id FROM library_activity WHERE action = 'ITEM_ADDED' AND (detail->>'batch')::bigint = $1`, [result.batch]);
  assert.equal(history.length, 92);
  assert.equal(new Set(history.map((h) => h.item_id)).size, 92, 'one entry per document');
  // 101 rows: refused as a whole
  const tooMany = await call('POST', '/library/items/bulk', { who: 'other', body: { space_id: ids.open, rows: [...rows, rows[0]] } });
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.body.details[0].message, 'Save up to 100 at a time');
  // a hidden place: 404 for the whole request; rows where the caller cannot add: refused one by one
  assert.deepEqual(await send('other', 'POST', '/library/items/bulk', { space_id: ids.res, rows: [rows[0]] }, 404), NOT_FOUND);
  const viewerTry = await send('viewer', 'POST', '/library/items/bulk', { space_id: ids.open, rows: [{ title: 'Sample', url: 'https://www.example.com/sample/viewer' }] });
  assert.deepEqual(viewerTry.saved, []);
  assert.match(viewerTry.refused[0].error, /not add/);
});

// ---------------------------------------------------------------- every write: 403 or 404

test('writes: 403 in plain words when the document is visible but not the caller\'s, 404 with the same body as a number never used when hidden', async (t) => {
  if (skip(t)) return;
  const [pitchV] = (await versionsOf(ids.dPitch)).slice(-1);
  const [mktV] = await versionsOf(ids.dMkt);
  const surfaces = (id, vid) => [
    ['GET', `/library/items/${id}`],
    ['PATCH', `/library/items/${id}`, { title: 'Sample' }],
    ['PUT', `/library/items/${id}/sharing`, { source_sharing: 'RESTRICTED' }],
    ['POST', `/library/items/${id}/versions`, { url: gdoc('1MatrixVersionAb') }],
    ['PATCH', `/library/items/${id}/versions/${vid}`, { label: 'Sample' }],
    ['POST', `/library/items/${id}/versions/${vid}/withdraw`, { reason: 'Sample' }],
    ['POST', `/library/items/${id}/versions/${vid}/restore`, {}],
    ['POST', `/library/items/${id}/restore`, {}],
    ['PUT', `/library/items/${id}/star`, {}],
    ['DELETE', `/library/items/${id}/star`],
    ['POST', `/library/items/${id}/used`, { action: 'OPEN' }],
    ['GET', `/library/items/${id}/activity`],
    ['POST', '/library/items/archive', { item_ids: [id] }],
    ['POST', '/library/items/move', { item_ids: [id], space_id: ids.open }],
    ['POST', '/library/items/move/preview', { item_ids: [id], space_id: ids.open }],
  ];
  for (const [id, vid] of [[ids.dPitch, pitchV.id], [NEVER, NEVER]]) {
    for (const [method, p, body] of surfaces(id, vid)) {
      const r = await call(method, p, { who: 'sales', body });
      assert.equal(r.status, 404, `${method} ${p}`);
      assert.deepEqual(r.body, NOT_FOUND, `${method} ${p}`);
    }
  }
  // a reader: the page, a star and "used" work; every write, the history and a move preview are 403 (a preview is for someone who could move it)
  for (const [method, p, body] of surfaces(ids.dMkt, mktV.id)) {
    const r = await call(method, p, { who: 'viewer', body });
    const reads = (method === 'GET' && p === `/library/items/${ids.dMkt}`) || p.endsWith('/star') || p.endsWith('/used');
    if (reads) {
      assert.ok(r.status < 300, `${method} ${p} ${r.status}`);
      continue;
    }
    assert.equal(r.status, 403, `${method} ${p}`);
    assert.ok(r.body.error && r.body.error !== 'Not found', `${method} ${p}`);
  }
  // the history of a document: its owner and the space's managers
  assert.match((await get('viewer', `/library/items/${ids.dMkt}/activity`, 403)).error, /owner and the space's managers/);
  assert.match((await get('adder', `/library/items/${ids.dW}/activity`, 403)).error, /owner and the space's managers/, 'Ravi Example added it for Ana Example: adding it does not make its history his to read');
  ok(await call('GET', `/library/items/${ids.dOwned}/activity`, { who: 'owner' }));
  // people without the Library at all
  assert.equal((await call('GET', `/library/items/${ids.dMkt}`, { who: 'revoked' })).status, 403);
  assert.equal((await call('GET', '/library/search?q=deck', { who: 'revoked' })).status, 403);
});

// ---------------------------------------------------------------- the removed owner

test('the removed owner: off the list, their document, its edit, history and versions answer 404; their star is not shown', async (t) => {
  if (skip(t)) return;
  await send('owner', 'PUT', `/library/items/${ids.dOwned}/star`, {});
  await send('mgr', 'PUT', `/library/spaces/${ids.res}/people`, { people: [{ user_id: ids.mgr, role: 'MANAGE' }, { user_id: ids.adder, role: 'ADD' }, { user_id: ids.sup, role: 'MANAGE' }] });
  const [v] = await versionsOf(ids.dOwned);
  const never = await call('GET', `/library/items/${NEVER}`, { who: 'owner' });
  for (const [method, p, body] of [
    ['GET', `/library/items/${ids.dOwned}`],
    ['PATCH', `/library/items/${ids.dOwned}`, { title: 'Sample' }],
    ['PUT', `/library/items/${ids.dOwned}/sharing`, { source_sharing: 'DOMAIN' }],
    ['GET', `/library/items/${ids.dOwned}/activity`],
    ['POST', `/library/items/${ids.dOwned}/versions`, { url: gdoc('1RemovedOwnerAbc') }],
    ['PATCH', `/library/items/${ids.dOwned}/versions/${v.id}`, { label: 'Sample' }],
    ['POST', `/library/items/${ids.dOwned}/used`, { action: 'COPY' }],
  ]) {
    const r = await call(method, p, { who: 'owner', body });
    assert.equal(r.status, 404, `${method} ${p}`);
    assert.deepEqual(r.body, never.body);
  }
  const home = await get('owner', '/library/home');
  assert.ok(!home.starred.some((r) => r.space.id === ids.res));
  assert.deepEqual((await search('owner', { q: 'pitch notes' })).items, []);
  assert.deepEqual((await search('owner', { owner_id: ids.owner })).items, [], 'being the owner grants nothing');
  // it is still theirs on paper, and its managers see that
  assert.equal((await get('mgr', `/library/items/${ids.dOwned}`)).item.owner.id, ids.owner);
});

// ---------------------------------------------------------------- the history, at the end

test('history: no library_activity row holds "http" or a place\'s name; entries read in plain words', async (t) => {
  if (skip(t)) return;
  const { rows: [{ n }] } = await query(`SELECT COUNT(*)::int AS n FROM library_activity WHERE detail::text ILIKE '%http%' OR action ILIKE '%http%'`);
  assert.equal(n, 0);
  const { rows: [{ f }] } = await query(`SELECT COUNT(*)::int AS f FROM library_flags WHERE COALESCE(note, '') ILIKE '%http%'`);
  assert.equal(f, 0);
  const all = JSON.stringify((await query('SELECT detail FROM library_activity')).rows);
  for (const name of ['Investors', 'Pitch decks', 'Data room', 'Sample Marketing', 'Company decks', 'Sample Agreements', 'Cap table', 'Example Capital pitch deck']) {
    assert.ok(!all.includes(name), name);
  }
  assert.equal(entryText({ action: 'ITEM_ADDED', detail: { link_type: 'CANVA_DESIGN', host: 'www.canva.com' } }), 'Added as Canva design (www.canva.com)');
  assert.equal(entryText({ action: 'SHARING_RECORDED', detail: { from: 'UNKNOWN', to: 'RESTRICTED' } }), 'Recorded the sharing at Google or Canva as Restricted (was Not checked)');
  assert.equal(entryText({ action: 'LINK_FIXED', detail: { version_no: 1, from_link_type: 'WEB', from_host: 'www.example.com', to_link_type: 'GOOGLE_DOC', to_host: 'docs.google.com' } }),
    'Fixed the link of version 1: Web link (www.example.com) to Google Doc (docs.google.com)');
  // the cursor pages back through a document's history
  const first = await get('mgr', `/library/items/${ids.dW}/activity?limit=2`);
  assert.equal(first.entries.length, 2);
  const second = await get('mgr', `/library/items/${ids.dW}/activity?limit=2&cursor=${first.next_cursor}`);
  assert.ok(second.entries[0].id < first.entries[1].id);
  assert.equal((await call('GET', `/library/items/${ids.dW}/activity?cursor=abc`, { who: 'mgr' })).status, 400);
});

// ---------------------------------------------------------------- a more private folder in a space open to everyone

test('a more private folder in an open space: its rows and its page say limited; a space\'s filters can reach its folders with within=1', async (t) => {
  if (skip(t)) return;
  const made = await send('sup', 'POST', '/library/spaces', {
    name: 'Sample Open Investors', audience: 'EVERYONE', expected_sharing: 'ANYONE_WITH_LINK', folders_from_starter: 'investors_fundraising',
  }, 201);
  const spaceId = made.space.id;
  const folders = (await get('sup', `/library/spaces/${spaceId}`)).folders;
  const cap = folders.find((f) => f.name === 'Cap table');
  const pitch = folders.find((f) => f.name === 'Pitch decks');
  assert.equal(cap.is_private, true);
  const inCap = (await add('sup', { space_id: spaceId, folder_id: cap.id, title: 'Sample open cap table', url: gsheet('1OpenCapTableAb'), source_sharing: 'ANYONE_WITH_LINK' })).item.id;
  const inPitch = (await add('sup', { space_id: spaceId, folder_id: pitch.id, title: 'Sample open pitch deck', url: gslides('1OpenPitchDeckAb') })).item.id;
  const atTop = (await add('sup', { space_id: spaceId, title: 'Sample open overview', url: gdoc('1OpenOverviewAb') })).item.id;

  const page = await get('sup', `/library/items/${inCap}`);
  assert.equal(page.people_summary.audience, 'EVERYONE');
  assert.equal(page.people_summary.limited, true, 'only the managers see the Cap table');
  assert.equal(page.people_summary.private, true);
  assert.equal(page.item.limited, true);
  assert.equal((await list('sup', { folder_id: cap.id })).items[0].limited, true);
  assert.equal((await list('sup', { folder_id: pitch.id })).items[0].limited, false);
  assert.equal((await list('sup', { space_id: spaceId })).items.find((r) => r.id === atTop).limited, false);
  assert.equal((await get('sup', `/library/items/${atTop}`)).people_summary.private, false);
  // search rows carry it too, so a copy from the finder needs no guess
  assert.equal((await search('sup', { q: 'sample open cap' })).items.find((r) => r.id === inCap).limited, true);

  // the top of the space lists the top only; within=1 lists the whole space, each row still checked
  assert.deepEqual(titles((await list('sup', { space_id: spaceId })).items), ['Sample open overview']);
  assert.deepEqual(titles((await list('sup', { space_id: spaceId, within: 1, sort: 'title' })).items), ['Sample open cap table', 'Sample open overview', 'Sample open pitch deck']);
  assert.deepEqual(titles((await list('sup', { space_id: spaceId, within: 1, sharing: 'UNKNOWN', sort: 'title' })).items), ['Sample open overview', 'Sample open pitch deck']);
  // someone who only sees the open part never gets the more private folder's rows
  const viewerSees = titles((await list('viewer', { space_id: spaceId, within: 1, sort: 'title' })).items);
  assert.deepEqual(viewerSees, ['Sample open overview', 'Sample open pitch deck']);
  assert.deepEqual(await get('viewer', `/library/items/${inCap}`, 404), NOT_FOUND);
  assert.equal((await get('viewer', `/library/items/${inPitch}`)).item.limited, false);
});
