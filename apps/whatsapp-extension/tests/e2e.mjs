/**
 * End to end, by hand (not part of `npm test`: it needs PostgreSQL and the
 * pre-installed Chromium):
 *
 *   cd server && node --env-file=.env.test ../apps/whatsapp-extension/tests/e2e.mjs
 *
 * Starts TaskFlow on a throw-away schema, sets up chat sync with made-up
 * people, downloads the extension .zip from TaskFlow, loads it unpacked in
 * Chromium, pairs it with a code, and opens a stand-in for WhatsApp Web
 * (tests/fixtures/whatsapp-web.html, served for https://web.whatsapp.com).
 * The page is shaped like WhatsApp Web since December 2026: message ids
 * without numbers, sides from bubble tails and delivery labels, a saved
 * contact's number only in the contact info panel. Requests to TaskFlow go
 * through a small proxy here that can drop them or lose their answers.
 *
 * Then checks: an unsaved lead's chat is copied, with a live message; a
 * stranger's is not; a saved contact is copied once its contact info is
 * opened, and remembered after; two contacts under one name are never mixed;
 * switching chats mid-way leaks nothing; a dropped request and a lost answer
 * are recovered without duplicates; a reload sends nothing twice; a page it
 * cannot read stops it; pausing the number signs it out. No request reaches
 * WhatsApp.
 */
import http from 'node:http';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '../../../server');
const require = createRequire(path.join(serverDir, 'package.json'));
const { chromium } = require('playwright');

process.env.DB_SCHEMA = 'taskflow_e2e_ext';
const { config } = await import(path.join(serverDir, 'src/config.js'));
const { createApp } = await import(path.join(serverDir, 'src/app.js'));
const { runMigrations } = await import(path.join(serverDir, 'src/db/migrate.js'));
const { query, closePool } = await import(path.join(serverDir, 'src/db/pool.js'));
const { hashPassword } = await import(path.join(serverDir, 'src/lib/password.js'));
const { getSettings, updateSetting } = await import(path.join(serverDir, 'src/services/settings.js'));

assert.match(config.db.schema, /e2e/);
await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
await runMigrations({ verbose: false });
await query(`INSERT INTO departments (key, name, color, position) VALUES ('SAL', 'Sales', '#2a78d6', 1)`);
await query(`INSERT INTO workflow_statuses (name, slug, stage, color, position, is_default) VALUES ('To Do','to-do','todo','#3b82f6',1,TRUE)`);
const dept = (await query(`SELECT id FROM departments WHERE key = 'SAL'`)).rows[0].id;
const pw = await hashPassword('Password123!');
const ids = {};
for (const [k, role] of [['admin', 'admin'], ['mona', 'member']]) {
  ids[k] = (await query(`INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password) VALUES ($1,$2,$3,$4,$5,FALSE) RETURNING id`,
    [`${k} Sample`, `e2e-${k}@example.com`, pw, role, dept])).rows[0].id;
}
const PORT = 4555; // the proxy, which is the TaskFlow address the extension knows
const APP_PORT = 4556;
const server = await new Promise((resolve) => { const s = createApp().listen(APP_PORT, '127.0.0.1', () => resolve(s)); });
// mode for /messages: pass, drop (TaskFlow never sees it), lost-ack (TaskFlow stores it, the answer is lost; once)
const proxyState = { mode: 'pass', check: 0, messages: 0 };
const proxy = await new Promise((resolve) => {
  const p = http.createServer((req, res) => {
    const isMessages = req.url.includes('/wa-extension/messages');
    if (req.url.includes('/wa-extension/check')) proxyState.check += 1;
    if (isMessages) proxyState.messages += 1;
    const mode = isMessages ? proxyState.mode : 'pass';
    if (mode === 'drop') { req.resume(); req.socket.destroy(); return; }
    const up = http.request({ host: '127.0.0.1', port: APP_PORT, path: req.url, method: req.method, headers: req.headers }, (ur) => {
      if (mode === 'lost-ack') { proxyState.mode = 'pass'; ur.resume(); ur.on('end', () => req.socket.destroy()); return; }
      res.writeHead(ur.statusCode, ur.headers);
      ur.pipe(res);
    });
    up.on('error', () => req.socket.destroy());
    req.pipe(up);
  });
  p.listen(PORT, '127.0.0.1', () => resolve(p));
});
const base = `http://localhost:${PORT}/api/taskflow`;
const call = async (method, p, { token, body } = {}) => {
  const res = await fetch(`${base}${p}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  try { json = JSON.parse(buf.toString('utf8')); } catch { /* binary */ }
  if (!res.ok) throw new Error(`${method} ${p}: ${res.status} ${buf.toString('utf8').slice(0, 300)}`);
  return { json, buf };
};
const tok = {};
for (const k of ['admin', 'mona']) tok[k] = (await call('POST', '/auth/login', { body: { email: `e2e-${k}@example.com`, password: 'Password123!' } })).json.token;
const all = await getSettings();
await updateSetting('crm', { ...all.crm, sales: { ...(all.crm.sales || {}),
  calls: { privacyNoticePublished: { publishedAt: new Date().toISOString(), whatsapp: { en: 'Sample paragraph.', hi: '' } } },
  whatsapp: { chatSync: { enabled: true, keepMonths: 24, extensionAllowed: true, staffPolicy: { version: 1, en: 'Sample policy.', hi: '' } } } } }, ids.admin);
const LEAD = '919800031001';
const STRANGER = '919800039999';
const LEAD_SHOWN = '+91 98000 31001'; // as WhatsApp Web shows a number
const STRANGER_SHOWN = '+91 98000 39999';
const leadId = (await call('POST', '/sales/leads', { token: tok.admin, body: { category: 'RETAILER', contact_name: 'Asha Sample', phone: '9800031001', owner_user_id: ids.mona } })).json.lead.id;
const numberId = (await call('POST', '/sales/wa-chat/numbers', { token: tok.admin, body: { number: '9800091001', user_id: ids.mona } })).json.id;
await call('POST', `/sales/my-whatsapp/numbers/${numberId}/on`, { token: tok.mona, body: { version: 1 } });

// the extension, as TaskFlow hands it out
const zip = (await call('GET', '/sales/my-whatsapp/extension.zip', { token: tok.mona })).buf;
const extDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tfwa-'));
{
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i += 1) {
    const size = zip.readUInt32LE(p + 20); const nl = zip.readUInt16LE(p + 28); const local = zip.readUInt32LE(p + 42);
    const name = zip.toString('utf8', p + 46, p + 46 + nl);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    fs.mkdirSync(path.dirname(path.join(extDir, name)), { recursive: true });
    fs.writeFileSync(path.join(extDir, name), zlib.inflateRawSync(zip.subarray(start, start + size)));
    p += 46 + nl + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
  }
}
const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
assert.deepEqual(manifest.host_permissions, ['https://web.whatsapp.com/*', `http://localhost:${PORT}/*`]);

const fixture = fs.readFileSync(path.join(here, 'fixtures/whatsapp-web.html'), 'utf8');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tfwa-profile-'));
const ctx = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', headless: true, args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`], locale: 'en-GB',
});
const whatsappRequests = [];
await ctx.route('https://web.whatsapp.com/**', (route) => {
  whatsappRequests.push(route.request().url());
  return route.fulfill({ status: 200, contentType: 'text/html', body: fixture });
});
let [worker] = ctx.serviceWorkers();
if (!worker) worker = await ctx.waitForEvent('serviceworker');
const extId = new URL(worker.url()).host;
if (process.env.E2E_DEBUG) {
  worker.on('console', (m) => console.log('[worker]', m.text()));
  ctx.on('page', (p) => p.on('console', (m) => console.log('[page]', m.text())));
}

const results = [];
const step = async (name, fn) => { await fn(); results.push(name); console.log(`ok - ${name}`); };
const rows = () => query(`SELECT other_number, direction, body, route, live, provider_message_id FROM crm_wa_chat_messages WHERE removed_at IS NULL ORDER BY id`).then((r) => r.rows);
const bodies = async () => (await rows()).map((x) => x.body);
let page;
const badgeState = () => page.evaluate(() => { const b = document.querySelector('[data-taskflow-badge]'); return b ? `${b.dataset.state} ${b.dataset.reason}`.trim() : 'no badge'; });
const waitFor = async (fn, ms = 30000) => {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error(`timed out; the badge says ${page ? await badgeState() : '?'}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (d) => `${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}, ${d.toLocaleDateString('en-GB')}`;
const ago = (min) => new Date(Date.now() - min * 60000);
let seq = 0;
// a row as WhatsApp Web shows it now: a bare id, the side from the tail and the delivery label
const msg = (text, { out = false, at = ago(90), tail = true } = {}) => { seq += 1; return { id: `3EB0${String(seq).padStart(16, '0')}`, side: 'real', out, tail, time: fmt(at), text }; };
const chats = {}; // what each stand-in chat holds, to set it up again after a reload
const define = (key, title, list) => { chats[key] = { title, rows: list }; return page.evaluate(({ k, t, r }) => window.defineChat(k, t, r), { k: key, t: title, r: list }); };
const addRow = (key, r) => { chats[key].rows.push(r); return page.evaluate(({ k, x }) => window.addRow(k, x), { k: key, x: r }); };
const open = (key) => page.evaluate((k) => window.openChat(k), key);

try {
  page = await ctx.newPage();
  await page.goto('https://web.whatsapp.com/');
  const badge = () => page.evaluate(() => document.querySelector('[data-taskflow-badge]') !== null);
  await step('the badge shows on WhatsApp Web, not signed in', async () => { await waitFor(badge); });

  await step('pairing with a code from My WhatsApp', async () => {
    const { code } = (await call('POST', `/sales/my-whatsapp/numbers/${numberId}/extension-code`, { token: tok.mona })).json;
    const opt = await ctx.newPage();
    await opt.goto(`chrome-extension://${extId}/options.html`);
    assert.equal(await opt.inputValue('#api'), base, 'the address comes filled in');
    await opt.fill('#code', code);
    await opt.fill('#label', 'E2E browser');
    await opt.click('button[type="submit"]');
    await opt.waitForSelector('#signed-in:not([hidden])');
    await opt.close();
  });

  await step('an unsaved lead (the header shows the number): what is on screen, then a live message', async () => {
    await define('lead', LEAD_SHOWN, [msg('Is the kit in stock?'), msg('Yes, ₹500', { out: true, at: ago(88) })]);
    await open('lead');
    await waitFor(async () => (await rows()).length === 2);
    await addRow('lead', msg('Great, I will order', { at: new Date(), tail: true }));
    await waitFor(async () => (await rows()).length === 3);
    const r = await rows();
    assert.ok(r.every((x) => x.other_number === LEAD && x.route === 'EXTENSION' && x.provider_message_id.startsWith(`web:${LEAD}:`)));
    assert.deepEqual(r.map((x) => x.direction), ['INBOUND', 'OUTBOUND', 'INBOUND']);
    assert.deepEqual(r.map((x) => x.live), [false, false, true]);
  });

  await step('a stranger\'s chat is never sent', async () => {
    await define('stranger', STRANGER_SHOWN, [msg('private words', { at: ago(5) })]);
    await open('stranger');
    await waitFor(async () => (await badgeState()) === 'NOT_A_LEAD NOT_A_LEAD');
    await pause(1500);
    assert.ok(!(await bodies()).includes('private words'));
  });

  await step('a saved contact: nothing until its contact info is opened, then copied, and remembered after', async () => {
    const checks = proxyState.check;
    await define('asha', 'Asha Sample', [msg('saved: hello', { at: ago(30) })]);
    await open('asha');
    await waitFor(async () => (await badgeState()) === 'NOT_IDENTIFIED NO_NUMBER_SHOWN');
    await pause(1500);
    assert.equal(proxyState.check, checks, 'TaskFlow is not even asked');
    await page.evaluate((n) => window.openInfo('Asha Sample', n), LEAD_SHOWN);
    await waitFor(async () => (await bodies()).includes('saved: hello'));
    await page.evaluate(() => window.closeInfo());
    await addRow('asha', msg('saved: with the info closed', { at: new Date() }));
    await waitFor(async () => (await bodies()).includes('saved: with the info closed'));
    // another chat, then back, with the info closed: the remembered name
    await open('stranger');
    await waitFor(async () => (await badgeState()).startsWith('NOT_A_LEAD'));
    await open('asha');
    await addRow('asha', msg('saved: remembered', { at: new Date() }));
    await waitFor(async () => (await bodies()).includes('saved: remembered'));
    assert.ok((await rows()).every((x) => x.other_number === LEAD));
  });

  await step('two contacts saved under one name: the second is never taken for the first', async () => {
    await page.evaluate(() => window.setChatList(['Test', 'Test', 'Asha Sample']));
    await define('t1', 'Test', [msg('test one: lead', { at: ago(20) })]);
    await define('t2', 'Test', [msg('test two: stranger', { at: ago(20) })]);
    await open('t1');
    await waitFor(async () => (await badgeState()) === 'NOT_IDENTIFIED AMBIGUOUS_NAME');
    await page.evaluate((n) => window.openInfo('Test', n), LEAD_SHOWN);
    await waitFor(async () => (await bodies()).includes('test one: lead'));
    await page.evaluate(() => window.closeInfo());
    // the other "Test" in the same pane: same header, other rows
    await page.evaluate(() => window.swapChat('t2'));
    await waitFor(async () => (await badgeState()) === 'NOT_IDENTIFIED AMBIGUOUS_NAME');
    const checks = proxyState.check;
    await page.evaluate((n) => window.openInfo('Test', n), STRANGER_SHOWN);
    await waitFor(async () => proxyState.check > checks && (await badgeState()).startsWith('NOT_A_LEAD'));
    await page.evaluate(() => window.closeInfo());
    await pause(1500);
    assert.ok(!(await bodies()).includes('test two: stranger'));
  });

  await step('the contact info shows another number for a remembered name: that name is never trusted again', async () => {
    await define('fake', 'Asha Sample', [msg('another Asha', { at: ago(10) })]);
    const checks = proxyState.check;
    await page.evaluate((n) => window.openInfo('Asha Sample', n), STRANGER_SHOWN);
    await open('fake');
    // TaskFlow was asked about the number the contact info shows (the badge already said NOT_A_LEAD before)
    await waitFor(async () => proxyState.check > checks && (await badgeState()).startsWith('NOT_A_LEAD'));
    await page.evaluate(() => window.closeInfo());
    await open('asha');
    await waitFor(async () => (await badgeState()) === 'NOT_IDENTIFIED AMBIGUOUS_NAME');
    await pause(1000);
    assert.ok(!(await bodies()).includes('another Asha'));
  });

  await step('switching chat right after a lead\'s new message leaks nothing into the next chat', async () => {
    await open('lead');
    await waitFor(async () => (await badgeState()).startsWith('SYNCED'));
    const l = msg('lead message before switching', { at: ago(1) });
    chats.lead.rows.push(l);
    await define('s2', STRANGER_SHOWN, [msg('stranger message after switching', { at: ago(1) })]);
    await page.evaluate((x) => { window.addRow('lead', x); window.swapChat('s2'); }, l);
    await pause(3000);
    const r = await rows();
    assert.ok(!r.some((x) => x.body === 'stranger message after switching'));
    assert.ok(r.every((x) => x.other_number === LEAD));
  });

  await step('a dropped request and a lost answer: retried, stored once', async () => {
    await open('lead');
    await waitFor(async () => (await bodies()).includes('lead message before switching'), 30000);
    await waitFor(async () => (await badgeState()).startsWith('SYNCED'));
    proxyState.mode = 'drop';
    const before = proxyState.messages;
    await addRow('lead', msg('sent while offline', { at: new Date() }));
    await waitFor(async () => proxyState.messages > before && (await badgeState()).startsWith('RETRYING'));
    proxyState.mode = 'pass';
    await waitFor(async () => (await bodies()).includes('sent while offline'));
    proxyState.mode = 'lost-ack';
    await addRow('lead', msg('answer lost', { at: new Date() }));
    await waitFor(async () => (await bodies()).includes('answer lost'));
    await waitFor(async () => (await badgeState()).startsWith('SYNCED'));
    const b = await bodies();
    assert.equal(b.filter((x) => x === 'sent while offline').length, 1);
    assert.equal(b.filter((x) => x === 'answer lost').length, 1);
  });

  await step('a reload sends nothing twice', async () => {
    const stored = (await rows()).length;
    const checks = proxyState.check;
    const sends = proxyState.messages;
    await page.reload();
    await waitFor(badge);
    await define('lead', chats.lead.title, chats.lead.rows);
    await open('lead');
    await waitFor(async () => proxyState.check > checks);
    await waitFor(async () => (await badgeState()).startsWith('SYNCED'));
    await pause(2000);
    assert.equal(proxyState.messages, sends, 'everything was confirmed before the reload');
    assert.equal((await rows()).length, stored);
  });

  await step('the extension page shows how syncing is going, with no names or numbers', async () => {
    const opt = await ctx.newPage();
    await opt.goto(`chrome-extension://${extId}/options.html`);
    await opt.waitForFunction(() => document.querySelectorAll('#health li').length > 3, null, { timeout: 15000 });
    const text = await opt.textContent('#health');
    assert.match(text, /Last copied: (just now|\d+ min ago)/);
    assert.ok(!/Asha|Test|98000|919800/.test(text), text);
    const h = await opt.evaluate(() => chrome.storage.local.get('health').then((x) => x.health));
    // counted since WhatsApp Web was (re)loaded: the reload above started it again
    assert.equal(h.state, 'SYNCED', JSON.stringify(h));
    assert.equal(h.pending, 0);
    assert.ok(h.last_sync_at && typeof h.retries === 'number');
    assert.ok(!/Asha|Test|98000|919800/.test(JSON.stringify(h)));
    await opt.close();
  });

  await step('a page it cannot read stops it (needs update)', async () => {
    await open('lead');
    await waitFor(async () => (await badgeState()).startsWith('SYNCED'));
    await page.evaluate(() => window.breakPage());
    await pause(1000);
    const before = (await rows()).length;
    await addRow('lead', msg('after the page broke', { at: new Date() }));
    await pause(2500);
    assert.equal((await rows()).length, before);
    assert.equal(await badgeState(), 'NEEDS_UPDATE SELECTORS');
  });

  await step('signing out forgets the remembered names', async () => {
    const opt = await ctx.newPage();
    await opt.goto(`chrome-extension://${extId}/options.html`);
    const keys = () => opt.evaluate(() => chrome.storage.local.get(null).then((x) => Object.keys(x).filter((k) => k.startsWith('names:'))));
    assert.equal((await keys()).length, 1);
    // pausing the number signs the extension out at once (the next call is refused)
    await call('POST', `/sales/my-whatsapp/numbers/${numberId}/pause`, { token: tok.mona });
    const s = (await query('SELECT end_reason FROM crm_wa_ext_sessions ORDER BY id DESC LIMIT 1')).rows[0];
    assert.equal(s.end_reason, 'NUMBER_PAUSED');
    await open('lead');
    await waitFor(async () => (await badgeState()).startsWith('SIGNED_OUT'));
    await waitFor(async () => (await keys()).length === 0);
    await opt.close();
  });

  await step('the lead page shows the copied chat as WhatsApp Web', async () => {
    const tab = (await call('GET', `/sales/leads/${leadId}/wa-chats`, { token: tok.mona })).json;
    assert.ok(JSON.stringify(tab).includes('Great, I will order'));
    assert.ok(JSON.stringify(tab).includes('saved: remembered'));
  });

  assert.ok(whatsappRequests.every((u) => u === 'https://web.whatsapp.com/'), `the extension made no request to WhatsApp: ${whatsappRequests.join(', ')}`);
  console.log(`\n${results.length} checks passed`);
} finally {
  await ctx.close();
  server.close();
  proxy.close();
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool();
  fs.rmSync(extDir, { recursive: true, force: true });
  fs.rmSync(profile, { recursive: true, force: true });
}
