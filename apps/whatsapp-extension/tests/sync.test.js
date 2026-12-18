/**
 * The extension's own logic, with made-up numbers and no browser:
 * reading rows strictly, identifying the open chat, the confirmed-only cache,
 * and the sync engine's rules on chat switches, failures and retries.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import '../rows.js';
import '../cache.js';
import '../sync.js';
import '../names.js';
import '../health.js';

const T = globalThis.TFWA;
const A = '919800000001';
const B = '919800000002';
const now = new Date(2026, 11, 17, 12, 0);
const row = (n, i, { out = false, text = `hello ${i}`, time = '10:32 am, 17/12/2026', media = null } = {}) => ({
  dataId: `${out}_${n}@c.us_3EB0${String(i).padStart(8, '0')}`, prePlainText: `[${time}] Someone: `, text, media, deleted: false, edited: false,
});

// ---------------------------------------------------------------- rows

test('data-id: only the exact one-to-one shape is read', () => {
  assert.deepEqual(T.parseDataId(`false_${A}@c.us_3EB0ABCDEF12`), { direction: 'INBOUND', number: A, id: '3EB0ABCDEF12', raw: `false_${A}@c.us_3EB0ABCDEF12` });
  assert.equal(T.parseDataId(`true_${A}@c.us_3EB0ABCDEF12`).direction, 'OUTBOUND');
  for (const bad of [
    `false_120363000000000000@g.us_3EB0ABCDEF12_${A}@c.us`, // group
    `false_${A}@lid_3EB0ABCDEF12`, // username-only
    'false_status@broadcast_3EB0ABCDEF12',
    `false_${A}@newsletter_3EB0ABCDEF12`,
    `maybe_${A}@c.us_3EB0ABCDEF12`,
    `false_${A}@c.us_short`,
    `false_${A}@c.us_3EB0ABCDEF12_extra`,
    `false_12@c.us_3EB0ABCDEF12`,
    '', null,
  ]) assert.equal(T.parseDataId(bad), null, String(bad));
});

test('times: 12- and 24-hour, day- and month-first, unsure ones refused', () => {
  const p = (v, order) => T.parsePrePlainText(v, { order, now });
  assert.equal(p('[10:32 am, 17/12/2026] Asha: ').at.getTime(), new Date(2026, 11, 17, 10, 32).getTime());
  assert.equal(p('[10:32 pm, 17/12/2026] Asha: ').at.getHours(), 22);
  assert.equal(p('[12:05 AM, 17/12/2026] Asha: ').at.getHours(), 0);
  assert.equal(p('[22:15, 12/17/2026] Asha: ').at.getDate(), 17);
  assert.equal(p('[22:15, 2026-12-17] Asha: ').at.getMonth(), 11);
  assert.equal(p('[09:01, 05/06/2026] Asha: ', 'dmy').at.getMonth(), 5);
  assert.equal(p('[09:01, 05/06/2026] Asha: ', 'mdy').at.getMonth(), 4);
  assert.equal(p('[09:01, 05/06/2026] Asha: ', null), null, 'ambiguous without the browser\'s order');
  assert.equal(p('[9:01 nachm., 17/12/2026] Asha: '), null, 'an am/pm word it does not know');
  assert.equal(p('[25:01, 17/12/2026] Asha: '), null);
  assert.equal(p('[10:00, 31/02/2026] Asha: '), null, 'no 31 February');
  assert.equal(p('[10:00, 17/12/2027] Asha: '), null, 'a year ahead');
  assert.equal(p('no brackets'), null);
  assert.equal(p('[10:32 am, 17/12/2026] Asha: ').sender, 'Asha');
});

test('readRow: other chats, unknown ids and unreadable times are skipped', () => {
  const ok = T.readRow(row(A, 1), { chat: A, now });
  assert.equal(ok.item.chatNumber, A);
  assert.equal(ok.item.direction, 'INBOUND');
  assert.equal(ok.item.body, 'hello 1');
  assert.equal(ok.item.live, false);
  assert.equal(T.readRow(row(B, 1), { chat: A, now }).skip, 'OTHER_CHAT');
  assert.equal(T.readRow({ ...row(A, 1), dataId: `false_${A}@lid_3EB0AAAAAAAA` }, { chat: A, now }).skip, 'NOT_ONE_TO_ONE');
  assert.equal(T.readRow({ ...row(A, 1), dataId: 'x' }, { chat: A, now }).skip, 'UNKNOWN_ID');
  assert.equal(T.readRow({ ...row(A, 1), prePlainText: null }, { chat: A, now }).skip, 'NO_TIME');
  const media = T.readRow(row(A, 2, { text: '', media: { kind: 'DOCUMENT', fileName: 'quote.pdf' } }), { chat: A, now });
  assert.equal(media.item.kind, 'DOCUMENT');
  assert.equal(media.item.fileName, 'quote.pdf');
  assert.equal(media.item.body, null);
  const live = T.readRow(row(A, 3, { time: '11:58 am, 17/12/2026' }), { chat: A, now, live: true });
  assert.equal(live.item.live, true, 'appeared while open and within 5 minutes');
  assert.equal(T.readRow(row(A, 4), { chat: A, now, live: true }).item.live, false, 'an old row that renders later is not live');
});

test('identifyChat: one number, or no chat at all', () => {
  assert.deepEqual(T.identifyChat([row(A, 1), row(A, 2, { out: true })]), { number: A, reason: null });
  assert.equal(T.identifyChat([row(A, 1), row(B, 2)]).reason, 'MIXED_NUMBERS');
  assert.equal(T.identifyChat([row(A, 1), { dataId: `false_120363000000000000@g.us_3EB0ABCDEF12_${A}@c.us` }]).reason, 'NOT_ONE_TO_ONE');
  assert.equal(T.identifyChat([{ dataId: 'something new' }]).reason, 'NO_READABLE_ROWS');
  assert.equal(T.identifyChat([]).reason, 'NO_READABLE_ROWS');
});

// ---------------------------------------------------------------- the cache

const memoryStore = () => { const m = new Map(); return { m, get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } }; };

test('cache: only confirmed ids, per chat, bounded and aged', async () => {
  let t = 1_000_000;
  const store = memoryStore();
  const c = new T.SyncedCache(store, { now: () => t });
  await c.confirm(A, ['x1', 'x2']);
  assert.equal(await c.has(A, 'x1'), true);
  assert.equal(await c.has(B, 'x1'), false, 'per chat');
  const many = Array.from({ length: T.CACHE_MAX_PER_CHAT + 10 }, (_, i) => `m${i}`);
  await c.confirm(A, many);
  assert.equal(await c.size(A), T.CACHE_MAX_PER_CHAT);
  assert.equal(await c.has(A, 'x1'), false, 'the oldest go first');
  t += 61 * 86400000;
  const fresh = new T.SyncedCache(store, { now: () => t });
  assert.equal(await fresh.size(A), 0, 'older than 60 days');
});

// ---------------------------------------------------------------- the engine

/** A transport whose answers the test gives, one request at a time. */
function fakeTransport() {
  const t = {
    calls: [], changed: [], waiting: [],
    chatChanged(gen) { t.changed.push(gen); for (const w of t.waiting) if (w.gen < gen) w.resolve({ ok: false, status: 0, aborted: true, body: {} }); },
    check(number, gen) { return t.push('check', { number }, gen); },
    send(payload, gen) { return t.push('send', payload, gen); },
    push(kind, payload, gen) {
      return new Promise((resolve) => { const w = { kind, payload, gen, resolve }; t.calls.push(w); t.waiting.push(w); });
    },
    next(kind) {
      const w = t.waiting.find((x) => x.kind === kind);
      assert.ok(w, `a ${kind} request is waiting`);
      t.waiting.splice(t.waiting.indexOf(w), 1);
      return w;
    },
  };
  return t;
}

const tick = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 10; i += 1) await tick(); }

function engine({ random = () => 0.5, store = memoryStore() } = {}) {
  const transport = fakeTransport();
  const cache = new T.SyncedCache(store);
  const timers = [];
  const states = [];
  const skips = [];
  const sync = new T.ChatSync({
    transport, cache, onState: (s) => states.push(s), onSkip: (r) => skips.push(r), now: () => now, order: 'dmy', random,
    setTimer: (fn, ms) => { const h = { fn, ms }; timers.push(h); return h; }, clearTimer: (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); },
  });
  const runTimers = async () => { while (timers.length) { const h = timers.shift(); h.fn(); await settle(); } };
  return { sync, transport, cache, timers, states, skips, runTimers };
}

test('engine: nothing is sent before the server allows the chat; then it is sent and confirmed', async () => {
  const { sync, transport, cache, runTimers } = engine();
  sync.openChat([row(A, 1), row(A, 2)]);
  await settle();
  const check = transport.next('check');
  assert.equal(check.payload.number, A);
  assert.equal(transport.calls.filter((c) => c.kind === 'send').length, 0);
  check.resolve({ ok: true, status: 200, body: { store: true, grant: 'G-A' } });
  await settle();
  await runTimers();
  const send = transport.next('send');
  assert.equal(send.payload.grant, 'G-A');
  assert.deepEqual(send.payload.items.map((i) => i.chatNumber), [A, A]);
  assert.equal(await cache.has(A, send.payload.items[0].providerId), false, 'not marked before the answer');
  send.resolve({ ok: true, status: 200, body: { settled: send.payload.items.map((i) => i.providerId), counts: { new: 2 } } });
  await settle();
  assert.equal(await cache.has(A, send.payload.items[0].providerId), true);
  assert.equal(sync.state.name, 'SYNCED');
});

test('engine: a chat that is not a lead sends nothing at all', async () => {
  const { sync, transport, runTimers } = engine();
  sync.openChat([row(B, 1)]);
  await settle();
  transport.next('check').resolve({ ok: true, status: 200, body: { store: false, reason: 'NOT_A_LEAD' } });
  await settle();
  await sync.addRows([row(B, 2)]);
  await runTimers();
  assert.equal(transport.calls.filter((c) => c.kind === 'send').length, 0);
  assert.equal(sync.state.name, 'NOT_A_LEAD');
});

test('engine (owner change 1): switching chat cancels the old batch, drops its queue and grant, and ignores its answer', async () => {
  const { sync, transport, cache, runTimers } = engine();
  sync.openChat([row(A, 1), row(A, 2)]);
  await settle();
  transport.next('check').resolve({ ok: true, status: 200, body: { store: true, grant: 'G-A' } });
  await settle();
  await runTimers();
  const oldSend = transport.next('send');
  const oldGen = oldSend.gen;

  // the person opens chat B while A's batch is on its way
  sync.openChat([row(B, 7)]);
  await settle();
  assert.ok(transport.changed.at(-1) > oldGen, 'the transport was told to cancel older requests');
  // the old request was aborted by chatChanged; even a late success must not count
  oldSend.resolve({ ok: true, status: 200, body: { settled: oldSend.payload.items.map((i) => i.providerId) } });
  await settle();
  assert.equal(await cache.has(A, oldSend.payload.items[0].providerId), false, 'an aborted batch is never marked synced');
  assert.equal(sync.queue.size, 0, 'A\'s queue is gone');
  assert.equal(sync.grant, null, 'A\'s grant is gone');

  const checkB = transport.next('check');
  assert.equal(checkB.payload.number, B);
  checkB.resolve({ ok: true, status: 200, body: { store: true, grant: 'G-B' } });
  await settle();
  await runTimers();
  const sendB = transport.next('send');
  assert.equal(sendB.payload.grant, 'G-B');
  assert.deepEqual(sendB.payload.items.map((i) => i.chatNumber), [B], 'nothing of A in B\'s batch');
});

test('engine: a row from another number in the open chat stops it', async () => {
  const { sync, transport, runTimers } = engine();
  sync.openChat([row(A, 1)]);
  await settle();
  transport.next('check').resolve({ ok: true, status: 200, body: { store: true, grant: 'G-A' } });
  await settle();
  await sync.addRows([row(B, 9)]);
  assert.equal(sync.state.name, 'NOT_IDENTIFIED');
  await runTimers();
  assert.equal(transport.calls.filter((c) => c.kind === 'send').length, 0, 'the queued A row was dropped too, nothing sent');
});

test('engine (owner change 2): a chat it cannot identify is never checked or sent', async () => {
  const { sync, transport } = engine();
  sync.openChat([{ dataId: `false_${A}@lid_3EB0ABCDEF12`, prePlainText: '[10:32 am, 17/12/2026] X: ', text: 'hi' }]);
  await settle();
  assert.equal(sync.state.name, 'NOT_IDENTIFIED');
  sync.openChat([row(A, 1), row(B, 2)]);
  await settle();
  assert.equal(sync.state.reason, 'MIXED_NUMBERS');
  assert.equal(transport.calls.length, 0);
});

test('engine (owner change 4): a failed upload is retried and stays unsynced until confirmed', async () => {
  const { sync, transport, cache, timers, runTimers } = engine();
  sync.openChat([row(A, 1), row(A, 2)]);
  await settle();
  transport.next('check').resolve({ ok: true, status: 200, body: { store: true, grant: 'G-A' } });
  await settle();
  await runTimers();
  const first = transport.next('send');
  first.resolve({ ok: false, status: 0, body: { error: 'offline' } });
  await settle();
  assert.equal(sync.state.name, 'RETRYING');
  assert.equal(timers[0].ms, 2000);
  assert.equal(await cache.has(A, first.payload.items[0].providerId), false);
  assert.equal(sync.queue.size, 2);

  await runTimers();
  const second = transport.next('send');
  second.resolve({ ok: false, status: 503, body: {} });
  await settle();
  assert.equal(timers[0].ms, 4000, 'backoff doubles');
  await runTimers();
  const third = transport.next('send');
  // the server took only one of them this time
  third.resolve({ ok: true, status: 200, body: { settled: [third.payload.items[0].providerId] } });
  await settle();
  assert.equal(await cache.has(A, third.payload.items[0].providerId), true);
  assert.equal(await cache.has(A, third.payload.items[1].providerId), false);
  await runTimers();
  const fourth = transport.next('send');
  assert.deepEqual(fourth.payload.items.map((i) => i.providerId), [third.payload.items[1].providerId], 'only the unconfirmed one again');
});

test('engine: reopening a chat sends only what the server has not confirmed', async () => {
  const { sync, transport, runTimers } = engine();
  sync.openChat([row(A, 1)]);
  await settle();
  transport.next('check').resolve({ ok: true, status: 200, body: { store: true, grant: 'G' } });
  await settle();
  await runTimers();
  const s = transport.next('send');
  s.resolve({ ok: true, status: 200, body: { settled: s.payload.items.map((i) => i.providerId) } });
  await settle();
  sync.openChat([row(A, 1), row(A, 2)]);
  await settle();
  transport.next('check').resolve({ ok: true, status: 200, body: { store: true, grant: 'G2' } });
  await settle();
  await runTimers();
  assert.deepEqual(transport.next('send').payload.items.map((i) => i.text ?? i.body), ['hello 2']);
});

test('engine: signed out, outdated, mismatch and a stale grant', async () => {
  const one = async (answer) => {
    const e = engine();
    e.sync.openChat([row(A, 1)]);
    await settle();
    e.transport.next('check').resolve({ ok: true, status: 200, body: { store: true, grant: 'G' } });
    await settle();
    await e.runTimers();
    e.transport.next('send').resolve(answer);
    await settle();
    return e;
  };
  assert.equal((await one({ ok: false, status: 401, body: { details: { reason: 'NUMBER_PAUSED' } } })).sync.state.name, 'SIGNED_OUT');
  assert.equal((await one({ ok: false, status: 426, body: { code: 'EXTENSION_OUTDATED' } })).sync.state.name, 'NEEDS_UPDATE');
  assert.equal((await one({ ok: false, status: 409, body: { code: 'CHAT_MISMATCH' } })).sync.state.name, 'NOT_IDENTIFIED');
  const g = await one({ ok: false, status: 409, body: { code: 'GRANT_INVALID' } });
  await g.runTimers();
  const again = g.transport.next('check');
  assert.equal(again.payload.number, A, 'asks for a new grant for the same chat');
  again.resolve({ ok: true, status: 200, body: { store: true, grant: 'G2' } });
  await settle();
  await g.runTimers();
  assert.equal(g.transport.next('send').payload.grant, 'G2');
});

test('engine: pause stops everything until resumed', async () => {
  const { sync, transport, runTimers } = engine();
  sync.pause();
  sync.openChat([row(A, 1)]);
  await settle();
  await runTimers();
  assert.equal(transport.calls.length, 0);
  assert.equal(sync.state.name, 'PAUSED');
  sync.resume([row(A, 1)]);
  await settle();
  assert.equal(transport.next('check').payload.number, A);
});

// ---------------------------------------------------------------- 1.1.0: WhatsApp Web without numbers in its ids

const bare = (i, { out = false, direction = out ? 'OUTBOUND' : 'INBOUND', time = '10:32 am, 17/12/2026', text = `web ${i}` } = {}) => ({
  dataId: `A1B2C3D4${String(i).padStart(8, '0')}`, direction, prePlainText: `[${time}] Someone: `, text, media: null, deleted: false, edited: false,
});

test('readRow: a bare id is sent as web:<chat>:<id>, only with a known chat and side', () => {
  const ok = T.readRow(bare(1, { out: true }), { chat: A, now });
  assert.equal(ok.item.providerId, `web:${A}:A1B2C3D400000001`);
  assert.equal(ok.item.chatNumber, A);
  assert.equal(ok.item.direction, 'OUTBOUND');
  assert.equal(T.readRow(bare(1), { chat: null, now }).skip, 'NO_CHAT');
  assert.equal(T.readRow(bare(1, { direction: null }), { chat: A, now }).skip, 'NO_DIRECTION');
  assert.equal(T.readRow({ ...bare(1), dataId: 'album-A1B2C3D4E5F6-ABC-9' }, { chat: A, now }).skip, 'UNKNOWN_ID');
  assert.equal(T.readRow({ ...bare(1), prePlainText: null }, { chat: A, now }).skip, 'NO_TIME');
  // an old id still decides its own side and chat, whatever the bubble said
  const old = T.readRow({ ...row(A, 9), direction: 'OUTBOUND' }, { chat: A, now });
  assert.equal(old.item.direction, 'INBOUND');
  assert.equal(T.readRow(row(B, 9), { chat: A, now }).skip, 'OTHER_CHAT');
});

test('names: learned from the contact info, ambiguous for good, kept per paired number', async () => {
  const store = memoryStore();
  const book = new T.NameBook(store);
  assert.equal(book.learn('Asha', A), 'IGNORED', 'nothing before a paired number is known');
  await book.use(7);
  assert.equal(book.lookup('Asha'), null);
  assert.equal(book.learn('Asha', A), 'LEARNED');
  assert.equal(book.learn('Asha', A), 'SAME');
  assert.deepEqual(book.lookup('Asha'), { number: A });
  assert.equal(book.learn('Asha', B), 'AMBIGUOUS', 'another number for the same name');
  assert.deepEqual(book.lookup('Asha'), { ambiguous: true });
  assert.equal(book.learn('Asha', A), 'AMBIGUOUS', 'and it stays so');
  book.learn('Bina', B);
  await tick();

  const again = new T.NameBook(store);
  await again.use(7);
  assert.deepEqual(again.lookup('Asha'), { ambiguous: true }, 'kept across reloads');
  assert.deepEqual(again.lookup('Bina'), { number: B });
  await again.use(8);
  assert.equal(again.lookup('Bina'), null, 'another paired number has its own names');
  await again.use(null);
  assert.equal(again.lookup('Bina'), null);
  assert.equal(JSON.stringify([...store.m.keys()]), JSON.stringify(['names:7']));
});

test('chat identity: ids, header, contact info, remembered name; never a guess', async () => {
  const book = new T.NameBook(memoryStore());
  await book.use(1);
  const vis = (over = {}) => ({ number: null, source: null, reason: 'NO_NUMBER_SHOWN', panel: { all: 0, numbers: [] }, headerIsNumber: false, headerNumber: null, ...over });
  const id = (args) => T.chatIdentity({ book, sameNameInList: 1, ...args });

  assert.deepEqual(id({ descs: [row(A, 1)], visible: vis(), name: 'Asha' }), { number: A, source: 'IDS', reason: null });
  assert.equal(id({ descs: [row(A, 1)], visible: vis({ number: B, source: 'HEADER', reason: null }), name: 'x' }).reason, 'MIXED_NUMBERS');
  assert.equal(id({ descs: [row(A, 1), row(B, 2)], visible: vis(), name: 'x' }).reason, 'MIXED_NUMBERS');

  // an unsaved number in the header: used, never remembered
  const header = id({ descs: [bare(1)], visible: vis({ number: B, source: 'HEADER', reason: null, headerIsNumber: true, headerNumber: B }), name: '+91 98000 00002' });
  assert.deepEqual(header, { number: B, source: 'HEADER', reason: null });
  assert.equal(book.lookup('+91 98000 00002'), null);

  // a saved name: not known until its contact info is opened, then remembered
  assert.equal(id({ descs: [bare(1)], visible: vis(), name: 'Asha' }).reason, 'NO_NUMBER_SHOWN');
  assert.equal(id({ descs: [bare(1)], visible: vis({ number: A, source: 'INFO_PANEL', reason: null }), name: 'Asha' }).source, 'INFO_PANEL');
  assert.deepEqual(id({ descs: [bare(1)], visible: vis(), name: 'Asha' }), { number: A, source: 'REMEMBERED', reason: null });

  // the contact info shows another number for a remembered name: that number, and the name is never trusted again
  assert.equal(id({ descs: [bare(1)], visible: vis({ number: B, source: 'INFO_PANEL', reason: null }), name: 'Asha' }).number, B);
  assert.equal(id({ descs: [bare(1)], visible: vis(), name: 'Asha' }).reason, 'AMBIGUOUS_NAME');

  // two chats under one name in the chat list: never remembered, even after the contact info showed one
  id({ descs: [bare(1)], visible: vis({ number: B, source: 'INFO_PANEL', reason: null }), name: 'Test', sameNameInList: 2 });
  assert.equal(id({ descs: [bare(1)], visible: vis(), name: 'Test' }).reason, 'AMBIGUOUS_NAME');
  book.learn('Solo', A);
  assert.equal(id({ descs: [bare(1)], visible: vis(), name: 'Solo', sameNameInList: 2 }).reason, 'AMBIGUOUS_NAME', 'a remembered name seen twice later');

  // what the page cannot settle
  for (const reason of ['PANEL_SEVERAL', 'HEADER_PANEL_DIFFER', 'NO_HEADER']) {
    assert.equal(id({ descs: [bare(1)], visible: vis({ reason }), name: 'Bina' }).reason, reason);
  }
});

test('engine (1.1.0): a chat known from the page is checked with its number and sent as web: ids', async () => {
  const { sync, transport, runTimers, skips } = engine();
  sync.openChat([bare(1), bare(2, { out: true }), bare(3, { direction: null }), bare(1)], { number: A, source: 'HEADER', reason: null });
  await settle();
  const check = transport.next('check');
  assert.equal(check.payload.number, A);
  check.resolve({ ok: true, status: 200, body: { store: true, grant: 'G-A' } });
  await settle();
  await runTimers();
  const send = transport.next('send');
  assert.deepEqual(send.payload.items.map((i) => [i.providerId, i.direction]), [[`web:${A}:A1B2C3D400000001`, 'INBOUND'], [`web:${A}:A1B2C3D400000002`, 'OUTBOUND']], 'the repeated row once, the one without a side not at all');
  assert.deepEqual(skips, ['NO_DIRECTION']);
  send.resolve({ ok: true, status: 200, body: { settled: send.payload.items.map((i) => i.providerId) } });
  await settle();
  assert.equal(sync.state.name, 'SYNCED');
  assert.ok(sync.lastSyncAt);
  // offered again (the 12-second rescan): nothing is sent
  await sync.addRows([bare(1), bare(2, { out: true })], { live: false });
  await runTimers();
  assert.equal(transport.waiting.filter((w) => w.kind === 'send').length, 0);
});

test('engine (1.1.0): an unknown chat is never checked', async () => {
  const { sync, transport } = engine();
  await sync.openChat([bare(1)], { number: null, reason: 'NO_NUMBER_SHOWN' });
  assert.equal(sync.state.name, 'NOT_IDENTIFIED');
  assert.equal(sync.state.reason, 'NO_NUMBER_SHOWN');
  assert.equal(transport.calls.length, 0);
});

test('engine: retries wait 0.8 to 1.2 times the backoff; back online tries at once', async () => {
  for (const [r, ms] of [[0, 1600], [1, 2400]]) {
    const { sync, transport, timers, runTimers } = engine({ random: () => r });
    sync.openChat([row(A, 1)]);
    await settle();
    transport.next('check').resolve({ ok: true, status: 200, body: { store: true, grant: 'G-A' } });
    await settle();
    await runTimers();
    transport.next('send').resolve({ ok: false, status: 0, body: {} });
    await settle();
    assert.equal(timers[0].ms, ms);
    assert.equal(sync.state.tries, 1);
    assert.equal(sync.retries, 1);
    sync.retryNow();
    assert.equal(timers.at(-1).ms, 0, 'online: the retry goes now');
  }
});

test('engine: a lost acknowledgement is sent again later, and confirmed then', async () => {
  const { sync, transport, timers, runTimers, cache } = engine();
  sync.openChat([row(A, 1)]);
  await settle();
  transport.next('check').resolve({ ok: true, status: 200, body: { store: true, grant: 'G-A' } });
  await settle();
  await runTimers();
  // the server stored it, but the answer settled nothing (or never came)
  transport.next('send').resolve({ ok: true, status: 200, body: { counts: {} } });
  await settle();
  assert.equal(sync.state.name, 'RETRYING');
  assert.equal(timers[0].ms, 2000, 'not at once');
  assert.equal(sync.queue.size, 1);
  await runTimers();
  const again = transport.next('send');
  again.resolve({ ok: true, status: 200, body: { counts: { already: 1 }, settled: [again.payload.items[0].providerId] } });
  await settle();
  assert.equal(sync.state.name, 'SYNCED');
  assert.equal(await cache.has(A, again.payload.items[0].providerId), true);
});

test('engine: after a reload only what the server did not confirm is sent', async () => {
  const store = memoryStore();
  const first = engine({ store });
  first.sync.openChat([bare(1), bare(2)], { number: A, source: 'HEADER', reason: null });
  await settle();
  first.transport.next('check').resolve({ ok: true, status: 200, body: { store: true, grant: 'G-A' } });
  await settle();
  await first.runTimers();
  const s = first.transport.next('send');
  s.resolve({ ok: true, status: 200, body: { settled: [s.payload.items[0].providerId] } });
  await settle();

  const second = engine({ store }); // the page was reloaded
  second.sync.openChat([bare(1), bare(2), bare(3)], { number: A, source: 'REMEMBERED', reason: null });
  await settle();
  second.transport.next('check').resolve({ ok: true, status: 200, body: { store: true, grant: 'G-A2' } });
  await settle();
  await second.runTimers();
  const s2 = second.transport.next('send');
  assert.deepEqual(s2.payload.items.map((i) => i.providerId), [`web:${A}:A1B2C3D400000002`, `web:${A}:A1B2C3D400000003`]);
  assert.ok(s2.payload.items.every((i) => i.live === false), 'rows read at opening move no clocks');
});

test('health: counts and times only', () => {
  const writes = [];
  const h = new T.Health({ set: (k, v) => { writes.push([k, v]); } }, { version: '1.1.0', now: () => now, setTimer: (fn) => { fn(); return 1; } });
  h.onState({ name: 'NOT_IDENTIFIED', reason: 'NO_NUMBER_SHOWN' });
  h.onState({ name: 'NOT_IDENTIFIED', reason: 'NO_NUMBER_SHOWN' });
  h.onState({ name: 'NEEDS_UPDATE', reason: 'SELECTORS' });
  h.onSkip('NO_TIME');
  h.onSkip('NO_TIME');
  h.onSkip('Asha 98000 00001');
  h.onState({ name: 'RETRYING', in_ms: 2000 }, { queue: new Map([[1, 1]]), retries: 3, lastSyncAt: now.toISOString() });
  const d = h.snapshot();
  assert.deepEqual(d.not_identified, { NO_NUMBER_SHOWN: 1 }, 'counted when it starts, not on every look');
  assert.equal(d.selector_failures, 1);
  assert.equal(d.skipped.NO_TIME, 2);
  assert.equal(d.pending, 1);
  assert.equal(d.retries, 3);
  assert.equal(d.retrying_in_ms, 2000);
  assert.equal(writes.at(-1)[0], 'health');
  assert.ok(!/Asha|\d{5,}(?![^"]*Z")/.test(JSON.stringify({ ...d, started_at: 0, updated_at: 0, last_sync_at: 0 })), JSON.stringify(d));
});
