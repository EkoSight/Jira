/**
 * The company library, phase 1b document parts (docs/LIBRARY_PLAN.md, "From
 * 1b"): the per-kind fields and dates, the worked-out notice date and the
 * next date, Coming up, has_date_within and sort=date, Featured (on the home
 * page and first in a space's list), New in your spaces, and "Also in Drive"
 * links on spaces and folders.
 *
 * The people:
 *   sup      a super admin (sees every space as Manages)
 *   mgr      Manages the Restricted space and the open space
 *   owner    Can view the Restricted space; owns documents there, one of them
 *            in a more private folder they are not on
 *   adder    Can add in the Restricted space; on the more private folder's list
 *   viewer   Can view the Restricted space; owns nothing
 *   outsider a member in no limited space (sees the open space only)
 *   hidmgr   Manages the hidden space, nothing else
 * Spaces: open (Everyone), res (Limited, expects Restricted) with a folder
 * (Contracts) and a more private folder (Board only), hid (Limited, only
 * hidmgr and the super admin).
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
import { dateIn, orgCalendar } from '../src/services/availability.js';

let server;
let baseUrl;
let available = true;
let today;
const ids = {};
const tokens = {};
const examples = {};
const EXAMPLE_FILE = process.env.LIBRARY_EXAMPLES || null;
const NOT_FOUND = { error: 'Not found' };

const call = async (method, p, { who, body } = {}) => {
  const res = await fetch(`${baseUrl}/api/taskflow${p}`, {
    method,
    headers: { 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${tokens[who]}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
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
const qs = (params) => `?${new URLSearchParams(params).toString()}`;
const titles = (rows) => rows.map((r) => r.title);
const gdoc = (id) => `https://docs.google.com/document/d/${id}/edit`;
const DRIVE_FOLDER = 'https://drive.google.com/drive/u/1/folders/1SampleDriveFolderAbCdEf?usp=sharing';
const DAY_MS = 86_400_000;
/** The company's day plus n days, as YYYY-MM-DD. */
const day = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const add = (who, body, status = 201) => send(who, 'POST', '/library/items', body, status);
const list = (who, params, status = 200) => get(who, `/library/items${qs(params)}`, status);
const search = (who, params, status = 200) => get(who, `/library/search${qs(params)}`, status);
const home = (who) => get(who, '/library/home');
/** Every page of a list, following next_cursor. */
async function allPages(who, path, params) {
  const out = [];
  let cursor = null;
  for (let i = 0; i < 20; i += 1) {
    const page = await get(who, `${path}${qs({ ...params, ...(cursor ? { cursor } : {}) })}`);
    out.push(...page.items);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return out;
}

const PEOPLE = [
  ['sup', 'Ana Sample', 'super_admin'],
  ['mgr', 'Priya Sample', 'manager'],
  ['owner', 'Ana Example', 'member'],
  ['adder', 'Ravi Example', 'member'],
  ['viewer', 'Meera Sample', 'member'],
  ['outsider', 'Sam Example', 'member'],
  ['hidmgr', 'Isha Sample', 'member'],
];

/** A document by the API, then (by SQL) its first version moved back `age` days. */
async function addAged(who, body, age = 0) {
  const { item } = await add(who, { confirm_duplicate: true, ...body });
  if (age) {
    await query('UPDATE library_versions SET added_at = now() - make_interval(days => $2::int) WHERE item_id = $1', [item.id, age]);
    await query('UPDATE library_items SET created_at = now() - make_interval(days => $2::int) WHERE id = $1', [item.id, age]);
  }
  return item.id;
}

before(async () => {
  assert.match(config.db.schema, /^taskflow_test/);
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('OPS', 'Sample Operations', '#0a7', 1)`);
  const { rows: [dept] } = await query('SELECT id FROM departments');
  const password = await hashPassword('Password123!');
  let phone = 9800000401;
  for (const [key, full, role] of PEOPLE) {
    const { rows: [u] } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password, phone)
       VALUES ($1, $2, $3, $4, $5, FALSE, $6) RETURNING *`,
      [full, `${key}.lib1bitems@example.com`, password, role, dept.id, String(phone)],
    );
    phone += 1;
    ids[key] = u.id;
    await query('INSERT INTO employee_work_profiles (user_id, attendance_required) VALUES ($1, FALSE)', [u.id]);
    tokens[key] = signToken(u);
  }
  await updateSetting('library', { enabled: true }, ids.sup);
  today = dateIn((await orgCalendar()).timezone);
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });

  ids.open = (await send('sup', 'POST', '/library/spaces', {
    name: 'Sample Brand kit', audience: 'EVERYONE', expected_sharing: 'ANYONE_WITH_LINK', people: [{ user_id: ids.mgr, role: 'MANAGE' }],
  }, 201)).space.id;
  ids.res = (await send('sup', 'POST', '/library/spaces', {
    name: 'Example Capital papers', audience: 'LIMITED', expected_sharing: 'RESTRICTED',
    people: [
      { user_id: ids.mgr, role: 'MANAGE' }, { user_id: ids.owner, role: 'VIEW' }, { user_id: ids.adder, role: 'ADD' }, { user_id: ids.viewer, role: 'VIEW' },
    ],
  }, 201)).space.id;
  ids.hid = (await send('sup', 'POST', '/library/spaces', {
    name: 'Sample hidden papers', audience: 'LIMITED', expected_sharing: 'RESTRICTED', people: [{ user_id: ids.hidmgr, role: 'MANAGE' }],
  }, 201)).space.id;
  ids.fContracts = (await send('mgr', 'POST', '/library/folders', { space_id: ids.res, name: 'Sample contracts' }, 201)).folder.id;
  ids.fBoard = (await send('mgr', 'POST', '/library/folders', { space_id: ids.res, name: 'Sample board only' }, 201)).folder.id;
  await send('mgr', 'PUT', `/library/folders/${ids.fBoard}/people`, { is_private: true, people: [ids.adder] });
});

after(async () => {
  if (EXAMPLE_FILE && Object.keys(examples).length) await fs.writeFile(EXAMPLE_FILE, JSON.stringify(examples, null, 2));
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

// ---------------------------------------------------------------- the per-kind fields

test('kinds: the fields each kind shows are saved; the notice date and the next date are worked out, never typed', async (t) => {
  if (skip(t)) return;
  const mou = keep('POST /items (an MOU with its fields)', await add('mgr', {
    space_id: ids.res, folder_id: ids.fContracts, title: 'Sample Agro MOU', kind: 'MOU', url: gdoc('1SampleAgroMouAbCd'),
    counterparty: 'Sample Agro', reference_no: 'MOU-2026-07', signed_on: day(-300), effective_on: day(-290), expires_on: day(40), notice_days: 30,
    owner_user_id: ids.owner,
  })).item;
  ids.dMou = mou.id;
  assert.equal(mou.counterparty, 'Sample Agro');
  assert.equal(mou.notice_days, 30);
  assert.equal(mou.notice_on, day(10), 'Ends on minus the notice period');
  assert.equal(mou.next_date, day(10));
  assert.equal(mou.next_date_label, 'Renew or give notice by');

  const tm = (await add('mgr', {
    space_id: ids.res, title: 'Sample Example trademark', kind: 'TRADEMARK', url: gdoc('1SampleTrademarkAb'),
    reference_no: 'TM 1234567', jurisdiction: 'Sample trademark office', filed_on: day(-700), granted_on: day(-400), expires_on: day(500),
    details: { class: '31' },
  })).item;
  ids.dTm = tm.id;
  assert.deepEqual(tm.details, { class: '31' });
  assert.equal(tm.next_date, day(500));
  assert.equal(tm.next_date_label, 'Valid until');

  const patent = (await add('mgr', {
    space_id: ids.res, title: 'Sample sensor patent', kind: 'PATENT', url: gdoc('1SamplePatentAbCd'), expires_on: day(4000),
    details: { next_fee_due: day(20) }, owner_user_id: ids.owner,
  })).item;
  ids.dPatent = patent.id;
  assert.equal(patent.next_date, day(20));
  assert.equal(patent.next_date_label, 'Next fee due');

  const policy = (await add('mgr', { space_id: ids.res, title: 'Sample leave policy', kind: 'POLICY', url: gdoc('1SampleLeavePolicy'), review_on: day(55) })).item;
  ids.dPolicy = policy.id;
  assert.equal(policy.next_date, day(55));
  assert.equal(policy.next_date_label, 'Review by');

  // a deck has no dates that matter, even if one is sent
  const deck = (await add('mgr', { space_id: ids.res, title: 'Sample investor deck', kind: 'PITCH_DECK', url: gdoc('1SampleInvDeckAbC'), expires_on: day(5) })).item;
  ids.dDeck = deck.id;
  assert.equal(deck.next_date, null);
  assert.equal(deck.next_date_label, null);

  // the rows of a list carry the same
  const row = (await list('owner', { folder_id: ids.fContracts })).items.find((r) => r.id === ids.dMou);
  assert.equal(row.notice_on, day(10));
  assert.equal(row.next_date, day(10));
  assert.equal(row.next_date_label, 'Renew or give notice by');

  // PATCH: a date moves; Next fee due's before and after are kept in the history, never Class or the other party
  const edited = keep('PATCH /items/:id (kind fields)', await send('mgr', 'PATCH', `/library/items/${ids.dPatent}`, { details: { next_fee_due: day(25) }, reference_no: 'IN 2026 0001' }));
  assert.equal(edited.item.details.next_fee_due, day(25));
  assert.equal(edited.item.next_date, day(25));
  const { rows: [entry] } = await query(`SELECT detail FROM library_activity WHERE item_id = $1 AND action = 'ITEM_EDITED' ORDER BY id DESC LIMIT 1`, [ids.dPatent]);
  assert.deepEqual(entry.detail.changes['details.next_fee_due'], { from: day(20), to: day(25) });
  assert.ok(!JSON.stringify(entry.detail).includes('IN 2026'));
  const text = (await get('mgr', `/library/items/${ids.dPatent}/activity`)).entries.find((e) => e.action === 'ITEM_EDITED').text;
  assert.match(text, /a date/);
  await send('mgr', 'PATCH', `/library/items/${ids.dTm}`, { details: { class: '31, 35' } });
  const { rows: [tmEntry] } = await query(`SELECT detail FROM library_activity WHERE item_id = $1 AND action = 'ITEM_EDITED' ORDER BY id DESC LIMIT 1`, [ids.dTm]);
  assert.deepEqual(tmEntry.detail.fields, ['details']);
  assert.ok(!JSON.stringify(tmEntry.detail).includes('35'), 'Class is free text: named, not copied');
});

test('kinds: details hold only the kind\'s own keys, dates are real, it cannot end before it starts; in POST, PATCH, bulk and New version', async (t) => {
  if (skip(t)) return;
  const base = { space_id: ids.res, title: 'Sample refused', url: gdoc('1SampleRefusedAbCd') };
  const refuse = async (body, words) => {
    const b = await add('mgr', { ...base, ...body }, 400);
    assert.match(why(b), words, JSON.stringify(body));
    return b;
  };
  keep('POST /items 400 (details for another kind)', await refuse({ kind: 'MOU', details: { class: '31' } }, /^Class is kept only for the kind Trademark$/));
  await refuse({ kind: 'TRADEMARK', details: { next_fee_due: day(3) } }, /^Next fee due is kept only for the kind Patent$/);
  keep('POST /items 400 (an unknown detail)', await refuse({ kind: 'TRADEMARK', details: { colour: 'green' } }, /^colour is not a detail TaskFlow keeps$/));
  keep('POST /items 400 (ends before it starts)', await refuse({ kind: 'MOU', effective_on: day(10), expires_on: day(9) }, /^Ends on can't be before Starts on$/));
  await refuse({ kind: 'TRADEMARK', effective_on: day(10), expires_on: day(9) }, /^Valid until can't be before Starts on$/);
  await refuse({ kind: 'MOU', notice_days: 3651 }, /0 to 3650/);
  await refuse({ kind: 'MOU', notice_days: -1 }, /0 to 3650/);
  await refuse({ kind: 'MOU', signed_on: '2027-02-30' }, /That date does not exist/);
  await refuse({ kind: 'MOU', expires_on: '31/03/2027' }, /Write dates as 2027-03-31/);
  await refuse({ kind: 'TRADEMARK', details: { class: 'x'.repeat(41) } }, /40 characters/);
  await refuse({ kind: 'PATENT', details: { next_fee_due: 'soon' } }, /Write dates as/);
  await refuse({ kind: 'MOU', counterparty: 'x'.repeat(201) }, /200 characters/);
  // a kind worked out from the title is checked the same way
  await refuse({ title: 'Sample Agro NDA', details: { class: '31' } }, /^Class is kept only for the kind Trademark$/);
  // empty details values are no details
  const empty = (await add('mgr', { ...base, title: 'Sample empty details', kind: 'MOU', details: { class: '', next_fee_due: null }, url: gdoc('1SampleEmptyDetail') })).item;
  assert.deepEqual(empty.details, {});

  // PATCH: checked against the kind it will have and the dates it will have
  assert.match(why(await send('mgr', 'PATCH', `/library/items/${ids.dMou}`, { effective_on: day(41) }, 400)), /^Ends on can't be before Starts on$/);
  assert.match(why(await send('mgr', 'PATCH', `/library/items/${ids.dMou}`, { details: { class: '31' } }, 400)), /Trademark/);
  assert.match(why(await send('mgr', 'PATCH', `/library/items/${ids.dTm}`, { kind: 'PATENT', details: { class: '31' } }, 400)), /Trademark/);
  // clearing the start is fine
  await send('mgr', 'PATCH', `/library/items/${ids.dMou}`, { effective_on: null });
  await send('mgr', 'PATCH', `/library/items/${ids.dMou}`, { effective_on: day(-290) });
  // New version with an end date before the start
  assert.match(why(await send('mgr', 'POST', `/library/items/${ids.dMou}/versions`, { url: gdoc('1SampleAgroMouV2Ab'), expires_on: day(-300) }, 400)), /^Ends on can't be before Starts on$/);

  // bulk: rows take the kind's fields too; a row that breaks a rule comes back with its reason
  const bulk = keep('POST /items/bulk (kind fields)', await send('adder', 'POST', '/library/items/bulk', {
    space_id: ids.res,
    rows: [
      { title: 'Sample Lotus lease', url: gdoc('1SampleLotusLease'), kind: 'LEASE', counterparty: 'Sample Lotus Example', effective_on: day(-100), expires_on: day(30), notice_days: 60 },
      { title: 'Sample Orchid NDA', url: gdoc('1SampleOrchidNdaA'), kind: 'NDA', effective_on: day(5), expires_on: day(1) },
      { title: 'Sample Iris trademark', url: gdoc('1SampleIrisTmAbC'), kind: 'TRADEMARK', details: { class: '5' }, expires_on: day(70) },
      { title: 'Sample Iris MOU', url: gdoc('1SampleIrisMouAbC'), kind: 'MOU', details: { class: '5' } },
    ],
  }));
  assert.deepEqual(bulk.saved.map((s) => s.row), [0, 2]);
  assert.deepEqual(bulk.refused.map((r) => [r.row, r.error]), [[1, "Ends on can't be before Starts on"], [3, 'Class is kept only for the kind Trademark']]);
  const lease = bulk.saved[0].item;
  ids.dLease = lease.id;
  assert.equal(lease.notice_on, day(-30));
  assert.equal(lease.next_date, day(30), 'the notice date has passed: the end date is next');
  assert.equal(lease.next_date_label, 'Ends on');
  ids.dIris = bulk.saved[1].item.id;
  assert.deepEqual((await get('adder', `/library/items/${ids.dIris}`)).item.details, { class: '5' });
});

// ---------------------------------------------------------------- Coming up, has_date_within, sort=date

test('coming up: dates in the next 60 days, for documents the person owns or in spaces they manage, only what they can see; nearest first', async (t) => {
  if (skip(t)) return;
  // the owner's: in a folder they cannot see (Board only), a draft, an archived one, one beyond 60 days, one past
  ids.dBoard = await addAged('adder', { space_id: ids.res, folder_id: ids.fBoard, title: 'Sample board MOU', kind: 'MOU', url: gdoc('1SampleBoardMouAb'), expires_on: day(3), owner_user_id: ids.adder });
  await query('UPDATE library_items SET owner_user_id = $2 WHERE id = $1', [ids.dBoard, ids.owner]); // owner later, by SQL: they still cannot see the folder
  ids.dDraft = await addAged('mgr', { space_id: ids.res, title: 'Sample draft contract', kind: 'CONTRACT', url: gdoc('1SampleDraftCont'), expires_on: day(2), status: 'DRAFT', owner_user_id: ids.owner });
  ids.dArch = await addAged('mgr', { space_id: ids.res, title: 'Sample archived contract', kind: 'CONTRACT', url: gdoc('1SampleArchCont'), expires_on: day(2), owner_user_id: ids.owner });
  await send('mgr', 'POST', '/library/items/archive', { item_ids: [ids.dArch] });
  ids.dFar = await addAged('mgr', { space_id: ids.res, title: 'Sample far contract', kind: 'CONTRACT', url: gdoc('1SampleFarCont'), expires_on: day(61), owner_user_id: ids.owner });
  ids.dPast = await addAged('mgr', { space_id: ids.res, title: 'Sample past contract', kind: 'CONTRACT', url: gdoc('1SamplePastCont'), expires_on: day(-1), owner_user_id: ids.owner });
  ids.dEdge = await addAged('mgr', { space_id: ids.res, title: 'Sample edge contract', kind: 'CONTRACT', url: gdoc('1SampleEdgeCont'), expires_on: day(60), owner_user_id: ids.owner });
  ids.dToday = await addAged('mgr', { space_id: ids.res, title: 'Sample today policy', kind: 'POLICY', url: gdoc('1SampleTodayPol'), review_on: today, owner_user_id: ids.owner });
  // in the hidden space, with the same dates
  ids.dHidden = await addAged('hidmgr', { space_id: ids.hid, title: 'Sample hidden MOU', kind: 'MOU', url: gdoc('1SampleHiddenMou'), expires_on: day(4) });

  const owner = keep('GET /home (coming_up, the owner)', await home('owner'));
  assert.deepEqual(owner.coming_up.map((r) => r.id), [ids.dToday, ids.dMou, ids.dPatent, ids.dEdge]);
  assert.deepEqual(owner.coming_up[0].coming, { date: today, label: 'Review by', in_days: 0 });
  assert.deepEqual(owner.coming_up[1].coming, { date: day(10), label: 'Renew or give notice by', in_days: 10 });
  assert.equal(owner.coming_up[3].coming.in_days, 60, 'the 60th day counts');
  // the manager: every document in the space they manage (the Board folder too: managers see every folder)
  const mgr = await home('mgr');
  assert.deepEqual(mgr.coming_up.map((r) => r.id), [ids.dToday, ids.dBoard, ids.dMou, ids.dPatent, ids.dLease, ids.dPolicy, ids.dEdge]);
  assert.ok(!mgr.coming_up.some((r) => [ids.dDraft, ids.dArch, ids.dFar, ids.dPast, ids.dDeck, ids.dHidden].includes(r.id)));
  // someone who can see the space but owns nothing and manages nothing: nothing
  assert.deepEqual((await home('viewer')).coming_up, []);
  assert.deepEqual((await home('outsider')).coming_up, []);
  // the hidden space's manager sees only theirs; the super admin manages every space
  assert.deepEqual((await home('hidmgr')).coming_up.map((r) => r.id), [ids.dHidden]);
  const sup = await home('sup');
  assert.ok(sup.coming_up.some((r) => r.id === ids.dHidden) && sup.coming_up.length === 8);
  // at most 10
  for (let i = 0; i < 4; i += 1) {
    await addAged('mgr', { space_id: ids.res, title: `Sample extra lease ${i}`, kind: 'LEASE', url: gdoc(`1SampleExtraLease${i}`), expires_on: day(50 + i) });
  }
  assert.equal((await home('mgr')).coming_up.length, 10);
});

test('has_date_within and sort=date: the next date, on GET /items and GET /search, paged with the cursor', async (t) => {
  if (skip(t)) return;
  const within = keep('GET /items?has_date_within=30&sort=date', await list('owner', { space_id: ids.res, within: 1, has_date_within: 30, sort: 'date' }));
  assert.deepEqual(within.items.map((r) => r.id), [ids.dToday, ids.dDraft, ids.dMou, ids.dPatent, ids.dLease], 'a list keeps drafts (Coming up does not); never the hidden folder, the archived one or the deck');
  assert.equal(within.total, 5);
  assert.deepEqual((await list('owner', { space_id: ids.res, within: 1, has_date_within: 2, sort: 'date' })).items.map((r) => r.id), [ids.dToday, ids.dDraft]);
  // sort=date: nearest first, then the ones without a next date by title, paged without repeats or gaps
  const one = await allPages('owner', '/library/items', { space_id: ids.res, within: 1, sort: 'date', limit: 3 });
  const whole = (await list('owner', { space_id: ids.res, within: 1, sort: 'date', limit: 100 })).items;
  assert.deepEqual(one.map((r) => r.id), whole.map((r) => r.id));
  assert.equal(new Set(one.map((r) => r.id)).size, one.length);
  const dates = whole.map((r) => r.next_date);
  const withDate = dates.filter(Boolean);
  assert.deepEqual(withDate, [...withDate].sort(), 'nearest first');
  assert.equal(dates.indexOf(null), withDate.length, 'those without a date come last');
  const undated = whole.filter((r) => !r.next_date).map((r) => r.title.toLowerCase());
  assert.deepEqual(undated, [...undated].sort(), 'then by title');
  assert.ok(!whole.some((r) => r.id === ids.dBoard), 'the folder they are not on');
  // search takes both too
  const found = keep('GET /search?q=sample&has_date_within=60&sort=date', await search('owner', { q: 'sample', has_date_within: 60, sort: 'date' }));
  assert.ok(found.items.length >= 4);
  assert.deepEqual(found.items.slice(0, 2).map((r) => r.id), [ids.dToday, ids.dDraft]);
  assert.ok(!found.items.some((r) => [ids.dBoard, ids.dHidden, ids.dFar, ids.dPast].includes(r.id)));
  const searchPages = await allPages('owner', '/library/search', { q: 'sample', sort: 'date', limit: 4 });
  assert.deepEqual(searchPages.map((r) => r.id), (await search('owner', { q: 'sample', sort: 'date', limit: 50 })).items.map((r) => r.id));
  // the manager's list holds the Board document; the hidden one never
  assert.ok((await list('mgr', { space_id: ids.res, within: 1, has_date_within: 30 })).items.some((r) => r.id === ids.dBoard));
  assert.deepEqual((await search('mgr', { q: 'hidden', has_date_within: 30 })).items, []);
  // refusals
  for (const v of ['0', '3651', 'soon', '1.5']) assert.equal((await call('GET', `/library/items${qs({ space_id: ids.res, has_date_within: v })}`, { who: 'owner' })).status, 400, v);
  const forged = (parts) => Buffer.from(JSON.stringify(parts)).toString('base64url');
  for (const parts of [['date', '2027-02-31', 'a', 1], ['date', '2027-02-31x', 'a', 1], ['date', 5, 'a', 1], ['date', '2027-01-01', 'a'], ['newest', '2027-01-01', 1]]) {
    const r = await call('GET', `/library/items${qs({ space_id: ids.res, sort: parts[0], cursor: forged(parts) })}`, { who: 'owner' });
    assert.deepEqual([r.status, r.body], [400, { error: 'That page marker is not one TaskFlow gave' }], JSON.stringify(parts));
  }
});

// ---------------------------------------------------------------- Featured

test('featured: first in a space\'s newest list, by position; on the home page only from places the person can see', async (t) => {
  if (skip(t)) return;
  await send('mgr', 'PUT', `/library/items/${ids.dPolicy}/feature`, { featured: true, position: 5 });
  await send('mgr', 'PUT', `/library/items/${ids.dTm}/feature`, { featured: true, position: 1 });
  await send('mgr', 'PUT', `/library/items/${ids.dBoard}/feature`, { featured: true, position: 0 });
  ids.dOpen = await addAged('mgr', { space_id: ids.open, title: 'Sample Example brand deck', kind: 'COMPANY_DECK', url: gdoc('1SampleBrandDeckA') });
  await send('mgr', 'PUT', `/library/items/${ids.dOpen}/feature`, { featured: true, position: 3 });
  await send('hidmgr', 'PUT', `/library/items/${ids.dHidden}/feature`, { featured: true, position: 0 });

  // the space's top list, newest: Featured first by position, then the rest newest first
  const top = keep('GET /items?space_id (Featured first)', await list('owner', { space_id: ids.res }));
  assert.deepEqual(titles(top.items).slice(0, 2), ['Sample Example trademark', 'Sample leave policy']);
  assert.ok(top.items.slice(2).every((r) => !r.featured));
  const created = top.items.slice(2).map((r) => r.created_at);
  assert.deepEqual(created, [...created].sort().reverse(), 'then newest first');
  // pages keep that order
  assert.deepEqual((await allPages('owner', '/library/items', { space_id: ids.res, limit: 2 })).map((r) => r.id), top.items.map((r) => r.id));
  // title sort, and lists that are not a place's, leave Featured where it falls
  const byTitle = titles((await list('owner', { space_id: ids.res, sort: 'title' })).items);
  assert.deepEqual(byTitle, [...byTitle].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
  // the Board folder's list, for someone on it: its Featured document first
  assert.equal((await list('adder', { folder_id: ids.fBoard })).items[0].id, ids.dBoard);

  const owner = keep('GET /home (featured, the owner)', await home('owner'));
  assert.deepEqual(owner.featured.map((r) => r.id), [ids.dTm, ids.dOpen, ids.dPolicy], 'by position across spaces; never the Board folder or the hidden space');
  assert.ok(owner.featured.every((r) => r.featured));
  assert.deepEqual((await home('outsider')).featured.map((r) => r.id), [ids.dOpen]);
  assert.deepEqual((await home('adder')).featured.map((r) => r.id), [ids.dBoard, ids.dTm, ids.dOpen, ids.dPolicy]);
  assert.deepEqual((await home('hidmgr')).featured.map((r) => r.id), [ids.dHidden, ids.dOpen]);
  // archived: out of Featured on the home page
  await send('mgr', 'POST', '/library/items/archive', { item_ids: [ids.dPolicy] });
  assert.deepEqual((await home('owner')).featured.map((r) => r.id), [ids.dTm, ids.dOpen]);
  await send('mgr', 'POST', `/library/items/${ids.dPolicy}/restore`, {});
  // at most 8
  for (let i = 0; i < 9; i += 1) {
    const id = await addAged('mgr', { space_id: ids.open, title: `Sample featured one-pager ${i}`, kind: 'ONE_PAGER', url: gdoc(`1SampleFeatured${i}AbC`) });
    await send('mgr', 'PUT', `/library/items/${id}/feature`, { featured: true });
  }
  assert.equal((await home('outsider')).featured.length, 8);
});

// ---------------------------------------------------------------- New in your spaces

test('new in your spaces: added or given a new version in 14 days, by someone else, only where the person can see; newest first', async (t) => {
  if (skip(t)) return;
  // move everything made so far back a month, so only what follows is new
  await query(`UPDATE library_versions SET added_at = now() - interval '30 days'`);
  await query(`UPDATE library_items SET created_at = now() - interval '30 days'`);
  const added = await addAged('mgr', { space_id: ids.res, folder_id: ids.fContracts, title: 'Sample new supply contract', kind: 'CONTRACT', url: gdoc('1SampleNewSupply') }, 3);
  const mine = await addAged('adder', { space_id: ids.res, title: 'Sample adder notes', url: gdoc('1SampleAdderNote') }, 1);
  const oldOne = await addAged('mgr', { space_id: ids.res, title: 'Sample old notes', url: gdoc('1SampleOldNotesA') }, 15);
  const draft = await addAged('mgr', { space_id: ids.res, title: 'Sample draft notes', url: gdoc('1SampleDraftNote'), status: 'DRAFT' }, 1);
  const board = await addAged('adder', { space_id: ids.res, folder_id: ids.fBoard, title: 'Sample board minutes', url: gdoc('1SampleBoardMins') }, 1);
  const hidden = await addAged('hidmgr', { space_id: ids.hid, title: 'Sample hidden notes', url: gdoc('1SampleHiddenNote') }, 1);
  const openOne = await addAged('mgr', { space_id: ids.open, title: 'Sample open flyer', url: gdoc('1SampleOpenFlyer') }, 2);
  // a new version of the MOU from the manager, then one of the patent from its owner
  await send('mgr', 'POST', `/library/items/${ids.dMou}/versions`, { url: gdoc('1SampleAgroMouV2Ab'), label: 'Signed copy' }, 201);
  await send('owner', 'POST', `/library/items/${ids.dPatent}/versions`, { url: gdoc('1SamplePatentV2Ab') }, 201);

  const viewer = keep('GET /home (new_in_spaces, the viewer)', await home('viewer'));
  assert.deepEqual(viewer.new_in_spaces.map((r) => r.id), [ids.dPatent, ids.dMou, mine, openOne, added]);
  assert.deepEqual(viewer.new_in_spaces[0].news.by, { id: ids.owner, full_name: 'Ana Example' });
  const mou = viewer.new_in_spaces[1];
  assert.equal(mou.news.what, 'NEW_VERSION');
  assert.equal(mou.news.label, 'New version (v2)');
  assert.deepEqual(mou.news.by, { id: ids.mgr, full_name: 'Priya Sample' });
  const first = viewer.new_in_spaces.find((r) => r.id === added);
  assert.equal(first.news.what, 'ADDED');
  assert.equal(first.news.label, 'Added');
  for (const id of [oldOne, draft, board, hidden]) assert.ok(!viewer.new_in_spaces.some((r) => r.id === id), String(id));
  // the owner: not their own new version
  assert.deepEqual((await home('owner')).new_in_spaces.map((r) => r.id), [ids.dMou, mine, openOne, added]);
  // the adder: not their own, and the Board folder they are on
  const adder = await home('adder');
  assert.ok(!adder.new_in_spaces.some((r) => r.id === mine), 'what they added themselves');
  assert.ok(!adder.new_in_spaces.some((r) => r.id === board), 'what they added themselves, even where few can see');
  assert.ok(adder.new_in_spaces.some((r) => r.id === added));
  // the manager: not their own version or document; the outsider: the open space only
  const mgr = await home('mgr');
  assert.ok(!mgr.new_in_spaces.some((r) => [ids.dMou, added, openOne].includes(r.id)));
  assert.ok(mgr.new_in_spaces.some((r) => r.id === mine) && mgr.new_in_spaces.some((r) => r.id === board));
  assert.deepEqual((await home('outsider')).new_in_spaces.map((r) => r.id), [openOne]);
  assert.deepEqual((await home('hidmgr')).new_in_spaces.map((r) => r.id), [openOne], 'their own hidden note is not news to them');
  // all three on one home page
  const all = keep('GET /home (all three filled, the owner)', await home('owner'));
  assert.ok(all.new_in_spaces.length && all.featured.length && all.coming_up.length);
  keep('GET /items/:id (kind fields, notice_on)', await get('owner', `/library/items/${ids.dMou}`));
  // withdrawing the new version makes the old one current again: no longer new
  const versions = (await get('mgr', `/library/items/${ids.dMou}`)).versions;
  await send('mgr', 'POST', `/library/items/${ids.dMou}/versions/${versions.find((v) => v.no === 2).id}/withdraw`, { reason: 'Wrong file' });
  assert.ok(!(await home('viewer')).new_in_spaces.some((r) => r.id === ids.dMou));
});

// ---------------------------------------------------------------- Also in Drive

test('also in Drive: a space or folder takes a Google Drive folder\'s link only; shown to those who can see the place; the history never keeps it', async (t) => {
  if (skip(t)) return;
  const set = keep('PATCH /spaces/:id (source_url)', await send('mgr', 'PATCH', `/library/spaces/${ids.res}`, { source_url: DRIVE_FOLDER }));
  assert.equal(set.space.source_url, 'https://drive.google.com/drive/folders/1SampleDriveFolderAbCdEf?usp=sharing', 'the clean form: /u/1/ removed');
  assert.equal((await get('viewer', `/library/spaces/${ids.res}`)).space.source_url, set.space.source_url, 'anyone who can see the space');
  assert.deepEqual(await get('outsider', `/library/spaces/${ids.res}`, 404), NOT_FOUND);
  assert.ok(!JSON.stringify(await home('outsider')).includes('1SampleDriveFolder'));
  // only a Drive folder, and only a usable address
  const refuse = async (who, p, url, words, status = 400) => {
    const b = await send(who, 'PATCH', p, { source_url: url }, status);
    assert.match(why(b), words, url);
    return b;
  };
  keep('PATCH /spaces/:id 400 (not a Drive folder)', await refuse('mgr', `/library/spaces/${ids.res}`, gdoc('1SampleNotAFolder'),
    /^Also in Drive takes the link of a Google Drive folder, and this is a Google Doc\. Open the folder in Drive and copy its address\.$/));
  await refuse('mgr', `/library/spaces/${ids.res}`, 'https://drive.google.com/drive/my-drive', /Google Drive folder/);
  await refuse('mgr', `/library/spaces/${ids.res}`, 'https://www.canva.com/design/DAFSampleAb/view', /Google Drive folder, and this is a Canva design/);
  await refuse('mgr', `/library/spaces/${ids.res}`, 'http://localhost/folders/1SampleDriveFolderAbCdEf', /not reachable|private|local/i);
  await refuse('mgr', `/library/spaces/${ids.res}`, 'javascript:alert(1)', /http/i);
  await refuse('viewer', `/library/spaces/${ids.res}`, DRIVE_FOLDER, /Only the managers/, 403);
  assert.deepEqual(await send('outsider', 'PATCH', `/library/spaces/${ids.res}`, { source_url: DRIVE_FOLDER }, 404), NOT_FOUND);

  // a folder: the space's managers set it; it shows on the folder row for those who can see the folder
  const folder = keep('PATCH /folders/:id (source_url)', await send('mgr', 'PATCH', `/library/folders/${ids.fContracts}`, { source_url: 'https://drive.google.com/drive/folders/1SampleContractsFldAb' }));
  assert.equal(folder.folder.source_url, 'https://drive.google.com/drive/folders/1SampleContractsFldAb');
  await send('mgr', 'PATCH', `/library/folders/${ids.fBoard}`, { source_url: 'https://drive.google.com/drive/folders/1SampleBoardFolderAb' });
  const page = await get('viewer', `/library/spaces/${ids.res}`);
  assert.equal(page.folders.find((f) => f.id === ids.fContracts).source_url, 'https://drive.google.com/drive/folders/1SampleContractsFldAb');
  assert.ok(!page.folders.some((f) => f.id === ids.fBoard), 'the more private folder is not listed for them');
  assert.ok(!JSON.stringify(page).includes('1SampleBoardFolder'), 'nor its Drive folder');
  assert.equal((await get('adder', `/library/spaces/${ids.res}`)).folders.find((f) => f.id === ids.fBoard).source_url, 'https://drive.google.com/drive/folders/1SampleBoardFolderAb');
  assert.match(why(await send('adder', 'PATCH', `/library/folders/${ids.fBoard}`, { source_url: DRIVE_FOLDER }, 403)), /^Only the space's managers can set its Drive folder$/);
  assert.deepEqual(await send('viewer', 'PATCH', `/library/folders/${ids.fBoard}`, { source_url: DRIVE_FOLDER }, 404), NOT_FOUND);
  assert.match(why(await send('mgr', 'PATCH', `/library/folders/${ids.fContracts}`, { source_url: 'https://example.com/sample-folder' }, 400)), /Google Drive folder, and this is a Web link · example\.com/);
  // clearing it, with '' or null
  assert.equal((await send('mgr', 'PATCH', `/library/folders/${ids.fContracts}`, { source_url: '' })).folder.source_url, null);
  assert.equal((await send('mgr', 'PATCH', `/library/spaces/${ids.res}`, { source_url: null })).space.source_url, null);
  await send('mgr', 'PATCH', `/library/spaces/${ids.res}`, { source_url: DRIVE_FOLDER });
  // the history: that it changed, never the address
  const { rows } = await query(`SELECT action, detail FROM library_activity WHERE action IN ('SPACE_CHANGED', 'FOLDER_CHANGED') AND detail->'fields' ? 'source_url' ORDER BY id`);
  assert.deepEqual(rows.map((r) => [r.action, r.detail.drive_folder]), [
    ['SPACE_CHANGED', 'SET'], ['FOLDER_CHANGED', 'SET'], ['FOLDER_CHANGED', 'SET'], ['FOLDER_CHANGED', 'CLEARED'], ['SPACE_CHANGED', 'CLEARED'], ['SPACE_CHANGED', 'SET'],
  ]);
  assert.ok(!JSON.stringify(rows).includes('drive.google'));
});

// ---------------------------------------------------------------- the history, all of it

test('history: no Library history line holds an address', async (t) => {
  if (skip(t)) return;
  const { rows } = await query('SELECT action, detail::text AS detail FROM library_activity ORDER BY id');
  assert.ok(rows.length > 30);
  for (const r of rows) {
    assert.ok(!r.detail.includes('://'), `${r.action} ${r.detail}`);
    assert.ok(!/1SampleDriveFolder|1SampleContractsFld|Sample Agro"|MOU-2026/.test(r.detail), `${r.action} ${r.detail}`);
  }
});
