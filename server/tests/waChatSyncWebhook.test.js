/**
 * WhatsApp chat sync, Part C (docs/WHATSAPP_CHAT_SYNC.md): deliveries for
 * staff numbers on the official route. Stand-ins shaped after Meta's webhook
 * reference (messages, smb_message_echoes, history, account_update,
 * smb_app_state_sync); no real number, no call to Meta except the stubbed
 * history request. Made-up people and numbers only.
 *
 *   1  before any staff number: the webhook as today, metadata not looked at
 *   2  routing: staff, company, unknown; never the company path for a staff number
 *   3  live and older messages, echoes; what a live message changes
 *   4  repeats: the same delivery, a file after a webhook and a webhook after a file
 *   5  edits and deletions, before and after their message, from both sides
 *   6  kinds; contacts sync ignored; no match and do-not-sync store only a count
 *   7  history: out of order, media filled in, declined, changes nothing on the lead
 *   8  the history request: once, in time, with the token; tokens never returned
 *   9  usernames: pairs, chats to link, "Not a lead", linking
 *  10  the company number with no "from"
 *  11  disconnect and reconnect by account id
 *  12  who may post, and deliveries over 1 MB on both addresses
 *  13  switched off after use, paused, disconnected, removed
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, closePool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { getSettings, updateSetting } from '../src/services/settings.js';
import { runChatRetention } from '../src/services/sales/waChatSync.js';

let server;
let baseUrl;
let available = true;
const tokens = {};
const ids = {};

// ---- the stand-in for Meta's Graph API: every call is recorded
const realFetch = globalThis.fetch;
const graphCalls = [];
let graphMode = 'ok';
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith('https://graph.facebook.com/')) {
    graphCalls.push({ url: u, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    if (graphMode === 'fail') return new Response(JSON.stringify({ error: { message: 'Sample refusal' } }), { status: 400 });
    return new Response(JSON.stringify({ messaging_product: 'whatsapp', request_id: 'sample-request' }), { status: 200 });
  }
  return realFetch(url, init);
};

const call = async (method, p, { token, body, headers = {}, rawBody = null, contentType = 'application/json' } = {}) => {
  const res = await realFetch(`${baseUrl}/api/taskflow${p}`, {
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

const WA_SECRET = 'test-app-secret';
const PARTNER = 'sample-partner-secret-0123456789abcdef';
const sign = (text, secret = WA_SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(text).digest('hex')}`;
const waHook = (payload, secret = WA_SECRET) => {
  const text = JSON.stringify(payload);
  return call('POST', '/s/whatsapp', { rawBody: text, headers: { 'x-hub-signature-256': sign(text, secret) } });
};
const partnerHook = (payload, secret = PARTNER) => call('POST', `/s/whatsapp/partner/${secret}`, { rawBody: JSON.stringify(payload) });

const now = () => Math.floor(Date.now() / 1000);
const COMPANY = { pnid: '1000', display: '15550001000' };
const MONA = { pnid: '50010', display: '919800090001', waba: '70010' };
const RAVI = { pnid: '50020', display: '919800090002', waba: '70020' };

/** Meta's `messages` change: what a customer sent. A customer with a username has no `from`. */
const msgChange = (num, { from = null, userId = null, id, ts = now(), type = 'text', text = null, extra = {}, name = 'Sample Person' }) => ({
  field: 'messages',
  value: {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: num.display, phone_number_id: num.pnid },
    contacts: [{ ...(from ? { wa_id: from } : {}), ...(userId ? { user_id: userId } : {}), profile: { name } }],
    messages: [{ ...(from ? { from } : {}), ...(userId ? { from_user_id: userId } : {}), id, timestamp: String(ts), type, ...(type === 'text' ? { text: { body: text } } : extra) }],
  },
});
/** `smb_message_echoes`: what the salesperson sent from the app. */
const echoChange = (num, { to = null, userId = null, id, ts = now(), type = 'text', text = null, extra = {} }) => ({
  field: 'smb_message_echoes',
  value: {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: num.display, phone_number_id: num.pnid },
    contacts: [{ ...(to ? { wa_id: to } : {}), ...(userId ? { user_id: userId } : {}) }],
    message_echoes: [{ from: num.display, ...(to ? { to } : {}), ...(userId ? { to_user_id: userId } : {}), id, timestamp: String(ts), type, ...(type === 'text' ? { text: { body: text } } : extra) }],
  },
});
const delivery = (...changes) => ({ object: 'whatsapp_business_account', entry: [{ id: '9999', changes }] });
const historyChange = (num, { phase = 1, chunk = 1, progress = 50, threads = [], messages = undefined }) => ({
  field: 'history',
  value: {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: num.display, phone_number_id: num.pnid },
    history: [{ metadata: { phase, chunk_order: chunk, progress }, threads }],
    ...(messages ? { messages } : {}),
  },
});
const thread = (number, messages, userId = null) => ({ id: number, context: { wa_id: number, ...(userId ? { user_id: userId } : {}) }, messages });
const hmsg = (from, id, ts, text) => ({ from, id, timestamp: String(ts), type: 'text', text: { body: text }, history_context: { status: 'READ' } });

const count = async (sql, params = []) => (await query(sql, params)).rows[0].n;
const chatRows = (leadId) => query('SELECT * FROM crm_wa_chat_messages WHERE lead_id = $1 ORDER BY sent_at, id', [leadId]).then((r) => r.rows);
const dayCount = (numberId, kind) => count(`SELECT COALESCE(SUM(n), 0)::int AS n FROM crm_wa_daily_counts WHERE staff_number_id = $1 AND kind = $2`, [numberId, kind]);
const companyRows = () => count('SELECT COUNT(*)::int AS n FROM crm_wa_messages');
const leadsCount = () => count('SELECT COUNT(*)::int AS n FROM crm_leads');

async function salesPatch(fn) {
  const all = await getSettings();
  await updateSetting('crm', { ...all.crm, sales: fn(all.crm.sales || {}) }, ids.admin);
}
const setChat = (patch) => salesPatch((s) => ({ ...s, whatsapp: { ...(s.whatsapp || {}), chatSync: { ...(s.whatsapp?.chatSync || {}), ...patch } } }));
const lead = async (body) => {
  const r = await call('POST', '/sales/leads', { token: tokens.admin, body: { category: 'RETAILER', ...body } });
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
  return r.body.lead;
};
const leadClocks = (id) => query('SELECT status, last_activity_at, last_contacted_at, last_incoming_at, first_response_at FROM crm_leads WHERE id = $1', [id]).then((r) => r.rows[0]);

before(async () => {
  assert.match(config.db.schema, /test/, 'refusing to run outside a test schema');
  try { await query('SELECT 1'); } catch { available = false; return; }
  Object.assign(process.env, {
    WHATSAPP_ACCESS_TOKEN: 'test-company-token', WHATSAPP_PHONE_NUMBER_ID: COMPANY.pnid, WHATSAPP_BUSINESS_ACCOUNT_ID: '2000',
    WHATSAPP_APP_SECRET: WA_SECRET, WHATSAPP_VERIFY_TOKEN: 'verify-me', WHATSAPP_SANDBOX: 'true', WHATSAPP_STAFF_TOKEN: 'test-staff-token-secret',
  });
  delete process.env.WHATSAPP_CHAT_SYNC_PARTNER_SECRET;
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('SAL', 'Sales', '#2a78d6', 1)`);
  await query(`INSERT INTO workflow_statuses (name, slug, stage, color, position, is_default) VALUES ('To Do','to-do','todo','#3b82f6',1,TRUE), ('Done','done','done','#22c55e',2,FALSE)`);
  ids.sales = (await query(`SELECT id FROM departments WHERE key = 'SAL'`)).rows[0].id;
  const password = await hashPassword('Password123!');
  for (const [key, name, role] of [['admin', 'Admin Sample', 'admin'], ['mona', 'Mona Sample', 'member'], ['ravi', 'Ravi Sample', 'member']]) {
    const { rows } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password) VALUES ($1,$2,$3,$4,$5,FALSE) RETURNING id`,
      [name, `wh-${key}@example.com`, password, role, ids.sales],
    );
    ids[key] = rows[0].id;
  }
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  for (const key of ['admin', 'mona', 'ravi']) {
    tokens[key] = (await call('POST', '/auth/login', { body: { email: `wh-${key}@example.com`, password: 'Password123!' } })).body.token;
  }
  ids.asha = (await lead({ contact_name: 'Asha Sample', phone: '9800011001', owner_user_id: ids.mona })).id;
  ids.bina = (await lead({ contact_name: 'Bina Sample', phone: '9800011002', owner_user_id: ids.mona })).id;
});

after(async () => {
  globalThis.fetch = realFetch;
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

// ---------------------------------------------------------------- 1

test('1: before any staff number the webhook runs as today and never looks at metadata', async (t) => {
  if (skip(t)) return;
  const leads = await leadsCount();
  // a delivery for a business number that is not the company's still goes the company way, as before this work
  ok(await waHook(delivery(msgChange({ pnid: '4444', display: '15550004444' }, { from: '919800011101', id: 'wamid.before.1', text: 'Hello' }))));
  assert.equal(await leadsCount(), leads + 1, 'an unknown sender becomes a lead, as today');
  assert.equal(await companyRows(), 1);
  assert.equal(await count('SELECT COUNT(*)::int AS n FROM crm_wa_unknown_numbers'), 0);
  // no metadata at all, as the existing helpers send
  ok(await waHook({ entry: [{ changes: [{ value: { contacts: [{ wa_id: '919800011001', profile: { name: 'Asha' } }], messages: [{ from: '919800011001', id: 'wamid.before.2', timestamp: String(now()), type: 'text', text: { body: 'Hi' } }] } }] }] }));
  assert.equal(await count(`SELECT COUNT(*)::int AS n FROM crm_wa_messages WHERE lead_id = $1`, [ids.asha]), 1);
});

// ---------------------------------------------------------------- 2

test('2: routing by business number: a staff number\'s delivery never reaches the company path; the company number is served as today; others are counted', async (t) => {
  if (skip(t)) return;
  // chat sync on (gates are Part A's tests), Mona's and Ravi's numbers on the official route
  await setChat({ enabled: true, keepMonths: 120, staffPolicy: { version: 1, en: 'Sample staff policy.', hi: '' } });
  const add = async (number, userId, label) => ok(await call('POST', '/sales/wa-chat/numbers', { token: tokens.admin, body: { number, user_id: userId, label, business_app: true } }), 201).id;
  ids.monaNo = await add('9800090001', ids.mona, 'Mona work');
  ids.raviNo = await add('9800090002', ids.ravi, 'Ravi work');
  // ids not entered yet: Mona's deliveries are an unknown number; nothing becomes a lead or a company message
  const leads = await leadsCount();
  const company = await companyRows();
  const r = ok(await waHook(delivery(msgChange(MONA, { from: '919800011001', id: 'wamid.early', text: 'Too early' }))));
  assert.equal(r.ignored, 1);
  assert.equal(await leadsCount(), leads);
  assert.equal(await companyRows(), company);
  assert.equal((await query('SELECT deliveries, display_number FROM crm_wa_unknown_numbers WHERE phone_number_id = $1', [MONA.pnid])).rows[0].deliveries, 1);
  const page = ok(await call('GET', '/sales/wa-chat/numbers', { token: tokens.admin }));
  assert.equal(page.unknown_business_numbers[0].phone_number_id, MONA.pnid, 'a warning on the numbers page');
  // with the company id empty, every metadata id that is not a staff number's is unknown too
  const companyId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  process.env.WHATSAPP_PHONE_NUMBER_ID = '';
  ok(await waHook(delivery(msgChange(COMPANY, { from: '919800011102', id: 'wamid.nocompany', text: 'Hello' }))));
  assert.equal(await leadsCount(), leads, 'no lead');
  process.env.WHATSAPP_PHONE_NUMBER_ID = companyId;
  // the official ids; the company's own id is refused
  const connectedAt = new Date(Date.now() - 3600000).toISOString();
  process.env.WHATSAPP_PHONE_NUMBER_ID = '10000';
  assert.equal((await call('POST', `/sales/wa-chat/numbers/${ids.raviNo}/official`, { token: tokens.admin, body: { phone_number_id: '10000', waba_id: RAVI.waba, connected_at: connectedAt } })).body.details.code, 'COMPANY_ID');
  process.env.WHATSAPP_PHONE_NUMBER_ID = companyId;
  for (const [n, num] of [[ids.monaNo, MONA], [ids.raviNo, RAVI]]) {
    ok(await call('POST', `/sales/wa-chat/numbers/${n}/official`, { token: tokens.admin, body: { phone_number_id: num.pnid, waba_id: num.waba, token_env: 'WHATSAPP_STAFF_TOKEN', connected_at: connectedAt } }));
  }
  // the holders have not ticked the policy: the staff path stores and counts nothing
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011001', id: 'wamid.waiting', text: 'Waiting' }))));
  assert.equal(await count('SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages'), 0);
  assert.equal(await leadsCount(), leads);
  assert.equal(await companyRows(), company);
  for (const k of ['mona', 'ravi']) ok(await call('POST', `/sales/my-whatsapp/numbers/${ids[`${k}No`]}/on`, { token: tokens[k], body: { version: 1 } }));
  // the company number: as today, with metadata
  ok(await waHook(delivery(msgChange(COMPANY, { from: '919800011001', id: 'wamid.company.1', text: 'To the company' }))));
  assert.equal(await companyRows(), company + 1);
  // the existing helpers (no metadata) give the same rows with a staff number connected
  ok(await waHook({ entry: [{ changes: [{ value: { contacts: [{ wa_id: '919800011001', profile: { name: 'Asha' } }], messages: [{ from: '919800011001', id: 'wamid.company.2', timestamp: String(now()), type: 'text', text: { body: 'Again' } }] } }] }] }));
  assert.equal(await companyRows(), company + 2);
  // the staff number: chat sync, never the company path
  const stop = ok(await waHook(delivery(msgChange(MONA, { from: '919800011001', id: 'wamid.staff.1', text: 'STOP' }))));
  assert.equal(stop.chat_sync, 1);
  assert.equal(await companyRows(), company + 2, 'no company-number message');
  assert.equal(await count(`SELECT COUNT(*)::int AS n FROM crm_optouts WHERE address = '919800011001'`), 0, 'no opt-out');
  assert.equal((await chatRows(ids.asha)).length, 1);
  // a stranger on a staff number: no lead, a count only
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011999', id: 'wamid.stranger', text: 'Who is this?' }))));
  assert.equal(await leadsCount(), leads);
  assert.equal(await dayCount(ids.monaNo, 'NOT_MATCHED'), 1);
  assert.equal(await count(`SELECT COUNT(*)::int AS n FROM crm_integration_events WHERE event_key LIKE '%wamid.stranger%'`), 0, 'nothing names an unmatched message');
  // the business number in the delivery must be the staff number's
  ok(await waHook(delivery(msgChange({ ...MONA, display: '919800090009' }, { from: '919800011001', id: 'wamid.mismatch', text: 'Hm' }))));
  assert.equal(await dayCount(ids.monaNo, 'DISPLAY_MISMATCH'), 1);
  assert.equal((await chatRows(ids.asha)).length, 1);
  // the "stop" prompt on the lead, to record by hand
  const view = ok(await call('GET', `/sales/leads/${ids.asha}/wa-chats`, { token: tokens.mona }));
  assert.ok(view.stop_prompt);
});

// ---------------------------------------------------------------- 3

test('3: live received and sent messages move the lead forwards only; an older delivery and history change nothing; no window, no automation event', async (t) => {
  if (skip(t)) return;
  const fresh = (await lead({ contact_name: 'Chitra Sample', phone: '9800011003', owner_user_id: ids.mona })).id;
  const before = await leadClocks(fresh);
  assert.equal(before.status, 'NEW');
  const events = await count('SELECT COUNT(*)::int AS n FROM crm_events');
  // older than 24 hours: history semantics
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011003', id: 'wamid.old', ts: now() - 3 * 86400, text: 'Old' }))));
  assert.deepEqual(await leadClocks(fresh), before);
  // a live sent message: first response, New to Contacted; never "last contacted"
  ok(await waHook(delivery(echoChange(MONA, { to: '919800011003', id: 'wamid.echo.1', ts: now() - 60, text: 'Namaste, this is Mona' }))));
  const sent = await leadClocks(fresh);
  assert.equal(sent.status, 'CONTACTED');
  assert.ok(sent.first_response_at);
  assert.equal(sent.last_contacted_at, null);
  // a live received one: last contacted, last heard from
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011003', id: 'wamid.in.1', ts: now() - 30, text: 'Yes please' }))));
  const got = await leadClocks(fresh);
  assert.ok(got.last_contacted_at && got.last_incoming_at);
  assert.equal(new Date(got.first_response_at).getTime(), new Date(sent.first_response_at).getTime(), 'first response kept');
  // forwards only: an older live message moves nothing back
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011003', id: 'wamid.in.0', ts: now() - 600, text: 'Earlier' }))));
  assert.equal(new Date((await leadClocks(fresh)).last_incoming_at).getTime(), new Date(got.last_incoming_at).getTime());
  assert.equal(await count('SELECT COUNT(*)::int AS n FROM crm_events'), events, 'no automation event');
  assert.equal(await count(`SELECT COUNT(*)::int AS n FROM crm_wa_messages WHERE phone_normalized = '919800011003'`), 0, 'the 24-hour window reads company messages only');
  const rows = await chatRows(fresh);
  assert.deepEqual(rows.map((m) => [m.direction, m.route, m.live]), [['INBOUND', 'WEBHOOK', false], ['INBOUND', 'WEBHOOK', true], ['OUTBOUND', 'WEBHOOK', true], ['INBOUND', 'WEBHOOK', true]]);
  assert.equal(rows[0].user_id, null, 'three days ago Mona did not hold the number yet: an earlier holder');
  assert.equal(rows[1].user_id, ids.mona);
  ids.chitra = fresh;
});

// ---------------------------------------------------------------- 4

test('4: repeats change nothing; a file after a webhook and a webhook after a file give one message, for text and a photo; a minute apart stays two', async (t) => {
  if (skip(t)) return;
  const before = (await chatRows(ids.chitra)).length;
  const again = ok(await waHook(delivery(msgChange(MONA, { from: '919800011003', id: 'wamid.in.1', ts: now() - 30, text: 'Yes please' }))));
  assert.equal(again.chat_sync, 1);
  assert.equal((await chatRows(ids.chitra)).length, before);
  // a webhook after a file: the webhook takes over the file's message
  const tz = 'Asia/Kolkata';
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  const line = (d, who, text) => { const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value])); return `${p.day}/${p.month}/${p.year}, ${p.hour}:${p.minute} - ${who}: ${text}`; };
  const minute = Math.floor((Date.now() - 2 * 3600000) / 60000) * 60000;
  const t1 = new Date(minute + 5000);
  const file = `${[line(t1, 'Bina Sample', 'Price please'), line(t1, 'Bina Sample', 'IMG-20261201-WA0001.jpg (file attached)'), line(t1, 'Mona Sample', 'Sending now')].join('\n')}\n`;
  ok(await call('POST', `/sales/leads/${ids.bina}/wa-chats/import?number_id=${ids.monaNo}&own_name=Mona%20Sample&name_ticked=1`, { token: tokens.mona, rawBody: file, contentType: 'text/plain' }), 201);
  assert.equal((await chatRows(ids.bina)).length, 3);
  const ts = Math.floor((minute + 40000) / 1000);
  ok(await waHook(delivery(
    msgChange(MONA, { from: '919800011002', id: 'wamid.bina.text', ts, text: 'Price please' }),
    msgChange(MONA, { from: '919800011002', id: 'wamid.bina.photo', ts, type: 'image', extra: { image: { id: 'media-1', mime_type: 'image/jpeg' } } }),
    echoChange(MONA, { to: '919800011002', id: 'wamid.bina.echo', ts, text: 'Sending now' }),
  )));
  let rows = await chatRows(ids.bina);
  assert.equal(rows.length, 3, 'one message each');
  assert.deepEqual(rows.map((m) => m.provider_message_id).sort(), ['wamid.bina.echo', 'wamid.bina.photo', 'wamid.bina.text']);
  // a file after a webhook: nothing new
  const r = ok(await call('POST', `/sales/leads/${ids.bina}/wa-chats/import?number_id=${ids.monaNo}&own_name=Mona%20Sample&name_ticked=1`, { token: tokens.mona, rawBody: file, contentType: 'text/plain' }), 201);
  assert.equal(r.counts.new, 0);
  // a pair a minute apart stays two (a known limit, said in the preview)
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011002', id: 'wamid.bina.late', ts: Math.floor((minute + 70000) / 1000), text: 'Price please' }))));
  rows = await chatRows(ids.bina);
  assert.equal(rows.filter((m) => m.body === 'Price please').length, 2);
  // a webhook first, then a file with a photo whose kind the file names
  const minute2 = minute + 10 * 60000;
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011002', id: 'wamid.bina.doc', ts: Math.floor((minute2 + 10000) / 1000), type: 'document', extra: { document: { id: 'media-2', filename: 'Quote.pdf' } } }))));
  const file2 = `${line(new Date(minute2 + 10000), 'Bina Sample', 'Quote.pdf (file attached)')}\n`;
  const r2 = ok(await call('POST', `/sales/leads/${ids.bina}/wa-chats/import?number_id=${ids.monaNo}&own_name=&name_ticked=1`, { token: tokens.mona, rawBody: file2, contentType: 'text/plain' }), 201);
  assert.equal(r2.counts.new, 0);
  assert.equal((await chatRows(ids.bina)).filter((m) => m.file_name === 'Quote.pdf').length, 1);
});

// ---------------------------------------------------------------- 5

test('5: edits and deletions from both sides, before and after their message; an older edit never wins; a removed message stays removed', async (t) => {
  if (skip(t)) return;
  const at0 = now() - 300;
  const edit = (change, { id, original, ts, text }) => {
    const c = change === 'echo'
      ? echoChange(MONA, { to: '919800011003', id, ts, type: 'edit', extra: { edit: { original_message_id: original, message: { type: 'text', text: { body: text } } } } })
      : msgChange(MONA, { from: '919800011003', id, ts, type: 'edit', extra: { edit: { original_message_id: original, message: { type: 'text', text: { body: text } } } } });
    return delivery(c);
  };
  const revoke = (change, { id, original, ts }) => delivery(change === 'echo'
    ? echoChange(MONA, { to: '919800011003', id, ts, type: 'revoke', extra: { revoke: { original_message_id: original } } })
    : msgChange(MONA, { from: '919800011003', id, ts, type: 'revoke', extra: { revoke: { original_message_id: original } } }));
  // after the message
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011003', id: 'wamid.e1', ts: at0, text: 'Kit for 5 acres' }))));
  ok(await waHook(edit('in', { id: 'wamid.e1.edit2', original: 'wamid.e1', ts: at0 + 120, text: 'Kit for 7 acres' })));
  ok(await waHook(edit('in', { id: 'wamid.e1.edit1', original: 'wamid.e1', ts: at0 + 60, text: 'Kit for 6 acres' })));
  let m = (await query(`SELECT * FROM crm_wa_chat_messages WHERE provider_message_id = 'wamid.e1'`)).rows[0];
  assert.equal(m.body, 'Kit for 7 acres', 'the newest edit');
  assert.ok(m.edited_at);
  // a repeat of an edit changes nothing
  ok(await waHook(edit('in', { id: 'wamid.e1.edit2', original: 'wamid.e1', ts: at0 + 120, text: 'Kit for 7 acres' })));
  // the salesperson's own edit and deletion, before their message arrives
  ok(await waHook(edit('echo', { id: 'wamid.e2.edit', original: 'wamid.e2', ts: at0 + 90, text: 'The price is ₹600' })));
  assert.equal(await count('SELECT COUNT(*)::int AS n FROM crm_wa_chat_pending'), 1);
  ok(await waHook(delivery(echoChange(MONA, { to: '919800011003', id: 'wamid.e2', ts: at0 + 30, text: 'The price is ₹500' }))));
  m = (await query(`SELECT * FROM crm_wa_chat_messages WHERE provider_message_id = 'wamid.e2'`)).rows[0];
  assert.equal(m.body, 'The price is ₹600');
  assert.equal(await count('SELECT COUNT(*)::int AS n FROM crm_wa_chat_pending'), 0);
  ok(await waHook(revoke('in', { id: 'wamid.e3.del', original: 'wamid.e3', ts: at0 + 100 })));
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011003', id: 'wamid.e3', ts: at0 + 40, text: 'Sent by mistake' }))));
  m = (await query(`SELECT * FROM crm_wa_chat_messages WHERE provider_message_id = 'wamid.e3'`)).rows[0];
  assert.equal(m.body, null);
  assert.ok(m.deleted_at);
  const shown = ok(await call('GET', `/sales/leads/${ids.chitra}/wa-chats`, { token: tokens.mona })).messages.find((x) => x.id === m.id);
  assert.equal(shown.deleted, true);
  // a deletion after the message, from the salesperson's side
  ok(await waHook(revoke('echo', { id: 'wamid.e2.del', original: 'wamid.e2', ts: at0 + 200 })));
  assert.equal((await query(`SELECT body FROM crm_wa_chat_messages WHERE provider_message_id = 'wamid.e2'`)).rows[0].body, null);
  // a removed message ignores later edits
  const removedId = Number((await query(`SELECT id FROM crm_wa_chat_messages WHERE provider_message_id = 'wamid.e1'`)).rows[0].id);
  ok(await call('POST', '/sales/my-whatsapp/remove', { token: tokens.mona, body: { message_ids: [removedId] } }));
  ok(await waHook(edit('in', { id: 'wamid.e1.edit3', original: 'wamid.e1', ts: at0 + 240, text: 'Back again?' })));
  assert.equal((await query('SELECT body FROM crm_wa_chat_messages WHERE id = $1', [removedId])).rows[0].body, null);
  // and a repeat of the removed message never brings it back
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011003', id: 'wamid.e1', ts: at0, text: 'Kit for 5 acres' }))));
  assert.equal(await count(`SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages WHERE provider_message_id = 'wamid.e1' AND removed_at IS NULL`), 0);
  // an edit for a chat that matches nothing: a count, nothing kept
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011998', id: 'wamid.x.edit', ts: at0, type: 'edit', extra: { edit: { original_message_id: 'wamid.x', message: { type: 'text', text: { body: 'secret' } } } } }))));
  assert.equal(await count(`SELECT COUNT(*)::int AS n FROM crm_wa_chat_pending WHERE body = 'secret'`), 0);
});

// ---------------------------------------------------------------- 6

test('6: kinds; reactions and the phone\'s contacts are never stored; do-not-sync stores only a count; a contact without a lead', async (t) => {
  if (skip(t)) return;
  const ts = now() - 900;
  const msgs = [
    ['wamid.k.loc', 'location', { location: { latitude: 11.1, longitude: 22.2, name: 'Sample farm' } }],
    ['wamid.k.card', 'contacts', { contacts: [{ name: { formatted_name: 'Someone Else' }, phones: [{ phone: '+91 98000 77777' }] }] }],
    ['wamid.k.voice', 'audio', { audio: { id: 'media-3', voice: true } }],
    ['wamid.k.react', 'reaction', { reaction: { message_id: 'wamid.e2', emoji: '👍' } }],
    ['wamid.k.odd', 'something_new', { something_new: { x: 1 } }],
    ['wamid.k.vid', 'video', { video: { id: 'media-4', caption: 'The field' } }],
  ];
  for (const [id, type, extra] of msgs) ok(await waHook(delivery(msgChange(MONA, { from: '919800011003', id, ts, type, extra }))));
  const rows = (await query(`SELECT provider_message_id, kind, body, file_name FROM crm_wa_chat_messages WHERE provider_message_id LIKE 'wamid.k.%' ORDER BY provider_message_id`)).rows;
  assert.deepEqual(rows, [
    { provider_message_id: 'wamid.k.card', kind: 'CONTACT', body: null, file_name: null },
    { provider_message_id: 'wamid.k.loc', kind: 'LOCATION', body: null, file_name: null },
    { provider_message_id: 'wamid.k.odd', kind: 'OTHER', body: null, file_name: null },
    { provider_message_id: 'wamid.k.vid', kind: 'VIDEO', body: 'The field', file_name: null },
    { provider_message_id: 'wamid.k.voice', kind: 'AUDIO', body: null, file_name: null },
  ]);
  // the phone's contacts: ignored, never stored
  const r = ok(await waHook(delivery({ field: 'smb_app_state_sync', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: MONA.display, phone_number_id: MONA.pnid }, state_sync: [{ type: 'contact', contact: { full_name: 'Phone Contact', phone_number: '919800055555' }, action: 'add', metadata: { timestamp: String(ts) } }] } })));
  assert.equal(r.ignored, 1);
  const dump = JSON.stringify((await query('SELECT * FROM crm_integration_events')).rows);
  assert.doesNotMatch(dump, /Phone Contact|919800055555/);
  // do-not-sync: Mona's own list stops her chats with Bina
  ok(await call('POST', '/sales/my-whatsapp/do-not-sync', { token: tokens.mona, body: { number: '9800011002' } }), 201);
  const binaBefore = (await chatRows(ids.bina)).length;
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011002', id: 'wamid.dns', text: 'Blocked' }))));
  assert.equal((await chatRows(ids.bina)).length, binaBefore);
  assert.equal(await dayCount(ids.monaNo, 'DO_NOT_SYNC'), 1);
  assert.equal(await count(`SELECT COUNT(*)::int AS n FROM crm_integration_events WHERE event_key LIKE '%wamid.dns%'`), 0);
  // a contact with no lead: stored with the contact and organization
  const { rows: acc } = await query(`INSERT INTO accounts (name, owner_user_id) VALUES ('Sample Traders', $1) RETURNING id`, [ids.mona]);
  const contact = ok(await call('POST', `/accounts/${acc[0].id}/contacts`, { token: tokens.admin, body: { full_name: 'Dev Sample', whatsapp: '9800011004' } }), 201).contact;
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011004', id: 'wamid.contact', text: 'From a customer' }))));
  const m = (await query(`SELECT lead_id, contact_id, account_id FROM crm_wa_chat_messages WHERE provider_message_id = 'wamid.contact'`)).rows[0];
  assert.deepEqual(m, { lead_id: null, contact_id: contact.id, account_id: acc[0].id });
  const org = ok(await call('GET', `/sales/accounts/${acc[0].id}/wa-chats`, { token: tokens.mona }));
  assert.equal(org.messages[0].body, 'From a customer');
});

// ---------------------------------------------------------------- 7

test('7: history arrives in pieces out of order, fills media in, never moves the lead; a decline is shown', async (t) => {
  if (skip(t)) return;
  const eshan = (await lead({ contact_name: 'Eshan Sample', phone: '9800011005', owner_user_id: ids.mona })).id;
  const before = await leadClocks(eshan);
  const t0 = now() - 40 * 86400;
  // the second piece first, with the newest messages (a few minutes old: still history, never live)
  ok(await waHook(delivery(historyChange(MONA, { phase: 0, chunk: 2, progress: 80, threads: [thread('919800011005', [hmsg('919800011005', 'wamid.h3', now() - 120, 'Newest'), hmsg(MONA.display, 'wamid.h4', now() - 60, 'Reply')])] }))));
  ok(await waHook(delivery(historyChange(MONA, { phase: 1, chunk: 1, progress: 40, threads: [thread('919800011005', [
    hmsg('919800011005', 'wamid.h1', t0, 'Old question'),
    { from: '919800011005', id: 'wamid.h2', timestamp: String(t0 + 60), type: 'media_placeholder', history_context: { status: 'READ' } },
  ])] }))));
  let rows = await chatRows(eshan);
  assert.deepEqual(rows.map((m) => [m.provider_message_id, m.direction, m.route, m.live, m.kind]), [
    ['wamid.h1', 'INBOUND', 'HISTORY', false, 'TEXT'], ['wamid.h2', 'INBOUND', 'HISTORY', false, 'MEDIA'],
    ['wamid.h3', 'INBOUND', 'HISTORY', false, 'TEXT'], ['wamid.h4', 'OUTBOUND', 'HISTORY', false, 'TEXT'],
  ]);
  assert.deepEqual(await leadClocks(eshan), before, 'history changes nothing on the lead, newest messages included');
  // the media that follows a placeholder fills in its kind and caption
  ok(await waHook(delivery(historyChange(MONA, { phase: 1, chunk: 2, progress: 100, threads: [], messages: [{ from: '919800011005', id: 'wamid.h2', timestamp: String(t0 + 60), type: 'image', image: { caption: 'Soil sample photo', mime_type: 'image/jpeg', id: 'media-5' } }] }))));
  rows = await chatRows(eshan);
  assert.equal(rows[1].kind, 'IMAGE');
  assert.equal(rows[1].body, 'Soil sample photo');
  const n = (await query('SELECT history_state, history_progress FROM crm_wa_staff_numbers WHERE id = $1', [ids.monaNo])).rows[0];
  assert.deepEqual(n, { history_state: 'DONE', history_progress: 100 });
  // the same piece again changes nothing
  ok(await waHook(delivery(historyChange(MONA, { phase: 0, chunk: 2, progress: 80, threads: [thread('919800011005', [hmsg('919800011005', 'wamid.h3', now() - 120, 'Newest')])] }))));
  assert.equal((await chatRows(eshan)).length, 4);
  // declined on the phone: Meta sends it with no entry wrapper
  ok(await waHook({ messaging_product: 'whatsapp', metadata: { display_phone_number: RAVI.display, phone_number_id: RAVI.pnid }, history: [{ errors: [{ code: 2593109, title: 'History sync is turned off by the business from the WhatsApp Business App', message: 'History sync is turned off by the business from the WhatsApp Business App', error_data: { details: 'History sharing is turned off by the business' } }] }] }));
  const ravi = ok(await call('GET', '/sales/wa-chat/numbers', { token: tokens.admin })).numbers.find((x) => x.id === ids.raviNo);
  assert.equal(ravi.official.history_state, 'DECLINED');
  assert.equal(ravi.official.history_error, 'Declined on the phone');
  // the day entries: one per lead, number and day, with no words
  const entries = (await query(`SELECT subject, body, actor_id FROM crm_lead_activities WHERE lead_id = $1 AND type = 'WHATSAPP_SYNC'`, [eshan])).rows;
  assert.equal(entries.length, 2);
  assert.ok(entries.every((e) => e.body === null && e.actor_id === null));
});

// ---------------------------------------------------------------- 8

test('8: "Import history": once, within 24 hours, with the number\'s own token; tokens are never returned; no other call to Meta', async (t) => {
  if (skip(t)) return;
  // Mona's history state is DONE from the deliveries above: asking again is refused
  assert.equal((await call('POST', `/sales/wa-chat/numbers/${ids.monaNo}/history`, { token: tokens.admin })).body.details.code, 'HISTORY_ASKED');
  // Ravi's was declined; reset it to try the request itself
  await query(`UPDATE crm_wa_staff_numbers SET history_state = 'NOT_ASKED', history_error = NULL WHERE id = $1`, [ids.raviNo]);
  assert.equal((await call('POST', `/sales/wa-chat/numbers/${ids.raviNo}/history`, { token: tokens.mona })).status, 403);
  const token = process.env.WHATSAPP_STAFF_TOKEN;
  delete process.env.WHATSAPP_STAFF_TOKEN;
  assert.equal((await call('POST', `/sales/wa-chat/numbers/${ids.raviNo}/history`, { token: tokens.admin })).body.details.code, 'NO_TOKEN');
  process.env.WHATSAPP_STAFF_TOKEN = token;
  await query(`UPDATE crm_wa_staff_numbers SET connected_at = now() - interval '25 hours' WHERE id = $1`, [ids.raviNo]);
  assert.equal((await call('POST', `/sales/wa-chat/numbers/${ids.raviNo}/history`, { token: tokens.admin })).body.details.code, 'HISTORY_TOO_LATE');
  const page = ok(await call('GET', '/sales/wa-chat/numbers', { token: tokens.admin }));
  assert.equal(page.numbers.find((x) => x.id === ids.raviNo).official.history_hours_left, 0, 'the button is hidden once 24 hours have passed');
  await query(`UPDATE crm_wa_staff_numbers SET connected_at = now() - interval '2 hours' WHERE id = $1`, [ids.raviNo]);
  const left = ok(await call('GET', '/sales/wa-chat/numbers', { token: tokens.admin })).numbers.find((x) => x.id === ids.raviNo).official;
  assert.ok(left.history_hours_left > 21 && left.history_hours_left < 23);
  assert.equal(left.connected_at_as_entered, true);
  const callsBefore = graphCalls.length;
  ok(await call('POST', `/sales/wa-chat/numbers/${ids.raviNo}/history`, { token: tokens.admin }));
  assert.equal(graphCalls.length, callsBefore + 1);
  const req = graphCalls.at(-1);
  assert.match(req.url, new RegExp(`/${RAVI.pnid}/smb_app_data$`));
  assert.deepEqual(req.body, { messaging_product: 'whatsapp', sync_type: 'history' });
  assert.equal(req.headers.authorization, 'Bearer test-staff-token-secret');
  assert.equal((await call('POST', `/sales/wa-chat/numbers/${ids.raviNo}/history`, { token: tokens.admin })).body.details.code, 'HISTORY_ASKED', 'once');
  // a partner that starts the import itself: no button
  await query(`UPDATE crm_wa_staff_numbers SET history_by_partner = TRUE, history_state = 'NOT_ASKED' WHERE id = $1`, [ids.raviNo]);
  assert.equal((await call('POST', `/sales/wa-chat/numbers/${ids.raviNo}/history`, { token: tokens.admin })).body.details.code, 'PARTNER_HISTORY');
  await query(`UPDATE crm_wa_staff_numbers SET history_by_partner = FALSE, history_state = 'ASKED' WHERE id = $1`, [ids.raviNo]);
  // tokens are never returned, anywhere chat sync answers
  for (const p of ['/sales/wa-chat/numbers', '/sales/wa-chat/settings', '/sales/my-whatsapp']) {
    assert.doesNotMatch((await call('GET', p, { token: tokens.admin })).text, /test-staff-token-secret|test-company-token/, p);
  }
  // every call to Meta so far is a history request
  assert.ok(graphCalls.every((c) => c.url.endsWith('/smb_app_data')));
});

// ---------------------------------------------------------------- 9

test('9: usernames: a remembered pair matches on another staff number; no pair for an unmatched message; chats to link, "Not a lead", linking', async (t) => {
  if (skip(t)) return;
  // a matched message with both a number and a user id is remembered
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011005', userId: 'IN.sample-user-eshan', id: 'wamid.u1', text: 'With my number' }))));
  assert.equal((await query(`SELECT number_normalized FROM crm_wa_user_pairs WHERE from_user_id = 'IN.sample-user-eshan'`)).rows[0].number_normalized, '919800011005');
  // later, the same person with a username and no number, on Ravi's number: matched by the pair
  const eshan = (await query(`SELECT id FROM crm_leads WHERE phone_normalized = '919800011005'`)).rows[0].id;
  ok(await waHook(delivery(msgChange(RAVI, { userId: 'IN.sample-user-eshan', id: 'wamid.u2', text: 'Now with a username' }))));
  const m = (await query(`SELECT lead_id, other_number, from_user_id, user_id FROM crm_wa_chat_messages WHERE provider_message_id = 'wamid.u2'`)).rows[0];
  assert.deepEqual(m, { lead_id: eshan, other_number: '919800011005', from_user_id: 'IN.sample-user-eshan', user_id: ids.ravi });
  // an unmatched message is never remembered
  ok(await waHook(delivery(msgChange(MONA, { from: '919800011997', userId: 'IN.sample-stranger', id: 'wamid.u3', text: 'Stranger' }))));
  assert.equal(await count(`SELECT COUNT(*)::int AS n FROM crm_wa_user_pairs WHERE from_user_id = 'IN.sample-stranger'`), 0);
  // no number and no pair: a chat to link, only for its salesperson, with no words
  ok(await waHook(delivery(msgChange(MONA, { userId: 'IN.sample-farid', id: 'wamid.u4', text: 'Do not keep these words', name: 'Farid Sample' }))));
  const mine = ok(await call('GET', '/sales/my-whatsapp', { token: tokens.mona })).chats_to_link;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].display_name, 'Farid Sample');
  assert.equal(ok(await call('GET', '/sales/my-whatsapp', { token: tokens.ravi })).chats_to_link.length, 0);
  assert.doesNotMatch(JSON.stringify((await query('SELECT * FROM crm_wa_chat_links')).rows), /Do not keep/);
  assert.equal(await count(`SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages WHERE body = 'Do not keep these words'`), 0);
  assert.doesNotMatch(JSON.stringify((await query('SELECT * FROM crm_integration_events')).rows), /Do not keep|IN\.sample-farid/);
  // "Not a lead": no name, no time; later messages are counted, not offered again; undo
  const linkId = mine[0].id;
  assert.equal((await call('POST', `/sales/my-whatsapp/links/${linkId}/not-a-lead`, { token: tokens.ravi })).status, 404, 'only its salesperson');
  ok(await call('POST', `/sales/my-whatsapp/links/${linkId}/not-a-lead`, { token: tokens.mona }));
  assert.deepEqual((await query('SELECT display_name, last_at, state FROM crm_wa_chat_links WHERE id = $1', [linkId])).rows[0], { display_name: null, last_at: null, state: 'NOT_A_LEAD' });
  const notLeads = await dayCount(ids.monaNo, 'NOT_A_LEAD');
  ok(await waHook(delivery(msgChange(MONA, { userId: 'IN.sample-farid', id: 'wamid.u5', text: 'Again', name: 'Farid Sample' }))));
  assert.equal(await dayCount(ids.monaNo, 'NOT_A_LEAD'), notLeads + 1);
  assert.equal((await query('SELECT display_name FROM crm_wa_chat_links WHERE id = $1', [linkId])).rows[0].display_name, null);
  ok(await call('POST', `/sales/my-whatsapp/links/${linkId}/undo`, { token: tokens.mona }));
  // linking: only a lead the salesperson may see; messages are stored from then on
  const farid = (await lead({ contact_name: 'Farid Sample', phone: '9800011006', owner_user_id: ids.mona })).id;
  ok(await call('POST', `/sales/wa-chat/links/${linkId}/link`, { token: tokens.mona, body: { lead_id: farid } }));
  assert.equal((await query(`SELECT number_normalized, source FROM crm_wa_user_pairs WHERE from_user_id = 'IN.sample-farid'`)).rows[0].source, 'LINK');
  assert.equal((await chatRows(farid)).length, 0, 'nothing from before the link');
  ok(await waHook(delivery(msgChange(MONA, { userId: 'IN.sample-farid', id: 'wamid.u6', text: 'After linking', name: 'Farid Sample' }))));
  assert.deepEqual((await chatRows(farid)).map((x) => x.body), ['After linking']);
  // chats to link are removed after 30 days
  ok(await waHook(delivery(msgChange(MONA, { userId: 'IN.sample-gopal', id: 'wamid.u7', text: 'Old', name: 'Gopal Sample' }))));
  await query(`UPDATE crm_wa_chat_links SET last_at = now() - interval '31 days', created_at = now() - interval '31 days' WHERE from_user_id = 'IN.sample-gopal'`);
  assert.equal((await runChatRetention()).links_removed, 1);
});

// ---------------------------------------------------------------- 10

test('10: the company number: a message with no "from" matches by a remembered pair, or is ignored; no lead is made, no 500', async (t) => {
  if (skip(t)) return;
  const leads = await leadsCount();
  const company = await companyRows();
  const r = await waHook(delivery(msgChange(COMPANY, { userId: 'IN.sample-nobody', id: 'wamid.c.nobody', text: 'No number' })));
  assert.equal(r.status, 200);
  assert.equal(r.body.ignored, 1);
  assert.equal(await leadsCount(), leads);
  assert.equal(await companyRows(), company);
  assert.equal((await query(`SELECT status FROM crm_integration_events WHERE provider = 'whatsapp' AND event_key = 'msg:wamid.c.nobody'`)).rows[0].status, 'IGNORED');
  // the same without metadata, as the existing helpers send
  assert.equal((await waHook({ entry: [{ changes: [{ value: { contacts: [{ user_id: 'IN.sample-nobody2', profile: { name: 'X' } }], messages: [{ from_user_id: 'IN.sample-nobody2', id: 'wamid.c.nobody2', timestamp: String(now()), type: 'text', text: { body: 'Hi' } }] } }] }] })).status, 200);
  assert.equal(await leadsCount(), leads);
  // a remembered pair: the company message is stored on the lead, as any other
  ok(await waHook(delivery(msgChange(COMPANY, { userId: 'IN.sample-user-eshan', id: 'wamid.c.eshan', text: 'To the company with a username' }))));
  const row = (await query(`SELECT phone_normalized, lead_id FROM crm_wa_messages WHERE provider_message_id = 'wamid.c.eshan'`)).rows[0];
  assert.equal(row.phone_normalized, '919800011005');
  assert.ok(row.lead_id);
  assert.equal(await leadsCount(), leads);
});

// ---------------------------------------------------------------- 11

test('11: disconnected and reconnected at Meta, by account id; the administrator and the person are told', async (t) => {
  if (skip(t)) return;
  ok(await waHook({ object: 'whatsapp_business_account', entry: [{ id: '555', time: now(), changes: [{ field: 'account_update', value: { event: 'PARTNER_REMOVED', waba_info: { waba_id: MONA.waba, owner_business_id: '1234' }, disconnection_info: { reason: 'COMPANION_INACTIVITY', initiated_by: 'SYSTEM' } } }] }] }));
  let n = ok(await call('GET', '/sales/wa-chat/numbers', { token: tokens.admin })).numbers.find((x) => x.id === ids.monaNo);
  assert.equal(n.meta_disconnected.reason, 'COMPANION_INACTIVITY');
  const told = (await query(`SELECT user_id, title FROM notifications WHERE type = 'crm_whatsapp' AND title LIKE '%was disconnected'`)).rows.map((r) => r.user_id);
  assert.ok(told.includes(ids.admin) && told.includes(ids.mona));
  // the same event again tells no one twice
  ok(await waHook({ object: 'whatsapp_business_account', entry: [{ id: '555', time: now(), changes: [{ field: 'account_update', value: { event: 'PARTNER_REMOVED', waba_info: { waba_id: MONA.waba }, disconnection_info: { reason: 'COMPANION_INACTIVITY' } } }] }] }));
  assert.equal(await count(`SELECT COUNT(*)::int AS n FROM notifications WHERE type = 'crm_whatsapp' AND title LIKE '%was disconnected' AND user_id = $1`, [ids.mona]), 1);
  // reconnected: the account id is in entry[].id
  ok(await waHook({ object: 'whatsapp_business_account', entry: [{ id: MONA.waba, time: now(), changes: [{ field: 'account_update', value: { event: 'ACCOUNT_RECONNECTED' } }] }] }));
  n = ok(await call('GET', '/sales/wa-chat/numbers', { token: tokens.admin })).numbers.find((x) => x.id === ids.monaNo);
  assert.equal(n.meta_disconnected, null);
  assert.equal(n.official.meta_state, 'CONNECTED');
  // an account that is no staff number's goes the company way, which ignores it as today
  const r = ok(await waHook({ object: 'whatsapp_business_account', entry: [{ id: '2000', time: now(), changes: [{ field: 'account_update', value: { event: 'ACCOUNT_OFFBOARDED' } }] }] }));
  assert.equal(r.chat_sync, undefined);
});

// ---------------------------------------------------------------- 12

test('12: who may post; deliveries over 1 MB on both addresses', async (t) => {
  if (skip(t)) return;
  const payload = delivery(msgChange(MONA, { from: '919800011001', id: 'wamid.p1', text: 'Via the partner' }));
  assert.equal((await waHook(payload, 'wrong-secret')).status, 401);
  assert.equal((await partnerHook(payload)).status, 404, 'no secret set: the address does not exist');
  process.env.WHATSAPP_CHAT_SYNC_PARTNER_SECRET = PARTNER;
  assert.equal((await partnerHook(payload, 'wrong-secret-of-the-same-length-000000')).status, 404);
  assert.equal((await partnerHook(payload, 'short')).status, 404);
  assert.equal(ok(await partnerHook(payload)).chat_sync, 1);
  assert.equal(await count(`SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages WHERE provider_message_id = 'wamid.p1'`), 1);
  // the partner address follows the same routing: a company-number delivery is today's path
  const company = await companyRows();
  ok(await partnerHook(delivery(msgChange(COMPANY, { from: '919800011001', id: 'wamid.p2', text: 'Company via partner' }))));
  assert.equal(await companyRows(), company + 1);
  // a history delivery of about 1.5 MB, matched and inserted in batches, on both addresses
  const big = (prefix) => delivery(historyChange(MONA, { phase: 2, chunk: 9, progress: 100, threads: [thread('919800011001', Array.from({ length: 2400 }, (_, i) => hmsg(i % 2 ? MONA.display : '919800011001', `${prefix}.${i}`, now() - 100 * 86400 + i * 61, `${'Sample words '.repeat(45)}${i}`)))] }));
  const one = big('wamid.big.meta');
  assert.ok(JSON.stringify(one).length > 1024 * 1024);
  ok(await waHook(one));
  ok(await partnerHook(big('wamid.big.partner')));
  assert.equal(await count(`SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages WHERE provider_message_id LIKE 'wamid.big.%'`), 4800);
  // anywhere else the limit is still 1 MB (refused as before this work: the error handler answers 500 for it)
  const tooBig = await call('POST', '/s/leads', { rawBody: JSON.stringify({ name: 'x'.repeat(1100 * 1024) }) });
  assert.ok(tooBig.status >= 400, String(tooBig.status));
  delete process.env.WHATSAPP_CHAT_SYNC_PARTNER_SECRET;
  assert.equal((await partnerHook(payload)).status, 404);
});

// ---------------------------------------------------------------- 13

test('13: never the company path, and nothing stored: switched off after use, paused, disconnected, removed', async (t) => {
  if (skip(t)) return;
  const stored = () => count('SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages');
  const leads = await leadsCount();
  const company = await companyRows();
  const optouts = await count('SELECT COUNT(*)::int AS n FROM crm_optouts');
  const timeline = await count('SELECT COUNT(*)::int AS n FROM crm_lead_activities');
  const counts = await count('SELECT COALESCE(SUM(n), 0)::int AS n FROM crm_wa_daily_counts');
  const before = await stored();
  let i = 0;
  const tryAll = async (label) => {
    for (const from of ['919800011001', '919800011996']) {
      i += 1;
      for (const send of [waHook, async (p) => { process.env.WHATSAPP_CHAT_SYNC_PARTNER_SECRET = PARTNER; const r = await partnerHook(p); delete process.env.WHATSAPP_CHAT_SYNC_PARTNER_SECRET; return r; }]) {
        ok(await send(delivery(msgChange(MONA, { from, id: `wamid.off.${label}.${i}.${send === waHook ? 'm' : 'p'}`, text: 'STOP' }))));
      }
      ok(await waHook(delivery(historyChange(MONA, { threads: [thread(from, [hmsg(from, `wamid.offh.${label}.${i}`, now() - 86400, 'Old')])] }))));
    }
    assert.equal(await stored(), before, label);
    assert.equal(await leadsCount(), leads, `${label}: no lead`);
    assert.equal(await companyRows(), company, `${label}: no company message`);
    assert.equal(await count('SELECT COUNT(*)::int AS n FROM crm_optouts'), optouts, `${label}: no opt-out`);
    assert.equal(await count('SELECT COUNT(*)::int AS n FROM crm_lead_activities'), timeline, `${label}: no timeline entry`);
    assert.equal(await count('SELECT COALESCE(SUM(n), 0)::int AS n FROM crm_wa_daily_counts'), counts, `${label}: nothing counted`);
  };
  await setChat({ enabled: false });
  await tryAll('switched-off');
  // with the company id empty too
  const companyId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  process.env.WHATSAPP_PHONE_NUMBER_ID = '';
  await tryAll('switched-off-no-company-id');
  process.env.WHATSAPP_PHONE_NUMBER_ID = companyId;
  await setChat({ enabled: true });
  ok(await call('POST', `/sales/my-whatsapp/numbers/${ids.monaNo}/pause`, { token: tokens.mona }));
  await tryAll('paused');
  await query(`UPDATE crm_wa_staff_numbers SET state = 'DISCONNECTED' WHERE id = $1`, [ids.monaNo]);
  await tryAll('disconnected');
  ok(await call('POST', `/sales/wa-chat/numbers/${ids.monaNo}/remove`, { token: tokens.admin }));
  await tryAll('removed');
  // a removed number keeps its ids, so its deliveries still never reach the company path, even once the number is added again
  ok(await call('POST', '/sales/wa-chat/numbers', { token: tokens.admin, body: { number: '9800090001', user_id: ids.mona } }), 201);
  await tryAll('removed-and-added-again');
});

test('14: the installed app takes chat files as a second share field; recordings stay first', async (t) => {
  if (skip(t)) return;
  const manifest = await (await realFetch(`${baseUrl}/manifest.webmanifest`)).json();
  assert.equal(manifest.share_target.action, '/share-recording');
  const [recording, chat] = manifest.share_target.params.files;
  assert.equal(recording.name, 'recording');
  assert.ok(recording.accept.includes('audio/*'));
  assert.equal(chat.name, 'chat');
  assert.deepEqual(chat.accept, ['text/plain', '.txt', 'application/zip', '.zip']);
});
