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
 * Then checks: a lead's chat is copied; a stranger's is not; a live message
 * arrives; switching chats mid-way leaks nothing; a page it cannot read
 * stops it; pausing the number signs it out. No request reaches WhatsApp.
 */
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
const PORT = 4555;
const server = await new Promise((resolve) => { const s = createApp().listen(PORT, '127.0.0.1', () => resolve(s)); });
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
const rows = () => query(`SELECT other_number, direction, body, route, live FROM crm_wa_chat_messages WHERE removed_at IS NULL ORDER BY id`).then((r) => r.rows);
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
const fmt = (d) => `${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}, ${d.toLocaleDateString('en-GB')}`;
const ago = (min) => new Date(Date.now() - min * 60000);
let seq = 0;
const id = (out, n) => { seq += 1; return `${out}_${n}@c.us_3EB0${String(seq).padStart(10, '0')}`; };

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

  await step('a lead\'s chat is copied: what is on screen, then a live message', async () => {
    await page.evaluate(({ a, b, c }) => {
      window.defineChat('lead', 'Asha Sample', [a, b]);
      window.openChat('lead');
      window.__c = c;
    }, {
      a: { id: id(false, LEAD), time: fmt(ago(90)), text: 'Is the kit in stock?' },
      b: { id: id(true, LEAD), time: fmt(ago(88)), text: 'Yes, ₹500', out: true },
      c: null,
    });
    await waitFor(async () => (await rows()).length === 2);
    await page.evaluate((r) => window.addRow('lead', r), { id: id(false, LEAD), time: fmt(new Date()), text: 'Great, I will order' });
    await waitFor(async () => (await rows()).length === 3);
    const r = await rows();
    assert.ok(r.every((x) => x.other_number === LEAD && x.route === 'EXTENSION'));
    assert.equal(r[2].live, true);
    assert.equal(r[0].live, false);
  });

  await step('a stranger\'s chat is never sent', async () => {
    await page.evaluate((x) => { window.defineChat('stranger', 'Somebody', [x]); window.openChat('stranger'); }, { id: id(false, STRANGER), time: fmt(ago(5)), text: 'private words' });
    await new Promise((r) => setTimeout(r, 2500));
    assert.equal((await rows()).length, 3);
    assert.ok(!(await rows()).some((x) => x.body === 'private words'));
    assert.equal(await badgeState(), 'NOT_A_LEAD NOT_A_LEAD');
  });

  await step('switching chat right after a lead\'s new message leaks nothing into the next chat', async () => {
    await page.evaluate(() => window.openChat('lead'));
    await new Promise((r) => setTimeout(r, 1500));
    await page.evaluate(({ l, s }) => { window.addRow('lead', l); window.defineChat('s2', 'Someone else', [s]); window.openChat('s2'); }, {
      l: { id: id(false, LEAD), time: fmt(ago(1)), text: 'lead message before switching' },
      s: { id: id(false, STRANGER), time: fmt(ago(1)), text: 'stranger message after switching' },
    });
    await new Promise((r) => setTimeout(r, 3000));
    const r = await rows();
    assert.ok(!r.some((x) => x.body === 'stranger message after switching'));
    assert.ok(r.every((x) => x.other_number === LEAD));
  });

  await step('a page it cannot read stops it (needs update)', async () => {
    await page.evaluate(() => { window.openChat('lead'); });
    await new Promise((r) => setTimeout(r, 1500));
    await page.evaluate(() => window.breakPage());
    await new Promise((r) => setTimeout(r, 1000));
    const before = (await rows()).length;
    await page.evaluate((x) => window.addRow('lead', x), { id: id(false, LEAD), time: fmt(new Date()), text: 'after the page broke' });
    await new Promise((r) => setTimeout(r, 2500));
    assert.equal((await rows()).length, before);
    assert.equal(await badgeState(), 'NEEDS_UPDATE SELECTORS');
  });

  await step('pausing the number signs the extension out at once', async () => {
    await call('POST', `/sales/my-whatsapp/numbers/${numberId}/pause`, { token: tok.mona });
    const s = (await query('SELECT end_reason FROM crm_wa_ext_sessions ORDER BY id DESC LIMIT 1')).rows[0];
    assert.equal(s.end_reason, 'NUMBER_PAUSED');
    // the next thing the extension asks for is refused, and the badge says it is signed out
    await page.evaluate(() => window.openChat('lead'));
    await waitFor(async () => (await badgeState()).startsWith('SIGNED_OUT'));
  });

  await step('the lead page shows the copied chat as WhatsApp Web', async () => {
    const tab = (await call('GET', `/sales/leads/${leadId}/wa-chats`, { token: tok.mona })).json;
    assert.ok(JSON.stringify(tab).includes('Great, I will order'));
  });

  assert.ok(whatsappRequests.every((u) => u === 'https://web.whatsapp.com/'), `the extension made no request to WhatsApp: ${whatsappRequests.join(', ')}`);
  console.log(`\n${results.length} checks passed`);
} finally {
  await ctx.close();
  server.close();
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool();
  fs.rmSync(extDir, { recursive: true, force: true });
  fs.rmSync(profile, { recursive: true, force: true });
}
