/**
 * WhatsApp chat sync (docs/WHATSAPP_CHAT_SYNC.md), Parts A and B, with
 * made-up people and numbers. No real WhatsApp message is sent or fetched and
 * no wa.me link is opened; the hand-made chat files are in fixtures/whatsapp.
 *
 *   1  off: nothing changes; the card's gates; the customer paragraph
 *   2  switching on: policy, paragraph published, keep-for; the public page
 *   3  numbers: one active entry, personal numbers, the policy before anything
 *      syncs, a new policy version, pause
 *   4  a chat file: preview, the name tick, save, chips, the day entry,
 *      the lead's clocks untouched, the same file again, a longer file,
 *      three identical messages, removed messages stay removed
 *   5  formats and refusals
 *   6  kinds
 *   7  hand-over: one number, two holders, messages before the first holder
 *   8  matching (the function Part C uses)
 *   9  who can read the words, recorded reads, masking
 *  10  filters, saved views, export, broadcasts, the source/campaign fix
 *  11  the report
 *  12  merge
 *  13  keep-for, erasure, own removal, audit
 *  14  deactivation, taking agreement back
 *  15  the WhatsApp number on leads and contacts
 *  16  switched off after use
 *  17  attendance: pause, remove and do-not-sync with no check-in
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, closePool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { getSettings, updateSetting } from '../src/services/settings.js';
import { chatSyncSettings, matchChatParty, runChatRetention } from '../src/services/sales/waChatSync.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => fs.readFileSync(path.join(here, 'fixtures', 'whatsapp', name), 'utf8');

let server;
let baseUrl;
let available = true;
const tokens = {};
const ids = {};

const call = async (method, p, { token, body, headers = {}, rawBody = null, contentType = 'application/json' } = {}) => {
  const res = await fetch(`${baseUrl}/api/taskflow${p}`, {
    method,
    headers: { 'content-type': contentType, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed, text };
};
const ok = (res, status = 200) => { assert.equal(res.status, status, JSON.stringify(res.body)); return res.body; };
const skip = (t) => { if (!available) { t.skip('no database'); return true; } return false; };
const TZ = 'Asia/Kolkata';
const dayOf = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const daysAgo = (n, hh = 10, mm = 0) => new Date(new Date(`${dayOf(new Date(Date.now() - n * 86400000))}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`));
/** An Android-style export line for a time, in India time. */
const lineFormat = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const line = (at, who, text) => {
  const p = Object.fromEntries(lineFormat.formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year}, ${p.hour}:${p.minute} - ${who}: ${text}`;
};
const chat = (rows) => `${rows.map(([at, who, text]) => line(at, who, text)).join('\n')}\n`;

async function salesPatch(fn) {
  const all = await getSettings();
  await updateSetting('crm', { ...all.crm, sales: fn(all.crm.sales) }, ids.admin);
}
const setChat = (patch) => salesPatch((s) => ({ ...s, whatsapp: { ...s.whatsapp, chatSync: { ...(s.whatsapp?.chatSync || {}), ...patch } } }));
const upload = (leadId, text, q, token, save = false) => call('POST', `/sales/leads/${leadId}/wa-chats/${save ? 'import' : 'preview'}?${new URLSearchParams(q)}`, { token, rawBody: text, contentType: 'text/plain' });
const lead = async (body, token = tokens.admin) => {
  const r = await call('POST', '/sales/leads', { token, body: { category: 'RETAILER', ...body } });
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
  return r.body.lead;
};
const policyVersion = async () => chatSyncSettings((await getSettings()).crm?.sales || {}).staffPolicy.version;
const switchOn = async (numberId, token) => ok(await call('POST', `/sales/my-whatsapp/numbers/${numberId}/on`, { token, body: { version: await policyVersion() } }));
const addNumber = async (body) => ok(await call('POST', '/sales/wa-chat/numbers', { token: tokens.admin, body }), 201).id;
const msgs = async (leadId) => (await query('SELECT * FROM crm_wa_chat_messages WHERE lead_id = $1 ORDER BY sent_at, id', [leadId])).rows;

before(async () => {
  assert.match(config.db.schema, /test/, 'refusing to run outside a test schema');
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('SAL', 'Sales', '#2a78d6', 1), ('FLD', 'Field', '#22aa55', 2)`);
  await query(`INSERT INTO workflow_statuses (name, slug, stage, color, position, is_default) VALUES ('To Do','to-do','todo','#3b82f6',1,TRUE), ('Done','done','done','#22c55e',2,FALSE)`);
  ids.sales = (await query(`SELECT id FROM departments WHERE key = 'SAL'`)).rows[0].id;
  ids.field = (await query(`SELECT id FROM departments WHERE key = 'FLD'`)).rows[0].id;
  const password = await hashPassword('Password123!');
  for (const [key, name, role, dept, extra] of [
    ['admin', 'Admin Sample', 'admin', 'sales', []],
    ['setter', 'Setter Sample', 'member', 'sales', ['crm.settings']],
    ['mona', 'Mona Sample', 'member', 'sales', []],
    ['ravi', 'Ravi Sample', 'member', 'sales', []],
    ['mila', 'Mila Sample', 'manager', 'sales', []],
    ['tara', 'Tara Sample', 'manager', 'field', []],
    ['vera', 'Vera Sample', 'viewer', 'sales', []],
    ['kiran', 'Kiran Sample', 'member', 'field', []],
  ]) {
    const { rows } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password, extra_permissions, phone)
       VALUES ($1,$2,$3,$4,$5,FALSE,$6,$7) RETURNING id`,
      [name, `wc-${key}@example.com`, password, role, ids[dept], extra, key === 'mona' ? '9800090001' : null],
    );
    ids[key] = rows[0].id;
  }
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  for (const key of ['admin', 'setter', 'mona', 'ravi', 'mila', 'tara', 'vera', 'kiran']) {
    tokens[key] = (await call('POST', '/auth/login', { body: { email: `wc-${key}@example.com`, password: 'Password123!' } })).body.token;
  }
  // made-up leads
  ids.asha = (await lead({ contact_name: 'Asha Sample', phone: '9800011001', owner_user_id: ids.mona, department_id: ids.sales })).id;
  ids.bhanu = (await lead({ contact_name: 'Bhanu Sample', phone: '9800011002', owner_user_id: ids.mona, department_id: ids.sales })).id;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

// ---------------------------------------------------------------- 1

test('1: off: no chat pages, gates on the switch, and the customer paragraph changes nothing until used', async (t) => {
  if (skip(t)) return;
  assert.deepEqual(ok(await call('GET', '/sales/my-whatsapp', { token: tokens.mona })), { enabled: false });
  assert.deepEqual(ok(await call('GET', `/sales/leads/${ids.asha}/wa-chats`, { token: tokens.mona })), { enabled: false });
  const pre = await upload(ids.asha, chat([[daysAgo(1), 'Asha Sample', 'Hi']]), { number_id: 1 }, tokens.mona);
  assert.equal(pre.status, 409);
  assert.equal(pre.body.details.code, 'CHAT_SYNC_OFF');
  // a chat filter while off: no leads, and why
  const list = ok(await call('GET', `/sales/leads?view=all&wa_chat_state=any`, { token: tokens.mona }));
  assert.equal(list.total, 0);
  assert.match(list.chat_filter_off, /switched off/);
  // the card is for crm.settings; switching on is refused with what is missing
  assert.equal((await call('GET', '/sales/wa-chat/settings', { token: tokens.vera })).status, 403);
  const card = ok(await call('GET', '/sales/wa-chat/settings', { token: tokens.setter }));
  assert.equal(card.settings.enabled, false);
  assert.equal(card.blockers.length, 3);
  assert.ok(card.suggested.staff_policy.en.includes('13 days'));
  const refused = await call('PUT', '/sales/settings', { token: tokens.setter, body: { whatsapp: { chatSync: { enabled: true } } } });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.details.code, 'CHAT_SYNC_BLOCKED');
  // the lead page's existing parts are unchanged
  const page = ok(await call('GET', `/sales/leads/${ids.asha}`, { token: tokens.mona }));
  assert.ok(Array.isArray(page.whatsapp_messages ?? page.messages ?? []));
  // the notice: publish it, then save an empty WhatsApp paragraph: no "differs"
  ok(await call('PUT', '/sales/calling/setup', { token: tokens.admin, body: {
    companyName: 'Sample Agro', privacyNotice: { legalName: 'Sample Agro Pvt Ltd', address: '1 Sample Road', contactName: 'Sample Officer', contactEmail: 'privacy@example.com' },
  } }));
  ok(await call('POST', '/sales/calling/notice/publish', { token: tokens.admin }));
  const saved = ok(await call('PUT', '/sales/calling/setup', { token: tokens.admin, body: { privacyNotice: { whatsapp: { en: '', hi: '' } } } }));
  assert.equal(saved.notice_draft_changed, false);
  const pub = await call('GET', '/s/privacy');
  assert.equal(pub.status, 200);
  assert.doesNotMatch(pub.text, /WhatsApp/);
});

// ---------------------------------------------------------------- 2

test('2: switching on needs the policy, the published paragraph and keep-for; the public page shows the paragraph only while on', async (t) => {
  if (skip(t)) return;
  const v1 = await policyVersion();
  ok(await call('PUT', '/sales/settings', { token: tokens.setter, body: { whatsapp: { chatSync: { staffPolicy: { en: 'Sample staff WhatsApp policy, kept {chat_keep_months} months.', hi: 'नमूना नीति' } } } } }));
  assert.equal(await policyVersion(), v1 + 1, 'new words make a new version');
  ok(await call('PUT', '/sales/settings', { token: tokens.setter, body: { whatsapp: { chatSync: { staffPolicy: { en: 'Sample staff WhatsApp policy, kept {chat_keep_months} months.', hi: 'नमूना नीति' } } } } }));
  assert.equal(await policyVersion(), v1 + 1, 'the same words keep the version');
  // the paragraph saved, not yet published: still blocked
  ok(await call('PUT', '/sales/calling/setup', { token: tokens.admin, body: { privacyNotice: { whatsapp: { en: 'Sample paragraph: chats with our salespeople are kept {chat_keep_months} months.', hi: 'नमूना अनुच्छेद' } } } }));
  let card = ok(await call('GET', '/sales/wa-chat/settings', { token: tokens.setter }));
  assert.equal(card.blockers.length, 2);
  const draft = ok(await call('GET', '/sales/calling/setup', { token: tokens.admin }));
  assert.equal(draft.notice_draft_changed, true);
  ok(await call('POST', '/sales/calling/notice/publish', { token: tokens.admin }));
  // published, chat sync still off: the public page has no paragraph
  assert.doesNotMatch((await call('GET', '/s/privacy')).text, /Sample paragraph/);
  card = ok(await call('GET', '/sales/wa-chat/settings', { token: tokens.setter }));
  assert.deepEqual(card.blockers, ['how long chats are kept']);
  ok(await call('PUT', '/sales/settings', { token: tokens.setter, body: { whatsapp: { chatSync: { keepMonths: 120, enabled: true } } } }));
  const page = (await call('GET', '/s/privacy')).text;
  assert.match(page, /Sample paragraph: chats with our salespeople are kept 120 months\./);
  // after "What we keep", before the next heading
  assert.ok(page.indexOf('Sample paragraph') > page.indexOf('What we keep'));
  // once on, keep-for cannot be emptied
  assert.equal((await call('PUT', '/sales/settings', { token: tokens.setter, body: { whatsapp: { chatSync: { keepMonths: null } } } })).status, 409);
});

// ---------------------------------------------------------------- 3

test('3: numbers: one active entry, personal numbers only when allowed and never given ids, nothing before the policy is ticked, pause', async (t) => {
  if (skip(t)) return;
  ids.monaNo = await addNumber({ number: '98000 90001', label: 'Mona work', user_id: ids.mona, business_app: true, from_date: dayOf(daysAgo(400)) });
  const dup = await call('POST', '/sales/wa-chat/numbers', { token: tokens.admin, body: { number: '+919800090001', user_id: ids.ravi } });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.details.code, 'NUMBER_TAKEN');
  const personal = await call('POST', '/sales/wa-chat/numbers', { token: tokens.admin, body: { number: '9800090003', kind: 'PERSONAL', user_id: ids.ravi } });
  assert.equal(personal.status, 409);
  assert.equal(personal.body.details.code, 'PERSONAL_NOT_ALLOWED');
  ok(await call('PUT', '/sales/settings', { token: tokens.setter, body: { whatsapp: { chatSync: { allowPersonal: true } } } }));
  ids.raviPersonal = await addNumber({ number: '9800090003', kind: 'PERSONAL', user_id: ids.ravi, label: 'Ravi own', from_date: dayOf(daysAgo(400)) });
  const ids2 = await call('POST', `/sales/wa-chat/numbers/${ids.raviPersonal}/official`, { token: tokens.admin, body: { phone_number_id: '55501', waba_id: '55502', connected_at: new Date().toISOString() } });
  assert.equal(ids2.status, 409);
  assert.equal(ids2.body.details.code, 'PERSONAL_NO_IDS');
  // the numbers page: states, never words; a personal number masked for an administrator without the admin role
  const page = ok(await call('GET', '/sales/wa-chat/numbers', { token: tokens.setter }));
  const shownMona = page.numbers.find((n) => n.id === ids.monaNo);
  assert.equal(shownMona.state_label, 'waiting for the person');
  assert.equal(page.numbers.find((n) => n.id === ids.raviPersonal).number, '…0003');
  assert.equal(ok(await call('GET', '/sales/wa-chat/numbers', { token: tokens.admin })).numbers.find((n) => n.id === ids.raviPersonal).number, '9800090003');
  assert.equal((await call('GET', '/sales/wa-chat/numbers', { token: tokens.mona })).status, 403);
  // the suggestion is the person's profile phone
  assert.deepEqual(ok(await call('GET', `/sales/wa-chat/numbers/suggestions?user_id=${ids.mona}`, { token: tokens.setter })).suggestions, ['9800090001']);

  // nothing syncs before the policy is ticked
  const text = chat([[daysAgo(2), 'Asha Sample', 'Hello']]);
  const early = await upload(ids.asha, text, { number_id: ids.monaNo, own_name: 'Mona Sample', name_ticked: 1 }, tokens.mona);
  assert.equal(early.status, 409);
  assert.equal(early.body.details.code, 'NUMBER_NOT_ON');
  const wrong = await call('POST', `/sales/my-whatsapp/numbers/${ids.monaNo}/on`, { token: tokens.mona, body: { version: 999 } });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.body.details.code, 'POLICY_CHANGED');
  assert.equal((await call('POST', `/sales/my-whatsapp/numbers/${ids.monaNo}/on`, { token: tokens.ravi, body: { version: await policyVersion() } })).status, 404, 'only the holder');
  const mine = await switchOn(ids.monaNo, tokens.mona);
  assert.equal(mine.policy.acknowledged, true);
  assert.equal(mine.policy.en, 'Sample staff WhatsApp policy, kept 120 months.');
  assert.equal(mine.numbers[0].state_label, 'on');
  // a new policy version stops storing until ticked again
  ok(await call('PUT', '/sales/settings', { token: tokens.setter, body: { whatsapp: { chatSync: { staffPolicy: { en: 'Sample staff WhatsApp policy v3, kept {chat_keep_months} months.' } } } } }));
  assert.equal((await upload(ids.asha, text, { number_id: ids.monaNo, own_name: 'Mona Sample', name_ticked: 1 }, tokens.mona)).body.details.code, 'NUMBER_NOT_ON');
  assert.equal(ok(await call('GET', '/sales/my-whatsapp', { token: tokens.mona })).numbers[0].state_label, 'waiting for the person (new policy)');
  await switchOn(ids.monaNo, tokens.mona);
  // pause, then on again
  ok(await call('POST', `/sales/my-whatsapp/numbers/${ids.monaNo}/pause`, { token: tokens.mona }));
  assert.equal((await upload(ids.asha, text, { number_id: ids.monaNo, own_name: 'Mona Sample', name_ticked: 1 }, tokens.mona)).body.details.code, 'NUMBER_NOT_ON');
  await switchOn(ids.monaNo, tokens.mona);
  const audit = (await query(`SELECT action, summary FROM crm_audit_events WHERE entity_type = 'WA_STAFF_NUMBER' ORDER BY id`)).rows;
  assert.ok(audit.some((a) => a.action === 'WA_NUMBER_ADDED') && audit.some((a) => a.action === 'WA_NUMBER_SWITCHED_ON') && audit.some((a) => a.action === 'WA_NUMBER_PAUSED'));
  for (const a of audit) assert.doesNotMatch(a.summary, /9800090001|98000 90001/, 'a staff number only as its last four digits');
});

// ---------------------------------------------------------------- 4

test('4: a chat file: preview, the name tick, save; chips and one day entry; the clocks untouched; repeats add only what is new', async (t) => {
  if (skip(t)) return;
  const a1 = daysAgo(3, 10, 0);
  const rows = [[a1, 'Asha Sample', 'Namaste'], [new Date(a1.getTime() + 60000), 'Mona Sample', 'Hello Asha'],
    [new Date(a1.getTime() + 120000), 'Asha Sample', 'ok'], [new Date(a1.getTime() + 120000), 'Asha Sample', 'ok'], [new Date(a1.getTime() + 120000), 'Asha Sample', 'ok']];
  const short = chat(rows);
  let p = ok(await upload(ids.asha, short, { number_id: ids.monaNo, file_name: 'WhatsApp Chat with Asha Sample.txt' }, tokens.mona));
  assert.equal(p.needs.own_name, true);
  assert.deepEqual(p.senders, ['Asha Sample', 'Mona Sample']);
  p = ok(await upload(ids.asha, short, { number_id: ids.monaNo, own_name: 'Mona Sample' }, tokens.mona));
  assert.equal(p.needs.name_tick, true);
  assert.equal(p.other.name, 'Asha Sample');
  assert.equal(p.lead.phone, '…1001');
  assert.equal((await upload(ids.asha, short, { number_id: ids.monaNo, own_name: 'Mona Sample' }, tokens.mona, true)).status, 400, 'no save without the tick');
  p = ok(await upload(ids.asha, short, { number_id: ids.monaNo, own_name: 'Mona Sample', name_ticked: 1 }, tokens.mona));
  assert.deepEqual(p.counts, { messages: 5, new: 5, already: 0, removed_before: 0, too_old: 0, blocked: 0 });
  const before = (await query('SELECT last_contacted_at, last_activity_at, first_response_at, status FROM crm_leads WHERE id = $1', [ids.asha])).rows[0];
  const saved = ok(await upload(ids.asha, short, { number_id: ids.monaNo, own_name: 'Mona Sample', name_ticked: 1, file_name: 'WhatsApp Chat with Asha Sample.txt' }, tokens.mona, true), 201);
  assert.deepEqual(saved.counts, p.counts, 'the preview counts are what is saved');
  // three identical "ok" in one minute stay three
  assert.equal((await msgs(ids.asha)).filter((m) => m.body === 'ok').length, 3);
  // history changes nothing on the lead
  const after1 = (await query('SELECT last_contacted_at, last_activity_at, first_response_at, status FROM crm_leads WHERE id = $1', [ids.asha])).rows[0];
  assert.deepEqual(after1, before);
  // the import record: who, file, fingerprint, the name ticked, counts
  const imp = (await query('SELECT * FROM crm_wa_chat_imports WHERE lead_id = $1', [ids.asha])).rows[0];
  assert.equal(imp.user_id, ids.mona);
  assert.equal(imp.other_name, 'Asha Sample');
  assert.equal(imp.name_ticked, true);
  assert.equal(imp.fingerprint.length, 64);
  assert.equal(imp.counts.new, 5);
  // the lead: chips, messages, one day entry with no words
  const view = ok(await call('GET', `/sales/leads/${ids.asha}/wa-chats`, { token: tokens.mona }));
  assert.equal(view.messages.length, 5);
  assert.equal(view.messages[0].body, 'ok');
  assert.equal(view.chips.length, 1);
  assert.equal(view.chips[0].user_name, 'Mona Sample');
  assert.equal(view.chips[0].staff_number.label, 'Mona work');
  assert.equal(view.chips[0].last_from, 'them');
  assert.equal(view.whatsapp_link, 'https://wa.me/919800011001');
  assert.ok(ok(await call('GET', `/sales/leads/${ids.asha}`, { token: tokens.mona })).timeline.some((a) => a.type === 'WHATSAPP_SYNC'), 'the day entry is on the timeline while on');
  const entries = (await query(`SELECT * FROM crm_lead_activities WHERE lead_id = $1 AND type = 'WHATSAPP_SYNC'`, [ids.asha])).rows;
  assert.equal(entries.length, 1);
  assert.equal(entries[0].subject, '5 WhatsApp messages with Asha Sample: 4 received, 1 sent');
  assert.equal(entries[0].direction, 'INTERNAL');
  assert.equal(entries[0].actor_id, null);
  assert.equal(entries[0].body, null);
  // the same file again: nothing new
  const again = ok(await upload(ids.asha, short, { number_id: ids.monaNo, own_name: 'Mona Sample', name_ticked: 1 }, tokens.mona, true), 201);
  assert.equal(again.counts.new, 0);
  assert.equal(again.counts.already, 5);
  // a longer file after a shorter one: only what is new; the day entry's count rises
  const longer = chat([...rows, [new Date(a1.getTime() + 180000), 'Mona Sample', 'Sending the form']]);
  assert.equal(ok(await upload(ids.asha, longer, { number_id: ids.monaNo, own_name: 'Mona Sample', name_ticked: 1 }, tokens.mona, true), 201).counts.new, 1);
  assert.equal((await query(`SELECT subject FROM crm_lead_activities WHERE lead_id = $1 AND type = 'WHATSAPP_SYNC'`, [ids.asha])).rows[0].subject, '6 WhatsApp messages with Asha Sample: 4 received, 2 sent');
  // removed messages do not come back
  ok(await call('POST', '/sales/my-whatsapp/remove', { token: tokens.mona, body: { message_ids: [(await msgs(ids.asha)).find((m) => m.body === 'Namaste').id] } }));
  const back = ok(await upload(ids.asha, longer, { number_id: ids.monaNo, own_name: 'Mona Sample', name_ticked: 1 }, tokens.mona, true), 201);
  assert.equal(back.counts.new, 0);
  assert.equal(back.counts.removed_before, 1);
  const removed = (await query('SELECT body, other_name, removed_at FROM crm_wa_chat_messages WHERE lead_id = $1 AND removed_at IS NOT NULL', [ids.asha])).rows;
  assert.equal(removed.length, 1);
  assert.equal(removed[0].body, null);
  assert.equal(removed[0].other_name, null);
  // "Show earlier": 100 at a time with a cursor
  assert.equal(view.next_before, null);
  // the agents report counts no WHATSAPP_SYNC entry (they have no actor)
  assert.equal((await query(`SELECT COUNT(*)::int AS n FROM crm_lead_activities WHERE type = 'WHATSAPP_SYNC' AND actor_id IS NOT NULL`)).rows[0].n, 0);
});

// ---------------------------------------------------------------- 5

test('5: formats read tolerantly; groups, other files, zips, the wrong number, no number, do-not-sync, the future and limits are refused', async (t) => {
  if (skip(t)) return;
  // a lead the fixtures' dates fit: Ravi Sample writes to "Asha Sample"; read by a lead with two numbers
  ids.chitra = (await lead({ contact_name: 'Chitra Sample', phone: '9800011003', whatsapp_phone: '9800011033', owner_user_id: ids.mona })).id;
  const q = { number_id: ids.monaNo, own_name: 'Ravi Sample', name_ticked: 1, number_choice: 'whatsapp' };
  for (const [file, n, dayFirst] of [['android-en-12h.txt', 5, true], ['iphone-en.txt', 5, true], ['android-month-first.txt', 3, false], ['android-dots-24h.txt', 3, true], ['android-hindi.txt', 2, true]]) {
    const p = ok(await upload(ids.chitra, fixture(file), q, tokens.mona));
    assert.equal(p.counts.messages, n, file);
    assert.equal(p.day_first, dayFirst, file);
  }
  const android = ok(await upload(ids.chitra, fixture('android-en-12h.txt'), q, tokens.mona));
  assert.equal(new Date(android.first_at).toISOString(), '2026-11-14T04:32:00.000Z', '10:02 am India time');
  assert.equal(android.time_zone, 'Asia/Kolkata');
  assert.deepEqual(android.not_stored, { call: 1, system: 1, other: 0 });
  assert.equal(android.last[2].body, 'हाँ, भेज दीजिए 🙏');
  assert.equal(android.first[1].body, 'Yes, we have it.\nThe kit costs ₹500 and the report comes in a week.');
  // the preview's first and last messages carry their times
  for (const m of [...android.first, ...android.last]) assert.ok(!Number.isNaN(Date.parse(m.sent_at)), JSON.stringify(m));
  assert.equal(ok(await upload(ids.chitra, fixture('iphone-en.txt'), q, tokens.mona)).format, 'IPHONE');
  // a lead with two numbers: which one the chat was with
  assert.equal(ok(await upload(ids.chitra, fixture('iphone-en.txt'), { ...q, number_choice: '' }, tokens.mona)).needs.number_choice, true);
  // refusals, each with what to do next
  const refused = async (text, code, query2 = q, leadId = ids.chitra) => {
    const r = await upload(leadId, text, query2, tokens.mona);
    assert.equal(r.body?.details?.code ?? r.body?.code, code, `${code}: ${JSON.stringify(r.body)}`);
    return r;
  };
  await refused(fixture('group.txt'), 'GROUP');
  await refused(fixture('group-two-writers.txt'), 'GROUP');
  assert.match((await refused(fixture('not-an-export.txt'), 'NOT_EXPORT')).body.error, /Export chat/);
  const zip = await call('POST', `/sales/leads/${ids.chitra}/wa-chats/preview?number_id=${ids.monaNo}`, { token: tokens.mona, rawBody: 'PK\u0003\u0004rest', contentType: 'application/zip' });
  assert.equal(zip.status, 415);
  assert.equal(zip.body.code, 'ZIP');
  const zipAsText = await upload(ids.chitra, 'PK\u0003\u0004rest', q, tokens.mona);
  assert.equal(zipAsText.status, 415);
  // the other sender is a number that is not this lead's
  const wrongNo = await refused(chat([[daysAgo(2), '+91 98765 43210', 'Hello'], [daysAgo(2, 11), 'Ravi Sample', 'Hi']]), 'WRONG_NUMBER');
  assert.equal(wrongNo.body.error, 'This chat is with …3210, not this lead.');
  // the other sender is this lead's number: no tick needed
  const right = ok(await upload(ids.chitra, chat([[daysAgo(2), '+91 98000 11003', 'Hello'], [daysAgo(2, 11), 'Ravi Sample', 'Hi']]), { number_id: ids.monaNo, own_name: 'Ravi Sample' }, tokens.mona));
  assert.deepEqual(right.needs, {});
  assert.deepEqual(right.other, { number: '…1003' });
  // a lead with no number cannot take a chat that shows a name
  // (the New lead form asks for one; leads that came in by email have none)
  ids.noNumber = (await lead({ contact_name: 'Noor Sample', phone: '9800099901', email: 'noor@example.com', owner_user_id: ids.mona })).id;
  ok(await call('PATCH', `/sales/leads/${ids.noNumber}`, { token: tokens.admin, body: { phone: null } }));
  await refused(chat([[daysAgo(2), 'Noor Sample', 'Hello'], [daysAgo(2, 11), 'Mona Sample', 'Hi']]), 'NO_NUMBER', { number_id: ids.monaNo, own_name: 'Mona Sample' }, ids.noNumber);
  // a message more than a day ahead
  await refused(chat([[new Date(Date.now() + 3 * 86400000), 'Chitra Sample', 'From the future']]), 'FUTURE');
  // limits: 5 MB, 50,000 messages, 65,536 characters
  const start = daysAgo(30).getTime();
  const many = Array.from({ length: 50001 }, (_, i) => line(new Date(start + i * 1000), i % 2 ? 'Ravi Sample' : 'Chitra Sample', 'm')).join('\n');
  const big = await upload(ids.chitra, 'x'.repeat(5 * 1024 * 1024 + 10), q, tokens.mona);
  assert.equal(big.status, 413);
  assert.equal(big.body.code, 'TOO_BIG');
  await refused(many, 'TOO_MANY');
  await refused(chat([[daysAgo(2), 'Chitra Sample', 'y'.repeat(65537)]]), 'TOO_LONG');
  // do-not-sync wins
  ok(await call('POST', '/sales/my-whatsapp/do-not-sync', { token: tokens.mona, body: { number: '9800011033' } }), 201);
  await refused(fixture('iphone-en.txt'), 'DO_NOT_SYNC');
  // thirty files an hour
  await query('INSERT INTO crm_wa_chat_rate (user_id) SELECT $1 FROM generate_series(1, 30)', [ids.mona]);
  const rate = await upload(ids.chitra, fixture('iphone-en.txt'), { ...q, number_choice: 'phone' }, tokens.mona);
  assert.equal(rate.status, 429);
  await query('DELETE FROM crm_wa_chat_rate WHERE user_id = $1', [ids.mona]);
  // someone who cannot work the lead cannot add a chat to it
  assert.equal((await upload(ids.chitra, fixture('iphone-en.txt'), q, tokens.ravi)).status, 403);
});

// ---------------------------------------------------------------- 6

test('6: kinds: words for text; kind and file name for media; kind only for a contact card or a location; calls, view-once, polls and system lines not stored', async (t) => {
  if (skip(t)) return;
  const saved = ok(await upload(ids.chitra, fixture('kinds.txt'), { number_id: ids.monaNo, own_name: 'Ravi Sample', name_ticked: 1, number_choice: 'phone' }, tokens.mona, true), 201);
  assert.equal(saved.counts.new, 9);
  assert.deepEqual(saved.not_stored, { call: 1, system: 1, other: 2 });
  const rows = await msgs(ids.chitra);
  const by = (k) => rows.filter((m) => m.kind === k);
  assert.equal(by('CONTACT').length, 1);
  assert.equal(by('CONTACT')[0].body, null);
  assert.equal(by('CONTACT')[0].file_name, null, 'no name from the card');
  assert.equal(by('LOCATION')[0].body, null, 'no place');
  assert.equal(by('IMAGE')[0].file_name, 'IMG-20261114-WA0003.jpg');
  assert.equal(by('IMAGE')[0].body, 'The field photo');
  assert.equal(by('DOCUMENT')[0].file_name, 'Report.pdf');
  assert.equal(by('AUDIO').length, 1);
  assert.equal(by('STICKER').length, 1);
  const deleted = rows.find((m) => m.deleted_at);
  assert.equal(deleted.body, null);
  const edited = rows.find((m) => m.edited_at);
  assert.equal(edited.body, 'See you tomorrow');
  assert.ok(!rows.some((m) => /POLL|null|Missed|changed to/.test(m.body || '')));
});

// ---------------------------------------------------------------- 7

test('7: hand-over: a file across the date gives two chips for one number; messages before the first holder are an earlier holder\'s', async (t) => {
  if (skip(t)) return;
  ids.devNo = await addNumber({ number: '9800090002', label: 'Desk phone', user_id: ids.mona, from_date: dayOf(daysAgo(20)) });
  await switchOn(ids.devNo, tokens.mona);
  const early = await call('POST', `/sales/wa-chat/numbers/${ids.devNo}/hand-over`, { token: tokens.admin, body: { user_id: ids.ravi, from_date: dayOf(daysAgo(25)) } });
  assert.equal(early.status, 400, 'not before the current holder began');
  ok(await call('POST', `/sales/wa-chat/numbers/${ids.devNo}/hand-over`, { token: tokens.admin, body: { user_id: ids.ravi, from_date: dayOf(daysAgo(5)) } }));
  // waiting for the new person: nothing stored in between
  ids.dev = (await lead({ contact_name: 'Dev Sample', phone: '9800011004', owner_user_id: ids.ravi })).id;
  const text = chat([[daysAgo(24), 'Dev Sample', 'Before anyone'], [daysAgo(10), 'Dev Sample', 'To Mona'], [daysAgo(10, 11), 'Desk Sample', 'Mona answers'],
    [daysAgo(2), 'Dev Sample', 'To Ravi'], [daysAgo(2, 11), 'Desk Sample', 'Ravi answers']]);
  const q = { number_id: ids.devNo, own_name: 'Desk Sample', name_ticked: 1 };
  assert.equal((await upload(ids.dev, text, q, tokens.ravi)).body.details.code, 'NUMBER_NOT_ON');
  assert.equal((await upload(ids.dev, text, q, tokens.mona)).status, 403, 'the earlier holder no longer holds it, and cannot work this lead');
  await switchOn(ids.devNo, tokens.ravi);
  ok(await upload(ids.dev, text, q, tokens.ravi, true), 201);
  const rows = await msgs(ids.dev);
  assert.deepEqual(rows.map((m) => m.user_id), [null, ids.mona, ids.mona, ids.ravi, ids.ravi]);
  const view = ok(await call('GET', `/sales/leads/${ids.dev}/wa-chats`, { token: tokens.ravi }));
  const chips = view.chips.filter((c) => c.staff_number.id === ids.devNo);
  assert.equal(chips.length, 3, 'Mona, Ravi and an earlier holder');
  assert.ok(view.messages.find((m) => m.earlier_holder).readable, 'the owner reads an earlier holder\'s messages');
  for (const who of ['mona', 'ravi']) {
    const found = ok(await call('GET', `/sales/leads?view=all&wa_chat_user=${ids[who]}`, { token: tokens.admin }));
    assert.ok(found.leads.some((l) => l.id === ids.dev), who);
  }
  // each sees their own on "My WhatsApp"; the earlier holder's are on nobody's
  const monaMine = ok(await call('GET', '/sales/my-whatsapp', { token: tokens.mona })).attributed.find((a) => a.lead_id === ids.dev);
  assert.equal(monaMine.messages, 2);
  assert.equal(ok(await call('GET', '/sales/my-whatsapp', { token: tokens.ravi })).attributed.find((a) => a.lead_id === ids.dev).messages, 2);
  // a personal number cannot be handed over
  assert.equal((await call('POST', `/sales/wa-chat/numbers/${ids.raviPersonal}/hand-over`, { token: tokens.admin, body: { user_id: ids.mona } })).body.details.code, 'PERSONAL_NO_HANDOVER');
});

// ---------------------------------------------------------------- 8

test('8: matching: contact only, lead only, both; after conversion; the WhatsApp number; shared numbers; a lead the person may not see', async (t) => {
  if (skip(t)) return;
  const mona = (await query('SELECT * FROM users WHERE id = $1', [ids.mona])).rows[0];
  assert.equal(await matchChatParty(null, '919899999999', mona), null, 'no match');
  // lead only, by its main number; by its WhatsApp number
  assert.equal((await matchChatParty(null, '919800011003', mona)).leadId, ids.chitra);
  const byWa = await matchChatParty(null, '919800011033', mona);
  assert.equal(byWa.leadId, ids.chitra);
  assert.equal(byWa.matchedVia, 'LEAD_WHATSAPP');
  // two leads share a number (different names: the same number and name cannot be added twice): the main number first, then open, then newest
  const older = (await lead({ contact_name: 'Esha Sample', phone: '9800011005', owner_user_id: ids.mona })).id;
  const newer = (await lead({ contact_name: 'Esha Sample (shop)', phone: '9800011005', owner_user_id: ids.mona })).id;
  const waOnly = (await lead({ contact_name: 'Esha Other', phone: '9800011099', whatsapp_phone: '9800011005', owner_user_id: ids.mona })).id;
  assert.equal((await matchChatParty(null, '919800011005', mona)).leadId, newer);
  await query(`UPDATE crm_leads SET status = 'DISQUALIFIED' WHERE id = $1`, [newer]);
  assert.equal((await matchChatParty(null, '919800011005', mona)).leadId, older);
  assert.notEqual((await matchChatParty(null, '919800011005', mona)).leadId, waOnly);
  // contact only
  const { rows: acc } = await query(`INSERT INTO accounts (name, owner_user_id) VALUES ('Sample Agro Traders', $1) RETURNING id`, [ids.mona]);
  ids.account = acc[0].id;
  const contact = ok(await call('POST', `/accounts/${ids.account}/contacts`, { token: tokens.admin, body: { full_name: 'Farid Sample', whatsapp: '+91 98000 11006' } }), 201).contact;
  assert.equal(contact.whatsapp_normalized, '919800011006');
  const c = await matchChatParty(null, '919800011006', mona);
  assert.equal(c.leadId, null);
  assert.equal(c.contactId, contact.id);
  assert.equal(c.accountId, ids.account);
  // the contact's WhatsApp number changed after the migration: the new one matches, the old one no longer does
  ok(await call('PATCH', `/accounts/${ids.account}/contacts/${contact.id}`, { token: tokens.admin, body: { whatsapp: '9800011016' } }));
  assert.equal(await matchChatParty(null, '919800011006', mona), null);
  assert.equal((await matchChatParty(null, '919800011016', mona)).contactId, contact.id);
  // both: convert a lead, then match: the lead and the contact it made
  ids.gita = (await lead({ contact_name: 'Gita Sample', organization_name: 'Gita Sample Agro', phone: '9800011008', whatsapp_phone: '9800011088', owner_user_id: ids.mona })).id;
  const conv = ok(await call('POST', `/sales/leads/${ids.gita}/convert`, { token: tokens.admin, body: {} }), 201);
  const both = await matchChatParty(null, '919800011008', mona);
  assert.equal(both.leadId, ids.gita);
  assert.equal(both.contactId, conv.contactId);
  const madeContact = (await query('SELECT whatsapp, whatsapp_normalized FROM account_contacts WHERE id = $1', [conv.contactId])).rows[0];
  assert.deepEqual(madeContact, { whatsapp: '9800011088', whatsapp_normalized: '919800011088' }, 'conversion copies the WhatsApp number');
  // a lead the person may not see, once record-level access is on
  ids.hidden = (await lead({ contact_name: 'Hari Sample', phone: '9800011010', owner_user_id: ids.kiran, department_id: ids.field })).id;
  assert.equal((await matchChatParty(null, '919800011010', mona)).leadId, ids.hidden, 'while record-level access is off, every lead');
  await salesPatch((s) => ({ ...s, visibility: { ...s.visibility, enforced: true, agents: 'OWN' } }));
  assert.equal(await matchChatParty(null, '919800011010', mona), null);
  await salesPatch((s) => ({ ...s, visibility: { ...s.visibility, enforced: false } }));
  // the migration's fill: only empty values, normalizePhone's rule
  await query(`INSERT INTO account_contacts (account_id, full_name, whatsapp) VALUES ($1, 'Old Sample', '0 98000 11077'), ($1, 'Short Sample', '123')`, [ids.account]);
  const sql = fs.readFileSync(path.join(here, '..', 'src', 'db', 'migrations', '049_whatsapp_chat_sync.sql'), 'utf8');
  await query(sql.slice(sql.indexOf('UPDATE account_contacts c')));
  const filled = (await query(`SELECT full_name, whatsapp_normalized FROM account_contacts WHERE full_name IN ('Old Sample', 'Short Sample', 'Farid Sample') ORDER BY full_name`)).rows;
  assert.deepEqual(filled, [{ full_name: 'Farid Sample', whatsapp_normalized: '919800011016' }, { full_name: 'Old Sample', whatsapp_normalized: '919800011077' }, { full_name: 'Short Sample', whatsapp_normalized: null }]);
  // conversion stamps the organization, contact and deal onto synced messages
  ok(await upload(ids.gita, chat([[daysAgo(1), 'Gita Sample', 'After conversion']]), { number_id: ids.monaNo, own_name: '', name_ticked: 1, number_choice: 'phone' }, tokens.mona, true), 201);
  const gm = (await msgs(ids.gita))[0];
  assert.equal(gm.contact_id, conv.contactId);
  assert.equal(gm.account_id, conv.accountId);
});

// ---------------------------------------------------------------- 9

test('9: who can read the words: the salesperson, the owner, full view and the admin role, team managers for their departments; reads recorded; personal numbers masked', async (t) => {
  if (skip(t)) return;
  // Dev's chats are attributed to Mona and Ravi; Ravi owns the lead (Sales)
  const read = async (who) => ok(await call('GET', `/sales/leads/${ids.dev}/wa-chats`, { token: tokens[who] })).messages;
  const monaMsg = (list) => list.find((m) => m.user_id === ids.mona && m.direction === 'INBOUND');
  assert.equal(monaMsg(await read('mona')).body, 'To Mona', 'the salesperson');
  assert.equal(monaMsg(await read('ravi')).body, 'To Mona', 'the owner');
  assert.equal(monaMsg(await read('admin')).body, 'To Mona', 'the admin role');
  assert.equal(monaMsg(await read('mila')).body, 'To Mona', 'a Sales manager');
  const tara = monaMsg(await read('tara'));
  assert.equal(tara.readable, false, 'a manager of another department');
  assert.equal(tara.body, null);
  assert.equal(tara.user_name, 'Mona Sample', 'but sees the person and the time');
  assert.equal(monaMsg(await read('setter')).body, null, 'crm.settings alone does not open chat text');
  assert.equal(monaMsg(await read('vera')).body, null);
  // Mona cannot read Ravi's half: she is not the owner
  assert.equal((await read('mona')).find((m) => m.user_id === ids.ravi && m.direction === 'INBOUND').body, null);
  // a granted department opens it
  await query('INSERT INTO attendance_team_access (manager_id, department_id) VALUES ($1, $2)', [ids.tara, ids.sales]);
  assert.equal(monaMsg(await read('tara')).body, 'To Mona');
  // full CRM view
  await query(`UPDATE users SET extra_permissions = '{crm.view.all}' WHERE id = $1`, [ids.vera]);
  assert.equal(monaMsg(await read('vera')).body, 'To Mona');
  await query(`UPDATE users SET extra_permissions = '{}' WHERE id = $1`, [ids.vera]);
  // reads of someone else's chat: once a day, without words
  const reads = (await query('SELECT * FROM crm_wa_chat_reads WHERE reader_id = $1 AND lead_id = $2 ORDER BY whose_user_id', [ids.admin, ids.dev])).rows;
  assert.deepEqual(reads.map((r) => r.whose_user_id), [0, ids.mona, ids.ravi]);
  await read('admin');
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM crm_wa_chat_reads WHERE reader_id = $1 AND lead_id = $2', [ids.admin, ids.dev])).rows[0].n, 3);
  const auditRows = (await query(`SELECT summary, detail FROM crm_audit_events WHERE action = 'WA_CHAT_READ'`)).rows;
  assert.ok(auditRows.length >= 3);
  for (const a of auditRows) assert.doesNotMatch(JSON.stringify(a), /To Mona|9800011004/);
  // with record-level access on: the same rule, inside who can open the lead
  await salesPatch((s) => ({ ...s, visibility: { ...s.visibility, enforced: true, agents: 'OWN' } }));
  assert.equal((await call('GET', `/sales/leads/${ids.dev}/wa-chats`, { token: tokens.mona })).status, 404, 'Mona no longer opens Ravi\'s lead');
  assert.ok(ok(await call('GET', '/sales/my-whatsapp', { token: tokens.mona })).attributed.some((a) => a.lead_id === ids.dev), 'but her own chats are on My WhatsApp');
  assert.equal(monaMsg(await read('mila')).body, 'To Mona');
  await salesPatch((s) => ({ ...s, visibility: { ...s.visibility, enforced: false } }));
  // a personal number: last four digits except for its holder and the admin role
  await switchOn(ids.raviPersonal, tokens.ravi);
  ok(await upload(ids.dev, chat([[daysAgo(1), 'Dev Sample', 'On the own phone']]), { number_id: ids.raviPersonal, own_name: '', name_ticked: 1 }, tokens.ravi, true), 201);
  const chip = (body) => body.chips.find((c) => c.staff_number.id === ids.raviPersonal).staff_number.number;
  assert.equal(chip(ok(await call('GET', `/sales/leads/${ids.dev}/wa-chats`, { token: tokens.mila }))), '…0003');
  assert.equal(chip(ok(await call('GET', `/sales/leads/${ids.dev}/wa-chats`, { token: tokens.ravi }))), '9800090003');
  assert.equal(chip(ok(await call('GET', `/sales/leads/${ids.dev}/wa-chats`, { token: tokens.admin }))), '9800090003');
  // shown as typed: no HTML is made of a message
  ok(await upload(ids.dev, chat([[daysAgo(1, 12), 'Dev Sample', '<img src=x onerror=alert(1)>']]), { number_id: ids.devNo, own_name: '', name_ticked: 1 }, tokens.ravi, true), 201);
  assert.ok(ok(await call('GET', `/sales/leads/${ids.dev}/wa-chats`, { token: tokens.ravi })).messages.some((m) => m.body === '<img src=x onerror=alert(1)>'));
});

// ---------------------------------------------------------------- 10

test('10: filters alone and together, in the list, a saved view and the export; broadcasts keep their filters; the source and campaign fix', async (t) => {
  if (skip(t)) return;
  const list = async (qs, token = tokens.admin) => ok(await call('GET', `/sales/leads?view=all&${qs}`, { token })).leads.map((l) => l.id);
  assert.ok((await list(`wa_chat_user=${ids.mona}`)).includes(ids.asha));
  assert.ok(!(await list(`wa_chat_user=${ids.ravi}`)).includes(ids.asha));
  assert.ok((await list(`wa_chat_number=${ids.monaNo}`)).includes(ids.asha));
  assert.ok(!(await list(`wa_chat_number=${ids.devNo}`)).includes(ids.asha));
  assert.ok((await list('wa_chat_state=none')).includes(ids.bhanu));
  assert.ok(!(await list('wa_chat_state=none')).includes(ids.asha));
  // Asha wrote last (the "ok"s at 10:02; Mona's form at 10:03 was later): we wrote last
  assert.ok((await list('wa_chat_state=we_last')).includes(ids.asha));
  assert.ok(!(await list('wa_chat_state=they_last')).includes(ids.asha));
  // Dev: Ravi's "Ravi answers" is the latest from Ravi on the desk number, but Dev's injected message is newer
  assert.ok((await list(`wa_chat_user=${ids.ravi}&wa_chat_number=${ids.devNo}&wa_chat_state=they_last`)).includes(ids.dev));
  assert.ok(!(await list(`wa_chat_user=${ids.mona}&wa_chat_number=${ids.devNo}&wa_chat_state=they_last`)).includes(ids.dev), 'Mona answered her part');
  assert.ok((await list('wa_chat_days=7')).includes(ids.asha));
  assert.ok(!(await list('wa_chat_days=2')).includes(ids.asha), 'Asha\'s chat was three days ago');
  // an unknown value is ignored
  assert.deepEqual((await list('wa_chat_state=bogus&wa_chat_user=abc')).sort(), (await list('')).sort());
  // chips in the list
  const row = ok(await call('GET', `/sales/leads?view=all&wa_chat_user=${ids.mona}`, { token: tokens.vera })).leads.find((l) => l.id === ids.asha);
  assert.equal(row.wa_chat_chips[0].user_name, 'Mona Sample');
  assert.equal(row.wa_chat_chips[0].messages, 5);
  // a saved view keeps its filters by name; the export follows them
  ok(await call('POST', '/sales/views', { token: tokens.admin, body: { area: 'leads', name: 'Mona chatted', filters: { view: 'all', wa_chat_user: ids.mona } } }), 201);
  const view = ok(await call('GET', '/sales/views?area=leads', { token: tokens.admin })).views.find((v) => v.name === 'Mona chatted');
  assert.ok((await list(new URLSearchParams(view.filters).toString())).includes(ids.asha));
  const csv = await call('GET', `/sales/exports/leads?view=all&wa_chat_user=${ids.mona}&format=CSV`, { token: tokens.admin });
  assert.equal(csv.status, 200);
  assert.match(csv.text, /Asha Sample/);
  assert.doesNotMatch(csv.text, /Bhanu Sample/);
  // the number picker: a personal number by its last four digits only, except for its holder and the admin role
  const pick = async (q, token) => ok(await call('GET', `/sales/wa-chat/number-picker?q=${encodeURIComponent(q)}`, { token })).numbers.map((n) => n.id);
  assert.ok(!(await pick('98000900', tokens.mila)).includes(ids.raviPersonal));
  assert.ok((await pick('0003', tokens.mila)).includes(ids.raviPersonal));
  assert.ok((await pick('98000900', tokens.admin)).includes(ids.raviPersonal));
  assert.ok((await pick('Mona', tokens.mila)).includes(ids.monaNo));
  assert.ok((await pick('9800090001', tokens.mila)).includes(ids.monaNo), 'a company number by its digits');
  // the source and campaign filters: current or original, on the list, the export, a saved view and a broadcast
  const src = ok(await call('POST', '/sales/sources', { token: tokens.admin, body: { name: 'Sample Fair' } }), 201).source;
  const other = ok(await call('POST', '/sales/sources', { token: tokens.admin, body: { name: 'Sample Radio' } }), 201).source;
  const moved = (await lead({ contact_name: 'Ishan Sample', phone: '9800011011', source_id: src.id })).id;
  await query('UPDATE crm_leads SET source_id = $2 WHERE id = $1', [moved, other.id]);
  const { rows: cmp } = await query(`INSERT INTO crm_campaigns (name, key) VALUES ('Sample Winter', 'sample-winter') RETURNING id`);
  assert.ok((await list(`source_id=${src.id}`)).includes(moved), 'the original source');
  assert.ok((await list(`source_id=${other.id}`)).includes(moved), 'the current source');
  await query('UPDATE crm_leads SET original_campaign_id = $2 WHERE id = $1', [moved, cmp[0].id]);
  assert.ok((await list(`campaign_id=${cmp[0].id}`)).includes(moved), 'the original campaign');
  assert.match((await call('GET', `/sales/exports/leads?view=all&campaign_id=${cmp[0].id}&format=CSV`, { token: tokens.admin })).text, /Ishan Sample/);
  assert.match((await call('GET', `/sales/exports/leads?view=all&source_id=${src.id}&format=CSV`, { token: tokens.admin })).text, /Ishan Sample/);
  ok(await call('POST', '/sales/views', { token: tokens.admin, body: { area: 'leads', name: 'Fair', filters: { view: 'all', source_id: src.id } } }), 201);
  const b = ok(await call('POST', '/sales/broadcasts', { token: tokens.admin, body: { name: 'Sample fair offer', filters: { view: 'all', source_id: src.id, wa_chat_user: ids.mona } } }), 201);
  const bid = b.broadcast?.id ?? b.id;
  const detail = ok(await call('GET', `/sales/broadcasts/${bid}?people=1`, { token: tokens.admin }));
  assert.equal(detail.people_total, 1, 'the broadcast list works with a source filter');
  assert.equal(detail.broadcast.filters.wa_chat_user, undefined, 'broadcast filters are their own allow-list');
});

// ---------------------------------------------------------------- 11

test('11: the report: per salesperson and number in a range; leads waiting; only the people the viewer may see; personal numbers masked', async (t) => {
  if (skip(t)) return;
  const r = ok(await call('GET', `/sales/wa-chat/report?from=${dayOf(daysAgo(30))}&to=${dayOf(new Date())}&waiting_hours=1`, { token: tokens.admin }));
  assert.match(r.note, /only what was synced/);
  const row = (user, number) => r.rows.find((x) => x.user_id === ids[user] && x.staff_number_id === number);
  const monaWork = row('mona', ids.monaNo);
  assert.ok(monaWork.leads >= 2);
  assert.ok(monaWork.sent >= 2);
  assert.ok(monaWork.received >= 4);
  assert.equal(row('ravi', ids.devNo).waiting, 1, 'Dev wrote last to Ravi, more than an hour ago');
  const narrow = ok(await call('GET', `/sales/wa-chat/report?from=${dayOf(daysAgo(4))}&to=${dayOf(daysAgo(3))}`, { token: tokens.admin }));
  assert.ok(!narrow.rows.some((x) => x.staff_number_id === ids.devNo && x.user_id === ids.mona), 'Mona\'s desk-number chats were ten days ago');
  assert.equal(row('ravi', ids.raviPersonal).staff_number.number, '9800090003');
  const asMila = ok(await call('GET', '/sales/wa-chat/report', { token: tokens.mila }));
  assert.equal(asMila.rows.find((x) => x.staff_number_id === ids.raviPersonal).staff_number.number, '…0003');
  // with record-level access on, a salesperson sees only themself
  await salesPatch((s) => ({ ...s, visibility: { ...s.visibility, enforced: true, agents: 'OWN' } }));
  const own = ok(await call('GET', '/sales/wa-chat/report', { token: tokens.mona }));
  assert.ok(own.rows.length && own.rows.every((x) => x.user_id === ids.mona));
  await salesPatch((s) => ({ ...s, visibility: { ...s.visibility, enforced: false } }));
});

// ---------------------------------------------------------------- 12

test('12: merge: every message on the survivor, one chip, one day entry, the WhatsApp number; nothing left on the merged lead', async (t) => {
  if (skip(t)) return;
  const keep = (await lead({ contact_name: 'Jaya Sample', phone: '9800011012', owner_user_id: ids.mona })).id;
  const gone = (await lead({ contact_name: 'Jaya Sample', phone: '9800011013', whatsapp_phone: '9800011014', owner_user_id: ids.mona })).id;
  const at = daysAgo(1, 9);
  const q = { number_id: ids.monaNo, own_name: 'Mona Sample', name_ticked: 1 };
  ok(await upload(keep, chat([[at, 'Jaya Sample', 'One'], [new Date(at.getTime() + 60000), 'Mona Sample', 'Two']]), q, tokens.mona, true), 201);
  ok(await upload(gone, chat([[new Date(at.getTime() + 120000), 'Jaya Sample', 'Three']]), { ...q, own_name: '', number_choice: 'phone' }, tokens.mona, true), 201);
  ok(await call('POST', '/sales/merge', { token: tokens.admin, body: { entity: 'LEAD', survivor_id: keep, merged_id: gone, choices: {} } }));
  assert.equal((await msgs(keep)).length, 3);
  const chips = ok(await call('GET', `/sales/leads/${keep}/wa-chats`, { token: tokens.mona })).chips;
  assert.equal(chips.length, 1);
  assert.equal(chips[0].messages, 3);
  const days = (await query(`SELECT subject FROM crm_lead_activities WHERE lead_id = $1 AND type = 'WHATSAPP_SYNC'`, [keep])).rows;
  assert.deepEqual(days.map((d) => d.subject), ['3 WhatsApp messages with Jaya Sample: 2 received, 1 sent']);
  assert.equal((await query('SELECT whatsapp_phone, whatsapp_normalized FROM crm_leads WHERE id = $1', [keep])).rows[0].whatsapp_normalized, '919800011014');
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM crm_wa_chat_summaries WHERE lead_id = $1', [gone])).rows[0].n, 0);
  assert.equal((await query(`SELECT COUNT(*)::int AS n FROM crm_lead_activities WHERE lead_id = $1 AND type = 'WHATSAPP_SYNC'`, [gone])).rows[0].n, 0);
});

// ---------------------------------------------------------------- 13

test('13: keep-for, erasure with "never copy again", own removal: each audited without words or full numbers', async (t) => {
  if (skip(t)) return;
  ids.kavya = (await lead({ contact_name: 'Kavya Sample', phone: '9800011015', owner_user_id: ids.mona })).id;
  const q = { number_id: ids.monaNo, own_name: '', name_ticked: 1 };
  ok(await upload(ids.kavya, chat([[daysAgo(70), 'Kavya Sample', 'Old words'], [daysAgo(1), 'Kavya Sample', 'New words']]), q, tokens.mona, true), 201);
  // keep-for: the daily job removes older messages by their own time, and counts them
  await setChat({ keepMonths: 2 });
  const job = await runChatRetention();
  assert.ok(job.removed >= 1);
  assert.deepEqual((await msgs(ids.kavya)).map((m) => m.body), ['New words']);
  assert.ok((await query(`SELECT SUM(n)::int AS n FROM crm_wa_daily_counts WHERE kind = 'KEEP_FOR_REMOVED'`)).rows[0].n >= 1);
  // an import skips messages already past the limit, and says how many
  const p = ok(await upload(ids.kavya, chat([[daysAgo(70), 'Kavya Sample', 'Old words'], [daysAgo(1), 'Kavya Sample', 'New words']]), q, tokens.mona));
  assert.equal(p.counts.too_old, 1);
  await setChat({ keepMonths: 120 });
  // erasure: the admin role, with a reason
  assert.equal((await call('POST', `/sales/leads/${ids.kavya}/wa-chats/erase`, { token: tokens.setter, body: { reason: 'Asked to be forgotten' } })).status, 403);
  const erased = ok(await call('POST', `/sales/leads/${ids.kavya}/wa-chats/erase`, { token: tokens.admin, body: { reason: 'Asked to be forgotten', never_again: true } }));
  assert.equal(erased.removed, 1);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages WHERE lead_id = $1 AND removed_at IS NULL', [ids.kavya])).rows[0].n, 0);
  assert.equal((await query(`SELECT COUNT(*)::int AS n FROM crm_lead_activities WHERE lead_id = $1 AND type = 'WHATSAPP_SYNC'`, [ids.kavya])).rows[0].n, 0);
  assert.equal((await upload(ids.kavya, chat([[daysAgo(1), 'Kavya Sample', 'Again']]), q, tokens.mona)).body.details.code, 'DO_NOT_SYNC', 'never copied again');
  // the company list is for crm.settings; a salesperson's list only for them and the admin role
  assert.ok(ok(await call('GET', '/sales/wa-chat/do-not-sync?scope=COMPANY', { token: tokens.setter })).entries.some((e) => e.number === '919800011015'));
  assert.equal((await call('GET', '/sales/wa-chat/do-not-sync?scope=COMPANY', { token: tokens.mona })).status, 403);
  assert.equal((await call('GET', `/sales/wa-chat/do-not-sync?user_id=${ids.mona}`, { token: tokens.setter })).status, 403);
  assert.ok(ok(await call('GET', `/sales/wa-chat/do-not-sync?user_id=${ids.mona}`, { token: tokens.admin })).entries.length >= 1);
  // removing through the company list needs the admin role and a reason
  assert.equal((await call('POST', '/sales/wa-chat/do-not-sync', { token: tokens.setter, body: { number: '9800011001', remove_existing: true, reason: 'Sample' } })).status, 403);
  // own removal of a whole lead's chats
  const removed = ok(await call('POST', '/sales/my-whatsapp/remove', { token: tokens.mona, body: { lead_id: ids.chitra } }));
  assert.ok(removed.removed >= 9);
  const audit = (await query(`SELECT action, summary, detail, reason FROM crm_audit_events WHERE action IN ('WA_CHATS_ERASED', 'WA_CHATS_REMOVED', 'WA_CHAT_IMPORTED', 'WA_DO_NOT_SYNC_ADDED')`)).rows;
  assert.ok(audit.some((a) => a.action === 'WA_CHATS_ERASED' && a.reason === 'Asked to be forgotten'));
  for (const a of audit) assert.doesNotMatch(JSON.stringify(a), /Old words|New words|98000110|98000900/, a.action);
});

// ---------------------------------------------------------------- 14

test('14: deactivation pauses a person\'s numbers and tells administrators; taking agreement back disconnects and removes', async (t) => {
  if (skip(t)) return;
  // Ravi takes agreement back for his own number and removes what was synced
  const back = ok(await call('POST', `/sales/my-whatsapp/numbers/${ids.raviPersonal}/withdraw`, { token: tokens.ravi, body: { choice: 'REMOVE' } }));
  assert.equal(back.disconnected, true);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages WHERE staff_number_id = $1 AND removed_at IS NULL', [ids.raviPersonal])).rows[0].n, 0);
  assert.equal((await query('SELECT withdrawn_choice FROM crm_wa_staff_holders WHERE staff_number_id = $1', [ids.raviPersonal])).rows[0].withdrawn_choice, 'REMOVE');
  assert.equal((await call('POST', `/sales/my-whatsapp/numbers/${ids.devNo}/withdraw`, { token: tokens.ravi, body: { choice: 'KEEP' } })).status, 409, 'a company number is paused instead');
  // deactivating Ravi pauses the desk number in the same step
  ok(await call('PATCH', `/users/${ids.ravi}`, { token: tokens.admin, body: { is_active: false } }));
  assert.equal((await query('SELECT state FROM crm_wa_staff_numbers WHERE id = $1', [ids.devNo])).rows[0].state, 'PAUSED');
  const told = (await query(`SELECT user_id FROM notifications WHERE type = 'crm_whatsapp' AND title = 'WhatsApp numbers stopped syncing'`)).rows.map((r) => r.user_id);
  assert.ok(told.includes(ids.admin) && told.includes(ids.setter));
  await query('UPDATE users SET is_active = TRUE WHERE id = $1', [ids.ravi]);
  tokens.ravi = (await call('POST', '/auth/login', { body: { email: 'wc-ravi@example.com', password: 'Password123!' } })).body.token;
});

// ---------------------------------------------------------------- 15

test('15: the lead\'s WhatsApp number: edited, found by duplicates, offered in "Message on WhatsApp"; an opt-out replaces the button', async (t) => {
  if (skip(t)) return;
  ok(await call('PATCH', `/sales/leads/${ids.bhanu}`, { token: tokens.mona, body: { whatsapp_phone: '+91 98000 11102' } }));
  assert.equal((await query('SELECT whatsapp_normalized FROM crm_leads WHERE id = $1', [ids.bhanu])).rows[0].whatsapp_normalized, '919800011102');
  assert.equal((await call('PATCH', `/sales/leads/${ids.bhanu}`, { token: tokens.mona, body: { whatsapp_phone: 'abc' } })).status, 400);
  const dups = ok(await call('POST', '/sales/leads/duplicates', { token: tokens.mona, body: { phone: '9800011102' } }));
  assert.ok(dups.leads?.some((l) => l.id === ids.bhanu) ?? dups.found?.leads?.some((l) => l.id === ids.bhanu));
  const view = ok(await call('GET', `/sales/leads/${ids.bhanu}/wa-chats`, { token: tokens.mona }));
  assert.equal(view.whatsapp_link, 'https://wa.me/919800011102', 'the WhatsApp number first');
  // "WhatsApp opened" changes nothing on the lead
  const before = (await query('SELECT last_activity_at, last_contacted_at, status FROM crm_leads WHERE id = $1', [ids.bhanu])).rows[0];
  const agents = async () => ok(await call('GET', '/sales/reports/agents', { token: tokens.admin }));
  const agentsBefore = await agents();
  ok(await call('POST', `/sales/leads/${ids.bhanu}/wa-chats/opened`, { token: tokens.mona }), 201);
  assert.deepEqual((await query('SELECT last_activity_at, last_contacted_at, status FROM crm_leads WHERE id = $1', [ids.bhanu])).rows[0], before);
  assert.deepEqual(await agents(), agentsBefore, 'the agents report is unchanged');
  ok(await call('POST', `/sales/leads/${ids.bhanu}/privacy-notice-sent`, { token: tokens.mona }), 201);
  assert.ok(ok(await call('GET', `/sales/leads/${ids.bhanu}/wa-chats`, { token: tokens.mona })).privacy_notice_sent_at);
  const opt = await call('POST', '/sales/optouts', { token: tokens.admin, body: { channel: 'WHATSAPP', address: '9800011102', reason: 'Asked on a call' } });
  assert.ok([200, 201].includes(opt.status), JSON.stringify(opt.body));
  const after = ok(await call('GET', `/sales/leads/${ids.bhanu}/wa-chats`, { token: tokens.mona }));
  assert.equal(after.whatsapp_link, null);
  assert.equal(after.whatsapp_opted_out, true);
});

// ---------------------------------------------------------------- 16

test('16: switched off after use: nothing stored; chats, chips and day entries hidden; keep-for still runs; a saved chat filter finds nothing and says why', async (t) => {
  if (skip(t)) return;
  await setChat({ enabled: false });
  assert.equal((await upload(ids.asha, chat([[daysAgo(1), 'Asha Sample', 'While off']]), { number_id: ids.monaNo, own_name: 'Mona Sample', name_ticked: 1 }, tokens.mona, true)).status, 409);
  assert.deepEqual(ok(await call('GET', `/sales/leads/${ids.asha}/wa-chats`, { token: tokens.mona })), { enabled: false });
  const page = ok(await call('GET', `/sales/leads/${ids.asha}`, { token: tokens.mona }));
  assert.ok(!(page.timeline || []).some((a) => a.type === 'WHATSAPP_SYNC'), 'day entries hidden');
  const listed = ok(await call('GET', '/sales/leads?view=all', { token: tokens.mona })).leads.find((l) => l.id === ids.asha);
  assert.equal(listed.wa_chat_chips, undefined);
  const saved = ok(await call('GET', `/sales/leads?view=all&wa_chat_user=${ids.mona}`, { token: tokens.admin }));
  assert.equal(saved.total, 0);
  assert.ok(saved.chat_filter_off);
  const csv = await call('GET', `/sales/exports/leads?view=all&wa_chat_user=${ids.mona}&format=CSV`, { token: tokens.admin });
  assert.doesNotMatch(csv.text, /Asha Sample/);
  assert.doesNotMatch((await call('GET', '/s/privacy')).text, /Sample paragraph/);
  // stored chats are kept
  assert.ok((await msgs(ids.asha)).length > 0);
  await setChat({ keepMonths: 1 });
  await query(`UPDATE crm_wa_chat_messages SET sent_at = now() - interval '3 months' WHERE id = (SELECT MIN(id) FROM crm_wa_chat_messages WHERE lead_id = $1 AND removed_at IS NULL)`, [ids.asha]);
  assert.ok((await runChatRetention()).removed >= 1, 'keep-for still runs');
  await setChat({ keepMonths: 120, enabled: true });
});

// ---------------------------------------------------------------- 17

test('17: with attendance enforced: pause, remove and do-not-sync work with no check-in; a chat file waits for it', async (t) => {
  if (skip(t)) return;
  const versions = ok(await call('GET', '/attendance/policy', { token: tokens.admin }));
  ok(await call('PATCH', `/attendance/policy/${versions.versions[0].id}`, { token: tokens.admin, body: { config: { startDate: dayOf(daysAgo(40)) } } }));
  await call('PUT', `/attendance/profiles/${ids.mona}`, { token: tokens.admin, body: { working_days: [0, 1, 2, 3, 4, 5, 6] } });
  // the check-in guard caches its policy for 15 seconds
  await new Promise((r) => { setTimeout(r, 15500); });
  const blocked = await upload(ids.asha, chat([[daysAgo(1), 'Asha Sample', 'Hi']]), { number_id: ids.monaNo, own_name: 'Mona Sample', name_ticked: 1 }, tokens.mona, true);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.details.code, 'ATTENDANCE_REQUIRED');
  ok(await call('POST', `/sales/my-whatsapp/numbers/${ids.monaNo}/pause`, { token: tokens.mona }));
  ok(await call('POST', '/sales/my-whatsapp/do-not-sync', { token: tokens.mona, body: { number: '9800011999' } }), 201);
  ok(await call('POST', '/sales/my-whatsapp/remove', { token: tokens.mona, body: { lead_id: ids.asha } }));
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages WHERE lead_id = $1 AND user_id = $2 AND removed_at IS NULL', [ids.asha, ids.mona])).rows[0].n, 0);
});
