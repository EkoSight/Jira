import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  CHAT_FILTER_KEYS, chatFilterActive, chipText, groupMessages, historyOffer, importParams, mergePages, messageText, numberName, whoseName,
} from '../src/lib/waChat.js';
import { ChatFileError, MAX_CHAT_BYTES, chatEntry, looksLikeZip, readChatFile, readZipChat, zipEntries } from '../src/lib/waChatZip.js';
import { CHAT_HOLD_MS, chatExpired, chatKey } from '../src/lib/sharedFiles.js';

// ---------------------------------------------------------------- a small zip writer for the tests

function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, 'utf8');
    const method = e.method ?? 8;
    const data = method === 8 ? deflateRawSync(raw) : raw;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(e.flags || 0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(e.flags || 0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(e.claimSize ?? raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const CHAT = '14/11/2026, 10:00 am - Asha Sample: नमस्ते 🙏\n14/11/2026, 10:01 am - Ravi Sample: <img src=x onerror=alert(1)>\n';

test('a .zip export: only the first chat text is read, photos and macOS leftovers are skipped', async () => {
  const zip = makeZip([
    { name: 'IMG-20261114-WA0001.jpg', data: Buffer.alloc(200_000, 7), method: 0 },
    { name: '__MACOSX/._WhatsApp Chat with Asha Sample.txt', data: 'junk' },
    { name: 'WhatsApp Chat with Asha Sample.txt', data: `﻿${CHAT}` },
    { name: 'other.txt', data: 'not this one' },
  ]);
  const blob = new Blob([zip]);
  assert.equal(await looksLikeZip(blob), true);
  const entries = await zipEntries(blob);
  assert.equal(entries.length, 4);
  assert.equal(chatEntry(entries).name, 'WhatsApp Chat with Asha Sample.txt');
  const r = await readZipChat(blob);
  assert.equal(r.text, CHAT, 'the text comes back whole, Hindi and emoji included, without the byte order mark');
  const file = new File([zip], 'WhatsApp Chat with Asha Sample.zip', { type: 'application/zip' });
  const read = await readChatFile(file);
  assert.equal(read.text, CHAT);
  assert.equal(read.fileName, 'WhatsApp Chat with Asha Sample.zip');
  // a stored (not compressed) entry reads too
  assert.equal((await readZipChat(new Blob([makeZip([{ name: '_chat.txt', data: CHAT, method: 0 }])]))).text, CHAT);
});

test('a .txt export is read as it is; each problem says what to do next', async () => {
  assert.equal((await readChatFile(new File([CHAT], 'WhatsApp Chat with Asha Sample.txt', { type: 'text/plain' }))).text, CHAT);
  const code = async (p) => { try { await p; return 'none'; } catch (err) { assert.ok(err instanceof ChatFileError); assert.ok(err.message.length > 10); return err.code; } };
  assert.equal(await code(readChatFile(new File([], 'empty.txt'))), 'EMPTY');
  assert.equal(await code(readChatFile(new File([Buffer.alloc(MAX_CHAT_BYTES + 1, 97)], 'big.txt'))), 'TOO_BIG');
  assert.equal(await code(readChatFile(new File([makeZip([{ name: 'IMG-1.jpg', data: 'x' }])], 'a.zip'))), 'NO_TEXT');
  assert.equal(await code(readChatFile(new File([makeZip([{ name: '_chat.txt', data: CHAT, flags: 1 }])], 'a.zip'))), 'LOCKED');
  assert.equal(await code(readChatFile(new File([makeZip([{ name: '_chat.txt', data: CHAT, claimSize: MAX_CHAT_BYTES + 1 }])], 'a.zip'))), 'TOO_BIG');
  // the directory says small, the data is bigger: decompression stops at 5 MB
  assert.equal(await code(readChatFile(new File([makeZip([{ name: '_chat.txt', data: Buffer.alloc(MAX_CHAT_BYTES + 10, 97), claimSize: 10 }])], 'a.zip'))), 'TOO_BIG');
  assert.equal(await code(readChatFile(new File(['PK\u0003\u0004 not really a zip at all, just text pretending'], 'a.zip'))), 'NOT_ZIP');
  const many = Array.from({ length: 2001 }, (_, i) => ({ name: `IMG-${i}.jpg`, data: 'x', method: 0 }));
  assert.equal(await code(readChatFile(new File([makeZip(many)], 'a.zip'))), 'TOO_MANY');
});

test('messages are grouped by number and person, oldest first inside a group, newest group first', () => {
  const m = (id, n, other, at) => ({ id: String(id), staff_number_id: n, other_number_last4: other, sent_at: at, readable: true, kind: 'TEXT', body: `m${id}` });
  const groups = groupMessages([
    m(4, 1, '…0001', '2026-11-14T10:05:00Z'), m(3, 2, '…0001', '2026-11-14T10:04:00Z'), m(2, 1, '…0001', '2026-11-14T10:01:00Z'), m(1, 1, '…0002', '2026-11-13T09:00:00Z'),
  ]);
  assert.deepEqual(groups.map((g) => g.key), ['1|…0001', '2|…0001', '1|…0002']);
  assert.deepEqual(groups[0].messages.map((x) => x.id), ['2', '4']);
  assert.deepEqual(mergePages([{ id: '1' }, { id: '2' }], [{ id: '2' }, { id: 3 }]).map((x) => String(x.id)), ['1', '2', '3']);
});

test('words show only when readable; media shows its kind and file name', () => {
  assert.equal(messageText({ readable: false, body: 'secret' }), null);
  assert.equal(messageText({ readable: true, deleted: true, body: null }), 'This message was deleted.');
  assert.equal(messageText({ readable: true, kind: 'IMAGE', file_name: 'IMG-1.jpg', body: 'the crop' }), 'Photo · IMG-1.jpg: the crop');
  assert.equal(messageText({ readable: true, kind: 'TEXT', body: '<b>as typed</b>' }), '<b>as typed</b>');
  assert.equal(whoseName({ earlier_holder: true }), 'An earlier holder of the number');
  assert.equal(chipText({ user_name: 'Mona Sample', staff_number: { label: 'Sales 1', number: '…0001' } }), 'Mona Sample · Sales 1');
  assert.equal(chipText({ earlier_holder: true, staff_number: { number: '…0001' } }), 'Earlier holder · …0001');
  assert.equal(numberName({ label: 'Sales 1', number: '919800090001' }), 'Sales 1 (919800090001)');
  assert.equal(numberName(null), 'A number no longer listed');
});

test('chat filters, import questions and the history window', () => {
  assert.deepEqual(CHAT_FILTER_KEYS, ['wa_chat_user', 'wa_chat_number', 'wa_chat_state', 'wa_chat_days']);
  assert.equal(chatFilterActive({ status: 'NEW' }), false);
  assert.equal(chatFilterActive({ wa_chat_state: 'they_last' }), true);
  assert.equal(chatFilterActive({ wa_chat_user: '' }), false);
  assert.deepEqual(importParams({ numberId: 3, ownName: '', nameTicked: true, fileName: 'a.txt' }), { number_id: 3, own_name: '', name_ticked: '1', file_name: 'a.txt' });
  assert.deepEqual(importParams({ numberId: 3, ownName: null }), { number_id: 3 });
  assert.equal(historyOffer({ history_state: 'NOT_ASKED', history_hours_left: 5.5 }).can, true);
  assert.match(historyOffer({ history_state: 'NOT_ASKED', history_hours_left: 5.5 }).text, /5 hours left.*as entered/);
  assert.equal(historyOffer({ history_state: 'NOT_ASKED', history_hours_left: 0 }).can, false);
  assert.equal(historyOffer({ history_state: 'DONE', history_hours_left: 3 }).can, false);
  assert.equal(historyOffer({ history_by_partner: true, history_hours_left: 3 }).can, false);
});

test('a shared chat file is held for an hour at most', () => {
  const now = Date.UTC(2026, 10, 14, 10);
  assert.equal(chatExpired(now - 10 * 60_000, now), false);
  assert.equal(chatExpired(now - CHAT_HOLD_MS - 1, now), true);
  assert.equal(chatExpired(null, now), true);
  assert.equal(chatExpired(now + 10 * 60_000, now), true, 'a time in the future is not trusted');
  assert.equal(chatKey('a b'), '/__shared/chat/a%20b');
});

test('fetchWords: one line for "Fetch WhatsApp chat", from waiting to each result', async () => {
  const { fetchWords } = await import('../src/lib/waChat.js');
  assert.equal(fetchWords(null), null);
  const waiting = fetchWords({ state: 'WAITING' }, { sessions: [{ label: 'Office laptop' }] });
  assert.match(waiting.text, /on Office laptop/);
  assert.equal(waiting.busy, true);
  assert.equal(fetchWords({ state: 'TAKEN' }).busy, true);
  assert.equal(fetchWords({ state: 'EXPIRED' }).tone, 'warning');
  const done = (result) => fetchWords({ state: 'DONE', result });
  assert.equal(done({ reason: 'COPIED', messages: 14, copied: 14 }).text, 'Copied 14 new messages.');
  assert.match(done({ reason: 'COPIED', messages: 5, copied: 1 }).text, /^Copied 1 new message \(4 were here already\)/);
  assert.match(done({ reason: 'ALREADY', messages: 3 }).text, /all were here already/);
  assert.match(done({ reason: 'ALREADY', messages: 0 }).text, /no messages from the last 30 days/);
  for (const reason of ['NOT_FOUND', 'NO_NUMBER', 'NOT_A_LEAD', 'DO_NOT_SYNC', 'OWN_NUMBER', 'NOT_ALL_CHATS', 'BUSY', 'FAILED']) {
    const w = done({ reason });
    assert.equal(w.tone, 'warning', reason);
    assert.equal(w.busy, false);
    assert.ok(w.text.length > 10);
  }
  assert.match(done({ reason: 'NOT_ALL_CHATS' }).text, /Reload WhatsApp Web/);
});
