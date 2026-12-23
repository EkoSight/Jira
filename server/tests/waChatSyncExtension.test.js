/**
 * WhatsApp chat sync, Part D: the WhatsApp Web extension's server side
 * (docs/WHATSAPP_CHAT_SYNC.md), with made-up people and numbers. Nothing
 * reaches WhatsApp; the "extension" here is plain HTTP calls.
 *
 *   1  off: no codes, no pairing, until chat sync and the extension are allowed
 *   2  codes: only for one's own number that is switched on; five an hour
 *   3  pairing: single use, expiry, five wrong tries burn a code, the per-address limit
 *   4  /check: a lead gets a grant; anyone else gets a no, counted, nothing kept
 *   5  /messages: stored with route EXTENSION; settled; the same again; a chat file after it
 *   6  grants: another number, mixed items, a foreign or expired grant: the whole batch refused
 *   7  do-not-sync; a lead that stopped being visible
 *   8  a failure in the transaction: no `settled`
 *   9  revocation: pause, hand-over, removal, deactivation, settings off, expiry, idle
 *  10  versions; the rate limit; sign-ins for people; the .zip
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { query, closePool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { getSettings, updateSetting } from '../src/services/settings.js';
import { onUserDeactivated } from '../src/services/sales/waChatSync.js';
import { resetExtensionRate, signGrant } from '../src/services/sales/waChatSyncExtension.js';
import { fetchStatus, queueFetch, resetFetches, takeFetches } from '../src/services/sales/waChatSyncFetch.js';

let server;
let baseUrl;
let available = true;
const tokens = {};
const ids = {};

const call = async (method, p, { token, ext, body, headers = {}, rawBody = null, contentType = 'application/json' } = {}) => {
  const res = await fetch(`${baseUrl}/api/taskflow${p}`, {
    method,
    headers: {
      'content-type': contentType,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(ext ? { authorization: `Extension ${ext}` } : {}),
      ...headers,
    },
    body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf.toString('utf8');
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed, text, buf, headers: res.headers };
};
const ok = (res, status = 200) => { assert.equal(res.status, status, JSON.stringify(res.body)); return res.body; };
const skip = (t) => { if (!available) { t.skip('no database'); return true; } return false; };
const code = (res) => res.body?.details?.code ?? res.body?.code;
const count = async (sql, params = []) => (await query(sql, params)).rows[0].n;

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

// the numbers WhatsApp Web shows in its ids: with the country code
const ASHA = '919800021001';
const BINA = '919800021002';
const STRANGER = '919800029999';
const MONA_NO = '919800091001';
let seq = 0;
const item = (number, { out = false, text = 'Hello', at = new Date(Date.now() - 3600000), id = null, ...rest } = {}) => {
  seq += 1;
  return {
    providerId: `${out}_${number}@c.us_${id || `3EB0${String(seq).padStart(10, '0')}`}`,
    chatNumber: number, direction: out ? 'OUTBOUND' : 'INBOUND', kind: 'TEXT', body: text, sentAt: at.toISOString(), ...rest,
  };
};
/** Reads a .zip's central directory (enough for the files TaskFlow makes). */
function readZip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const total = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const out = {};
  for (let i = 0; i < total; i += 1) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30);
    const comment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    out[name] = method === 8 ? zlib.inflateRawSync(data) : data;
    p += 46 + nameLen + extra + comment;
  }
  return out;
}
const rowsFor = (leadId) => query('SELECT * FROM crm_wa_chat_messages WHERE lead_id = $1 AND removed_at IS NULL ORDER BY sent_at, id', [leadId]).then((r) => r.rows);

async function newCode(who = 'mona', numberId = ids.monaNo) {
  return ok(await call('POST', `/sales/my-whatsapp/numbers/${numberId}/extension-code`, { token: tokens[who] }), 201).code;
}
async function pairNew(who = 'mona', numberId = ids.monaNo) {
  await query('DELETE FROM crm_wa_ext_codes WHERE user_id = $1', [ids[who]]);
  const c = await newCode(who, numberId);
  return ok(await call('POST', '/wa-extension/pair', { body: { code: c, label: 'Test laptop' } }), 201).token;
}
async function grantFor(ext, number) {
  const r = ok(await call('POST', '/wa-extension/check', { ext, body: { number } }));
  assert.equal(r.store, true, JSON.stringify(r));
  return r.grant;
}
const send = (ext, number, grant, items) => call('POST', '/wa-extension/messages', { ext, body: { number, grant, items } });

before(async () => {
  assert.match(config.db.schema, /test/, 'refusing to run outside a test schema');
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('SAL', 'Sales', '#2a78d6', 1)`);
  await query(`INSERT INTO workflow_statuses (name, slug, stage, color, position, is_default) VALUES ('To Do','to-do','todo','#3b82f6',1,TRUE), ('Done','done','done','#22c55e',2,FALSE)`);
  ids.sales = (await query(`SELECT id FROM departments WHERE key = 'SAL'`)).rows[0].id;
  const password = await hashPassword('Password123!');
  for (const [key, name, role] of [['admin', 'Admin Sample', 'admin'], ['mona', 'Mona Sample', 'member'], ['ravi', 'Ravi Sample', 'member'], ['tara', 'Tara Sample', 'member']]) {
    const { rows } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password) VALUES ($1,$2,$3,$4,$5,FALSE) RETURNING id`,
      [name, `ext-${key}@example.com`, password, role, ids.sales],
    );
    ids[key] = rows[0].id;
  }
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  for (const key of ['admin', 'mona', 'ravi', 'tara']) {
    tokens[key] = (await call('POST', '/auth/login', { body: { email: `ext-${key}@example.com`, password: 'Password123!' } })).body.token;
  }
  ids.asha = (await lead({ contact_name: 'Asha Sample', phone: '9800021001', owner_user_id: ids.mona })).id;
  ids.bina = (await lead({ contact_name: 'Bina Sample', phone: '9800021002', owner_user_id: ids.mona })).id;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

// ---------------------------------------------------------------- 1

test('1: off until chat sync and the extension are both allowed', async (t) => {
  if (skip(t)) return;
  assert.equal(code(await call('POST', '/wa-extension/pair', { body: { code: 'ABCD-EFGH-JKLM' } })), 'CHAT_SYNC_OFF');
  await setChat({ enabled: true, keepMonths: 120, staffPolicy: { version: 1, en: 'Sample staff policy.', hi: '' } });
  // the published customer paragraph, so saving chat sync settings passes its gates
  await salesPatch((s) => ({ ...s, calls: { ...(s.calls || {}), privacyNoticePublished: { publishedAt: new Date().toISOString(), whatsapp: { en: 'Sample paragraph.', hi: '' } } } }));
  ids.monaNo = ok(await call('POST', '/sales/wa-chat/numbers', { token: tokens.admin, body: { number: MONA_NO, user_id: ids.mona, label: 'Mona work' } }), 201).id;
  ids.raviNo = ok(await call('POST', '/sales/wa-chat/numbers', { token: tokens.admin, body: { number: '9800091002', user_id: ids.ravi } }), 201).id;
  ids.taraNo = ok(await call('POST', '/sales/wa-chat/numbers', { token: tokens.admin, body: { number: '9800091003', user_id: ids.tara } }), 201).id;
  ok(await call('POST', `/sales/my-whatsapp/numbers/${ids.monaNo}/on`, { token: tokens.mona, body: { version: 1 } }));
  ok(await call('POST', `/sales/my-whatsapp/numbers/${ids.taraNo}/on`, { token: tokens.tara, body: { version: 1 } }));
  assert.equal(code(await call('POST', `/sales/my-whatsapp/numbers/${ids.monaNo}/extension-code`, { token: tokens.mona })), 'EXTENSION_OFF');
  assert.equal(code(await call('POST', '/wa-extension/pair', { body: { code: 'ABCD-EFGH-JKLM' } })), 'EXTENSION_OFF');
  assert.equal((await call('GET', '/sales/my-whatsapp/extension.zip', { token: tokens.mona })).status, 409);
  // the switch is an ordinary chat sync setting, saved by people with crm.settings
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { whatsapp: { chatSync: { extensionAllowed: true } } } }));
  assert.equal((await call('GET', '/sales/wa-chat/settings', { token: tokens.admin })).body.settings.extensionAllowed, true);
});

// ---------------------------------------------------------------- 2

test('2: a code only for one\'s own number that is on; five an hour', async (t) => {
  if (skip(t)) return;
  assert.equal((await call('POST', `/sales/my-whatsapp/numbers/${ids.monaNo}/extension-code`, { token: tokens.ravi })).status, 404, 'not Ravi\'s number');
  assert.equal(code(await call('POST', `/sales/my-whatsapp/numbers/${ids.raviNo}/extension-code`, { token: tokens.ravi })), 'NUMBER_NOT_ON', 'Ravi has not switched his on');
  const c = await newCode();
  assert.match(c, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const kept = (await query('SELECT code_key, code_hash FROM crm_wa_ext_codes WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [ids.mona])).rows[0];
  assert.equal(kept.code_key, c.slice(0, 4));
  assert.ok(!kept.code_hash.includes(c.replace(/-/g, '').slice(4)), 'the secret part is kept only as a hash');
  for (let i = 0; i < 4; i += 1) await newCode();
  const sixth = await call('POST', `/sales/my-whatsapp/numbers/${ids.monaNo}/extension-code`, { token: tokens.mona });
  assert.equal(sixth.status, 429);
  assert.equal(await count('SELECT COUNT(*)::int AS n FROM crm_wa_ext_codes WHERE user_id = $1 AND used_at IS NULL AND burned_at IS NULL', [ids.mona]), 1, 'a new code burns the earlier ones');
  await query('DELETE FROM crm_wa_ext_codes');
});

// ---------------------------------------------------------------- 3

test('3 (owner change 3): pairing is single use, expires, and is limited', async (t) => {
  if (skip(t)) return;
  const c = await newCode();
  const paired = ok(await call('POST', '/wa-extension/pair', { body: { code: c.toLowerCase(), label: 'Test laptop' } }), 201);
  assert.ok(paired.token.length > 30);
  assert.equal(paired.number.last4, '…1001');
  const s = (await query('SELECT * FROM crm_wa_ext_sessions WHERE id = $1', [paired.session_id])).rows[0];
  assert.notEqual(s.token_hash, paired.token, 'the token is kept only as a hash');
  assert.ok(new Date(s.expires_at) - Date.now() > 29 * 86400000 && new Date(s.expires_at) - Date.now() <= 30 * 86400000, 'thirty days');
  assert.equal((await call('POST', '/wa-extension/pair', { body: { code: c } })).status, 401, 'used once only');
  tokens.ext = paired.token;

  // expired
  const late = await newCode();
  await query(`UPDATE crm_wa_ext_codes SET expires_at = now() - interval '1 second' WHERE code_key = $1`, [late.slice(0, 4)]);
  assert.equal((await call('POST', '/wa-extension/pair', { body: { code: late } })).status, 401);

  // five wrong secrets burn the code, even for the right one after them
  const target = await newCode();
  const wrong = `${target.slice(0, 4)}-ZZZZ-ZZZZ`;
  for (let i = 0; i < 5; i += 1) assert.equal((await call('POST', '/wa-extension/pair', { body: { code: wrong } })).status, 401);
  const burned = (await query('SELECT burned_at, failed_attempts FROM crm_wa_ext_codes WHERE code_key = $1 ORDER BY id DESC LIMIT 1', [target.slice(0, 4)])).rows[0];
  assert.equal(burned.failed_attempts, 5);
  assert.ok(burned.burned_at);
  assert.equal((await call('POST', '/wa-extension/pair', { body: { code: target } })).status, 401);

  // twenty failures an hour from one address, then 429 even for a right code
  await query('DELETE FROM crm_wa_ext_pair_failures');
  for (let i = 0; i < 20; i += 1) await call('POST', '/wa-extension/pair', { body: { code: 'QQQQ-QQQQ-QQQQ' } });
  await query('DELETE FROM crm_wa_ext_codes');
  const fresh = await newCode();
  assert.equal((await call('POST', '/wa-extension/pair', { body: { code: fresh } })).status, 429);
  await query('DELETE FROM crm_wa_ext_pair_failures');
  assert.equal((await call('POST', '/wa-extension/pair', { body: { code: fresh } })).status, 201);
  await query('DELETE FROM crm_wa_ext_codes');

  // every other call needs the extension token, and the TaskFlow sign-in is not one
  assert.equal((await call('GET', '/wa-extension/config')).status, 401);
  assert.equal((await call('GET', '/wa-extension/config', { token: tokens.mona })).status, 401);
  const cfg = ok(await call('GET', '/wa-extension/config', { ext: tokens.ext }));
  assert.equal(cfg.number.id, ids.monaNo);
  assert.equal(cfg.batch_max, 200);
});

// ---------------------------------------------------------------- 4

test('4: /check gives a grant for a lead, and a counted no for anyone else', async (t) => {
  if (skip(t)) return;
  const yes = ok(await call('POST', '/wa-extension/check', { ext: tokens.ext, body: { number: ASHA } }));
  assert.equal(yes.store, true);
  assert.ok(yes.grant);
  assert.deepEqual(Object.keys(yes).sort(), ['grant', 'grant_minutes', 'reason', 'store'], 'never who the lead is');
  const before = await count(`SELECT COALESCE(SUM(n), 0)::int AS n FROM crm_wa_daily_counts WHERE staff_number_id = $1 AND kind = 'NOT_MATCHED'`, [ids.monaNo]);
  const no = ok(await call('POST', '/wa-extension/check', { ext: tokens.ext, body: { number: STRANGER } }));
  assert.deepEqual(no, { store: false, reason: 'NOT_A_LEAD' });
  assert.equal(await count(`SELECT COALESCE(SUM(n), 0)::int AS n FROM crm_wa_daily_counts WHERE staff_number_id = $1 AND kind = 'NOT_MATCHED'`, [ids.monaNo]), before + 1);
  assert.equal(ok(await call('POST', '/wa-extension/check', { ext: tokens.ext, body: { number: MONA_NO } })).reason, 'OWN_NUMBER');
  assert.equal((await call('POST', '/wa-extension/check', { ext: tokens.ext, body: { number: 'abc' } })).status, 400);
  assert.equal(await count('SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages'), 0);
});

// ---------------------------------------------------------------- 5

test('5 (owner change 4): stored with route EXTENSION, settled after the commit, repeats are harmless, files match', async (t) => {
  if (skip(t)) return;
  const grant = await grantFor(tokens.ext, ASHA);
  const items = [item(ASHA, { text: 'Is the kit in stock?' }), item(ASHA, { out: true, text: 'Yes, ₹500 🙂' }), item(ASHA, { at: new Date(Date.now() + 3 * 86400000), text: 'from the future' })];
  const r = ok(await send(tokens.ext, ASHA, grant, items));
  assert.equal(r.counts.new, 2);
  assert.deepEqual(r.settled.sort(), items.map((i) => i.providerId).sort(), 'every id is finished with, the refused one too');
  assert.deepEqual(r.rejected.map((x) => x.reason), ['FUTURE']);
  const rows = await rowsFor(ids.asha);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((x) => x.route === 'EXTENSION' && x.user_id === ids.mona && x.other_number === ASHA));
  assert.equal(rows[1].body, 'Yes, ₹500 🙂');
  assert.equal(rows[1].direction, 'OUTBOUND');
  assert.equal(rows[0].provider_message_id, items[0].providerId);
  // the same batch again (a retry that did arrive): nothing new, all settled
  const again = ok(await send(tokens.ext, ASHA, grant, items.slice(0, 2)));
  assert.equal(again.counts.new, 0);
  assert.equal(again.counts.already, 2);
  assert.equal(again.settled.length, 2);
  assert.equal((await rowsFor(ids.asha)).length, 2);
  // the lead's WhatsApp tab shows them to Mona
  const tab = ok(await call('GET', `/sales/leads/${ids.asha}/wa-chats`, { token: tokens.mona }));
  assert.ok(JSON.stringify(tab).includes('Is the kit in stock?'));

  // a chat file with the same messages adds nothing; one more message in it is added
  const at = new Date(rows[0].sent_at);
  const fmt = (d) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
    return `${p.day}/${p.month}/${p.year}, ${p.hour}:${p.minute}`;
  };
  const later = new Date(at.getTime() + 5 * 60000);
  const text = [
    `${fmt(at)} - Asha Sample: Is the kit in stock?`,
    `${fmt(new Date(rows[1].sent_at))} - Mona Sample: Yes, ₹500 🙂`,
    `${fmt(later)} - Asha Sample: Thanks, I will order`,
  ].join('\n');
  const imp = ok(await call('POST', `/sales/leads/${ids.asha}/wa-chats/import?number_id=${ids.monaNo}&own_name=${encodeURIComponent('Mona Sample')}&name_ticked=1&file_name=chat.txt`, { token: tokens.mona, rawBody: text, contentType: 'text/plain' }), 201);
  assert.equal(imp.counts.new, 1, JSON.stringify(imp.counts));
  assert.equal(imp.counts.already, 2);
  assert.equal((await rowsFor(ids.asha)).length, 3);
});

// ---------------------------------------------------------------- 6

test('6 (owner change 1): a batch must be wholly the granted chat, or nothing is stored', async (t) => {
  if (skip(t)) return;
  const before = await count('SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages');
  const grantA = await grantFor(tokens.ext, ASHA);
  // A's grant used for B's chat
  assert.equal(code(await send(tokens.ext, BINA, grantA, [item(BINA)])), 'CHAT_MISMATCH');
  // A's grant and A's number, with one of B's messages mixed in
  assert.equal(code(await send(tokens.ext, ASHA, grantA, [item(ASHA), item(BINA)])), 'CHAT_MISMATCH');
  // an item that says it is A's but whose id names B
  const sly = { ...item(BINA), chatNumber: ASHA };
  assert.equal(code(await send(tokens.ext, ASHA, grantA, [item(ASHA), sly])), 'CHAT_MISMATCH');
  // an id in another shape (a group, @lid, anything new)
  for (const bad of [`false_120363000000000000@g.us_3EB0AAAAAAAAAA_${ASHA}@c.us`, `false_${ASHA}@lid_3EB0AAAAAAAAAA`, 'something-new']) {
    assert.equal(code(await send(tokens.ext, ASHA, grantA, [{ ...item(ASHA), providerId: bad }])), 'CHAT_MISMATCH', bad);
  }
  // a direction that does not match the id
  assert.equal(code(await send(tokens.ext, ASHA, grantA, [{ ...item(ASHA), direction: 'OUTBOUND' }])), 'CHAT_MISMATCH');
  // no grant, a forged one, an expired one, another sign-in's
  assert.equal(code(await send(tokens.ext, ASHA, '', [item(ASHA)])), 'GRANT_INVALID');
  assert.equal(code(await send(tokens.ext, ASHA, `${grantA.split('.')[0]}.AAAA`, [item(ASHA)])), 'GRANT_INVALID');
  const session = (await query('SELECT id FROM crm_wa_ext_sessions WHERE ended_at IS NULL AND user_id = $1', [ids.mona])).rows[0].id;
  assert.equal(code(await send(tokens.ext, ASHA, signGrant(session, ASHA, Date.now() - 31 * 60000), [item(ASHA)])), 'GRANT_INVALID');
  const tara = await pairNew('tara', ids.taraNo);
  assert.equal(code(await send(tara, ASHA, grantA, [item(ASHA)])), 'GRANT_INVALID', 'Mona\'s grant is not Tara\'s');
  assert.equal(await count('SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages'), before, 'nothing of any refused batch was stored');
  // a grant Tara gets for the same chat is hers alone: Mona's sign-in cannot use it
  const taraCheck = ok(await call('POST', '/wa-extension/check', { ext: tara, body: { number: ASHA } }));
  if (taraCheck.store) assert.equal(code(await send(tokens.ext, ASHA, taraCheck.grant, [item(ASHA)])), 'GRANT_INVALID');
  assert.equal(await count('SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages'), before);
});

// ---------------------------------------------------------------- 6b

test('6b: web: ids (extension 1.1.0, WhatsApp Web without numbers in its ids) name the chat and state their side', async (t) => {
  if (skip(t)) return;
  const grant = await grantFor(tokens.ext, ASHA);
  const web = (number, { out = false, text = 'web hello', id = null, ...rest } = {}) => {
    seq += 1;
    return {
      providerId: `web:${number}:${id || `A1B2C3D4E5F6${String(seq).padStart(8, '0')}`}`,
      chatNumber: number, direction: out ? 'OUTBOUND' : 'INBOUND', kind: 'TEXT', body: text, sentAt: new Date(Date.now() - 1800000).toISOString(), ...rest,
    };
  };
  const before = (await rowsFor(ids.asha)).length;
  const a = web(ASHA, { text: 'web: received' });
  const b = web(ASHA, { out: true, text: 'web: sent' });
  const r = ok(await send(tokens.ext, ASHA, grant, [a, b]));
  assert.equal(r.counts.new, 2);
  assert.deepEqual(r.settled.sort(), [a.providerId, b.providerId].sort());
  const rows = (await rowsFor(ids.asha)).slice(before);
  assert.deepEqual(rows.map((x) => [x.direction, x.body, x.provider_message_id]), [['INBOUND', 'web: received', a.providerId], ['OUTBOUND', 'web: sent', b.providerId]]);
  // sent again (a lost acknowledgement): nothing new, all settled
  const again = ok(await send(tokens.ext, ASHA, grant, [a, b]));
  assert.equal(again.counts.new, 0);
  assert.equal(again.settled.length, 2);

  const n = await count('SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages');
  // the id names another chat; the item claims another chat; no side; a side that is not one; a bad id
  for (const bad of [
    web(BINA, { chatNumber: ASHA }),
    { ...web(ASHA), chatNumber: BINA },
    { ...web(ASHA), direction: undefined },
    { ...web(ASHA), providerId: `web:${ASHA}:has-dashes-in-it` },
    { ...web(ASHA), providerId: `web:${ASHA}` },
  ]) {
    assert.equal(code(await send(tokens.ext, ASHA, grant, [web(ASHA), bad])), 'CHAT_MISMATCH', JSON.stringify(bad));
  }
  // a side that is not one is refused by the route's checks before anything is read
  const sideways = await send(tokens.ext, ASHA, grant, [{ ...web(ASHA), direction: 'SIDEWAYS' }]);
  assert.equal(sideways.status, 400);
  assert.equal(await count('SELECT COUNT(*)::int AS n FROM crm_wa_chat_messages'), n, 'nothing of a refused batch was stored');
});

// ---------------------------------------------------------------- 7

test('7: do-not-sync stops a chat; so does a lead that is no longer visible', async (t) => {
  if (skip(t)) return;
  const grant = await grantFor(tokens.ext, BINA);
  ok(await call('POST', '/sales/my-whatsapp/do-not-sync', { token: tokens.mona, body: { number: BINA } }), 201);
  assert.equal(ok(await call('POST', '/wa-extension/check', { ext: tokens.ext, body: { number: BINA } })).reason, 'DO_NOT_SYNC');
  const items = [item(BINA)];
  const r = ok(await send(tokens.ext, BINA, grant, items));
  assert.equal(r.stop, 'DO_NOT_SYNC');
  assert.deepEqual(r.settled, [items[0].providerId]);
  assert.equal((await rowsFor(ids.bina)).length, 0);
  const entry = ok(await call('GET', '/sales/my-whatsapp/do-not-sync', { token: tokens.mona })).entries[0];
  ok(await call('POST', `/sales/my-whatsapp/do-not-sync/${entry.id}/remove`, { token: tokens.mona }));
  // the lead moves to someone Mona cannot see: the grant she holds no longer stores
  const g2 = await grantFor(tokens.ext, BINA);
  await query('UPDATE crm_leads SET owner_user_id = $2 WHERE id = $1', [ids.bina, ids.tara]);
  const gone = await send(tokens.ext, BINA, g2, [item(BINA)]);
  if (gone.status === 409) assert.equal(code(gone), 'NOT_A_LEAD');
  else assert.equal(gone.status, 200, 'Mona can still see it through her role');
  await query('UPDATE crm_leads SET owner_user_id = $2 WHERE id = $1', [ids.bina, ids.mona]);
});

// ---------------------------------------------------------------- 8

test('8 (owner change 4): when the transaction fails, nothing is settled', async (t) => {
  if (skip(t)) return;
  const grant = await grantFor(tokens.ext, ASHA);
  await query(`CREATE OR REPLACE FUNCTION tf_fail_ext() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'sample failure'; END $$ LANGUAGE plpgsql`);
  await query(`CREATE TRIGGER tf_fail_ext BEFORE INSERT ON crm_wa_chat_messages FOR EACH ROW WHEN (NEW.route = 'EXTENSION') EXECUTE FUNCTION tf_fail_ext()`);
  try {
    const before = (await rowsFor(ids.asha)).length;
    const r = await send(tokens.ext, ASHA, grant, [item(ASHA, { text: 'will fail' })]);
    assert.equal(r.status, 500);
    assert.equal(r.body?.settled, undefined, 'no settled list: the extension keeps the ids and retries');
    assert.equal((await rowsFor(ids.asha)).length, before);
  } finally {
    await query('DROP TRIGGER IF EXISTS tf_fail_ext ON crm_wa_chat_messages');
    await query('DROP FUNCTION IF EXISTS tf_fail_ext()');
  }
  const retry = ok(await send(tokens.ext, ASHA, grant, [item(ASHA, { text: 'will fail' })]));
  assert.equal(retry.counts.new, 1, 'the retry stores it');
});

// ---------------------------------------------------------------- 9

const ended = async (ext) => {
  const r = await call('GET', '/wa-extension/config', { ext });
  assert.equal(r.status, 401, JSON.stringify(r.body));
  return r.body.details?.reason;
};
const endReason = async (sessionWhere, params) => (await query(`SELECT end_reason FROM crm_wa_ext_sessions WHERE ${sessionWhere} ORDER BY id DESC LIMIT 1`, params)).rows[0]?.end_reason;

test('9 (owner change 3): revoked at once when the number stops being theirs or stops syncing', async (t) => {
  if (skip(t)) return;
  // pause by the person
  ok(await call('POST', `/sales/my-whatsapp/numbers/${ids.monaNo}/pause`, { token: tokens.mona }));
  assert.equal(await endReason('user_id = $1', [ids.mona]), 'NUMBER_PAUSED', 'ended in the same step');
  assert.equal(await ended(tokens.ext), 'NUMBER_PAUSED');
  ok(await call('POST', `/sales/my-whatsapp/numbers/${ids.monaNo}/on`, { token: tokens.mona, body: { version: 1 } }));
  assert.equal(await ended(tokens.ext), 'NUMBER_PAUSED', 'switching on again does not bring an old sign-in back');

  // hand-over to Ravi
  let ext = await pairNew();
  await query(`UPDATE crm_wa_staff_holders SET from_date = from_date - 10 WHERE staff_number_id = $1`, [ids.monaNo]);
  ok(await call('POST', `/sales/wa-chat/numbers/${ids.monaNo}/hand-over`, { token: tokens.admin, body: { user_id: ids.ravi } }));
  assert.equal(await endReason('user_id = $1', [ids.mona]), 'NUMBER_HANDED_OVER');
  assert.equal(await ended(ext), 'NUMBER_HANDED_OVER');

  // the second lock: a hand-over written straight into the table is caught on the next call too
  ext = await pairNew('tara', ids.taraNo);
  await query('UPDATE crm_wa_staff_holders SET user_id = $2 WHERE staff_number_id = $1 AND to_date IS NULL', [ids.taraNo, ids.ravi]);
  assert.equal(await ended(ext), 'NUMBER_HANDED_OVER');
  await query('UPDATE crm_wa_staff_holders SET user_id = $2 WHERE staff_number_id = $1 AND to_date IS NULL', [ids.taraNo, ids.tara]);

  // deactivation
  ext = await pairNew('tara', ids.taraNo);
  await query('UPDATE users SET is_active = FALSE WHERE id = $1', [ids.tara]);
  await onUserDeactivated(ids.tara, ids.admin);
  assert.equal(await endReason('user_id = $1', [ids.tara]), 'USER_DEACTIVATED');
  assert.equal(await ended(ext), 'USER_DEACTIVATED');
  await query('UPDATE users SET is_active = TRUE WHERE id = $1', [ids.tara]);
  await query(`UPDATE crm_wa_staff_numbers SET state = 'ON' WHERE id = $1`, [ids.taraNo]);

  // removal by an administrator
  ext = await pairNew('tara', ids.taraNo);
  ok(await call('POST', `/sales/wa-chat/numbers/${ids.taraNo}/remove`, { token: tokens.admin }));
  assert.equal(await ended(ext), 'NUMBER_REMOVED');

  // Mona gets a new number for the rest
  ids.monaNo = ok(await call('POST', '/sales/wa-chat/numbers', { token: tokens.admin, body: { number: '9800091011', user_id: ids.mona } }), 201).id;
  ok(await call('POST', `/sales/my-whatsapp/numbers/${ids.monaNo}/on`, { token: tokens.mona, body: { version: 1 } }));

  // the extension switched off in settings: every sign-in ends
  ext = await pairNew();
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { whatsapp: { chatSync: { extensionAllowed: false } } } }));
  assert.equal(await endReason('user_id = $1', [ids.mona]), 'EXTENSION_OFF');
  assert.equal(await ended(ext), 'EXTENSION_OFF');
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { whatsapp: { chatSync: { extensionAllowed: true } } } }));

  // thirty days, and seven idle days
  ext = await pairNew();
  await query(`UPDATE crm_wa_ext_sessions SET expires_at = now() - interval '1 minute' WHERE user_id = $1 AND ended_at IS NULL`, [ids.mona]);
  assert.equal(await ended(ext), 'EXPIRED');
  ext = await pairNew();
  await query(`UPDATE crm_wa_ext_sessions SET last_used_at = now() - interval '8 days' WHERE user_id = $1 AND ended_at IS NULL`, [ids.mona]);
  assert.equal(await ended(ext), 'IDLE');
  // the person signs out
  ext = await pairNew();
  ok(await call('POST', '/wa-extension/sign-out', { ext }));
  assert.equal(await ended(ext), 'SIGNED_OUT');
  tokens.ext = await pairNew();
});

// ---------------------------------------------------------------- 10

test('10: versions, the rate limit, sign-ins for people, and the .zip', async (t) => {
  if (skip(t)) return;
  const old = await call('GET', '/wa-extension/config', { ext: tokens.ext, headers: { 'x-extension-version': '0.9.0' } });
  assert.equal(old.status, 426);
  ok(await call('GET', '/wa-extension/config', { ext: tokens.ext, headers: { 'x-extension-version': '1.0.0' } }));

  resetExtensionRate();
  const grant = await grantFor(tokens.ext, ASHA);
  for (let i = 0; i < 3; i += 1) ok(await send(tokens.ext, ASHA, grant, Array.from({ length: 200 }, () => item(ASHA, { text: `bulk ${seq}` }))));
  assert.equal((await send(tokens.ext, ASHA, grant, [item(ASHA)])).status, 429);
  assert.equal(code(await send(tokens.ext, ASHA, grant, Array.from({ length: 201 }, () => item(ASHA)))), undefined, 'over 200 is refused by the shape check');
  resetExtensionRate();

  const mine = ok(await call('GET', '/sales/my-whatsapp/extension-sessions', { token: tokens.mona })).sessions;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].browser_label, 'Test laptop');
  assert.equal(ok(await call('GET', '/sales/my-whatsapp/extension-sessions', { token: tokens.ravi })).sessions.length, 0);
  const all = ok(await call('GET', '/sales/wa-chat/extension-sessions', { token: tokens.admin })).sessions;
  assert.ok(all.some((s) => s.id === mine[0].id));
  assert.equal((await call('GET', '/sales/wa-chat/extension-sessions', { token: tokens.mona })).status, 403);
  assert.equal((await call('POST', `/sales/my-whatsapp/extension-sessions/${mine[0].id}/end`, { token: tokens.ravi })).status, 404, 'not Ravi\'s');
  ok(await call('POST', `/sales/wa-chat/extension-sessions/${mine[0].id}/end`, { token: tokens.admin }));
  assert.equal(await ended(tokens.ext), 'ENDED_BY_ADMIN');

  // the .zip, made for this server
  const zip = await call('GET', '/sales/my-whatsapp/extension.zip', { token: tokens.mona });
  assert.equal(zip.status, 200);
  assert.equal(zip.headers.get('content-type'), 'application/zip');
  const files = readZip(zip.buf);
  const names = Object.keys(files);
  for (const f of ['manifest.json', 'background.js', 'content.js', 'rows.js', 'sync.js', 'cache.js', 'selectors.js', 'options.html', 'options.js', 'defaults.js', 'icons/icon-128.png',
    'allchats.js', 'wa-config.js', 'wa-adapter.js', 'vendor/wa-js.js', 'vendor/LICENSE', 'vendor/THIRD-PARTY.txt', 'vendor/README.md']) assert.ok(names.includes(f), f);
  // WA-JS exactly as vendored (4.8.6)
  assert.equal(crypto.createHash('sha256').update(files['vendor/wa-js.js']).digest('hex'), '7083613c1b5da452b13952ab9a3ca2479a737e447f3348d5e801326f890c42db');
  assert.ok(!names.some((n) => n.startsWith('tests/') || n === 'package.json' || n === 'README.md'), 'no tests or notes in it');
  const manifest = JSON.parse(files['manifest.json'].toString('utf8'));
  assert.deepEqual(manifest.host_permissions, ['https://web.whatsapp.com/*', `${new URL(baseUrl).origin}/*`]);
  assert.deepEqual(manifest.permissions, ['storage', 'scripting'], 'storage, and scripting for putting WA-JS in the page only when "Read all chats" is on');
  assert.ok(!manifest.content_scripts.some((c) => c.js.some((f) => /wa-js|wa-adapter|wa-config/.test(f))), 'WA-JS is not in the page unless switched on');
  assert.match(files['defaults.js'].toString('utf8'), new RegExp(`DEFAULT_API_BASE = "${baseUrl}/api/taskflow"`));
});

// ---------------------------------------------------------------- 11

test('11 (2.0, 2.2): "Read all chats" and new leads from any chat, each only when switched on, never for known numbers', async (t) => {
  if (skip(t)) return;
  resetExtensionRate();
  tokens.ext = await pairNew('mona');
  const NEW1 = '919800027001';
  const NEW2 = '919800027002';
  const RAVIS = '919800027003';
  const enquiry = { saved: false, name: 'New Farmer', firstInbound: true };
  const check = async (number, hints = {}) => ok(await (call('POST', '/wa-extension/check', { ext: tokens.ext, body: { number, ...hints } })));
  const leadsWith = (n) => count('SELECT count(*)::int AS n FROM crm_leads WHERE phone_normalized = $1', [n]);

  // both off: config says so, and nothing becomes a lead
  let cfg = ok(await call('GET', '/wa-extension/config', { ext: tokens.ext }));
  assert.equal(cfg.all_chats, false);
  assert.equal(cfg.create_leads, false);
  assert.equal((await check(NEW1, enquiry)).reason, 'NOT_A_LEAD');
  assert.equal(await leadsWith(NEW1), 0);

  // "Read all chats" alone: still no lead
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { whatsapp: { chatSync: { extensionAllChats: true } } } }));
  cfg = ok(await call('GET', '/wa-extension/config', { ext: tokens.ext }));
  assert.equal(cfg.all_chats, true);
  assert.equal(cfg.create_leads, false);
  assert.equal((await check(NEW1, enquiry)).reason, 'NOT_A_LEAD');
  assert.equal(await leadsWith(NEW1), 0);

  // and new leads: an unsaved number that wrote becomes Mona's lead, once
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { whatsapp: { chatSync: { extensionCreateLeads: true } } } }));
  const s = ok(await call('GET', '/sales/wa-chat/settings', { token: tokens.admin })).settings;
  assert.equal(s.extensionAllChats, true);
  assert.equal(s.extensionCreateLeads, true);
  assert.equal(ok(await call('GET', '/wa-extension/config', { ext: tokens.ext })).create_leads, true);
  assert.equal((await check(NEW1, {})).reason, 'NOT_A_LEAD', 'no hints (the open-chat mode): never a lead');
  assert.equal(await leadsWith(NEW1), 0);
  // 2.2: no chat is personal: a saved contact and a chat only Mona wrote in become leads too
  const SAVED = '919800027011';
  const OUT_ONLY = '919800027012';
  assert.equal((await check(SAVED, { saved: true, name: 'Cousin Sample', firstInbound: true })).reason, 'NEW_LEAD');
  assert.equal((await query('SELECT contact_name FROM crm_leads WHERE phone_normalized = $1', [SAVED])).rows[0].contact_name, 'Cousin Sample', 'named as saved on the phone');
  assert.equal((await check(OUT_ONLY, { saved: false, name: null, firstInbound: false })).reason, 'NEW_LEAD');
  assert.equal(await leadsWith(OUT_ONLY), 1);
  const { rows: [aud] } = await query(`SELECT detail FROM crm_audit_events WHERE action = 'WA_EXTENSION_LEAD_CREATED' ORDER BY id DESC LIMIT 1`);
  assert.deepEqual([aud.detail.saved, aud.detail.contact_wrote], [false, false]);
  const made = await check(NEW1, enquiry);
  assert.equal(made.store, true);
  assert.equal(made.reason, 'NEW_LEAD');
  assert.ok(made.grant);
  const { rows: [nl] } = await query('SELECT * FROM crm_leads WHERE phone_normalized = $1', [NEW1]);
  assert.equal(nl.owner_user_id, ids.mona);
  assert.equal(nl.contact_name, 'New Farmer');
  assert.equal(nl.category, 'UNCLASSIFIED');
  assert.equal(nl.source_system, 'whatsapp-web');
  assert.equal(nl.idempotency_key, `wa-web:${NEW1}`);
  assert.equal(await count(`SELECT count(*)::int AS n FROM crm_audit_events WHERE action = 'WA_EXTENSION_LEAD_CREATED' AND entity_id = $1`, [nl.id]), 1);
  assert.equal((await check(NEW1, enquiry)).reason, 'LEAD', 'the second time it is simply a lead');
  assert.equal(await leadsWith(NEW1), 1);
  // its chat is stored on it, with web: ids
  const it = { providerId: `web:${NEW1}:3EB0NEWLEAD00001`, chatNumber: NEW1, direction: 'INBOUND', kind: 'TEXT', body: 'Price of the kit?', sentAt: new Date(Date.now() - 60000).toISOString() };
  const r = ok(await send(tokens.ext, NEW1, made.grant, [it]));
  assert.deepEqual(r.settled, [it.providerId]);
  assert.equal((await rowsFor(nl.id)).length, 1);

  // no name: a placeholder
  assert.equal((await check(NEW2, { saved: false, firstInbound: true })).reason, 'NEW_LEAD');
  assert.equal((await query('SELECT contact_name FROM crm_leads WHERE phone_normalized = $1', [NEW2])).rows[0].contact_name, `WhatsApp ${NEW2}`);

  // a number someone else's lead has: never a second lead, whatever Mona can see
  await lead({ contact_name: 'Ravi Lead', phone: RAVIS, owner_user_id: ids.ravi });
  await check(RAVIS, enquiry);
  assert.equal(await leadsWith(RAVIS), 1);

  // do-not-sync and her own number come first
  ok(await call('POST', '/sales/my-whatsapp/do-not-sync', { token: tokens.mona, body: { number: '919800027004' } }), 201);
  assert.equal((await check('919800027004', enquiry)).reason, 'DO_NOT_SYNC');
  assert.equal((await check('919800091011', enquiry)).reason, 'OWN_NUMBER'); // her number since test 9
  assert.equal(await leadsWith('919800027004'), 0);

  // switching the extension off switches both off
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { whatsapp: { chatSync: { extensionAllowed: false } } } }));
  const off = ok(await call('GET', '/sales/wa-chat/settings', { token: tokens.admin })).settings;
  assert.equal(off.extensionAllChats, false);
  assert.equal(off.extensionCreateLeads, false);
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { whatsapp: { chatSync: { extensionAllowed: true, extensionAllChats: false, extensionCreateLeads: false } } } }));
});

test('12 (2.1): "Fetch WhatsApp chat" on a lead: for one\'s own extension only, queued → taken → done, shown on the lead', async (t) => {
  if (skip(t)) return;
  resetExtensionRate();
  resetFetches();
  const ext = await pairNew('mona');
  const fetchFor = (token, leadId) => call('POST', `/sales/leads/${leadId}/wa-chats/fetch`, { token });
  const status = async (token, leadId) => ok(await call('GET', `/sales/leads/${leadId}/wa-chats`, { token, ext: undefined }));

  // "Read all chats" off: no button, and the request is refused
  assert.equal((await status(tokens.mona, ids.asha)).extension_all_chats, false);
  let r = await fetchFor(tokens.mona, ids.asha);
  assert.equal(r.status, 409);
  assert.equal(code(r), 'ALL_CHATS_OFF');
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { whatsapp: { chatSync: { extensionAllChats: true } } } }));
  assert.equal((await status(tokens.mona, ids.asha)).extension_all_chats, true);

  // someone with no extension signed in is told so
  r = await fetchFor(tokens.ravi, ids.asha);
  assert.equal(r.status, 409);
  assert.equal(code(r), 'NO_EXTENSION');

  // Mona asks: her extension gets the lead's number, once
  const q = ok(await fetchFor(tokens.mona, ids.asha), 202);
  assert.equal(q.queued, true);
  assert.equal(q.sessions[0].label, 'Test laptop');
  let lf = (await status(tokens.mona, ids.asha)).fetch;
  assert.equal(lf.state, 'WAITING');
  assert.equal((await status(tokens.ravi, ids.asha)).fetch, null, 'each person sees only their own request');
  const got = ok(await call('GET', '/wa-extension/fetches', { ext })).fetches;
  assert.deepEqual(got, [{ id: q.id, numbers: [ASHA] }]);
  assert.deepEqual(ok(await call('GET', '/wa-extension/fetches', { ext })).fetches, [], 'taken: not handed out twice');
  assert.equal((await status(tokens.mona, ids.asha)).fetch.state, 'TAKEN');

  // another of her sign-ins cannot answer it; hers can, with counts and a reason only
  const other = await pairNew('mona');
  assert.equal(ok(await call('POST', `/wa-extension/fetches/${q.id}/done`, { ext: other, body: { reason: 'COPIED', found: true, messages: 3, copied: 3 } })).ok, false);
  assert.equal((await call('POST', `/wa-extension/fetches/${q.id}/done`, { ext: other, body: { reason: 'WHATEVER' } })).status, 400);
  // (pairing again ended the first sign-in, so take it again on the new one)
  resetFetches();
  const q2 = ok(await fetchFor(tokens.mona, ids.asha), 202);
  assert.deepEqual(ok(await call('GET', '/wa-extension/fetches', { ext: other })).fetches, [{ id: q2.id, numbers: [ASHA] }]);
  assert.equal(ok(await call('POST', `/wa-extension/fetches/${q2.id}/done`, { ext: other, body: { reason: 'COPIED', found: true, messages: 5, copied: 3 } })).ok, true);
  lf = (await status(tokens.mona, ids.asha)).fetch;
  assert.equal(lf.state, 'DONE');
  assert.deepEqual(lf.result, { reason: 'COPIED', found: true, messages: 5, copied: 3 });
  assert.equal(ok(await call('POST', `/wa-extension/fetches/${q2.id}/done`, { ext: other, body: { reason: 'FAILED' } })).ok, false, 'answered once');

  // pressing again replaces an unfinished request for the same lead
  const a = ok(await fetchFor(tokens.mona, ids.bina), 202);
  const b = ok(await fetchFor(tokens.mona, ids.bina), 202);
  assert.deepEqual(ok(await call('GET', '/wa-extension/fetches', { ext: other })).fetches.map((f) => f.id), [b.id]);
  assert.notEqual(a.id, b.id);

  // "Read all chats" switched off: the extension is handed nothing
  ok(await fetchFor(tokens.mona, ids.asha), 202);
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { whatsapp: { chatSync: { extensionAllChats: false } } } }));
  assert.deepEqual(ok(await call('GET', '/wa-extension/fetches', { ext: other })).fetches, []);

  // a lead with no number
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { whatsapp: { chatSync: { extensionAllChats: true } } } }));
  const noNumber = await lead({ contact_name: 'No Number Sample', phone: '9800099902', email: 'nonumber@example.com', owner_user_id: ids.mona });
  ok(await call('PATCH', `/sales/leads/${noNumber.id}`, { token: tokens.admin, body: { phone: null } }));
  r = await fetchFor(tokens.mona, noNumber.id);
  assert.equal(r.status, 409);
  assert.equal(code(r), 'NO_NUMBER');

  // a request nobody takes expires after 15 minutes; a taken one never answered is offered again after 3
  resetFetches();
  const t0 = Date.now();
  const w = queueFetch(ids.mona, ids.asha, [ASHA], t0);
  assert.equal(fetchStatus(ids.mona, ids.asha, t0 + 14 * 60000).state, 'WAITING');
  assert.equal(fetchStatus(ids.mona, ids.asha, t0 + 16 * 60000).state, 'EXPIRED');
  const ctx = { user: { id: ids.mona }, session: { id: 1 } };
  const w2 = queueFetch(ids.mona, ids.bina, [BINA], t0);
  assert.deepEqual(takeFetches(ctx, t0 + 1000).map((f) => f.id), [w2.id]);
  assert.deepEqual(takeFetches(ctx, t0 + 2 * 60000), []);
  assert.deepEqual(takeFetches(ctx, t0 + 4 * 60000).map((f) => f.id), [w2.id]);
  assert.ok(w.id);
  resetFetches();
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { whatsapp: { chatSync: { extensionAllChats: false } } } }));
});

test('13 (2.2): several leads share a number: a chat stays where it is; "Fetch WhatsApp chat" on another moves it there', async (t) => {
  if (skip(t)) return;
  resetExtensionRate();
  resetFetches();
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { whatsapp: { chatSync: { extensionAllChats: true } } } }));
  const ext = await pairNew('mona');
  const SHARED = '919800028001';
  const first = await lead({ contact_name: 'Shared One', phone: '9800028001', owner_user_id: ids.mona });
  const second = await lead({ contact_name: 'Shared Two', phone: '9800028099', whatsapp_phone: '9800028001', owner_user_id: ids.mona });
  const old = [item(SHARED, { text: 'shared: hello', at: new Date(Date.now() - 7200000) }), item(SHARED, { out: true, text: 'shared: answer', at: new Date(Date.now() - 7100000) })];
  ok(await send(ext, SHARED, await grantFor(ext, SHARED), old));
  assert.equal((await rowsFor(first.id)).length, 2, 'the lead with the number as its main phone');
  assert.equal((await rowsFor(second.id)).length, 0);

  // pressed on the second lead: the chat moves there, with what is new
  const q = ok(await call('POST', `/sales/leads/${second.id}/wa-chats/fetch`, { token: tokens.mona }), 202);
  assert.equal(ok(await call('GET', '/wa-extension/fetches', { ext })).fetches[0].id, q.id);
  assert.equal((await rowsFor(second.id)).length, 2, 'what is already in TaskFlow moves at once, before the extension sends anything');
  const g = await grantFor(ext, SHARED);
  const r = ok(await send(ext, SHARED, g, [...old, item(SHARED, { text: 'shared: new one', at: new Date(Date.now() - 600000) })]));
  assert.equal(r.counts.new, 1);
  assert.equal(r.counts.already, 2);
  assert.equal((await rowsFor(first.id)).length, 0, 'nothing left on the first lead');
  assert.deepEqual((await rowsFor(second.id)).map((x) => x.body), ['shared: hello', 'shared: answer', 'shared: new one']);
  assert.equal(await count('SELECT count(*)::int AS n FROM crm_wa_chat_summaries WHERE lead_id = $1', [first.id]), 0);
  assert.equal(await count('SELECT count(*)::int AS n FROM crm_wa_chat_summaries WHERE lead_id = $1', [second.id]), 1);
  assert.equal(await count(`SELECT count(*)::int AS n FROM crm_lead_activities WHERE lead_id = $1 AND type = 'WHATSAPP_SYNC'`, [first.id]), 0);
  assert.ok(await count(`SELECT count(*)::int AS n FROM crm_lead_activities WHERE lead_id = $1 AND type = 'WHATSAPP_SYNC'`, [second.id]) >= 1);
  const { rows: [moved] } = await query(`SELECT detail FROM crm_audit_events WHERE action = 'WA_CHAT_MOVED' AND entity_id = $1`, [second.id]);
  assert.deepEqual([moved.detail.from_lead_ids, moved.detail.messages], [[first.id], 2]);
  ok(await call('POST', `/wa-extension/fetches/${q.id}/done`, { ext, body: { reason: 'COPIED', found: true, messages: 3, copied: 1 } }));

  // after the fetch, new messages follow the chat to the second lead
  ok(await send(ext, SHARED, await grantFor(ext, SHARED), [item(SHARED, { text: 'shared: later', at: new Date(Date.now() - 60000) })]));
  assert.equal((await rowsFor(second.id)).length, 4);
  assert.equal((await rowsFor(first.id)).length, 0);
  resetFetches();
  ok(await call('PUT', '/sales/settings', { token: tokens.admin, body: { whatsapp: { chatSync: { extensionAllChats: false } } } }));
});
