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

function engine() {
  const transport = fakeTransport();
  const cache = new T.SyncedCache(memoryStore());
  const timers = [];
  const states = [];
  const sync = new T.ChatSync({
    transport, cache, onState: (s) => states.push(s), now: () => now, order: 'dmy',
    setTimer: (fn, ms) => { const h = { fn, ms }; timers.push(h); return h; }, clearTimer: (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); },
  });
  const runTimers = async () => { while (timers.length) { const h = timers.shift(); h.fn(); await settle(); } };
  return { sync, transport, cache, timers, states, runTimers };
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
