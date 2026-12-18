/**
 * The company library, phase 4 extras (docs/LIBRARY_LATER.md "Phase 4",
 * docs/LIBRARY.md "Also linked from" and "Collections"). Access on every new
 * surface:
 *
 *   - Collections belong to one space: a person who cannot see the space
 *     gets 404, the same as an id never used; an archived one shows to the
 *     space's managers only;
 *   - each member sees, and counts, only the documents in it they can see:
 *     a document in a more private folder is left out for everyone not on
 *     its list, from the list, the count and search alike;
 *   - only documents of the collection's own space, that the caller can see,
 *     can be added; the space's managers and the maker change it; a reorder
 *     by someone who cannot see every document keeps the hidden ones where
 *     they were;
 *   - the history holds ids only: no name, no description, no address;
 *   - Also linked from finds the same file by its match key (not the raw
 *     address) in other records' link columns, and shows each record only to
 *     people who can see it under its own rule; nothing is stored.
 *
 * The access matrix:
 *   sup      a super admin
 *   mgr      a manager: Manages the Limited space (sees every task and restricted CRM links)
 *   adder    Can add in the Limited space; on the more private folder's list
 *   adder2   Can add in the Limited space; not on the folder's list
 *   viewA    Can view the Limited space; on the more private folder's list
 *   viewB    Can view the Limited space; not on the folder's list
 *   sales    a member in Sales (the open space only)
 *
 * Made-up people and organisations only. Nothing is sent anywhere.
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
import { entryText } from '../src/services/library/items.js';
import { reorderSlots } from '../src/services/library/collections.js';
import { matchKey, matchNeedle } from '../../shared/libraryLinks.js';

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
const notFound = async (who, method, p, body) => assert.deepEqual(await send(who, method, p, body, 404), NOT_FOUND);
const keep = (name, body) => {
  const trim = (v) => (Array.isArray(v) ? v.slice(0, 1).map(trim) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x)])) : v);
  examples[name] = trim(body);
  return body;
};
const codeOf = (b) => b?.details?.code;
const gdoc = (id) => `https://docs.google.com/document/d/${id}/edit`;
const itemIdsOf = (body) => body.items.map((i) => i.id);

const PEOPLE = [
  // key, name, role, department
  ['sup', 'Ana Sample', 'super_admin', 'OPS'],
  ['mgr', 'Priya Sample', 'manager', 'OPS'],
  ['adder', 'Ravi Example', 'member', 'OPS'],
  ['adder2', 'Sam Example', 'member', 'OPS'],
  ['viewA', 'Ana Example', 'member', 'OPS'],
  ['viewB', 'Meera Sample', 'member', 'OPS'],
  ['sales', 'Ravi Sample', 'member', 'SAL'],
];

/** A document and its first version, by raw SQL. */
async function addItem({ space, folder = null, title, owner = 'mgr', fileId, url = null }) {
  const address = url || gdoc(fileId);
  const { rows: [item] } = await query(
    `INSERT INTO library_items (space_id, folder_id, title, kind, status, owner_user_id, created_by, source_sharing)
     VALUES ($1, $2, $3, 'OTHER', 'CURRENT', $4, $4, 'UNKNOWN') RETURNING id`,
    [space, folder, title, ids[owner]],
  );
  await query(
    `INSERT INTO library_versions (item_id, version_no, label, url, link_type, match_key, added_by) VALUES ($1, 1, 'v1', $2, 'GOOGLE_DOC', $3, $4)`,
    [item.id, address, matchKey(address), ids[owner]],
  );
  return item.id;
}

let refN = 0;
async function mkTask(title, dept, owner) {
  refN += 1;
  const { rows: [t] } = await query(
    `INSERT INTO tasks (ref, title, department_id, status_id, assignee_id, created_by, reporter_id) VALUES ($1, $2, $3, $4, $5, $5, $5) RETURNING id`,
    [`LB-${refN}`, title, ids[dept], ids.todo, ids[owner]],
  );
  return t.id;
}
const attach = (taskId, url, who) => query(`INSERT INTO task_attachments (task_id, kind, title, url, uploaded_by) VALUES ($1, 'link', 'Sample link', $2, $3)`, [taskId, url, ids[who]]);

before(async () => {
  assert.match(config.db.schema, /^taskflow_test/);
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('OPS', 'Sample Operations', '#0a7', 1), ('SAL', 'Sample Sales', '#a50', 2)`);
  for (const r of (await query('SELECT id, key FROM departments')).rows) ids[r.key] = r.id;
  await query(`INSERT INTO workflow_statuses (name, slug, stage, color, position, is_default) VALUES ('To Do', 'to-do', 'todo', '#3b82f6', 1, TRUE), ('Done', 'done', 'done', '#22c55e', 2, FALSE)`);
  ids.todo = (await query(`SELECT id FROM workflow_statuses WHERE slug = 'to-do'`)).rows[0].id;
  const password = await hashPassword('Password123!');
  let phone = 9800000601;
  for (const [key, full, role, dept] of PEOPLE) {
    const email = `${key.toLowerCase()}.lib4@example.com`;
    const { rows: [u] } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password, phone)
       VALUES ($1, $2, $3, $4, $5, FALSE, $6) RETURNING *`,
      [full, email, password, role, ids[dept], String(phone)],
    );
    phone += 1;
    ids[key] = u.id;
    await query('INSERT INTO employee_work_profiles (user_id, attendance_required) VALUES ($1, FALSE)', [u.id]);
    tokens[key] = signToken(u);
  }
  await updateSetting('library', { enabled: true }, ids.sup);
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });

  ids.open = (await send('sup', 'POST', '/library/spaces', {
    name: 'Sample Brand kit', audience: 'EVERYONE', expected_sharing: 'ANYONE_WITH_LINK', people: [{ user_id: ids.mgr, role: 'MANAGE' }],
  }, 201)).space.id;
  ids.res = (await send('sup', 'POST', '/library/spaces', {
    name: 'Example Capital papers', audience: 'LIMITED', expected_sharing: 'RESTRICTED',
    people: [
      { user_id: ids.mgr, role: 'MANAGE' }, { user_id: ids.adder, role: 'ADD' }, { user_id: ids.adder2, role: 'ADD' },
      { user_id: ids.viewA, role: 'VIEW' }, { user_id: ids.viewB, role: 'VIEW' },
    ],
  }, 201)).space.id;
  ids.fIp = (await send('mgr', 'POST', '/library/folders', { space_id: ids.res, name: 'Sample Orchid filings' }, 201)).folder.id;
  await send('mgr', 'PUT', `/library/folders/${ids.fIp}/people`, { is_private: true, people: [ids.adder, ids.viewA] });

  ids.dDeck = await addItem({ space: ids.res, title: 'Sample Example investor deck', fileId: '1InvDeckAbCdEfGh' });
  ids.dPlan = await addItem({ space: ids.res, title: 'Sample Example business plan', fileId: '1BizPlanAbCdEfGh' });
  ids.dPatent = await addItem({ space: ids.res, folder: ids.fIp, title: 'Sample Orchid patent filing', owner: 'adder', fileId: '1OrchidPatAbCdEf' });
  ids.dTerms = await addItem({ space: ids.res, title: 'Sample Example term sheet', fileId: '1TermShtAbCdEfGh' });
  ids.dBrand = await addItem({ space: ids.open, title: 'Sample Example brand guide', fileId: '1BrandGdAbCdEfGh' });
});

after(async () => {
  if (EXAMPLE_FILE && Object.keys(examples).length) await fs.writeFile(EXAMPLE_FILE, JSON.stringify(examples, null, 2));
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

// ---------------------------------------------------------------- the migration

test('migration: two new tables, ended and archived columns, nothing cascades', async (t) => {
  if (skip(t)) return;
  for (const table of ['library_collections', 'library_collection_items']) {
    assert.equal((await query('SELECT to_regclass($1) AS t', [table])).rows[0].t, table);
  }
  const { rows: cols } = await query(
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name IN ('library_collections', 'library_collection_items')`,
    [config.db.schema],
  );
  const has = (table, col) => cols.some((c) => c.table_name === table && c.column_name === col);
  assert.ok(has('library_collections', 'archived_at'));
  assert.ok(has('library_collection_items', 'ended_at'));
  const { rows: fks } = await query(
    `SELECT c.conname, c.confdeltype FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
      WHERE n.nspname = $1 AND c.contype = 'f' AND c.conrelid::regclass::text IN ('library_collections', 'library_collection_items')`,
    [config.db.schema],
  );
  assert.ok(fks.length >= 4);
  assert.ok(fks.every((f) => f.confdeltype !== 'c'), 'no foreign key cascades');
});

// ---------------------------------------------------------------- collections: who sees what

test('collections: a member who cannot see a private-folder document never sees it or its count', async (t) => {
  if (skip(t)) return;
  const made = keep('POST /collections', await send('mgr', 'POST', '/library/collections', {
    space_id: ids.res, name: 'Sample Investor pack', description: 'For Example Capital', item_ids: [ids.dDeck, ids.dPatent, ids.dPlan],
  }, 201));
  ids.cPack = made.collection.id;
  assert.equal(made.collection.count, 3);
  assert.deepEqual(itemIdsOf(made), [ids.dDeck, ids.dPatent, ids.dPlan]);
  assert.equal(made.can.edit, true);

  // on the folder's list: all three
  const a = keep('GET /collections/:id', await get('viewA', `/library/collections/${ids.cPack}`));
  assert.deepEqual(itemIdsOf(a), [ids.dDeck, ids.dPatent, ids.dPlan]);
  assert.equal(a.collection.count, 3);
  assert.equal(a.can.edit, false);
  // not on it: two, counted as two, and nothing about the third anywhere
  const b = await get('viewB', `/library/collections/${ids.cPack}`);
  assert.deepEqual(itemIdsOf(b), [ids.dDeck, ids.dPlan]);
  assert.equal(b.collection.count, 2);
  assert.equal(b.archived_hidden, 0);
  assert.ok(!JSON.stringify(b).includes('Orchid'));
  const listB = keep('GET /spaces/:id/collections', await get('viewB', `/library/spaces/${ids.res}/collections`));
  assert.deepEqual(listB.collections.map((c) => [c.id, c.count]), [[ids.cPack, 2]]);
  assert.equal(listB.can.make, false);
  assert.equal((await get('viewA', `/library/spaces/${ids.res}/collections`)).collections[0].count, 3);
  // search: by name, among spaces the reader can see, with the reader's own count
  const found = await get('viewB', '/library/search?q=investor%20pack');
  assert.deepEqual(found.collections.map((c) => [c.id, c.count]), [[ids.cPack, 2]]);
  assert.ok(!JSON.stringify(found).includes('Orchid'));
  assert.deepEqual((await get('sales', '/library/search?q=investor%20pack')).collections, []);

  // someone who cannot see the space: the same 404 as an id never used, everywhere
  for (const who of ['sales']) {
    await notFound(who, 'GET', `/library/collections/${ids.cPack}`);
    await notFound(who, 'GET', `/library/spaces/${ids.res}/collections`);
    await notFound(who, 'PATCH', `/library/collections/${ids.cPack}`, { name: 'Sample' });
    await notFound(who, 'POST', `/library/collections/${ids.cPack}/items`, { item_ids: [ids.dDeck] });
    await notFound(who, 'POST', `/library/collections/${ids.cPack}/items/${ids.dDeck}/end`);
    await notFound(who, 'PUT', `/library/collections/${ids.cPack}/order`, { item_ids: [] });
    await notFound(who, 'POST', `/library/collections/${ids.cPack}/archive`);
    await notFound(who, 'POST', '/library/collections', { space_id: ids.res, name: 'Sample' });
  }
  await notFound('viewA', 'GET', `/library/collections/${NEVER}`);
  await notFound('viewA', 'GET', '/library/collections/12abc');
});

test('collections: who may make and change one; only visible documents of its own space go in', async (t) => {
  if (skip(t)) return;
  // a viewer cannot make or change one
  assert.equal(codeOf(await send('viewA', 'POST', '/library/collections', { space_id: ids.res, name: 'Sample pack' }, 403)), 'CANNOT_ADD');
  assert.equal(codeOf(await send('viewA', 'PATCH', `/library/collections/${ids.cPack}`, { name: 'Sample renamed' }, 403)), 'NOT_EDITOR');
  assert.equal(codeOf(await send('viewA', 'POST', `/library/collections/${ids.cPack}/items`, { item_ids: [ids.dTerms] }, 403)), 'NOT_EDITOR');
  // Can add makes one, and may change their own, not the manager's
  const own = await send('adder2', 'POST', '/library/collections', { space_id: ids.res, name: 'Sample Diligence Example' }, 201);
  ids.cOwn = own.collection.id;
  assert.equal(codeOf(await send('adder2', 'PATCH', `/library/collections/${ids.cPack}`, { name: 'Sample renamed' }, 403)), 'NOT_EDITOR');
  const renamed = keep('PATCH /collections/:id', await send('adder2', 'PATCH', `/library/collections/${ids.cOwn}`, { name: 'Sample Diligence pack', description: 'Sample notes' }));
  assert.equal(renamed.collection.name, 'Sample Diligence pack');
  // never a web address in the name or description
  assert.equal(codeOf(await send('adder2', 'PATCH', `/library/collections/${ids.cOwn}`, { name: 'See https://example.com' }, 400)), 'HOLDS_ADDRESS');
  assert.equal(codeOf(await send('mgr', 'POST', '/library/collections', { space_id: ids.res, name: 'Sample', description: 'at http://example.com' }, 400)), 'HOLDS_ADDRESS');
  assert.equal((await send('mgr', 'POST', '/library/collections', { space_id: ids.res, name: '  ' }, 400)).error, 'Validation failed');

  // a document the maker cannot see answers like one never used; another space's is refused
  await notFound('adder2', 'POST', `/library/collections/${ids.cOwn}/items`, { item_ids: [ids.dPatent] });
  await notFound('adder2', 'POST', `/library/collections/${ids.cOwn}/items`, { item_ids: [NEVER] });
  assert.equal(codeOf(await send('adder2', 'POST', `/library/collections/${ids.cOwn}/items`, { item_ids: [ids.dBrand] }, 400)), 'OTHER_SPACE');
  const added = keep('POST /collections/:id/items', await send('adder2', 'POST', `/library/collections/${ids.cOwn}/items`, { item_ids: [ids.dDeck, ids.dPlan] }, 201));
  assert.equal(added.added, 2);
  // the same again changes nothing
  assert.equal((await send('adder2', 'POST', `/library/collections/${ids.cOwn}/items`, { item_ids: [ids.dDeck] }, 200)).added, 0);
  // the space's manager adds the private-folder document to the maker's collection
  await send('mgr', 'POST', `/library/collections/${ids.cOwn}/items`, { item_ids: [ids.dPatent, ids.dTerms] }, 201);
  assert.deepEqual(itemIdsOf(await get('mgr', `/library/collections/${ids.cOwn}`)), [ids.dDeck, ids.dPlan, ids.dPatent, ids.dTerms]);
  // the maker still sees three, and cannot take out the one they cannot see
  assert.deepEqual(itemIdsOf(await get('adder2', `/library/collections/${ids.cOwn}`)), [ids.dDeck, ids.dPlan, ids.dTerms]);
  await notFound('adder2', 'POST', `/library/collections/${ids.cOwn}/items/${ids.dPatent}/end`);
  await notFound('adder2', 'POST', `/library/collections/${ids.cOwn}/items/${NEVER}/end`);
  // nor give an order naming it, or leaving one out: the same answer as a stale list
  assert.equal(codeOf(await send('adder2', 'PUT', `/library/collections/${ids.cOwn}/order`, { item_ids: [ids.dTerms, ids.dPatent, ids.dDeck, ids.dPlan] }, 400)), 'ORDER_CHANGED');
  assert.equal(codeOf(await send('adder2', 'PUT', `/library/collections/${ids.cOwn}/order`, { item_ids: [ids.dTerms, ids.dDeck] }, 400)), 'ORDER_CHANGED');
  // a reorder of what they see keeps the hidden one where it was
  const ordered = keep('PUT /collections/:id/order', await send('adder2', 'PUT', `/library/collections/${ids.cOwn}/order`, { item_ids: [ids.dTerms, ids.dDeck, ids.dPlan] }));
  assert.deepEqual(itemIdsOf(ordered), [ids.dTerms, ids.dDeck, ids.dPlan]);
  assert.deepEqual(itemIdsOf(await get('mgr', `/library/collections/${ids.cOwn}`)), [ids.dTerms, ids.dDeck, ids.dPatent, ids.dPlan]);
  assert.equal(codeOf(await send('viewA', 'PUT', `/library/collections/${ids.cOwn}/order`, { item_ids: [ids.dDeck] }, 403)), 'NOT_EDITOR');

  // taking one out ends the row, never removes it
  const out = keep('POST /collections/:id/items/:itemId/end', await send('mgr', 'POST', `/library/collections/${ids.cOwn}/items/${ids.dPlan}/end`));
  assert.ok(!itemIdsOf(out).includes(ids.dPlan));
  assert.equal((await query('SELECT count(*)::int AS n FROM library_collection_items WHERE collection_id = $1 AND item_id = $2 AND ended_at IS NOT NULL', [ids.cOwn, ids.dPlan])).rows[0].n, 1);
  await notFound('mgr', 'POST', `/library/collections/${ids.cOwn}/items/${ids.dPlan}/end`);
});

test('collections: archived documents and documents moved away are left out and never counted for others', async (t) => {
  if (skip(t)) return;
  await send('mgr', 'POST', '/library/items/archive', { item_ids: [ids.dPlan] });
  const a = await get('viewA', `/library/collections/${ids.cPack}`);
  assert.deepEqual(itemIdsOf(a), [ids.dDeck, ids.dPatent]);
  assert.equal(a.archived_hidden, 1);
  assert.equal((await get('viewA', `/library/spaces/${ids.res}/collections`)).collections.find((c) => c.id === ids.cPack).count, 2);
  // an archived document cannot be added
  assert.equal(codeOf(await send('mgr', 'POST', `/library/collections/${ids.cOwn}/items`, { item_ids: [ids.dPlan] }, 400)), 'ITEM_ARCHIVED');
  await send('mgr', 'POST', `/library/items/${ids.dPlan}/restore`);
  // the patent archived: viewB, who cannot see it, is told of no archived document either
  await send('mgr', 'POST', '/library/items/archive', { item_ids: [ids.dPatent] });
  assert.equal((await get('viewB', `/library/collections/${ids.cPack}`)).archived_hidden, 0);
  assert.equal((await get('viewA', `/library/collections/${ids.cPack}`)).archived_hidden, 1);
  await send('mgr', 'POST', `/library/items/${ids.dPatent}/restore`);
  // a document moved to another space drops out for everyone
  await query('UPDATE library_items SET space_id = $2 WHERE id = $1', [ids.dPlan, ids.open]);
  assert.deepEqual(itemIdsOf(await get('mgr', `/library/collections/${ids.cPack}`)), [ids.dDeck, ids.dPatent]);
  await query('UPDATE library_items SET space_id = $2 WHERE id = $1', [ids.dPlan, ids.res]);
  assert.deepEqual(itemIdsOf(await get('mgr', `/library/collections/${ids.cPack}`)), [ids.dDeck, ids.dPatent, ids.dPlan]);
});

test('collections: archived shows to the space\'s managers only; restored, it is back for everyone', async (t) => {
  if (skip(t)) return;
  const archived = keep('POST /collections/:id/archive', await send('mgr', 'POST', `/library/collections/${ids.cPack}/archive`));
  assert.equal(archived.collection.archived, true);
  await notFound('viewA', 'GET', `/library/collections/${ids.cPack}`);
  await notFound('adder', 'POST', `/library/collections/${ids.cPack}/restore`);
  assert.deepEqual((await get('viewA', `/library/spaces/${ids.res}/collections`)).collections.map((c) => c.id), [ids.cOwn]);
  assert.deepEqual((await get('viewA', `/library/spaces/${ids.res}/collections?archived=1`)).collections.map((c) => c.id), [ids.cOwn]);
  assert.deepEqual((await get('mgr', `/library/spaces/${ids.res}/collections?archived=1`)).collections.map((c) => c.id), [ids.cOwn, ids.cPack]);
  assert.deepEqual((await get('viewA', '/library/search?q=investor%20pack')).collections, []);
  assert.equal(codeOf(await send('mgr', 'POST', `/library/collections/${ids.cPack}/items`, { item_ids: [ids.dTerms] }, 400)), 'ARCHIVED');
  // the maker, who is not a manager, archives their own and no longer sees it
  const gone = await send('adder2', 'POST', `/library/collections/${ids.cOwn}/archive`);
  assert.deepEqual(gone, { archived: true, collection: { id: ids.cOwn, archived: true } });
  await notFound('adder2', 'GET', `/library/collections/${ids.cOwn}`);
  await send('mgr', 'POST', `/library/collections/${ids.cOwn}/restore`);
  const back = keep('POST /collections/:id/restore', await send('mgr', 'POST', `/library/collections/${ids.cPack}/restore`));
  assert.equal(back.collection.archived, false);
  assert.equal((await get('viewA', `/library/collections/${ids.cPack}`)).collection.archived, false);
});

test('collections: the history holds ids only, never a name, a description, a place or an address', async (t) => {
  if (skip(t)) return;
  const { rows } = await query(`SELECT action, item_id, detail::text AS detail FROM library_activity WHERE action LIKE 'COLLECTION_%' ORDER BY id`);
  const actions = new Set(rows.map((r) => r.action));
  for (const a of ['COLLECTION_MADE', 'COLLECTION_CHANGED', 'COLLECTION_ITEM_ADDED', 'COLLECTION_ITEM_REMOVED', 'COLLECTION_REORDERED', 'COLLECTION_ARCHIVED', 'COLLECTION_RESTORED']) {
    assert.ok(actions.has(a), a);
  }
  for (const r of rows) {
    assert.ok(!r.detail.includes('://'));
    assert.ok(!/Sample|Example|Investor|Diligence|Capital|Orchid/.test(r.detail), r.detail);
  }
  assert.ok(rows.filter((r) => r.action === 'COLLECTION_ITEM_ADDED').every((r) => r.item_id));
  assert.equal(entryText({ action: 'COLLECTION_ITEM_ADDED', detail: {} }), 'Added to a collection');
  // a document's history says it, to those who may read it; a reader who cannot see the document gets 404
  const hist = await get('mgr', `/library/items/${ids.dPatent}/activity`);
  assert.ok(hist.entries.some((e) => e.text === 'Added to a collection'));
  await notFound('viewB', 'GET', `/library/items/${ids.dPatent}/activity`);
  // the order helper keeps hidden rows where they were
  const slots = reorderSlots([{ item_id: 1, position: 0 }, { item_id: 9, position: 1 }, { item_id: 2, position: 2 }], new Set([1, 2]), [2, 1]);
  assert.deepEqual([...slots.entries()], [[2, 0], [9, 1], [1, 2]]);
});

// ---------------------------------------------------------------- Also linked from

test('also linked from: found by the match key, shown only to people who can see each record', async (t) => {
  if (skip(t)) return;
  assert.equal(matchNeedle('google:1InvDeckAbCdEfGh'), '1invdeckabcdefgh');
  ids.tOps = await mkTask('Sample investor follow-up', 'OPS', 'adder');
  ids.tSal = await mkTask('Sample sales pack', 'SAL', 'sales');
  ids.tNear = await mkTask('Sample near miss', 'OPS', 'adder');
  // the same file, spelled differently: a /u/1/ view link, and Drive's open?id= link
  await attach(ids.tOps, 'https://docs.google.com/document/u/1/d/1InvDeckAbCdEfGh/view?usp=sharing', 'adder');
  await attach(ids.tSal, 'https://drive.google.com/open?id=1InvDeckAbCdEfGh', 'sales');
  // holds the id as text, but is another file
  await attach(ids.tNear, 'https://docs.google.com/document/d/1InvDeckAbCdEfGhXYZ/edit', 'adder');
  // an organization's link, and another's restricted one (the links library shows it only to crm.manage.any)
  ids.accOpen = (await query(`INSERT INTO accounts (name, owner_user_id) VALUES ('Sample Agro Example', $1) RETURNING id`, [ids.mgr])).rows[0].id;
  ids.accShut = (await query(`INSERT INTO accounts (name, owner_user_id) VALUES ('Sample Orchid Example', $1) RETURNING id`, [ids.mgr])).rows[0].id;
  await query(`INSERT INTO crm_resources (account_id, title, url, created_by) VALUES ($1, 'Sample deck', $2, $3)`, [ids.accOpen, gdoc('1InvDeckAbCdEfGh'), ids.mgr]);
  await query(`INSERT INTO crm_resources (account_id, title, url, is_restricted, created_by) VALUES ($1, 'Sample deck', $2, TRUE, $3)`, [ids.accShut, gdoc('1InvDeckAbCdEfGh'), ids.mgr]);
  const before = (await query('SELECT count(*)::int AS n FROM library_activity')).rows[0].n;

  // a member in Operations: their department's task and the open link, nothing else
  const a = keep('GET /items/:id/also-linked', await get('viewA', `/library/items/${ids.dDeck}/also-linked`));
  assert.deepEqual(a.hits.map((h) => `${h.type}:${h.id}`).sort(), [`ACCOUNT:${ids.accOpen}`, `TASK:${ids.tOps}`].sort());
  const task = a.hits.find((h) => h.type === 'TASK');
  assert.equal(task.label, 'Task LB-1 Sample investor follow-up');
  assert.equal(task.url, `/?task=${ids.tOps}`);
  assert.deepEqual(task.where_words, ['Attached link']);
  assert.equal(task.current, true);
  assert.equal(a.hits.find((h) => h.type === 'ACCOUNT').label, 'Organization Sample Agro Example');
  assert.ok(!JSON.stringify(a).includes('Orchid Example'));
  assert.ok(!JSON.stringify(a).includes('Sample sales pack'));
  // the manager sees every task and restricted links
  const m = await get('mgr', `/library/items/${ids.dDeck}/also-linked`);
  assert.deepEqual(m.hits.map((h) => `${h.type}:${h.id}`).sort(), [`ACCOUNT:${ids.accOpen}`, `ACCOUNT:${ids.accShut}`, `TASK:${ids.tOps}`, `TASK:${ids.tSal}`].sort());
  assert.ok(!m.hits.some((h) => h.id === ids.tNear && h.type === 'TASK'), 'another file is never a match');
  // someone who cannot see the document: 404, the same as an id never used
  await notFound('sales', 'GET', `/library/items/${ids.dDeck}/also-linked`);
  await notFound('viewA', 'GET', `/library/items/${NEVER}/also-linked`);
  await notFound('viewB', 'GET', `/library/items/${ids.dPatent}/also-linked`);
  // a document nobody else links: nothing
  assert.deepEqual(await get('viewA', `/library/items/${ids.dTerms}/also-linked`), { hits: [] });
  // nothing is stored
  assert.equal((await query('SELECT count(*)::int AS n FROM library_activity')).rows[0].n, before);
});
