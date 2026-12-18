/**
 * The company library, phase 3: the library where the work is
 * (docs/LIBRARY_LATER.md "Phase 3", docs/LIBRARY.md). Access on every new
 * surface, and the date reminders:
 *
 *   - key dates (patents and trademarks): the document's editors add them; a
 *     viewer cannot; someone who cannot see the document gets 404, the same
 *     as a key date that never existed;
 *   - the Dates view lists only documents the reader can see, with a general
 *     "Make a task" title for limited places;
 *   - links to records show only to people who can see both, from either side;
 *   - Send to a colleague offers and accepts only people who can see the
 *     document, stays in the bell and is never relayed to Chat;
 *   - Check-ups cover the spaces the reader manages, nothing else;
 *   - reminders start in TEST and send nothing; LIVE sends to the bell with
 *     the title, and to Chat and email without it for limited places; access
 *     is checked again before every send.
 *
 * The access matrix:
 *   sup      a super admin
 *   admin    an admin on no list (sees the open space only; changes settings)
 *   mgr      Manages the Restricted space
 *   adder    Can add in the Restricted space; on the more private folder's list; owns the patent
 *   viewA    Can view the Restricted space; on the more private folder's list
 *   viewB    Can view the Restricted space; not on the folder's list
 *   sales    a member in Sales (the open space only)
 *   mktmgr   Manages the open space by name
 *   noview   a member with library.view taken away
 *
 * Made-up people and organisations only; Google Chat and email are the
 * stand-ins that record what they were given. Nothing is sent anywhere.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, closePool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { setChatConfig, setChatTransport } from '../src/lib/googleChat.js';
import { signToken } from '../src/middleware/auth.js';
import { getSettings, updateSetting } from '../src/services/settings.js';
import { deliverOutbox, dispatchNotifications, neverRelayed } from '../src/services/googleChat.js';
import { planSweep, replanRecord, sendDueOccurrences, RULES } from '../src/services/workspace/reminders.js';
import '../src/services/workspace/personal.js';
import '../src/services/library/reminders.js';
import { canSeeRecord } from '../src/services/workspace/access.js';
import { entryText } from '../src/services/library/items.js';
import { dateIn } from '../src/services/availability.js';
import { addDaysTo } from '../../shared/libraryWork.js';

let server;
let baseUrl;
let available = true;
const ids = {};
const tokens = {};
const examples = {};
const chatSent = [];
const EXAMPLE_FILE = process.env.LIBRARY_EXAMPLES || null;
const NOT_FOUND = { error: 'Not found' };
const NEVER = 2000000000;
const TODAY = dateIn('Asia/Kolkata', new Date());
const IST = (date, hm) => new Date(`${date}T${hm}:00+05:30`);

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
const occ = async (where = 'TRUE', params = []) => (await query(`SELECT * FROM reminder_occurrences WHERE ${where} ORDER BY id`, params)).rows;
const bells = async (key) => (await query(`SELECT * FROM notifications WHERE user_id = $1 AND type = 'workspace_reminder' ORDER BY id`, [ids[key]])).rows;
const outboxRows = async (key) => (await query(`SELECT * FROM chat_outbox WHERE user_id = $1 AND kind = 'WORKSPACE_REMINDER' ORDER BY id`, [ids[key]])).rows;
const LIBRARY_RULE_KEYS = Object.keys(RULES).filter((k) => RULES[k].library);

const PEOPLE = [
  // key, name, role, department, revoked
  ['sup', 'Ana Sample', 'super_admin', 'OPS'],
  ['admin', 'Sam Example', 'admin', 'OPS'],
  ['mgr', 'Priya Sample', 'manager', 'OPS'],
  ['adder', 'Ravi Example', 'member', 'OPS'],
  ['viewA', 'Ana Example', 'member', 'OPS'],
  ['viewB', 'Meera Sample', 'member', 'OPS'],
  ['sales', 'Ravi Sample', 'member', 'SAL'],
  ['mktmgr', 'Sam Demo Example', 'member', 'OPS'],
  ['noview', 'Ana Demo Example', 'member', 'OPS', ['library.view']],
];

/** A document and its first version, by raw SQL so its dates can be set. */
async function addItem({ space, folder = null, title, owner, creator = 'mgr', fileId, kind = 'OTHER', expires = null, details = {} }) {
  const { rows: [item] } = await query(
    `INSERT INTO library_items (space_id, folder_id, title, kind, status, owner_user_id, created_by, source_sharing, expires_on, details)
     VALUES ($1, $2, $3, $4, 'CURRENT', $5, $6, 'UNKNOWN', $7, $8) RETURNING id`,
    [space, folder, title, kind, ids[owner], ids[creator], expires, JSON.stringify(details)],
  );
  await query(
    `INSERT INTO library_versions (item_id, version_no, label, url, link_type, match_key, added_by) VALUES ($1, 1, 'v1', $2, 'GOOGLE_DOC', $3, $4)`,
    [item.id, gdoc(fileId), `google:${fileId}`, ids[creator]],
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

before(async () => {
  setChatConfig({ clientEmail: 'taskflow-chat@demo.iam.gserviceaccount.com', privateKey: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }), projectId: 'demo', projectNumber: '1', audience: 'https://x.test/e' });
  setChatTransport(async (space, message) => { chatSent.push({ space, message }); return { name: `${space}/messages/${chatSent.length}` }; });
  assert.match(config.db.schema, /^taskflow_test/);
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('OPS', 'Sample Operations', '#0a7', 1), ('SAL', 'Sample Sales', '#a50', 2)`);
  for (const r of (await query('SELECT id, key FROM departments')).rows) ids[r.key] = r.id;
  await query(`INSERT INTO workflow_statuses (name, slug, stage, color, position, is_default) VALUES ('To Do', 'to-do', 'todo', '#3b82f6', 1, TRUE), ('Done', 'done', 'done', '#22c55e', 2, FALSE)`);
  ids.todo = (await query(`SELECT id FROM workflow_statuses WHERE slug = 'to-do'`)).rows[0].id;
  const password = await hashPassword('Password123!');
  let phone = 9800000501;
  for (const [key, full, role, dept, revoked = []] of PEOPLE) {
    const email = `${key.toLowerCase()}.lib3@example.com`;
    const { rows: [u] } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password, revoked_permissions, phone)
       VALUES ($1, $2, $3, $4, $5, FALSE, $6, $7) RETURNING *`,
      [full, email, password, role, ids[dept], revoked, String(phone)],
    );
    phone += 1;
    ids[key] = u.id;
    ids[`${key}_email`] = email;
    await query('INSERT INTO employee_work_profiles (user_id, attendance_required) VALUES ($1, FALSE)', [u.id]);
    // everyone has a Google Chat DM (the stand-in)
    await query(`INSERT INTO chat_spaces (space_name, kind, user_id, added_by_email, active) VALUES ($1, 'DM', $2, $3, TRUE)`, [`spaces/dm-${key}`, u.id, email]);
    tokens[key] = signToken(u);
  }
  await updateSetting('library', { enabled: true }, ids.sup);
  await updateSetting('googleChat', { ...(await getSettings()).googleChat, enabled: true }, ids.sup);
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });

  ids.open = (await send('sup', 'POST', '/library/spaces', {
    name: 'Sample Brand kit', audience: 'EVERYONE', expected_sharing: 'ANYONE_WITH_LINK', people: [{ user_id: ids.mktmgr, role: 'MANAGE' }],
  }, 201)).space.id;
  ids.res = (await send('sup', 'POST', '/library/spaces', {
    name: 'Example Capital papers', audience: 'LIMITED', expected_sharing: 'RESTRICTED',
    people: [{ user_id: ids.mgr, role: 'MANAGE' }, { user_id: ids.adder, role: 'ADD' }, { user_id: ids.viewA, role: 'VIEW' }, { user_id: ids.viewB, role: 'VIEW' }],
  }, 201)).space.id;
  ids.fIp = (await send('mgr', 'POST', '/library/folders', { space_id: ids.res, name: 'Sample Orchid filings' }, 201)).folder.id;
  await send('mgr', 'PUT', `/library/folders/${ids.fIp}/people`, { is_private: true, people: [ids.adder, ids.viewA] });

  // ends in 40 days: the 30-day reminder in 10 days, the 7-day one in 33
  ids.dMou = await addItem({ space: ids.open, title: 'Sample Example brand MOU', owner: 'mktmgr', creator: 'mktmgr', fileId: '1BrandMouAbCdEfG', kind: 'MOU', expires: addDaysTo(TODAY, 40) });
  ids.dContract = await addItem({ space: ids.res, title: 'Sample Example supply contract', owner: 'viewB', fileId: '1SupplyAbCdEfGhI', kind: 'CONTRACT', expires: addDaysTo(TODAY, 40) });
  ids.dPatent = await addItem({ space: ids.res, folder: ids.fIp, title: 'Sample Orchid patent filing', owner: 'adder', creator: 'adder', fileId: '1OrchidPatAbCdEf', kind: 'PATENT' });
  ids.dDeck = await addItem({ space: ids.open, title: 'Sample Example pitch deck', owner: 'mktmgr', creator: 'mktmgr', fileId: '1PitchDeckAbCdEf', kind: 'PITCH_DECK' });

  ids.tOps = await mkTask('Sample filing follow-up', 'OPS', 'adder');
  ids.tSal = await mkTask('Sample sales pack', 'SAL', 'sales');
  // the engine's first run: nothing is due yet, so nothing is skipped
  await planSweep();
});

after(async () => {
  if (EXAMPLE_FILE && Object.keys(examples).length) await fs.writeFile(EXAMPLE_FILE, JSON.stringify(examples, null, 2));
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

// ---------------------------------------------------------------- the migration

test('migration: the new tables, and Remind me on a document allowed beside every older record type', async (t) => {
  if (skip(t)) return;
  for (const table of ['library_item_dates', 'library_item_watchers', 'library_item_links']) {
    assert.equal((await query('SELECT to_regclass($1) AS t', [table])).rows[0].t, table);
  }
  const { rows: [c] } = await query(`SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
      WHERE c.conname = 'personal_reminders_entity_type_check' AND n.nspname = $1`, [config.db.schema]);
  for (const v of ['TASK', 'LEAD', 'DEAL', 'APPLICATION', 'MEETING', 'ACCOUNT', 'KEY_RESULT', 'OBJECTIVE', 'PROJECT', 'TODO', 'LIBRARY_ITEM']) {
    assert.ok(c.def.includes(`'${v}'`), v);
  }
  const { rows: cols } = await query(`SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'library_spaces'`, [config.db.schema]);
  assert.ok(!cols.some((r) => r.column_name === 'who_opened_since'), '"Who opened it" is not built');
  assert.equal(await canSeeRecord({ id: ids.viewB, role: 'member', department_id: ids.OPS, is_active: true }, 'LIBRARY_ITEM', ids.dPatent), false);
  assert.equal(await canSeeRecord({ id: ids.viewA, role: 'member', department_id: ids.OPS, is_active: true }, 'LIBRARY_ITEM', ids.dPatent), true);
});

// ---------------------------------------------------------------- key dates

test('key dates: the document\'s editors add them to patents and trademarks; others get 403 or the 404 a missing id gets', async (t) => {
  if (skip(t)) return;
  const body = { kind: 'REPLY_DUE', due_on: addDaysTo(TODAY, 40), remind_days: 7, note: 'Sample examiner reply' };
  const made = keep('POST /items/:id/dates', await send('adder', 'POST', `/library/items/${ids.dPatent}/dates`, body, 201));
  ids.kReply = made.key_date.id;
  assert.equal(made.key_date.label, 'Reply due');
  assert.equal(made.key_date.in_days, 40);
  assert.equal(made.key_date.remind_days, 7);
  assert.equal(made.key_dates.length, 1);
  // a viewer sees it, cannot change it
  assert.equal(codeOf(await send('viewA', 'POST', `/library/items/${ids.dPatent}/dates`, body, 403)), 'NOT_EDITOR');
  assert.equal(codeOf(await send('viewA', 'PATCH', `/library/items/${ids.dPatent}/dates/${ids.kReply}`, { done: true }, 403)), 'NOT_EDITOR');
  // someone in the space but not on the folder's list, someone outside it, and an id never used: one answer
  for (const who of ['viewB', 'sales', 'admin']) {
    await notFound(who, 'POST', `/library/items/${ids.dPatent}/dates`, body);
    await notFound(who, 'GET', `/library/items/${ids.dPatent}/work`);
    await notFound(who, 'PATCH', `/library/items/${ids.dPatent}/dates/${ids.kReply}`, { done: true });
    await notFound(who, 'POST', `/library/items/${ids.dPatent}/dates/${ids.kReply}/end`);
  }
  await notFound('adder', 'POST', `/library/items/${NEVER}/dates`, body);
  await notFound('adder', 'PATCH', `/library/items/${ids.dPatent}/dates/${NEVER}`, { done: true });
  // a key date of another document answers like one never used
  await notFound('mktmgr', 'PATCH', `/library/items/${ids.dMou}/dates/${ids.kReply}`, { done: true });
  // only patents and trademarks; never a web address in the note
  assert.equal(codeOf(await send('mktmgr', 'POST', `/library/items/${ids.dDeck}/dates`, body, 400)), 'KEY_DATES_KIND');
  assert.equal(codeOf(await send('adder', 'POST', `/library/items/${ids.dPatent}/dates`, { ...body, note: 'see https://example.com/x' }, 400)), 'HOLDS_ADDRESS');
  assert.equal((await send('adder', 'POST', `/library/items/${ids.dPatent}/dates`, { ...body, due_on: '2027-02-30' }, 400)).error, 'Validation failed');

  // the manager adds a renewal, marks it done and opens it again, then removes it
  const renewal = await send('mgr', 'POST', `/library/items/${ids.dPatent}/dates`, { kind: 'RENEWAL', due_on: addDaysTo(TODAY, 200) }, 201);
  assert.equal(renewal.key_date.remind_days, 14, '14 days before unless chosen');
  const done = keep('PATCH /items/:id/dates/:dateId', await send('mgr', 'PATCH', `/library/items/${ids.dPatent}/dates/${renewal.key_date.id}`, { done: true }));
  assert.equal(done.key_date.done, true);
  assert.equal(done.key_date.done_by.full_name, 'Priya Sample');
  assert.equal(done.key_dates.at(-1).id, renewal.key_date.id, 'done ones last');
  await send('mgr', 'PATCH', `/library/items/${ids.dPatent}/dates/${renewal.key_date.id}`, { done: false });
  const ended = keep('POST /items/:id/dates/:dateId/end', await send('mgr', 'POST', `/library/items/${ids.dPatent}/dates/${renewal.key_date.id}/end`));
  assert.deepEqual(ended.key_dates.map((k) => k.id), [ids.kReply]);
  await notFound('mgr', 'PATCH', `/library/items/${ids.dPatent}/dates/${renewal.key_date.id}`, { done: true });
  assert.equal((await query('SELECT count(*)::int AS n FROM library_item_dates WHERE id = $1', [renewal.key_date.id])).rows[0].n, 1, 'ended, never removed');

  // the history: kinds and dates, never the note
  const { rows: history } = await query(`SELECT action, detail FROM library_activity WHERE item_id = $1 AND action LIKE 'KEY_DATE_%' ORDER BY id`, [ids.dPatent]);
  assert.deepEqual(history.map((h) => h.action), ['KEY_DATE_ADDED', 'KEY_DATE_ADDED', 'KEY_DATE_DONE', 'KEY_DATE_REOPENED', 'KEY_DATE_ENDED']);
  assert.ok(!JSON.stringify(history).includes('examiner'), 'no note in the history');
  assert.equal(entryText(history[0]), `Added a key date: Reply due on ${new Date(`${body.due_on}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}`);
  assert.equal(entryText(history[2]), 'Marked a key date done: Renewal');
});

test('work: a document\'s key dates, follow and links, for anyone who can see it', async (t) => {
  if (skip(t)) return;
  const work = keep('GET /items/:id/work', await get('viewA', `/library/items/${ids.dPatent}/work`));
  assert.deepEqual(work.key_dates.map((k) => k.kind), ['REPLY_DUE']);
  assert.equal(work.key_dates[0].note, 'Sample examiner reply', 'the note shows in TaskFlow');
  assert.equal(work.watching, false);
  assert.deepEqual(work.can, { add_dates: false, edit_dates: false, link: true, follow: true });
  assert.deepEqual((await get('adder', `/library/items/${ids.dPatent}/work`)).can, { add_dates: true, edit_dates: true, link: true, follow: true });
  assert.deepEqual((await get('mktmgr', `/library/items/${ids.dDeck}/work`)).key_dates, [], 'a deck has none');
});

// ---------------------------------------------------------------- following its dates

test('follow: yourself only, only a document you can see', async (t) => {
  if (skip(t)) return;
  keep('PUT /items/:id/watch', await send('viewA', 'PUT', `/library/items/${ids.dPatent}/watch`));
  assert.equal((await get('viewA', `/library/items/${ids.dPatent}/work`)).watching, true);
  await notFound('viewB', 'PUT', `/library/items/${ids.dPatent}/watch`);
  await notFound('sales', 'PUT', `/library/items/${ids.dContract}/watch`);
  await notFound('viewA', 'PUT', `/library/items/${NEVER}/watch`);
  // following twice is one row; stopping and starting again keeps one row
  await send('viewA', 'PUT', `/library/items/${ids.dPatent}/watch`);
  assert.deepEqual(await send('mktmgr', 'DELETE', `/library/items/${ids.dMou}/watch`), { watching: false });
  const { rows } = await query('SELECT user_id FROM library_item_watchers WHERE item_id = $1 AND ended_at IS NULL', [ids.dPatent]);
  assert.deepEqual(rows.map((r) => r.user_id), [ids.viewA]);
});

// ---------------------------------------------------------------- the Dates view

test('dates: only documents the reader can see; a general task title for limited places', async (t) => {
  if (skip(t)) return;
  const adder = keep('GET /dates', await get('adder', '/library/dates'));
  assert.equal(adder.today, TODAY);
  assert.equal(adder.within, 90);
  const keys = adder.dates.map((d) => `${d.item.id}:${d.source}`);
  assert.ok(keys.includes(`${ids.dPatent}:key`));
  assert.ok(keys.includes(`${ids.dContract}:expires_on`));
  assert.ok(keys.includes(`${ids.dMou}:expires_on`), 'the open space too');
  const reply = adder.dates.find((d) => d.item.id === ids.dPatent);
  assert.equal(reply.label, 'Reply due');
  assert.equal(reply.in_days, 40);
  assert.equal(reply.work_title, 'Reply due: see Library', 'a limited place: no title in a task');
  assert.equal(adder.dates.find((d) => d.item.id === ids.dMou).work_title, 'Renewal due: Sample Example brand MOU', 'an open space keeps the title');
  // viewB: the space, not the more private folder
  const viewB = await get('viewB', '/library/dates');
  assert.ok(!viewB.dates.some((d) => d.item.id === ids.dPatent));
  assert.ok(viewB.dates.some((d) => d.item.id === ids.dContract));
  // sales: the open space only
  assert.deepEqual([...new Set((await get('sales', '/library/dates')).dates.map((d) => d.item.id))], [ids.dMou]);
  // mine: what you look after or follow
  assert.deepEqual([...new Set((await get('viewA', '/library/dates?mine=1')).dates.map((d) => d.item.id))], [ids.dPatent]);
  // one space; a hidden space answers like one never used
  assert.deepEqual([...new Set((await get('adder', `/library/dates?space_id=${ids.open}`)).dates.map((d) => d.item.id))], [ids.dMou]);
  await notFound('sales', 'GET', `/library/dates?space_id=${ids.res}`);
  await notFound('sales', 'GET', `/library/dates?space_id=${NEVER}`);
  assert.equal(codeOf(await get('adder', '/library/dates?within=0', 400)), 'BAD_WITHIN');
  assert.equal(codeOf(await get('adder', '/library/dates?within=366', 400)), 'BAD_WITHIN');
  assert.equal((await get('adder', '/library/dates?within=20')).dates.length, 0, 'nothing in the next 20 days');
});

// ---------------------------------------------------------------- Where it's used

test('links: made and shown only between a document and a record the person can see both of', async (t) => {
  if (skip(t)) return;
  const made = keep('POST /items/:id/links', await send('adder', 'POST', `/library/items/${ids.dPatent}/links`, { entity_type: 'TASK', entity_id: ids.tOps }, 201));
  assert.equal(made.links.length, 1);
  assert.equal(made.links[0].label, 'LB-1 Sample filing follow-up');
  assert.equal(made.links[0].word, 'Task');
  assert.equal(made.links[0].url, `/?task=${ids.tOps}`);
  ids.link1 = made.links[0].id;
  // the same link again is the same link
  assert.equal((await send('adder', 'POST', `/library/items/${ids.dPatent}/links`, { entity_type: 'TASK', entity_id: ids.tOps })).links.length, 1);
  // a record the person cannot see answers like one that does not exist
  await notFound('adder', 'POST', `/library/items/${ids.dPatent}/links`, { entity_type: 'TASK', entity_id: ids.tSal });
  await notFound('adder', 'POST', `/library/items/${ids.dPatent}/links`, { entity_type: 'TASK', entity_id: NEVER });
  // a document they cannot see, the same
  await notFound('viewB', 'POST', `/library/items/${ids.dPatent}/links`, { entity_type: 'TASK', entity_id: ids.tOps });
  // the super admin links the Sales task too
  await send('sup', 'POST', `/library/items/${ids.dPatent}/links`, { entity_type: 'TASK', entity_id: ids.tSal }, 201);
  // each sees only the records they can see
  assert.deepEqual((await get('viewA', `/library/items/${ids.dPatent}/links`)).links.map((l) => l.entity_id), [ids.tOps]);
  assert.deepEqual((await get('sup', `/library/items/${ids.dPatent}/links`)).links.map((l) => l.entity_id).sort(), [ids.tOps, ids.tSal].sort());

  // from the record's side: the Documents card
  const card = keep('GET /records/:type/:id/documents', await get('viewA', `/library/records/TASK/${ids.tOps}/documents`));
  assert.deepEqual(card.record, { type: 'TASK', id: ids.tOps, label: 'LB-1 Sample filing follow-up' });
  assert.deepEqual(card.documents.map((d) => d.id), [ids.dPatent]);
  // viewB sees the task, not the document: an empty card, nothing counted
  assert.deepEqual(await get('viewB', `/library/records/TASK/${ids.tOps}/documents`), { record: card.record, documents: [] });
  // sales cannot see the OPS task: 404; nor a kind that cannot be linked, nor an id never used
  await notFound('sales', 'GET', `/library/records/TASK/${ids.tOps}/documents`);
  await notFound('sales', 'GET', `/library/records/TODO/1/documents`);
  await notFound('sales', 'GET', `/library/records/TASK/${NEVER}/documents`);
  // sales sees its own task, and no document linked to it that sits where they cannot see
  assert.deepEqual((await get('sales', `/library/records/TASK/${ids.tSal}/documents`)).documents, []);
  // linking from the record's side
  const fromRecord = keep('POST /records/:type/:id/documents', await send('adder', 'POST', `/library/records/TASK/${ids.tOps}/documents`, { item_id: ids.dContract }, 201));
  assert.deepEqual(fromRecord.documents.map((d) => d.id).sort(), [ids.dPatent, ids.dContract].sort());
  await notFound('sales', 'POST', `/library/records/TASK/${ids.tSal}/documents`, { item_id: ids.dContract });
  // viewB now sees the contract on the card, still not the patent
  assert.deepEqual((await get('viewB', `/library/records/TASK/${ids.tOps}/documents`)).documents.map((d) => d.id), [ids.dContract]);

  // unlinking: who linked it or the document's editors; others 403, hidden 404
  assert.equal(codeOf(await send('viewA', 'POST', `/library/items/${ids.dPatent}/links/${ids.link1}/end`, undefined, 403)), 'NOT_EDITOR');
  await notFound('viewB', 'POST', `/library/items/${ids.dPatent}/links/${ids.link1}/end`);
  const salesLink = (await get('sup', `/library/items/${ids.dPatent}/links`)).links.find((l) => l.entity_id === ids.tSal).id;
  await notFound('adder', 'POST', `/library/items/${ids.dPatent}/links/${salesLink}/end`, undefined);
  const after1 = await send('adder', 'POST', `/library/items/${ids.dPatent}/links/${ids.link1}/end`);
  assert.deepEqual(after1.links, []);
  const contractLink = fromRecord.documents.find((d) => d.id === ids.dContract).link_id;
  assert.deepEqual((await send('adder', 'POST', `/library/records/TASK/${ids.tOps}/documents/${contractLink}/end`)).documents, []);
  // the history: ids and codes only
  const { rows } = await query(`SELECT action, detail::text AS detail FROM library_activity WHERE action IN ('RECORD_LINKED', 'RECORD_UNLINKED') ORDER BY id`);
  assert.equal(rows.length, 5);
  assert.ok(rows.every((r) => !r.detail.includes('Sample') && !r.detail.includes('://')));
  assert.equal(entryText({ action: 'RECORD_LINKED', detail: { entity_type: 'ACCOUNT' } }), 'Linked to an organization');
  // the record picker: only records the person can see
  const found = keep('GET /records/search', await get('viewA', '/library/records/search?q=Sample'));
  assert.ok(found.results.some((r) => r.type === 'TASK' && r.id === ids.tOps));
  assert.ok(!found.results.some((r) => r.type === 'TASK' && r.id === ids.tSal));
  assert.equal(codeOf(await get('viewA', '/library/records/search?q=Sample&type=TODO', 400)), 'BAD_TYPE');
});

// ---------------------------------------------------------------- Send to a colleague

test('send: only people who can see the document can be picked; a bell notice, never relayed to Chat', async (t) => {
  if (skip(t)) return;
  const pickers = keep('GET /items/:id/send/people', await get('adder', `/library/items/${ids.dPatent}/send/people`));
  // the folder's list (viewA), the space's manager, and the super admin; never viewB, sales or the caller
  assert.deepEqual(pickers.people.map((p) => p.full_name), ['Ana Example', 'Ana Sample', 'Priya Sample']);
  assert.equal(pickers.people[0].department, 'Sample Operations');
  assert.deepEqual((await get('adder', `/library/items/${ids.dPatent}/send/people?q=priya`)).people.map((p) => p.id), [ids.mgr]);
  await notFound('viewB', 'GET', `/library/items/${ids.dPatent}/send/people`);
  await notFound('viewB', 'POST', `/library/items/${ids.dPatent}/send`, { user_ids: [ids.viewA] });
  assert.equal(codeOf(await send('adder', 'POST', `/library/items/${ids.dPatent}/send`, { user_ids: [ids.viewA, ids.viewB] }, 400)), 'CANNOT_SEE');
  assert.equal(codeOf(await send('adder', 'POST', `/library/items/${ids.dPatent}/send`, { user_ids: [ids.sales] }, 400)), 'CANNOT_SEE');
  assert.equal(codeOf(await send('adder', 'POST', `/library/items/${ids.dPatent}/send`, { user_ids: [ids.adder] }, 400)), 'SELF');
  assert.equal(codeOf(await send('adder', 'POST', `/library/items/${ids.dPatent}/send`, { user_ids: [ids.viewA], note: 'see https://example.com' }, 400)), 'HOLDS_ADDRESS');
  assert.equal((await query(`SELECT count(*)::int AS n FROM notifications WHERE type = 'library_sent'`)).rows[0].n, 0, 'a refusal sends nothing');

  // Chat would relay library_sent if it were listed; it is listed here, and still nothing goes
  await updateSetting('googleChat', { ...(await getSettings()).googleChat, enabled: true, alertTypes: ['library_sent', 'library_ask', 'workspace_reminder'] }, ids.sup);
  await dispatchNotifications(); // records where to start
  const sent = keep('POST /items/:id/send', await send('adder', 'POST', `/library/items/${ids.dPatent}/send`, { user_ids: [ids.viewA], note: 'For the reply next month' }));
  assert.deepEqual(sent, { sent: 1, message: 'Sent. It is in their bell in TaskFlow.' });
  const bell = await get('viewA', '/notifications');
  const n = bell.notifications.find((x) => x.type === 'library_sent');
  assert.equal(n.title, 'Ravi Example sent you a document: Sample Orchid patent filing');
  assert.equal(n.body, 'For the reply next month');
  assert.equal(n.entity_type, 'LIBRARY_ITEM');
  assert.equal(n.entity_id, ids.dPatent);
  await dispatchNotifications();
  assert.equal((await query(`SELECT count(*)::int AS n FROM chat_outbox WHERE kind = 'ALERT'`)).rows[0].n, 0, 'never relayed to Chat');
  assert.equal(neverRelayed('library_sent'), true);
  assert.equal(neverRelayed('workspace_reminder', 'LIBRARY_ITEM'), true);
  assert.equal(neverRelayed('workspace_reminder', 'TASK'), false, 'other reminders as before');
  // the history keeps who, never the note
  const { rows: [h] } = await query(`SELECT detail FROM library_activity WHERE action = 'ITEM_SENT' ORDER BY id DESC LIMIT 1`);
  assert.deepEqual(h.detail, { people: [{ user_id: ids.viewA }] });
  assert.equal(entryText({ action: 'ITEM_SENT', detail: h.detail }), 'Sent to a colleague as a notice in TaskFlow');
  await updateSetting('googleChat', { ...(await getSettings()).googleChat, alertTypes: [] }, ids.sup);
});

// ---------------------------------------------------------------- Check-ups

test('check-ups: the spaces the person manages, and nothing else', async (t) => {
  if (skip(t)) return;
  const mgr = keep('GET /checkups', await get('mgr', '/library/checkups'));
  assert.deepEqual(mgr.spaces.map((s) => s.space.name), ['Example Capital papers']);
  assert.equal(mgr.spaces[0].dates_soon, 0);
  assert.equal(typeof mgr.totals.needs_look, 'number');
  assert.deepEqual((await get('mktmgr', '/library/checkups')).spaces.map((s) => s.space.id), [ids.open]);
  for (const who of ['viewA', 'viewB', 'sales', 'adder', 'admin']) {
    assert.deepEqual(await get(who, '/library/checkups'), { spaces: [], reasons: [], totals: { needs_look: 0, dates_soon: 0, no_link: 0 } }, who);
  }
  assert.deepEqual((await get('sup', '/library/checkups')).spaces.map((s) => s.space.id).sort(), [ids.open, ids.res].sort());
  // the home's spaces say which the person manages (the Check-ups link)
  assert.deepEqual((await get('mgr', '/library/home')).spaces.filter((s) => s.my_role === 'MANAGE').map((s) => s.id), [ids.res]);
  assert.deepEqual((await get('viewA', '/library/home')).spaces.filter((s) => s.my_role === 'MANAGE'), []);
});

// ---------------------------------------------------------------- reminders

test('reminders: the Library rules show only to people who can use the Library; they start in TEST', async (t) => {
  if (skip(t)) return;
  const mine = await get('viewA', '/workspace/reminders');
  assert.deepEqual(mine.rules.filter((r) => r.group === 'Library').map((r) => r.key), LIBRARY_RULE_KEYS);
  assert.equal(mine.library_mode, 'TEST');
  const none = await get('noview', '/workspace/reminders');
  assert.ok(!none.rules.some((r) => r.group === 'Library'));
  assert.equal(none.library_mode, undefined);
  assert.equal((await get('admin', '/workspace/settings')).libraryReminderMode, 'TEST');
});

test('reminders: planned only for the owner and followers who can see the document; TEST sends nothing at all', async (t) => {
  if (skip(t)) return;
  // viewB once followed the patent (raw SQL: the API refuses it); following never lets anyone see anything
  await query('INSERT INTO library_item_watchers (item_id, user_id, added_by) VALUES ($1, $2, $2)', [ids.dPatent, ids.viewB]);
  await replanRecord('LIBRARY_ITEM', ids.dPatent);
  const patent = await occ(`entity_type = 'LIBRARY_ITEM' AND entity_id = $1 AND status = 'PENDING'`, [ids.dPatent]);
  assert.deepEqual(patent.map((o) => [o.recipient_id, o.rule_key]).sort(), [[ids.adder, 'LIBRARY_KEY_DATE'], [ids.viewA, 'LIBRARY_KEY_DATE']].sort());
  assert.equal(patent[0].facts.key_kind, 'REPLY_DUE');
  assert.equal(new Date(patent[0].remind_at).toISOString(), IST(addDaysTo(TODAY, 33), '09:00').toISOString(), '7 days before, at 09:00');
  const contract = await occ(`entity_type = 'LIBRARY_ITEM' AND entity_id = $1 AND status = 'PENDING'`, [ids.dContract]);
  assert.deepEqual(contract.map((o) => o.rule_key).sort(), ['LIBRARY_ENDS_30', 'LIBRARY_ENDS_7']);
  assert.ok(contract.every((o) => o.recipient_id === ids.viewB));

  // the 30-day reminders come due in TEST, with no test recipient: nothing is sent
  const before = (await query('SELECT count(*)::int AS n FROM notifications')).rows[0].n;
  const r = await sendDueOccurrences(IST(addDaysTo(TODAY, 10), '09:01'));
  assert.ok(r.would_send >= 2, JSON.stringify(r));
  assert.equal(r.sent, 0);
  assert.equal((await query('SELECT count(*)::int AS n FROM notifications')).rows[0].n, before, 'no bell');
  assert.equal((await query(`SELECT count(*)::int AS n FROM chat_outbox WHERE kind = 'WORKSPACE_REMINDER'`)).rows[0].n, 0, 'no Chat');
  assert.equal((await query(`SELECT count(*)::int AS n FROM email_outbox`)).rows[0].n, 0, 'no email');
  const would = await occ(`rule_key = 'LIBRARY_ENDS_30' AND status = 'WOULD_SEND'`);
  assert.deepEqual(would.map((o) => o.entity_id).sort(), [ids.dMou, ids.dContract].sort());
});

test('reminders: LIVE sends the bell with the title; Chat and email leave it out for limited places; access is checked before each send', async (t) => {
  if (skip(t)) return;
  const settings = keep('PUT /workspace/settings { libraryReminderMode }', await send('admin', 'PUT', '/workspace/settings', { libraryReminderMode: 'LIVE' }));
  assert.equal(settings.libraryReminderMode, 'LIVE');
  await send('viewA', 'PUT', '/workspace/settings', { libraryReminderMode: 'LIVE' }, 403);
  // email is set up (the stand-in), and viewB asked for this rule by email
  await updateSetting('accountEmails', { senderName: 'TaskFlow', senderEmail: 'reminders@example.com', replyTo: '', expiryHours: 24, forgotPassword: true }, ids.sup);
  await updateSetting('reminders', { ...(await getSettings()).reminders, mode: 'LIVE' }, ids.sup);
  // (stored directly: saving a rule through the API re-plans that person's reminders of it, which is tested elsewhere)
  for (const key of ['viewB', 'mktmgr']) {
    await query(`INSERT INTO reminder_rule_prefs (user_id, rule_key, enabled, email) VALUES ($1, 'LIBRARY_ENDS_7', TRUE, TRUE)`, [ids[key]]);
  }
  // viewA leaves the more private folder after the reminder was planned
  await send('mgr', 'PUT', `/library/folders/${ids.fIp}/people`, { is_private: true, people: [ids.adder] });

  const r = await sendDueOccurrences(IST(addDaysTo(TODAY, 33), '09:01'));
  assert.ok(r.sent >= 3, JSON.stringify([r, (await occ(`entity_type = 'LIBRARY_ITEM'`)).map((o) => [o.entity_id, o.recipient_id, o.rule_key, o.status, o.remind_at, o.reason])]));

  // the open space: the title everywhere
  const [mou] = await bells('mktmgr');
  assert.equal(mou.title, 'Sample Example brand MOU ends in 7 days');
  assert.equal(mou.entity_type, 'LIBRARY_ITEM');
  const [mouChat] = await outboxRows('mktmgr');
  assert.match(mouChat.payload.text, /Sample Example brand MOU ends in 7 days/);

  // a limited place: the bell shows the title; Chat and email do not
  const [con] = await bells('viewB');
  assert.equal(con.title, 'Sample Example supply contract ends in 7 days');
  assert.match(con.body, /^Ends on: /);
  const [conChat] = await outboxRows('viewB');
  assert.match(conChat.payload.text, /A document you look after in Example Capital papers ends in 7 days/);
  assert.match(conChat.payload.text, /Open it in TaskFlow to see which document\./);
  assert.ok(!conChat.payload.text.includes('supply contract'), conChat.payload.text);
  assert.ok(conChat.payload.text.includes(`/library/d/${ids.dContract}`));
  const { rows: mails } = await query(`SELECT * FROM email_outbox WHERE user_id = $1`, [ids.viewB]);
  assert.equal(mails.length, 1, JSON.stringify((await occ(`recipient_id = $1 AND rule_key = 'LIBRARY_ENDS_7'`, [ids.viewB])).map((o) => o.reason)));
  assert.ok(!JSON.stringify(mails[0].payload).includes('supply contract'), JSON.stringify(mails[0].payload));
  assert.match(mails[0].payload.items[0].subject, /^A document you look after in Example Capital papers ends in 7 days$/);
  const { rows: mouMails } = await query(`SELECT * FROM email_outbox WHERE user_id = $1`, [ids.mktmgr]);
  assert.match(mouMails[0].payload.items[0].subject, /Sample Example brand MOU/, 'an open space keeps the title by email');

  // the patent's key date: the owner hears, without the title or the note outside TaskFlow
  const [pat] = await bells('adder');
  assert.equal(pat.title, 'Sample Orchid patent filing has a reply due in 7 days');
  assert.match(pat.body, /Sample examiner reply/, 'the note shows in the bell');
  const [patChat] = await outboxRows('adder');
  assert.ok(!/Orchid|examiner/.test(patChat.payload.text), patChat.payload.text);
  assert.match(patChat.payload.text, /A document you look after in Example Capital papers has a reply due in 7 days/);
  // viewA lost access after it was planned: cancelled before sending, nothing anywhere
  const [lost] = await occ(`recipient_id = $1 AND entity_id = $2`, [ids.viewA, ids.dPatent]);
  assert.equal(lost.status, 'CANCELLED');
  assert.deepEqual(await bells('viewA'), []);
  assert.deepEqual(await outboxRows('viewA'), []);
  // viewB, who followed but cannot see it, was never planned
  assert.deepEqual(await occ(`recipient_id = $1 AND entity_id = $2`, [ids.viewB, ids.dPatent]), []);
  // the bell re-checks too: viewA's earlier Send notice now reads "not available"
  const viewABell = await get('viewA', '/notifications');
  const gone = viewABell.notifications.find((x) => x.type === 'library_sent');
  assert.equal(gone.title, 'This item is not available to you');
  assert.equal(gone.available, false);

  // Chat goes through the stand-in only
  await deliverOutbox();
  const limitedTexts = chatSent.filter((m) => m.space === 'spaces/dm-viewB' || m.space === 'spaces/dm-adder').map((m) => JSON.stringify(m.message));
  assert.ok(limitedTexts.length >= 2);
  assert.ok(limitedTexts.every((x) => !/supply contract|Orchid/.test(x)));
});

test('reminders: Remind me on a document, the bell with the title, Chat without it for a limited place; a hidden one is 404', async (t) => {
  if (skip(t)) return;
  const remindAt = new Date(Date.now() + 2 * 60_000).toISOString();
  const made = keep('POST /workspace/reminders/personal (LIBRARY_ITEM)', await send('viewB', 'POST', '/workspace/reminders/personal', { entity_type: 'LIBRARY_ITEM', entity_id: ids.dContract, remind_at: remindAt, note: 'Sample check the supply contract' }, 201));
  assert.equal(made.reminder.entity_type, 'LIBRARY_ITEM');
  assert.equal((await send('sales', 'POST', '/workspace/reminders/personal', { entity_type: 'LIBRARY_ITEM', entity_id: ids.dContract, remind_at: remindAt }, 404)).error, 'Not available');
  await planSweep();
  await sendDueOccurrences(new Date(Date.now() + 3 * 60_000));
  const mine = (await query(`SELECT * FROM notifications WHERE user_id = $1 AND title LIKE 'Your reminder%' ORDER BY id DESC LIMIT 1`, [ids.viewB])).rows[0];
  assert.equal(mine.title, 'Your reminder: Sample Example supply contract');
  const chat = (await outboxRows('viewB')).at(-1);
  assert.match(chat.payload.text, /Your reminder about a document in Example Capital papers/);
  assert.ok(!/supply contract/.test(chat.payload.text), chat.payload.text);
});

test('reminders: archiving the document or switching the Library off stops what is pending', async (t) => {
  if (skip(t)) return;
  // a fresh date for the MOU, then archived: its reminders are cancelled
  await send('mktmgr', 'PATCH', `/library/items/${ids.dMou}`, { expires_on: addDaysTo(TODAY, 100) });
  assert.ok((await occ(`entity_id = $1 AND entity_type = 'LIBRARY_ITEM' AND status = 'PENDING'`, [ids.dMou])).length > 0, 'a changed date is planned at once');
  await send('mktmgr', 'POST', '/library/items/archive', { item_ids: [ids.dMou] });
  assert.deepEqual(await occ(`entity_id = $1 AND entity_type = 'LIBRARY_ITEM' AND status = 'PENDING'`, [ids.dMou]), []);
  assert.ok((await occ(`entity_id = $1 AND entity_type = 'LIBRARY_ITEM' AND status = 'CANCELLED'`, [ids.dMou])).some((o) => o.reason === 'The document was archived'));
  // the switch back to TEST names the administrator as the one test recipient
  const back = await send('admin', 'PUT', '/workspace/settings', { libraryReminderMode: 'TEST' });
  assert.equal(back.libraryReminderMode, 'TEST');
  assert.equal((await getSettings()).workspace.libraryTestRecipientId, ids.admin);
});
