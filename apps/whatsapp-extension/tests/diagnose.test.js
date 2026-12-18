/**
 * Phase 1 of the fix for WhatsApp Web's late-2026 page: reading id shapes,
 * phone numbers shown as text, and the diagnose report, with made-up numbers
 * and no browser. The page itself is read in tests/page.e2e.mjs (Chromium).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import '../rows.js';
import '../selectors.js';
import '../diagnose.js';

const T = globalThis.TFWA;
const A = '919800000001';
const now = new Date(2026, 11, 17, 12, 0);
const desc = (dataId, { direction = 'INBOUND', via = 'CLASS', time = '10:32 am, 17/12/2026', media = null } = {}) => ({
  dataId, direction, directionVia: direction ? via : null, prePlainText: time ? `[${time}] Someone: ` : null, text: 'private words', media, deleted: false, edited: false,
});
const page = { ok: true, state: 'OK' };
const seen = (over = {}) => ({ number: null, source: null, reason: 'NO_NUMBER_SHOWN', panel: { all: 0, numbers: [] }, headerIsNumber: false, headerNumber: null, ...over });

test('id shapes: the old one, the bare ids WhatsApp Web shows now, albums and the rest', () => {
  assert.equal(T.idShape(`false_${A}@c.us_3EB0ABCDEF12`), 'OLD');
  assert.equal(T.idShape('3EB0A1B2C3D4E5F6A7B8C9'), 'BARE');
  assert.equal(T.idShape('A1B2C3D4E5F6A7B8C9D0E1F2A3B4C5D6'), 'BARE');
  assert.equal(T.idShape('album-A1B2C3D4E5F6A7B8C9D0E1F2A3B4C5D6-ABC-9'), 'ALBUM');
  assert.equal(T.idShape(`false_${A}@lid_3EB0ABCDEF12`), 'NOT_ONE_TO_ONE');
  assert.equal(T.idShape('false_120363000000000000@g.us_3EB0ABCDEF12'), 'NOT_ONE_TO_ONE');
  assert.equal(T.idShape('short'), 'OTHER');
  assert.equal(T.idShape('has spaces in it'), 'OTHER');
  assert.equal(T.idShape(''), 'NONE');
});

test('phone numbers as text: whole numbers only, 8 to 15 digits', () => {
  assert.equal(T.phoneDigits('+91 98000 00001'), A);
  assert.equal(T.phoneDigits('+91\u00a098000\u00a000001'), A);
  assert.equal(T.phoneDigits('098000-00001'), '09800000001');
  assert.equal(T.phoneDigits('(+91) 98000 00001'), A);
  for (const no of ['Asha Sample', 'Asha 98000 00001', 'Order 12345', '1234567', '+91 98000 00001 0000 0000', '', null, '10:32']) {
    assert.equal(T.phoneDigits(no), null, String(no));
  }
});

test('diagnose: a number from the header, sides read on every row', () => {
  const r = T.diagnose(null, {
    check: page, now,
    visible: seen({ number: A, source: 'HEADER', reason: null, headerIsNumber: true, headerNumber: A }),
    descs: [desc('3EB0A1B2C3D4E5F6A7B8C9'), desc('A1B2C3D4E5F6A7B8C9D0E1F2A3B4C5D6', { direction: 'OUTBOUND' })],
  });
  assert.deepEqual(r.identity, { number: '…0001', from: 'HEADER' });
  assert.equal(r.header.shows, 'a number …0001');
  assert.deepEqual(r.rows.id_shapes, { BARE: 2 });
  assert.deepEqual(r.rows.side, { INBOUND: 1, OUTBOUND: 1 });
  assert.equal(r.rows.with_readable_time, 2);
  assert.match(r.verdict[0], /…0001, read from the header/);
  assert.match(r.verdict[1], /read on every message/);
});

test('diagnose: a saved name with no number shown, and rows whose side is unknown', () => {
  const r = T.diagnose(null, {
    check: page, now, visible: seen(),
    descs: [desc('3EB0A1B2C3D4E5F6A7B8C9', { direction: null }), desc('album-A1B2C3D4E5F6A7B8C9D0E1F2A3B4C5D6-X-9', { time: null }), desc('3EB0A1B2C3D4E5F6A7B8C8')],
  });
  assert.deepEqual(r.identity, { number: null, why: 'NO_NUMBER_SHOWN' });
  assert.equal(r.header.shows, 'a name');
  assert.match(r.verdict[0], /Click the name at the top/);
  assert.ok(r.verdict.some((v) => /1 of 3 messages: received or sent could not be read/.test(v)));
  assert.deepEqual(r.recent.map((x) => x.id), ['BARE', 'ALBUM', 'BARE']);
});

test('diagnose: several numbers next to the name, or old ids naming another number, are flagged', () => {
  const several = T.diagnose(null, { check: page, now, visible: seen({ reason: 'PANEL_SEVERAL', panel: { all: 2, numbers: [A, '919800000002'] } }), descs: [] });
  assert.deepEqual(several.contact_info.numbers_next_to_header_name, ['…0001', '…0002']);
  assert.match(several.verdict[0], /more than one number/);
  const differ = T.diagnose(null, {
    check: page, now,
    visible: seen({ number: A, source: 'INFO_PANEL', reason: null, panel: { all: 1, numbers: [A] } }),
    descs: [desc(`false_919800000002@c.us_3EB0ABCDEF12`)],
  });
  assert.ok(differ.verdict.some((v) => /another number than the page shows/.test(v)));
});

test('diagnose: the report never holds message text, names or whole numbers', () => {
  const r = T.diagnose(null, {
    check: page, now,
    visible: seen({ number: A, source: 'INFO_PANEL', reason: null, panel: { all: 3, numbers: [A] } }),
    descs: [desc(`false_${A}@c.us_3EB0ABCDEF12`), desc('3EB0A1B2C3D4E5F6A7B8C9', { media: { kind: 'DOCUMENT', fileName: 'price list.pdf' } })],
  });
  const text = JSON.stringify(r);
  assert.ok(!text.includes('private words'));
  assert.ok(!text.includes('Someone'));
  assert.ok(!text.includes('price list'));
  assert.ok(!text.includes('3EB0'), 'no message ids');
  assert.ok(!/\d{5,}/.test(text), `no long digit runs: ${text}`);
});

test('diagnose: a page it cannot read says so', () => {
  assert.match(T.diagnose(null, { check: { ok: false, state: 'BROKEN' } }).verdict[0], /needs an update/);
  assert.match(T.diagnose(null, { check: { ok: false, state: 'NO_CHAT' } }).verdict[0], /Open a chat/);
});

test('sender names settle a row only when both names are tied to opposite sides', () => {
  const pre = (name) => `[10:32 am, 17/12/2026] ${name}: `;
  const d = (direction, via = direction ? 'TAIL' : null) => ({ direction, directionVia: via });
  assert.equal(T.senderOf(pre('Asha: Sample')), 'Asha: Sample');
  assert.equal(T.senderOf(null), null);

  let rows = T.settleBySender([d('OUTBOUND'), d('INBOUND'), d(null), d(null)], [pre('Me'), pre('Them'), pre('Them'), pre('Me')]);
  assert.deepEqual(rows.map((x) => [x.direction, x.directionVia]), [['OUTBOUND', 'TAIL'], ['INBOUND', 'TAIL'], ['INBOUND', 'SENDER'], ['OUTBOUND', 'SENDER']]);

  // one name only, a name seen on both sides, three names, both names on one side: nothing settled
  for (const [descs, pres] of [
    [[d('OUTBOUND'), d(null)], [pre('Me'), pre('Me')]],
    [[d('OUTBOUND'), d('INBOUND'), d('INBOUND'), d(null)], [pre('Me'), pre('Me'), pre('Them'), pre('Them')]],
    [[d('OUTBOUND'), d('INBOUND'), d(null)], [pre('Me'), pre('Them'), pre('Other')]],
    [[d('OUTBOUND'), d('OUTBOUND'), d(null)], [pre('Me'), pre('Them'), pre('Them')]],
  ]) {
    const out = T.settleBySender(descs, pres);
    assert.equal(out[out.length - 1].direction, null, JSON.stringify(pres));
  }

  // a conflict row stays a conflict
  rows = T.settleBySender([d('OUTBOUND'), d('INBOUND'), d(null, 'CONFLICT')], [pre('Me'), pre('Them'), pre('Them')]);
  assert.deepEqual([rows[2].direction, rows[2].directionVia], [null, 'CONFLICT']);
});
