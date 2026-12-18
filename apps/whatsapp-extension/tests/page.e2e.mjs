/**
 * Phase 1, in Chromium, with no TaskFlow server (not part of `npm test`; it
 * needs the pre-installed Chromium and Playwright from server/):
 *
 *   node apps/whatsapp-extension/tests/page.e2e.mjs
 *
 * 1. The page-reading code (selectors.js, rows.js, diagnose.js) on the
 *    stand-in page in WhatsApp Web's late-2026 shapes: bare ids, bubble
 *    classes, a contact info panel the person opens; made-up people.
 * 2. The real extension, loaded unpacked, in diagnose mode: the badge says so
 *    and the extension makes no request at all, to TaskFlow or to WhatsApp.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = path.resolve(here, '..');
const require = createRequire(path.resolve(here, '../../../server/package.json'));
const { chromium } = require('playwright');

const fixture = fs.readFileSync(path.join(here, 'fixtures/whatsapp-web.html'), 'utf8');
const results = [];
const step = async (name, fn) => { await fn(); results.push(name); console.log(`ok - ${name}`); };
let seq = 0;
const bare = () => { seq += 1; return `3EB0${String(seq).padStart(18, '0')}`; };
const time = '10:32, 17/12/2026';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tfwa-page-'));
const ctx = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', headless: true, locale: 'en-GB', args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
});
const requests = [];
ctx.on('request', (r) => { if (!r.url().startsWith('chrome-extension://')) requests.push(r.url()); });
await ctx.route('https://web.whatsapp.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: fixture }));

try {
  // ---------------------------------------------------------------- 1. the reading code on its own
  const page = await ctx.newPage();
  await page.goto('https://web.whatsapp.com/');
  for (const f of ['rows.js', 'selectors.js', 'diagnose.js']) await page.addScriptTag({ path: path.join(extDir, f) });
  // the extension's own copy runs in its isolated world; this copy is the page's, for reading results
  const read = () => page.evaluate(() => {
    const T = window.TFWA;
    return { visible: T.visibleChatNumber(document), rows: T.readMessages(document).map((d) => ({ shape: T.idShape(d.dataId), side: d.direction, via: d.directionVia })), report: T.diagnose(document) };
  });

  await step('an unsaved contact: the number comes from the header; sides from bubble classes', async () => {
    await page.evaluate(({ a, b }) => { window.defineChat('unsaved', '+91 98000 00001', [a, b]); window.openChat('unsaved'); },
      { a: { id: bare(), time, text: 'Is the kit in stock?' }, b: { id: bare(), time, text: 'Yes', out: true } });
    const r = await read();
    assert.equal(r.visible.number, '919800000001');
    assert.equal(r.visible.source, 'HEADER');
    assert.deepEqual(r.rows, [{ shape: 'BARE', side: 'INBOUND', via: 'CLASS' }, { shape: 'BARE', side: 'OUTBOUND', via: 'CLASS' }]);
    assert.deepEqual(r.report.identity, { number: '…0001', from: 'HEADER' });
  });

  await step('a saved name: no number until the person opens the contact info; then exactly that one', async () => {
    await page.evaluate((a) => { window.defineChat('saved', 'Asha Sample', [a]); window.openChat('saved'); }, { id: bare(), time, text: 'hello' });
    let r = await read();
    assert.equal(r.visible.number, null);
    assert.equal(r.visible.reason, 'NO_NUMBER_SHOWN');
    await page.evaluate(() => window.openInfo('Asha Sample', '+91 98000 00002'));
    r = await read();
    assert.equal(r.visible.number, '919800000002');
    assert.equal(r.visible.source, 'INFO_PANEL');
    assert.deepEqual(r.report.contact_info.numbers_next_to_header_name, ['…0002']);
  });

  await step('a contact info panel for another name is not taken for this chat', async () => {
    await page.evaluate(() => { window.openInfo('Someone Else', '+91 98000 00003'); });
    const r = await read();
    assert.equal(r.visible.number, null);
    assert.equal(r.visible.reason, 'NO_NUMBER_SHOWN');
    assert.equal(r.visible.panel.all, 1, 'it saw a number, but not beside this name');
  });

  await step('two numbers beside the name: cannot tell, nothing chosen', async () => {
    await page.evaluate(() => { window.openInfo('Asha Sample', ['+91 98000 00002', '+91 98000 00004']); });
    const r = await read();
    assert.equal(r.visible.number, null);
    assert.equal(r.visible.reason, 'PANEL_SEVERAL');
  });

  await step('a number in the chat list or in a message is never taken for the chat', async () => {
    await page.evaluate((a) => {
      window.closeInfo();
      document.getElementById('pane-side').innerHTML = '<div><span>Asha Sample</span></div><div><span>+91 98000 00005</span></div>';
      window.defineChat('saved2', 'Asha Sample', [a]); window.openChat('saved2');
    }, { id: bare(), time, text: '+91 98000 00006' });
    const r = await read();
    assert.equal(r.visible.number, null);
    assert.equal(r.visible.panel.all, 0);
  });

  await step('sides: ticks mean sent; no class and no ticks stays unknown', async () => {
    await page.evaluate(({ a, b }) => { window.defineChat('ticks', '+91 98000 00001', [a, b]); window.openChat('ticks'); },
      { a: { id: bare(), time, text: 'zebra words', out: true, side: 'ticks' }, b: { id: bare(), time, text: 'quokka words', side: 'none' } });
    const r = await read();
    assert.deepEqual(r.rows.map((x) => x.side), ['OUTBOUND', null]);
    assert.ok(r.report.verdict.some((v) => /1 of 2 messages/.test(v)));
  });

  await step('sides on the December 2026 page: tails, delivery status, then the sender name', async () => {
    // as the user's probe saw it: a received album, five sent (tail on the first only), one received;
    // plus a received follow-up with no tail, and a reply quoting a sent message
    const real = (over) => ({ id: bare(), time, text: 'zebra words', side: 'real', ...over });
    await page.evaluate((rows) => { window.defineChat('real', '+91 98000 00001', rows); window.openChat('real'); }, [
      { id: 'album-A1B2C3D4E5F6A7B8C9D0E1F2A3B4C5D6-ABC-9', side: 'real' },
      real({ out: true }),
      real({ out: true, tail: false }),
      { id: bare(), side: 'real', out: true, tail: false },
      real({ out: true, tail: false }),
      real({ out: true, tail: false }),
      real({}),
      real({ tail: false }),
      real({ tail: false, quote: true }),
    ]);
    const r = await read();
    assert.deepEqual(r.rows.map((x) => [x.side, x.via]), [
      ['INBOUND', 'TAIL'], ['OUTBOUND', 'TAIL'], ['OUTBOUND', 'STATUS'], ['OUTBOUND', 'STATUS'], ['OUTBOUND', 'STATUS'],
      ['OUTBOUND', 'STATUS'], ['INBOUND', 'TAIL'], ['INBOUND', 'SENDER'], ['INBOUND', 'SENDER'],
    ]);
    assert.ok(r.report.verdict.some((v) => /read on every message/.test(v)), JSON.stringify(r.report.verdict));
  });

  await step('sides: signs of both is a conflict, and the sender name is not used without both sides proven', async () => {
    await page.evaluate((rows) => { window.defineChat('odd', '+91 98000 00001', rows); window.openChat('odd'); }, [
      { id: bare(), time, text: 'zebra words', side: 'real', out: true },
      { id: bare(), time, text: 'zebra words', side: 'real', out: true, tail: false, status: false },
    ]);
    let r = await read();
    assert.deepEqual(r.rows.map((x) => x.side), ['OUTBOUND', null], 'one sender name only: the other side is not proven');
    await page.evaluate(() => {
      const row = document.querySelectorAll('#main [data-id]')[0];
      row.insertAdjacentHTML('afterbegin', '<span data-icon="tail-in"></span>');
    });
    r = await read();
    assert.deepEqual(r.rows.map((x) => [x.side, x.via]), [[null, 'CONFLICT'], [null, null]]);
    assert.ok(r.report.verdict.some((v) => /both received and sent/.test(v)));
  });

  await step('the chat list: how often it shows exactly a name (two contacts saved under one name)', async () => {
    const count = (name) => page.evaluate((n) => window.TFWA.chatListNameCount(document, n), name);
    await page.evaluate(() => window.setChatList(['Test', 'Asha Sample', 'Test', 'Testing']));
    assert.equal(await count('Test'), 2);
    assert.equal(await count('Asha Sample'), 1);
    assert.equal(await count('Nobody'), 0);
  });

  await step('the report never shows message text, names or whole numbers', async () => {
    const text = JSON.stringify((await read()).report);
    assert.ok(!/zebra|quokka|Asha|\d{5,}/.test(text), text);
  });
  await page.close();

  // ---------------------------------------------------------------- 2. the real extension in diagnose mode
  let [worker] = ctx.serviceWorkers();
  if (!worker) worker = await ctx.waitForEvent('serviceworker');
  const extId = new URL(worker.url()).host;

  await step('the extension page switches diagnose mode on', async () => {
    const opt = await ctx.newPage();
    await opt.goto(`chrome-extension://${extId}/options.html`);
    await opt.check('#diagnose');
    await opt.waitForFunction(() => /Diagnose mode is on/.test(document.getElementById('message').textContent));
    await opt.close();
  });

  await step('on WhatsApp Web the badge says diagnose, and nothing is requested', async () => {
    requests.length = 0;
    const wa = await ctx.newPage();
    await wa.goto('https://web.whatsapp.com/');
    await wa.evaluate(({ a }) => { window.defineChat('lead', '+91 98000 00001', [a]); window.openChat('lead'); }, { a: { id: bare(), time, text: 'hello' } });
    await wa.waitForFunction(() => document.querySelector('[data-taskflow-badge]')?.dataset.state === 'DIAGNOSE', null, { timeout: 15000 });
    await wa.evaluate(() => window.openInfo('+91 98000 00001', '+91 98000 00001'));
    await new Promise((r) => setTimeout(r, 6000)); // the extension looks again every 5 s
    assert.equal(await wa.evaluate(() => document.querySelector('[data-taskflow-badge]').dataset.state), 'DIAGNOSE');
    assert.deepEqual(requests, ['https://web.whatsapp.com/'], `only the page itself was loaded: ${requests.join(', ')}`);
    await wa.close();
  });

  console.log(`\n${results.length} checks passed`);
} finally {
  await ctx.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
